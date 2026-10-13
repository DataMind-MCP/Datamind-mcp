"""DataMind MCP - minimal FastAPI server."""

from fastapi import FastAPI

app = FastAPI(title="DataMind MCP Server", version="0.1.0")


@app.get("/health")
def health() -> dict[str, str]:
    """Simple health check endpoint."""
    return {"status": "ok"}
