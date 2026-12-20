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

export async function searchEztv({ imdbId = null, query = '', season = null, episode = null, limit = 20 } = {}) {
  if (!imdbId) return [];
  const numericImdb = String(imdbId).replace(/^tt/i, '');
  const bases = [
    'https://eztvx.to/api/get-torrents',
    'https://eztv.re/api/get-torrents',
  ];

  for (const base of bases) {
    try {
      const collected = [];
      let page = 1;
      let totalCount = 0;

      while (page <= 6) {
        const url = `${base}?imdb_id=${encodeURIComponent(numericImdb)}&limit=100&page=${page}`;
        const res = await fetch(url, { signal: AbortSignal.timeout(10000) });
        if (!res.ok) break;
        const json = await res.json();
        totalCount = Number(json?.torrents_count || 0);
        const batch = json?.torrents || [];
        if (batch.length === 0) break;

        for (const t of batch) {
          if (season != null && Number(t.season) !== Number(season)) continue;
          if (episode != null && Number(t.episode) !== Number(episode)) continue;
          collected.push(t);
        }

        if (collected.length >= limit || page * 100 >= totalCount) break;
        page++;
      }

      if (collected.length > 0 || totalCount > 0) {
        return collected.slice(0, limit).map((t) => ({
          id: `eztv:${t.hash || t.id}`,
          source: 'eztv',
          mediaType: 'tv',
          title: t.title || t.filename,
          imdbId: `tt${numericImdb}`,
          season: Number(t.season) || null,
          episode: Number(t.episode) || null,
          resolution: detectResolution(t.title || t.filename),
          codec: /x265|hevc|h\.?265/i.test(t.title) ? 'HEVC' : 'x264',
          size: formatBytes(t.size_bytes),
          sizeBytes: Number(t.size_bytes || 0),
          seeders: Number(t.seeds || 0),
          leechers: Number(t.peers || 0),
          magnet: t.magnet_url,
          torrentUrl: t.torrent_url || null,
          group: 'EZTV',
        }));
      }
    } catch {
      // try next mirror
    }
  }
  return [];
}
