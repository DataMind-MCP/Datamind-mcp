"""Regression checks for problems found while preparing the supervisor demo.

* The Python image must set ``PYTHONPATH`` so ``app`` and ``scripts`` import from
  any working directory (helper scripts run outside ``/app/server``).
* Generated files once contained a literal backslash-n (and PowerShell's
  backtick-n) where a line break was meant. Deployment files must not.
* Migration 0002 revokes from the other environment's role names; the
  production bootstrap must create every name it mentions.
* The demo must terminate at one fixed instant, not a time relative to launch.
"""

from __future__ import annotations

import json
import os
import re
import subprocess
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
SERVER = REPO / "server"
INFRA = REPO / "infra"
DEADLINE = "2027-01-10T19:00:00Z"


def read(path: Path) -> str:
    return path.read_text(encoding="utf-8")


def test_python_image_sets_pythonpath_to_the_server_package() -> None:
    dockerfile = read(INFRA / "docker" / "python.Dockerfile")
    runtime = dockerfile.split("AS runtime", 1)[1]
    assert "PYTHONPATH=/app/server" in runtime
    assert "WORKDIR /app/server" in runtime


def test_server_modules_import_from_another_directory_with_pythonpath(
    tmp_path: Path,
) -> None:
    """What the container does: a different working directory, only PYTHONPATH."""
    env = {k: v for k, v in os.environ.items() if k != "PYTHONPATH"}
    env["PYTHONPATH"] = str(SERVER)
    modules = [
        "app.main",
        "app.config.settings",
        "scripts.migrate",
        "scripts.mongo_setup",
        "scripts.reset_dataset",
        "scripts.score_batch",
        "scripts.check_consistency",
    ]
    code = (
        "import importlib, sys\nfor m in sys.argv[1:]:\n    importlib.import_module(m)"
    )
    result = subprocess.run(
        [sys.executable, "-c", code, *modules],
        cwd=tmp_path,
        env=env,
        capture_output=True,
        text=True,
        timeout=120,
    )
    assert result.returncode == 0, result.stderr[-800:]


def test_deployment_helper_scripts_compile_and_import() -> None:
    for name in ("bootstrap_databases.py", "check_dataset_identity.py"):
        source = read(INFRA / "db" / name)
        compile(source, name, "exec")
    bootstrap = read(INFRA / "db" / "bootstrap_databases.py")
    assert "from psycopg.conninfo import make_conninfo" in bootstrap


ALLOWED_BACKSLASH_N = (
    re.compile(r"printf '[^']*\\n'"),  # shell printf formats
    re.compile(r'return \d{3} "[^"]*\\n";'),  # nginx return bodies
)


def deployment_text_files() -> list[Path]:
    suffixes = {".sh", ".yml", ".yaml", ".conf", ".template", ".tpl", ".json", ".py"}
    files = [p for p in INFRA.rglob("*") if p.is_file()]
    files = [p for p in files if p.suffix in suffixes or p.name.endswith(".Dockerfile")]
    return files + [REPO / ".dockerignore"]


def test_no_literal_escaped_newlines_in_deployment_files() -> None:
    problems: list[str] = []
    for path in deployment_text_files():
        for number, line in enumerate(read(path).splitlines(), start=1):
            if re.search(r"`[nr](?![A-Za-z])", line):  # `npm, `nginx are prose
                problems.append(f"{path.name}:{number}: PowerShell newline token")
            if path.suffix == ".py":
                continue  # Python string literals use \n on purpose
            stripped = line
            for pattern in ALLOWED_BACKSLASH_N:
                stripped = pattern.sub("", stripped)
            if "\\n" in stripped:
                problems.append(f"{path.name}:{number}: literal \\n")
    assert not problems, problems


def test_no_crlf_line_endings_in_files_that_run_on_linux() -> None:
    for path in deployment_text_files():
        if path.suffix == ".ps1":
            continue
        assert b"\r\n" not in path.read_bytes(), path.name


def test_bootstrap_creates_every_role_migration_0002_names() -> None:
    migration = read(SERVER / "migrations" / "postgresql" / "0002_table_privileges.sql")
    named = set(re.findall(r"'(datamind_[a-z_]+)'", migration))
    named -= {"datamind_business", "datamind_business_test"}
    bootstrap = read(INFRA / "db" / "bootstrap_databases.py")
    created = set(re.findall(r'"(datamind_[a-z_]+)"', bootstrap))
    assert named <= created, sorted(named - created)
    assert "NOLOGIN" in bootstrap and "PASSWORD NULL" in bootstrap


def test_deploy_runs_tools_with_their_profile_and_no_stdin_heredoc() -> None:
    deploy = read(INFRA / "scripts" / "deploy.sh")
    assert "<<'PY'" not in deploy
    assert "check_dataset_identity.py" in deploy
    for line in deploy.splitlines():
        if re.search(r"\bcompose run\b", line):
            raise AssertionError(f"compose run without --profile tools: {line.strip()}")
    compose = read(INFRA / "compose" / "docker-compose.prod.yml")
    assert ":?}" not in compose, "a required variable without an error message"


