"""External source operations behind ``/internal/v1/sources/*`` (REST 1.2.0).

Only the Host calls these endpoints, with an ADMIN service token. The Host owns
the registry; Python owns the master key. Each operation takes the structured
settings and the sealed credential, opens it in memory, runs under the egress
policy, TLS rules, read-only checks, timeouts and limits, and returns metadata
or aggregates only. Passwords, ciphertext and key bytes are never logged or
returned (except the sealed form to the Host from ``seal`` and ``reseal``).
"""

from __future__ import annotations

import logging
import time
from collections.abc import Callable
from contextlib import nullcontext
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Annotated, Any, Final, Literal, TypeVar

from pydantic import BaseModel, ConfigDict, Field, SecretStr, ValidationError
from pydantic import field_validator

from app.datasources.connection import (
    ConnectionSettings,
    MongoSettings,
    PinnedPostgres,
    check_mongo_members,
    inspect_settings,
    mongo_client,
    parse_settings,
)
from app.datasources.discovery import (
    discover_mongo,
    discover_postgres,
    preview_mongo,
    preview_postgres,
)
from app.datasources.egress import EgressPolicy, Resolver, system_resolver
from app.semantic.capabilities import available_ids, evaluate
from app.semantic.engine import Backend, MongoBackend, PostgresBackend, SemanticSource
from app.semantic.legacy import legacy_report, statically_complete
from app.services.connection_limits import ConnectionLimits
from app.services.loaded_sources import LoadedSources, SourceKey
from app.semantic.model import CAPABILITIES, CONCEPTS, MappingDocument, parse_mapping
from app.semantic.validate import validation_report
from app.datasources.errors import SourceError
from app.datasources.sealing import Keyring, SealedSecret
from app.repositories.connections import run_blocking
from app.services.errors import SourceNotLoaded
from app.services.internal_api import InternalApiError

logger = logging.getLogger(__name__)
T = TypeVar("T")

UUID_PATTERN: Final = r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$"
STRICT: Final = ConfigDict(extra="forbid", frozen=True)
SourceId = Annotated[str, Field(pattern=UUID_PATTERN)]
Version = Annotated[int, Field(ge=1, le=2147483647)]

STORAGE_UNAVAILABLE: Final = InternalApiError(
    503,
    "SOURCE_STORAGE_UNAVAILABLE",
    "credential storage is not configured",
)


def source_unavailable(reason: str) -> InternalApiError:
    return InternalApiError(
        503, "SOURCE_UNAVAILABLE", "the data source is not available", reason
    )


def invalid_body() -> InternalApiError:
    return InternalApiError(400, "INVALID_ARGUMENTS", "invalid body")


class SealedModel(BaseModel):
    model_config = STRICT
    ciphertext: Annotated[str, Field(min_length=1, max_length=8192)]
    nonce: Annotated[str, Field(min_length=1, max_length=64)]
    tag: Annotated[str, Field(min_length=1, max_length=64)]
    keyVersion: Annotated[str, Field(pattern=r"^v[0-9]{1,6}$")]

    def secret(self) -> SealedSecret:
        return SealedSecret.from_wire(self.model_dump())


class _WithSettings(BaseModel):
    model_config = STRICT
    sourceId: SourceId
    connectionVersion: Version
    settings: dict[str, Any]

    @field_validator("settings")
    @classmethod
    def _settings(cls, value: dict[str, Any]) -> dict[str, Any]:
        parse_settings(value)
        return value

    def parsed(self) -> ConnectionSettings:
        return parse_settings(self.settings)


class SealBody(_WithSettings):
    password: Annotated[SecretStr, Field(min_length=1, max_length=1024)]


class SealedBody(_WithSettings):
    sealed: SealedModel


class RelationModel(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True, populate_by_name=True)
    schema_: (
        Annotated[str, Field(pattern=r"^[A-Za-z_][A-Za-z0-9_$-]{0,62}$")] | None
    ) = Field(alias="schema")
    name: Annotated[str, Field(min_length=1, max_length=128)]

    @field_validator("name")
    @classmethod
    def _name(cls, value: str) -> str:
        if any(ord(ch) < 0x20 for ch in value) or "." in value or "$" in value:
            raise ValueError("invalid relation name")
        return value


FieldPath = Annotated[str, Field(min_length=1, max_length=128)]


