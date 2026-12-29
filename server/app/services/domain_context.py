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
from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import Final

from pydantic import BaseModel, ConfigDict, Field, ValidationError, model_validator

import app.domain_context as content_package
from app.config.settings import ConfigurationError
from app.ml.artifact import ModelMetadata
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
# Phase 5 (OD-P5-15): churn entries used instead of their churn.json namesakes
# while a trained model is active. Placeholders are filled from the metadata.
MODEL_VARIANTS_FILE: Final = "churn_model.json"
MODEL_PLACEHOLDERS: Final = frozenset(
    {
        "model_version",
        "model_type",
        "dataset_version",
        "snapshot_date",
        "threshold",
        "medium_from",
        "test_size",
        "test_positives",
        "pr_auc",
        "pr_auc_low",
        "pr_auc_high",
        "prior_pr_auc",
        "roc_auc",
    }
)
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
    def load(
        cls,
        directory: Path | None = None,
        model: Mapping[str, str] | None = None,
    ) -> DomainContextIndex:
        """Load the four topic files; with ``model``, use the model-state entries.

        ``model`` holds the fixed placeholder values of an active churn model
        (:func:`model_context_values`). The model variants file is validated on
        every start, with or without a model.
        """
        base = directory or Path(str(content_package.__file__)).parent
        files: list[_File] = []
        for name in CONTENT_FILES:
            parsed = _read(base, name)
            if f"{parsed.topic}.json" != name:
                raise ConfigurationError(f"Invalid domain context: {name}: topic")
            files.append(parsed)
        variants = _read(base, MODEL_VARIANTS_FILE)
        filled = _fill(variants, model or dict.fromkeys(MODEL_PLACEHOLDERS, "0"))
        churn = next(f for f in files if f.topic == "churn")
        known = {e.id for e in churn.entries}
        if variants.topic != "churn" or not {e.id for e in filled} <= known:
            raise ConfigurationError(
                f"Invalid domain context: {MODEL_VARIANTS_FILE}: entry ids"
            )
        if model is not None:
            by_id = {e.id: e for e in filled}
            replaced = _File(
                version=churn.version,
                topic=churn.topic,
                entries=[by_id.get(e.id, e) for e in churn.entries],
            )
            files = [replaced if f is churn else f for f in files]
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


def _read(base: Path, name: str) -> _File:
    path = base / name
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        raise ConfigurationError(f"Invalid domain context: {name} is missing") from None
    except (OSError, UnicodeDecodeError, ValueError):
        raise ConfigurationError(
            f"Invalid domain context: {name} is not readable JSON"
        ) from None
    try:
        return _File.model_validate(raw)
    except ValidationError as exc:
        where = ".".join(str(p) for p in exc.errors()[0].get("loc", ()))
        raise ConfigurationError(
            f"Invalid domain context: {name}: {where or 'file'}"
        ) from None


def _fill(variants: _File, values: Mapping[str, str]) -> list[_Entry]:
    """Fill the placeholders; only the fixed names exist, nothing is evaluated."""
    if set(values) != MODEL_PLACEHOLDERS:
        raise ConfigurationError("Invalid domain context: model values")
    entries: list[_Entry] = []
    for entry in variants.entries:
        try:
            data = {
                "id": entry.id,
                "title": entry.title.format_map(values),
                "content": entry.content.format_map(values),
                "keywords": list(entry.keywords),
                "source": entry.source.format_map(values),
            }
            entries.append(_Entry.model_validate(data))
        except (KeyError, IndexError, ValueError):
            raise ConfigurationError(
                f"Invalid domain context: {MODEL_VARIANTS_FILE}: {entry.id}"
            ) from None
    return entries


def model_context_values(metadata: ModelMetadata) -> dict[str, str]:
    """The placeholder values of the model-state entries, from the metadata."""
    h = metadata.holdout_metrics
    prior = metadata.holdout_ranking_comparison.get("prior", {})
    values = {
        "model_version": metadata.model_version,
        "model_type": metadata.model_type,
        "dataset_version": metadata.dataset.dataset_version,
        "snapshot_date": metadata.dataset.snapshot_date,
        "threshold": f"{metadata.bands.threshold:.4f}",
        "medium_from": f"{metadata.bands.medium_from:.4f}",
        "test_size": str(metadata.training.test_size),
        "test_positives": str(metadata.training.test_positives),
        "pr_auc": f"{h.pr_auc:.3f}",
        "pr_auc_low": f"{h.ci95['pr_auc'].low:.3f}",
        "pr_auc_high": f"{h.ci95['pr_auc'].high:.3f}",
        "prior_pr_auc": f"{prior.get('pr_auc', h.prevalence):.3f}",
        "roc_auc": f"{h.roc_auc:.3f}",
    }
    assert set(values) == MODEL_PLACEHOLDERS
    return values