def test_certbot_hooks_do_not_depend_on_the_executable_bit() -> None:
    for name in ("scripts/issue-certificate.sh", "certbot/renew-loop.sh"):
        text = read(INFRA / name)
        assert '--deploy-hook "sh /opt/datamind/certbot/renew-hook.sh"' in text, name


def test_termination_uses_one_fixed_deadline_everywhere() -> None:
    launch = read(INFRA / "aws" / "new-demo-environment.ps1")
    user_data = read(INFRA / "aws" / "user-data.sh.tpl")
    assert f"[string]$TerminateAtUtc = '{DEADLINE}'" in launch
    assert "LifetimeHours" not in launch and "LIFETIME_HOURS" not in user_data
    assert "__TERMINATE_AT_UTC__" in user_data and "OnCalendar=" in user_data
    assert "aws ec2 terminate-instances" in user_data and "shutdown -h now" in user_data
    for fragment in (
        "scheduler create-schedule",
        "Test-ScheduleMatches",
        "New-ScheduleRequest",
        "--action-after-completion $request.ActionAfterCompletion",
        "Assert-NotRoot $id.Arn",
        "--instance-initiated-shutdown-behavior terminate",
        "DeleteOnTermination = $true",
        "HttpPutResponseHopLimit=1",
    ):
        assert fragment in launch, fragment
    assert "Assert-DemoCost -Deadline $deadline -MaxCostUsd $MaxCostUsd" in launch
    assert "[double]$MaxCostUsd = 35" in launch
    module = read(INFRA / "aws" / "DemoPlan.psm1")
    assert "$c.Estimate -gt $MaxCostUsd" in module
    assert "allocate-address" not in launch and "FromPort=22" not in launch


def test_scheduler_and_instance_roles_can_terminate_only_one_instance() -> None:
    policy = json.loads(
        read(INFRA / "aws" / "iam" / "terminate-this-instance-policy.json")
    )
    [statement] = policy["Statement"]
    assert statement["Action"] == "ec2:TerminateInstances"
    assert statement["Resource"] == "<INSTANCE_ARN>"
    trust = json.loads(read(INFRA / "aws" / "iam" / "scheduler-trust-policy.json"))
    assert trust["Statement"][0]["Principal"] == {"Service": "scheduler.amazonaws.com"}


def test_deployer_roles_stay_inside_the_boundary_and_pass_role_is_narrow() -> None:
    deployer = json.loads(read(INFRA / "aws" / "iam" / "deployer-policy.json"))
    by_sid = {s["Sid"]: s for s in deployer["Statement"]}
    create = by_sid["DemoRolesOnlyAndOnlyInsideTheBoundary"]
    assert "iam:CreateRole" in create["Action"]
    assert "iam:PermissionsBoundary" in create["Condition"]["StringEquals"]
    passes = [s for s in deployer["Statement"] if s.get("Action") == "iam:PassRole"]
    assert {s["Condition"]["StringEquals"]["iam:PassedToService"] for s in passes} == {
        "ec2.amazonaws.com",
        "scheduler.amazonaws.com",
    }
    for statement in passes:
        assert "*" not in statement["Resource"]
    denied = {
        a
        for s in deployer["Statement"]
        if s["Effect"] == "Deny" and "Action" in s
        for a in s["Action"]
    }
    for action in (
        "iam:CreateUser",
        "iam:CreateAccessKey",
        "ec2:AllocateAddress",
        "ec2:CreateNatGateway",
        "rds:*",
        "elasticloadbalancing:*",
        "route53:*",
        "billing:*",
        "account:*",
        "iam:PutRolePermissionsBoundary",
    ):
        assert action in denied, action
    boundary = json.loads(read(INFRA / "aws" / "iam" / "demo-roles-boundary.json"))
    actions = [
        a
        for s in boundary["Statement"]
        for a in ([s["Action"]] if isinstance(s["Action"], str) else s["Action"])
    ]
    assert not any(a.endswith(":*") for a in actions)
    assert not any(
        a.startswith(("iam:", "ec2:Run", "s3:Put", "s3:Delete")) for a in actions
    )


def test_staging_bucket_policy_requires_tls_and_named_principals() -> None:
    policy = json.loads(read(INFRA / "aws" / "iam" / "staging-bucket-policy.json"))
    sids = {s["Sid"]: s for s in policy["Statement"]}
    assert sids["RequireTls"]["Condition"] == {"Bool": {"aws:SecureTransport": "false"}}
    allowed = sids["OnlyTheDeployerTheInstanceRoleAndTheAccountOwner"]["Condition"][
        "ArnNotEquals"
    ]["aws:PrincipalArn"]
    assert len(allowed) == 3
