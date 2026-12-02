---
name: "webapp-build-test"
description: "Webapp (feuerwehr-management/webapp) lokal bauen (Backend und Frontend), Backend- und Frontend-Dev-Server starten und die Tests ausführen: Backend-Tests (vitest) und E2E-Tests (Playwright). Für Entwicklung auf macOS/Linux; nicht für Server-Updates (dafür manjaro-release-update)."
---

# Webapp bauen, lokal starten und testen

Pfade relativ zu `feuerwehr-management/`. Backend: `webapp/backend` (Express, Prisma, Port 3001).
Frontend: `webapp/frontend` (Vite, Port 3000, leitet `/api` an 3001 weiter).

**Argumente** (optional, frei formuliert):
- `nur build`: nur Schritte 1–2,
- `ohne e2e`: ohne Schritt 5,
- `nur e2e`: Schritte 1, 3 und 5,
- ein Spec-Name wie `s2` oder `about`: nur diese E2E-Datei,
- `server laufen lassen`: Schritt 6 entfällt.

Ohne Argument laufen alle Schritte.

Kommandos laufen jeweils mit `cd` in den Ordner, ohne `cd`-Ketten über mehrere Tool-Aufrufe.
Ausgaben und Logs gehören ins Scratchpad, nicht ins Repo.

## 1. Vorprüfung

```bash
bash .claude/skills/webapp-build-test/preflight.sh
```

Sie prüft:
- Node.js laut `engines`,
- die `.env`-Schlüssel (ohne Werte auszugeben), auch `E2E_ADMIN_PASSWORD`,
- ob `node_modules` zum Lockfile passt und die Playwright-Browser installiert sind,
- die Datenbank über denselben Prisma-Weg wie die App, samt Schema-Stand (S2-Tabellen),
- die Ports 3000/3001 und LibreOffice.

Die letzte Zeile ist `RESULT: OK|FAILED`.

- **„node_modules passt nicht“:** `npm ci` im betroffenen Ordner, danach im Backend
  `npm run prisma:generate`.
- **Fehlende Playwright-Browser:** `npx playwright install chromium` im Frontend.
- **Datenbank nicht erreichbar:** Den Nutzer fragen. Den Datenbankdienst nicht ungefragt
  starten oder umkonfigurieren und kein Root-Passwort verlangen.
- **Schema fehlt:** Die angegebene Migration nennen und erst nach OK einspielen
  (`npx prisma db execute --file ../../deploy/migrate-….sql` im Backend).
- **`E2E_ADMIN_PASSWORD` fehlt:** Der Nutzer trägt es in `webapp/backend/.env` ein. Selbst
  keine Admin- oder Testkonten anlegen und keine Passwörter zurücksetzen, außer der Nutzer
  verlangt es ausdrücklich.
- **Port belegt:**
  - Gehört der Prozess zu diesem Repo (`ps -o command= -p <pid>` zeigt `tsx watch src/server.ts`
    bzw. `vite` aus `webapp/`), die laufenden Server weiterverwenden und Schritt 3 überspringen.
  - Sonst fragen.

## 2. Bauen

```bash
# Backend: Prisma-Client zuerst (Prisma 7 erzeugt ihn nach src/generated), dann tsc -> dist/
cd webapp/backend && npm run prisma:generate && npm run build
# Frontend: Typprüfung (tsc) und Produktions-Build (vite build -> dist/)
cd webapp/frontend && npm run build
```

- Der Backend-Build prüft nur `src/`. Die Testdateien unter `tests/` prüft vitest nicht auf
  Typen, Tippfehler dort zeigen sich erst als Laufzeitfehler in Schritt 4.
- Danach `git status --short`: Ein Build darf keine neuen Dateien im Repo hinterlassen.
  Wenn doch (z.B. `vite.config.js`/`.d.ts` neben `vite.config.ts`), melden und erst nach OK
  löschen.
- Bei Fehlern die ersten Meldungen mit Datei:Zeile zeigen und abbrechen. Nicht weitertesten
  mit einem Stand, der nicht baut.

## 3. Server starten

Jeden Server in einem **eigenen** Bash-Aufruf mit `run_in_background: true` starten. Zwei
Starts in einem Aufruf lehnt die Freigabe ab.

```bash
cd webapp/backend && npm run dev > <scratchpad>/backend.log 2>&1
```
```bash
cd webapp/frontend && npx vite > <scratchpad>/frontend.log 2>&1
```

