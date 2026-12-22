import io
import logging

import pytest

from app.config.log_config import configure_logging
from app.config.settings import load_settings
from app.security.redaction import RedactingFilter, redact_text, safe_url
from tests.conftest import TEST_SECRET


def test_redact_text_hides_secrets_and_url_credentials() -> None:
    text = (
        f"token={TEST_SECRET} url=postgresql://user:pw@db:5432/x "
        "other=mongodb+srv://a:b@c.net/d"
    )
    result = redact_text(text, [TEST_SECRET])
    assert TEST_SECRET not in result
    assert "user:pw" not in result and "a:b" not in result
    assert "postgresql://***@db:5432/x" in result


@pytest.mark.parametrize(
    ("url", "expected"),
    [
        ("postgresql://u:p@host:5432/db?sslmode=require", "postgresql://host:5432/db"),
        ("mongodb://u:p@h1:1,h2:2/db", "mongodb://h1:1,h2:2/db"),
        ("garbage", "<invalid>"),
    ],
)
def test_safe_url(url: str, expected: str) -> None:
    assert safe_url(url) == expected


def test_filter_redacts_formatted_arguments() -> None:
    record = logging.LogRecord(
        "app.x", logging.INFO, __file__, 1, "value=%s", (TEST_SECRET,), None
    )
    assert RedactingFilter([TEST_SECRET]).filter(record) is True
    assert TEST_SECRET not in record.getMessage()


def test_configured_logger_never_writes_secrets(valid_env: pytest.MonkeyPatch) -> None:
    valid_env.setenv(
        "BUSINESS_DB_URL", "postgresql://app_user:S3cretPw@db.local:5432/biz"
    )
    settings = load_settings(_env_file=None)
    stream = io.StringIO()
    configure_logging(settings, stream)
    log = logging.getLogger("app.test")
    log.warning("secret %s", TEST_SECRET)
    log.warning("db %s", "postgresql://app_user:S3cretPw@db.local:5432/biz")
    try:
        raise RuntimeError(f"failed with {TEST_SECRET}")
    except RuntimeError:
        log.exception("boom")
    output = stream.getvalue()
    assert output
    for hidden in (TEST_SECRET, "S3cretPw", "app_user"):
        assert hidden not in output


def test_configure_logging_is_idempotent(valid_env: pytest.MonkeyPatch) -> None:
    settings = load_settings(_env_file=None)
    configure_logging(settings, io.StringIO())
    configure_logging(settings, io.StringIO())
    marked = [
        handler
        for handler in logging.getLogger("app").handlers
        if getattr(handler, "_datamind_handler", False)
    ]
    assert len(marked) == 1
