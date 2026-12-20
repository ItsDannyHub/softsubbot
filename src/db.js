import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import { DB_PATH } from './config.js';

let dbInstance = null;

export function getDb() {
  if (dbInstance) return dbInstance;
  const db = new DatabaseSync(DB_PATH);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS jobs (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      media_type TEXT NOT NULL DEFAULT 'movie',
      season INTEGER,
      episode INTEGER,
      status TEXT NOT NULL DEFAULT 'queued',
      stage TEXT NOT NULL DEFAULT 'init',
      progress INTEGER NOT NULL DEFAULT 0,
      provider TEXT NOT NULL DEFAULT 'agent',
      source_url TEXT,
      video_path TEXT,
      en_sub_path TEXT,
      fa_sub_path TEXT,
      output_path TEXT,
      agent_job_path TEXT,
      agent_done_path TEXT,
      metadata_json TEXT,
      logs_json TEXT DEFAULT '[]',
      error TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS glossary (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      media_key TEXT NOT NULL,
      source_term TEXT NOT NULL,
      target_term TEXT NOT NULL,
      category TEXT DEFAULT 'term',
      notes TEXT DEFAULT '',
      updated_at TEXT NOT NULL,
      UNIQUE(media_key, source_term)
    );

    CREATE TABLE IF NOT EXISTS translation_memory (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      media_key TEXT NOT NULL,
      source_hash TEXT NOT NULL,
      source_text TEXT NOT NULL,
      target_text TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(media_key, source_hash)
    );

    CREATE INDEX IF NOT EXISTS idx_glossary_media ON glossary(media_key);
    CREATE INDEX IF NOT EXISTS idx_tm_media_hash ON translation_memory(media_key, source_hash);
  `);
  dbInstance = db;
  return db;
}

export function normalizeMediaKey(title, mediaType = 'movie') {
  const clean = String(title || 'untitled')
    .toLowerCase()
    .replace(/[^a-z0-9\u0600-\u06ff]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `${mediaType}:${clean || 'untitled'}`;
}

function nowIso() {
  return new Date().toISOString();
}

export function createJob({
  title,
  mediaType = 'movie',
  season = null,
  episode = null,
  provider = 'agent',
  sourceUrl = null,
  videoPath = null,
  metadata = null,
}) {
  const db = getDb();
  const id = crypto.randomBytes(5).toString('hex');
  const ts = nowIso();
  db.prepare(`
    INSERT INTO jobs (
      id, title, media_type, season, episode, status, stage, progress,
      provider, source_url, video_path, metadata_json, logs_json, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, 'queued', 'init', 0, ?, ?, ?, ?, '[]', ?, ?)
  `).run(
    id,
    title,
    mediaType,
    season,
    episode,
    provider,
    sourceUrl,
    videoPath,
    metadata ? JSON.stringify(metadata) : null,
    ts,
    ts
  );
  return getJob(id);
}

export function getJob(id) {
  const db = getDb();
  const row = db.prepare('SELECT * FROM jobs WHERE id = ?').get(id);
  return row ? hydrateJob(row) : null;
}

export function listJobs(limit = 50) {
  const db = getDb();
  const rows = db.prepare('SELECT * FROM jobs ORDER BY created_at DESC LIMIT ?').all(limit);
  return rows.map(hydrateJob);
}

export function updateJob(id, patch) {
  const db = getDb();
  const allowed = {
    title: 'title',
    mediaType: 'media_type',
    season: 'season',
    episode: 'episode',
    status: 'status',
    stage: 'stage',
    progress: 'progress',
    provider: 'provider',
    sourceUrl: 'source_url',
    videoPath: 'video_path',
    enSubPath: 'en_sub_path',
    faSubPath: 'fa_sub_path',
    outputPath: 'output_path',
    agentJobPath: 'agent_job_path',
    agentDonePath: 'agent_done_path',
    error: 'error',
  };
  const sets = [];
  const values = [];
  for (const [k, col] of Object.entries(allowed)) {
    if (patch[k] !== undefined) {
      sets.push(`${col} = ?`);
      values.push(patch[k]);
    }
  }
  if (patch.metadata !== undefined) {
    sets.push('metadata_json = ?');
    values.push(patch.metadata ? JSON.stringify(patch.metadata) : null);
  }
  if (patch.logMessage) {
    const existing = getJob(id);
    const logs = existing?.logs || [];
    logs.push({ time: nowIso(), message: patch.logMessage });
    sets.push('logs_json = ?');
    values.push(JSON.stringify(logs.slice(-150)));
  }
  sets.push('updated_at = ?');
  values.push(nowIso());
  values.push(id);
  db.prepare(`UPDATE jobs SET ${sets.join(', ')} WHERE id = ?`).run(...values);
  return getJob(id);
}

export function deleteJob(id) {
  const db = getDb();
  db.prepare('DELETE FROM jobs WHERE id = ?').run(id);
}

function hydrateJob(row) {
  return {
    id: row.id,
    title: row.title,
    mediaType: row.media_type,
    season: row.season,
    episode: row.episode,
    status: row.status,
    stage: row.stage,
    progress: row.progress,
    provider: row.provider,
    sourceUrl: row.source_url,
    videoPath: row.video_path,
    enSubPath: row.en_sub_path,
    faSubPath: row.fa_sub_path,
    outputPath: row.output_path,
    agentJobPath: row.agent_job_path,
    agentDonePath: row.agent_done_path,
    metadata: row.metadata_json ? JSON.parse(row.metadata_json) : null,
    logs: row.logs_json ? JSON.parse(row.logs_json) : [],
    error: row.error,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

// Glossary CRUD
export function getGlossary(mediaKey) {
  const db = getDb();
  return db
    .prepare('SELECT id, media_key, source_term, target_term, category, notes, updated_at FROM glossary WHERE media_key = ? ORDER BY source_term ASC')
    .all(mediaKey);
}

export function listAllGlossaryKeys() {
  const db = getDb();
  return db
    .prepare('SELECT media_key, COUNT(*) as count FROM glossary GROUP BY media_key ORDER BY media_key ASC')
    .all();
}

export function upsertGlossaryTerm(mediaKey, sourceTerm, targetTerm, category = 'term', notes = '') {
  if (!sourceTerm || !targetTerm) return;
  const db = getDb();
  db.prepare(`
    INSERT INTO glossary (media_key, source_term, target_term, category, notes, updated_at)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(media_key, source_term) DO UPDATE SET
      target_term = excluded.target_term,
      category = excluded.category,
      notes = excluded.notes,
      updated_at = excluded.updated_at
  `).run(mediaKey, sourceTerm.trim(), targetTerm.trim(), category, notes, nowIso());
}

export function upsertGlossaryBatch(mediaKey, entries = []) {
  for (const item of entries) {
    if (!item) continue;
    const src = item.source || item.source_term || item.en;
    const tgt = item.target || item.target_term || item.fa;
    if (src && tgt) {
      upsertGlossaryTerm(mediaKey, src, tgt, item.category || 'term', item.notes || '');
    }
  }
}

export function deleteGlossaryTerm(id) {
  const db = getDb();
  db.prepare('DELETE FROM glossary WHERE id = ?').run(id);
}

// Translation Memory
function hashText(text) {
  return crypto.createHash('sha1').update(String(text).trim().toLowerCase()).digest('hex');
}

export function lookupTranslationMemory(mediaKey, sourceText) {
  const db = getDb();
  const row = db
    .prepare('SELECT target_text FROM translation_memory WHERE media_key = ? AND source_hash = ?')
    .get(mediaKey, hashText(sourceText));
  return row ? row.target_text : null;
}

export function saveTranslationMemory(mediaKey, sourceText, targetText) {
  if (!sourceText || !targetText) return;
  const db = getDb();
  db.prepare(`
    INSERT INTO translation_memory (media_key, source_hash, source_text, target_text, updated_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(media_key, source_hash) DO UPDATE SET
      target_text = excluded.target_text,
      updated_at = excluded.updated_at
  `).run(mediaKey, hashText(sourceText), sourceText.trim(), targetText.trim(), nowIso());
}
