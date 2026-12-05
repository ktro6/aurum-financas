#!/bin/bash
set -euo pipefail
umask 077
prod=/mnt/emmc/aurum-financas
build=/mnt/emmc/aurum-compromissos/dist
release=$(mktemp -d /mnt/emmc/aurum-release.XXXXXX)
stage="$release/new-dist"
backup="$release/aurum-pre-deploy.db"

test -f "$build/server/migrations/0004_historical_settlements.sql"
test -f "$prod/dist/server/index.js"
cp -a "$build" "$stage"
printf 'Release: %s\n' "$release"

rollback() {
  local exit_code=$?
  trap - EXIT
  if (( exit_code != 0 )); then
    if [[ -d "$release/previous-dist" ]]; then
      systemctl stop aurum-financas || true
      if [[ -d "$prod/dist" ]]; then mv -- "$prod/dist" "$release/failed-dist"; fi
      mv -- "$release/previous-dist" "$prod/dist"
    fi
    systemctl start aurum-financas
    printf 'Versão anterior restaurada. Diretório: %s\n' "$release"
  fi
  exit "$exit_code"
}

trap rollback EXIT
systemctl stop aurum-financas
python3 - "$prod/data/aurum.db" "$backup" <<'PY'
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
mv -- "$prod/dist" "$release/previous-dist"
mv -- "$stage" "$prod/dist"
systemctl start aurum-financas
for attempt in $(seq 1 30); do
  if curl -fsS --max-time 2 http://127.0.0.1:3010/api/health >"$release/health.json"; then break; fi
  sleep 1
done
python3 - "$prod/data/aurum.db" "$release/health.json" <<'PY'
import json
import pathlib
import re
import sqlite3
import sys
import urllib.error
import urllib.request

database, health = sys.argv[1:]
assert json.loads(pathlib.Path(health).read_text())["status"] == "ok"
base = "http://127.0.0.1:3010"
with urllib.request.urlopen(base + "/carteira", timeout=10) as response:
    html = response.read().decode()
    assert response.status == 200
asset = re.search(r'<script[^>]+src="(/assets/[^"]+\.js)"', html).group(1)
with urllib.request.urlopen(base + asset, timeout=15) as response:
    assert "Quitar parcelas juntas" in response.read().decode()
try:
    urllib.request.urlopen(base + "/api/obligations", timeout=10)
except urllib.error.HTTPError as error:
    assert error.code == 401
else:
    raise AssertionError("A rota de compromissos deveria exigir autenticação.")
with sqlite3.connect("file:" + database + "?mode=ro", uri=True) as conn:
    for table in ("obligations", "obligation_installments", "obligation_payments", "obligation_allocations"):
        conn.execute(f"SELECT 1 FROM {table} LIMIT 1").fetchall()
    assert next(column for column in conn.execute("PRAGMA table_info(obligation_payments)") if column[1] == "transaction_id")[3] == 0
    assert conn.execute("PRAGMA integrity_check").fetchall() == [("ok",)]
print("Porta 3010: saúde, carteira, API autenticada e migração verificados.")
PY
systemctl is-active aurum-financas
trap - EXIT
printf 'PUBLICADO: %s\n' "$release"
