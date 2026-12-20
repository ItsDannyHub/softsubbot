import fs from 'node:fs';
import path from 'node:path';
import { getGlossary, normalizeMediaKey, saveTranslationMemory, upsertGlossaryBatch } from '../db.js';
import { buildDualAss, buildPersianAss, buildPersianSrt, parseSubtitleFile } from '../subtitles/ass.js';
import { muxSoftsubMkv } from '../muxer.js';
import { getSettings } from '../config.js';

/**
 * Prepare a clean translation_job.json file so an AI Agent (e.g. Antigravity / Claude / Gemini)
 * can translate every line accurately with full movie/series/anime context and glossary.
 */
export function prepareAgentJob({
  jobId = 'agent',
  videoPath = null,
  subtitlePath,
  metadata = {},
  workDir = null,
}) {
  if (!subtitlePath || !fs.existsSync(subtitlePath)) {
    throw new Error(`Source subtitle not found: ${subtitlePath}`);
  }

  const parsed = parseSubtitleFile(subtitlePath);
  const dir = workDir || path.dirname(subtitlePath);
  fs.mkdirSync(dir, { recursive: true });

  const mediaKey = normalizeMediaKey(metadata.title || path.basename(subtitlePath), metadata.mediaType || 'movie');
  const glossary = getGlossary(mediaKey);

  const jobJsonPath = path.join(dir, 'translation_job.json');
  const doneJsonPath = path.join(dir, 'translation_done.json');

  const payload = {
    schema: 'softsubbot-agent-job-v1',
    jobId,
    mediaKey,
    videoPath,
    subtitlePath,
    expectedOutputJson: doneJsonPath,
    totalLines: parsed.events.length,
    metadata: {
      title: metadata.title || path.basename(subtitlePath),
      originalTitle: metadata.originalTitle || metadata.title || '',
      mediaType: metadata.mediaType || 'movie',
      year: metadata.year || null,
      season: metadata.season || null,
      episode: metadata.episode || null,
      episodeTitle: metadata.episodeTitle || null,
      genres: metadata.genres || [],
      synopsis: metadata.synopsis || '',
      episodeSynopsis: metadata.episodeSynopsis || '',
      characters: metadata.characters || [],
    },
    glossary: glossary.map((g) => ({
      source: g.source_term,
      target: g.target_term,
      category: g.category,
      notes: g.notes,
    })),
    instructions: [
      'Translate EVERY line in `lines` into natural, accurate, cinematic Persian (Farsi).',
      'Respect each character’s register (formal vs. colloquial), keep names & terms consistent in `new_glossary`.',
      'Write the result to `expectedOutputJson` (translation_done.json) using format: { "translations": { "1": "...", ... }, "new_glossary": [ { "source": "...", "target": "...", "category": "character|place|term" } ] }.',
      'Then run: node src/cli.js agent-finalize "' + jobJsonPath + '"',
    ],
    lines: parsed.events.map((e) => ({
      id: e.id,
      start: e.start,
      end: e.end,
      isSign: e.isSign,
      ...(e.actor ? { speaker: e.actor } : {}),
      text: e.plainText,
    })),
  };

  fs.writeFileSync(jobJsonPath, JSON.stringify(payload, null, 2), 'utf8');
  return { jobJsonPath, doneJsonPath, totalLines: parsed.events.length, mediaKey };
}

/**
 * Ingest translation_done.json written by the AI Agent, persist glossary + TM,
 * generate the Arad-styled .fa.ass, and mux into a lossless .FA.mkv if videoPath exists.
 */
export async function finalizeAgentJob({
  jobJsonPath,
  doneJsonPath = null,
  outputDir = null,
  fontFile = null,
} = {}) {
  if (!fs.existsSync(jobJsonPath)) {
    throw new Error(`translation_job.json not found: ${jobJsonPath}`);
  }
  const jobData = JSON.parse(fs.readFileSync(jobJsonPath, 'utf8'));
  const resolvedDone = doneJsonPath || jobData.expectedOutputJson || path.join(path.dirname(jobJsonPath), 'translation_done.json');
  if (!fs.existsSync(resolvedDone)) {
    throw new Error(`translation_done.json not found: ${resolvedDone}`);
  }

  const doneData = JSON.parse(fs.readFileSync(resolvedDone, 'utf8'));
  const rawTranslations = doneData.translations || doneData;
  const parsed = parseSubtitleFile(jobData.subtitlePath);
  const mediaKey = jobData.mediaKey || normalizeMediaKey(jobData.metadata?.title, jobData.metadata?.mediaType);

  const translatedMap = new Map();
  if (Array.isArray(rawTranslations)) {
    for (const item of rawTranslations) {
      if (item && item.id != null) {
        translatedMap.set(Number(item.id), String(item.fa || item.text || item.translation || ''));
      }
    }
  } else {
    for (const [k, v] of Object.entries(rawTranslations)) {
      translatedMap.set(Number(k), String(v));
    }
  }

  // Persist glossary & translation memory
  if (Array.isArray(doneData.new_glossary) && doneData.new_glossary.length > 0) {
    upsertGlossaryBatch(mediaKey, doneData.new_glossary);
  }
  if (Array.isArray(doneData.glossary) && doneData.glossary.length > 0) {
    upsertGlossaryBatch(mediaKey, doneData.glossary);
  }
  for (const ev of parsed.events) {
    const tr = translatedMap.get(ev.id);
    if (tr) saveTranslationMemory(mediaKey, ev.plainText, tr);
  }

  const settings = getSettings();
  const outDir = outputDir || settings.outputDir;
  fs.mkdirSync(outDir, { recursive: true });

  const baseName = jobData.videoPath
    ? path.basename(jobData.videoPath, path.extname(jobData.videoPath))
    : path.basename(jobData.subtitlePath, path.extname(jobData.subtitlePath)).replace(/\.en$/i, '');

  const faAssPath = path.join(outDir, `${baseName}.fa.ass`);
  const dualAssPath = path.join(outDir, `${baseName}.dual.ass`);
  const faSrtPath = path.join(outDir, `${baseName}.fa.srt`);
  const assContent = buildPersianAss(parsed, translatedMap, {
    title: jobData.metadata?.title || baseName,
    fontFile: fontFile || settings.fontFile,
  });
  const dualContent = buildDualAss(parsed, translatedMap, {
    title: `${jobData.metadata?.title || baseName} (FA+EN)`,
    fontFile: fontFile || settings.fontFile,
  });
  const srtContent = buildPersianSrt(parsed, translatedMap, {
    fontFile: fontFile || settings.fontFile,
  });
  fs.writeFileSync(faAssPath, assContent, 'utf8');
  fs.writeFileSync(dualAssPath, dualContent, 'utf8');
  fs.writeFileSync(faSrtPath, srtContent, 'utf8');

  let muxResult = null;
  if (jobData.videoPath && fs.existsSync(jobData.videoPath)) {
    const outMkvPath = path.join(outDir, `${baseName}.FA.mkv`);
    muxResult = await muxSoftsubMkv({
      videoPath: jobData.videoPath,
      persianAssPath: faAssPath,
      dualAssPath,
      persianSrtPath: faSrtPath,
      englishSubPath: settings.keepEnglishTrack ? jobData.subtitlePath : null,
      outputPath: outMkvPath,
      fontFile: fontFile || settings.fontFile,
    });
  }

  return {
    faAssPath,
    dualAssPath,
    faSrtPath,
    outputPath: muxResult?.outputPath || null,
    verification: muxResult?.verification || null,
    translatedCount: translatedMap.size,
    totalLines: parsed.events.length,
  };
}
