"""Read-only MCP resources (D4, P4-05): see :mod:`app.resources.catalog`."""

from app.resources.catalog import REGISTERED_RESOURCES, register_resources

__all__ = ["REGISTERED_RESOURCES", "register_resources"]
