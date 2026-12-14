#!/bin/bash
set -euo pipefail

# An existing named volume masks files installed at image build time.
if [[ ! -x "$NPM_CONFIG_PREFIX/bin/codex" ]]; then
    cp -R /opt/codex-seed/. "$NPM_CONFIG_PREFIX/"
fi

config="$CODEX_HOME/proxy/config.json"
: > /etc/environment
node - "$config" <<'JS'
const fs = require('node:fs')
const path = require('node:path')
const file = process.argv[2]
const { VLESS_ADDRESS: address, VLESS_PORT, VLESS_UUID: id, VLESS_SNI: serverName,
        VLESS_PBK: publicKey, VLESS_SID: shortId } = process.env
const fields = [address, VLESS_PORT, id, serverName, publicKey, shortId]
if (!fields.every(value => value?.trim())) {
  if (fields.some(Boolean)) console.warn('Incomplete VLESS settings. Codex proxy disabled.')
  fs.rmSync(file, { force: true })
  process.exit(0)
}
const port = Number(VLESS_PORT)
if (!/^\d+$/.test(VLESS_PORT) || port < 1 || port > 65535) {
  throw Error('VLESS_PORT must be an integer between 1 and 65535')
}
const config = {
  inbounds: [{ listen: '127.0.0.1', port: 10809, protocol: 'http' }],
  outbounds: [{
    protocol: 'vless',
    settings: { vnext: [{ address, port, users: [{ id, encryption: 'none', flow: 'xtls-rprx-vision' }] }] },
    streamSettings: {
      network: 'tcp', security: 'reality',
      realitySettings: { fingerprint: 'chrome', serverName, publicKey, shortId }
    }
  }]
}
fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
fs.writeFileSync(file + '.tmp', JSON.stringify(config), { mode: 0o600 })
fs.renameSync(file + '.tmp', file)
JS
unset VLESS_ADDRESS VLESS_PORT VLESS_UUID VLESS_SNI VLESS_PBK VLESS_SID

if [[ -f "$config" ]]; then
    (umask 077; exec /usr/local/bin/xray run -c "$config") >/tmp/xray.log 2>&1 &
    pid=$!
    for ((i=0; i<100; i++)); do
        kill -0 "$pid" 2>/dev/null || break
        if (echo > /dev/tcp/127.0.0.1/10809) 2>/dev/null; then
            export CODEX_LOCAL_PROXY=http://127.0.0.1:10809
            echo "CODEX_LOCAL_PROXY=$CODEX_LOCAL_PROXY" > /etc/environment
            break
        fi
        sleep 0.1
    done
    if [[ ! -s /etc/environment ]]; then
        echo 'Xray failed to start. Check /tmp/xray.log.' >&2
        exit 1
    fi
fi

exec "$@"
