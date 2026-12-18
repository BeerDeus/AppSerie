// Client TMDB minimal, utilisable dans le navigateur ET dans Node (scripts/refresh.mjs).

const BASE = "https://api.themoviedb.org/3";
export const IMG = "https://image.tmdb.org/t/p/";

export function img(path, size = "w342") {
  return path ? `${IMG}${size}${path}` : "";
}

export function createTmdb(apiKey, { lang = "fr-FR", region = "FR" } = {}) {
  if (!apiKey) throw new Error("TMDB_API_KEY manquante");
  const isBearer = apiKey.startsWith("eyJ");

  async function get(path, params = {}, attempt = 0) {
    const url = new URL(BASE + path);
    const all = { language: lang, ...params };
    if (!isBearer) all.api_key = apiKey;
    for (const [k, v] of Object.entries(all)) {
      if (v !== undefined && v !== null && v !== "") url.searchParams.set(k, v);
    }
    const res = await fetch(url, {
      headers: isBearer ? { Authorization: `Bearer ${apiKey}`, accept: "application/json" } : { accept: "application/json" },
    });
    if (res.status === 429 && attempt < 3) {
      const wait = Number(res.headers.get("retry-after") || 1) * 1000;
      await new Promise((r) => setTimeout(r, wait));
      return get(path, params, attempt + 1);
    }
    if (!res.ok) throw new Error(`TMDB ${res.status} sur ${path}`);
    return res.json();
  }

  const tv = (id) => get(`/tv/${id}`, { append_to_response: "watch/providers" });
  const movie = (id) => get(`/movie/${id}`, { append_to_response: "watch/providers,release_dates" });

  return {
    get,
    tv,
    movie,
    details: (type, id) => (type === "tv" ? tv(id) : movie(id)),
    region,
    search: (query, page = 1) =>
      get("/search/multi", { query, page, include_adult: false, region }).then((r) => ({
        ...r,
        results: r.results.filter((x) => x.media_type === "tv" || x.media_type === "movie"),
      })),
    trending: (window = "week") =>
      get(`/trending/all/${window}`).then((r) => r.results.filter((x) => x.media_type === "tv" || x.media_type === "movie")),
  };
}
