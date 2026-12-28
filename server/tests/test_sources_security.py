"""External source security: egress policy, sealing, pinned connections and the
``/internal/v1/sources/*`` stage 2 endpoints (EDS-8, EDS-9, D9 rule 1)."""

from __future__ import annotations

import base64
import ipaddress
import json
from typing import Any

import pytest
from fastapi.testclient import TestClient
from pydantic import SecretStr, ValidationError

from app.config.settings import ConfigurationError, load_settings
from app.datasources import connection as conn_mod
from app.datasources.connection import (
    MemberGuard,
    MongoSettings,
    PinnedPostgres,
    PostgresSettings,
    SupabaseSettings,
    mongo_client,
    parse_settings,
)
from app.datasources.egress import (
    EgressPolicy,
    build_policy,
    parse_allowed_cidrs,
    resolve_checked,
)
from app.datasources.errors import SourceError
from app.datasources.sealing import SealedSecret, parse_keyring
from app.main import create_app
from tests.tokens import bearer, make_token

KEY1 = "v1:" + base64.b64encode(bytes(range(32))).decode()
KEY2 = "v2:" + base64.b64encode(bytes(range(100, 132))).decode()
SOURCE = "3f2b8c1e-7a4d-4e9b-8c21-5d6e7f8a9b0c"
OTHER = "4a3b8c1e-7a4d-4e9b-8c21-5d6e7f8a9b0d"
PASSWORD = "S3cret-Pa55-for-tests-only"

PG = {
    "engine": "postgresql",
    "host": "db.example.com",
    "port": 5432,
    "database": "billing",
    "username": "datamind_reader",
    "tlsMode": "verify-full",
    "caBundleId": None,
    "connectTimeoutMs": 5000,
    "queryTimeoutMs": 5000,
    "poolMaxSize": 2,
}
MONGO = {
    "engine": "mongodb",
    "hosts": ["93.184.215.10:27017"],
    "database": "app",
    "username": "reader",
    "authSource": "admin",
    "tls": True,
    "replicaSet": None,
    "connectTimeoutMs": 5000,
    "queryTimeoutMs": 5000,
    "poolMaxSize": 2,
}


def resolver(*answers: str) -> Any:
    return lambda host, port: list(answers)


PUBLIC = EgressPolicy()


# --- egress ----------------------------------------------------------------


@pytest.mark.parametrize(
    "address",
    [
        "127.0.0.1",
        "::1",
        "::ffff:127.0.0.1",
        "169.254.169.254",
        "fd00:ec2::254",
        "100.100.100.200",
        "169.254.10.1",
        "fe80::1",
        "0.0.0.0",
        "224.0.0.1",
        "255.255.255.255",
        "10.0.0.5",
        "192.168.1.2",
        "172.16.0.1",
        "100.64.0.1",
        "fc00::1",
        "64:ff9b::a9fe:a9fe",
    ],
)
def test_public_policy_refuses_internal_addresses(address: str) -> None:
    with pytest.raises(SourceError) as caught:
        PUBLIC.check_address(ipaddress.ip_address(address))
    assert caught.value.code == "egress_refused"


def test_public_addresses_are_allowed() -> None:
    PUBLIC.check_address(ipaddress.ip_address("93.184.215.10"))
    PUBLIC.check_address(ipaddress.ip_address("2606:4700::1111"))


def test_private_ranges_need_the_operator_allowlist() -> None:
    policy = EgressPolicy(allowed_cidrs=parse_allowed_cidrs(["10.20.0.0/16"]))
    policy.check_address(ipaddress.ip_address("10.20.3.4"))
    with pytest.raises(SourceError):
        policy.check_address(ipaddress.ip_address("10.21.0.1"))
    # Metadata and link-local stay refused whatever the allowlist says.
    with pytest.raises(SourceError):
        policy.check_address(ipaddress.ip_address("169.254.169.254"))


@pytest.mark.parametrize(
    "cidr", ["169.254.0.0/16", "127.0.0.0/8", "0.0.0.0/0", "::/0", "fe80::/64"]
)
def test_allowlist_cannot_open_refused_ranges(cidr: str) -> None:
    with pytest.raises(ValueError):
        parse_allowed_cidrs([cidr])


