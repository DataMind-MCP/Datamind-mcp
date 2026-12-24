"""Curated business rules for ``retrieve_domain_context`` (P4-04, D4).

The content lives in four versioned JSON files in ``app/domain_context/``, one
per contract topic. They are read once, from a fixed list of names, when the
application is built; no path ever comes from caller input, and caller input is
never evaluated. A missing or invalid file stops start-up with a
``ConfigurationError`` that names the file and field, never its content.

Matching is deterministic keyword scoring (design 6.3): the query is NFKC
normalised, case folded and split into ``[a-z0-9_]`` tokens of two or more
characters, minus a fixed stop-word list. Each entry scores 3 per distinct query
token among its keywords, 2 per token in its title and 1 per token in its
content. Entries scoring 0 are dropped; the rest are ordered by descending
score, then id, and at most five are returned.
"""

from __future__ import annotations

import json
import re
import unicodedata
from dataclasses import dataclass
from pathlib import Path
from typing import Final

from pydantic import BaseModel, ConfigDict, Field, ValidationError, model_validator

import app.domain_context as content_package
from app.config.settings import ConfigurationError
from app.models.contract import (
    MAX_CONTENT_CHARS,
    MAX_DOMAIN_MATCHES,
    MAX_TITLE_CHARS,
    DomainContextOutput,
    DomainMatchDTO,
    DomainTopic,
    RetrieveDomainContextArgs,
)

CONTENT_FILES: Final = ("churn.json", "metrics.json", "schema.json", "guardrails.json")
_TOKEN = re.compile(r"[a-z0-9_]+")
STOP_WORDS: Final = frozenset(
    {
        "a", "an", "and", "are", "as", "at", "be", "by", "can", "do", "does",
        "for", "from", "how", "in", "is", "it", "me", "mean", "means", "of",
        "on", "or", "please", "show", "tell", "that", "the", "this", "to",
        "what", "when", "which", "who", "why", "with", "you",
    }
)  # fmt: skip
WEIGHT_KEYWORD: Final = 3
WEIGHT_TITLE: Final = 2
WEIGHT_CONTENT: Final = 1


def tokens(text: str) -> frozenset[str]:
    folded = unicodedata.normalize("NFKC", text).casefold()
    return frozenset(
        t for t in _TOKEN.findall(folded) if len(t) >= 2 and t not in STOP_WORDS
    )


class _Entry(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True, strict=True)

    id: str = Field(pattern=r"^CTX-(CHURN|SCHEMA|METRICS|GUARDRAILS)-[0-9]{2}$")
    title: str = Field(min_length=1, max_length=MAX_TITLE_CHARS)
    content: str = Field(min_length=1, max_length=MAX_CONTENT_CHARS)
    keywords: list[str] = Field(min_length=1)
    source: str = Field(min_length=1)


class _File(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True, strict=True)

    version: str = Field(pattern=r"^[0-9]+\.[0-9]+\.[0-9]+$")
    topic: DomainTopic
    entries: list[_Entry] = Field(min_length=1)

    @model_validator(mode="after")
    def _ids_match_topic(self) -> _File:
        prefix = f"CTX-{self.topic.upper()}-"
        for entry in self.entries:
            if not entry.id.startswith(prefix):
                raise ValueError("entry id does not match the file topic")
        return self


@dataclass(frozen=True)
class _Indexed:
    topic: DomainTopic
    entry: _Entry
    keywords: frozenset[str]
    title: frozenset[str]
    content: frozenset[str]


class DomainContextIndex:
    """The loaded entries and the deterministic matcher."""

    def __init__(self, files: list[_File]) -> None:
        indexed: list[_Indexed] = []
        seen: set[str] = set()
        for file in files:
            for entry in file.entries:
                if entry.id in seen:
                    raise ConfigurationError(
                        f"Invalid domain context: duplicate id {entry.id}"
                    )
                seen.add(entry.id)
                indexed.append(
                    _Indexed(
                        topic=file.topic,
                        entry=entry,
                        keywords=frozenset(k.casefold() for k in entry.keywords),
                        title=tokens(entry.title),
                        content=tokens(entry.content),
                    )
                )
        self._entries = tuple(sorted(indexed, key=lambda i: i.entry.id))
        self.versions = {f.topic: f.version for f in files}

    @property
    def entry_ids(self) -> tuple[str, ...]:
        return tuple(i.entry.id for i in self._entries)

    @classmethod
    def load(cls, directory: Path | None = None) -> DomainContextIndex:
        base = directory or Path(str(content_package.__file__)).parent
        files: list[_File] = []
        for name in CONTENT_FILES:
            path = base / name
            try:
                raw = json.loads(path.read_text(encoding="utf-8"))
            except FileNotFoundError:
                raise ConfigurationError(
                    f"Invalid domain context: {name} is missing"
                ) from None
            except (OSError, UnicodeDecodeError, ValueError):
                raise ConfigurationError(
                    f"Invalid domain context: {name} is not readable JSON"
                ) from None
            try:
                parsed = _File.model_validate(raw)
            except ValidationError as exc:
                where = ".".join(str(p) for p in exc.errors()[0].get("loc", ()))
                raise ConfigurationError(
                    f"Invalid domain context: {name}: {where or 'file'}"
                ) from None
            if f"{parsed.topic}.json" != name:
                raise ConfigurationError(f"Invalid domain context: {name}: topic")
            files.append(parsed)
        return cls(files)

    def search(self, args: RetrieveDomainContextArgs) -> DomainContextOutput:
        topic: DomainTopic | None = (
            args.topic if "topic" in args.model_fields_set else None
        )
        query_tokens = tokens(args.query)
        scored: list[tuple[int, str, _Indexed]] = []
        for item in self._entries:
            if topic is not None and item.topic != topic:
                continue
            score = (
                WEIGHT_KEYWORD * len(query_tokens & item.keywords)
                + WEIGHT_TITLE * len(query_tokens & item.title)
                + WEIGHT_CONTENT * len(query_tokens & item.content)
            )
            if score > 0:
                scored.append((-score, item.entry.id, item))
        scored.sort(key=lambda s: (s[0], s[1]))
        matches = [
            DomainMatchDTO(
                id=item.entry.id,
                topic=item.topic,
                title=item.entry.title,
                content=item.entry.content,
            )
            for _, _, item in scored[:MAX_DOMAIN_MATCHES]
        ]
        return DomainContextOutput(query=args.query, topic=topic, matches=matches)
