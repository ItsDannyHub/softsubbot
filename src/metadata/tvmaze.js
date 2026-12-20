const TVMAZE_BASE = 'https://api.tvmaze.com';

function stripHtml(html) {
  return String(html || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export async function searchTvMaze(query, limit = 8) {
  const url = `${TVMAZE_BASE}/search/shows?q=${encodeURIComponent(query)}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(10000) });
  if (!res.ok) return [];
  const data = await res.json();
  return (data || []).slice(0, limit).map(({ show }) => ({
    id: `tvmaze:${show.id}`,
    tvmazeId: show.id,
    imdbId: show.externals?.imdb || null,
    title: show.name,
    originalTitle: show.name,
    mediaType: 'tv',
    year: show.premiered ? Number(show.premiered.slice(0, 4)) : null,
    genres: show.genres || [],
    synopsis: stripHtml(show.summary),
    poster: show.image?.medium || show.image?.original || null,
    rating: show.rating?.average || null,
    source: 'tvmaze',
  }));
}

export async function getTvMazeDetails(tvmazeId, { season = null, episode = null } = {}) {
  const showRes = await fetch(`${TVMAZE_BASE}/shows/${tvmazeId}?embed=cast`, {
    signal: AbortSignal.timeout(10000),
  });
  if (!showRes.ok) return null;
  const show = await showRes.json();

  const characters = (show._embedded?.cast || []).slice(0, 20).map((c) => ({
    name: c.character?.name || '',
    actor: c.person?.name || '',
  })).filter((c) => c.name);

  let episodeInfo = null;
  if (season && episode) {
    try {
      const epRes = await fetch(
        `${TVMAZE_BASE}/shows/${tvmazeId}/episodebynumber?season=${Number(season)}&number=${Number(episode)}`,
        { signal: AbortSignal.timeout(8000) }
      );
      if (epRes.ok) {
        const ep = await epRes.json();
        episodeInfo = {
          season: ep.season,
          episode: ep.number,
          title: ep.name,
          synopsis: stripHtml(ep.summary),
        };
      }
    } catch {
      // Ignore episode lookup errors
    }
  }

  return {
    id: `tvmaze:${show.id}`,
    tvmazeId: show.id,
    imdbId: show.externals?.imdb || null,
    title: show.name,
    originalTitle: show.name,
    mediaType: 'tv',
    year: show.premiered ? Number(show.premiered.slice(0, 4)) : null,
    genres: show.genres || [],
    synopsis: stripHtml(show.summary),
    poster: show.image?.original || show.image?.medium || null,
    characters,
    episodeTitle: episodeInfo?.title || null,
    episodeSynopsis: episodeInfo?.synopsis || null,
    source: 'tvmaze',
  };
}