def test_loopback_only_with_the_test_flag_outside_production() -> None:
    policy = build_policy(
        app_env="test",
        allowed_cidrs=(),
        loopback_for_tests=True,
        mongodb_egress_enforced=False,
    )
    policy.check_address(ipaddress.ip_address("127.0.0.1"))
    with pytest.raises(ValueError):
        build_policy(
            app_env="production",
            allowed_cidrs=(),
            loopback_for_tests=True,
            mongodb_egress_enforced=False,
        )


def test_every_dns_answer_is_checked_dns_rebinding() -> None:
    with pytest.raises(SourceError) as caught:
        resolve_checked(
            PUBLIC,
            "db.example.com",
            5432,
            resolver=resolver("93.184.215.10", "10.0.0.1"),
        )
    assert caught.value.code == "egress_refused"
    assert resolve_checked(
        PUBLIC, "db.example.com", 5432, resolver=resolver("93.184.215.10")
    ) == (ipaddress.ip_address("93.184.215.10"),)


def test_resolution_failure_is_unreachable() -> None:
    def fail(host: str, port: int) -> list[str]:
        raise OSError("no such host")

    with pytest.raises(SourceError) as caught:
        resolve_checked(PUBLIC, "nowhere.example", 5432, resolver=fail)
    assert caught.value.code == "unreachable"


def test_settings_refuse_the_loopback_flag_in_production(
    valid_env: pytest.MonkeyPatch,
) -> None:
    valid_env.setenv("APP_ENV", "production")
    valid_env.setenv("DATA_SOURCE_ALLOW_LOOPBACK_FOR_TESTS", "true")
    with pytest.raises(ConfigurationError) as caught:
        load_settings(_env_file=None)
    assert "DATA_SOURCE_ALLOW_LOOPBACK_FOR_TESTS" in str(caught.value)


def test_settings_keys_are_secret_and_validated(valid_env: pytest.MonkeyPatch) -> None:
    valid_env.setenv("DATA_SOURCE_MASTER_KEYS", f"{KEY2},{KEY1}")
    settings = load_settings(_env_file=None)
    raw = KEY2.split(":", 1)[1]
    assert raw in settings.secret_values()
    assert raw not in json.dumps(settings.safe_summary())
    keyring = settings.source_keyring()
    assert keyring is not None and keyring.current_version == "v2"
    valid_env.setenv("DATA_SOURCE_MASTER_KEYS", "v1:dG9vLXNob3J0")
    with pytest.raises(ConfigurationError) as caught:
        load_settings(_env_file=None)
    assert "dG9vLXNob3J0" not in str(caught.value)


# --- sealing ---------------------------------------------------------------


def test_sealing_round_trip_and_binding() -> None:
    keys = parse_keyring(KEY1)
    sealed = keys.seal(SecretStr(PASSWORD), SOURCE, 1, "postgresql")
    assert PASSWORD.encode() not in sealed.ciphertext
    assert len(sealed.nonce) == 12 and len(sealed.tag) == 16
    assert PASSWORD not in repr(sealed) and PASSWORD not in json.dumps(sealed.to_wire())
    wire = SealedSecret.from_wire(sealed.to_wire())
    assert keys.open(wire, SOURCE, 1, "postgresql").get_secret_value() == PASSWORD
    for source, version, engine in (
        (OTHER, 1, "postgresql"),
        (SOURCE, 2, "postgresql"),
        (SOURCE, 1, "mongodb"),
    ):
        with pytest.raises(SourceError):
            keys.open(wire, source, version, engine)
    again = keys.seal(SecretStr(PASSWORD), SOURCE, 1, "postgresql")
    assert again.nonce != sealed.nonce


def test_tampering_and_incomplete_parts_are_refused() -> None:
    keys = parse_keyring(KEY1)
    wire = keys.seal(SecretStr(PASSWORD), SOURCE, 1, "postgresql").to_wire()
    tag = bytearray(base64.b64decode(wire["tag"]))
    tag[0] ^= 1
    bad = {**wire, "tag": base64.b64encode(bytes(tag)).decode()}
    with pytest.raises(SourceError):
        keys.open(SealedSecret.from_wire(bad), SOURCE, 1, "postgresql")
    for broken in (
        {**wire, "nonce": base64.b64encode(b"short").decode()},
        {k: v for k, v in wire.items() if k != "tag"},
        {**wire, "keyVersion": "1"},
    ):
        with pytest.raises(SourceError):
            SealedSecret.from_wire(broken)


