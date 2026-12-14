#!/bin/bash
set -euo pipefail
run=(docker run --init --rm --network none -e HTTP_PROXY= -e HTTPS_PROXY= -e http_proxy= -e https_proxy= --cap-drop ALL --security-opt=no-new-privileges:true)
# Run against a built image with no external network or production volumes.
image=${1:-cloudmac:phase5}
"${run[@]}" "$image" bash -ec '
  test "$(id -u)" = 1000
  test "$(command -v codex)" = /usr/local/bin/codex
  test ! -f "$CODEX_HOME/proxy/config.json"
  test -z "${CODEX_LOCAL_PROXY-}${HTTP_PROXY-}${HTTPS_PROXY-}"
  codex --version
  xray version | head -1
  mkdir -p /tmp/probe/bin
  ln -s /usr/bin/env /tmp/probe/bin/codex
  if NPM_CONFIG_PREFIX=/tmp/probe codex | grep -Ei "^(http|https)_proxy=."; then exit 1; fi
  CODEX_LOCAL_PROXY=http://localhost:1234 NPM_CONFIG_PREFIX=/tmp/probe codex | grep -Fx "HTTP_PROXY=http://localhost:1234"
  echo "PASS: direct and explicit override"
'
"${run[@]}" -e VLESS_PORT=443 "$image" bash -ec '
  test ! -f "$CODEX_HOME/proxy/config.json"
  test -z "${CODEX_LOCAL_PROXY-}${HTTP_PROXY-}${HTTPS_PROXY-}"
  echo "PASS: incomplete"
'
params=(-e VLESS_ADDRESS=example.invalid -e VLESS_PORT=443 -e VLESS_SNI=example.invalid
        -e VLESS_UUID="$(node -p 'crypto.randomUUID()')"
        -e VLESS_PBK="$(node -p 'crypto.getRandomValues(Buffer.alloc(32)).toString("base64url")')"
        -e VLESS_SID="$(node -p 'crypto.getRandomValues(Buffer.alloc(8)).toString("hex")')")
"${run[@]}" "${params[@]}" "$image" bash -ec '
  test "$CODEX_LOCAL_PROXY" = http://127.0.0.1:10809
  test -z "${HTTP_PROXY-}${HTTPS_PROXY-}${VLESS_UUID-}"
  test "$(stat -c %a "$CODEX_HOME/proxy/config.json")" = 600
  xray run -test -c "$CODEX_HOME/proxy/config.json"
  codex --version
  mkdir -p /tmp/probe/bin
  ln -s /usr/bin/env /tmp/probe/bin/codex
  NPM_CONFIG_PREFIX=/tmp/probe codex | grep -Fx "HTTPS_PROXY=$CODEX_LOCAL_PROXY"
  env -u CODEX_LOCAL_PROXY NPM_CONFIG_PREFIX=/tmp/probe codex | grep -Fx "HTTP_PROXY=$CODEX_LOCAL_PROXY"
  test -z "${HTTP_PROXY-}${HTTPS_PROXY-}"
  echo "PASS: Xray, Codex-only proxy, docker exec fallback"
'
