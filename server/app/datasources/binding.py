"""Which external source the current request reads from.

A :class:`contextvars.ContextVar` holds the binding, so each thread and each
asyncio task sees its own value: new threads start unbound, and a task sees
changes made inside it only. ``None`` (the default) means the internal default
stores.

Security rule: set a binding only from a verified, trusted claim (for example a
signed service token checked by the server). Never derive it from tool
arguments, request bodies or LLM output; those are untrusted and would let a
caller read another tenant's source.
"""

from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass

from app.datasources.registry import SOURCE_ID_PATTERN


@dataclass(frozen=True)
class SourceBinding:
    source_id: str
    version: int


_BINDING: ContextVar[SourceBinding | None] = ContextVar(
    "datamind_source_binding", default=None
)


def current_binding() -> SourceBinding | None:
    """The binding of this context, or ``None`` for the internal default stores."""
    return _BINDING.get()


@contextmanager
def bind(source_id: str, version: int) -> Iterator[SourceBinding]:
    """Bind this context to one source version for the ``with`` block.

    Call only with values from a verified trusted claim (see module docstring).
    """
    if not isinstance(source_id, str) or not SOURCE_ID_PATTERN.match(source_id):
        raise ValueError("source_id must be 1-64 letters, digits, '_' or '-'")
    if isinstance(version, bool) or not isinstance(version, int) or version < 1:
        raise ValueError("version must be a positive integer")
    binding = SourceBinding(source_id, version)
    token = _BINDING.set(binding)
    try:
        yield binding
    finally:
        _BINDING.reset(token)