def test_rotation_reseals_under_the_newest_key() -> None:
    old = parse_keyring(KEY1)
    sealed = old.seal(SecretStr(PASSWORD), SOURCE, 1, "postgresql")
    both = parse_keyring(f"{KEY2},{KEY1}")
    fresh = both.reseal(sealed, SOURCE, 1, "postgresql")
    assert fresh.key_version == "v2"
    assert both.open(fresh, SOURCE, 1, "postgresql").get_secret_value() == PASSWORD
    with pytest.raises(SourceError) as caught:
        old.open(fresh, SOURCE, 1, "postgresql")
    assert caught.value.code == "storage_unavailable"


def test_keyring_errors_never_show_key_material() -> None:
    for value in ("", "v1", "x1:" + KEY1[3:], "v1:not-base64!!", f"{KEY1},{KEY1}"):
        with pytest.raises(ValueError) as caught:
            parse_keyring(value)
        assert KEY1[3:] not in str(caught.value)


# --- connection settings and pinned connections ----------------------------


def test_settings_have_no_url_and_refuse_weak_tls() -> None:
    parse_settings(PG)
    for bad in (
        {**PG, "url": "postgresql://u:p@h/db"},
        {**PG, "password": "x"},
        {**PG, "tlsMode": "require"},
        {**PG, "tlsMode": "disable"},
        {**MONGO, "hosts": ["cluster0.abc.mongodb+srv.net"]},
        {**MONGO, "hosts": ["db.example.com"], "tls": False},
        {
            **PG,
            "engine": "supabase",
            "connectionMode": "direct",
            "projectRef": "abcdefghijklmnopqrst",
            "tlsMode": "disable",
        },
    ):
        with pytest.raises((ValidationError, ValueError)):
            parse_settings(bad)


def test_postgres_is_pinned_to_the_validated_address_with_verify_full() -> None:
    settings = PostgresSettings.model_validate(PG)
    pinned = PinnedPostgres(
        settings, SecretStr(PASSWORD), PUBLIC, resolver=resolver("93.184.215.7")
    )
    kwargs = pinned.kwargs()
    assert kwargs["host"] == "db.example.com"
    assert kwargs["hostaddr"] == "93.184.215.7"
    assert kwargs["sslmode"] == "verify-full"
    assert kwargs["sslrootcert"] == "system"
    assert "default_transaction_read_only=on" in kwargs["options"]


class FakeInfo:
    def __init__(self, hostaddr: str) -> None:
        self.hostaddr = hostaddr


class FakeConn:
    def __init__(self, hostaddr: str) -> None:
        self.info = FakeInfo(hostaddr)
        self.closed = False

    def close(self) -> None:
        self.closed = True


def test_the_connected_peer_must_be_the_pinned_address() -> None:
    settings = PostgresSettings.model_validate(PG)
    pinned = PinnedPostgres(
        settings, SecretStr(PASSWORD), PUBLIC, resolver=resolver("93.184.215.7")
    )
    made: list[FakeConn] = []

    def connect(**kwargs: Any) -> Any:
        made.append(FakeConn("10.0.0.9"))
        return made[-1]

    with pytest.raises(SourceError) as caught:
        pinned.connect(connect=connect)
    assert caught.value.code == "egress_refused"
    assert made[0].closed

    def same(**kwargs: Any) -> Any:
        return FakeConn("93.184.215.7")

    good: Any = pinned.connect(connect=same)
    assert isinstance(good, FakeConn)


