"""Fixed error codes and driver-exception classification (app.datasources.errors)."""

from __future__ import annotations

import pytest
from psycopg import OperationalError, errors as pg_errors
from psycopg_pool import PoolClosed, PoolTimeout, TooManyRequests
from pymongo import errors as mongo_errors

from app.datasources.errors import (
    CODES,
    SourceError,
    classify_mongo,
    classify_postgres,
)

DRIVER_TEXT = 'connection to server at "db-secret-host" user "alice" pw=hunter2'


def test_codes_are_the_documented_set() -> None:
    assert CODES == {
        "unreachable",
        "timeout",
        "auth_failed",
        "tls_required",
        "tls_failed",
        "permission_denied",
        "not_read_only",
        "not_conformant",
        "egress_refused",
        "storage_unavailable",
        "not_loaded",
        "unsupported",
        "disabled",
        "unknown_source",
        "capacity",
        "internal",
    }


def test_source_error_shows_only_the_code() -> None:
    error = SourceError("timeout")
    assert str(error) == "timeout"
    assert repr(error) == "SourceError('timeout')"
    assert error.args == ("timeout",)
    assert SourceError("bogus").code == "internal"  # type: ignore[arg-type]


@pytest.mark.parametrize(
    "exc,code",
    [
        (pg_errors.lookup("28P01")(DRIVER_TEXT), "auth_failed"),
        (pg_errors.lookup("28000")(DRIVER_TEXT), "auth_failed"),
        (pg_errors.lookup("57014")(DRIVER_TEXT), "timeout"),
        (pg_errors.lookup("42501")(DRIVER_TEXT), "permission_denied"),
        (pg_errors.lookup("25006")(DRIVER_TEXT), "permission_denied"),
        (pg_errors.lookup("53300")(DRIVER_TEXT), "capacity"),
        (pg_errors.lookup("3D000")(DRIVER_TEXT), "unreachable"),
        (pg_errors.lookup("08006")(DRIVER_TEXT), "unreachable"),
        (pg_errors.lookup("42P01")(DRIVER_TEXT), "internal"),
        (OperationalError(DRIVER_TEXT + " failed: Connection refused"), "unreachable"),
        (OperationalError("connection failed: timeout expired"), "unreachable"),
        (
            OperationalError('FATAL:  password authentication failed for user "x"'),
            "auth_failed",
        ),
        (
            OperationalError(
                'no pg_hba.conf entry for host "h", user "u", no encryption'
            ),
            "tls_required",
        ),
        (
            OperationalError('no pg_hba.conf entry for host "h", SSL encryption'),
            "auth_failed",
        ),
        (
            OperationalError("server does not support SSL, but SSL was required"),
            "tls_failed",
        ),
        (OperationalError("SSL error: certificate verify failed"), "tls_failed"),
        (
            OperationalError(
                'server at "ssl-db.example.com" failed: Connection refused'
            ),
            "unreachable",
        ),
        (PoolTimeout(DRIVER_TEXT), "timeout"),
        (TooManyRequests(DRIVER_TEXT), "capacity"),
        (PoolClosed(DRIVER_TEXT), "disabled"),
        (TimeoutError(DRIVER_TEXT), "timeout"),
        (ConnectionRefusedError(DRIVER_TEXT), "unreachable"),
        (ValueError(DRIVER_TEXT), "internal"),
        (SourceError("capacity"), "capacity"),
    ],
)
def test_classify_postgres(exc: BaseException, code: str) -> None:
    assert classify_postgres(exc) == code
    error = SourceError(classify_postgres(exc))
    for text in (str(error), repr(error), repr(error.args)):
        assert "secret" not in text and "hunter2" not in text and "alice" not in text


@pytest.mark.parametrize(
    "exc,code",
    [
        (mongo_errors.OperationFailure(DRIVER_TEXT, code=18), "auth_failed"),
        (mongo_errors.OperationFailure(DRIVER_TEXT, code=13), "permission_denied"),
        (mongo_errors.OperationFailure(DRIVER_TEXT, code=50), "timeout"),
        (mongo_errors.OperationFailure(DRIVER_TEXT, code=2), "internal"),
        (mongo_errors.OperationFailure(DRIVER_TEXT), "internal"),
        (mongo_errors.ExecutionTimeout(DRIVER_TEXT, code=50), "timeout"),
        (mongo_errors.WTimeoutError(DRIVER_TEXT, code=64), "timeout"),
        (mongo_errors.ServerSelectionTimeoutError(DRIVER_TEXT), "unreachable"),
        (
            mongo_errors.ServerSelectionTimeoutError(
                "h:27017: SSL handshake failed: [SSL: CERTIFICATE_VERIFY_FAILED]"
            ),
            "tls_failed",
        ),
        (mongo_errors.NetworkTimeout(DRIVER_TEXT), "timeout"),
        (mongo_errors.AutoReconnect(DRIVER_TEXT), "unreachable"),
        (mongo_errors.ConnectionFailure(DRIVER_TEXT), "unreachable"),
        (mongo_errors.WaitQueueTimeoutError(DRIVER_TEXT), "capacity"),
        (mongo_errors.ConfigurationError(DRIVER_TEXT), "internal"),
        (mongo_errors.InvalidOperation(DRIVER_TEXT), "disabled"),
        (TimeoutError(DRIVER_TEXT), "timeout"),
        (OSError(DRIVER_TEXT), "unreachable"),
        (RuntimeError(DRIVER_TEXT), "internal"),
    ],
)
def test_classify_mongo(exc: BaseException, code: str) -> None:
    assert classify_mongo(exc) == code
    error = SourceError(classify_mongo(exc))
    for text in (str(error), repr(error), repr(error.args)):
        assert "secret" not in text and "hunter2" not in text and "alice" not in text


def test_raise_from_none_drops_the_driver_exception() -> None:
    try:
        try:
            raise OperationalError(DRIVER_TEXT)
        except OperationalError as exc:
            raise SourceError(classify_postgres(exc)) from None
    except SourceError as error:
        assert error.__cause__ is None
        assert error.__suppress_context__ is True
