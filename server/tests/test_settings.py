import pytest

from app.config.settings import ConfigurationError, Settings, load_settings
from tests.conftest import TEST_SECRET


def build(**overrides: object) -> Settings:
    """Load settings from the environment only (never from a local .env file)."""
    return load_settings(_env_file=None, **overrides)


def test_defaults(valid_env: pytest.MonkeyPatch) -> None:
    settings = build()
    assert settings.app_env == "development"
    assert settings.host == "127.0.0.1"
    assert settings.port == 8000
    assert settings.log_level == "INFO"
    assert settings.business_db_url is None
    assert settings.mongodb_uri is None
    assert settings.cors_origins == ()
    assert settings.is_production is False


def test_missing_secret_fails_fast(clean_env: pytest.MonkeyPatch) -> None:
    with pytest.raises(ConfigurationError) as error:
        build()
    assert "INTERNAL_SERVICE_SECRET: is required" in str(error.value)


@pytest.mark.parametrize("length", [0, 1, 31])
def test_short_secret_is_rejected_without_echoing_it(
    clean_env: pytest.MonkeyPatch, length: int
) -> None:
    value = "Qz9" * 11
    value = value[:length]
    clean_env.setenv("INTERNAL_SERVICE_SECRET", value)
    with pytest.raises(ConfigurationError) as error:
        build()
    assert "at least 32 characters" in str(error.value)
    if value:
        assert value not in str(error.value)


def test_secret_of_exactly_32_characters_is_accepted(
    clean_env: pytest.MonkeyPatch,
) -> None:
    secret = "aB3dE5gH7jK9mN1pQ3sT5vW7yZ9bC2eF"
    assert len(secret) == 32
    clean_env.setenv("INTERNAL_SERVICE_SECRET", secret)
    assert build().internal_service_secret.get_secret_value() == secret


@pytest.mark.parametrize(
    "secret",
    [
        "<generate-a-random-value-of-at-least-32-characters>",
        "replace-with-a-long-random-secret-value-1234",
        "has spaces inside the secret value 1234567890",
        "non-ascii-secret-with-\u00e9-character-1234567890",
        "a" * 40,
        "x" * 600,
    ],
)
def test_bad_secrets_are_rejected(clean_env: pytest.MonkeyPatch, secret: str) -> None:
    clean_env.setenv("INTERNAL_SERVICE_SECRET", secret)
    with pytest.raises(ConfigurationError) as error:
        build()
    assert secret not in str(error.value)


def test_env_example_placeholder_is_rejected(clean_env: pytest.MonkeyPatch) -> None:
    """Copying .env.example without editing it must not start the server."""
    from pathlib import Path

    example = Path(__file__).resolve().parent.parent / ".env.example"
    line = next(
        item
        for item in example.read_text(encoding="utf-8").splitlines()
        if item.startswith("INTERNAL_SERVICE_SECRET=")
    )
    clean_env.setenv("INTERNAL_SERVICE_SECRET", line.split("=", 1)[1])
    with pytest.raises(ConfigurationError):
        build()


def test_values_are_read_from_the_environment(valid_env: pytest.MonkeyPatch) -> None:
    valid_env.setenv("APP_ENV", "Production")
    valid_env.setenv("HOST", "0.0.0.0")
    valid_env.setenv("PORT", "9001")
    valid_env.setenv("LOG_LEVEL", "debug")
    settings = build()
    assert settings.app_env == "production"
    assert settings.is_production is True
    assert settings.host == "0.0.0.0"
    assert settings.port == 9001
    assert settings.log_level == "DEBUG"


@pytest.mark.parametrize(
    ("name", "value", "label"),
    [
        ("APP_ENV", "staging", "APP_ENV"),
        ("PORT", "0", "PORT"),
        ("PORT", "70000", "PORT"),
        ("PORT", "eight-thousand", "PORT"),
        ("HOST", "bad host!", "HOST"),
        ("HOST", "", "HOST"),
        ("LOG_LEVEL", "LOUD", "LOG_LEVEL"),
        ("MONGODB_DB", "bad name;drop", "MONGODB_DB"),
    ],
)
def test_malformed_values_are_rejected(
    valid_env: pytest.MonkeyPatch, name: str, value: str, label: str
) -> None:
    valid_env.setenv(name, value)
    with pytest.raises(ConfigurationError) as error:
        build()
    assert label in str(error.value)


@pytest.mark.parametrize(
    "url",
    [
        "postgresql://user:pw@localhost:5432/datamind_business",
        "postgres://user:pw@db.internal/datamind_business",
        "postgresql+psycopg://user:p%40ss@10.0.0.5:5432/biz?sslmode=require",
        "postgresql://user:pw@[::1]:5432/datamind_business",
    ],
)
def test_valid_postgres_urls(valid_env: pytest.MonkeyPatch, url: str) -> None:
    valid_env.setenv("BUSINESS_DB_URL", url)
    assert build().business_db_url is not None


