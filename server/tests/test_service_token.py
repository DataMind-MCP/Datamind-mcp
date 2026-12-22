"""P2-06: unit tests for the service-token verifier (mirrors the Host verifier)."""

import time

import pytest

from app.security.rbac import can_call_tool, is_contract_tool
from app.security.service_token import (
    InvalidServiceToken,
    ReplayGuard,
    ServiceTokenVerifier,
)
from tests.conftest import TEST_SECRET
from tests.tokens import make_token

NOW = 1_800_000_000


def verifier(replay: bool = False) -> ServiceTokenVerifier:
    return ServiceTokenVerifier(
        TEST_SECRET,
        clock=lambda: NOW,
        replay_guard=ReplayGuard() if replay else None,
    )


def reason(token: str, *, replay: bool = False) -> str:
    with pytest.raises(InvalidServiceToken) as error:
        verifier(replay).verify(token)
    assert TEST_SECRET not in str(error.value)
    return error.value.reason


@pytest.mark.parametrize("role", ["ADMIN", "DATA_ANALYST", "VIEWER"])
def test_valid_token_for_each_role(role: str) -> None:
    identity = verifier().verify(make_token(sub="u-42", role=role, iat=NOW))
    assert (identity.sub, identity.role) == ("u-42", role)
    assert identity.exp - identity.iat == 60
    assert identity.is_host_connection is False


def test_host_connection_identity() -> None:
    identity = verifier().verify(
        make_token(sub="datamind-host", role="VIEWER", iat=NOW)
    )
    assert identity.is_host_connection is True


@pytest.mark.parametrize(
    "token",
    ["", "abc", "a.b", "a.b.c.d", "a.b.c!", "x" * 2049, "...", "a..c"],
)
def test_malformed_tokens(token: str) -> None:
    assert reason(token) in {"malformed", "bad_signature"}


def test_wrong_secret() -> None:
    other = "another-secret-value-that-is-long-enough-0123456789"
    assert reason(make_token(other, iat=NOW)) == "bad_signature"


def test_tampered_payload_is_rejected() -> None:
    header, _, signature = make_token(iat=NOW).split(".")
    _, payload, _ = make_token(role="ADMIN", iat=NOW).split(".")
    assert reason(f"{header}.{payload}.{signature}") == "bad_signature"


@pytest.mark.parametrize("alg", ["none", "HS512", "RS256"])
def test_only_hs256_is_accepted(alg: str) -> None:
    token = make_token(iat=NOW, header={"alg": alg, "typ": "JWT"})
    assert reason(token) == "bad_header"


@pytest.mark.parametrize(
    ("kwargs", "expected"),
    [
        ({"iss": "someone-else"}, "bad_issuer"),
        ({"aud": "datamind-api"}, "bad_audience"),
        ({"role": "ROOT"}, "bad_claims"),
        ({"sub": ""}, "bad_claims"),
        ({"drop": ("jti",)}, "bad_claims"),
        ({"drop": ("sub",)}, "bad_claims"),
        ({"drop": ("exp",)}, "bad_claims"),
        ({"overrides": {"iat": "now"}}, "bad_claims"),
        ({"overrides": {"exp": True}}, "bad_claims"),
        ({"overrides": {"aud": ["datamind-mcp"]}}, "bad_audience"),
        ({"ttl": 61}, "bad_lifetime"),
        ({"ttl": 0}, "bad_lifetime"),
        ({"ttl": -5}, "bad_lifetime"),
    ],
)
def test_bad_claims(kwargs: dict[str, object], expected: str) -> None:
    assert reason(make_token(iat=NOW, **kwargs)) == expected  # type: ignore[arg-type]


def test_clock_skew_rules_match_the_host() -> None:
    # Issued up to 5 s in the future is fine; more is not.
    assert verifier().verify(make_token(iat=NOW + 5))
    assert reason(make_token(iat=NOW + 6)) == "issued_in_future"
    # exp + 5 <= now means expired: 64 s after issue is still valid, 65 s is not.
    assert verifier().verify(make_token(iat=NOW - 64))
    assert reason(make_token(iat=NOW - 65)) == "expired"
    assert reason(make_token(iat=NOW - 120)) == "expired"


def test_replayed_jti_is_rejected() -> None:
    check = verifier(replay=True)
    token = make_token(iat=NOW, jti="same-id")
    check.verify(token)
    assert verifier().verify(token)  # a verifier without the guard accepts it
    with pytest.raises(InvalidServiceToken) as error:
        check.verify(token)
    assert error.value.reason == "replayed"


def test_replay_guard_forgets_expired_entries() -> None:
    guard = ReplayGuard()
    assert guard.check_and_remember("a", expires_at=100, now=50)
    assert not guard.check_and_remember("a", expires_at=100, now=60)
    assert guard.check_and_remember("a", expires_at=200, now=150)


def test_replay_guard_is_bounded() -> None:
    guard = ReplayGuard(max_entries=3)
    for index in range(10):
        assert guard.check_and_remember(f"id-{index}", expires_at=1e12, now=0)
    assert len(guard._seen) <= 3


def test_short_secret_is_refused() -> None:
    with pytest.raises(ValueError):
        ServiceTokenVerifier("short")


def test_real_clock_accepts_a_fresh_token() -> None:
    assert ServiceTokenVerifier(TEST_SECRET).verify(make_token(iat=time.time()))


@pytest.mark.parametrize(
    ("role", "tool", "allowed"),
    [
        ("VIEWER", "get_customer_metrics", True),
        ("VIEWER", "retrieve_domain_context", True),
        ("VIEWER", "search_activity_logs", False),
        ("VIEWER", "predict_churn", False),
        ("DATA_ANALYST", "search_activity_logs", True),
        ("DATA_ANALYST", "predict_churn", True),
        ("ADMIN", "predict_churn", True),
        ("ADMIN", "execute_sql", False),
        ("ROOT", "get_customer_metrics", False),
    ],
)
def test_rbac_matrix_matches_the_host(role: str, tool: str, allowed: bool) -> None:
    assert can_call_tool(role, tool) is allowed


def test_contract_tool_list() -> None:
    assert is_contract_tool("predict_churn")
    assert not is_contract_tool("execute_sql")
