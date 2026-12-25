#!/usr/bin/env bash
# tab-shot 네이티브 메시징 호스트 설치. 확장을 unpacked로 로드한 뒤 그 확장 ID를 인자로 넘긴다.
#   bash bin/install-native-host.sh <EXTENSION_ID> [chrome|chromium|brave|edge]
#
# GUI로 실행되는 Chrome은 로그인 셸 PATH(homebrew 등)를 안 물려받아 `env node`가 실패할 수 있다 →
# 절대 node 경로를 박은 런처 래퍼를 만들고 매니페스트가 그걸 가리키게 한다.
set -euo pipefail

HOST_NAME="io.github.scbang.tab_shot"
EXT_ID="${1:?사용법: install-native-host.sh <EXTENSION_ID> [browser]}"
BROWSER="${2:-chrome}"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
HOST_JS="$SCRIPT_DIR/native-host.js"
LAUNCHER="$SCRIPT_DIR/native-host-launcher.sh"

NODE_BIN="$(command -v node || true)"
[ -n "$NODE_BIN" ] || { echo "node를 PATH에서 못 찾음" >&2; exit 1; }

# 매니페스트 디렉토리(브라우저·OS별)
case "$(uname -s)" in
  Darwin) BASE="$HOME/Library/Application Support" ;;
  Linux)  BASE="$HOME/.config" ;;
  *) echo "지원 안 하는 OS: $(uname -s)" >&2; exit 1 ;;
esac
case "$BROWSER" in
  chrome)   [ "$(uname -s)" = Darwin ] && DIR="$BASE/Google/Chrome/NativeMessagingHosts" || DIR="$BASE/google-chrome/NativeMessagingHosts" ;;
  chromium) [ "$(uname -s)" = Darwin ] && DIR="$BASE/Chromium/NativeMessagingHosts"       || DIR="$BASE/chromium/NativeMessagingHosts" ;;
  brave)    DIR="$BASE/BraveSoftware/Brave-Browser/NativeMessagingHosts" ;;
  edge)     [ "$(uname -s)" = Darwin ] && DIR="$BASE/Microsoft Edge/NativeMessagingHosts" || DIR="$BASE/microsoft-edge/NativeMessagingHosts" ;;
  *) echo "지원 안 하는 브라우저: $BROWSER" >&2; exit 1 ;;
esac

# 절대 node 경로를 박은 런처(Chrome GUI 실행 PATH 문제 회피)
cat > "$LAUNCHER" <<EOF
#!/usr/bin/env bash
exec "$NODE_BIN" "$HOST_JS" "\$@"
EOF
chmod +x "$LAUNCHER" "$HOST_JS"

mkdir -p "$DIR"
cat > "$DIR/$HOST_NAME.json" <<EOF
{
  "name": "$HOST_NAME",
  "description": "tab-shot native messaging host",
  "path": "$LAUNCHER",
  "type": "stdio",
  "allowed_origins": ["chrome-extension://$EXT_ID/"]
}
EOF

echo "설치됨: $DIR/$HOST_NAME.json"
echo "  path     = $LAUNCHER"
echo "  node     = $NODE_BIN"
echo "  ext      = chrome-extension://$EXT_ID/"
echo "확장(service-worker)의 HOST_NAME과 매니페스트 name이 '$HOST_NAME'으로 일치하는지 확인."
echo "확장 reload 후 적용."