def test_tls_off_needs_loopback_and_the_test_flag() -> None:
    local = PostgresSettings.model_validate(
        {**PG, "host": "localhost", "tlsMode": "disable"}
    )
    with pytest.raises(SourceError):
        PinnedPostgres(
            local, SecretStr(PASSWORD), PUBLIC, resolver=resolver("127.0.0.1")
        )
    test_policy = EgressPolicy(loopback_for_tests=True)
    pinned = PinnedPostgres(
        local, SecretStr(PASSWORD), test_policy, resolver=resolver("127.0.0.1")
    )
    assert pinned.kwargs()["sslmode"] == "disable"


def test_supabase_transaction_pooler_has_no_session_state() -> None:
    sb = SupabaseSettings.model_validate(
        {
            **PG,
            "engine": "supabase",
            "host": "aws-0-eu-west-2.pooler.supabase.com",
            "port": 6543,
            "username": "datamind_reader.abcdefghijklmnopqrst",
            "connectionMode": "transaction_pooler",
            "projectRef": "abcdefghijklmnopqrst",
        }
    )
    pinned = PinnedPostgres(
        sb, SecretStr(PASSWORD), PUBLIC, resolver=resolver("93.184.215.8")
    )
    assert "options" not in pinned.kwargs()
    assert pinned.prepare_threshold is None
    with pytest.raises(ValidationError):
        SupabaseSettings.model_validate({**sb.model_dump(), "port": 5432})


REF = "abcdefghijklmnopqrst"
SUPABASE_PRESETS = {
    "direct": {"host": f"db.{REF}.supabase.co", "port": 5432, "username": "dm_ro"},
    "session_pooler": {
        "host": "aws-1-eu-central-1.pooler.supabase.com",
        "port": 5432,
        "username": f"dm_ro.{REF}",
    },
    "transaction_pooler": {
        "host": "aws-0-us-east-1.pooler.supabase.com",
        "port": 6543,
        "username": f"dm_ro.{REF}",
    },
}


def supabase(mode: str, **over: Any) -> dict[str, Any]:
    return {
        **PG,
        "engine": "supabase",
        "database": "postgres",
        "connectionMode": mode,
        "projectRef": REF,
        **SUPABASE_PRESETS.get(mode, {}),
        **over,
    }


@pytest.mark.parametrize("mode", sorted(SUPABASE_PRESETS))
def test_supabase_presets_are_accepted(mode: str) -> None:
    settings = SupabaseSettings.model_validate(supabase(mode))
    pinned = PinnedPostgres(
        settings, SecretStr(PASSWORD), PUBLIC, resolver=resolver("93.184.215.8")
    )
    kwargs = pinned.kwargs()
    assert kwargs["sslmode"] == "verify-full"
    assert ("options" in kwargs) == (mode != "transaction_pooler")


def test_the_dedicated_pooler_uses_the_project_host_and_the_plain_role() -> None:
    SupabaseSettings.model_validate(
        supabase("transaction_pooler", host=f"db.{REF}.supabase.co", username="dm_ro")
    )
    with pytest.raises(ValidationError):
        SupabaseSettings.model_validate(
            supabase(
                "transaction_pooler",
                host=f"db.{REF}.supabase.co",
                username=f"dm_ro.{REF}",
            )
        )


@pytest.mark.parametrize(
    "bad",
    [
        supabase("direct", host="aws-0-eu-west-2.pooler.supabase.com"),
        supabase("direct", host="db.otherprojectrefxxxxx.supabase.co"),
        supabase("direct", username=f"dm_ro.{REF}"),
        supabase("session_pooler", username="dm_ro"),
        supabase("session_pooler", username="dm_ro.otherprojectrefxxxxx"),
        supabase("session_pooler", host=f"db.{REF}.supabase.co"),
        supabase("session_pooler", host="pooler.evil.example.com"),
        supabase("transaction_pooler", port=5432),
        supabase("direct", username="postgres"),
        supabase("session_pooler", username=f"service_role.{REF}"),
        supabase("session_pooler", username=f"authenticated.{REF}"),
        supabase("direct", username="anon"),
        supabase("direct", tlsMode="require"),
    ],
)
def test_supabase_settings_that_fit_no_preset_are_refused(bad: dict[str, Any]) -> None:
    with pytest.raises((ValidationError, ValueError)):
        parse_settings(bad)


