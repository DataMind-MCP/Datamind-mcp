# R9: protecting the user's question

Status: implemented on `feat/backend-completion` (W4.1). Code: `pseudonymizeQuestion` in `host/src/infrastructure/security/security.utils.ts`; used by `AnalyticsAgentOrchestrator`. Tests: `host/tests/questionPrivacy.test.ts`, the R9 test in `host/tests/agent.orchestrator.test.ts`.

## Problem

The question goes to a third-party LLM provider. Masking everything (the previous behaviour) also destroyed identifiers that a question legitimately needs, for example "show churn for customer john@acme.com": the model only saw `j***@acme.com` and could never pass the real value to a tool.

## Decision: two copies of the question

| Copy | Used for | Cards, SSNs, credentials | Emails, phone numbers |
|---|---|---|---|
| Stored copy (`maskUserQuestion`) | `QuerySession.title`, audit rows, `/analytics/sessions` | masked for good | masked for good (`j***@acme.com`, `[PHONE]`) |
| LLM copy (`pseudonymizeQuestion`) | the user message sent to the provider | masked for good | replaced by per-request placeholders `[EMAIL_1]`, `[PHONE_1]` |

The placeholder map lives only in memory, for one run. The Host restores placeholders on exactly two paths:

1. **Tool arguments** written by the model, *before* the tool-argument guard runs. The guard then validates the real value, so a restored email that does not fit a field (for example `user_id`, which only allows `[A-Za-z0-9_-]`) is still rejected as `invalid`.
2. **The final summary**, which goes back to the same user who typed the value.

Nothing else is restored: tool output sent to the model stays PII-masked, logs and audit rows are masked on write, and high-risk values (cards, SSNs, credentials) have no way back at all.

## Why this is the safest option that keeps lookups working

- The provider never receives the email or phone number, only an opaque placeholder.
- The real value reaches the MCP server only through the Host, after the same validation as any other argument, and only for the user who supplied it.
- Restoring before validation (not after) means the guard checks exactly what is sent.

## Limits

- The current tool contract (v1.1.0) has **no lookup by email or phone**: `get_customer_metrics` filters on whitelisted enums only, and `search_activity_logs.user_id` does not allow `@`. Today the restored value can only reach free-text fields such as `retrieve_domain_context.query`. A real "churn for john@acme.com" lookup needs a contract change approved by the Project Owner (R2), for example an exact-match `contact_email` filter. No such change was made.
- Detection is pattern-based (the same patterns as `maskPIIInText`). Names, addresses and identifiers in unusual formats are not detected.
- At most 50 placeholders per question; further emails are masked irreversibly.