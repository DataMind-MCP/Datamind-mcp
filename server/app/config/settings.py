"""Validated settings for the DataMind Python service.

Rules (see CONTRACT_DECISIONS.md, D1 and D9):

* ``INTERNAL_SERVICE_SECRET`` is required and must be at least 32 printable ASCII
  characters. The Host signs service tokens with the same value.
* Database URLs are optional until the data layer exists (Phase 3). They are
  validated when present and are always held as secrets, because they carry
  credentials.
* Database timeouts and pool sizes (P3-08) have safe defaults and bounds.
* A validation failure never repeats the offending value.
"""

import ipaddress
import re
from pathlib import Path
from typing import Annotated, Any, Literal
from urllib.parse import unquote, urlsplit

from pydantic import (
    Field,
    SecretStr,
    ValidationError,
    field_validator,
    model_validator,
)
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict

from app.datasources.egress import EgressPolicy, build_policy, parse_allowed_cidrs
from app.datasources.sealing import Keyring, parse_keyring
from app.security.redaction import safe_url

AppEnv = Literal["development", "test", "production"]
LogLevel = Literal["DEBUG", "INFO", "WARNING", "ERROR", "CRITICAL"]

SERVER_DIR = Path(__file__).resolve().parents[2]
MIN_SECRET_LENGTH = 32
MAX_SECRET_LENGTH = 512
MAX_URL_LENGTH = 2048

_PLACEHOLDER_MARKERS = (
    "<",
    ">",
    "replace-with",
    "changeme",
    "change-me",
    "your-secret",
)
_PRINTABLE_ASCII_NO_SPACE = re.compile(r"^[\x21-\x7e]+$")
_HOSTNAME = re.compile(
    r"^(?=.{1,253}$)[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?"
    r"(\.[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*$"
)
_DB_NAME = re.compile(r"^[A-Za-z0-9_\-]{1,63}$")
_POSTGRES_SCHEMES = ("postgresql", "postgres", "postgresql+psycopg")
_MONGO_SCHEMES = ("mongodb", "mongodb+srv")


class ConfigurationError(Exception):
    """Raised at start-up when the configuration is missing or malformed.

    The message names the variables and the rule that failed. It never contains
    a configured value.
    """


def _blank_to_none(value: Any) -> Any:
    if isinstance(value, str) and not value.strip():
        return None
    return value


def _secret_text(value: SecretStr) -> str:
    return value.get_secret_value()


def _check_host_port(hostport: str, *, allow_port: bool) -> None:
    """Validate ``host`` or ``host:port`` (IPv4, IPv6 in brackets, or a hostname)."""
    host, port = hostport, None
    if hostport.startswith("["):
        end = hostport.find("]")
        if end == -1:
            raise ValueError("has an invalid host")
        host = hostport[1:end]
        rest = hostport[end + 1 :]
        if rest:
            if not rest.startswith(":"):
                raise ValueError("has an invalid host")
            port = rest[1:]
        try:
            ipaddress.IPv6Address(host)
        except ValueError:
            raise ValueError("has an invalid host") from None
    elif ":" in hostport:
        host, _, port = hostport.rpartition(":")
    if port is not None:
        if not allow_port or not port.isdigit() or not 1 <= int(port) <= 65535:
            raise ValueError("has an invalid port")
    if not host:
        raise ValueError("must include a host")
    if not hostport.startswith("[") and not _HOSTNAME.match(host):
        try:
            ipaddress.IPv4Address(host)
        except ValueError:
            raise ValueError("has an invalid host") from None


def _split_url(
    value: str, schemes: tuple[str, ...], label: str
) -> tuple[str, str, str]:
    """Return ``(scheme, hosts, path)`` after generic checks."""
    if len(value) > MAX_URL_LENGTH or re.search(r"[\s\x00-\x1f\x7f]", value):
        raise ValueError(f"{label} must be a single line without whitespace")
    try:
        parts = urlsplit(value)
    except ValueError:
        raise ValueError(f"{label} is not a valid URL") from None
    if parts.scheme not in schemes:
        raise ValueError(f"{label} must start with one of: " + ", ".join(schemes))
    hosts = parts.netloc.rpartition("@")[2]
    if not hosts:
        raise ValueError(f"{label} must include a host")
    return parts.scheme, hosts, parts.path


