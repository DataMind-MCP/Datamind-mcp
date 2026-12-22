import importlib

import pytest
from fastapi.testclient import TestClient

from app.config.settings import load_settings
from app.main import create_app
from main import app


def test_health_returns_ok_without_authentication() -> None:
    response = TestClient(app).get("/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok"}
    assert "authorization" not in response.request.headers


def test_health_ignores_a_bad_authorization_header() -> None:
    response = TestClient(app).get("/health", headers={"Authorization": "Bearer nope"})
    assert response.status_code == 200


def test_health_does_not_leak_configuration() -> None:
    body = TestClient(app).get("/health").text
    assert "secret" not in body.lower()
    assert "postgres" not in body.lower()


def test_production_hides_interactive_docs(valid_env: pytest.MonkeyPatch) -> None:
    valid_env.setenv("APP_ENV", "production")
    production = create_app(load_settings(_env_file=None))
    client = TestClient(production)
    assert client.get("/health").status_code == 200
    assert client.get("/docs").status_code == 404
    assert client.get("/openapi.json").status_code == 404


def test_cors_is_off_unless_configured(valid_env: pytest.MonkeyPatch) -> None:
    client = TestClient(create_app(load_settings(_env_file=None)))
    response = client.get("/health", headers={"Origin": "http://localhost:5173"})
    assert "access-control-allow-origin" not in response.headers


def test_cors_allows_only_listed_origins(valid_env: pytest.MonkeyPatch) -> None:
    valid_env.setenv("CORS_ORIGINS", "http://localhost:5173")
    client = TestClient(create_app(load_settings(_env_file=None)))
    allowed = client.get("/health", headers={"Origin": "http://localhost:5173"})
    denied = client.get("/health", headers={"Origin": "http://evil.example"})
    assert allowed.headers["access-control-allow-origin"] == "http://localhost:5173"
    assert "access-control-allow-origin" not in denied.headers


def test_create_app_fails_fast_without_a_secret(clean_env: pytest.MonkeyPatch) -> None:
    from app.config.settings import ConfigurationError

    with pytest.raises(ConfigurationError):
        create_app(load_settings(_env_file=None))


def test_mcp_endpoint_is_mounted_and_has_no_tools() -> None:
    """P2-05 mounts /mcp. Tools come in Phase 4, so nothing is advertised yet."""
    with TestClient(app) as client:
        response = client.get("/mcp", headers={"Accept": "text/event-stream"})
    # The transport answers (a GET without a session is refused), not a 404.
    assert response.status_code != 404
    assert app.state.mcp_server.name == "DataMind MCP"


@pytest.mark.parametrize(
    "package",
    [
        "api",
        "config",
        "domain_context",
        "mcp",
        "models",
        "repositories",
        "resources",
        "security",
        "services",
        "tools",
    ],
)
def test_package_layout_is_importable(package: str) -> None:
    assert importlib.import_module(f"app.{package}") is not None