def test_mongodb_names_need_the_egress_attestation() -> None:
    named = MongoSettings.model_validate({**MONGO, "hosts": ["db.example.com:27017"]})
    with pytest.raises(SourceError) as caught:
        mongo_client(
            named, SecretStr(PASSWORD), PUBLIC, resolver=resolver("93.184.215.10")
        )
    assert caught.value.code == "egress_refused"
    seen: dict[str, Any] = {}

    def factory(**kwargs: Any) -> Any:
        seen.update(kwargs)
        return object()

    literal = MongoSettings.model_validate(MONGO)
    mongo_client(literal, SecretStr(PASSWORD), PUBLIC, factory=factory)
    assert seen["directConnection"] is True and seen["tls"] is True
    attested = EgressPolicy(mongodb_hostnames=True)
    seen.clear()
    mongo_client(
        named,
        SecretStr(PASSWORD),
        attested,
        resolver=resolver("93.184.215.10"),
        factory=factory,
    )
    assert "directConnection" not in seen
    with pytest.raises(SourceError):
        mongo_client(
            named,
            SecretStr(PASSWORD),
            attested,
            resolver=resolver("10.1.1.1"),
            factory=factory,
        )


def test_discovered_members_outside_policy_are_refused() -> None:
    guard = MemberGuard(EgressPolicy(mongodb_hostnames=True), resolver("10.0.0.3"))
    with pytest.raises(SourceError):
        guard.check_member("internal-member.example", 27017)
    literal_only = MemberGuard(PUBLIC, resolver("93.184.215.11"))
    with pytest.raises(SourceError):
        literal_only.check_member("member.example", 27017)


# --- /internal/v1/sources ----------------------------------------------------


def app_client(env: pytest.MonkeyPatch, keys: str | None = KEY1) -> TestClient:
    if keys:
        env.setenv("DATA_SOURCE_MASTER_KEYS", keys)
    return TestClient(create_app(load_settings(_env_file=None)))


def post(client: TestClient, path: str, body: Any, role: str = "ADMIN") -> Any:
    return client.post(
        f"/internal/v1/sources/{path}",
        content=json.dumps(body),
        headers={**bearer(make_token(role=role)), "Content-Type": "application/json"},
    )


OK_INSPECTION = {
    "status": "ok",
    "reachable": True,
    "readOnly": True,
    "violations": [],
    "tls": "verify-full",
    "latencyMs": 12,
    "checkedAt": "2026-12-27T10:00:00.000Z",
}


def test_seal_requires_master_keys(valid_env: pytest.MonkeyPatch) -> None:
    client = app_client(valid_env, keys=None)
    body = {
        "sourceId": SOURCE,
        "connectionVersion": 1,
        "settings": PG,
        "password": PASSWORD,
    }
    response = post(client, "seal", body)
    assert response.status_code == 503
    assert response.json()["code"] == "SOURCE_STORAGE_UNAVAILABLE"
    assert PASSWORD not in response.text


def test_seal_inspects_then_seals_and_never_echoes_the_password(
    valid_env: pytest.MonkeyPatch, monkeypatch: pytest.MonkeyPatch
) -> None:
    client = app_client(valid_env)
    monkeypatch.setattr(
        "app.services.sources.inspect_settings", lambda *a, **k: dict(OK_INSPECTION)
    )
    body = {
        "sourceId": SOURCE,
        "connectionVersion": 1,
        "settings": PG,
        "password": PASSWORD,
    }
    response = post(client, "seal", body)
    assert response.status_code == 200, response.text
    data = response.json()
    assert data["inspection"]["status"] == "ok"
    assert PASSWORD not in response.text
    sealed = SealedSecret.from_wire(data["sealed"])
    assert (
        parse_keyring(KEY1).open(sealed, SOURCE, 1, "postgresql").get_secret_value()
        == PASSWORD
    )
    # A failed inspection stores nothing.
    monkeypatch.setattr(
        "app.services.sources.inspect_settings",
        lambda *a, **k: {
            **OK_INSPECTION,
            "status": "not_read_only",
            "readOnly": False,
            "violations": ["role:superuser"],
        },
    )
    assert post(client, "seal", body).json()["sealed"] is None
    # Re-inspection opens the stored ciphertext; a moved ciphertext is refused.
    monkeypatch.setattr(
        "app.services.sources.inspect_settings", lambda *a, **k: dict(OK_INSPECTION)
    )
    ref = {
        "sourceId": SOURCE,
        "connectionVersion": 1,
        "settings": PG,
        "sealed": data["sealed"],
    }
    assert post(client, "inspect", ref).json()["status"] == "ok"
    moved = post(client, "inspect", {**ref, "sourceId": OTHER})
    assert moved.status_code == 422 and moved.json()["code"] == "SOURCE_CHECK_FAILED"