Bereitschaft abwarten (ohne `sleep`):

```bash
curl -sf --retry 30 --retry-delay 2 --retry-connrefused http://localhost:3001/api/health
curl -sf -o /dev/null --retry 30 --retry-delay 2 --retry-connrefused http://localhost:3000/ && echo frontend ok
```

Antwortet ein Server nicht, die letzten 40 Zeilen seines Logs zeigen. Typische Ursachen:
- `DATABASE_URL ist nicht gesetzt`,
- ein `JWT_ACCESS_SECRET` mit weniger als 32 Zeichen,
- `EADDRINUSE`.

Die Task-IDs der beiden Hintergrund-Prozesse merken, sie werden für Schritt 6 gebraucht.

## 4. Backend-Tests

```bash
cd webapp/backend && npm test
```

- vitest gegen die lokale Datenbank, die Server müssen dafür nicht laufen. Stand 1.5.1:
  259 Tests (Frontend-Unit-Tests ohne Server: `npm run test:unit`, 23 Tests).
- Die Berichtstests starten LibreOffice. Der Kaltstart kann lange dauern, deshalb haben diese
  Dateien 60 s Timeout. Ein einzelner Timeout dort: die Datei einmal allein wiederholen
  (`npx vitest run tests/<datei>`), bevor man von einem Fehler spricht.
- `backup-integrity.test.ts` listet Datenbankeinträge ohne Datei im Upload-Ordner. Lokal ist
  das oft Datenbestand, kein Code-Fehler; so melden.

## 5. E2E-Tests (Playwright)

Laufen gegen `http://localhost:3000`, die Server aus Schritt 3 müssen laufen. Das Passwort
kommt aus der Backend-`.env`:

```bash
cd webapp/frontend && node --env-file=../backend/.env node_modules/@playwright/test/cli.js test --reporter=line
```

- Den Aufruf im Hintergrund starten (mehrere Minuten, `workers: 1`) und auf die
  Benachrichtigung warten. Stand 1.5.1: 80 Tests.
- Einzelne Datei: `… test tests/s2.spec.ts`. Nur die zuletzt fehlgeschlagenen: `… test --last-failed`.
- Die Tests legen Daten mit festen Mustern an (`PW-…`, `Test-…`, `PW-Lage <zeitstempel>`).
  Ein `globalTeardown` entfernt sie. Nach einem Abbruch:
  `cd webapp/backend && npm run e2e:cleanup`.
- **Fehlschläge auswerten:** Fehlermeldung, erwarteten Locator und den Screenshot/Trace aus
  `test-results/` ansehen. Bekannte Fallen dieser App:
  - Ein Reload direkt nach dem Speichern bricht den laufenden PUT ab (axios ≥ 1.21). Vorher
    auf die Antwort warten (`waitForResponse`).
  - Tabellen zeigen beim Laden Skeleton-Zeilen; auf echte Zeileninhalte warten, nicht auf
    `row`-Anzahl.
  - Toast-Texte variieren; mit Regex (`/erzeugt/i`) statt exaktem Text prüfen.
  - Ein Fehlschlag, der beim Wiederholen allein durchläuft, ist **flaky**. Als solcher melden,
    nicht als bestanden.

## 6. Abschluss

- Server stoppen (TaskStop mit den Task-IDs aus Schritt 3), außer der Nutzer will sie laufen
  lassen.
- Danach `lsof -nP -iTCP:3000 -iTCP:3001 -sTCP:LISTEN` sollte leer sein.
- Bericht an den Nutzer:
  - Build Backend/Frontend: ok/Fehler,
  - Backend-Tests: x/y,
  - E2E: x/y, mit Dateiname und Testname jedes Fehlschlags und der ersten Fehlerzeile,
  - flaky Tests gesondert,
  - ob die Server noch laufen.
- Keine Codeänderungen zum „Grünmachen“ ohne Auftrag; Ursachen benennen und Korrektur
  anbieten.

## Regeln

- Keine Secrets ausgeben, auch nicht aus Logs. Die `.env` nur auf Schlüssel prüfen.
- Keine Testdaten außerhalb der Test-Muster anlegen. Echte Daten in der lokalen DB (z.B. die
  Übungslage aus `npm run seed:s2-uebung`) nicht anfassen.
- Nichts committen oder pushen, außer der Nutzer verlangt es.
