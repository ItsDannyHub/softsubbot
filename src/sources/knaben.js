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

function pad2(n) {
  return String(Number(n)).padStart(2, '0');
}

/**
 * Knaben Universal Meta-Search API (aggregates 1337x, TPB, Nyaa, TGx, EZTV, YTS).
 * Great for brand-new 2025/2026 Movies, TV Series, and Anime with zero API key!
 */
export async function searchKnaben(query, { mediaType = 'all', season = null, episode = null, limit = 20 } = {}) {
  let q = String(query || '').trim();
  if (!q) return [];

  if (mediaType === 'tv' && season != null && episode != null) {
    q = `${q} S${pad2(season)}E${pad2(episode)}`;
  } else if (mediaType === 'tv' && season != null) {
    q = `${q} S${pad2(season)}`;
  } else if (mediaType === 'anime' && episode != null) {
    q = `${q} ${pad2(episode)}`;
  }

  try {
    const res = await fetch('https://api.knaben.org/v1', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'User-Agent': 'SoftSubBot/1.0' },
      body: JSON.stringify({
        query: q,
        size: limit,
        order_by: 'seeders',
        order_direction: 'desc',
        hide_unsafe: true,
      }),
      signal: AbortSignal.timeout(9000),
    });
    if (!res.ok) return [];
    const data = await res.json();
    const hits = data?.hits || [];

    return hits
      .filter((h) => h.magnetUrl || h.hash || h.link)
      .map((h) => {
        const title = String(h.title || '');
        const hash = h.hash || '';
        const magnet =
          h.magnetUrl ||
          (hash
            ? `magnet:?xt=urn:btih:${hash}&dn=${encodeURIComponent(title)}&tr=${encodeURIComponent('udp://tracker.opentrackr.org:1337/announce')}&tr=${encodeURIComponent('udp://open.stealth.si:80/announce')}`
            : null);

        return {
          id: `knaben:${hash || h.id || title.slice(0, 24)}`,
          source: `knaben:${h.tracker || 'meta'}`,
          mediaType,
          title,
          resolution: detectResolution(title),
          codec: /hevc|x265|h\.?265/i.test(title) ? 'HEVC' : 'x264',
          size: formatBytes(h.bytes),
          sizeBytes: Number(h.bytes || 0),
          seeders: Number(h.seeders || 0),
          leechers: Number(h.peers || 0),
          magnet,
          torrentUrl: h.link || null,
          group: h.tracker || '',
        };
      });
  } catch {
    return [];
  }
}