class ProbeBody(SealedBody):
    mapping: dict[str, Any]

    def document(self) -> MappingDocument:
        try:
            return parse_mapping(self.mapping)
        except (ValidationError, ValueError):
            raise InternalApiError(
                422, "MAPPING_INVALID", "the mapping is not valid", "error"
            ) from None


class ValidateBody(ProbeBody):
    discovery: Annotated[list[dict[str, Any]], Field(max_length=200)]


class LoadBody(ProbeBody):
    mappingVersion: Version


# The LLM never sees a source's name, id or host (EDS-4): the Host labels answers.
EXTERNAL_LABEL: Final = "External source"


class PreviewBody(SealedBody):
    relation: RelationModel
    fields: Annotated[list[FieldPath], Field(max_length=200)]
    limit: Annotated[int, Field(ge=1, le=10)]


class ResealItem(BaseModel):
    model_config = STRICT
    sourceId: SourceId
    connectionVersion: Version
    engine: Literal["postgresql", "supabase", "mongodb"]
    sealed: SealedModel


class ResealBody(BaseModel):
    model_config = STRICT
    items: Annotated[list[ResealItem], Field(max_length=1000)]


class RetireBody(BaseModel):
    model_config = STRICT
    sourceId: SourceId


B = TypeVar("B", bound=BaseModel)


def parse_body(model: type[B], data: Any) -> B:
    try:
        return model.model_validate(data)
    except (ValidationError, ValueError):
        raise invalid_body() from None


