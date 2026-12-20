import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";

const BOT_TOKEN = Deno.env.get("SOFTSUB_BOT_TOKEN") || "";
const GEMINI_API_KEY = Deno.env.get("GEMINI_API_KEY") || "";
const GEMINI_MODEL = Deno.env.get("GEMINI_MODEL") || "gemini-flash-latest";
const SUPABASE_URL = Deno.env.get("SUPABASE_URL") || "";
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";

const supabase = SUPABASE_URL && SUPABASE_SERVICE_ROLE_KEY
  ? createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)
  : null;

const TG_API = `https://api.telegram.org/bot${BOT_TOKEN}`;
const TG_FILE_API = `https://api.telegram.org/file/bot${BOT_TOKEN}`;

const RLE = "\u202B";
const PDF = "\u202C";
const RLM = "\u200F";
const ZWNJ = "\u200C";
const PERSIAN_DIGITS = ["۰", "۱", "۲", "۳", "۴", "۵", "۶", "۷", "۸", "۹"];

// ---------- Pure-JS UTF-8 ZIP Builder (Zero dependencies, universal compatibility) ----------
const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  CRC_TABLE[i] = c >>> 0;
}

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function createZip(files: { name: string; content: string }[]): Uint8Array {
  const enc = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const file of files) {
    const nameBytes = enc.encode(file.name);
    const dataBytes = enc.encode(file.content);
    const crc = crc32(dataBytes);

    const local = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true); // UTF-8
    lv.setUint16(8, 0, true); // STORE
    lv.setUint32(14, crc, true);
    lv.setUint32(18, dataBytes.length, true);
    lv.setUint32(22, dataBytes.length, true);
    lv.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);

    localParts.push(local, dataBytes);

    const central = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, dataBytes.length, true);
    cv.setUint32(24, dataBytes.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    central.set(nameBytes, 46);
    centralParts.push(central);

    offset += local.length + dataBytes.length;
  }

  const centralSize = centralParts.reduce((s, a) => s + a.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);

  const totalSize = offset + centralSize + eocd.length;
  const out = new Uint8Array(totalSize);
  let pos = 0;
  for (const p of [...localParts, ...centralParts, eocd]) {
    out.set(p, pos);
    pos += p.length;
  }
  return out;
}

// ---------- Persian Typography ----------
function normalizePersian(text: string): string {
  let out = String(text || "")
    .replace(/\u064A|\u0649/g, "\u06CC")
    .replace(/\u0643/g, "\u06A9")
    .replace(/\u0629/g, "\u0647")
    .replace(/\u0623|\u0625/g, "\u0627")
    .replace(/\u0624/g, "\u0648")
    .replace(/\u0640+/g, "")
    .replace(/[ \t]{2,}/g, " ");

  out = out.replace(/(^|[\s«»(\[—\-])((?:ن)?می)\s+([\u0600-\u06FF]{2,})/g, `$1$2${ZWNJ}$3`);
  out = out.replace(/([\u0600-\u06FF])\s+(ها(?:ی|یی|یم|یت|یش|یمان|یتان|یشان)?|تر(?:ین)?)(?=[\s.,!؟،؛:«»)\]\-]|$)/g, `$1${ZWNJ}$2`);
  out = out.replace(new RegExp(`\\s*${ZWNJ}+\\s*`, "g"), ZWNJ);
  return out;
}

function toPersianDigits(text: string): string {
  return text.replace(/[0-9]/g, (d) => PERSIAN_DIGITS[Number(d)]);
}

function wrapRtl(line: string): string {
  const trimmed = line.trim();
  if (!trimmed) return "";
  const clean = trimmed.replace(/[\u202A-\u202E\u200E\u200F\u2066-\u2069]/g, "");
  if (!/[\u0600-\u06FF]/.test(clean)) return clean;
  const fixed = clean.replace(/\?/g, "؟").replace(/,/g, "،");
  return `${RLE}${RLM}${fixed}${RLM}${PDF}`;
}

function processPersian(text: string, forAss = true): string {
  const lines = String(text || "")
    .replace(/\r\n/g, "\n")
    .replace(/\\N/g, "\n")
    .split("\n")
    .map((l) => wrapRtl(toPersianDigits(normalizePersian(l))));
  return lines.join(forAss ? "\\N" : "\r\n");
}

// ---------- Subtitle Parsing & Building ----------
interface SubEvent {
  id: number;
  startMs: number;
  endMs: number;
  text: string;
}

function pad(n: number, w = 2): string {
  return String(Math.floor(n)).padStart(w, "0");
}

function msToAss(ms: number): string {
  const cs = Math.max(0, Math.round(ms / 10));
  const c = cs % 100;
  const totalSec = Math.floor(cs / 100);
  const s = totalSec % 60;
  const totalMin = Math.floor(totalSec / 60);
  const m = totalMin % 60;
  const h = Math.floor(totalMin / 60);
  return `${h}:${pad(m)}:${pad(s)}.${pad(c)}`;
}

