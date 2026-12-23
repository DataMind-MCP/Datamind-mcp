"""Redacting, ASCII-only output for scripts (design 5.4, Req 18.3 to 18.5).

Every line passes through ``redact_text`` with the run's known secrets, so a
password or URL that slips into a message is replaced by ``***``.
"""

from __future__ import annotations

import sys
from collections.abc import Iterable

from app.security.redaction import redact_text


class Reporter:
    def __init__(self, secrets: Iterable[str] = ()) -> None:
        self._secrets = tuple(s for s in secrets if s)

    def clean(self, text: str) -> str:
        safe = redact_text(text, self._secrets)
        return safe.encode("ascii", errors="replace").decode("ascii")

    def info(self, text: str) -> None:
        print(self.clean(text), flush=True)

    def error(self, text: str) -> None:
        print(self.clean(text), file=sys.stderr, flush=True)
