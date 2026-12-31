"""Static checks of the supervisor-demo deployment files (``infra/``).

Docker and AWS are not available to the unit-test run, so these tests read the
files as text and assert the properties that matter most: nothing but Nginx is
published, third-party images are pinned by digest, no secret is baked in or
committed, every compose variable is produced by the secret generator, Nginx keeps
SSE unbuffered and the ACME path open, and the IAM drafts stay narrow. They do not
replace building the images, which CI and the first deployment do.
"""

from __future__ import annotations

import json
import re
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
INFRA = REPO / "infra"
COMPOSE = (INFRA / "compose" / "docker-compose.prod.yml").read_text(encoding="utf-8")


def service_blocks(text: str) -> dict[str, str]:
    """Split the ``services:`` section into one text block per service."""
    section = text.split("\nservices:\n", 1)[1].split("\nnetworks:\n", 1)[0]
    blocks: dict[str, list[str]] = {}
    current = ""
    for line in section.splitlines():
        match = re.match(r"^  ([a-z][a-z0-9-]*):\s*$", line)
        if match:
            current = match.group(1)
            blocks[current] = []
        elif current:
            blocks[current].append(line)
    return {name: "\n".join(lines) for name, lines in blocks.items()}


BLOCKS = service_blocks(COMPOSE)


def test_the_expected_services_exist_and_redis_does_not() -> None:
    assert {
        "postgres",
        "mongo",
        "python",
        "host",
        "web",
        "certbot",
        "db-bootstrap",
        "python-tools",
        "host-tools",
    } <= set(BLOCKS)
    assert not any("redis" in name for name in BLOCKS)
    assert "image: redis" not in COMPOSE


def test_only_the_web_service_publishes_ports() -> None:
    for name, block in BLOCKS.items():
        has_ports = re.search(r"^\s+ports:\s*$", block, re.MULTILINE) is not None
        assert has_ports == (name == "web"), name
    web_ports = re.findall(r'- "(\d+):(\d+)"', BLOCKS["web"])
    assert sorted(web_ports) == [("443", "443"), ("80", "80")]
    assert "5432:" not in COMPOSE and "27017:" not in COMPOSE
    assert "expose:" not in COMPOSE


def test_databases_and_python_live_only_on_the_internal_network() -> None:
    assert "backend:\n    internal: true" in COMPOSE
    for name in ("postgres", "mongo", "python"):
        assert "networks: [backend]" in BLOCKS[name], name
    assert "edge" in BLOCKS["web"] and "edge" in BLOCKS["host"]


def test_data_services_use_persistent_volumes_and_memory_limits() -> None:
    assert "pgdata:/var/lib/postgresql/data" in BLOCKS["postgres"]
    assert "mongodata:/data/db" in BLOCKS["mongo"]
    for name in ("postgres", "mongo", "python", "host", "web"):
        assert "mem_limit:" in BLOCKS[name], name
        assert "restart: unless-stopped" in BLOCKS[name], name
        assert "healthcheck:" in BLOCKS[name] or name in ("python", "host", "web")
    assert "--auth" in BLOCKS["mongo"]
    assert "--wiredTigerCacheSizeGB" in BLOCKS["mongo"]
    for name in ("postgres", "mongo"):
        assert "healthcheck:" in BLOCKS[name], name


def test_third_party_images_are_pinned_by_digest() -> None:
    images = re.findall(r"^\s+image:\s+(\S+)", COMPOSE, re.MULTILINE)
    external = [i for i in images if not i.startswith("datamind-")]
    assert (
        len(external) == 3
    )  # postgres, mongo, certbot; nginx, node and python are in the Dockerfiles
    for image in external:
        assert re.search(r"@sha256:[0-9a-f]{64}$", image), image
    for dockerfile in (INFRA / "docker").glob("*.Dockerfile"):
        text = dockerfile.read_text(encoding="utf-8")
        for arg in re.findall(r"^ARG \w+_IMAGE=(\S+)", text, re.MULTILINE):
            assert re.search(r"@sha256:[0-9a-f]{64}$", arg), (dockerfile.name, arg)


def test_every_compose_variable_is_generated_by_the_deployment_scripts() -> None:
    names = set(re.findall(r"\$\{([A-Z][A-Z0-9_]*)[:}-]", COMPOSE))
    generator = (INFRA / "scripts" / "generate-secrets.sh").read_text(encoding="utf-8")
    deploy = (INFRA / "scripts" / "deploy.sh").read_text(encoding="utf-8")
    lib = (INFRA / "scripts" / "lib.sh").read_text(encoding="utf-8")
    produced = set(re.findall(r"(?:ensure|set_env)\s+([A-Z][A-Z0-9_]*)", generator))
    produced |= set(re.findall(r"set_env\s+([A-Z][A-Z0-9_]*)", deploy))
    produced |= {"MODEL_ARTIFACT_DIR"} if "MODEL_ARTIFACT_DIR" in lib else set()
    missing = sorted(names - produced)
    assert not missing, f"compose variables nobody generates: {missing}"