def validate_postgres_url(value: str) -> str:
    _, hosts, path = _split_url(value, _POSTGRES_SCHEMES, "PostgreSQL URL")
    try:
        _check_host_port(hosts, allow_port=True)
    except ValueError as exc:
        raise ValueError(f"PostgreSQL URL {exc}") from None
    if not _DB_NAME.match(path.lstrip("/")) or path.count("/") != 1:
        raise ValueError("PostgreSQL URL must name one database (/name)")
    return value


def validate_mongodb_uri(value: str) -> str:
    scheme, hosts, path = _split_url(value, _MONGO_SCHEMES, "MongoDB URL")
    members = hosts.split(",")
    if scheme == "mongodb+srv" and len(members) != 1:
        raise ValueError("MongoDB SRV URL must have exactly one host")
    for member in members:
        try:
            _check_host_port(member, allow_port=scheme == "mongodb")
        except ValueError as exc:
            raise ValueError(f"MongoDB URL {exc}") from None
    if path not in ("", "/") and not _DB_NAME.match(path.lstrip("/")):
        raise ValueError("MongoDB URL has an invalid database name")
    return value


def _validate_origin(origin: str) -> str:
    if origin == "*":
        raise ValueError("wildcard origins are not allowed; list exact origins")
    try:
        parts = urlsplit(origin)
        _ = parts.port
    except ValueError:
        raise ValueError("contains an invalid origin") from None
    if parts.scheme not in ("http", "https") or not parts.hostname:
        raise ValueError("origins must look like https://host[:port]")
    if parts.path or parts.query or parts.fragment or parts.username:
        raise ValueError("origins must not contain a path, query or credentials")
    return f"{parts.scheme}://{parts.netloc}"


