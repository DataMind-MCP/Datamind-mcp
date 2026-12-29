"""Data minimisation rules (data dictionary section 13, design 12.1)."""

from __future__ import annotations

import re
from typing import Final

from app.domain.constants import MASKED_EMAIL_PATTERN

MASKED_EMAIL: Final = re.compile(MASKED_EMAIL_PATTERN[1:-1])
NAME_MAX: Final = 200
GIVEN_MAX: Final = 196


class MinimisationError(ValueError):
    """Carries only the field name."""

    def __init__(self, field: str) -> None:
        super().__init__(f"cannot minimise {field}")
        self.field = field


def mask_email(email: str) -> str:
    """``priya.sharma@example.com`` becomes ``p***@example.com``."""
    local, sep, domain = email.rpartition("@")
    if not sep or not local:
        raise MinimisationError("contact_email")
    masked = f"{local[0]}***@{domain}"
    if not MASKED_EMAIL.fullmatch(masked):
        raise MinimisationError("contact_email")
    return masked


def shorten_contact_name(name: str) -> str:
    """``Priya Sharma`` becomes ``Priya S.``; ``Mary Ann Lee`` becomes ``Mary L.``."""
    tokens = name.split()
    if not tokens:
        raise MinimisationError("contact_name")
    if len(tokens) == 1:
        return tokens[0][:NAME_MAX]
    return f"{tokens[0][:GIVEN_MAX]} {tokens[-1][0]}."