@pytest.mark.parametrize(
    "url",
    [
        "mysql://user:pw@localhost/db",
        "postgresql://user:pw@/datamind",
        "postgresql://user:pw@localhost:5432",
        "postgresql://user:pw@localhost:5432/",
        "postgresql://user:pw@localhost:99999/db",
        "postgresql://user:pw@local host/db",
        "postgresql://user:pw@localhost/db/extra",
        "not a url",
    ],
)
def test_invalid_postgres_urls(valid_env: pytest.MonkeyPatch, url: str) -> None:
    valid_env.setenv("BUSINESS_DB_URL", url)
    with pytest.raises(ConfigurationError) as error:
        build()
    assert "BUSINESS_DB_URL" in str(error.value)
    assert "pw" not in str(error.value).replace("password", "")


@pytest.mark.parametrize(
    "uri",
    [
        "mongodb://user:pw@localhost:27017/datamind_activity",
        "mongodb://localhost",
        "mongodb://u:p@h1:27017,h2:27017,h3:27017/datamind_activity?replicaSet=rs0",
        "mongodb+srv://user:pw@cluster0.example.mongodb.net/datamind_activity",
    ],
)
def test_valid_mongodb_uris(valid_env: pytest.MonkeyPatch, uri: str) -> None:
    valid_env.setenv("MONGODB_URI", uri)
    assert build().mongodb_uri is not None


@pytest.mark.parametrize(
    "uri",
    [
        "http://localhost:27017/db",
        "mongodb://",
        "mongodb+srv://u:p@a.example.net,b.example.net/db",
        "mongodb+srv://u:p@a.example.net:27017/db",
        "mongodb://u:p@host:notaport/db",
        "mongodb://u:p@host:27017/bad name",
    ],
)
def test_invalid_mongodb_uris(valid_env: pytest.MonkeyPatch, uri: str) -> None:
    valid_env.setenv("MONGODB_URI", uri)
    with pytest.raises(ConfigurationError) as error:
        build()
    assert "MONGODB_URI" in str(error.value)


def test_blank_database_urls_mean_unset(valid_env: pytest.MonkeyPatch) -> None:
    valid_env.setenv("BUSINESS_DB_URL", "")
    valid_env.setenv("MONGODB_URI", "   ")
    settings = build()
    assert settings.business_db_url is None
    assert settings.mongodb_uri is None


def test_cors_origins_are_parsed_and_normalised(valid_env: pytest.MonkeyPatch) -> None:
    valid_env.setenv(
        "CORS_ORIGINS",
        " http://localhost:5173 , https://app.example.com,http://localhost:5173",
    )
    assert build().cors_origins == (
        "http://localhost:5173",
        "https://app.example.com",
    )


@pytest.mark.parametrize(
    "origin",
    [
        "*",
        "ftp://example.com",
        "https://example.com/path",
        "example.com",
        "https://u:p@x.com",
    ],
)
def test_bad_cors_origins_are_rejected(
    valid_env: pytest.MonkeyPatch, origin: str
) -> None:
    valid_env.setenv("CORS_ORIGINS", origin)
    with pytest.raises(ConfigurationError) as error:
        build()
    assert "CORS_ORIGINS" in str(error.value)


def test_secrets_never_appear_in_repr_or_summary(valid_env: pytest.MonkeyPatch) -> None:
    valid_env.setenv(
        "BUSINESS_DB_URL", "postgresql://app_user:S3cretPw@db.local:5432/biz"
    )
    valid_env.setenv(
        "MONGODB_URI", "mongodb://mongo_user:M0ngoPw@mongo.local:27017/act"
    )
    settings = build()
    shown = repr(settings) + str(settings) + str(settings.safe_summary())
    for hidden in (TEST_SECRET, "S3cretPw", "M0ngoPw", "app_user", "mongo_user"):
        assert hidden not in shown
    summary = settings.safe_summary()
    assert summary["business_db"] == "postgresql://db.local:5432/biz"
    assert summary["mongodb"] == "mongodb://mongo.local:27017/act"
    assert summary["internal_service_secret"] == "configured"
    # The real values stay available to the code that needs them.
    assert settings.business_db_url is not None
    assert "S3cretPw" in settings.business_db_url.get_secret_value()


def test_settings_are_immutable(valid_env: pytest.MonkeyPatch) -> None:
    settings = build()
    with pytest.raises(Exception):
        settings.port = 1  # type: ignore[misc]


def test_unknown_variables_in_env_file_are_ignored(
    valid_env: pytest.MonkeyPatch, tmp_path: pytest.TempPathFactory
) -> None:
    from pathlib import Path

    env_file = Path(str(tmp_path)) / ".env"
    env_file.write_text("SOMETHING_ELSE=1\nPORT=8123\n", encoding="utf-8")
    settings = load_settings(_env_file=str(env_file))
    assert settings.port == 8123
