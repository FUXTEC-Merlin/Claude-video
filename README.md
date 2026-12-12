# Claude Video

Ein lokales Web-Tool, um **stumme Screen-Recordings** aufzunehmen, sie von **Claude** analysieren
zu lassen und automatisch mit einer **ElevenLabs**-KI-Stimme zu vertonen — ideal, um schnell
YouTube-Videos zu produzieren, in denen Tools oder Software vorgestellt werden, ohne selbst live
sprechen zu müssen.

## Ablauf

1. **Aufnehmen oder importieren** — Nimm den Bildschirm ohne Mikrofon auf oder öffne eine
   vorhandene MP4- oder WebM-Datei. In der Vorschau kannst du das Original sichern. Schlägt
   der Upload fehl, bleibt die Aufnahme im offenen Tab für einen erneuten Versuch erhalten.
2. **Analysieren** — Aus der Aufnahme werden gleichmäßig verteilte Screenshots extrahiert und an
   Claude (Vision) geschickt. Claude erkennt, welches Tool gezeigt wird und was passiert, und
   schreibt daraus ein zeitlich synchronisiertes Voiceover-Skript (in Segmenten mit
   Start-/Endzeit), plus einen YouTube-Titel, eine Beschreibung und Kapitelmarken.
3. **Prüfen & anpassen** — Das Skript ist direkt im Browser editierbar (Text, Timing, Segmente
   hinzufügen/löschen), bevor die Stimme generiert wird.
4. **Vertonen** — Jedes Segment wird per ElevenLabs Text-to-Speech synthetisiert.
5. **Rendern** — `ffmpeg` legt die generierten Sprachsegmente zeitlich passend über das stumm
   geschaltete Original-Video und erzeugt ein fertiges MP4 zum Download.

## Setup

Voraussetzung: Node.js 20+.

```bash
npm install
cp .env.example .env.local
```

Trage in `.env.local` deine API-Keys ein:

- `ANTHROPIC_API_KEY` — für die Video-Analyse ([console.anthropic.com](https://console.anthropic.com/settings/keys))
- `ELEVENLABS_API_KEY` — für die KI-Stimme ([elevenlabs.io](https://elevenlabs.io/app/settings/api-keys))

`ffmpeg` muss nicht separat installiert werden — das Paket `ffmpeg-static` bringt beim
`npm install` ein passendes Binary mit.

```bash
npm run dev
```

Öffne danach [http://localhost:3000](http://localhost:3000). Der Browser fragt beim Start der
Aufnahme nach der Bildschirmfreigabe (Chrome/Edge empfohlen).

> **Hinweis:** Screen-Recording per `getDisplayMedia` funktioniert nur über `https://` oder
> `localhost`. Für lokale Entwicklung ist `localhost:3000` also ohne weitere Konfiguration nutzbar.

## Timing

Claude plant die Segmente auf ca. 2,3 Wörter pro Sekunde, aber die echte Sprechdauer der
KI-Stimme weicht davon ab. Deshalb wird nach der Vertonung jede Aufnahme gemessen und auf die
Zeitleiste eingepasst (`src/lib/timeline.ts`):

- Ein Segment darf bis zum Start des nächsten Segments (bzw. bis zum Videoende) sprechen.
- Ist die Aufnahme länger, wird sie um bis zu 15 % beschleunigt.
- Reicht das nicht, wird das Video vor dem nächsten Segment auf dem letzten Bild angehalten, bis
  der Satz zu Ende ist. Spätere Segmente und die Kapitelmarken verschieben sich entsprechend.

Schon im Skript-Editor zeigt jedes Segment eine Schätzung („passt“, „knapp“, „zu lang“), damit
zu lange Texte vor der Vertonung gekürzt werden können. Nach dem Rendern zeigt die App, wo
beschleunigt bzw. angehalten wurde, und liefert die angepassten Kapitel für die
YouTube-Beschreibung.

Nach dem Rendern führt „Zurück zum Skript“ wieder in den Editor. Bereits vertonte Segmente sind
markiert und zeigen ihre echte Länge statt einer Schätzung. Beim erneuten Rendern werden nur
Segmente neu vertont, deren Text (oder Stimme) sich geändert hat — die Sprachaufnahmen werden
anhand von Text und Stimmeinstellungen zwischengespeichert. Reine Zeitänderungen kosten also
kein ElevenLabs-Guthaben.

### Am Bild schneiden

Mit **Zum Bild** springst du in der Vorschau zum Start eines Segments. Pausiere an der
gewünschten Stelle und klicke **Videozeit übernehmen**, um die Startzeit auf eine Zehntelsekunde
genau zu setzen. **+ Segment** fügt an der aktuellen Videoposition einen neuen Text ein.
Die Vorschau zeigt die ursprüngliche Bildfolge. Standbilder für längere Sätze kommen beim Export hinzu.

Beim Upload entsteht eine stumme MP4-Arbeitskopie mit 30 Bildern pro Sekunde. Der Originalton
bleibt in der Rohdatei. Ohne Standbilder übernimmt der Export die Videospur der Arbeitskopie
ohne erneute Kodierung. Für Standbilder verschiebt FFmpeg die Bildzeiten in einem Durchgang.
Vorschau und Download unterstützen HTTP-Bereichsanfragen für das Springen in größeren Videos.

## Tests

```bash
npm test
```

Testet die Zeitleisten-Logik, die Wiederverwendung von Sprachaufnahmen (ElevenLabs gemockt)
und rendert ein synthetisches Testvideo mit ffmpeg (keine API-Keys nötig).

## Architektur

```
src/
  app/
    page.tsx                     UI-Wizard: Aufnehmen → Analysieren → Skript → Rendern
    api/
      jobs/route.ts               POST: Aufnahme hochladen, Job anlegen
      jobs/[id]/route.ts          GET: Job-Status abfragen
      jobs/[id]/analyze/route.ts  POST: Frames extrahieren + Claude-Analyse
      jobs/[id]/voiceover/route.ts POST: ElevenLabs TTS pro Segment
      jobs/[id]/render/route.ts   POST: ffmpeg-Mux (Video + Voiceover)
      jobs/[id]/download/route.ts GET: MP4 streamen (Vorschau oder Download)
      voices/route.ts             GET: verfügbare ElevenLabs-Stimmen
  components/
    Recorder.tsx        Screen-Recording (MediaRecorder, kein Mikrofon)
    ScriptEditor.tsx     Editierbare Voiceover-Segmente
    VoiceSelector.tsx    Auswahl der ElevenLabs-Stimme
  lib/
    anthropic.ts   Claude-Vision-Prompt & JSON-Parsing
    elevenlabs.ts  ElevenLabs REST-Client (Voices, TTS)
    ffmpeg.ts      Normalisierung, Frame-Extraktion & finales Video-Rendering
    timeline.ts    Einpassen der Sprachaufnahmen (Beschleunigen, Standbilder)
    voiceCache.ts  Dateinamen für zwischengespeicherte Sprachaufnahmen
    jobStore.ts    Dateibasierte Job-Verwaltung (data/jobs/<id>/)
    types.ts       Gemeinsame Typen
```

Jeder Durchlauf legt unter `data/jobs/<job-id>/` die Rohaufnahme, extrahierte Frames, generierte
Audio-Segmente und das fertige Video ab (per `.gitignore` ausgeschlossen).

## Bekannte Grenzen

- Die Startzeiten der Segmente stammen von Claude — bei Bedarf im Skript-Editor nachjustieren.
- Sehr lange Aufnahmen werden auf ~36 Screenshots verdichtet, damit die Analyse performant und
  kosteneffizient bleibt.
- Es wird kein Mikrofon aufgenommen; optional kann Tab-/System-Ton mit aufgezeichnet werden.

## Tutorial direkt aus Aufnahme und Text erstellen

Für den Export ohne Browser, API-Schlüssel oder externe Dienste genügt nach `npm ci`
eine Aufnahme mit einem Zeitplan. Speichere zum Beispiel diese `tutorial.json` neben
der Aufnahme und den Sprachdateien:

```json
{
  "recording": "demo.webm",
  "segments": [
    { "start": 0.4, "text": "Öffne den Umsatzbericht.", "audio": "intro.wav" },
    { "start": 4.8, "text": "Wechsle zu den letzten dreißig Tagen.", "audio": "filter.wav" }
  ]
}
```

```bash
npm run tutorial -- tutorial.json bericht.mp4
```

Die Startzeiten beziehen sich in Sekunden auf das Original und müssen aufsteigend sein.
Alle Eingabepfade sind relativ zur JSON-Datei. Der Export erzeugt eine MP4 mit Sprachspur
und eine separate SRT-Untertiteldatei. Vorhandene Ausgaben werden nicht überschrieben.
Die Sprechdauer bestimmt wie im Webeditor die Beschleunigung und nötige Standbilder.
Für gut lesbare Untertitel kurze Sprechabschnitte verwenden.

**Lokale Sprachsynthese.** Für Abschnitte ohne `audio` wird Piper aufgerufen. Installiere
das optionale Paket in einer Python-Umgebung, lade eine Stimme mit zugehöriger
`.onnx.json`-Datei und setze `PIPER_MODEL` auf die lokale ONNX-Datei. Beispiel für Linux:

```bash
python3 -m pip install 'piper-tts>=1.3,<2'
python3 -m piper.download_voices de_DE-thorsten-high
PIPER_MODEL="$PWD/de_DE-thorsten-high.onnx" npm run tutorial -- tutorial.json bericht.mp4
```

`PIPER_PYTHON` kann auf den Python-Interpreter der Umgebung zeigen (Standard `python3`).
Beachte die Lizenz der jeweiligen Stimme. Die Aufnahme bleibt lokal. Die Kommandozeile
erwartet ein fertiges Skript und bedient keine Websites selbstständig.