def test_no_secret_value_is_written_into_compose_or_dockerfiles() -> None:
    secret_names = (
        r"(PASSWORD|SECRET|API_KEY|TOKEN|PRIVATE_KEY|MASTER_KEYS|CREDENTIALS_KEYS)"
    )
    for line in COMPOSE.splitlines():
        match = re.match(rf"^\s+[A-Z_]*{secret_names}[A-Z_]*:\s*(\S.*)$", line)
        if match:
            assert "${" in match.group(
                2
            ), f"literal secret-like value: {line.strip()[:60]}"
    for dockerfile in (INFRA / "docker").glob("*.Dockerfile"):
        text = dockerfile.read_text(encoding="utf-8")
        assert not re.search(rf"^\s*(ENV|ARG)\s+\w*{secret_names}", text, re.MULTILINE)
        assert ".env" not in re.sub(
            r"\.env\.example",
            "",
            " ".join(re.findall(r"^COPY .*$", text, re.MULTILINE)),
        )


def test_runtime_images_do_not_run_as_root_and_have_health_checks() -> None:
    host = (INFRA / "docker" / "host.Dockerfile").read_text(encoding="utf-8")
    python = (INFRA / "docker" / "python.Dockerfile").read_text(encoding="utf-8")
    web = (INFRA / "docker" / "web.Dockerfile").read_text(encoding="utf-8")
    assert "\nUSER node\n" in host.split("AS runtime", 1)[1]
    assert "\nUSER datamind\n" in python.split("AS runtime", 1)[1]
    for text in (host, python, web):
        assert "HEALTHCHECK" in text
    assert "--omit=dev" in host and "--ignore-scripts" in host
    assert "node:24" in host and "python:3.11" in python


def test_the_build_context_excludes_secrets_data_and_models() -> None:
    ignore = (REPO / ".dockerignore").read_text(encoding="utf-8")
    for pattern in (
        "**/.env",
        "**/node_modules",
        "**/*.joblib",
        "server/data",
        "**/*.pem",
    ):
        assert pattern in ignore, pattern
    assert ignore.lstrip().splitlines()[-1] != "!**"


def test_nginx_keeps_sse_unbuffered_acme_open_and_http_redirected() -> None:
    https = (INFRA / "nginx" / "modes" / "https.conf.template").read_text(
        encoding="utf-8"
    )
    http_only = (INFRA / "nginx" / "modes" / "http-only.conf.template").read_text(
        encoding="utf-8"
    )
    api = https.split("location /api/ {", 1)[1].split("\n  }\n", 1)[0]
    assert "proxy_buffering off;" in api and "gzip off;" in api
    assert "proxy_http_version 1.1;" in api and 'proxy_set_header Connection "";' in api
    timeout_match = re.search(r"proxy_read_timeout (\d+)s;", api)
    assert timeout_match is not None
    read_timeout = int(timeout_match.group(1))
    assert read_timeout > 90  # above AGENT_STREAM_TIMEOUT_MS (90 s)
    for mode in (https, http_only):
        assert "location ^~ /.well-known/acme-challenge/" in mode
        assert "listen 80" in mode
    assert "return 301 https://${PUBLIC_IP}$request_uri;" in https
    assert "/etc/letsencrypt/live/${PUBLIC_IP}/fullchain.pem" in https
    code = "\n".join(
        line for line in https.splitlines() if not line.strip().startswith("#")
    )
    assert "/mcp" not in code and "/internal" not in code and "python:8000" not in code
    assert "ssl_protocols TLSv1.2 TLSv1.3;" in https


def test_nginx_csp_matches_the_documented_production_policy() -> None:
    doc = (REPO / "docs" / "frontend" / "SECURITY_HEADERS.md").read_text(
        encoding="utf-8"
    )
    documented = re.search(r"```\n(default-src 'none';[^\n]+)\n```", doc)
    assert documented is not None
    snippet = (INFRA / "nginx" / "snippets" / "security-headers.conf").read_text(
        encoding="utf-8"
    )
    deployed = re.search(
        r'add_header Content-Security-Policy "([^"]+)" always;', snippet
    )
    assert deployed is not None
    assert deployed.group(1) == documented.group(1)
    for header in (
        "X-Content-Type-Options",
        "X-Frame-Options",
        "Referrer-Policy",
        "Cross-Origin-Opener-Policy",
        "Strict-Transport-Security",
    ):
        assert header in snippet