@dataclass
class SourceService:
    """Stateless operations plus the loaded-source registry (stage 5)."""

    policy: EgressPolicy
    keyring: Keyring | None
    ca_dir: Path | None = None
    resolver: Resolver = system_resolver
    budget_s: float = 30.0
    retire_hook: Callable[[str], None] | None = None
    health_hook: Callable[[], list[dict[str, Any]]] | None = None
    extras: dict[str, Any] = field(default_factory=dict)
    loaded: LoadedSources = field(default_factory=LoadedSources)
    limits: ConnectionLimits = field(default_factory=ConnectionLimits)

    # --- helpers ------------------------------------------------------------

    def _keys(self) -> Keyring:
        if self.keyring is None:
            raise STORAGE_UNAVAILABLE
        return self.keyring

    def open_secret(self, body: SealedBody) -> tuple[ConnectionSettings, SecretStr]:
        settings = body.parsed()
        try:
            password = self._keys().open(
                body.sealed.secret(),
                body.sourceId,
                body.connectionVersion,
                settings.engine,
            )
        except SourceError as exc:
            if exc.code == "storage_unavailable":
                raise STORAGE_UNAVAILABLE from None
            raise InternalApiError(
                422,
                "SOURCE_CHECK_FAILED",
                "the credential could not be opened",
                "error",
            ) from None
        return settings, password

    async def run(self, func: Callable[[], T]) -> T:
        try:
            return await run_blocking(func, self.budget_s)
        except TimeoutError:
            raise source_unavailable("timeout") from None
        except InternalApiError:
            raise
        except SourceError as exc:
            raise source_unavailable(
                exc.code if exc.code != "internal" else "error"
            ) from None
        except Exception as exc:  # never a driver message
            logger.error("Source operation failed: %s", type(exc).__name__)
            raise source_unavailable("error") from None

    # --- stage 2 ------------------------------------------------------------

    async def seal(self, body: SealBody) -> dict[str, Any]:
        keys = self._keys()
        settings = body.parsed()
        inspection = await self.run(
            lambda: inspect_settings(
                settings,
                body.password,
                self.policy,
                ca_dir=self.ca_dir,
                resolver=self.resolver,
            )
        )
        sealed = None
        if inspection["status"] == "ok":
            sealed = keys.seal(
                body.password, body.sourceId, body.connectionVersion, settings.engine
            ).to_wire()
        return {"inspection": inspection, "sealed": sealed}

    async def inspect(self, body: SealedBody) -> dict[str, Any]:
        settings, password = self.open_secret(body)
        return await self.run(
            lambda: inspect_settings(
                settings,
                password,
                self.policy,
                ca_dir=self.ca_dir,
                resolver=self.resolver,
            )
        )

    def reseal(self, body: ResealBody) -> dict[str, Any]:
        keys = self._keys()
        items: list[dict[str, Any]] = []
        unknown: list[dict[str, Any]] = []
        for item in body.items:
            sealed = item.sealed.secret()
            if sealed.key_version not in keys.versions:
                unknown.append(
                    {
                        "sourceId": item.sourceId,
                        "connectionVersion": item.connectionVersion,
                    }
                )
                continue
            try:
                fresh = keys.reseal(
                    sealed, item.sourceId, item.connectionVersion, item.engine
                )
            except SourceError:
                continue
            items.append(
                {
                    "sourceId": item.sourceId,
                    "connectionVersion": item.connectionVersion,
                    "sealed": fresh.to_wire(),
                }
            )
        return {"items": items, "unknownKeyVersions": unknown}

    def retire(self, body: RetireBody) -> dict[str, Any]:
        self.loaded.retire(body.sourceId)
        if self.retire_hook is not None:
            self.retire_hook(body.sourceId)
        return {"retired": True}

    def health(self) -> dict[str, Any]:
        items = (
            self.health_hook()
            if self.health_hook is not None
            else self.loaded.health_items()
        )
        return {"items": items, "egress": self.policy.describe()}

    # --- stage 5: loading and per-request binding ------------------------------

    async def load(self, body: LoadBody) -> dict[str, Any]:
        """Unseal, re-check the read-only login, register ``(id, cv, mv)``."""
        mapping = body.document()
        settings, password = self.open_secret(body)
        started = time.monotonic()
        inspection = await self.run(
            lambda: inspect_settings(
                settings,
                password,
                self.policy,
                ca_dir=self.ca_dir,
                resolver=self.resolver,
            )
        )
        if inspection["status"] != "ok":
            raise InternalApiError(
                422,
                "SOURCE_CHECK_FAILED",
                "the source failed its checks",
                str(inspection["status"]),
            )
        latency_ms = int((time.monotonic() - started) * 1000)
        legacy = await self.legacy_check(settings, password, mapping)
        key = (body.sourceId, body.connectionVersion, body.mappingVersion)
        self.loaded.put(
            key, settings, password, mapping, latency_ms=latency_ms, legacy=legacy
        )
        states = evaluate(mapping, external=True)
        logger.info(
            "Loaded data source %s (connection %d, mapping %d, legacy profile %s)",
            body.sourceId,
            body.connectionVersion,
            body.mappingVersion,
            "yes" if legacy else "no",
        )
        return {
            "loaded": True,
            "capabilities": available_ids(states),
            "legacyProfile": legacy,
        }

    async def legacy_check(
        self,
        settings: ConnectionSettings,
        password: SecretStr,
        mapping: MappingDocument,
    ) -> bool:
        """Legacy_Profile, freshly checked on the source's data (P9-21).

        The static check runs first, so an incomplete mapping opens no second
        connection. Any failure leaves the profile off (fail closed).
        """
        if not statically_complete(mapping):
            return False

        def work(backend: Backend) -> bool:
            backends = {concept: backend for concept in CONCEPTS}
            return legacy_report(mapping, backends).available

        try:
            return await run_blocking(
                lambda: self.with_backend(settings, password, work), self.budget_s
            )
        except Exception as exc:  # never a driver message; the profile stays off
            logger.warning("Legacy profile check failed: %s", type(exc).__name__)
            return False

    def is_loaded(self, key: SourceKey) -> bool:
        return self.loaded.has(key)

    def legacy(self, key: SourceKey) -> bool | None:
        """Legacy_Profile of a loaded binding; None when ``key`` is not loaded."""
        entry = self.loaded.get(key)
        return None if entry is None else entry.legacy

    async def with_source(
        self, key: SourceKey, work: Callable[[SemanticSource], T]
    ) -> T:
        """Run ``work`` on the loaded source ``key`` over one fresh connection.

        Raises :class:`SourceNotLoaded` when ``key`` is not registered: an
        unknown binding is never answered from the internal stores.
        """
        entry = self.loaded.get(key)
        if entry is None:
            raise SourceNotLoaded()

        def call(backend: Backend) -> T:
            return work(
                SemanticSource(
                    kind="external",
                    label=EXTERNAL_LABEL,
                    mapping=entry.mapping,
                    mapping_version=key[2],
                    backends={concept: backend for concept in CONCEPTS},
                    as_of=lambda: datetime.now(timezone.utc),
                    as_of_policy=(
                        "mapped_field"
                        if entry.mapping.asOf.policy == "mapped_field"
                        else "request_time"
                    ),
                )
            )

        started = time.monotonic()
        try:
            result = await run_blocking(
                lambda: self.with_backend(entry.settings, entry.password, call),
                self.budget_s,
            )
        except BaseException:
            self.loaded.record(key, False, None)
            raise
        self.loaded.record(key, True, int((time.monotonic() - started) * 1000))
        return result

    # --- stage 3: discovery and preview ---------------------------------------

    def with_connection(
        self,
        settings: ConnectionSettings,
        password: SecretStr,
        work_pg: Callable[[Any], T],
        work_mongo: Callable[[Any], T],
    ) -> T:
        """Run ``work`` on one short-lived, policy-checked connection.

        At most ``poolMaxSize`` connections per source login are open at once
        (:class:`ConnectionLimits`); a caller that waits too long gets
        ``capacity``. The connection is closed in every case.
        """
        with self.limits.slot(settings):
            if isinstance(settings, MongoSettings):
                client, guard = mongo_client(
                    settings, password, self.policy, resolver=self.resolver
                )
                try:
                    check_mongo_members(client, guard, settings.database)
                    return work_mongo(client)
                finally:
                    client.close()
            pinned = PinnedPostgres(
                settings,
                password,
                self.policy,
                ca_dir=self.ca_dir,
                resolver=self.resolver,
            )
            conn = pinned.connect(autocommit=True)
            try:
                return work_pg(conn)
            finally:
                conn.close()

    def with_backend(
        self,
        settings: ConnectionSettings,
        password: SecretStr,
        work: Callable[[Backend], T],
    ) -> T:
        """Run ``work`` on a semantic backend over one short-lived connection."""

        def pg(conn: Any) -> T:
            return work(
                PostgresBackend(
                    connection=lambda: nullcontext(conn),
                    timeout_ms=settings.queryTimeoutMs,
                )
            )

        def mongo(client: Any) -> T:
            return work(
                MongoBackend(
                    client=client,
                    database=settings.database,
                    timeout_ms=settings.queryTimeoutMs,
                )
            )

        return self.with_connection(settings, password, pg, mongo)

    async def validate(self, body: ValidateBody) -> dict[str, Any]:
        mapping = body.document()
        settings, password = self.open_secret(body)

        def work(backend: Backend) -> dict[str, Any]:
            backends = {concept: backend for concept in CONCEPTS}
            return validation_report(mapping, body.discovery, backends)

        return await self.run(lambda: self.with_backend(settings, password, work))

    async def probe(self, body: ProbeBody) -> dict[str, Any]:
        mapping = body.document()
        settings, password = self.open_secret(body)

        def work(backend: Backend) -> dict[str, Any]:
            source = SemanticSource(
                kind="external",
                label="probe",
                mapping=mapping,
                mapping_version=None,
                backends={concept: backend for concept in CONCEPTS},
                as_of=lambda: datetime.now(timezone.utc),
            )
            probes = [
                source.probe(cap)
                for cap in CAPABILITIES
                if cap not in ("churn.prediction", "data_quality")
            ]
            return {"probes": probes[:10]}

        return await self.run(lambda: self.with_backend(settings, password, work))

    async def discover(self, body: SealedBody) -> dict[str, Any]:
        settings, password = self.open_secret(body)
        timeout = settings.queryTimeoutMs
        return await self.run(
            lambda: self.with_connection(
                settings,
                password,
                discover_postgres,
                lambda client: discover_mongo(client, settings.database, timeout),
            )
        )

    async def preview(self, body: PreviewBody) -> dict[str, Any]:
        settings, password = self.open_secret(body)
        timeout = settings.queryTimeoutMs
        relation = body.relation
        return await self.run(
            lambda: self.with_connection(
                settings,
                password,
                lambda conn: preview_postgres(
                    conn,
                    relation.schema_,
                    relation.name,
                    body.fields,
                    body.limit,
                    timeout,
                ),
                lambda client: preview_mongo(
                    client,
                    settings.database,
                    relation.name,
                    body.fields,
                    body.limit,
                    timeout,
                ),
            )
        )
