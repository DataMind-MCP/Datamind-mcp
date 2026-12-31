"""Regression tests for the supervisor-demo launch logic in ``infra/aws`` (PowerShell).

They run the real module (``DemoPlan.psm1``) and the real launch script in
PLAN ONLY mode; no AWS API is called. They need PowerShell (``pwsh`` on Linux
CI runners, ``powershell`` on Windows) and are skipped when neither exists.
"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[2]
AWS_DIR = REPO / "infra" / "aws"
MODULE = AWS_DIR / "DemoPlan.psm1"
LAUNCH = AWS_DIR / "new-demo-environment.ps1"
METADATA = REPO / "server" / "models" / "churn" / "churn-rf-ds-6f4f387c9517-v1.json"
SHELL = shutil.which("pwsh") or shutil.which("powershell")
pytestmark = pytest.mark.skipif(SHELL is None, reason="PowerShell is not installed")

INSTANCE = "i-0abc1234def567890"
ROLE = "arn:aws:iam::123456789012:role/datamind-demo-scheduler-role"
DEADLINE = "2027-01-10T19:00:00Z"


def flat(text: str) -> str:
    """Windows PowerShell wraps long error lines; compare on single spaces."""
    return " ".join(text.split())


def run_ps(script: str, tmp_path: Path) -> subprocess.CompletedProcess[str]:
    path = tmp_path / "probe.ps1"
    header = f"$ErrorActionPreference = 'Stop'\nImport-Module '{MODULE}' -Force\n"
    path.write_text(header + script, encoding="utf-8")
    assert SHELL is not None
    return subprocess.run(
        [
            SHELL,
            "-NoProfile",
            "-NonInteractive",
            "-ExecutionPolicy",
            "Bypass",
            "-File",
            str(path),
        ],
        capture_output=True,
        text=True,
        timeout=120,
    )


def ps_json(script: str, tmp_path: Path) -> object:
    result = run_ps(script, tmp_path)
    assert result.returncode == 0, result.stderr[-1500:]
    return json.loads(result.stdout)


def refusal(script: str, tmp_path: Path) -> str:
    result = run_ps(script, tmp_path)
    assert result.returncode != 0, "expected a refusal"
    return flat(result.stdout + result.stderr)


# ---------------------------------------------------------------- scheduler target
def schedule_request(tmp_path: Path) -> dict[str, str]:
    script = (
        f"$d = ConvertTo-UtcDeadline '{DEADLINE}'\n"
        f"New-ScheduleRequest -Name datamind-demo-terminate -Deadline $d "
        f"-InstanceId '{INSTANCE}' -RoleArn '{ROLE}' "
        "| ConvertTo-Json -Depth 10 -Compress\n"
    )
    value = ps_json(script, tmp_path)
    assert isinstance(value, dict)
    return value


def test_scheduler_target_is_valid_json_with_a_valid_nested_input(
    tmp_path: Path,
) -> None:
    request = schedule_request(tmp_path)
    target = json.loads(request["Target"])
    assert set(target) == {"Arn", "RoleArn", "Input", "RetryPolicy"}
    assert target["Arn"] == "arn:aws:scheduler:::aws-sdk:ec2:terminateInstances"
    assert target["RoleArn"] == ROLE
    assert isinstance(target["Input"], str)
    assert json.loads(target["Input"]) == {"InstanceIds": [INSTANCE]}
    assert target["RetryPolicy"] == {
        "MaximumEventAgeInSeconds": 86400,
        "MaximumRetryAttempts": 185,
    }


def test_schedule_runs_once_at_the_fixed_utc_deadline(tmp_path: Path) -> None:
    request = schedule_request(tmp_path)
    assert request["ScheduleExpression"] == "at(2027-01-10T19:00:00)"
    assert request["ScheduleExpressionTimezone"] == "UTC"
    assert request["FlexibleTimeWindow"] == "Mode=OFF"
    assert request["ActionAfterCompletion"] == "DELETE"
    assert request["State"] == "ENABLED"


def test_target_refuses_anything_but_an_instance_id_and_the_scheduler_role(
    tmp_path: Path,
) -> None:
    out = refusal(
        f"New-SchedulerTargetJson -InstanceId 'i-123\"]' -RoleArn '{ROLE}'", tmp_path
    )
    assert "not an EC2 instance id" in out
    out = refusal(
        f"New-SchedulerTargetJson -InstanceId '{INSTANCE}' "
        "-RoleArn 'arn:aws:iam::123456789012:role/Admin'",
        tmp_path,
    )
    assert "datamind-demo-scheduler-role" in out


def test_schedule_verification_catches_a_wrong_schedule(tmp_path: Path) -> None:
    script = f"""
