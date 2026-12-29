"""Unit tests for the P3-01 provisioning extension (spec task 3). No database.

``scripts/dev-db/provision.py`` is not a package module, so it is loaded from its
path. Only the pure helpers and constants are exercised here; the live checks run
through ``scripts/dev-db/status.ps1 -Verify``.
"""

import importlib.util
import sys
from pathlib import Path
from types import ModuleType
from urllib.parse import urlsplit

import pytest

REPO_ROOT = Path(__file__).resolve().parents[2]
PROVISION = REPO_ROOT / "scripts" / "dev-db" / "provision.py"
EXAMPLE = REPO_ROOT / "server" / ".env.scripts.example"


def _load() -> ModuleType:
    spec = importlib.util.spec_from_file_location("dm_provision", PROVISION)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    sys.modules["dm_provision"] = module
    spec.loader.exec_module(module)
    return module


prov = _load()

FAKE_SECRETS = {key: f"pw{i:02d}" + "x" * 30 for i, key in enumerate(prov.SECRET_KEYS)}


# --- env files ------------------------------------------------------------------


def test_render_env_update_replaces_removes_and_keeps_other_lines() -> None:
    text = (
        "# comment\nAPP_ENV=development\nBUSINESS_DB_URL=old\n"
        "BUSINESS_DB_LOADER_URL=secret\nUNKNOWN=keep\n"
    )
    new = prov.render_env_update(
        text, {"BUSINESS_DB_URL": "new", "MONGODB_DB": "x"}, ["BUSINESS_DB_LOADER_URL"]
    )
    assert "BUSINESS_DB_LOADER_URL" not in new
    assert "BUSINESS_DB_URL=new" in new and "BUSINESS_DB_URL=old" not in new
    assert "# comment" in new and "UNKNOWN=keep" in new and "APP_ENV=development" in new
    assert new.index(prov.ENV_HEADER) < new.index("MONGODB_DB=x")


def test_render_env_update_is_idempotent() -> None:
    first = prov.render_env_update("A=1\n", {"B": "2"}, ["C"])
    assert prov.render_env_update(first, {"B": "2"}, ["C"]) == first


def test_render_env_update_new_file_starts_with_header() -> None:
    new = prov.render_env_update(None, {"K": "v"}, new_file_header="# header")
    assert new.startswith("# header\n") and new.endswith("K=v\n")


def test_secrets_file_keeps_its_derived_section() -> None:
    derived = prov.render_derived(prov.render_secrets(None, FAKE_SECRETS), {"X": "1"})
    assert prov.DERIVED_MARKER in derived and derived.endswith("X=1\n")
    # ensure-secrets rewrites the password lines and keeps the derived section.
    assert prov.render_secrets(derived, FAKE_SECRETS) == derived
    # write-env replaces the derived section only.
    again = prov.render_derived(derived, {"X": "1"})
    assert again == derived


