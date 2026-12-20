# SoftSubBot — Universal Movie, TV Series & Anime Multi-Language Softsub Studio

**SoftSubBot** is an all-in-one tool for searching, downloading, extracting English subtitles, translating accurately into **5 major languages**, and muxing lossless `.mkv` softsubs with embedded **Arad** font (`AradFD-SemiBold.ttf`). It runs as a **Standalone Desktop/Web App** (no Telegram bot required!), a **CLI**, an **AI Agent Mode**, and an optional **24/7 Telegram Bot** (Supabase Edge Function).

---

## Supported Languages (Top 5)
| Code | ISO 639-2 | Language | Direction | Features |
| :--- | :--- | :--- | :---: | :--- |
| `fa` | `fas` | **Persian (فارسی)** | RTL | AradFD SemiBold font, Persian ی/ک, ZWNJ, Persian digits, bidi RTL |
| `en` | `eng` | **English** | LTR | Clean formatting, dual-sub pairing |
| `zh` | `zho` | **Chinese (中文 / 简体)** | LTR | Simplified Chinese typography & punctuation |
| `ar` | `ara` | **Arabic (العربية)** | RTL | Proper RTL bidi wrapping & Arabic punctuation |
| `fr` | `fra` | **French (Français)** | LTR | Fluent cinematic French with proper accents |

You can translate into **one language or multiple languages at once** (e.g. `--langs fa,ar,fr`) and mux all tracks (plus optional Dual `LANG + EN` and universal `.srt` fallback) into a single lossless MKV.

---

## Standalone App (No Bot Needed!)
Run as a clean native desktop app window on Windows, macOS, or Linux:

- **Windows (one click):** Double-click `SoftSubBot-App.bat`
- **Terminal:**
  ```bash
  npm install
  npm run app
  ```
- **Or open the Web Dashboard directly:**
  ```bash
  npm start
  # Open http://127.0.0.1:3456
  ```

---

## Key Features
- **Universal Media Metadata:** Movies, TV Series, and Anime via TMDB, TVMaze, IMDb Suggest, and AniList.
- **Release & Subtitle Sources:**
  - Releases: YTS (movies), EZTV (TV), Nyaa (anime), Knaben meta-search, Torznab/Jackett/Prowlarr, magnet, direct HTTP/HLS, and local files.
  - Subtitles: Embedded `ffprobe`/`ffmpeg` extraction, OpenSubtitles v3, OpenSubtitles REST, SubDL, OpenSubtitles API, Wyzie, and AnimTosho.
- **Smart Lossless MKV Muxer:** Preserves original video (`-c:v copy`), smartly prioritizes original audio (`eng`/`jpn`), supports optional universal `aac-stereo` compatibility mode, and embeds `AradFD-SemiBold.ttf`.
- **AI Translation Providers + Memory:** Gemini API (with automatic model fallback), OpenAI, OpenRouter, DeepSeek, local Ollama, Google Translate, and Agent Mode with per-title SQLite glossary & translation memory.
- **Batch Season Folder Processing:** Process an entire season folder in one command or from the standalone app UI.
- **Optional 24/7 Telegram Bot:** Located in `supabase/functions/softsub-bot/index.ts` (supports single movies/episodes, full-season ZIP packs, dual subtitles, and direct `.srt`/`.ass` uploads).

---

## CLI Examples
```bash
# Search media & releases
node src/cli.js search "Inception" --type movie
node src/cli.js releases "Severance" --type tv --imdb tt11280740 --season 1 --episode 1

# Process a local file into Persian + Arabic + French softsub MKV
node src/cli.js process "C:\Movies\Inception.2010.mkv" --langs fa,ar,fr --provider gemini

# Process an entire season folder
node src/cli.js process-folder "C:\Series\Severance\S01" --title "Severance" --lang fa --provider gemini

# Launch standalone desktop app window
node src/cli.js app
```

---

## Configuration
Copy `.env.example` to `.env` and fill in any optional keys you want to use (never commit `.env`!).
