#!/usr/bin/env bash
# Docker smoke test: builds the image (unless IMAGE is set and SKIP_BUILD=1), runs it
# like compose.yaml does and checks non-root user, HEALTHCHECK, binding on the LAN IP,
# the separate MCP port and /data persistence across a container restart.
set -euo pipefail

IMAGE="${IMAGE:-life-hub:test}"
NAME="life-hub-smoke"
VOLUME="life-hub-smoke-data"
APP_PORT="${APP_PORT:-4700}"
MCP_PORT="${MCP_PORT:-4701}"
TOKEN="smoke-token-0123456789abcdefghijklmnopqrstuv"
LAN_IP="$(ip -4 -o addr show scope global | awk '{split($4, a, "/"); print a[1]; exit}')"

cleanup() {
	docker rm -f "$NAME" >/dev/null 2>&1 || true
	docker volume rm -f "$VOLUME" >/dev/null 2>&1 || true
}
trap cleanup EXIT

fail() {
	echo "FAIL: $*" >&2
	docker logs "$NAME" >&2 || true
	exit 1
}

wait_healthy() {
	for _ in $(seq 1 60); do
		status="$(docker inspect -f '{{.State.Health.Status}}' "$NAME")"
		[ "$status" = "healthy" ] && return 0
		sleep 1
	done
	fail "container did not become healthy (status: $status)"
}

[ -n "$LAN_IP" ] || fail "no LAN IP found"
if [ "${SKIP_BUILD:-0}" != "1" ]; then
	docker build -t "$IMAGE" .
fi
cleanup

docker run -d --name "$NAME" \
	--read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges:true \
	-p "$APP_PORT:3000" -p "$MCP_PORT:3001" \
	-v "$VOLUME:/data" \
	-e "ALLOWED_HOSTS=$LAN_IP" \
	-e "MCP_AUTH_TOKEN=$TOKEN" \
	"$IMAGE" >/dev/null

wait_healthy
echo "ok: HEALTHCHECK reports healthy"

uid="$(docker exec "$NAME" id -u)"
[ "$uid" != "0" ] || fail "container runs as root"
echo "ok: runs as UID $uid"

code="$(curl -s -o /dev/null -w '%{http_code}' "http://$LAN_IP:$APP_PORT/api/v1/health")"
[ "$code" = "200" ] || fail "health via LAN IP returned $code"
echo "ok: reachable via LAN IP $LAN_IP:$APP_PORT"

code="$(curl -s -o /dev/null -w '%{http_code}' -H 'Host: evil.example' "http://$LAN_IP:$APP_PORT/api/v1/health")"
[ "$code" = "403" ] || fail "foreign Host header returned $code"
echo "ok: foreign Host header rejected"

init='{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"smoke","version":"1"}}}'
mcp() {
	curl -s -o /dev/null -w '%{http_code}' -X POST "http://$LAN_IP:$MCP_PORT/mcp" \
		-H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' "$@" -d "$init"
}
[ "$(mcp)" = "401" ] || fail "MCP without token did not return 401"
[ "$(mcp -H 'Authorization: Bearer wrong-token-0123456789abcdefghijklmnop')" = "403" ] || fail "MCP with wrong token did not return 403"
[ "$(mcp -H "Authorization: Bearer $TOKEN")" = "200" ] || fail "MCP initialize with token failed"
code="$(curl -s -o /dev/null -w '%{http_code}' "http://$LAN_IP:$MCP_PORT/api/v1/health")"
[ "$code" = "404" ] || fail "API reachable on MCP port ($code)"
echo "ok: MCP on separate port with bearer auth, no API there"

without_session() {
	curl -s -o /dev/null -w '%{http_code}' "http://$LAN_IP:$APP_PORT/api/v1/tasks"
}
[ "$(without_session)" = "401" ] || fail "a new installation answers without an account"
echo "ok: a new installation answers nothing but the setup"