class Settings(BaseSettings):
    """Process configuration, read from the environment and an optional ``.env``."""

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
        frozen=True,
        hide_input_in_errors=True,
    )

    app_env: AppEnv = "development"
    host: str = "127.0.0.1"
    port: int = Field(default=8000, ge=1, le=65535)
    log_level: LogLevel = "INFO"

    internal_service_secret: SecretStr
    business_db_url: SecretStr | None = None
    mongodb_uri: SecretStr | None = None
    mongodb_db: str = "datamind_activity"

    # Database timeouts and pools (P3-08). PostgreSQL's connect timeout has
    # whole-second granularity (rounded up; libpq treats values below 2 s as 2 s).
    db_connect_timeout_ms: int = Field(default=5000, ge=1000, le=60000)
    db_query_timeout_ms: int = Field(default=5000, ge=100, le=120000)
    db_pool_timeout_ms: int = Field(default=5000, ge=100, le=60000)
    db_pool_min_size: int = Field(default=1, ge=0, le=20)
    db_pool_max_size: int = Field(default=5, ge=1, le=50)
    mongodb_server_selection_timeout_ms: int = Field(default=5000, ge=100, le=60000)

    # Only needed if a browser ever calls this service directly. The Host calls it
    # server to server, so the default is no CORS at all.
    cors_origins: Annotated[tuple[str, ...], NoDecode] = ()

    # Churn model (Phase 5, OD-P5-10). Unset means no model: predict_churn is not
    # offered. The version is loaded exactly, never "the latest"; the Model_Loader
    # verifies it (app.ml.artifact) and refuses anything that does not check out.
    churn_model_version: str | None = Field(default=None, max_length=64)
    churn_model_dir: Path = SERVER_DIR / "models" / "churn"
    churn_artifact_dir: Path = SERVER_DIR / ".artifacts" / "churn"

    # External Data Sources Extension (EDS-8, EDS-9). Operator settings only:
    # no API and no ADMIN action changes them. Without master keys, external
    # credentials cannot be sealed or opened (fail closed: storage unavailable).
    data_source_master_keys: SecretStr | None = None
    data_source_allowed_cidrs: Annotated[tuple[str, ...], NoDecode] = ()
    data_source_allow_loopback_for_tests: bool = False
    data_source_mongodb_egress_enforced: bool = False
    data_source_ca_bundle_dir: Path | None = None
    data_source_max_loaded: int = Field(default=8, ge=1, le=32)

    # --- normalisation -------------------------------------------------------

    @field_validator("app_env", mode="before")
    @classmethod
    def _normalise_env(cls, value: Any) -> Any:
        return value.strip().lower() if isinstance(value, str) else value

    @field_validator("log_level", mode="before")
    @classmethod
    def _normalise_level(cls, value: Any) -> Any:
        return value.strip().upper() if isinstance(value, str) else value

    @field_validator(
        "business_db_url", "mongodb_uri", "churn_model_version", mode="before"
    )
    @classmethod
    def _empty_is_unset(cls, value: Any) -> Any:
        return _blank_to_none(value)

    @field_validator(
        "data_source_master_keys", "data_source_ca_bundle_dir", mode="before"
    )
    @classmethod
    def _empty_source_setting(cls, value: Any) -> Any:
        return _blank_to_none(value)

    @field_validator("data_source_allowed_cidrs", mode="before")
    @classmethod
    def _split_cidrs(cls, value: Any) -> Any:
        if value is None:
            return ()
        if isinstance(value, str):
            value = [item.strip() for item in value.split(",") if item.strip()]
        return value

    @field_validator("data_source_allowed_cidrs")
    @classmethod
    def _check_cidrs(cls, value: tuple[str, ...]) -> tuple[str, ...]:
        parse_allowed_cidrs(value)
        return value

    @field_validator("data_source_master_keys")
    @classmethod
    def _check_master_keys(cls, value: SecretStr | None) -> SecretStr | None:
        if value is not None:
            parse_keyring(_secret_text(value))
        return value

    @model_validator(mode="after")
    def _check_loopback_flag(self) -> "Settings":
        if self.data_source_allow_loopback_for_tests and self.app_env not in (
            "test",
            "development",
        ):
            raise ValueError(
                "DATA_SOURCE_ALLOW_LOOPBACK_FOR_TESTS is allowed only with "
                "APP_ENV test or development"
            )
        return self

    @property
    def egress_policy(self) -> EgressPolicy:
        return build_policy(
            app_env=self.app_env,
            allowed_cidrs=self.data_source_allowed_cidrs,
            loopback_for_tests=self.data_source_allow_loopback_for_tests,
            mongodb_egress_enforced=self.data_source_mongodb_egress_enforced,
        )

    def source_keyring(self) -> Keyring | None:
        if self.data_source_master_keys is None:
            return None
        return parse_keyring(_secret_text(self.data_source_master_keys))

    @field_validator("cors_origins", mode="before")
    @classmethod
    def _split_origins(cls, value: Any) -> Any:
        if value is None:
            return ()
        if isinstance(value, str):
            value = [item.strip() for item in value.split(",") if item.strip()]
        return value

    # --- validation ----------------------------------------------------------

    @field_validator("host")
    @classmethod
    def _check_host(cls, value: str) -> str:
        value = value.strip()
        try:
            ipaddress.ip_address(value)
        except ValueError:
            if not _HOSTNAME.match(value):
                raise ValueError("must be an IP address or a host name") from None
        return value

    @field_validator("internal_service_secret")
    @classmethod
    def _check_secret(cls, value: SecretStr) -> SecretStr:
        secret = _secret_text(value)
        if len(secret) < MIN_SECRET_LENGTH:
            raise ValueError(f"must be at least {MIN_SECRET_LENGTH} characters")
        if len(secret) > MAX_SECRET_LENGTH:
            raise ValueError(f"must be at most {MAX_SECRET_LENGTH} characters")
        if not _PRINTABLE_ASCII_NO_SPACE.match(secret):
            raise ValueError("must use printable ASCII characters without spaces")
        lowered = secret.lower()
        if any(marker in lowered for marker in _PLACEHOLDER_MARKERS):
            raise ValueError("looks like a placeholder; generate a real random value")
        if len(set(secret)) < 8:
            raise ValueError("is not random enough (too few distinct characters)")
        return value

    @field_validator("business_db_url")
    @classmethod
    def _check_postgres(cls, value: SecretStr | None) -> SecretStr | None:
        if value is not None:
            validate_postgres_url(_secret_text(value))
        return value

    @field_validator("mongodb_uri")
    @classmethod
    def _check_mongodb(cls, value: SecretStr | None) -> SecretStr | None:
        if value is not None:
            validate_mongodb_uri(_secret_text(value))
        return value

    @field_validator("mongodb_db")
    @classmethod
    def _check_mongodb_db(cls, value: str) -> str:
        if not _DB_NAME.match(value):
            raise ValueError("must be 1-63 letters, digits, '_' or '-'")
        return value

    @field_validator("cors_origins")
    @classmethod
    def _check_origins(cls, value: tuple[str, ...]) -> tuple[str, ...]:
        cleaned: list[str] = []
        for origin in value:
            normal = _validate_origin(origin)
            if normal not in cleaned:
                cleaned.append(normal)
        return tuple(cleaned)

    @model_validator(mode="after")
    def _check_pool_sizes(self) -> "Settings":
        if self.db_pool_min_size > self.db_pool_max_size:
            raise ValueError("DB_POOL_MIN_SIZE must not exceed DB_POOL_MAX_SIZE")
        return self

    # --- safe views ----------------------------------------------------------

    @property
    def is_production(self) -> bool:
        return self.app_env == "production"

    def secret_values(self) -> tuple[str, ...]:
        """Every value that must be hidden if it ever reaches a log line."""
        values = [_secret_text(self.internal_service_secret)]
        if self.data_source_master_keys is not None:
            keys = _secret_text(self.data_source_master_keys)
            values.append(keys)
            values.extend(
                part.partition(":")[2].strip()
                for part in keys.split(",")
                if part.partition(":")[2].strip()
            )
        for item in (self.business_db_url, self.mongodb_uri):
            if item is not None:
                url = _secret_text(item)
                values.append(url)
                values.extend(_url_passwords(url))
        return tuple(values)

    def safe_summary(self) -> dict[str, Any]:
        """Configuration for logs: no secret and no database credentials."""
        return {
            "app_env": self.app_env,
            "host": self.host,
            "port": self.port,
            "log_level": self.log_level,
            "internal_service_secret": "configured",
            "business_db": (
                safe_url(_secret_text(self.business_db_url))
                if self.business_db_url
                else None
            ),
            "mongodb": (
                safe_url(_secret_text(self.mongodb_uri)) if self.mongodb_uri else None
            ),
            "mongodb_db": self.mongodb_db,
            "db_connect_timeout_ms": self.db_connect_timeout_ms,
            "db_query_timeout_ms": self.db_query_timeout_ms,
            "db_pool_timeout_ms": self.db_pool_timeout_ms,
            "db_pool_size": [self.db_pool_min_size, self.db_pool_max_size],
            "mongodb_server_selection_timeout_ms": (
                self.mongodb_server_selection_timeout_ms
            ),
            "cors_origins": list(self.cors_origins),
            "churn_model_version": self.churn_model_version,
            "data_source_master_keys": (
                "configured" if self.data_source_master_keys else None
            ),
            "data_source_allowed_cidrs": list(self.data_source_allowed_cidrs),
            "data_source_allow_loopback_for_tests": (
                self.data_source_allow_loopback_for_tests
            ),
            "data_source_mongodb_egress_enforced": (
                self.data_source_mongodb_egress_enforced
            ),
        }


def _url_passwords(url: str) -> list[str]:
    """The password in ``url`` as written and decoded, so logs can hide either."""
    try:
        password = urlsplit(url).password
    except ValueError:
        return []
    if not password:
        return []
    return sorted({password, unquote(password)})


def _describe(error: ValidationError) -> str:
    problems: list[str] = []
    for item in error.errors(include_input=False, include_url=False):
        name = str(item["loc"][0]).upper() if item["loc"] else "SETTINGS"
        message = str(item["msg"]).removeprefix("Value error, ")
        if item["type"] == "missing":
            message = "is required"
        problems.append(f"{name}: {message}")
    return "; ".join(problems)


def load_settings(**overrides: Any) -> Settings:
    """Build :class:`Settings`, or raise :class:`ConfigurationError` (fail fast)."""
    try:
        return Settings(**overrides)
    except ValidationError as error:
        raise ConfigurationError("Invalid configuration. " + _describe(error)) from None