function msToSrt(ms: number): string {
  const safe = Math.max(0, Math.round(ms));
  const millis = safe % 1000;
  const totalSec = Math.floor(safe / 1000);
  const s = totalSec % 60;
  const totalMin = Math.floor(totalSec / 60);
  const m = totalMin % 60;
  const h = Math.floor(totalMin / 60);
  return `${pad(h)}:${pad(m)}:${pad(s)},${pad(millis, 3)}`;
}

function timeToMs(str: string): number {
  const m = str.trim().match(/^(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})$/);
  if (!m) return 0;
  const frac = m[4].length === 2 ? Number(m[4]) * 10 : Number(m[4].padEnd(3, "0"));
  return (Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3])) * 1000 + frac;
}

function isAdLine(text: string): boolean {
  return /opensubtitles\.org|subtitles by|advertise your product|osdb\.link|subscene\.com/i.test(text);
}

function parseSubtitle(content: string): SubEvent[] {
  const clean = content.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
  const events: SubEvent[] = [];
  let id = 1;

  if (clean.includes("[Script Info]") && clean.includes("Dialogue:")) {
    for (const line of clean.split("\n")) {
      if (!line.startsWith("Dialogue:")) continue;
      const parts = line.slice(9).trim().split(",");
      if (parts.length < 10) continue;
      const startMs = timeToMs(parts[1]);
      const endMs = timeToMs(parts[2]);
      const text = parts.slice(9).join(",")
        .replace(/\{[^}]*\}/g, "")
        .replace(/\\N|\\n/g, "\n")
        .trim();
      if (text && !isAdLine(text)) events.push({ id: id++, startMs, endMs, text });
    }
    return events;
  }

  for (const block of clean.split(/\n{2,}/)) {
    const lines = block.trim().split("\n");
    const tIdx = lines.findIndex((l) => l.includes("-->"));
    if (tIdx === -1) continue;
    const [sStr, eStr] = lines[tIdx].split("-->").map((x) => x.trim().split(/\s+/)[0]);
    const text = lines.slice(tIdx + 1).join("\n")
      .replace(/\{[^}]*\}/g, "")
      .replace(/<[^>]+>/g, "")
      .replace(/[\u202A-\u202E]/g, "")
      .trim();
    if (!text || isAdLine(text)) continue;
    events.push({ id: id++, startMs: timeToMs(sStr), endMs: timeToMs(eStr), text });
  }
  return events;
}

function buildAss(events: SubEvent[], trMap: Map<number, string>, title: string): string {
  const header = [
    "[Script Info]",
    "; Generated by SoftSubBot (Telegram 24/7)",
    `Title: ${title}`,
    "ScriptType: v4.00+",
    "PlayResX: 1920",
    "PlayResY: 1080",
    "WrapStyle: 0",
    "ScaledBorderAndShadow: yes",
    "",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    "Style: Default,AradFD SemiBold,58,&H00FFFFFF,&H000000FF,&H00000000,&H78000000,0,0,0,0,100,100,0,0,1,3.2,1.6,2,64,64,52,1",
    "",
    "[Events]",
    "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
  ];
  const rows = events.map((e) => {
    const fa = processPersian(trMap.get(e.id) || e.text, true);
    return `Dialogue: 0,${msToAss(e.startMs)},${msToAss(e.endMs)},Default,,0,0,0,,${fa}`;
  });
  return [...header, ...rows, ""].join("\r\n");
}

function buildDualAss(events: SubEvent[], trMap: Map<number, string>, title: string): string {
  const header = [
    "[Script Info]",
    "; Generated by SoftSubBot (Dual FA + EN)",
    `Title: ${title} (FA+EN)`,
    "ScriptType: v4.00+",
    "PlayResX: 1920",
    "PlayResY: 1080",
    "WrapStyle: 0",
    "ScaledBorderAndShadow: yes",
    "",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    "Style: Persian,AradFD SemiBold,56,&H00FFFFFF,&H000000FF,&H00000000,&H78000000,0,0,0,0,100,100,0,0,1,3.2,1.6,2,64,64,78,1",
    "Style: English,AradFD SemiBold,38,&H00B8EAFF,&H000000FF,&H00000000,&H78000000,0,0,0,0,100,100,0,0,1,2.4,1.2,2,64,64,22,1",
    "",
    "[Events]",
    "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
  ];
  const rows: string[] = [];
  for (const e of events) {
    const fa = processPersian(trMap.get(e.id) || e.text, true);
    const en = e.text.replace(/\r\n/g, "\n").replace(/\n/g, "\\N").trim();
    const s = msToAss(e.startMs);
    const end = msToAss(e.endMs);
    rows.push(`Dialogue: 0,${s},${end},Persian,,0,0,0,,${fa}`);
    if (en) rows.push(`Dialogue: 0,${s},${end},English,,0,0,0,,${en}`);
  }
  return [...header, ...rows, ""].join("\r\n");
}

function buildSrt(events: SubEvent[], trMap: Map<number, string>): string {
  const blocks = events.map((e, i) => {
    const fa = processPersian(trMap.get(e.id) || e.text, false);
    return `${i + 1}\r\n${msToSrt(e.startMs)} --> ${msToSrt(e.endMs)}\r\n${fa}`;
  });
  return "\uFEFF" + blocks.join("\r\n\r\n") + "\r\n";
}

