"""DataMind MCP - FastAPI server skeleton."""

from fastapi import FastAPI

app = FastAPI(title="DataMind MCP Server", version="0.1.0")


@app.get("/health")
def health() -> dict[str, str]:
    """Liveness probe used by the host gateway and CI smoke checks."""
    return {"status": "ok", "service": "datamind-mcp-server"}
