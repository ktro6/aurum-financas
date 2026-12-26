#!/bin/bash
set -euo pipefail
umask 077

# Parâmetros configuráveis via variáveis de ambiente (mantendo padrões anteriores)
PROD_DIR="${AURUM_PROD_DIR:-/mnt/emmc/aurum-financas}"
BUILD_DIR="${AURUM_BUILD_DIR:-/mnt/emmc/aurum-compromissos/dist}"
RELEASE_BASE="${AURUM_RELEASE_DIR:-/mnt/emmc}"
SERVICE_NAME="${AURUM_SERVICE_NAME:-aurum-financas}"
PORT="${AURUM_PORT:-3010}"
HOST="${AURUM_HOST:-127.0.0.1}"
DB_PATH="${AURUM_DB_PATH:-$PROD_DIR/data/aurum.db}"

release=$(mktemp -d "$RELEASE_BASE/aurum-release.XXXXXX")
stage="$release/new-dist"
backup="$release/aurum-pre-deploy.db"

# Validação pré-deploy dos artefatos de build e migrations obrigatórias
test -f "$BUILD_DIR/server/index.js"
test -f "$BUILD_DIR/client/index.html"
test -f "$BUILD_DIR/server/migrations/meta/_journal.json"
test -f "$BUILD_DIR/server/migrations/0004_historical_settlements.sql"
test -f "$BUILD_DIR/server/migrations/0005_mcp_integration.sql"
test -f "$PROD_DIR/dist/server/index.js"

cp -r --preserve=mode,timestamps "$BUILD_DIR" "$stage"
if [[ -n "$(find "$stage" -type l -print -quit)" ]]; then
  echo "Falha: o artefato de build contém links simbólicos não permitidos." >&2
  exit 1
fi
printf 'Release: %s\n' "$release"
printf 'Alvo: %s (serviço: %s, http://%s:%s)\n' "$PROD_DIR" "$SERVICE_NAME" "$HOST" "$PORT"
if [[ -f "$stage/server/build-info.json" ]]; then
  printf 'Build info: %s\n' "$(tr '\n' ' ' < "$stage/server/build-info.json")"
fi

rollback() {
  local exit_code=$?
  trap - EXIT
  if (( exit_code != 0 )); then
    if [[ -d "$release/previous-dist" ]]; then
      systemctl stop "$SERVICE_NAME" || true
      if [[ -d "$PROD_DIR/dist" ]]; then mv -- "$PROD_DIR/dist" "$release/failed-dist"; fi
      mv -- "$release/previous-dist" "$PROD_DIR/dist"
    fi
    systemctl start "$SERVICE_NAME"
    printf 'Versão anterior restaurada. Diretório: %s\n' "$release"
    if [[ -f "$backup" ]]; then
      printf 'ATENÇÃO: verifique se migrations foram aplicadas antes da falha. Backup SQLite pré-deploy: %s\n' "$backup" >&2
    fi
  fi
  exit "$exit_code"
}

trap rollback EXIT
systemctl stop "$SERVICE_NAME"

# Backup consistente pré-deploy via SQLite online backup API
python3 - "$DB_PATH" "$backup" <<'PY'
import os
import sqlite3
import sys

source, backup = sys.argv[1:]
with sqlite3.connect("file:" + source + "?mode=ro", uri=True) as original:
    with sqlite3.connect(backup) as copy:
        original.backup(copy)
        assert copy.execute("PRAGMA integrity_check").fetchall() == [("ok",)]
        for table in ("accounts", "credit_cards", "transactions"):
            query = f"SELECT count(*) FROM {table}"
            assert original.execute(query).fetchone() == copy.execute(query).fetchone()
os.chmod(backup, 0o600)
print("Backup SQLite consistente e verificado.")
PY

mv -- "$PROD_DIR/dist" "$release/previous-dist"
mv -- "$stage" "$PROD_DIR/dist"
systemctl start "$SERVICE_NAME"

health_ok=0
for _ in $(seq 1 30); do
  if curl -fsS --max-time 2 "http://${HOST}:${PORT}/api/health" >"$release/health.json"; then
    health_ok=1
    break
  fi
  sleep 1
done
if (( health_ok != 1 )); then
  echo "Falha: /api/health não respondeu em http://${HOST}:${PORT} após 30s." >&2
  exit 1
fi

# Validação pós-deploy: saúde HTTP, SPA/chunks, endpoints protegidos, migrations 0004/0005 e integridade SQLite
python3 - "$DB_PATH" "$release/health.json" "http://${HOST}:${PORT}" <<'PY'
import json
import pathlib
import re
import sqlite3
import sys
import urllib.error
import urllib.request

database, health, base = sys.argv[1:]
health_payload = json.loads(pathlib.Path(health).read_text())
assert health_payload["status"] == "ok", f"Health inesperado: {health_payload}"

# 1. SPA + bundle principal (compatível com code splitting)
with urllib.request.urlopen(base + "/carteira", timeout=10) as response:
    html = response.read().decode()
    assert response.status == 200
match = re.search(r'<script[^>]+src="(/assets/[^"]+\.js)"', html)
assert match, "Asset JS principal não encontrado no HTML da SPA."
with urllib.request.urlopen(base + match.group(1), timeout=15) as response:
    assert response.status == 200
    assert len(response.read()) > 1000

# 2. Endpoints autenticados devem rejeitar acesso anônimo com 401
for protected_path in (
    "/api/obligations",
    "/api/mcp/tokens",
    "/api/data/backups/status",
    "/api/system/version",
):
    try:
        urllib.request.urlopen(base + protected_path, timeout=10)
    except urllib.error.HTTPError as error:
        assert error.code == 401, f"{protected_path} retornou {error.code}, esperado 401."
    else:
        raise AssertionError(f"A rota {protected_path} deveria exigir autenticação.")

# 3. Verificação das tabelas de compromissos (0003/0004), MCP (0005) e integridade do SQLite
with sqlite3.connect("file:" + database + "?mode=ro", uri=True) as conn:
    required_tables = (
        "obligations",
        "obligation_installments",
        "obligation_payments",
        "obligation_allocations",
        "mcp_tokens",
        "mcp_oauth_clients",
        "mcp_oauth_codes",
        "mcp_oauth_tokens",
        "mcp_audit_logs",
    )
    for table in required_tables:
        conn.execute(f"SELECT 1 FROM {table} LIMIT 1").fetchall()

    # 0004_historical_settlements: transaction_id deve ser nullable (notnull == 0)
    tx_col = next(
        column
        for column in conn.execute("PRAGMA table_info(obligation_payments)")
        if column[1] == "transaction_id"
    )
    assert tx_col[3] == 0, "obligation_payments.transaction_id deveria permitir NULL."

    # Confirma que todas as 6 migrations (0000..0005) foram registradas pelo Drizzle
    mig_count = conn.execute("SELECT count(*) FROM __drizzle_migrations").fetchone()[0]
    assert mig_count >= 6, f"Esperado >= 6 migrations aplicadas, encontrado {mig_count}."

    assert conn.execute("PRAGMA integrity_check").fetchall() == [("ok",)]

print(
    f"{base}: saúde, SPA, API autenticada, migrations (0004/0005 + tabelas MCP) e integridade SQLite verificados."
)
PY

systemctl is-active "$SERVICE_NAME"
trap - EXIT
printf 'PUBLICADO: %s\n' "$release"
