import { XMLParser } from 'fast-xml-parser';
import { getSettings } from '../config.js';

const parser = new XMLParser({ ignoreAttributes: false, removeNSPrefix: true });

function formatBytes(bytes) {
  const n = Number(bytes || 0);
  if (!n) return '';
  if (n >= 1024 ** 3) return `${(n / 1024 ** 3).toFixed(2)} GB`;
  return `${(n / 1024 ** 2).toFixed(1)} MB`;
}

function detectResolution(title) {
  const m = String(title || '').match(/\b(2160p|4k|1080p|720p|480p)\b/i);
  return m ? m[1].toLowerCase().replace('4k', '2160p') : 'unknown';
}

/**
 * Universal Torznab / Jackett / Prowlarr search for ANY Movie, TV Series, or Anime.
 */
export async function searchTorznab(query, { mediaType = 'all', season = null, episode = null, imdbId = null, limit = 25 } = {}) {
  const { torznabUrl, torznabApiKey } = getSettings();
  if (!torznabUrl || !torznabApiKey) return [];

  const params = new URLSearchParams({ apikey: torznabApiKey });
  if (mediaType === 'tv') {
    params.set('t', 'tvsearch');
    if (season != null) params.set('season', String(season));
    if (episode != null) params.set('ep', String(episode));
    if (imdbId) params.set('imdbid', imdbId);
    else params.set('q', query);
  } else if (mediaType === 'movie') {
    params.set('t', 'movie');
    if (imdbId) params.set('imdbid', imdbId);
    else params.set('q', query);
  } else {
    params.set('t', 'search');
    params.set('q', query);
  }

  const sep = torznabUrl.includes('?') ? '&' : '?';
  const url = `${torznabUrl}${sep}${params}`;

  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(12000) });
    if (!res.ok) return [];
    const xml = await res.text();
    const parsed = parser.parse(xml);
    let items = parsed?.rss?.channel?.item || [];
    if (!Array.isArray(items)) items = [items];

    return items.slice(0, limit).map((item) => {
      const attrs = {};
      const attrList = Array.isArray(item.attr) ? item.attr : item.attr ? [item.attr] : [];
      for (const a of attrList) {
        if (a?.['@_name']) attrs[a['@_name']] = a['@_value'];
      }
      const title = String(item.title || '');
      const sizeBytes = Number(item.size || attrs.size || 0);
      const magnet = attrs.magneturl || (String(item.link || '').startsWith('magnet:') ? item.link : null);

      return {
        id: `torznab:${attrs.infohash || item.guid}`,
        source: 'torznab',
        mediaType,
        title,
        resolution: detectResolution(title),
        codec: /hevc|x265|h\.?265/i.test(title) ? 'HEVC' : 'x264',
        size: formatBytes(sizeBytes),
        sizeBytes,
        seeders: Number(attrs.seeders || 0),
        leechers: Number(attrs.peers || 0),
        magnet,
        torrentUrl: !magnet ? item.link : null,
        group: '',
      };
    });
  } catch {
    return [];
  }
}
