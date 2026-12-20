import { getSettings } from '../config.js';

const TMDB_BASE = 'https://api.themoviedb.org/3';
const IMG_BASE = 'https://image.tmdb.org/t/p/w500';

export async function searchTmdb(query, mediaType = 'all', limit = 10) {
  const { tmdbApiKey } = getSettings();
  if (!tmdbApiKey) return [];

  const endpoint =
    mediaType === 'movie'
      ? 'search/movie'
      : mediaType === 'tv'
        ? 'search/tv'
        : 'search/multi';

  const url = `${TMDB_BASE}/${endpoint}?api_key=${encodeURIComponent(tmdbApiKey)}&query=${encodeURIComponent(query)}&include_adult=false`;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(10000) });
    if (!res.ok) return [];
    const data = await res.json();
    return (data.results || [])
      .filter((r) => r.media_type !== 'person')
      .slice(0, limit)
      .map((r) => {
        const type = mediaType === 'movie' || mediaType === 'tv' ? mediaType : r.media_type === 'tv' ? 'tv' : 'movie';
        const date = r.release_date || r.first_air_date || '';
        return {
          id: `tmdb:${type}:${r.id}`,
          tmdbId: r.id,
          imdbId: null,
          title: r.title || r.name,
          originalTitle: r.original_title || r.original_name || r.title || r.name,
          mediaType: type,
          year: date ? Number(date.slice(0, 4)) : null,
          synopsis: r.overview || '',
          poster: r.poster_path ? `${IMG_BASE}${r.poster_path}` : null,
          rating: r.vote_average || null,
          genres: [],
          source: 'tmdb',
        };
      });
  } catch {
    return [];
  }
}

export async function getTmdbDetails(tmdbId, mediaType = 'movie', { season = null, episode = null } = {}) {
  const { tmdbApiKey } = getSettings();
  if (!tmdbApiKey) return null;

  const type = mediaType === 'tv' ? 'tv' : 'movie';
  const url = `${TMDB_BASE}/${type}/${tmdbId}?api_key=${encodeURIComponent(tmdbApiKey)}&append_to_response=credits,external_ids`;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(10000) });
    if (!res.ok) return null;
    const data = await res.json();
    const characters = (data.credits?.cast || [])
      .slice(0, 20)
      .map((c) => ({ name: c.character || c.name, actor: c.name }))
      .filter((c) => c.name);

    let episodeTitle = null;
    let episodeSynopsis = null;
    if (type === 'tv' && season && episode) {
      try {
        const epRes = await fetch(
          `${TMDB_BASE}/tv/${tmdbId}/season/${Number(season)}/episode/${Number(episode)}?api_key=${encodeURIComponent(tmdbApiKey)}`,
          { signal: AbortSignal.timeout(8000) }
        );
        if (epRes.ok) {
          const ep = await epRes.json();
          episodeTitle = ep.name || null;
          episodeSynopsis = ep.overview || null;
        }
      } catch {
        // ignore
      }
    }

    const date = data.release_date || data.first_air_date || '';
    return {
      id: `tmdb:${type}:${data.id}`,
      tmdbId: data.id,
      imdbId: data.external_ids?.imdb_id || data.imdb_id || null,
      title: data.title || data.name,
      originalTitle: data.original_title || data.original_name || data.title || data.name,
      mediaType: type,
      year: date ? Number(date.slice(0, 4)) : null,
      genres: (data.genres || []).map((g) => g.name),
      synopsis: data.overview || '',
      poster: data.poster_path ? `${IMG_BASE}${data.poster_path}` : null,
      characters,
      episodeTitle,
      episodeSynopsis,
      source: 'tmdb',
    };
  } catch {
    return null;
  }
}
