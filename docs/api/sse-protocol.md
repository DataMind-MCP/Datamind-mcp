# Analytics streaming protocol (SSE)

`POST /api/v1/analytics/query` streams its answer as [Server-Sent Events](https://html.spec.whatwg.org/multipage/server-sent-events.html) when the request asks for it. The payload schemas are part of the contract: `sseEvents` in [`../contracts/mcp-tool-contract.json`](../contracts/mcp-tool-contract.json) (source: `host/src/domain/analytics/agentEvents.ts`). General API rules are in [README.md](README.md).

## 1. Request

```
POST /api/v1/analytics/query
Authorization: Bearer <access token>
Content-Type: application/json
Accept: text/event-stream

{ "prompt": "Total monthly spend for enterprise customers" }
```

The body is the same as in JSON mode (`prompt`, optional `dateRange`, `limit`, `tools`). Without `Accept: text/event-stream` the same endpoint answers with one JSON envelope instead.

`EventSource` cannot send a POST body or an `Authorization` header, so read the stream with `fetch` (section 6).

## 2. Before the stream: plain JSON errors

Authentication, rate limits, validation, the prompt firewall, RBAC, the concurrent-question limit, the live MCP health check and session creation all run **before** the first byte is sent. Any failure there is a normal JSON error with its real status (401, 403, 400, 413, 422, 429, 503...), exactly as in [README.md section 6](README.md#6-errors). Check `response.ok` and the `Content-Type` before reading events:

- `Content-Type: application/json` -> read the error envelope.
- `Content-Type: text/event-stream; charset=utf-8` -> the run started; read events.

## 3. Stream format

Response headers: `Content-Type: text/event-stream; charset=utf-8`, `Cache-Control: no-store, no-transform`, `X-Accel-Buffering: no` (tells Nginx not to buffer).

Each frame is an `event:` line, one `data:` line with a JSON payload, and a blank line:

```
event: tool
data: {"step":1,"tool":"get_customer_metrics","status":"success","durationMs":51,"summary":"5 customers returned"}

```

**Heartbeat:** a comment frame `: ping` every 15 seconds keeps proxies from closing a quiet stream. Ignore lines starting with `:`.

## 4. Events

| Event | Payload | When |
|---|---|---|
| `progress` | `{ "stage": "started" \| "tools_discovered" \| "thinking" \| "answering", "step"?: number, "tools"?: string[] }` | run milestones; `tools_discovered` lists the tools the model may use; `thinking`/`answering` carry the step number |
| `tool` | `{ "step", "tool", "status", "durationMs", "summary" }` | after every tool call the model asked for; `status` is `success`, `error`, `timeout`, `denied` or `invalid` |
| `result` | the final result object (same as JSON mode; see [README.md](README.md#the-result-object)) | once, at the end of a successful run |
| `error` | `{ "status": number, "error": { "code", "message", "details"? }, "meta": { "traceId", "instanceId"?, "timestamp" } }` | once, if the run fails after the stream opened |

A stream ends with **exactly one** `result` **or** exactly one `error`, then the connection closes. The `tool` events and the final `executionTrace` describe the same calls. Never show anything as live data when `result.meta.demoFallbackMode` is `true`.

### Real transcript

VIEWER account, demo mode, `local-rule` provider (captured with `npm run smoke:dev`, 2026-12-20; the result payload is shortened here):

```
event: progress
data: {"stage":"started"}

event: progress
data: {"stage":"tools_discovered","tools":["get_customer_metrics","retrieve_domain_context"]}

event: progress
data: {"stage":"thinking","step":1}

event: tool
data: {"step":1,"tool":"get_customer_metrics","status":"success","durationMs":51,"summary":"5 customers returned"}

event: progress
data: {"stage":"thinking","step":2}

event: progress
data: {"stage":"answering","step":2}

event: result
data: {"summary":"Found 5 customers (enterprise) with total monthly spend of 36,900 (average 7,380).","tableData":{...},"chartConfig":{...},"executionTrace":[...],"meta":{"demoFallbackMode":true,"llmProvider":"local-rule"}}
```

### Error frame example

The status and body are what the request would have returned as JSON, for example when the whole run passes `streamTimeoutMs`:

```
event: error
data: {"status":504,"error":{"code":"AGENT_DEADLINE_EXCEEDED","message":"The question could not be answered within 90 seconds; try narrowing it","details":{"timeoutMs":90000}},"meta":{"traceId":"<uuid>","timestamp":"..."}}
```

Codes you can get after the stream opened: `AGENT_MAX_STEPS_EXCEEDED` (422), `AGENT_DEADLINE_EXCEEDED` (504), `LLM_UPSTREAM_ERROR` (502), `LLM_UPSTREAM_TIMEOUT` (504), `MCP_UNAVAILABLE` (503), `AUDIT_UNAVAILABLE` (503), `SERVICE_UNAVAILABLE` (503, the server is shutting down), `INTERNAL_SERVER_ERROR` (500, generic message only).

## 5. Abort, timeouts and shutdown

- **Cancel:** closing the connection (abort the `fetch`) stops the run on the server: no further LLM or tool calls start, nothing more is written, and the session is stored as `aborted` with `CLIENT_DISCONNECTED`.
- **Time budget:** one question may run up to `limits.streamTimeoutMs` from `/analytics/capabilities` (default 90 s) in total. It then ends with the `AGENT_DEADLINE_EXCEEDED` error frame. Progress events keep arriving during the run, so show them.
- **Shutdown:** if the instance is stopped (deploy), open streams receive `event: error` with `503 SERVICE_UNAVAILABLE` ("The server is shutting down; please retry") and close. Retrying sends the request to a healthy instance.
- **Concurrency:** at most 2 questions per user run at once; a third gets a JSON `429 CONCURRENT_QUERY_LIMIT` before any stream opens.

## 6. Reading the stream in the browser (outline)

1. Call `fetch(url, { method: 'POST', headers: { Authorization, 'Content-Type': 'application/json', Accept: 'text/event-stream' }, body, signal })` with an `AbortController` signal (cancel button, component unmount).
2. If `response.ok` is false or the content type is not `text/event-stream`, parse JSON and handle it as a normal API error (refresh the token on 401, show `Retry-After` on 429/503).
3. Get `response.body.getReader()` and decode chunks with a `TextDecoder` in streaming mode (`decode(chunk, { stream: true })`).
4. Append to a buffer and split it on blank lines (`\n\n`). Keep the last, possibly incomplete, piece in the buffer: a frame can arrive split across chunks, and one chunk can hold several frames.
5. For each complete frame, ignore lines starting with `:`; read the `event:` line and join the `data:` lines, then `JSON.parse` the data.
6. Dispatch by event: `progress` and `tool` update the live trace panel; `result` renders summary, table and chart (show the demo label when `meta.demoFallbackMode` is true); `error` shows `error.message` and stops.
7. If the stream ends without a `result` or `error` frame, treat it as a dropped connection and offer a retry.

## 7. Deployment note

Reverse proxies must not buffer this route. The Host already sends `X-Accel-Buffering: no` for Nginx; also set a proxy read timeout above `AGENT_STREAM_TIMEOUT_MS` (the default ALB/Nginx idle timeout of 60 s is covered by the 15 s heartbeat).