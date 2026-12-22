"""DataMind MCP entry point: ``uvicorn main:app``.

All logic lives in the ``app`` package. This file only builds the application and
turns a configuration error into a short message and a non-zero exit code.
"""

from app.config.settings import ConfigurationError
from app.main import create_app

try:
    app = create_app()
except ConfigurationError as error:
    raise SystemExit(f"DataMind MCP server cannot start. {error}") from None

if __name__ == "__main__":
    import uvicorn

    settings = app.state.settings
    uvicorn.run(app, host=settings.host, port=settings.port)