def test_update_env_file_writes_only_when_changed(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    writes: list[Path] = []
    monkeypatch.setattr(prov, "REPO_ROOT", tmp_path)
    monkeypatch.setattr(prov, "assert_git_ignored", lambda path: None)
    monkeypatch.setattr(prov, "restrict_to_current_user", lambda path: None)
    original = prov.write_atomic

    def counting(path: Path, text: str) -> None:
        writes.append(path)
        original(path, text)

    monkeypatch.setattr(prov, "write_atomic", counting)
    target = tmp_path / ".env.scripts"
    secret_url = "postgresql://u:very-secret-pw@127.0.0.1:5432/db"
    prov.update_env_file(target, {"URL": secret_url}, create_with_header="# h")
    prov.update_env_file(target, {"URL": secret_url}, create_with_header="# h")
    assert len(writes) == 1
    out = capsys.readouterr().out
    assert "updated (URL)" in out and "unchanged" in out
    assert "very-secret-pw" not in out and "postgresql://" not in out


def test_update_env_file_refuses_a_missing_file_without_header(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(prov, "REPO_ROOT", tmp_path)
    with pytest.raises(prov.ProvisionError, match="missing"):
        prov.update_env_file(tmp_path / "server.env", {"A": "1"})


# --- role sets and isolation --------------------------------------------------


def test_role_sets_are_disjoint_and_never_reach_the_host_database() -> None:
    assert not set(prov.DEV_BUSINESS_ROLES) & set(prov.TEST_BUSINESS_ROLES)
    assert prov.PG_DATABASES["datamind_business_test"] == (
        "datamind_test_owner",
        prov.TEST_BUSINESS_ROLES,
    )
    assert prov.PG_DATABASES["datamind_business"][1] == prov.DEV_BUSINESS_ROLES
    assert prov.PG_DATABASES["datamind_host"][1] == ("datamind_host",)
    for role in (*prov.DEV_BUSINESS_ROLES, *prov.TEST_BUSINESS_ROLES):
        assert prov.HOME_DB[role] != "datamind_host"
    for role in prov.TEST_BUSINESS_ROLES:
        assert prov.HOME_DB[role] == "datamind_business_test"
    assert set(prov.HOME_DB) == set(prov.PG_ROLES)


def test_role_settings_cover_both_sets_as_designed() -> None:
    assert len(prov.ROLE_SETTINGS) == 8
    for (role, database), entries in prov.ROLE_SETTINGS.items():
        assert database == prov.HOME_DB[role]
        assert "search_path=public, pg_catalog" in entries
        analytics = role.endswith("_analytics_ro")
        assert ("default_transaction_read_only=on" in entries) is analytics
        assert ("statement_timeout=5s" in entries) is analytics
        assert len(entries) == (3 if analytics else 1)


def test_role_settings_are_applied_only_when_they_differ() -> None:
    wanted = dict(prov.ROLE_SETTINGS)
    same = {key: list(reversed(entries)) for key, entries in wanted.items()}
    assert prov.role_settings_to_apply(same) == []
    changed = dict(same)
    changed[("datamind_analytics_ro", "datamind_business")] = ["search_path=public"]
    del changed[("datamind_test_owner", "datamind_business_test")]
    assert sorted(prov.role_settings_to_apply(changed)) == [
        ("datamind_analytics_ro", "datamind_business"),
        ("datamind_test_owner", "datamind_business_test"),
    ]


def test_password_is_set_only_when_needed() -> None:
    calls: list[str] = []
    assert not prov.ensure_login_password(
        True, lambda: False, lambda: calls.append("x")
    )
    assert not prov.ensure_login_password(
        False, lambda: True, lambda: calls.append("x")
    )
    assert calls == []
    assert prov.ensure_login_password(False, lambda: False, lambda: calls.append("x"))
    assert calls == ["x"]


def test_mongo_user_plan() -> None:
    wanted = [("read", "datamind_activity")]
    assert prov.plan_mongo_user(None, wanted, lambda: True) == ("create",)
    assert prov.plan_mongo_user(wanted, wanted, lambda: True) == ()
    assert prov.plan_mongo_user(
        [("readWrite", "datamind_activity")], wanted, lambda: True
    ) == ("roles",)
    assert prov.plan_mongo_user(wanted, wanted, lambda: False) == ("password",)


def test_mongo_users_are_scoped_to_one_database() -> None:
    seen: set[str] = set()
    for database, users in prov.MONGO_DATABASES.items():
        assert not seen & set(users)
        seen |= set(users)
        roles = {user: role for user, (_, role) in users.items()}
        # The loader uses the custom document-only role (P3-06), not readWrite.
        assert sorted(roles.values()) == ["activityEventWriter", "dbAdmin", "read"]
        assert prov.MONGO_READERS[database] in users
    assert prov.MONGO_DATABASES["datamind_activity"]["activity_owner"][1] == "dbAdmin"


def test_script_urls_keep_development_and_test_credentials_apart() -> None:
    values = prov.script_values(FAKE_SECRETS)
    assert set(values) == set(prov.SCRIPT_VARS) | set(prov.DESTRUCTIVE_VARS)
    assert values["DATAMIND_DESTRUCTIVE_TEST_TARGETS"] == (
        "datamind_business_test,datamind_activity_test"
    )
    test_pw = {FAKE_SECRETS[k] for k in prov.SECRET_KEYS if "_TEST_" in k}
    dev_pw = {FAKE_SECRETS[k] for k in prov.SECRET_KEYS if "_TEST_" not in k}
    for name, url in values.items():
        if name == "DATAMIND_DESTRUCTIVE_TEST_TARGETS":
            continue
        parts = urlsplit(url)
        database = parts.path.lstrip("/")
        if name in prov.DESTRUCTIVE_VARS:
            assert database.endswith("_test")
            assert parts.username is not None and "test" in parts.username
            assert parts.password in test_pw
        else:
            assert not database.endswith("_test")
            assert parts.password in dev_pw
        assert database != "datamind_host"


def test_runtime_variables_are_not_script_variables() -> None:
    assert not set(prov.RUNTIME_VARS) & (
        set(prov.SCRIPT_VARS) | set(prov.DESTRUCTIVE_VARS)
    )
    assert set(prov.SERVER_ENV_REMOVED) <= set(prov.SCRIPT_VARS)


def test_example_file_lists_every_variable_with_placeholders() -> None:
    text = EXAMPLE.read_text(encoding="utf-8")
    names = prov.env_names(text)
    assert names == set(prov.SCRIPT_VARS) | set(prov.DESTRUCTIVE_VARS)
    for line in text.splitlines():
        if line and not line.startswith("#") and "PASSWORD" not in line:
            key, _, value = line.partition("=")
            if "://" in value:
                assert "<placeholder" in value, key


# --- strict object allowlists -------------------------------------------------

OWNER = "datamind_owner"


def _full_catalog() -> object:
    groups = prov.EXPECTED_BUSINESS_OBJECTS
    relations = [(name, "r", OWNER) for name in groups["tables"]]
    relations += [(name, "S", OWNER) for name in groups["sequences"]]
    relations += [(name, "i", OWNER) for name in groups["indexes"]]
    return prov.BusinessCatalog(
        schemas=["public"],
        relations=relations,
        constraints=sorted(groups["constraints"]),
    )


def test_empty_and_complete_business_databases_pass() -> None:
    assert prov.business_allowlist_problems(prov.BusinessCatalog(), OWNER) == []
    assert (
        prov.business_allowlist_problems(prov.BusinessCatalog(["public"]), OWNER) == []
    )
    assert prov.business_allowlist_problems(_full_catalog(), OWNER) == []
    subset = prov.BusinessCatalog(["public"], [("customers", "r", OWNER)])
    assert prov.business_allowlist_problems(subset, OWNER) == []


def test_loader_role_is_document_access_on_activity_events_only() -> None:
    db = "datamind_activity_test"
    good = {
        "privileges": [
            {
                "resource": {"db": db, "collection": "activity_events"},
                "actions": ["update", "remove", "insert", "find"],
            }
        ],
        "roles": [],
        "inheritedRoles": [],
    }
    assert prov.loader_role_matches(good, db)
    assert prov.loader_role_privileges(db)[0]["actions"] == [
        "find",
        "insert",
        "remove",
        "update",
    ]
    assert not prov.loader_role_matches(None, db)
    with_index = {
        "resource": {"db": db, "collection": "activity_events"},
        "actions": ["find", "insert", "remove", "update", "createIndex"],
    }
    assert not prov.loader_role_matches({**good, "privileges": [with_index]}, db)
    inherited = {**good, "roles": [{"role": "readWrite", "db": db}]}
    assert not prov.loader_role_matches(inherited, db)
    assert not prov.loader_role_matches(good, "datamind_activity")
    loaders = {
        user: role
        for users in prov.MONGO_DATABASES.values()
        for user, (_, role) in users.items()
        if "loader" in user
    }
    assert loaders == {
        "activity_loader": "activityEventWriter",
        "activity_test_loader": "activityEventWriter",
    }


@pytest.mark.parametrize(
    ("field", "value"),
    [
        ("relations", ("extra_table", "r", OWNER)),
        ("relations", ("customer_view", "v", OWNER)),
        ("relations", ("customer_matview", "m", OWNER)),
        ("relations", ("extra_seq", "S", OWNER)),
        ("relations", ("extra_idx", "i", OWNER)),
        ("relations", ("foreign_table", "f", OWNER)),
        ("relations", ("customers", "r", "datamind_loader")),
        ("functions", "do_something"),
        ("types", "mood"),
        ("schemas", "staging"),
        ("constraints", "customers_extra_ck"),
    ],
)
def test_unexpected_business_objects_fail(field: str, value: object) -> None:
    catalog = prov.BusinessCatalog(["public"])
    getattr(catalog, field).append(value)
    assert prov.business_allowlist_problems(catalog, OWNER)


def test_activity_allowlist() -> None:
    assert prov.activity_allowlist_problems([]) == []
    assert prov.activity_allowlist_problems(["activity_events"]) == []
    assert prov.activity_allowlist_problems(["activity_events", "scratch"]) == [
        "unexpected collection scratch"
    ]
    assert prov.activity_allowlist_problems(["system.views"])
