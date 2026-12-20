import { getSettings } from '../config.js';

export async function searchImdbSuggest(query, mediaType = 'all', limit = 10) {
  const clean = String(query || '').trim();
  if (!clean) return [];
  const firstChar = clean[0].toLowerCase().replace(/[^a-z0-9]/, '_');
  const url = `https://v3.sg.media-imdb.com/suggestion/${firstChar}/${encodeURIComponent(clean)}.json`;

  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0' },
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) return [];
    const data = await res.json();
    const items = (data?.d || []).filter((item) => item.id?.startsWith('tt'));

    const mapped = items
      .map((item) => {
        const qid = (item.qid || '').toLowerCase();
        const isTv = qid.includes('tv') || qid.includes('series') || qid.includes('mini');
        const type = isTv ? 'tv' : 'movie';
        return {
          id: `imdb:${item.id}`,
          imdbId: item.id,
          title: item.l,
          originalTitle: item.l,
          mediaType: type,
          year: item.y || null,
          stars: item.s ? item.s.split(',').map((s) => s.trim()) : [],
          poster: item.i?.imageUrl || null,
          synopsis: '',
          genres: [],
          source: 'imdb',
        };
      })
      .filter((item) => mediaType === 'all' || item.mediaType === mediaType);

    return mapped.slice(0, limit);
  } catch {
    return [];
  }
}

export async function getOmdbDetails(imdbIdOrTitle, { year = null } = {}) {
  const { omdbApiKey } = getSettings();
  if (!omdbApiKey) return null;
  const params = new URLSearchParams({ apikey: omdbApiKey, plot: 'full' });
  if (String(imdbIdOrTitle).startsWith('tt')) {
    params.set('i', imdbIdOrTitle);
  } else {
    params.set('t', imdbIdOrTitle);
    if (year) params.set('y', String(year));
  }
  try {
    const res = await fetch(`https://www.omdbapi.com/?${params}`, {
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) return null;
    const data = await res.json();
    if (data.Response !== 'True') return null;
    return {
      id: `imdb:${data.imdbID}`,
      imdbId: data.imdbID,
      title: data.Title,
      originalTitle: data.Title,
      mediaType: data.Type === 'series' ? 'tv' : 'movie',
      year: parseInt(data.Year, 10) || null,
      genres: data.Genre ? data.Genre.split(',').map((g) => g.trim()) : [],
      synopsis: data.Plot && data.Plot !== 'N/A' ? data.Plot : '',
      poster: data.Poster && data.Poster !== 'N/A' ? data.Poster : null,
      characters: data.Actors
        ? data.Actors.split(',').map((a) => ({ name: a.trim(), actor: a.trim() }))
        : [],
      source: 'omdb',
    };
  } catch {
    return null;
  }
}