def test_source_endpoints_are_admin_only_and_strict(
    valid_env: pytest.MonkeyPatch,
) -> None:
    client = app_client(valid_env)
    body = {
        "sourceId": SOURCE,
        "connectionVersion": 1,
        "settings": PG,
        "password": PASSWORD,
    }
    for role in ("DATA_ANALYST", "VIEWER"):
        assert post(client, "seal", body, role).status_code == 403
    assert post(client, "seal", {**body, "url": "postgres://x"}).status_code == 400
    assert (
        post(
            client, "seal", {**body, "settings": {**PG, "tlsMode": "require"}}
        ).status_code
        == 400
    )
    assert (
        client.post("/internal/v1/sources/seal", content=json.dumps(body)).status_code
        == 401
    )


def test_health_reports_the_effective_egress_policy(
    valid_env: pytest.MonkeyPatch,
) -> None:
    valid_env.setenv("DATA_SOURCE_ALLOWED_CIDRS", "10.20.0.0/16")
    client = app_client(valid_env)
    response = client.get(
        "/internal/v1/sources/health", headers=bearer(make_token(role="ADMIN"))
    )
    assert response.json() == {
        "items": [],
        "egress": {
            "allowedCidrs": ["10.20.0.0/16"],
            "loopbackForTests": False,
            "mongodbHostnames": False,
        },
    }


def test_reseal_lists_unknown_key_versions(valid_env: pytest.MonkeyPatch) -> None:
    client = app_client(valid_env, keys=f"{KEY2},{KEY1}")
    old = (
        parse_keyring(KEY1).seal(SecretStr(PASSWORD), SOURCE, 1, "postgresql").to_wire()
    )
    stray = {**old, "keyVersion": "v9"}
    response = post(
        client,
        "reseal",
        {
            "items": [
                {
                    "sourceId": SOURCE,
                    "connectionVersion": 1,
                    "engine": "postgresql",
                    "sealed": old,
                },
                {
                    "sourceId": OTHER,
                    "connectionVersion": 3,
                    "engine": "postgresql",
                    "sealed": stray,
                },
            ]
        },
    )
    data = response.json()
    assert data["unknownKeyVersions"] == [{"sourceId": OTHER, "connectionVersion": 3}]
    assert data["items"][0]["sealed"]["keyVersion"] == "v2"
    assert PASSWORD not in response.text


def test_inspection_maps_failures_to_fixed_statuses() -> None:
    def refuse(**kwargs: Any) -> Any:
        raise OSError('connection to server at "secret-host" failed')

    settings = PostgresSettings.model_validate({**PG, "host": "93.184.215.9"})
    pinned = PinnedPostgres(
        settings, SecretStr(PASSWORD), PUBLIC, resolver=resolver("93.184.215.9")
    )
    with pytest.raises(SourceError) as caught:
        pinned.connect(connect=refuse)
    assert "secret-host" not in str(caught.value)
    blocked = conn_mod.inspect_settings(
        PostgresSettings.model_validate({**PG, "host": "10.0.0.1"}),
        SecretStr(PASSWORD),
        PUBLIC,
    )
    assert blocked["status"] == "egress_refused"


def test_sources_router_matches_the_contract() -> None:
    from app.api.sources import router
    from tests.test_rest_contract import INTERNAL

    routed = {
        (next(iter(set(getattr(r, "methods", set())) - {"HEAD"})), getattr(r, "path"))
        for r in router.routes
    }
    expected = {
        (e["method"], e["path"])
        for name, e in INTERNAL.items()
        if name.startswith("internal.sources.")
    }
    assert routed == expected
