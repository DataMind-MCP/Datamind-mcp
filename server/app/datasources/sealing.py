"""Credential sealing for external sources (EDS-8, D9 rule 1 steps c-e).

Python alone holds ``DATA_SOURCE_MASTER_KEYS``: a comma-separated list of
``<version>:<base64 of 32 bytes>`` entries, newest first. The first entry seals;
every entry may open. The Host stores only the ciphertext, nonce, tag and key
version (REST 1.2.0 ``SealedSecret``) and cannot decrypt them.

AES-256-GCM with a fresh 96-bit nonce per seal. The associated data binds a
ciphertext to its source, connection version and engine
(``datamind-source:v1|<sourceId>|<connectionVersion>|<engine>``), so it cannot
be moved to another source or version. No key byte or plaintext is ever logged
or placed in an exception.
"""

from __future__ import annotations

import base64
import binascii
import os
import re
from collections.abc import Sequence
from dataclasses import dataclass
from typing import Final

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from pydantic import SecretStr

from app.datasources.errors import SourceError

KEY_VERSION_PATTERN: Final = re.compile(r"^v[0-9]{1,6}$")
NONCE_BYTES: Final = 12
TAG_BYTES: Final = 16
KEY_BYTES: Final = 32
MAX_KEYS: Final = 10
MAX_PLAINTEXT: Final = 1024
AAD_PREFIX: Final = "datamind-source:v1"


@dataclass(frozen=True)
class SealedSecret:
    ciphertext: bytes
    nonce: bytes
    tag: bytes
    key_version: str

    def to_wire(self) -> dict[str, str]:
        enc = base64.b64encode
        return {
            "ciphertext": enc(self.ciphertext).decode("ascii"),
            "nonce": enc(self.nonce).decode("ascii"),
            "tag": enc(self.tag).decode("ascii"),
            "keyVersion": self.key_version,
        }

    @classmethod
    def from_wire(cls, data: dict[str, str]) -> SealedSecret:
        try:
            ciphertext = base64.b64decode(data["ciphertext"], validate=True)
            nonce = base64.b64decode(data["nonce"], validate=True)
            tag = base64.b64decode(data["tag"], validate=True)
            version = data["keyVersion"]
        except (KeyError, TypeError, ValueError, binascii.Error):
            raise SourceError("internal") from None
        if (
            not ciphertext
            or len(ciphertext) > MAX_PLAINTEXT * 4
            or len(nonce) != NONCE_BYTES
            or len(tag) != TAG_BYTES
            or not isinstance(version, str)
            or not KEY_VERSION_PATTERN.match(version)
        ):
            raise SourceError("internal")
        return cls(ciphertext, nonce, tag, version)

    def __repr__(self) -> str:
        return f"SealedSecret(key_version={self.key_version!r})"


def binding(source_id: str, connection_version: int, engine: str) -> bytes:
    return f"{AAD_PREFIX}|{source_id}|{connection_version}|{engine}".encode("ascii")


class Keyring:
    """The master keys, newest first. ``repr`` never shows key material."""

    def __init__(self, keys: Sequence[tuple[str, bytes]]) -> None:
        if not keys:
            raise ValueError("at least one key is required")
        self._keys = dict(keys)
        self._current = keys[0][0]

    @property
    def current_version(self) -> str:
        return self._current

    @property
    def versions(self) -> tuple[str, ...]:
        return tuple(self._keys)

    def __repr__(self) -> str:
        return f"Keyring(versions={list(self._keys)!r})"

    def seal(
        self, plaintext: SecretStr, source_id: str, connection_version: int, engine: str
    ) -> SealedSecret:
        text = plaintext.get_secret_value().encode("utf-8")
        if not text or len(text) > MAX_PLAINTEXT or b"\x00" in text:
            raise SourceError("internal")
        nonce = os.urandom(NONCE_BYTES)
        sealed = AESGCM(self._keys[self._current]).encrypt(
            nonce, text, binding(source_id, connection_version, engine)
        )
        return SealedSecret(
            sealed[:-TAG_BYTES], nonce, sealed[-TAG_BYTES:], self._current
        )

    def open(
        self, sealed: SealedSecret, source_id: str, connection_version: int, engine: str
    ) -> SecretStr:
        key = self._keys.get(sealed.key_version)
        if key is None:
            raise SourceError("storage_unavailable")
        try:
            text = AESGCM(key).decrypt(
                sealed.nonce,
                sealed.ciphertext + sealed.tag,
                binding(source_id, connection_version, engine),
            )
        except (InvalidTag, ValueError):
            raise SourceError("internal") from None
        return SecretStr(text.decode("utf-8"))

    def reseal(
        self, sealed: SealedSecret, source_id: str, connection_version: int, engine: str
    ) -> SealedSecret:
        return self.seal(
            self.open(sealed, source_id, connection_version, engine),
            source_id,
            connection_version,
            engine,
        )


def parse_keyring(value: str) -> Keyring:
    """Parse ``DATA_SOURCE_MASTER_KEYS``; errors never contain key material."""
    entries = [item.strip() for item in value.split(",") if item.strip()]
    if not entries or len(entries) > MAX_KEYS:
        raise ValueError(f"must list 1-{MAX_KEYS} keys as v<n>:<base64 32 bytes>")
    keys: list[tuple[str, bytes]] = []
    for entry in entries:
        version, sep, encoded = entry.partition(":")
        if not sep or not KEY_VERSION_PATTERN.match(version):
            raise ValueError("each key must look like v<n>:<base64 32 bytes>")
        try:
            raw = base64.b64decode(encoded, validate=True)
        except (ValueError, binascii.Error):
            raise ValueError("each key must be base64 of 32 bytes") from None
        if len(raw) != KEY_BYTES:
            raise ValueError("each key must be base64 of 32 bytes")
        if len(set(raw)) < 8:
            raise ValueError("a key is not random enough")
        if any(v == version for v, _ in keys):
            raise ValueError("key versions must not repeat")
        keys.append((version, raw))
    return Keyring(keys)