$d = ConvertTo-UtcDeadline '{DEADLINE}'
$r = New-ScheduleRequest -Name n -Deadline $d -InstanceId '{INSTANCE}' -RoleArn '{ROLE}'
$t = $r.Target | ConvertFrom-Json
$good = [pscustomobject]@{{ State='ENABLED'; ScheduleExpression=$r.ScheduleExpression;
  ScheduleExpressionTimezone='UTC'; FlexibleTimeWindow=[pscustomobject]@{{Mode='OFF'}};
  ActionAfterCompletion='DELETE'; Target=$t }}
$bad = $good | ConvertTo-Json -Depth 10 | ConvertFrom-Json
$bad.Target.Input = '{{"InstanceIds":["i-0fffffffffffffff0"]}}'
$bad.FlexibleTimeWindow.Mode = 'FLEXIBLE'
$bad.ScheduleExpressionTimezone = 'Asia/Karachi'
$g = Test-ScheduleMatches -Actual $good -Request $r -InstanceId '{INSTANCE}'
$b = Test-ScheduleMatches -Actual $bad -Request $r -InstanceId '{INSTANCE}'
@{{ goodCount = $g.Count; bad = $b }} |
  ConvertTo-Json -Depth 5 -Compress
"""
    value = ps_json(script, tmp_path)
    assert isinstance(value, dict)
    assert value["goodCount"] == 0
    bad = " ".join(value["bad"])
    assert "instance ids" in bad and "flexible" in bad and "timezone" in bad


# ---------------------------------------------------------------- command rendering
def test_plan_commands_render_with_spaces_and_quotes(tmp_path: Path) -> None:
    script = (
        "Format-AwsCommand -CliArgs @('ec2','create-security-group','--description',"
        "'DataMind demo: HTTP and HTTPS','--group-name','datamind-demo-sg') "
        "-AwsProfile datamind-deployer -Region eu-north-1"
    )
    result = run_ps(script, tmp_path)
    assert result.returncode == 0, result.stderr
    line = result.stdout.strip()
    assert line == (
        "aws ec2 create-security-group --description 'DataMind demo: HTTP and HTTPS' "
        "--group-name datamind-demo-sg --profile datamind-deployer --region eu-north-1"
    )


# ---------------------------------------------------------------- refusals
def test_refuses_the_root_identity_and_any_other_caller(tmp_path: Path) -> None:
    assert "root user" in refusal(
        "Assert-NotRoot 'arn:aws:iam::123456789012:root'", tmp_path
    )
    assert "not the datamind-deployer" in refusal(
        "Assert-NotRoot 'arn:aws:iam::123456789012:user/someone'", tmp_path
    )
    ok = run_ps(
        "Assert-NotRoot 'arn:aws:sts::123456789012:assumed-role/datamind-deployer/s'"
        "; 'ok'",
        tmp_path,
    )
    assert ok.returncode == 0 and ok.stdout.strip() == "ok", ok.stderr


def test_refuses_cost_above_the_ceiling_and_past_deadlines(tmp_path: Path) -> None:
    script = (
        f"$d = ConvertTo-UtcDeadline '{DEADLINE}'\n"
        "$now = [DateTimeOffset]::Parse('2026-12-20T00:00:00Z')\n"
        "Assert-DemoCost -Deadline $d -MaxCostUsd 35 -Now $now | Out-Null"
    )
    assert "exceeds the approved ceiling" in refusal(script, tmp_path)
    past = (
        f"$d = ConvertTo-UtcDeadline '{DEADLINE}'\n"
        "$now = [DateTimeOffset]::Parse('2027-01-11T00:00:00Z')\n"
        "Assert-DemoCost -Deadline $d -MaxCostUsd 35 -Now $now | Out-Null"
    )
    assert "in the past" in refusal(past, tmp_path)
    assert "must look like" in refusal(
        "ConvertTo-UtcDeadline '2027-01-11 00:00'", tmp_path
    )


def manifest(tmp_path: Path, **changes: object) -> Path:
    model = tmp_path / "model.joblib"
    model.write_bytes(b"not the real model")
    expected = json.loads(METADATA.read_text(encoding="utf-8"))["artifact_sha256"]
    data: dict[str, object] = {
        "ref": "origin/develop",
        "commit": "0" * 40,
        "bundle": {
            "path": str(tmp_path / "b.tar.gz"),
            "sha256": "0" * 64,
            "key": "releases/x",
        },
        "model": {
            "path": str(model),
            "sha256": expected,
            "version": "churn-rf-ds-6f4f387c9517-v1",
        },
    }
    data.update(changes)
    path = tmp_path / "manifest.json"
    path.write_text(json.dumps(data), encoding="utf-8")
    return path


def launch_plan(
    tmp_path: Path, *args: str, env: dict[str, str] | None = None
) -> subprocess.CompletedProcess[str]:
    assert SHELL is not None
    return subprocess.run(
        [
            SHELL,
            "-NoProfile",
            "-NonInteractive",
            "-ExecutionPolicy",
            "Bypass",
            "-File",
            str(LAUNCH),
            *args,
        ],
        capture_output=True,
        text=True,
        timeout=180,
        cwd=REPO,
        env=None if env is None else {**os.environ, **env},
    )


def test_plan_survives_a_checkout_without_origin_develop(tmp_path: Path) -> None:
    """CI checks out a shallow commit: git cannot resolve origin/develop at all."""
    path = manifest(tmp_path, ref="origin/main")
    no_repo = {"GIT_DIR": str(tmp_path / "not-a-repository")}
    result = launch_plan(tmp_path, "-ManifestPath", str(path), env=no_repo)
    output = flat(result.stdout + result.stderr)
    assert result.returncode != 0
    assert "null-valued" not in output
    assert "deploys origin/develop only" in output
    good = manifest(tmp_path)
    result = launch_plan(tmp_path, "-ManifestPath", str(good), env=no_repo)
    output = flat(result.stdout + result.stderr)
    assert "null-valued" not in output
    assert "model file checksum does not match" in output


@pytest.mark.parametrize(
    ("args", "message"),
    [
        (["-Region", "us-east-1"], "not the approved region"),
        (["-InstanceType", "t3.large"], "not the approved m7i-flex.large"),
        (["-MaxCostUsd", "1"], "exceeds the approved ceiling"),
        (["-TerminateAtUtc", "2027-01-11T00:00:00+05:00"], "must look like"),
    ],
)
def test_launch_script_refuses_before_any_aws_call(
    tmp_path: Path, args: list[str], message: str
) -> None:
    result = launch_plan(tmp_path, "-ManifestPath", str(tmp_path / "none.json"), *args)
    output = flat(result.stdout + result.stderr)
    assert result.returncode != 0
    assert message in output
    assert "aws sts" not in output


def test_launch_script_refuses_a_wrong_release_ref(tmp_path: Path) -> None:
    path = manifest(tmp_path, ref="origin/main")
    result = launch_plan(tmp_path, "-ManifestPath", str(path))
    assert result.returncode != 0
    assert "deploys origin/develop only" in flat(result.stdout + result.stderr)


def test_launch_script_refuses_a_mismatched_model_file(tmp_path: Path) -> None:
    path = manifest(tmp_path)
    # Match the commit the script checks, so only the model checksum can fail.
    head = subprocess.run(
        ["git", "-C", str(REPO), "rev-parse", "--verify", "origin/develop^{commit}"],
        capture_output=True,
        text=True,
    ).stdout.strip()
    if head:
        data = json.loads(path.read_text(encoding="utf-8"))
        data["commit"] = head
        path.write_text(json.dumps(data), encoding="utf-8")
    result = launch_plan(tmp_path, "-ManifestPath", str(path))
    assert result.returncode != 0
    assert "model file checksum does not match" in flat(result.stdout + result.stderr)


def test_launch_script_refuses_a_manifest_checksum_that_differs(tmp_path: Path) -> None:
    path = manifest(tmp_path)
    data = json.loads(path.read_text(encoding="utf-8"))
    data["model"]["sha256"] = "f" * 64
    path.write_text(json.dumps(data), encoding="utf-8")
    script = (
        f"$m = Get-Content '{path}' -Raw | ConvertFrom-Json\n"
        f"Assert-ReleaseManifest -Manifest $m -ModelMetadataPath '{METADATA}'"
    )
    assert "does not match the committed metadata" in refusal(script, tmp_path)


def test_partial_failure_report_lists_resources_and_the_cleanup(tmp_path: Path) -> None:
    script = "Get-PartialCleanupText -Created @('S3 bucket b', 'EC2 instance i-1')"
    result = run_ps(script, tmp_path)
    assert result.returncode == 0, result.stderr
    assert "S3 bucket b" in result.stdout and "EC2 instance i-1" in result.stdout
    assert "terminate-demo.ps1 -RemoveSupport -Execute" in result.stdout


def test_plan_only_run_prints_the_schedule_and_creates_nothing(tmp_path: Path) -> None:
    result = launch_plan(tmp_path, "-ManifestPath", str(tmp_path / "none.json"))
    output = result.stdout + result.stderr
    assert result.returncode == 0, output[-1500:]
    assert "PLAN ONLY: nothing was created" in output
    assert "--schedule-expression 'at(2027-01-10T19:00:00)'" in output
    assert "--schedule-expression-timezone UTC" in output
    assert "--flexible-time-window Mode=OFF" in output
    assert "--action-after-completion DELETE" in output
    for line in output.splitlines():
        if line.strip().startswith("aws "):
            assert line.rstrip().endswith(
                "--profile datamind-deployer --region eu-north-1"
            ), line
            assert "  " not in line.strip(), line
