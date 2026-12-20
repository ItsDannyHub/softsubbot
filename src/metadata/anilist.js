const ANILIST_URL = 'https://graphql.anilist.co';

function stripHtml(html) {
  return String(html || '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/\s+\n/g, '\n')
    .trim();
}

export async function searchAniList(query, limit = 8) {
  const gql = `
    query ($search: String, $perPage: Int) {
      Page(page: 1, perPage: $perPage) {
        media(search: $search, type: ANIME, sort: POPULARITY_DESC) {
          id
          title { romaji english native }
          seasonYear
          episodes
          genres
          description(asHtml: false)
          coverImage { large medium }
          averageScore
        }
      }
    }
  `;

  try {
    const res = await fetch(ANILIST_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ query: gql, variables: { search: query, perPage: limit } }),
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) return [];
    const json = await res.json();
    return (json?.data?.Page?.media || []).map((m) => ({
      id: `anilist:${m.id}`,
      anilistId: m.id,
      imdbId: null,
      title: m.title.english || m.title.romaji || m.title.native,
      originalTitle: m.title.romaji || m.title.native || m.title.english,
      mediaType: 'anime',
      year: m.seasonYear || null,
      episodes: m.episodes || null,
      genres: m.genres || [],
      synopsis: stripHtml(m.description),
      poster: m.coverImage?.large || m.coverImage?.medium || null,
      rating: m.averageScore ? m.averageScore / 10 : null,
      source: 'anilist',
    }));
  } catch {
    return [];
  }
}

export async function getAniListDetails(anilistId) {
  const gql = `
    query ($id: Int) {
      Media(id: $id, type: ANIME) {
        id
        title { romaji english native }
        seasonYear
        episodes
        genres
        description(asHtml: false)
        coverImage { large }
        characters(perPage: 20, sort: [ROLE, RELEVANCE]) {
          edges {
            role
            node { name { full native } }
          }
        }
      }
    }
  `;
  try {
    const res = await fetch(ANILIST_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ query: gql, variables: { id: Number(anilistId) } }),
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) return null;
    const json = await res.json();
    const m = json?.data?.Media;
    if (!m) return null;
    return {
      id: `anilist:${m.id}`,
      anilistId: m.id,
      imdbId: null,
      title: m.title.english || m.title.romaji || m.title.native,
      originalTitle: m.title.romaji || m.title.native || m.title.english,
      mediaType: 'anime',
      year: m.seasonYear || null,
      episodes: m.episodes || null,
      genres: m.genres || [],
      synopsis: stripHtml(m.description),
      poster: m.coverImage?.large || null,
      characters: (m.characters?.edges || []).map((e) => ({
        name: e.node?.name?.full || '',
        native: e.node?.name?.native || '',
        role: e.role || '',
      })).filter((c) => c.name),
      source: 'anilist',
    };
  } catch {
    return null;
  }
}
