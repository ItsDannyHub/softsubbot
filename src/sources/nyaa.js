import { XMLParser } from 'fast-xml-parser';

const parser = new XMLParser({ ignoreAttributes: false, removeNSPrefix: true });

function parseSizeToBytes(sizeStr) {
  const m = String(sizeStr || '').match(/([\d.]+)\s*(GiB|GB|MiB|MB|KiB|KB)/i);
  if (!m) return 0;
  const val = parseFloat(m[1]);
  const unit = m[2].toLowerCase();
  if (unit.startsWith('g')) return Math.round(val * 1024 ** 3);
  if (unit.startsWith('m')) return Math.round(val * 1024 ** 2);
  return Math.round(val * 1024);
}

function detectResolution(title) {
  const m = String(title || '').match(/\b(2160p|1080p|720p|480p)\b/i);
  return m ? m[1].toLowerCase() : 'unknown';
}

function detectGroup(title) {
  const m = String(title || '').match(/^\[([^\]]+)\]/);
  return m ? m[1] : '';
}

export async function searchNyaa(query, { episode = null, limit = 20 } = {}) {
  const epStr = episode != null ? ` ${String(episode).padStart(2, '0')}` : '';
  const q = `${query}${epStr}`.trim();
  const url = `https://nyaa.si/?page=rss&q=${encodeURIComponent(q)}&c=1_2&f=0`;

  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': 'SoftSubBot/1.0' },
      signal: AbortSignal.timeout(12000),
    });
    if (!res.ok) return [];
    const xml = await res.text();
    const parsed = parser.parse(xml);
    let items = parsed?.rss?.channel?.item || [];
    if (!Array.isArray(items)) items = [items];

    return items.slice(0, limit).map((item) => {
      const title = String(item.title || '');
      const hash = String(item.infoHash || '').trim();
      const magnet = hash
        ? `magnet:?xt=urn:btih:${hash}&dn=${encodeURIComponent(title)}&tr=${encodeURIComponent('http://nyaa.tracker.wf:7777/announce')}&tr=${encodeURIComponent('udp://open.stealth.si:80/announce')}`
        : null;

      return {
        id: `nyaa:${hash || item.guid}`,
        source: 'nyaa',
        mediaType: 'anime',
        title,
        resolution: detectResolution(title),
        codec: /hevc|x265|h\.?265/i.test(title) ? 'HEVC' : 'x264',
        size: String(item.size || ''),
        sizeBytes: parseSizeToBytes(item.size),
        seeders: Number(item.seeders || 0),
        leechers: Number(item.leechers || 0),
        magnet,
        torrentUrl: item.link || null,
        group: detectGroup(title),
      };
    });
  } catch {
    return [];
  }
}
