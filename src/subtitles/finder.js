import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { getSettings } from '../config.js';

function sanitizeName(name) {
  return String(name || 'subtitle')
    .replace(/[<>:"/\\|?*]+/g, '_')
    .slice(0, 100);
}

/**
 * 1. Stremio OpenSubtitles v3 (Free, zero API key, huge coverage for Movies, TV Series & Anime via IMDb ID)
 */
async function searchOpenSubtitlesV3({ imdbId, mediaType = 'movie', season = null, episode = null }) {
  if (!imdbId) return [];
  const isSeries = mediaType === 'tv' || mediaType === 'anime' || (season != null && episode != null);
  const endpoint = isSeries
    ? `https://opensubtitles-v3.strem.io/subtitles/series/${encodeURIComponent(imdbId)}:${Number(season || 1)}:${Number(episode || 1)}.json`
    : `https://opensubtitles-v3.strem.io/subtitles/movie/${encodeURIComponent(imdbId)}.json`;

  try {
    const res = await fetch(endpoint, {
      headers: { 'User-Agent': 'SoftSubBot/1.0' },
      signal: AbortSignal.timeout(12000),
    });
    if (!res.ok) return [];
    const data = await res.json();
    const eng = (data.subtitles || []).filter((s) => ['eng', 'en'].includes((s.lang || '').toLowerCase()) && s.url);
    return eng.slice(0, 10).map((s, idx) => ({
      source: 'opensubtitles-v3',
      title: `${imdbId} English #${idx + 1} (OpenSubtitles)`,
      format: 'srt',
      url: s.url,
      isHearingImpaired: false,
      score: 96 - idx,
    }));
  } catch {
    return [];
  }
}

/**
 * 2. OpenSubtitles REST (Free, zero API key, huge catalog by IMDb ID or free-text query, gzipped SRT)
 */
async function searchOpenSubtitlesRest({ imdbId, query, season = null, episode = null }) {
  const parts = [];
  if (episode != null) parts.push(`episode-${Number(episode)}`);
  if (imdbId) parts.push(`imdbid-${String(imdbId).replace(/^tt/i, '')}`);
  else if (query) parts.push(`query-${encodeURIComponent(query.toLowerCase())}`);
  if (season != null) parts.push(`season-${Number(season)}`);
  parts.push('sublanguageid-eng');
  if (parts.length < 2) return [];

  try {
    const res = await fetch(`https://rest.opensubtitles.org/search/${parts.join('/')}`, {
      headers: { 'User-Agent': 'TemporaryUserAgent' },
      signal: AbortSignal.timeout(12000),
    });
    if (!res.ok) return [];
    const list = await res.json();
    if (!Array.isArray(list)) return [];
    const sorted = list
      .filter((s) => s.SubDownloadLink && ['srt', 'ass', 'ssa'].includes((s.SubFormat || '').toLowerCase()))
      .sort((a, b) => Number(b.SubDownloadsCnt || 0) - Number(a.SubDownloadsCnt || 0));

    return sorted.slice(0, 8).map((s, idx) => ({
      source: 'opensubtitles-rest',
      title: s.SubFileName || `OpenSubtitles #${idx + 1}`,
      format: (s.SubFormat || 'srt').toLowerCase(),
      url: s.SubDownloadLink,
      isHearingImpaired: s.SubHearingImpaired === '1',
      score: (s.SubHearingImpaired === '1' ? 84 : 93) - idx,
    }));
  } catch {
    return [];
  }
}

/**
 * 3. Wyzie Subs (Optional fallback)
 */
async function searchWyzie({ imdbId, season = null, episode = null }) {
  if (!imdbId) return [];
  const params = new URLSearchParams({ id: imdbId, language: 'en' });
  if (season != null) params.set('season', String(season));
  if (episode != null) params.set('episode', String(episode));

  try {
    const res = await fetch(`https://sub.wyzie.ru/search?${params}`, {
      headers: { 'User-Agent': 'SoftSubBot/1.0' },
      signal: AbortSignal.timeout(12000),
    });
    if (!res.ok) return [];
    const list = await res.json();
    if (!Array.isArray(list)) return [];
    return list.slice(0, 10).map((item) => ({
      source: 'wyzie',
      title: item.display || item.release || `${imdbId}.en.${item.format || 'srt'}`,
      format: (item.format || 'srt').toLowerCase(),
      url: item.url,
      isHearingImpaired: Boolean(item.isHearingImpaired),
      score: item.isHearingImpaired ? 60 : 85,
    }));
  } catch {
    return [];
  }
}

/**
 * 2. SubDL API (Movies & TV Series, uses optional SUBDL_API_KEY)
 */
async function searchSubdl({ imdbId, query, season = null, episode = null, mediaType = 'movie' }) {
  const { subdlApiKey } = getSettings();
  if (!subdlApiKey) return [];

  const params = new URLSearchParams({
    api_key: subdlApiKey,
    languages: 'EN',
    subs_per_page: '10',
  });
  if (imdbId) params.set('imdb_id', imdbId);
  else if (query) params.set('film_name', query);
  if (mediaType === 'tv') {
    params.set('type', 'tv');
    if (season != null) params.set('season_number', String(season));
    if (episode != null) params.set('episode_number', String(episode));
  } else {
    params.set('type', 'movie');
  }

  try {
    const res = await fetch(`https://api.subdl.com/api/v1/subtitles?${params}`, {
      signal: AbortSignal.timeout(12000),
    });
    if (!res.ok) return [];
    const data = await res.json();
    return (data.subtitles || []).slice(0, 10).map((s) => ({
      source: 'subdl',
      title: s.release_name || s.name || 'SubDL English',
      format: 'zip',
      url: `https://dl.subdl.com${s.url}`,
      isHearingImpaired: Boolean(s.hi),
      score: s.hi ? 70 : 90,
    }));
  } catch {
    return [];
  }
}

/**
 * 3. OpenSubtitles REST API (Movies & TV Series, uses optional OPENSUBTITLES_API_KEY)
 */
async function searchOpenSubtitles({ imdbId, query, season = null, episode = null }) {
  const { opensubtitlesApiKey } = getSettings();
  if (!opensubtitlesApiKey) return [];

  const params = new URLSearchParams({ languages: 'en' });
  if (imdbId) params.set('imdb_id', imdbId.replace(/^tt/i, ''));
  else if (query) params.set('query', query);
  if (season != null) params.set('season_number', String(season));
  if (episode != null) params.set('episode_number', String(episode));

  try {
    const res = await fetch(`https://api.opensubtitles.com/api/v1/subtitles?${params}`, {
      headers: {
        'Api-Key': opensubtitlesApiKey,
        'User-Agent': 'SoftSubBot v1.0',
      },
      signal: AbortSignal.timeout(12000),
    });
    if (!res.ok) return [];
    const data = await res.json();
    return (data.data || [])
      .filter((item) => item.attributes?.files?.[0]?.file_id)
      .slice(0, 10)
      .map((item) => ({
        source: 'opensubtitles',
        title: item.attributes.release || 'OpenSubtitles English',
        format: 'srt',
        fileId: item.attributes.files[0].file_id,
        isHearingImpaired: Boolean(item.attributes.hearing_impaired),
        score: item.attributes.hearing_impaired ? 72 : 95,
      }));
  } catch {
    return [];
  }
}

/**
 * 4. AnimTosho JSON API (Free, zero API key, best for Anime .ass/.srt)
 */
async function searchAnimTosho({ query, episode = null }) {
  if (!query) return [];
  const ep = episode != null ? ` ${String(episode).padStart(2, '0')}` : '';
  const url = `https://feed.animetosho.org/json?q=${encodeURIComponent(`${query}${ep}`.trim())}`;

  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(12000) });
    if (!res.ok) return [];
    const items = await res.json();
    if (!Array.isArray(items)) return [];

    const results = [];
    for (const item of items.slice(0, 8)) {
      if (!item.id) continue;
      // Fetch attachments for this entry
      try {
        const detailRes = await fetch(`https://feed.animetosho.org/json?show=torrent&id=${item.id}`, {
          signal: AbortSignal.timeout(8000),
        });
        if (!detailRes.ok) continue;
        const detail = await detailRes.json();
        const files = detail.files || [];
        for (const f of files) {
          for (const att of f.attachments || []) {
            if (att.type === 'subtitle' && att.url) {
              const fname = (att.filename || '').toLowerCase();
              const isEng = !fname || /eng|en\b|english/i.test(fname) || !/ara|spa|fre|ger|por|rus|ita/i.test(fname);
              if (!isEng) continue;
              const fmt = fname.includes('.ass') ? 'ass' : 'srt';
              results.push({
                source: 'animetosho',
                title: `${item.title} (${att.filename || fmt})`,
                format: fmt,
                url: att.url,
                isGzip: att.url.endsWith('.gz') || att.url.endsWith('.xz'),
                score: fmt === 'ass' ? 92 : 82,
              });
            }
          }
        }
        if (results.length >= 5) break;
      } catch {
        // continue
      }
    }
    return results;
  } catch {
    return [];
  }
}

