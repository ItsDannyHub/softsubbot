# AGENTS.md — Agent Mode Guide for SoftSubBot

SoftSubBot supports full **Agent Mode**, allowing an AI coding agent (Antigravity, Gemini, Claude, etc.) to search, download, extract subtitles, translate every line with cinema-grade Persian accuracy, and mux a lossless `.FA.mkv` with embedded **Arad** font (`AradFD-SemiBold.ttf`) for **any Movie, TV Series, or Anime**.

## End-to-End Agent Workflow

### 1. Search Media & Releases (Check File Size First if Requested)
```bash
node src/cli.js search "Inception" --type movie
node src/cli.js search "Breaking Bad" --type tv
node src/cli.js search "JoJo Steel Ball Run" --type anime

node src/cli.js releases "Inception" --type movie --imdb tt1375666
node src/cli.js releases "Breaking Bad" --type tv --imdb tt0903747 --season 1 --episode 1
node src/cli.js releases "JoJo Steel Ball Run" --type anime --episode 7
```
> Always report the release name, resolution, codec, and file size to the user if they asked to check size before downloading.

### 2. Download & Prepare `translation_job.json`
For a magnet, torrent, direct URL, or local video file:
```bash
node src/cli.js process "<localPath_or_magnet_or_url>" --title "Inception" --type movie --provider agent
```
Or for an already-downloaded local file / `.srt` / `.ass`:
```bash
node src/cli.js agent-prepare "C:\path\to\video.mkv" --title "Breaking Bad" --type tv --season 1 --episode 1
```
This automatically:
1. Fetches rich metadata (synopsis, episode summary, cast/characters) from TMDB/TVMaze/IMDb/AniList.
2. Extracts the embedded English subtitle via `ffprobe`/`ffmpeg`, OR downloads it automatically via Wyzie/SubDL/OpenSubtitles/AnimTosho.
3. Loads any existing per-title glossary from SQLite (`data/softsubbot.db`).
4. Writes `translation_job.json` into `downloads/<jobId>/translation_job.json`.

### 3. Translate Every Line into `translation_done.json`
Read `translation_job.json`, pay close attention to:
- `metadata.synopsis`, `metadata.episodeSynopsis`, `metadata.characters`
- `glossary` (keep all previously established names & terms consistent)
- `lines` (each item has `id`, `start`, `end`, `isSign`, `text`)

Write `translation_done.json` in the exact path specified by `expectedOutputJson`:
```json
{
  "translations": {
    "1": "ترجمه دقیق، روان و سینمایی خط اول.",
    "2": "ترجمه خط دوم با رعایت لحن شخصیت."
  },
  "new_glossary": [
    { "source": "Walter White", "target": "والتر وایت", "category": "character", "notes": "لحن جدی و رسمی‌تر در ابتدا" }
  ]
}
```
**Quality checklist:**
- Translate **every single ID** without skipping.
- Match character register (formal for narrators/officials/period pieces, natural conversational Persian for casual dialogue).
- Use proper Persian `ی` and `ک` and half-space ZWNJ (`می‌روم`, `کتاب‌ها`).
- Keep lines concise and natural for on-screen reading.

### 4. Finalize: Build Arad `.fa.ass` & Lossless Softsub `.FA.mkv`
```bash
node src/cli.js agent-finalize "downloads/<jobId>/translation_job.json"
```
This automatically:
1. Saves `new_glossary` and all translated lines to SQLite (`data/softsubbot.db`) for consistency across future episodes/sequels.
2. Runs Persian typography + RTL bidi post-processing (`persian.js`) and generates the styled 1920x1080 `.fa.ass` using `AradFD-SemiBold.ttf`.
3. Muxes video + audio (lossless `-c:v copy -c:a copy`) + Persian `.ass` (Track 1, default, `fas`) + English subtitle (Track 2, `eng`) + attached `AradFD-SemiBold.ttf` into `output/<basename>.FA.mkv`.
4. Verifies the final MKV streams and font attachment with `ffprobe`.
