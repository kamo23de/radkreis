# Feedback-Dienst einrichten (einmalig, ca. 15 Minuten)

Das Feedback-Formular der App schickt die Nachricht an diesen kleinen Dienst. Er legt daraus ein Issue in
`kamo23de/radkreis` an. So brauchen Nutzer **kein GitHub-Konto**, und der GitHub-Schlüssel (Token) bleibt
geheim – in der App selbst darf er nicht stehen, weil deren Code öffentlich ist.

Der Dienst läuft als **Cloudflare Worker** (kostenloser Tarif: 100.000 Aufrufe pro Tag).

## 1. GitHub-Token anlegen

1. GitHub → Profilbild → **Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**
2. Name: `radkreis-feedback`, Ablaufdatum: z. B. 1 Jahr (danach neuen Token erzeugen und in Schritt 2 ersetzen)
3. **Repository access:** *Only select repositories* → `radkreis`
4. **Permissions → Repository permissions → Issues: Read and write** (sonst nichts)
5. Token erzeugen und kopieren – er wird nur einmal angezeigt.

## 2. Worker anlegen

**Variante A – im Browser (ohne Programmierwerkzeuge)**

1. https://dash.cloudflare.com → kostenloses Konto anlegen bzw. anmelden
2. **Workers & Pages → Create → Create Worker** → Name `radkreis-feedback` → **Deploy**
3. **Edit code** → den gesamten Inhalt von `worker.js` aus diesem Ordner einfügen → **Deploy**
4. Im Worker unter **Settings → Variables and Secrets** anlegen:
   - `GITHUB_TOKEN` – Typ **Secret** – der Token aus Schritt 1
   - `GITHUB_REPO` – Typ Text – `kamo23de/radkreis`
   - `ALLOWED_ORIGINS` – Typ Text – `https://kamo23de.github.io`
5. Die Adresse des Workers notieren, z. B. `https://radkreis-feedback.<dein-name>.workers.dev`

**Variante B – mit Wrangler (Kommandozeile, inkl. Schutz gegen Massen-Einsendungen)**

```sh
cd feedback-worker
npx wrangler login
npx wrangler deploy                 # nutzt wrangler.toml, inkl. Rate-Limit (3 Einsendungen/Minute je IP)
npx wrangler secret put GITHUB_TOKEN
```

## 3. App mit dem Dienst verbinden

In `js/config.js` die Adresse eintragen und committen:

```js
export const FEEDBACK_ENDPOINT = 'https://radkreis-feedback.<dein-name>.workers.dev';
```

Solange das Feld leer ist, bietet das Formular ersatzweise „Mit eigenem GitHub-Konto melden“ und „Text kopieren“ an.

## Wenn „Deploy“ im Browser scheitert

Meldung *„The Worker deploy did not complete. Try deploying again.“*:

1. Sicherstellen, dass die **aktuelle `worker.js`** aus diesem Ordner eingefügt ist (komplett ersetzen, nichts vom Hello-World-Beispiel übrig lassen).
2. Prüfen, ob die **E-Mail-Adresse des Cloudflare-Kontos bestätigt** ist und unter *Workers & Pages* eine **workers.dev-Subdomain** gewählt wurde.
3. Testweise das unveränderte „Hello World“ deployen: Klappt auch das nicht, liegt es am Konto bzw. an Cloudflare (Status: https://www.cloudflarestatus.com) – nicht am Code.
4. Ausweichweg: Variante B mit Wrangler – sie nutzt einen anderen Weg als das Dashboard.

## Schutz und Datenschutz

- Nur Anfragen von `ALLOWED_ORIGINS` werden angenommen; ein unsichtbares Lockfeld fängt einfache Bots ab.
- Mit Variante B begrenzt Cloudflare zusätzlich auf 3 Einsendungen pro Minute und IP-Adresse.
- `@`-Erwähnungen und `#123`-Verweise im Text werden entschärft – Feedback benachrichtigt niemanden.
- Issues sind **öffentlich**. Das Formular weist darauf hin; technische Angaben enthalten keine Standorte oder Ortsnamen.
- Der angegebene Name wird nicht überprüft und im Issue entsprechend gekennzeichnet.
- Neue Issues erhalten die Labels `feedback` und `Fehler` / `Verbesserung` / `Allgemein` (werden beim ersten Mal automatisch angelegt).

## Testen

`node --test` im Hauptordner prüft den Dienst mit nachgestellten GitHub-Antworten.
