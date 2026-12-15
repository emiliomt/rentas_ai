#!/usr/bin/env bash
# Prueba migraciones + seed + RLS contra un Postgres desechable (sin Docker).
# Requiere binarios de PostgreSQL 15+. Uso:  supabase/tests/run-local.sh
# (si eres root: su postgres -c "bash supabase/tests/run-local.sh")
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
PGBIN="${PGBIN:-$(dirname "$(ls /usr/lib/postgresql/*/bin/postgres 2>/dev/null | sort -V | tail -1 || command -v postgres)")}"
DATA="$(mktemp -d)"; PORT="${PGPORT:-54399}"
"$PGBIN/initdb" -D "$DATA" -U postgres --auth=trust >/dev/null
"$PGBIN/pg_ctl" -D "$DATA" -o "-p $PORT -k $DATA -c listen_addresses=''" -l "$DATA/log" -w start >/dev/null
trap '"$PGBIN/pg_ctl" -D "$DATA" -m immediate stop >/dev/null 2>&1; rm -rf "$DATA"' EXIT
P=("$PGBIN/psql" -h "$DATA" -p "$PORT" -U postgres -d postgres -v ON_ERROR_STOP=1 -q)

echo "› shim de Supabase";  "${P[@]}" -f "$ROOT/supabase/tests/shim_supabase.sql"
for f in "$ROOT"/supabase/migrations/*.sql; do echo "› migración $(basename "$f")"; "${P[@]}" -f "$f"; done
echo "› seed";              "${P[@]}" -f "$ROOT/supabase/seed.sql"
echo "› pruebas de RLS/triggers"; "${P[@]}" -f "$ROOT/supabase/tests/rls.sql"
echo "› pruebas de funciones (Fase 1)"; "${P[@]}" -f "$ROOT/supabase/tests/funciones.sql"
echo "› pruebas de rieles de cobro (Fase 2)"; "${P[@]}" -f "$ROOT/supabase/tests/rieles.sql"
echo "› pruebas de la cola de mensajes (Fase 4)"; "${P[@]}" -f "$ROOT/supabase/tests/mensajes.sql"
echo "› pruebas de colocación (Fase 5)"; "${P[@]}" -f "$ROOT/supabase/tests/colocacion.sql"
echo "› pruebas del modelo comercial (Fase 6)"; "${P[@]}" -f "$ROOT/supabase/tests/modelo.sql"

# Segunda pasada: el paquete único del SQL Editor debe dejar la base idéntica (mismas pruebas)
echo "› paquete único (aplicar-en-sql-editor.sql) en una base nueva"
"$PGBIN/createdb" -h "$DATA" -p "$PORT" -U postgres bundle
PB=("$PGBIN/psql" -h "$DATA" -p "$PORT" -U postgres -d bundle -v ON_ERROR_STOP=1 -q)
"${PB[@]}" -f "$ROOT/supabase/tests/shim_supabase.sql"
"${PB[@]}" -f "$ROOT/supabase/aplicar-en-sql-editor.sql"
"${PB[@]}" -f "$ROOT/supabase/seed.sql"
"${PB[@]}" -f "$ROOT/supabase/tests/rls.sql"
"${PB[@]}" -f "$ROOT/supabase/tests/funciones.sql"
"${PB[@]}" -f "$ROOT/supabase/tests/rieles.sql"
"${PB[@]}" -f "$ROOT/supabase/tests/mensajes.sql"
"${PB[@]}" -f "$ROOT/supabase/tests/colocacion.sql"
"${PB[@]}" -f "$ROOT/supabase/tests/modelo.sql"
echo "✔ todo OK"
