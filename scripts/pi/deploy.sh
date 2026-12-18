#!/usr/bin/env bash
# Deploys the CUSS 2 platform (Raspberry Pi backend) to a Pi and runs it as a systemd service.
#   PI_HOST=pi@egate.local ./scripts/pi/deploy.sh
set -euo pipefail

: "${PI_HOST:?Set PI_HOST, e.g. PI_HOST=pi@egate.local}"
PI_DIR=/opt/egate
CUSS2_PORT=7700
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"

echo "==> Syncing to ${PI_HOST}:${PI_DIR}"
# shellcheck disable=SC2029
ssh "$PI_HOST" "sudo mkdir -p '$PI_DIR' && sudo chown \"\$(id -u):\$(id -g)\" '$PI_DIR'"
rsync -az --delete --exclude node_modules --exclude twin/dist --exclude artifacts --exclude .git --exclude ".env*" "$ROOT/" "$PI_HOST:$PI_DIR/"

echo "==> Installing Node 22, pigpio and dependencies"
ssh "$PI_HOST" bash -s <<'REMOTE'
set -euo pipefail
if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 22 ]; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
  sudo apt-get install -y nodejs
fi
sudo apt-get install -y pigpio
sudo systemctl stop pigpiod || true
cd /opt/egate
npm ci --omit=dev
npm install --no-save pigpio tsx
REMOTE

echo "==> Installing systemd unit egate-platform.service"
# shellcheck disable=SC2087
ssh "$PI_HOST" "sudo tee /etc/systemd/system/egate-platform.service >/dev/null" <<UNIT
[Unit]
Description=E-gate CUSS 2 platform (Raspberry Pi backend)
After=network-online.target

[Service]
WorkingDirectory=${PI_DIR}
Environment=PLATFORM_BACKEND=rpi
Environment=CUSS2_PORT=${CUSS2_PORT}
EnvironmentFile=/etc/egate/platform.env
ExecStart=/usr/bin/node --import tsx src/platform/main.ts --backend rpi
Restart=on-failure
User=root

[Install]
WantedBy=multi-user.target
UNIT
ssh "$PI_HOST" "sudo systemctl daemon-reload && sudo systemctl enable egate-platform && sudo systemctl restart egate-platform"

echo "==> Health check"
sleep 4
# shellcheck disable=SC2029
ssh "$PI_HOST" "curl -fsS http://127.0.0.1:${CUSS2_PORT}/health" && echo
echo "Done. Run the hardware smoke test with: ssh $PI_HOST 'cd $PI_DIR && sudo systemctl stop egate-platform && sudo npx tsx scripts/pi/smoke-test.ts; sudo systemctl start egate-platform'"