export async function searchExternalSubtitles({
  query = '',
  imdbId = null,
  mediaType = 'movie',
  season = null,
  episode = null,
} = {}) {
  const tasks = [
    searchOpenSubtitlesV3({ imdbId, mediaType, season, episode }),
    searchOpenSubtitlesRest({ imdbId, query, season, episode }),
    searchWyzie({ imdbId, season, episode }),
    searchSubdl({ imdbId, query, season, episode, mediaType }),
    searchOpenSubtitles({ imdbId, query, season, episode }),
  ];
  if (mediaType === 'anime') {
    tasks.push(searchAnimTosho({ query, episode }));
  }

  const results = (await Promise.allSettled(tasks))
    .filter((r) => r.status === 'fulfilled')
    .flatMap((r) => r.value || [])
    .sort((a, b) => (b.score || 0) - (a.score || 0));

  return results;
}

export async function downloadExternalSubtitle(candidate, outputDir, baseName = 'subtitle') {
  fs.mkdirSync(outputDir, { recursive: true });
  let downloadUrl = candidate.url;

  if (candidate.source === 'opensubtitles' && candidate.fileId) {
    const { opensubtitlesApiKey } = getSettings();
    const res = await fetch('https://api.opensubtitles.com/api/v1/download', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Api-Key': opensubtitlesApiKey,
        'User-Agent': 'SoftSubBot v1.0',
      },
      body: JSON.stringify({ file_id: candidate.fileId }),
      signal: AbortSignal.timeout(12000),
    });
    if (!res.ok) throw new Error(`OpenSubtitles download API error: ${res.status}`);
    const data = await res.json();
    downloadUrl = data.link;
  }

  if (!downloadUrl) throw new Error('No subtitle download URL available');

  const res = await fetch(downloadUrl, {
    headers: { 'User-Agent': 'SoftSubBot/1.0' },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`Subtitle fetch failed: HTTP ${res.status}`);

  const rawBuf = Buffer.from(await res.arrayBuffer());
  let contentBuf = rawBuf;

  // Handle gzip-compressed subtitles (.ass.gz / .srt.gz)
  if (rawBuf.length >= 2 && rawBuf[0] === 0x1f && rawBuf[1] === 0x8b) {
    contentBuf = zlib.gunzipSync(rawBuf);
  }

  // Handle zip archives (e.g., SubDL) via PowerShell Expand-Archive on Windows
  if (rawBuf.length >= 2 && rawBuf[0] === 0x50 && rawBuf[1] === 0x4b) {
    const { execFileSync } = await import('node:child_process');
    const tmpZip = path.join(outputDir, `${sanitizeName(baseName)}.zip`);
    const tmpUnzip = path.join(outputDir, `${sanitizeName(baseName)}_unzip`);
    fs.writeFileSync(tmpZip, rawBuf);
    fs.mkdirSync(tmpUnzip, { recursive: true });
    if (process.platform === 'win32') {
      execFileSync('powershell', [
        '-NoProfile',
        '-Command',
        `Expand-Archive -Path '${tmpZip.replace(/'/g, "''")}' -DestinationPath '${tmpUnzip.replace(/'/g, "''")}' -Force`,
      ]);
    } else {
      execFileSync('unzip', ['-o', tmpZip, '-d', tmpUnzip]);
    }
    const subFiles = fs
      .readdirSync(tmpUnzip, { recursive: true })
      .map((f) => path.join(tmpUnzip, String(f)))
      .filter((f) => /\.(ass|ssa|srt)$/i.test(f) && fs.statSync(f).isFile());

    if (subFiles.length === 0) throw new Error('Zip archive contained no .srt/.ass files');
    const picked = subFiles.find((f) => f.toLowerCase().endsWith('.ass')) || subFiles[0];
    const ext = path.extname(picked).toLowerCase();
    const outPath = path.join(outputDir, `${sanitizeName(baseName)}.en${ext}`);
    fs.copyFileSync(picked, outPath);
    fs.rmSync(tmpZip, { force: true });
    fs.rmSync(tmpUnzip, { recursive: true, force: true });
    return outPath;
  }

  const text = contentBuf.toString('utf8');
  const isAss = text.includes('[Script Info]') || candidate.format === 'ass';
  const ext = isAss ? '.ass' : '.srt';
  const outPath = path.join(outputDir, `${sanitizeName(baseName)}.en${ext}`);
  fs.writeFileSync(outPath, text, 'utf8');
  return outPath;
}

export async function findAndDownloadEnglishSub(options, outputDir, baseName = 'subtitle') {
  const candidates = await searchExternalSubtitles(options);
  for (const cand of candidates) {
    try {
      const subPath = await downloadExternalSubtitle(cand, outputDir, baseName);
      return { subtitlePath: subPath, candidate: cand, allCandidates: candidates };
    } catch {
      // try next candidate
    }
  }
  return { subtitlePath: null, candidate: null, allCandidates: candidates };
}
