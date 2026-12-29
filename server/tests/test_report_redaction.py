"""The pytest report redaction hook masks secrets in failure reports."""

from __future__ import annotations

from pathlib import Path

import pytest

from tests.report_redaction import redact, register_secrets, secret_parts

MARKER = "RptMarker5kQ2pw"
SERVER_DIR = Path(__file__).resolve().parents[1]


def test_secret_parts_include_raw_and_decoded_password() -> None:
    url = "postgresql://u:a%40bcd@h/db"
    assert secret_parts(url) == {url, "a%40bcd", "a@bcd"}
    assert secret_parts("abc") == set()


def test_registered_secret_is_redacted() -> None:
    register_secrets([f"postgresql://u:{MARKER}@h/db"])
    assert MARKER not in redact(f"value {MARKER} and postgresql://u:{MARKER}@h/db")


def test_failing_test_report_hides_fixture_url_and_output(
    pytester: pytest.Pytester, monkeypatch: pytest.MonkeyPatch
) -> None:
    url = f"postgresql://datamind_test_owner:{MARKER}@127.0.0.1:5432/x_test"
    monkeypatch.setenv("DATAMIND_DESTRUCTIVE_TEST_BUSINESS_OWNER_URL", url)
    pytester.makeconftest(
        "from tests.conftest import pytest_runtest_makereport  # noqa: F401\n"
        "import pytest, os\n"
        "@pytest.fixture\n"
        "def target():\n"
        "    name = 'DATAMIND_DESTRUCTIVE_TEST_BUSINESS_OWNER_URL'\n"
        "    return {'url': os.environ[name]}\n"
    )
    pytester.makepyfile(
        "import os\n"
        "def test_leaks(target):\n"
        "    print('captured', target['url'])\n"
        "    assert target == {}\n"
    )
    monkeypatch.syspath_prepend(str(SERVER_DIR))
    from tests.report_redaction import register_environment

    register_environment()
    result = pytester.runpytest_inprocess("-p", "no:cacheprovider", "-l")
    result.assert_outcomes(failed=1)
    text = result.stdout.str() + result.stderr.str()
    assert "test_leaks" in text
    assert MARKER not in text
