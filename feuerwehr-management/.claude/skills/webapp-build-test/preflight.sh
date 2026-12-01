#!/bin/bash
# =============================================================================
# Vorprüfung für Build, lokale Server und Tests der Webapp (macOS/Linux, Entwicklung).
# Aufruf aus beliebigem Ordner: bash .claude/skills/webapp-build-test/preflight.sh
# Gibt keine Secrets aus; Werte aus der .env werden nur auf Vorhandensein geprüft.
# Letzte Zeile: "RESULT: OK|FAILED errors=<n> warnings=<n>"
# =============================================================================
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"   # feuerwehr-management/
BE="${ROOT}/webapp/backend"; FE="${ROOT}/webapp/frontend"
ERR=0; WARN=0
ok()   { echo "[OK]     $*"; }
warn() { echo "[WARN]   $*"; WARN=$((WARN + 1)); }
fail() { echo "[FEHLER] $*"; ERR=$((ERR + 1)); }

# Node.js laut engines des Backends
REQ="$(node -e "const e=require('${BE}/package.json').engines||{};process.stdout.write((e.node||'>=22').replace(/[^0-9.]/g,''))" 2>/dev/null)"
HAVE="$(node -v 2>/dev/null | sed 's/^v//')"
if [[ -z "$HAVE" ]]; then fail "Node.js fehlt"
elif [[ "$(printf '%s\n%s\n' "$REQ" "$HAVE" | sort -V | head -1)" != "$REQ" ]]; then fail "Node.js ${HAVE} < ${REQ}"
else ok "Node.js ${HAVE} (>= ${REQ})"; fi

# .env im Backend: nur Schlüssel prüfen
ENV="${BE}/.env"
if [[ -f "$ENV" ]]; then
  for k in DATABASE_URL JWT_ACCESS_SECRET; do
    grep -q "^${k}=..*" "$ENV" && ok ".env: ${k} gesetzt" || fail ".env: ${k} fehlt"
  done
  grep -q "^E2E_ADMIN_PASSWORD=..*" "$ENV" && ok ".env: E2E_ADMIN_PASSWORD gesetzt" \
    || warn ".env: E2E_ADMIN_PASSWORD fehlt - E2E-Tests brechen beim Login ab"
else
  fail "webapp/backend/.env fehlt (Vorlage: .env.example)"
fi

# Abhängigkeiten: fehlen oder passen nicht zum Lockfile (npm ls meldet fehlende/falsche Versionen)
for d in "$BE" "$FE"; do
  n="$(basename "$d")"
  if [[ ! -d "$d/node_modules" ]]; then warn "${n}: node_modules fehlt -> npm ci"
  elif ! (cd "$d" && npm ls --depth=0 >/dev/null 2>&1); then warn "${n}: node_modules passt nicht zu package.json/Lockfile -> npm ci"
  else ok "${n}: node_modules passt zum Lockfile"; fi
done
[[ -d "$FE/node_modules/playwright-core/.local-browsers" || -d "$HOME/Library/Caches/ms-playwright" || -d "$HOME/.cache/ms-playwright" ]] \
  && ok "Playwright-Browser vorhanden" || warn "Playwright-Browser fehlen -> (cd webapp/frontend && npx playwright install chromium)"

# Datenbank erreichbar und Schema-Stand (Tabellen der aktuellen Version)
# Gleicher Verbindungsweg wie die App (src/config/database.ts, Prisma-Adapter)
if [[ -f "$ENV" && -d "$BE/node_modules/tsx" && -d "$BE/src/generated" ]]; then
  DBOUT="$(cd "$BE" && node --env-file=.env node_modules/.bin/tsx -e "
    import { prisma } from './src/config/database';
    (async () => {
      try {
        const r = await prisma.\$queryRawUnsafe<{ n: bigint }[]>(\"SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name LIKE 's2\\\\_%'\");
        console.log('OK', Number(r[0].n), await prisma.user.count());
      } catch (e) { console.log('ERR', (e as { code?: string }).code ?? String(e).slice(0, 120)); }
      finally { await prisma.\$disconnect(); }
    })();" 2>/dev/null | grep -E '^(OK|ERR)' | tail -1)"
  DBOUT="${DBOUT:-ERR keine Ausgabe}"
  case "$DBOUT" in
    OK*) read -r _ S2 USERS <<<"$DBOUT"; ok "Datenbank erreichbar (${USERS} Benutzer)"
         if grep -q "model S2Lage" "$BE/prisma/schema.prisma" 2>/dev/null; then
           [[ "$S2" -ge 6 ]] && ok "Schema: ${S2} S2-Tabellen" || fail "Schema: S2-Tabellen fehlen -> (cd webapp/backend && npx prisma db execute --file ../../deploy/migrate-1.4.1-to-1.5.0.sql)"
         fi ;;
    *) fail "Datenbank nicht erreichbar (${DBOUT}) - läuft MySQL/MariaDB (brew services list)? DATABASE_URL in der .env prüfen" ;;
  esac
else
  warn "Datenbank nicht geprüft (.env, tsx oder Prisma-Client fehlt -> npm ci && npm run prisma:generate)"
fi

# Ports
for p in 3000 3001; do
  PID="$(lsof -nP -tiTCP:$p -sTCP:LISTEN 2>/dev/null | head -1)"
  if [[ -n "$PID" ]]; then warn "Port ${p} belegt (PID ${PID}: $(ps -o comm= -p "$PID" 2>/dev/null)) - läuft schon ein Dev-Server?"
  else ok "Port ${p} frei"; fi
done

command -v soffice &>/dev/null || command -v libreoffice &>/dev/null || [[ -x /Applications/LibreOffice.app/Contents/MacOS/soffice ]] \
  && ok "LibreOffice vorhanden" || warn "LibreOffice fehlt - PDF-Tests im Backend schlagen fehl"

echo ""
[[ $ERR -eq 0 ]] && echo "RESULT: OK errors=0 warnings=${WARN}" || echo "RESULT: FAILED errors=${ERR} warnings=${WARN}"
exit $(( ERR > 0 ? 1 : 0 ))