# Account: the setup code is only in a private file, works once and never reaches the log.
[ "$(docker exec "$NAME" stat -c %a /data/setup-code)" = "600" ] || fail "setup code file is not private"
code="$(docker exec "$NAME" cat /data/setup-code)"
auth() {
	curl -s -o /dev/null -w '%{http_code}' -X POST "http://$LAN_IP:$APP_PORT/api/v1/auth/$1" \
		-H "Origin: http://$LAN_IP:$APP_PORT" -H 'Content-Type: application/json' -d "$2"
}
[ "$(auth setup "{\"code\":\"$code\",\"username\":\"smoke\",\"password\":\"smoke-test-password\"}")" = "201" ] || fail "creating the account failed"
docker exec "$NAME" test ! -e /data/setup-code || fail "setup code file is still there"
new_password="$(docker exec "$NAME" node dist/server/tools/reset-password.js | sed -n 's/^Neues Passwort: //p')"
[ "$(auth login '{"username":"smoke","password":"smoke-test-password"}')" = "400" ] || fail "old password still works after the reset"
[ "$(auth login "{\"username\":\"smoke\",\"password\":\"$new_password\"}")" = "200" ] || fail "signing in with the reset password failed"
if docker logs "$NAME" 2>&1 | grep -qF -e "$code" -e smoke-test-password -e "$new_password"; then
	echo "FAIL: a secret is in the container log" >&2
	exit 1
fi
session="$(curl -s -D - -o /dev/null -X POST "http://$LAN_IP:$APP_PORT/api/v1/auth/login" \
	-H "Origin: http://$LAN_IP:$APP_PORT" -H 'Content-Type: application/json' \
	-d "{\"username\":\"smoke\",\"password\":\"$new_password\"}" | sed -n 's/^[Ss]et-[Cc]ookie: \([^;]*\).*/\1/p')"
api_key="$(curl -s -X POST "http://$LAN_IP:$APP_PORT/api/v1/auth/keys" -H "Cookie: $session" \
	-H "Origin: http://$LAN_IP:$APP_PORT" -H 'Content-Type: application/json' -d '{"name":"smoke"}' | sed -n 's/.*"key":"\([^"]*\)".*/\1/p')"
with_key() {
	curl -s -o /dev/null -w '%{http_code}' -H "Authorization: Bearer $api_key" "$@" "http://$LAN_IP:$APP_PORT/api/v1/tasks"
}
[ "$(with_key)" = "200" ] || fail "reading with an API key failed"
[ "$(with_key -X POST -H 'Content-Type: application/json' -d '{"title":"x"}')" = "403" ] || fail "a read-only API key could write"
if docker logs "$NAME" 2>&1 | grep -qF -e "$api_key"; then
	echo "FAIL: the API key is in the container log" >&2
	exit 1
fi
[ "$(without_session)" = "401" ] || fail "tasks are readable without signing in"
curl -sf -X POST "http://$LAN_IP:$APP_PORT/api/v1/tasks" -H "Cookie: $session" \
	-H "Origin: http://$LAN_IP:$APP_PORT" -H 'Content-Type: application/json' \
	-d '{"title":"Smoke-Test bleibt erhalten"}' >/dev/null || fail "creating a task failed"
echo "ok: API key reads, does not write and is not in the log"
echo "ok: account setup, password reset and sign-in, no secrets in the log"

docker restart "$NAME" >/dev/null
wait_healthy
curl -sf -H "Cookie: $session" "http://$LAN_IP:$APP_PORT/api/v1/tasks" | grep -q 'Smoke-Test bleibt erhalten' || fail "task lost after restart"
echo "ok: /data and the sign-in persist across container restart"

docker exec "$NAME" sh -c 'ls /data/backups | grep -q daily-' || fail "no daily backup in /data/backups"
echo "ok: daily backup written"
echo "Docker smoke test passed"
