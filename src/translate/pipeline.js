import { getSettings } from '../config.js';
import {
  getGlossary,
  lookupTranslationMemory,
  normalizeMediaKey,
  saveTranslationMemory,
  upsertGlossaryBatch,
} from '../db.js';
import { normalizeLanguageCode } from '../subtitles/languages.js';
import { buildChunkUserPrompt, buildSystemPrompt } from './prompt.js';
import { translateChunkWithProvider } from './providers.js';

export async function translateParsedSubtitles(
  parsed,
  {
    metadata = {},
    provider = null,
    targetLang = 'fa',
    chunkSize = null,
    onProgress = null,
  } = {}
) {
  const settings = getSettings();
  const activeProvider = provider || settings.provider;
  const langCode = normalizeLanguageCode(targetLang || settings.targetLang || 'fa');
  const size = Number(chunkSize || settings.chunkSize || 45);
  const baseKey = normalizeMediaKey(metadata.title || 'untitled', metadata.mediaType || 'movie');
  // Keep legacy key for Persian ('fa') so existing glossaries/TM continue working
  const mediaKey = langCode === 'fa' ? baseKey : `${baseKey}:${langCode}`;

  const translatedMap = new Map();
  const toTranslate = [];

  // 1. Check translation memory first
  for (const ev of parsed.events) {
    const cached = lookupTranslationMemory(mediaKey, ev.plainText);
    if (cached) {
      translatedMap.set(ev.id, cached);
    } else {
      toTranslate.push(ev);
    }
  }

  const total = parsed.events.length;
  let completed = translatedMap.size;
  if (onProgress) {
    onProgress({ completed, total, percent: total ? Math.round((completed / total) * 100) : 100 });
  }

  // 2. Translate remaining lines in context-preserving chunks
  for (let i = 0; i < toTranslate.length; i += size) {
    const chunk = toTranslate.slice(i, i + size);
    const prevContext = i > 0 ? toTranslate.slice(Math.max(0, i - 4), i) : [];
    const glossary = getGlossary(mediaKey);

    const systemPrompt = buildSystemPrompt({
      metadata,
      glossary,
      tone: settings.translationTone,
      targetLang: langCode,
    });
    const userPrompt = buildChunkUserPrompt(chunk, prevContext, langCode);

    let result = null;
    let lastErr = null;
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        result = await translateChunkWithProvider({
          provider: activeProvider,
          systemPrompt,
          userPrompt,
          chunkEvents: chunk,
          targetLang: langCode,
        });
        break;
      } catch (err) {
        lastErr = err;
        await new Promise((r) => setTimeout(r, attempt * 1500));
      }
    }
    if (!result) throw lastErr;

    const mapObj = result.translations || {};
    for (const ev of chunk) {
      const tr = mapObj[String(ev.id)] ?? mapObj[ev.id];
      if (tr && String(tr).trim()) {
        translatedMap.set(ev.id, String(tr).trim());
        saveTranslationMemory(mediaKey, ev.plainText, String(tr).trim());
      } else {
        translatedMap.set(ev.id, ev.plainText);
      }
    }

    if (Array.isArray(result.new_glossary) && result.new_glossary.length > 0) {
      upsertGlossaryBatch(mediaKey, result.new_glossary);
    }

    completed = Math.min(total, translatedMap.size);
    if (onProgress) {
      onProgress({ completed, total, percent: total ? Math.round((completed / total) * 100) : 100 });
    }
  }

  return translatedMap;
}
