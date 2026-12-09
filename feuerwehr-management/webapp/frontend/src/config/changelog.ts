// Release notes shown in the About dialog (click on the version number).
// Newest version first. Keep in sync with CHANGELOG.md in the project root, which
// additionally contains the technical update steps for administrators.

export interface ChangelogSection {
  title: string;
  items: string[];
}

export interface ChangelogEntry {
  version: string;
  /** Version the changes are compared to */
  previousVersion: string;
  date: string; // YYYY-MM-DD
  summary: string;
  sections: ChangelogSection[];
  /** Only shown to administrators (update steps, operating notes) */
  adminNotes?: string[];
}

export const CHANGELOG: ChangelogEntry[] = [
  {
    version: '1.6.0',
    previousVersion: '1.5.3',
    date: '2026-12-03',
    summary: 'In Entwicklung.',
    sections: [],
  },
  {
    version: '1.5.3',
    previousVersion: '1.5.2',
    date: '2026-12-09',
    summary: 'Anzeigefehler in der Einsatzstatistik behoben; Sicherheitsupdates von Bibliotheken.',
    sections: [
      {
        title: 'Einsatzstatistik',
        items: [
          'Das Diagramm „Einsatzergebnis“ zeigt wieder korrekte Anteile (z. B. 33,3 %) statt „undefined (3333%)“.',
          '„Einsätze nach Wochentag“ beschriftet alle sieben Tage; Einsätze ohne Alarmzeit erscheinen als „ohne Alarmzeit“.',
          '„Einsätze nach Tageszeit“ mit lesbaren Zeiträumen und deutschem Zahlenformat; ohne Einsätze kein Risiko-Hinweis mehr.',
          '„Einsätze pro Monat“ als gerade Linie zwischen den Monatswerten.',
        ],
      },
      {
        title: 'Sicherheit',
        items: [
          'Bibliotheken mit bekannten Sicherheitslücken wurden aktualisiert (u. a. DOMPurify 3.5.1).',
        ],
      },
    ],
    adminNotes: [
      'Keine Schemaänderung, keine neuen Abhängigkeiten; Update mit update.sh wie gewohnt.',
      'Wer noch auf 1.5.0 oder 1.5.1 ist: zusätzlich die Hinweise zu 1.5.2 beachten (Backup, Restore, Update).',
    ],
  },
  {
    version: '1.5.2',
    previousVersion: '1.5.1',
    date: '2026-12-06',
    summary: 'Wartungsversion für den Betrieb: zuverlässigere Backups und Updates. An der Oberfläche ändert sich nichts.',
    sections: [
      {
        title: 'Betrieb',
        items: [
          'Ein Update startet nur noch, wenn das Backup davor gelungen ist.',
          'Backup und Wiederherstellung verwenden die Datenbank-Zugangsdaten der Anwendung; scheitern sie, steht der Grund im Protokoll.',
        ],
      },
    ],
    adminNotes: [
      'Keine Schemaänderung, keine neuen Abhängigkeiten; Update mit update.sh wie gewohnt.',
      'backup.sh, restore.sh und restore-auto.sh lesen das DB-Passwort nur noch aus DATABASE_URL (backend/.env) und enthalten kein fest eingetragenes Passwort mehr.',
      'update.sh nimmt für das Pre-Update-Backup das backup.sh aus dem neuen Quellcode und bricht ab, wenn das Backup scheitert (bewusst ohne Backup: SKIP_BACKUP=1).',
      'Ein installierter nächtlicher Restore (restore-auto.sh) wird mit aktualisiert; die alte Fassung bleibt als .bak-<Datum> daneben.',
    ],
  },
  {
    version: '1.5.1',
    previousVersion: '1.5.0',
    date: '2026-12-02',
    summary: 'Fehlerbehebungen in vielen Bereichen, vor allem Bestand, Prüfbuch, Mitglieder und S2 Lage.',
    sections: [
      {
        title: 'Behoben',
        items: [
          'Keine weiße Seite mehr beim Wechsel zwischen Bestand und den Einstellungen für Lager und Prüfarten; bei unerwarteten Fehlern erscheint eine Fehlerseite.',
          'Mängel und Reparaturen an Fahrzeugen oder „Sonstigem“ behalten beim Bearbeiten ihre Zuordnung.',
          'Artikel: PDF hochladen funktioniert wieder.',
          'Abwesenheiten, Familienangehörige und Fahrtenbuch öffnen beim Bearbeiten mit den richtigen Werten.',
          'Eigene CSV-Exporte lassen sich wieder importieren.',
          'Prüfbuch: Pflichtkriterien lassen sich nicht mehr umgehen, ausgemusterte Artikel sind nicht mehr fällig, Prüfpläne je Prüfart werden beim Ändern berücksichtigt.',
          'Abgeschlossene Lehrgänge auf der Ausbildungsseite setzen die Qualifikation am Mitglied.',
          'Beim Löschen von Terminen, Einsätzen, Artikeln und Lehrgängen werden die zugehörigen Dateien entfernt.',
          'Freitext mit „$“ beschädigt keine Berichte und Lagekarten mehr.',
          'S2: Abstürze bei von Kollegen gelöschten Abschnitten oder Berichten behoben, EA 1 und EA 10 im Mailtext nicht mehr verwechselt.',
          'Statistik, Einsatz-Stichworte, QR-Etiketten, Urkunden-Download und Bestands-PDF korrigiert.',
        ],
      },
      {
        title: 'Sicherheit',
        items: [
          'Dashboard zeigt Einsätze, Fahrzeuge und Geräte nur mit der passenden Berechtigung.',
          'Fehlermeldungen des Servers verraten keine internen Details mehr; ungültige Eingaben werden abgelehnt.',
        ],
      },
    ],
    adminNotes: [
      'Keine Datenbankmigration nötig; Update mit update.sh wie gewohnt.',
      'backup.sh und restore.sh lesen das Datenbank-Passwort jetzt aus DATABASE_URL.',
    ],
  },
  {
    version: '1.5.0',
    previousVersion: '1.4.1',
    date: '2026-12-01',
    summary: 'Neues Modul S2 Lage: Lagebericht und Lagekarte für die TEL, mehrere Bearbeiter gleichzeitig. Dazu aktualisierte Grundlagen (React 19, Express 5, Prisma 7).',
    sections: [
      {
        title: 'Neu: S2 Lage',
        items: [
          'Lagen anlegen (Einsatz oder Übung) und von mehreren Gruppenführern gleichzeitig bearbeiten; Änderungen der anderen erscheinen nach wenigen Sekunden. Gleichzeitige Änderungen am selben Eintrag werden erkannt statt überschrieben.',
          'Meldungseingang mit Zeitstempel, Nachweisungs-Nr., Absender und Ort; abhaken, wenn eingearbeitet.',
          'Einsatzabschnitte (EA 1–10, ein Schwerpunkt) und Kräfte mit Status und Stärke. Stärke wie gewohnt erfassen (1/8/9), im Lagebericht steht die Gesamtzahl.',
          'Lagekarte im Browser auf der Karte Heusweiler mit 97 taktischen Zeichen der RV-Hilfstabelle, Flächen, Linien und EA-Grenzen. Orte per Klick, Gitterwert oder Adresse.',
          'Stündliche Fortschreibung des Lageberichts: neue Nummer übernimmt alle Werte, Zeit ist die nächste volle Stunde.',
          'Export: Lagebericht als Excel (Vorlage RV Saarbrücken V1_02), Lagekarte als PDF und PowerPoint, Mailtext nach Vorlage. Plausibilitätsprüfung vor dem Versand.',
          'Neue Berechtigung „S2-Lage führen“; die Gruppen „Gruppenführer“ erhalten sie automatisch.',
        ],
      },
      {
        title: 'Geändert',
        items: [
          'Technische Grundlagen auf aktuelle Hauptversionen gebracht (React 19, Vite 8, Express 5, Prisma 7, TypeScript 7). Die Oberfläche bleibt gleich, Seiten bauen schneller auf.',
          'Die Anwendung startet schneller: Seiten werden erst geladen, wenn man sie öffnet.',
        ],
      },
      {
        title: 'Behoben',
        items: [
          'S2: Mehrere schnelle Änderungen am selben Eintrag (z. B. Status und Einsatzabschnitt einer Kraft) führen nicht mehr zu einer Konfliktmeldung.',
          'S2: Es bleibt immer genau ein Einsatzabschnitt Schwerpunkt, auch wenn zwei Bearbeiter gleichzeitig verschiedene EA markieren.',
          'S2: Eine neue Meldung geht nicht mehr verloren, wenn das Feld „Eingang“ leer ist; dann gilt die aktuelle Uhrzeit.',
          'S2: Fehlermeldungen erscheinen nur noch einmal.',
        ],
      },
    ],
    adminNotes: [
      'Node.js 22.12 oder neuer erforderlich (Vite 8, Prisma 7). update.sh prüft das.',
      'Datenbank: neue Tabellen für S2 Lage, Migration deploy/migrate-1.4.1-to-1.5.0.sql (update.sh führt sie aus).',
      'Prisma 7 verbindet sich über den MariaDB-Treiber; die Datenbank-URL steht weiter in DATABASE_URL (.env).',
      'PDF der Lagekarte braucht LibreOffice wie die übrigen PDF-Berichte.',
    ],
  },
  {
    version: '1.4.1',
    previousVersion: '1.4.0',
    date: '2026-11-22',
    summary: 'Wartungs-Update: letzte Prüfung in der Bestandsliste, Stärke im Einsatzbericht als Gesamtzahl, aktualisierte Bibliotheken.',
    sections: [
      {
        title: 'Geändert',
        items: [
          'Bestandsliste: Neue Spalte „Letzte Prüfung“ mit Datum und Ergebnis (io/nio) der jüngsten Prüfung des Geräts, auch im PDF-Export.',
          'Einsatzbericht: Die Stärke je Fahrzeug steht als Gesamtzahl im Bericht (z.B. 9 statt 1/8/9). Erfasst wird weiterhin getrennt nach GF- und FM-Stärke; der Kräftenachweis bleibt unverändert.',
        ],
      },
      {
        title: 'Sicherheit',
        items: [
          'Bibliotheken mit bekannten Sicherheitslücken aktualisiert (u.a. Datei-Upload, E-Mail-Versand, Verbindungen zum Server). Für Backend und Frontend liegen keine offenen Meldungen mehr vor.',
          'Nicht mehr verwendete Bibliotheken entfernt.',
        ],
      },
    ],
    adminNotes: [
      'Node.js 22 oder neuer erforderlich (Node.js 20 wird seit 30.04.2026 nicht mehr mit Sicherheitsupdates versorgt). Empfohlen: 24 oder 26 LTS. update.sh prüft das.',
      'Keine Schemaänderung, keine SQL-Migration.',
      'Docker: Basis-Images node:24-bookworm-slim und nginx:1.30-alpine.',
    ],
  },
  {
    version: '1.4.0',
    previousVersion: '1.3.2',
    date: '2026-10-14',
    summary: 'Sicherheits-Update: Berechtigungen für Veranstaltungen und Ausbildung, Schutz von Gesundheitsdaten, erzwungener Passwortwechsel.',
    sections: [
      {
        title: 'Neu',
        items: [
          'Neue Berechtigungen „Veranstaltungen pflegen“ und „Ausbildung pflegen“ (Einstellungen → Berechtigungsgruppen). Ansehen können weiterhin alle angemeldeten Benutzer.',
          'Ohne diese Berechtigung werden Veranstaltungen, Anwesenheit, BSW-Formulare und Lehrgänge schreibgeschützt angezeigt.',
          'Vom Administrator vergebene oder zurückgesetzte Passwörter müssen beim nächsten Login durch ein eigenes ersetzt werden. Die Benutzerverwaltung zeigt „Passwortwechsel offen“ an.',
          'Bei der Erstinstallation erhält der Benutzer „admin“ ein zufälliges Startpasswort statt eines festen Standardpassworts.',
          'Diese Übersicht der Änderungen: Klick auf die Versionsnummer im Dialog „Über diese Anwendung“.',
          'Geräteprüfung: Der Button „Alle offenen auf io setzen“ bewertet alle noch offenen Prüfkriterien mit einem Klick. Bereits als nio markierte Kriterien bleiben unverändert – also erst Mängel markieren, dann den Rest bestätigen.',
        ],
      },
      {
        title: 'Geändert',
        items: [
          'Gruppen mit Einsatz-Berechtigung (z.B. Gruppenführer) erhalten beim Update automatisch beide neuen Berechtigungen; andere Gruppen sehen Veranstaltungen und Ausbildung nur noch lesend.',
          'Lehrgangskategorien können nur noch Administratoren ändern.',
          'Untersuchungstermine (G25/G26/G30) erscheinen im Dashboard und in den Benachrichtigungen nur noch für Administratoren.',
          'Die Mitgliederauswahl in Einsätzen und Lehrgängen zeigt nur noch Name, Dienstgrad, Gruppe und Qualifikationen.',
          'Hochgeladene Dateien werden unter zufälligen Namen gespeichert; der ursprüngliche Dateiname bleibt für die Anzeige erhalten. Umlaute in Dateinamen werden jetzt korrekt angezeigt.',
          'Die PDF-Erzeugung (Einsatzbericht, Kräftenachweis, BSW, Übungsnachweis) blockiert den Server nicht mehr – andere Benutzer können währenddessen weiterarbeiten.',
          'Ein neues Passwort muss sich vom bisherigen unterscheiden.',
          'Die Anmeldung endet nicht mehr nach einer festen Zeit ab dem Login. Jede Nutzung verlängert sie; abgemeldet wird erst nach 7 Tagen ohne Nutzung.',
          'Ein lange offener Dialog (z.B. Geräteprüfung) verliert seine Eingaben nicht mehr, wenn der Server kurz nicht erreichbar ist. Es erscheint eine Fehlermeldung und man kann erneut speichern.',
          'Statistik-Diagramme und Oberflächen-Styling auf neue Hauptversionen umgestellt (Recharts 3, Tailwind CSS 4).',
          'Einsatz-Details: Die Zeiten (Alarm, Ausgerückt, Eingetroffen, Eingerückt) werden nur noch pro Fahrzeug im Tab „Fahrzeugzeiten“ gepflegt. Die Alarmzeit des Einsatzes ist die früheste Fahrzeug-Alarmzeit und wird beim Anlegen eines Fahrzeugs vorgeschlagen.',
          'Dashboard: Überfällige Termine (TÜV, SP, Service, Geräteprüfungen am Fahrzeug, Untersuchungen, LKW-Führerschein) verschwinden nicht mehr, sobald sie abgelaufen sind. Sie bleiben als „Überfällig“ stehen, bis der Termin erneuert ist. Ausgemusterte Fahrzeuge und inaktive Mitglieder werden nicht aufgeführt.',
          'Kräftenachweis: Bei mehr als 9 Kräften je Abschnitt werden Folgeblätter erzeugt. Bisher fehlten alle Kräfte ab der zehnten ohne Hinweis.',
          'Geräteprüfung: Die nächste Fälligkeit wird am Monatsende richtig berechnet (31.08. + 6 Monate ist der 28.02., nicht der 03.03.).',
          'Einsatzbericht: Ist der Ersteller Einsatzleiter, steht er jetzt auch im Feld „Einsatzleiter“ (blieb bisher leer). Ist er Einheitenführer, wird der tatsächliche Einsatzleiter in einem eigenen Feld erfasst (mit Vorschlägen aus der Mitgliederliste, auch für Einsatzleiter anderer Löschbezirke).',
          'Der Dienstgrad im Einsatzbericht wird nur noch bei exakt passendem Vor- und Nachnamen ergänzt (vorher konnte der Dienstgrad eines Namensvetters erscheinen).',
          'Der Tab „Bericht“ beim Einsatz entfällt. Der Einsatzbericht wird aus den Angaben unter „Details“ erzeugt (Tab „Dokumente“).',
          'Geräteprüfung: Beim Ändern der nächsten Fälligkeit war das Datum teilweise einen Tag zu früh vorbelegt.',
          'Neue Benutzer können wieder ohne E-Mail-Adresse angelegt werden.',
          'Benutzer werden erst nach einer Rückfrage gelöscht; das eigene Konto kann man nicht mehr löschen.',
          'Fahrtenbuch: Ein km-Stand am Ende, der unter dem km-Stand am Start liegt, wird abgelehnt.',
          'Die vorgeschlagene nächste Inventarnummer folgt der eigenen Nummernfolge und nicht mehr Hersteller- oder Seriennummern.',
          'CSV-Import von Artikeln: Steht eine Inventarnummer mehrfach in der Datei, wird sie nur einmal übernommen und die Wiederholung als übersprungen gezählt.',
        ],
      },
      {
        title: 'Sicherheit',
        items: [
          'Hochgeladene Dateien sind nicht mehr ohne Anmeldung über /uploads/ abrufbar.',
          'Uploads werden auf ihren tatsächlichen Dateityp geprüft (z.B. keine als PDF getarnte HTML-Datei mehr).',
          'Druckansichten (Fahrtenbuch, QR- und Barcode-Etiketten) sind gegen eingeschleusten Code geschützt.',
          'Schutz gegen Einschleusen von Befehlen über Veranstaltungsnamen bei der PDF-Erzeugung.',
          'Zusätzliche Sicherheits-Header im Browser (Content-Security-Policy, Schutz vor Einbetten in fremde Seiten).',
          'Aktualisierte Programmbibliotheken: keine bekannten Sicherheitslücken und keine als veraltet markierten Bibliotheken mehr (u.a. E-Mail-Versand, Excel-Export).',
        ],
      },
    ],
    adminNotes: [
      'Die Oberfläche benötigt einen aktuellen Browser (Chrome/Edge ab 111, Firefox ab 128, Safari ab 16.4). Rechner mit Windows 7/8 werden nicht mehr unterstützt.',
      'Der Server benötigt Node.js 20 oder neuer.',
      'Vor dem Start des neuen Backends die Datenbank-Migration ausführen: deploy/migrate-1.3.x-to-1.4.0.sql (update.sh erledigt das automatisch).',
      'Das Backend startet nur noch mit einem gültigen JWT_ACCESS_SECRET (mindestens 32 Zeichen, kein Platzhalter). JWT_REFRESH_SECRET wird nicht verwendet und kann aus der .env entfernt werden.',
      'Dateipfade der Uploads werden beim ersten Start automatisch relativ zu UPLOAD_PATH gespeichert. Ein Datenbank-Backup funktioniert damit auf jedem System, auf das der Upload-Ordner mitkopiert wird (Backup-System, Docker, lokale Entwicklung).',
      'Konten mit dem früheren Standardpasswort müssen es beim nächsten Login ändern.',
      'nginx-Konfiguration ersetzen bzw. den Block „location /uploads/“ entfernen; Security-Header-Snippet siehe deploy/README.md.',
      'E2E-Tests benötigen jetzt die Umgebungsvariable E2E_ADMIN_PASSWORD.',
      'Schritt-für-Schritt-Anleitung für Produktiv- und Backup-System: deploy/UPDATE-MANJARO.md.',
    ],
  },
];

/** Entry of the running version, falling back to the newest one. */
export function currentChangelogEntry(version: string): ChangelogEntry | undefined {
  return CHANGELOG.find((e) => e.version === version) ?? CHANGELOG[0];
}