// ---------- Translation ----------
async function translateWithGemini(chunk: SubEvent[], title: string): Promise<Record<string, string>> {
  const models = [GEMINI_MODEL, "gemini-flash-lite-latest"];
  const payload = chunk.map((e) => ({ id: String(e.id), text: e.text }));
  let lastErr = "Gemini error";
  for (const model of models) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(GEMINI_API_KEY)}`;
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        systemInstruction: {
          parts: [{
            text: `You are an elite Persian (Farsi) subtitle translator for "${title}". Translate EVERY line into natural, spoken, colloquial, readable Iranian Persian (محاوره‌ای روان و غیرکتابی) using proper Persian ی/ک and half-space ZWNJ (می‌خوای، نمی‌دونم، کتاب‌ها). Return ONLY JSON: {"translations":{"1":"..."}}`,
          }],
        },
        contents: [{ role: "user", parts: [{ text: JSON.stringify(payload) }] }],
        generationConfig: { temperature: 0.25, responseMimeType: "application/json" },
      }),
    });
    if (res.ok) {
      const data = await res.json();
      const raw = data?.candidates?.[0]?.content?.parts?.[0]?.text || "{}";
      const parsed = JSON.parse(raw);
      return parsed.translations || parsed;
    }
    lastErr = `Gemini ${model} HTTP ${res.status}`;
  }
  throw new Error(lastErr);
}

async function translateWithGoogle(chunk: SubEvent[]): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const sep = "\n@@@SEP@@@\n";
  const joined = chunk.map((e) => e.text.replace(/\n/g, " \\n ")).join(sep);
  const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=fa&dt=t&q=${encodeURIComponent(joined)}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Google HTTP ${res.status}`);
  const data = await res.json();
  const full = (data?.[0] || []).map((s: [string]) => s[0] || "").join("");
  const parts = full.split(/\s*@@@\s*SEP\s*@@@\s*/i);
  if (parts.length === chunk.length) {
    chunk.forEach((e, i) => {
      out[String(e.id)] = parts[i].replace(/\s*\\n\s*/g, "\n").trim();
    });
    return out;
  }
  for (const e of chunk) {
    const r = await fetch(`https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=fa&dt=t&q=${encodeURIComponent(e.text)}`);
    if (r.ok) {
      const d = await r.json();
      out[String(e.id)] = (d?.[0] || []).map((s: [string]) => s[0] || "").join("").trim();
    } else {
      out[String(e.id)] = e.text;
    }
  }
  return out;
}

async function translateAll(events: SubEvent[], title: string): Promise<{ map: Map<number, string>; provider: string }> {
  const map = new Map<number, string>();
  const useGemini = Boolean(GEMINI_API_KEY);
  const chunkSize = useGemini ? 65 : 35;
  let actualProvider = useGemini ? "gemini" : "google";

  const chunks: SubEvent[][] = [];
  for (let i = 0; i < events.length; i += chunkSize) {
    chunks.push(events.slice(i, i + chunkSize));
  }

  const concurrency = 4;
  for (let i = 0; i < chunks.length; i += concurrency) {
    const batch = chunks.slice(i, i + concurrency);
    const results = await Promise.all(
      batch.map(async (ch) => {
        try {
          return useGemini ? await translateWithGemini(ch, title) : await translateWithGoogle(ch);
        } catch {
          actualProvider = "google";
          return await translateWithGoogle(ch);
        }
      })
    );
    results.forEach((obj, idx) => {
      for (const ev of batch[idx]) {
        const val = obj[String(ev.id)];
        if (val) map.set(ev.id, val);
      }
    });
  }
  return { map, provider: actualProvider };
}

// ---------- Multi-Source Metadata & Season Query Parser ----------
interface ParsedQuery {
  title: string;
  mediaType: "movie" | "tv";
  season: number | null;
  episode: number | null;
  isSeasonPack: boolean;
  epStart: number | null;
  epEnd: number | null;
}

