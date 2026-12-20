import { searchYts } from './yts.js';
import { searchEztv } from './eztv.js';
import { searchNyaa } from './nyaa.js';
import { searchKnaben } from './knaben.js';
import { searchTorznab } from './torznab.js';
import { getSettings } from '../config.js';

const TRUSTED_GROUPS = [
  'subsplease',
  'erai-raws',
  'judas',
  'ember',
  'yts',
  'yify',
  'ntb',
  'flux',
  'framestor',
  'qxr',
  'tigole',
  'psa',
  'rarbg',
  'eztv',
];

function scoreRelease(rel, preferredResolution = '1080p') {
  let score = 0;
  const titleLower = String(rel.title || '').toLowerCase();

  if (rel.resolution === preferredResolution) score += 45;
  else if (rel.resolution === '1080p') score += 35;
  else if (rel.resolution === '720p') score += 20;
  else if (rel.resolution === '2160p') score += 15;

  if (rel.seeders > 0) {
    score += Math.min(40, Math.round(Math.log10(rel.seeders + 1) * 18));
  }

  for (const g of TRUSTED_GROUPS) {
    if (titleLower.includes(g) || String(rel.group || '').toLowerCase() === g) {
      score += 20;
      break;
    }
  }

  if (/web-?dl|webrip|bluray|bdrip/i.test(titleLower)) score += 10;
  if (/cam|ts\b|hdts|telesync|hdcam/i.test(titleLower)) score -= 60;
  if (/hevc|x265|h\.?265/i.test(titleLower)) score += 5;

  return score;
}

/**
 * Search and rank releases across YTS (movies), EZTV (TV), Nyaa (anime), and Torznab (universal).
 */
export async function searchReleases({
  query,
  mediaType = 'movie',
  imdbId = null,
  season = null,
  episode = null,
  preferredResolution = null,
  limit = 20,
} = {}) {
  const settings = getSettings();
  const prefRes = preferredResolution || settings.preferredResolution || '1080p';
  const tasks = [];

  if (mediaType === 'movie') {
    tasks.push(searchYts(query, { imdbId, limit: 15 }));
    tasks.push(searchKnaben(query, { mediaType: 'movie', limit: 15 }));
    tasks.push(searchTorznab(query, { mediaType: 'movie', imdbId, limit: 15 }));
  } else if (mediaType === 'tv') {
    tasks.push(searchEztv({ imdbId, query, season, episode, limit: 20 }));
    tasks.push(searchKnaben(query, { mediaType: 'tv', season, episode, limit: 20 }));
    tasks.push(searchTorznab(query, { mediaType: 'tv', imdbId, season, episode, limit: 20 }));
  } else if (mediaType === 'anime') {
    tasks.push(searchNyaa(query, { episode, limit: 20 }));
    tasks.push(searchKnaben(query, { mediaType: 'anime', season, episode, limit: 15 }));
    tasks.push(searchTorznab(query, { mediaType: 'anime', episode, limit: 15 }));
  } else {
    tasks.push(searchYts(query, { imdbId, limit: 10 }));
    tasks.push(searchEztv({ imdbId, query, season, episode, limit: 10 }));
    tasks.push(searchNyaa(query, { episode, limit: 10 }));
    tasks.push(searchKnaben(query, { mediaType: 'all', season, episode, limit: 15 }));
    tasks.push(searchTorznab(query, { mediaType: 'all', imdbId, season, episode, limit: 10 }));
  }

  const all = (await Promise.allSettled(tasks))
    .filter((r) => r.status === 'fulfilled')
    .flatMap((r) => r.value || []);

  // Deduplicate by normalized title
  const seen = new Set();
  const deduped = [];
  for (const rel of all) {
    const key = String(rel.title || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
    if (!key || seen.has(key)) continue;
    seen.add(key);
    deduped.push(rel);
  }

  const ranked = deduped
    .map((rel) => ({ ...rel, score: scoreRelease(rel, prefRes) }))
    .sort((a, b) => b.score - a.score || b.seeders - a.seeders);

  return ranked.slice(0, limit);
}
