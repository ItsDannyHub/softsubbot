import { searchTmdb, getTmdbDetails } from './tmdb.js';
import { searchTvMaze, getTvMazeDetails } from './tvmaze.js';
import { searchImdbSuggest, getOmdbDetails } from './imdbSuggest.js';
import { searchAniList, getAniListDetails } from './anilist.js';

/**
 * Unified search across Movies, TV Series, and Anime.
 * Works out of the box with zero API keys (IMDb Suggest, TVMaze, AniList),
 * and automatically enriches with TMDB / OMDb if keys are configured.
 */
export async function searchMedia(query, mediaType = 'all', limit = 12) {
  const tasks = [];

  if (mediaType === 'all' || mediaType === 'movie' || mediaType === 'tv') {
    tasks.push(searchTmdb(query, mediaType === 'anime' ? 'all' : mediaType, 8));
    tasks.push(searchImdbSuggest(query, mediaType === 'anime' ? 'all' : mediaType, 8));
  }
  if (mediaType === 'all' || mediaType === 'tv') {
    tasks.push(searchTvMaze(query, 6));
  }
  if (mediaType === 'all' || mediaType === 'anime') {
    tasks.push(searchAniList(query, 6));
  }

  const results = (await Promise.allSettled(tasks))
    .filter((r) => r.status === 'fulfilled')
    .flatMap((r) => r.value || []);

  // Deduplicate by imdbId or normalized (title + year + mediaType)
  const seen = new Map();
  for (const item of results) {
    const key = item.imdbId
      ? `imdb:${item.imdbId}`
      : `${item.mediaType}:${String(item.title || '').toLowerCase().replace(/[^a-z0-9]+/g, '')}:${item.year || ''}`;
    if (!seen.has(key)) {
      seen.set(key, item);
    } else {
      // Merge richer fields (e.g., synopsis, tvmazeId, tmdbId, imdbId, poster)
      const prev = seen.get(key);
      seen.set(key, {
        ...prev,
        imdbId: prev.imdbId || item.imdbId,
        tmdbId: prev.tmdbId || item.tmdbId,
        tvmazeId: prev.tvmazeId || item.tvmazeId,
        anilistId: prev.anilistId || item.anilistId,
        synopsis: prev.synopsis || item.synopsis,
        poster: prev.poster || item.poster,
        genres: prev.genres?.length ? prev.genres : item.genres,
      });
    }
  }

  return Array.from(seen.values()).slice(0, limit);
}

/**
 * Resolve rich translation context (synopsis, characters/cast, episode summary)
 * for any Movie, TV Series, or Anime.
 */
export async function resolveMediaContext({
  title,
  mediaType = 'movie',
  year = null,
  season = null,
  episode = null,
  imdbId = null,
  tmdbId = null,
  tvmazeId = null,
  anilistId = null,
} = {}) {
  let context = {
    title: title || 'Unknown Title',
    originalTitle: title || 'Unknown Title',
    mediaType,
    year,
    season,
    episode,
    imdbId,
    tmdbId,
    tvmazeId,
    anilistId,
    genres: [],
    synopsis: '',
    characters: [],
    episodeTitle: null,
    episodeSynopsis: null,
    poster: null,
  };

  try {
    if (mediaType === 'anime') {
      let id = anilistId;
      if (!id && title) {
        const hits = await searchAniList(title, 1);
        id = hits[0]?.anilistId;
      }
      if (id) {
        const details = await getAniListDetails(id);
        if (details) context = { ...context, ...details, season, episode };
      }
    } else if (mediaType === 'tv') {
      if (tmdbId) {
        const details = await getTmdbDetails(tmdbId, 'tv', { season, episode });
        if (details) context = { ...context, ...details, season, episode };
      }
      if (!context.characters?.length || !context.episodeSynopsis) {
        let tid = tvmazeId;
        if (!tid && title) {
          const hits = await searchTvMaze(title, 1);
          tid = hits[0]?.tvmazeId;
        }
        if (tid) {
          const tvDetails = await getTvMazeDetails(tid, { season, episode });
          if (tvDetails) {
            context = {
              ...context,
              ...tvDetails,
              imdbId: context.imdbId || tvDetails.imdbId,
              synopsis: context.synopsis || tvDetails.synopsis,
              characters: context.characters?.length ? context.characters : tvDetails.characters,
              episodeTitle: context.episodeTitle || tvDetails.episodeTitle,
              episodeSynopsis: context.episodeSynopsis || tvDetails.episodeSynopsis,
              season,
              episode,
            };
          }
        }
      }
    } else {
      // Movie
      if (tmdbId) {
        const details = await getTmdbDetails(tmdbId, 'movie');
        if (details) context = { ...context, ...details };
      }
      if (!context.synopsis) {
        const omdb = await getOmdbDetails(imdbId || title, { year });
        if (omdb) {
          context = {
            ...context,
            ...omdb,
            imdbId: context.imdbId || omdb.imdbId,
            characters: context.characters?.length ? context.characters : omdb.characters,
          };
        }
      }
      if (!context.imdbId && title) {
        const hits = await searchImdbSuggest(title, 'movie', 1);
        if (hits[0]) {
          context.imdbId = hits[0].imdbId;
          context.year = context.year || hits[0].year;
          context.poster = context.poster || hits[0].poster;
          if (!context.characters?.length && hits[0].stars?.length) {
            context.characters = hits[0].stars.map((s) => ({ name: s, actor: s }));
          }
        }
      }
    }
  } catch {
    // Graceful fallback to minimal context
  }

  return context;
}

/**
 * Parse filename like "Breaking.Bad.S01E05.1080p.WEB-DL.mkv" or "Inception.2010.1080p.BluRay.mkv"
 */
export function parseMediaFilename(filename) {
  const base = String(filename || '')
    .replace(/^.*[\\/]/, '')
    .replace(/\.[^.]+$/, '');

  // Check TV SxxExx pattern
  const tvMatch = base.match(/^(.*?)[.\s_-]+[Ss](\d{1,2})[Ee](\d{1,3})/);
  if (tvMatch) {
    return {
      title: tvMatch[1].replace(/[._]+/g, ' ').trim(),
      mediaType: 'tv',
      season: Number(tvMatch[2]),
      episode: Number(tvMatch[3]),
      year: null,
    };
  }

  // Check Anime "[Group] Title - 07 [1080p]" pattern
  const animeMatch = base.match(/^\[[^\]]+\]\s*(.+?)\s*-\s*(\d{1,4})(?:\s|\[|$)/);
  if (animeMatch) {
    return {
      title: animeMatch[1].replace(/[._]+/g, ' ').trim(),
      mediaType: 'anime',
      season: 1,
      episode: Number(animeMatch[2]),
      year: null,
    };
  }

  // Check Movie "Title.2010.1080p..." pattern
  const movieMatch = base.match(/^(.*?)[.\s(_-]+(19\d{2}|20\d{2})\b/);
  if (movieMatch) {
    return {
      title: movieMatch[1].replace(/[._]+/g, ' ').trim(),
      mediaType: 'movie',
      season: null,
      episode: null,
      year: Number(movieMatch[2]),
    };
  }

  return {
    title: base.replace(/[._]+/g, ' ').trim(),
    mediaType: 'movie',
    season: null,
    episode: null,
    year: null,
  };
}