function parseQuery(rawText: string): ParsedQuery {
  const clean = rawText.trim().replace(/^\/season\s+/i, "");
  const forcedSeasonCmd = /^\/season\s+/i.test(rawText.trim());

  // Range: "Frieren S01 E1-12" or "Severance S01 1-9"
  const rangeMatch = clean.match(/^(.*?)\s+[Ss](\d{1,2})\s+[Ee]?(\d{1,3})\s*[-–]\s*[Ee]?(\d{1,3})$/);
  if (rangeMatch) {
    return {
      title: rangeMatch[1].trim(),
      mediaType: "tv",
      season: Number(rangeMatch[2]),
      episode: null,
      isSeasonPack: true,
      epStart: Number(rangeMatch[3]),
      epEnd: Number(rangeMatch[4]),
    };
  }

  // Whole season: "Severance S01", "Severance Season 1", "Severance فصل 1"
  const seasonOnly = clean.match(/^(.*?)\s+(?:[Ss](\d{1,2})|season\s*(\d{1,2})|فصل\s*(\d{1,2}))$/i);
  if (seasonOnly) {
    const sNum = Number(seasonOnly[2] || seasonOnly[3] || seasonOnly[4]);
    return {
      title: seasonOnly[1].trim(),
      mediaType: "tv",
      season: sNum,
      episode: null,
      isSeasonPack: true,
      epStart: null,
      epEnd: null,
    };
  }

  // /season Severance 1
  if (forcedSeasonCmd) {
    const m = clean.match(/^(.*?)\s+(\d{1,2})$/);
    if (m) {
      return {
        title: m[1].trim(),
        mediaType: "tv",
        season: Number(m[2]),
        episode: null,
        isSeasonPack: true,
        epStart: null,
        epEnd: null,
      };
    }
    return { title: clean, mediaType: "tv", season: 1, episode: null, isSeasonPack: true, epStart: null, epEnd: null };
  }

  // Single episode: S01E02
  const tvMatch = clean.match(/^(.*?)\s+[Ss](\d{1,2})\s*[Ee](\d{1,3})\b/);
  if (tvMatch) {
    return { title: tvMatch[1].trim(), mediaType: "tv", season: Number(tvMatch[2]), episode: Number(tvMatch[3]), isSeasonPack: false, epStart: null, epEnd: null };
  }
  const xMatch = clean.match(/^(.*?)\s+(\d{1,2})x(\d{1,3})\b/i);
  if (xMatch) {
    return { title: xMatch[1].trim(), mediaType: "tv", season: Number(xMatch[2]), episode: Number(xMatch[3]), isSeasonPack: false, epStart: null, epEnd: null };
  }
  const epOnly = clean.match(/^(.*?)\s+(?:e|ep|episode)\s*(\d{1,4})\b/i);
  if (epOnly) {
    return { title: epOnly[1].trim(), mediaType: "tv", season: 1, episode: Number(epOnly[2]), isSeasonPack: false, epStart: null, epEnd: null };
  }
  const numTrail = clean.match(/^(.*?)\s+(\d{1,4})$/);
  if (numTrail) {
    const n = Number(numTrail[2]);
    if (n > 0 && (n < 1950 || n > 2035)) {
      return { title: numTrail[1].trim(), mediaType: "tv", season: 1, episode: n, isSeasonPack: false, epStart: null, epEnd: null };
    }
  }
  return { title: clean, mediaType: "movie", season: null, episode: null, isSeasonPack: false, epStart: null, epEnd: null };
}

async function resolveAnimeTitleFromAniList(query: string): Promise<{ english: string; romaji: string } | null> {
  try {
    const res = await fetch("https://graphql.anilist.co", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        query: `query ($s: String) { Media(search: $s, type: ANIME) { title { english romaji } } }`,
        variables: { s: query },
      }),
    });
    if (!res.ok) return null;
    const d = await res.json();
    const t = d?.data?.Media?.title;
    if (!t) return null;
    return { english: t.english || t.romaji || query, romaji: t.romaji || t.english || query };
  } catch {
    return null;
  }
}

async function findTvMazeShow(imdbId: string | null, title: string) {
  try {
    if (imdbId) {
      const r = await fetch(`https://api.tvmaze.com/lookup/shows?imdb=${encodeURIComponent(imdbId)}`);
      if (r.ok) return await r.json();
    }
    const r2 = await fetch(`https://api.tvmaze.com/singlesearch/shows?q=${encodeURIComponent(title)}`);
    if (r2.ok) return await r2.json();
  } catch {
    // ignore
  }
  return null;
}

