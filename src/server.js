import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  FONTS_DIR,
  getAvailableFonts,
  getSettings,
  SERVER_HOST,
  SERVER_PORT,
  updateSettings,
} from './config.js';
import {
  deleteGlossaryTerm,
  deleteJob,
  getGlossary,
  getJob,
  listAllGlossaryKeys,
  listJobs,
  upsertGlossaryTerm,
} from './db.js';
import { searchMedia, resolveMediaContext } from './metadata/index.js';
import { searchReleases } from './sources/index.js';
import { inspectMedia } from './subtitles/inspector.js';
import { searchExternalSubtitles } from './subtitles/finder.js';
import { LANGUAGE_LIST } from './subtitles/languages.js';
import { finalizeJobFromAgent, jobEvents, runFolderBatch, runPipelineJob } from './orchestrator.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.resolve(__dirname, '..', 'public');

export function createApp() {
  const app = express();
  app.use(express.json({ limit: '10mb' }));
  app.use('/fonts', express.static(FONTS_DIR));
  app.use(express.static(PUBLIC_DIR));

  // Health & system info
  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      name: 'SoftSubBot',
      languages: LANGUAGE_LIST,
      fonts: getAvailableFonts(),
    });
  });

  // Supported subtitle languages (fa, en, zh, ar, fr)
  app.get('/api/languages', (_req, res) => {
    res.json({ languages: LANGUAGE_LIST });
  });

  // Search Movies, TV Series, and Anime
  app.get('/api/search', async (req, res) => {
    try {
      const q = String(req.query.q || '').trim();
      const type = String(req.query.type || 'all');
      if (!q) return res.json({ results: [] });
      const results = await searchMedia(q, type);
      res.json({ results });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // Resolve full metadata context
  app.post('/api/metadata', async (req, res) => {
    try {
      const ctx = await resolveMediaContext(req.body || {});
      res.json(ctx);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // Search releases (YTS / EZTV / Nyaa / Torznab)
  app.get('/api/releases', async (req, res) => {
    try {
      const results = await searchReleases({
        query: String(req.query.q || ''),
        mediaType: String(req.query.type || 'movie'),
        imdbId: req.query.imdbId ? String(req.query.imdbId) : null,
        season: req.query.season ? Number(req.query.season) : null,
        episode: req.query.episode ? Number(req.query.episode) : null,
        preferredResolution: req.query.res ? String(req.query.res) : null,
      });
      res.json({ releases: results });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // Inspect local video file
  app.post('/api/inspect', async (req, res) => {
    try {
      const { videoPath } = req.body || {};
      if (!videoPath) return res.status(400).json({ error: 'videoPath is required' });
      const info = await inspectMedia(videoPath);
      res.json(info);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // Search external English subtitles
  app.get('/api/subtitles/search', async (req, res) => {
    try {
      const results = await searchExternalSubtitles({
        query: String(req.query.q || ''),
        imdbId: req.query.imdbId ? String(req.query.imdbId) : null,
        mediaType: String(req.query.type || 'movie'),
        season: req.query.season ? Number(req.query.season) : null,
        episode: req.query.episode ? Number(req.query.episode) : null,
      });
      res.json({ subtitles: results });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // Jobs API
  app.get('/api/jobs', (_req, res) => {
    res.json({ jobs: listJobs(50) });
  });

  app.get('/api/jobs/:id', (req, res) => {
    const job = getJob(req.params.id);
    if (!job) return res.status(404).json({ error: 'Job not found' });
    res.json(job);
  });

  app.post('/api/jobs', (req, res) => {
    const body = req.body || {};
    if (!body.input) {
      return res.status(400).json({ error: 'input (local file path, magnet, or URL) is required' });
    }
    // Run asynchronously so UI gets immediate response and tracks progress over SSE
    const promise = runPipelineJob(body);
    promise.catch(() => {});
    setTimeout(() => {
      const latest = listJobs(1)[0];
      res.status(202).json({ started: true, job: latest });
    }, 150);
  });

  app.post('/api/jobs/folder', (req, res) => {
    const body = req.body || {};
    if (!body.folderPath) {
      return res.status(400).json({ error: 'folderPath is required' });
    }
    runFolderBatch(body).catch(() => {});
    res.status(202).json({ started: true, folderPath: body.folderPath });
  });

  app.post('/api/jobs/:id/finalize-agent', async (req, res) => {
    try {
      const job = await finalizeJobFromAgent(req.params.id, req.body || {});
      res.json(job);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.delete('/api/jobs/:id', (req, res) => {
    deleteJob(req.params.id);
    res.json({ deleted: true });
  });

  // Download generated subtitle file
  app.get('/api/jobs/:id/download-sub', (req, res) => {
    const job = getJob(req.params.id);
    if (!job?.faSubPath || !fs.existsSync(job.faSubPath)) {
      return res.status(404).json({ error: 'Persian subtitle file not found' });
    }
    res.download(job.faSubPath);
  });

  // SSE stream for live job updates
  app.get('/api/events', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    const onJob = (job) => {
      res.write(`data: ${JSON.stringify(job)}\n\n`);
    };
    jobEvents.on('job', onJob);
    req.on('close', () => {
      jobEvents.off('job', onJob);
    });
  });

  // Glossary API
  app.get('/api/glossary', (req, res) => {
    const mediaKey = req.query.mediaKey ? String(req.query.mediaKey) : null;
    if (mediaKey) {
      return res.json({ mediaKey, terms: getGlossary(mediaKey) });
    }
    res.json({ keys: listAllGlossaryKeys() });
  });

  app.post('/api/glossary', (req, res) => {
    const { mediaKey, sourceTerm, targetTerm, category, notes } = req.body || {};
    if (!mediaKey || !sourceTerm || !targetTerm) {
      return res.status(400).json({ error: 'mediaKey, sourceTerm, and targetTerm are required' });
    }
    upsertGlossaryTerm(mediaKey, sourceTerm, targetTerm, category || 'term', notes || '');
    res.json({ ok: true, terms: getGlossary(mediaKey) });
  });

  app.delete('/api/glossary/:id', (req, res) => {
    deleteGlossaryTerm(Number(req.params.id));
    res.json({ deleted: true });
  });

  // Settings API
  app.get('/api/settings', (_req, res) => {
    res.json({
      settings: getSettings(),
      fonts: getAvailableFonts(),
      languages: LANGUAGE_LIST,
    });
  });

  app.put('/api/settings', (req, res) => {
    const updated = updateSettings(req.body || {});
    res.json({ settings: updated });
  });

  return app;
}

export function startServer(port = SERVER_PORT, host = SERVER_HOST) {
  const app = createApp();
  const server = app.listen(port, host, () => {
    console.log(`SoftSubBot Dashboard running at http://${host}:${port}`);
  });
  return server;
}

// Run directly when executed as `node src/server.js`
if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  startServer();
}