def test_certbot_uses_ip_address_shortlived_webroot_and_a_deploy_hook() -> None:
    script = (INFRA / "scripts" / "issue-certificate.sh").read_text(encoding="utf-8")
    loop = (INFRA / "certbot" / "renew-loop.sh").read_text(encoding="utf-8")
    hook = (INFRA / "certbot" / "renew-hook.sh").read_text(encoding="utf-8")
    for flag in (
        "--ip-address",
        "--preferred-profile shortlived",
        "--webroot",
        "--cert-name",
    ):
        assert flag in script, flag
    assert "--deploy-hook" in script and "--deploy-hook" in loop
    assert "kill -HUP 1" in hook
    assert "--staging" not in script and "selfsigned" not in script.lower()
    certbot_image = re.search(r"certbot/certbot:v(\d+)\.(\d+)\.\d+@", COMPOSE)
    assert certbot_image is not None
    assert (int(certbot_image.group(1)), int(certbot_image.group(2))) >= (5, 4)
    assert 'pid: "service:web"' in BLOCKS["certbot"]


def test_the_stack_never_starts_with_a_public_ip_it_did_not_detect() -> None:
    deploy = (INFRA / "scripts" / "deploy.sh").read_text(encoding="utf-8")
    assert "public_ip" in deploy and "set_env PUBLIC_IP" in deploy
    committed = [
        p
        for p in INFRA.rglob("*")
        if p.is_file()
        and p.suffix in {".sh", ".yml", ".conf", ".template", ".ps1", ".tpl"}
    ]
    ipv4 = re.compile(
        r"\b(?!127\.|0\.|169\.254\.|203\.0\.113\.)\d{1,3}(?:\.\d{1,3}){3}\b(?!/)"
    )
    for path in committed:
        for line in path.read_text(encoding="utf-8").splitlines():
            stripped = line.strip()
            if stripped.startswith("#") or "docker-compose-linux" in stripped:
                continue
            for hit in ipv4.findall(line):
                assert hit in {"0.0.0.0", "10.0.0.0"} or hit.startswith("5."), (
                    path.name,
                    hit,
                )


def test_iam_drafts_are_valid_json_regional_and_never_administrator() -> None:
    names = (
        "deployer-policy.json",
        "instance-role-policy.json",
        "instance-trust-policy.json",
    )
    for name in names:
        text = (INFRA / "aws" / "iam" / name).read_text(encoding="utf-8")
        document = json.loads(text)
        assert document["Version"] == "2012-10-17"
        assert "AdministratorAccess" not in text
        assert not re.search(r'"Action":\s*"\*"', text)
        assert not re.search(r"\b\d{12}\b", text), "an account id is committed"
    deployer = json.loads(
        (INFRA / "aws" / "iam" / "deployer-policy.json").read_text("utf-8")
    )
    run = [
        s for s in deployer["Statement"] if s["Sid"].startswith("LaunchOnlyTheApproved")
    ][0]
    assert run["Condition"]["StringEquals"]["ec2:InstanceType"] == "m7i-flex.large"
    denied = " ".join(
        a
        for s in deployer["Statement"]
        if s["Effect"] == "Deny"
        for a in s.get("Action", [])
    )
    for forbidden in (
        "iam:CreateAccessKey",
        "iam:CreateUser",
        "ec2:AllocateAddress",
        "rds:*",
    ):
        assert forbidden in denied, forbidden
    instance = json.loads(
        (INFRA / "aws" / "iam" / "instance-role-policy.json").read_text("utf-8")
    )
    assert [s["Action"] for s in instance["Statement"]] == ["s3:GetObject"]


def test_user_data_carries_no_secret_and_fits_the_ec2_limit() -> None:
    template = (INFRA / "aws" / "user-data.sh.tpl").read_text(encoding="utf-8")
    assert len(template.encode()) < 14000
    for forbidden in ("PASSWORD=", "SECRET=", "API_KEY", "aws_secret", "AKIA"):
        assert forbidden not in template, forbidden
    assert "terminate-at" in template and "shutdown -h now" in template


def test_launch_scripts_default_to_plan_only_and_never_open_ssh() -> None:
    launch = (INFRA / "aws" / "new-demo-environment.ps1").read_text(encoding="utf-8")
    assert "[switch]$Execute" in launch and "if (-not $Execute)" in launch
    assert "FromPort=22" not in launch and "--key-name" not in launch
    assert "--instance-initiated-shutdown-behavior terminate" in launch
    assert "HttpTokens=required" in launch and "DeleteOnTermination" in launch
    for forbidden in (
        "allocate-address",
        "create-nat-gateway",
        "create-access-key",
        "create-user",
    ):
        assert forbidden not in launch
    teardown = (INFRA / "aws" / "terminate-demo.ps1").read_text(encoding="utf-8")
    assert "[switch]$Execute" in teardown
