import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const ROOT_DIR = path.resolve(__dirname, '..');
export const DATA_DIR = path.join(ROOT_DIR, 'data');
export const DOWNLOADS_DIR = path.join(ROOT_DIR, 'downloads');
export const OUTPUT_DIR = path.join(ROOT_DIR, 'output');
export const FONTS_DIR = path.join(ROOT_DIR, 'fonts');
export const SETTINGS_PATH = path.join(DATA_DIR, 'settings.json');
export const DB_PATH = path.join(DATA_DIR, 'softsubbot.db');

for (const dir of [DATA_DIR, DOWNLOADS_DIR, OUTPUT_DIR, FONTS_DIR]) {
  fs.mkdirSync(dir, { recursive: true });
}

export const FONT_PRESETS = {
  'AradFD-SemiBold.ttf': {
    file: 'AradFD-SemiBold.ttf',
    family: 'AradFD SemiBold',
    label: 'AradFD SemiBold (ارقام فارسی - متوسط رو به بالا - پیش‌فرض)',
    persianDigits: true,
  },
  'AradFD-Medium.ttf': {
    file: 'AradFD-Medium.ttf',
    family: 'AradFD Medium',
    label: 'AradFD Medium (ارقام فارسی - متوسط)',
    persianDigits: true,
  },
  'AradFD-Bold.ttf': {
    file: 'AradFD-Bold.ttf',
    family: 'AradFD Bold',
    label: 'AradFD Bold (ارقام فارسی - ضخیم)',
    persianDigits: true,
  },
  'AradFD-Regular.ttf': {
    file: 'AradFD-Regular.ttf',
    family: 'AradFD',
    label: 'AradFD Regular (ارقام فارسی - معمولی)',
    persianDigits: true,
  },
  'Arad-SemiBold.ttf': {
    file: 'Arad-SemiBold.ttf',
    family: 'Arad SemiBold',
    label: 'Arad SemiBold (ارقام انگلیسی - متوسط رو به بالا)',
    persianDigits: false,
  },
  'Arad-Medium.ttf': {
    file: 'Arad-Medium.ttf',
    family: 'Arad Medium',
    label: 'Arad Medium (ارقام انگلیسی - متوسط)',
    persianDigits: false,
  },
  'Arad-Bold.ttf': {
    file: 'Arad-Bold.ttf',
    family: 'Arad Bold',
    label: 'Arad Bold (ارقام انگلیسی - ضخیم)',
    persianDigits: false,
  },
  'Arad-Regular.ttf': {
    file: 'Arad-Regular.ttf',
    family: 'Arad',
    label: 'Arad Regular (ارقام انگلیسی - معمولی)',
    persianDigits: false,
  },
};

export const DEFAULT_SETTINGS = {
  provider: 'agent', // agent | gemini | openai | openrouter | deepseek | ollama | google
  geminiApiKey: process.env.GEMINI_API_KEY || '',
  geminiModel: process.env.GEMINI_MODEL || 'gemini-flash-latest',
  openaiApiKey: process.env.OPENAI_API_KEY || '',
  openaiModel: process.env.OPENAI_MODEL || 'gpt-4o-mini',
  openrouterApiKey: process.env.OPENROUTER_API_KEY || '',
  openrouterModel: process.env.OPENROUTER_MODEL || 'google/gemini-2.5-flash',
  deepseekApiKey: process.env.DEEPSEEK_API_KEY || '',
  deepseekModel: process.env.DEEPSEEK_MODEL || 'deepseek-chat',
  ollamaUrl: process.env.OLLAMA_URL || 'http://127.0.0.1:11434',
  ollamaModel: process.env.OLLAMA_MODEL || 'qwen2.5:14b',

  tmdbApiKey: process.env.TMDB_API_KEY || '',
  omdbApiKey: process.env.OMDB_API_KEY || '',
  opensubtitlesApiKey: process.env.OPENSUBTITLES_API_KEY || '',
  subdlApiKey: process.env.SUBDL_API_KEY || '',
  torznabUrl: process.env.TORZNAB_URL || '',
  torznabApiKey: process.env.TORZNAB_API_KEY || '',

  fontFile: 'AradFD-SemiBold.ttf',
  fontSize: 58,
  outlineSize: 3.2,
  shadowSize: 1.6,
  marginV: 52,
  primaryColor: '&H00FFFFFF',
  outlineColor: '&H00000000',
  backColor: '&H78000000',
  chunkSize: 45,
  keepEnglishTrack: true,
  includeDualSubtitle: true,
  targetLang: 'fa', // fa | en | zh | ar | fr
  targetLanguages: ['fa'],
  preferredResolution: '1080p',
  translationTone: 'colloquial', // colloquial | natural | formal
  audioCompatMode: 'copy', // copy (lossless) | aac-stereo (universal TV/Windows/mobile)
  preferOriginalAudio: true,
  outputDir: OUTPUT_DIR,
};

let cachedSettings = null;

export function getSettings() {
  if (cachedSettings) return { ...cachedSettings };
  let fileSettings = {};
  if (fs.existsSync(SETTINGS_PATH)) {
    try {
      fileSettings = JSON.parse(fs.readFileSync(SETTINGS_PATH, 'utf8'));
    } catch {
      fileSettings = {};
    }
  }
  cachedSettings = { ...DEFAULT_SETTINGS, ...fileSettings };
  return { ...cachedSettings };
}

export function updateSettings(patch) {
  const current = getSettings();
  const next = { ...current, ...patch };
  cachedSettings = next;
  fs.writeFileSync(SETTINGS_PATH, JSON.stringify(next, null, 2), 'utf8');
  return { ...next };
}

export function getFontInfo(fontFile) {
  const settings = getSettings();
  const selected = fontFile || settings.fontFile || 'AradFD-SemiBold.ttf';
  const preset = FONT_PRESETS[selected] || FONT_PRESETS['AradFD-SemiBold.ttf'];
  const fullPath = path.join(FONTS_DIR, preset.file);
  if (fs.existsSync(fullPath)) {
    return { ...preset, path: fullPath, exists: true };
  }
  // Fallback to any ttf in fonts dir
  const available = fs.readdirSync(FONTS_DIR).filter((f) => f.toLowerCase().endsWith('.ttf'));
  if (available.length > 0) {
    const fallbackFile = available[0];
    const fbPreset = FONT_PRESETS[fallbackFile] || {
      file: fallbackFile,
      family: path.basename(fallbackFile, '.ttf'),
      label: fallbackFile,
      persianDigits: fallbackFile.includes('FD'),
    };
    return { ...fbPreset, path: path.join(FONTS_DIR, fallbackFile), exists: true };
  }
  return { ...preset, path: fullPath, exists: false };
}

export function getAvailableFonts() {
  const files = fs.existsSync(FONTS_DIR)
    ? fs.readdirSync(FONTS_DIR).filter((f) => f.toLowerCase().endsWith('.ttf'))
    : [];
  return files.map((file) => {
    const preset = FONT_PRESETS[file] || {
      file,
      family: path.basename(file, '.ttf'),
      label: file,
      persianDigits: file.includes('FD'),
    };
    return { ...preset, path: path.join(FONTS_DIR, file), exists: true };
  });
}

export const SERVER_PORT = Number(process.env.PORT || 3456);
export const SERVER_HOST = process.env.HOST || '127.0.0.1';
