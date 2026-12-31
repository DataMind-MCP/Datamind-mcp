#!/bin/bash
# EC2 user data for the DataMind supervisor demo (Amazon Linux 2023, x86_64).
# Rendered by infra/aws/new-demo-environment.ps1, which replaces the double-underscore markers below.
# It contains NO secret: only a bucket name, object keys and checksums. The role attached to
# the instance (read-only on two prefixes of one bucket) downloads the files. Secrets are
# generated later, on the server, by infra/scripts/generate-secrets.sh.
#
# Everything is logged to /var/log/datamind-bootstrap.log. The state of the bootstrap is in
# /opt/datamind/state/bootstrap-status (running | ready | failed).
set -Eeuo pipefail
exec > >(tee -a /var/log/datamind-bootstrap.log) 2>&1

BUCKET="__BUCKET__"
RELEASE_KEY="__RELEASE_KEY__"
RELEASE_SHA256="__RELEASE_SHA256__"
MODEL_KEY="__MODEL_KEY__"            # empty when no model file was uploaded
MODEL_SHA256="__MODEL_SHA256__"
MODEL_VERSION="__MODEL_VERSION__"
LIFETIME_HOURS="__LIFETIME_HOURS__"
COMPOSE_VERSION="v5.8.1"
COMPOSE_SHA256="cf2713394ca63900da5d00e0be12045634cea93a504e1ab2f2ae24eed7f2d359"

export AWS_DEFAULT_REGION="eu-north-1"
H=/opt/datamind
mkdir -p "$H"/{app,secrets,state,model-artifacts}
chmod 700 "$H/secrets"
echo running > "$H/state/bootstrap-status"
trap 'echo failed > /opt/datamind/state/bootstrap-status' ERR

echo "== automatic termination: ${LIFETIME_HOURS} hours after first boot"
# The deadline is stored as an absolute time, so a reboot cannot extend the lifetime. When it
# passes, the OS shuts down; the instance was launched with
# --instance-initiated-shutdown-behavior terminate, which deletes it and (DeleteOnTermination)
# its volume.
if [ ! -f "$H/state/terminate-at" ]; then
  echo $(( $(date +%s) + LIFETIME_HOURS * 3600 )) > "$H/state/terminate-at"
fi
cat > /usr/local/sbin/datamind-self-terminate <<'EOS'
#!/bin/bash
deadline="$(cat /opt/datamind/state/terminate-at 2>/dev/null || echo 0)"
if [ "$deadline" -gt 0 ] && [ "$(date +%s)" -ge "$deadline" ]; then
  logger -t datamind "demo lifetime reached; shutting down (instance terminates)"
  /sbin/shutdown -h now
fi
EOS
chmod 755 /usr/local/sbin/datamind-self-terminate
cat > /etc/systemd/system/datamind-self-terminate.service <<'EOS'
[Unit]
Description=Terminate the DataMind demo instance after its lifetime
[Service]
Type=oneshot
ExecStart=/usr/local/sbin/datamind-self-terminate
EOS
cat > /etc/systemd/system/datamind-self-terminate.timer <<'EOS'
[Unit]
Description=Check the DataMind demo lifetime every 5 minutes
[Timer]
OnBootSec=2min
OnUnitActiveSec=5min
[Install]
WantedBy=timers.target
EOS
systemctl daemon-reload
systemctl enable --now datamind-self-terminate.timer

echo "== swap (2 GiB safety net for image builds)"
if [ ! -f /swapfile ]; then
  dd if=/dev/zero of=/swapfile bs=1M count=2048 status=none
  chmod 600 /swapfile && mkswap /swapfile >/dev/null && swapon /swapfile
fi

echo "== packages"
dnf -y install docker python3 tar gzip >/dev/null
systemctl enable --now docker
# Docker Compose v2 plugin, pinned and checked against its published SHA-256.
mkdir -p /usr/local/lib/docker/cli-plugins
curl -fsSL -o /usr/local/lib/docker/cli-plugins/docker-compose \
  "https://github.com/docker/compose/releases/download/${COMPOSE_VERSION}/docker-compose-linux-x86_64"
echo "${COMPOSE_SHA256}  /usr/local/lib/docker/cli-plugins/docker-compose" | sha256sum -c -
chmod 755 /usr/local/lib/docker/cli-plugins/docker-compose
docker compose version

echo "== release bundle"
aws s3 cp "s3://${BUCKET}/${RELEASE_KEY}" /tmp/release.tar.gz --only-show-errors
echo "${RELEASE_SHA256}  /tmp/release.tar.gz" | sha256sum -c -
tar -xzf /tmp/release.tar.gz -C "$H/app"
rm -f /tmp/release.tar.gz

if [ -n "$MODEL_KEY" ]; then
  echo "== churn model file"
  mkdir -p "$H/model-artifacts/${MODEL_VERSION}"
  aws s3 cp "s3://${BUCKET}/${MODEL_KEY}" "$H/model-artifacts/${MODEL_VERSION}/model.joblib" --only-show-errors
  echo "${MODEL_SHA256}  $H/model-artifacts/${MODEL_VERSION}/model.joblib" | sha256sum -c -
  chmod -R a+rX "$H/model-artifacts"
fi

echo "== deploy"
deploy_args=()
[ -n "$MODEL_KEY" ] || deploy_args+=(--without-model)
bash "$H/app/infra/scripts/deploy.sh" "${deploy_args[@]}"

echo "== certificate (not fatal: re-run issue-certificate.sh after fixing the security group)"
if ! bash "$H/app/infra/scripts/issue-certificate.sh"; then
  echo "certificate issuance failed; see docs/deployment/SUPERVISOR_DEMO_GUIDE.md, troubleshooting"
fi

trap - ERR
echo ready > "$H/state/bootstrap-status"
echo "== bootstrap finished at $(date -u +%FT%TZ)"