async function getSeasonEpisodes(imdbId: string | null, title: string, season: number): Promise<number[]> {
  try {
    const show = await findTvMazeShow(imdbId, title);
    if (show?.id) {
      const res = await fetch(`https://api.tvmaze.com/shows/${show.id}/episodes`);
      if (res.ok) {
        const eps = await res.json();
        const nums = (eps || [])
          .filter((e: { season?: number; number?: number }) => Number(e.season) === season && e.number)
          .map((e: { number: number }) => Number(e.number));
        if (nums.length > 0) return Array.from(new Set(nums)).sort((a, b) => a - b);
      }
    }
  } catch {
    // fallback
  }
  // Fallback: probe episodes 1..10
  return [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
}

async function findImdbId(title: string, mediaType: string) {
  const yearMatch = title.match(/\b(19\d{2}|20\d{2})\b/);
  const searchTitle = title.replace(/\b(19\d{2}|20\d{2})\b/, "").trim();

  const tryImdb = async (qStr: string) => {
    const ch = qStr[0]?.toLowerCase().replace(/[^a-z0-9]/, "_") || "_";
    const res = await fetch(`https://v3.sg.media-imdb.com/suggestion/${ch}/${encodeURIComponent(qStr)}.json`, {
      headers: { "User-Agent": "Mozilla/5.0" },
    });
    if (!res.ok) return null;
    const data = await res.json();
    const items = (data?.d || []).filter((x: { id?: string }) => x.id?.startsWith("tt"));
    if (items.length === 0) return null;
    if (yearMatch) {
      const byYear = items.find((x: { y?: number }) => String(x.y) === yearMatch[1]);
      if (byYear) return { imdbId: byYear.id, title: byYear.l, year: byYear.y, isTv: /tv|series|mini/i.test(byYear.qid || "") };
    }
    if (mediaType === "tv") {
      const tv = items.find((x: { qid?: string }) => /tv|series|mini/i.test(x.qid || ""));
      if (tv) return { imdbId: tv.id, title: tv.l, year: tv.y, isTv: true };
    }
    const top = items[0];
    return { imdbId: top.id, title: top.l, year: top.y, isTv: /tv|series|mini/i.test(top.qid || "") };
  };

  let hit = await tryImdb(searchTitle);
  if (hit) return hit;

  const show = await findTvMazeShow(null, searchTitle);
  if (show?.externals?.imdb) {
    return { imdbId: show.externals.imdb, title: show.name, year: show.premiered?.slice(0, 4), isTv: true };
  }

  const ani = await resolveAnimeTitleFromAniList(searchTitle);
  if (ani) {
    hit = await tryImdb(ani.english);
    if (hit) return { ...hit, romaji: ani.romaji };
    return { imdbId: null, title: ani.english, romaji: ani.romaji, isTv: true };
  }
  return null;
}

// ---------- 3-Engine Free Subtitle Fetcher ----------
async function gunzipIfNeeded(res: Response): Promise<string> {
  const buf = new Uint8Array(await res.arrayBuffer());
  if (buf.length >= 2 && buf[0] === 0x1f && buf[1] === 0x8b) {
    const ds = new DecompressionStream("gzip");
    return await new Response(new Blob([buf]).stream().pipeThrough(ds)).text();
  }
  return new TextDecoder("utf-8").decode(buf);
}

async function fetchFromOpenSubV3(imdbId: string, isSeries: boolean, season: number | null, episode: number | null) {
  const endpoint = isSeries
    ? `https://opensubtitles-v3.strem.io/subtitles/series/${encodeURIComponent(imdbId)}:${Number(season || 1)}:${Number(episode || 1)}.json`
    : `https://opensubtitles-v3.strem.io/subtitles/movie/${encodeURIComponent(imdbId)}.json`;
  try {
    const res = await fetch(endpoint, { headers: { "User-Agent": "SoftSubBot/1.0" } });
    if (!res.ok) return null;
    const data = await res.json();
    const engSubs = (data.subtitles || []).filter((s: { lang?: string; url?: string }) =>
      ["eng", "en"].includes((s.lang || "").toLowerCase()) && s.url
    );
    for (const sub of engSubs.slice(0, 2)) {
      const dl = await fetch(sub.url);
      if (dl.ok) {
        const txt = await gunzipIfNeeded(dl);
        if (txt.includes("-->") || txt.includes("Dialogue:")) return { text: txt, source: "OpenSubtitles v3" };
      }
    }
  } catch {
    // ignore
  }
  return null;
}

async function fetchFromOpenSubRest(
  imdbId: string | null,
  query: string,
  isSeries: boolean,
  season: number | null,
  episode: number | null
) {
  const attempts: string[] = [];
  if (imdbId) {
    const parts = [];
    if (isSeries && episode != null) parts.push(`episode-${Number(episode)}`);
    parts.push(`imdbid-${imdbId.replace(/^tt/i, "")}`);
    if (isSeries && season != null) parts.push(`season-${Number(season)}`);
    parts.push("sublanguageid-eng");
    attempts.push(`https://rest.opensubtitles.org/search/${parts.join("/")}`);
  }
  const qParts = [];
  if (isSeries && episode != null) qParts.push(`episode-${Number(episode)}`);
  qParts.push(`query-${encodeURIComponent(query.toLowerCase())}`);
  if (isSeries && season != null) qParts.push(`season-${Number(season)}`);
  qParts.push("sublanguageid-eng");
  attempts.push(`https://rest.opensubtitles.org/search/${qParts.join("/")}`);

  for (const url of attempts) {
    try {
      const res = await fetch(url, { headers: { "User-Agent": "TemporaryUserAgent" } });
      if (!res.ok) continue;
      const list = await res.json();
      if (!Array.isArray(list) || list.length === 0) continue;
      const sorted = list
        .filter((s: { SubDownloadLink?: string; SubFormat?: string }) =>
          s.SubDownloadLink && ["srt", "ass", "ssa"].includes((s.SubFormat || "").toLowerCase())
        )
        .sort((a: { SubDownloadsCnt?: string }, b: { SubDownloadsCnt?: string }) =>
          Number(b.SubDownloadsCnt || 0) - Number(a.SubDownloadsCnt || 0)
        );
      for (const item of sorted.slice(0, 2)) {
        const dl = await fetch(item.SubDownloadLink, { headers: { "User-Agent": "TemporaryUserAgent" } });
        if (dl.ok) {
          const txt = await gunzipIfNeeded(dl);
          if (txt.includes("-->") || txt.includes("Dialogue:")) {
            return { text: txt, source: "OpenSubtitles REST" };
          }
        }
      }
    } catch {
      // ignore
    }
  }
  return null;
}

async function fetchFromAnimTosho(query: string, episode: number | null) {
  try {
    const ep = episode != null ? ` ${pad(episode)}` : "";
    const url = `https://feed.animetosho.org/json?q=${encodeURIComponent(`${query}${ep}`.trim())}`;
    const res = await fetch(url, { headers: { "User-Agent": "SoftSubBot/1.0" } });
    if (!res.ok) return null;
    const items = await res.json();
    if (!Array.isArray(items)) return null;
    for (const item of items.slice(0, 4)) {
      if (!item.id) continue;
      const dRes = await fetch(`https://feed.animetosho.org/json?show=torrent&id=${item.id}`);
      if (!dRes.ok) continue;
      const detail = await dRes.json();
      for (const f of detail.files || []) {
        for (const att of f.attachments || []) {
          if (att.type === "subtitle" && att.url && !att.url.endsWith(".xz")) {
            const fn = (att.filename || "").toLowerCase();
            if (fn && /ara|spa|fre|ger|por|rus|ita|ind|tha|vie/i.test(fn) && !/eng|en\b/i.test(fn)) continue;
            const dl = await fetch(att.url);
            if (dl.ok) {
              const txt = await gunzipIfNeeded(dl);
              if (txt.includes("-->") || txt.includes("Dialogue:")) {
                return { text: txt, source: "AnimTosho" };
              }
            }
          }
        }
      }
    }
  } catch {
    // ignore
  }
  return null;
}

async function fetchAnyEnglishSub(
  imdbId: string | null,
  title: string,
  romaji: string | undefined,
  isSeries: boolean,
  season: number | null,
  episode: number | null
) {
  let found = imdbId ? await fetchFromOpenSubV3(imdbId, isSeries, season, episode) : null;
  if (!found) found = await fetchFromOpenSubRest(imdbId, title, isSeries, season, episode);
  if (!found && isSeries) {
    found = await fetchFromAnimTosho(title, episode);
    if (!found && romaji && romaji !== title) found = await fetchFromAnimTosho(romaji, episode);
  }
  return found;
}

// ---------- Telegram Helpers ----------
async function sendMessage(chatId: number, text: string) {
  await fetch(`${TG_API}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, text, parse_mode: "HTML" }),
  });
}

async function sendDocumentBytes(chatId: number, filename: string, bytes: Uint8Array, mime: string, caption = "") {
  const form = new FormData();
  form.append("chat_id", String(chatId));
  if (caption) form.append("caption", caption);
  form.append("document", new Blob([bytes], { type: mime }), filename);
  await fetch(`${TG_API}/sendDocument`, { method: "POST", body: form });
}

async function sendDocument(chatId: number, filename: string, content: string, caption = "") {
  await sendDocumentBytes(chatId, filename, new TextEncoder().encode(content), "text/plain;charset=utf-8", caption);
}

// ---------- Full Season Pack Handler ----------
async function handleSeasonPack(chatId: number, username: string | null, q: ParsedQuery) {
  const season = q.season || 1;
  await sendMessage(chatId, `📦 در حال بررسی قسمت‌های <b>فصل ${season}</b> برای <b>${q.title}</b>...`);

  const resolved = await findImdbId(q.title, "tv");
  const title = resolved?.title || q.title;
  const imdbId = resolved?.imdbId || null;
  const romaji = (resolved as { romaji?: string } | null)?.romaji;

  let epNums = await getSeasonEpisodes(imdbId, title, season);
  if (q.epStart != null && q.epEnd != null) {
    epNums = [];
    for (let i = q.epStart; i <= q.epEnd; i++) epNums.push(i);
  }

  const MAX_PER_PACK = 12;
  let remainingHint = "";
  if (epNums.length > MAX_PER_PACK) {
    const first = epNums[MAX_PER_PACK];
    const last = epNums[epNums.length - 1];
    remainingHint = `\n💡 این فصل ${epNums.length} قسمت دارد؛ فعلاً ${MAX_PER_PACK} قسمت اول آماده می‌شود. برای بقیه بفرستید:\n<code>${title} S${pad(season)} E${first}-${last}</code>`;
    epNums = epNums.slice(0, MAX_PER_PACK);
  }

  await sendMessage(
    chatId,
    `🎬 <b>${title} — فصل ${season}</b> (${epNums.length} قسمت: E${pad(epNums[0])} تا E${pad(epNums[epNums.length - 1])})\n⏳ در حال دریافت و ترجمه محاوره‌ای کل فصل در یک فایل ZIP...${remainingHint}`
  );

  const safeTitle = title.replace(/[^a-zA-Z0-9]+/g, ".");
  const zipFiles: { name: string; content: string }[] = [];
  const doneEps: number[] = [];
  const missedEps: number[] = [];
  let totalLines = 0;

  // Process 2 episodes in parallel per batch for speed
  for (let i = 0; i < epNums.length; i += 2) {
    const pair = epNums.slice(i, i + 2);
    await Promise.all(
      pair.map(async (ep) => {
        const tag = `S${pad(season)}E${pad(ep)}`;
        const found = await fetchAnyEnglishSub(imdbId, title, romaji, true, season, ep);
        if (!found) {
          missedEps.push(ep);
          return;
        }
        const events = parseSubtitle(found.text);
        if (events.length === 0) {
          missedEps.push(ep);
          return;
        }
        const { map } = await translateAll(events, `${title} ${tag}`);
        totalLines += events.length;
        doneEps.push(ep);

        zipFiles.push(
          { name: `FA_ASS/${safeTitle}.${tag}.fa.ass`, content: buildAss(events, map, `${title} ${tag}`) },
          { name: `DUAL_FA_EN/${safeTitle}.${tag}.dual.ass`, content: buildDualAss(events, map, `${title} ${tag}`) },
          { name: `FA_SRT/${safeTitle}.${tag}.fa.srt`, content: buildSrt(events, map) }
        );
      })
    );
  }

  if (doneEps.length === 0) {
    await sendMessage(chatId, `❌ متاسفانه زیرنویس انگلیسی برای فصل ${season} از <b>${title}</b> پیدا نشد.`);
    return;
  }

  doneEps.sort((a, b) => a - b);
  const zipBytes = createZip(zipFiles);
  const rangeTag = q.epStart != null ? `.E${pad(q.epStart)}-E${pad(q.epEnd!)}` : "";
  const zipName = `${safeTitle}.S${pad(season)}${rangeTag}.FA.Subtitles.zip`;
  const missedText = missedEps.length > 0 ? `\n⚠️ قسمت‌های یافت‌نشده: ${missedEps.sort((a, b) => a - b).join(", ")}` : "";

  await sendDocumentBytes(
    chatId,
    zipName,
    zipBytes,
    "application/zip",
    `📦 پکیج کامل زیرنویس ${title} — فصل ${season}\n✅ ${doneEps.length} قسمت (${totalLines} خط) داخل ۳ پوشه:\n• FA_ASS (فونت آراد)\n• DUAL_FA_EN (دوزبانه فارسی+انگلیسی)\n• FA_SRT (تلویزیون/ویندوز/موبایل)${missedText}`
  );

  if (supabase) {
    await supabase.from("softsub_jobs").insert({
      chat_id: chatId,
      username,
      query_text: `${title} S${pad(season)}`,
      media_title: `${title} S${pad(season)} (${doneEps.length} eps)`,
      media_type: "season_pack",
      provider: GEMINI_API_KEY ? "gemini:pack" : "google:pack",
      line_count: totalLines,
      status: "completed",
    });
  }
}

async function processUpdate(update: Record<string, unknown>) {
  const msg = update.message as Record<string, unknown> | undefined;
  if (!msg) return;
  const chat = msg.chat as { id: number };
  const from = msg.from as { username?: string } | undefined;
  const chatId = chat.id;
  const text = typeof msg.text === "string" ? msg.text.trim() : "";
  const doc = msg.document as { file_id: string; file_name?: string } | undefined;

  if (text === "/start" || text === "/help") {
    await sendMessage(
      chatId,
      [
        "سلام! به <b>SoftSubBot 24/7</b> خوش آمدید 🎬",
        "",
        "۳ روش برای گرفتن زیرنویس فارسی محاوره‌ای و خوانا (فونت آراد + دوزبانه + SRT همگانی):",
        "",
        "1️⃣ <b>کل یک فصل یکجا (پکیج ZIP):</b> فقط اسم سریال/انیمه + شماره فصل را بفرستید:",
        "• <code>Severance S01</code>",
        "• <code>Get Jiro S01</code>",
        "• <code>Frieren S01 E1-12</code> (یا <code>/season Breaking Bad 1</code>)",
        "",
        "2️⃣ <b>تک‌قسمت یا فیلم سینمایی:</b>",
        "• <code>Inception</code> یا <code>Dune 2024</code>",
        "• <code>Solo Leveling S02E01</code> یا <code>Frieren 05</code>",
        "",
        "3️⃣ <b>آپلود مستقیم فایل:</b> هر فایل <code>.srt</code> یا <code>.ass</code> انگلیسی را مستقیم اینجا بفرستید.",
      ].join("\n")
    );
    return;
  }

  let subContent = "";
  let baseName = "subtitle";
  let mediaTitle = "Subtitle";
  let mediaType = "movie";
  let subSource = "upload";

  try {
    if (doc && /\.(srt|ass|ssa|vtt)$/i.test(doc.file_name || "")) {
      await sendMessage(chatId, `📥 فایل <code>${doc.file_name}</code> دریافت شد. در حال ترجمه محاوره‌ای به فارسی...`);
      const fileInfoRes = await fetch(`${TG_API}/getFile?file_id=${encodeURIComponent(doc.file_id)}`);
      const fileInfo = await fileInfoRes.json();
      const filePath = fileInfo?.result?.file_path;
      if (!filePath) throw new Error("خطا در دریافت فایل از تلگرام.");
      const dlRes = await fetch(`${TG_FILE_API}/${filePath}`);
      subContent = await dlRes.text();
      baseName = (doc.file_name || "subtitle").replace(/\.[^.]+$/, "").replace(/\.en$/i, "");
      mediaTitle = baseName;
    } else if (text && (!text.startsWith("/") || /^\/season\s+/i.test(text))) {
      const q = parseQuery(text);
      if (q.isSeasonPack) {
        await handleSeasonPack(chatId, from?.username || null, q);
        return;
      }

      mediaType = q.mediaType;
      await sendMessage(chatId, `🔎 در حال جستجوی زیرنویس انگلیسی برای <b>${text}</b> در ۳ منبع بروز...`);

      const resolved = await findImdbId(q.title, q.mediaType);
      const titleForSearch = resolved?.title || q.title;
      const imdbId = resolved?.imdbId || null;
      const romaji = (resolved as { romaji?: string } | null)?.romaji;
      const isSeries = q.mediaType === "tv" || Boolean(resolved?.isTv);
      const season = isSeries ? (q.season || 1) : null;
      const episode = isSeries ? (q.episode || 1) : null;
      const epTag = isSeries ? `.S${pad(season!)}E${pad(episode!)}` : "";
      mediaTitle = titleForSearch;
      baseName = `${titleForSearch.replace(/[^a-zA-Z0-9]+/g, ".")}${epTag}`;

      const found = await fetchAnyEnglishSub(imdbId, titleForSearch, romaji, isSeries, season, episode);
      if (!found) {
        await sendMessage(
          chatId,
          `❌ زیرنویس انگلیسی برای <b>${titleForSearch}${epTag}</b> پیدا نشد.\nاگر سریال/انیمه است شماره فصل و قسمت را بنویسید (مثلاً <code>${titleForSearch} S01E01</code> یا برای کل فصل <code>${titleForSearch} S01</code>) یا فایل <code>.srt</code> را مستقیم بفرستید.`
        );
        return;
      }
      subContent = found.text;
      subSource = found.source;
      await sendMessage(chatId, `✅ زیرنویس انگلیسی <b>${titleForSearch}${epTag}</b> از <i>${subSource}</i> پیدا شد. در حال ترجمه محاوره‌ای فارسی...`);
    } else {
      return;
    }

    const events = parseSubtitle(subContent);
    if (events.length === 0) {
      await sendMessage(chatId, "❌ هیچ خط زیرنویسی در فایل پیدا نشد.");
      return;
    }

    const { map, provider } = await translateAll(events, mediaTitle);
    const assOut = buildAss(events, map, mediaTitle);
    const dualOut = buildDualAss(events, map, mediaTitle);
    const srtOut = buildSrt(events, map);

    await sendDocument(chatId, `${baseName}.fa.ass`, assOut, `✨ زیرنویس فارسی (فونت آراد) — ${events.length} خط (${provider})`);
    await sendDocument(chatId, `${baseName}.dual.ass`, dualOut, `🌐 زیرنویس دوزبانه (فارسی + انگلیسی)`);
    await sendDocument(chatId, `${baseName}.fa.srt`, srtOut, `📺 زیرنویس فارسی همگانی (SRT — تلویزیون/ویندوز/موبایل)`);

    if (supabase) {
      await supabase.from("softsub_jobs").insert({
        chat_id: chatId,
        username: from?.username || null,
        query_text: doc?.file_name || text,
        media_title: mediaTitle,
        media_type: mediaType,
        provider: `${provider}:${subSource}`,
        line_count: events.length,
        status: "completed",
      });
    }
  } catch (err) {
    const msgErr = err instanceof Error ? err.message : String(err);
    await sendMessage(chatId, `⚠️ خطا در پردازش: ${msgErr}`);
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === "GET") {
    return new Response(
      JSON.stringify({
        ok: true,
        service: "softsub-bot",
        version: "6-season-pack",
        sources: ["OpenSubtitles v3", "OpenSubtitles REST", "AnimTosho", "AniList", "TVMaze", "IMDb"],
        features: ["single-movie-episode", "full-season-zip-pack", "dual-fa-en", "arad-ass", "universal-srt"],
        hasBotToken: Boolean(BOT_TOKEN),
        hasGeminiKey: Boolean(GEMINI_API_KEY),
      }),
      { headers: { "Content-Type": "application/json" } }
    );
  }

  if (req.method !== "POST") {
    return new Response("Method Not Allowed", { status: 405 });
  }

  if (!BOT_TOKEN) {
    return new Response(JSON.stringify({ error: "SOFTSUB_BOT_TOKEN not configured" }), { status: 500 });
  }

  try {
    const update = await req.json();
    // @ts-ignore
    if (typeof EdgeRuntime !== "undefined" && EdgeRuntime.waitUntil) {
      // @ts-ignore
      EdgeRuntime.waitUntil(processUpdate(update));
    } else {
      await processUpdate(update);
    }
  } catch {
    // ignore malformed updates
  }

  return new Response(JSON.stringify({ ok: true }), {
    headers: { "Content-Type": "application/json" },
  });
});
