const YTS_TRACKERS = [
  'udp://open.demonii.com:1337/announce',
  'udp://tracker.openbittorrent.com:80',
  'udp://tracker.coppersurfer.tk:6969',
  'udp://glotorrents.pw:6969/announce',
  'udp://tracker.opentrackr.org:1337/announce',
  'udp://torrent.gresille.org:80/announce',
  'udp://p4p.arenabg.com:1337',
  'udp://tracker.leechers-paradise.org:6969',
];

function buildMagnet(hash, title) {
  const dn = encodeURIComponent(title);
  const trs = YTS_TRACKERS.map((t) => `&tr=${encodeURIComponent(t)}`).join('');
  return `magnet:?xt=urn:btih:${hash}&dn=${dn}${trs}`;
}

export async function searchYts(query, { imdbId = null, limit = 15 } = {}) {
  const term = imdbId || query;
  const endpoints = [
    `https://yts.mx/api/v2/list_movies.json?query_term=${encodeURIComponent(term)}&limit=10`,
    `https://yts.bz/api/v2/list_movies.json?query_term=${encodeURIComponent(term)}&limit=10`,
  ];

  for (const url of endpoints) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(10000) });
      if (!res.ok) continue;
      const json = await res.json();
      const movies = json?.data?.movies || [];
      const releases = [];
      for (const m of movies) {
        for (const t of m.torrents || []) {
          const title = `${m.title} (${m.year}) [${t.quality}] [${t.type || 'WEB'}] [YTS]`;
          releases.push({
            id: `yts:${t.hash}`,
            source: 'yts',
            mediaType: 'movie',
            title,
            movieTitle: m.title,
            year: m.year,
            imdbId: m.imdb_code || null,
            resolution: t.quality || '1080p',
            codec: t.video_codec || 'x264',
            size: t.size || '',
            sizeBytes: Number(t.size_bytes || 0),
            seeders: Number(t.seeds || 0),
            leechers: Number(t.peers || 0),
            magnet: buildMagnet(t.hash, title),
            torrentUrl: t.url || null,
            group: 'YTS',
          });
        }
      }
      return releases.slice(0, limit);
    } catch {
      // try next mirror
    }
  }
  return [];
}
