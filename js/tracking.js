// Logique de suivi PURE (sans Firebase, sans DOM).
// Partagée entre l'app (navigateur) et le job planifié (scripts/refresh.mjs).

export const TV_STATUS = {
  watchlist: "À voir",
  watching: "En cours",
  seen: "À jour",
  dropped: "Abandonnée",
};

export const MOVIE_STATUS = {
  watchlist: "À voir",
  seen: "Vu",
  dropped: "Abandonné",
};

export const STATE_LABEL = {
  available: "Nouvelle saison dispo",
  announced: "Prochaine saison annoncée",
  waiting: "En attente d'annonce",
  ended: "Série terminée",
  upcoming: "Pas encore sorti",
  released: "Sorti",
};

export function todayISO(d = new Date()) {
  return d.toISOString().slice(0, 10);
}

export function addDays(iso, n) {
  const d = new Date(iso + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return todayISO(d);
}

export function daysBetween(fromISO, toISO) {
  return Math.round((Date.parse(toISO + "T00:00:00Z") - Date.parse(fromISO + "T00:00:00Z")) / 86400000);
}

/** Nombre de saisons déjà (au moins partiellement) diffusées. */
export function airedSeasonsCount(show, now = todayISO()) {
  const seasons = (show.seasons || []).filter((s) => s.season_number > 0);
  let n = 0;
  for (const s of seasons) if (s.air_date && s.air_date <= now) n = Math.max(n, s.season_number);
  const last = show.last_episode_to_air;
  if (last && last.air_date && last.air_date <= now) n = Math.max(n, last.season_number || 0);
  return n;
}

/**
 * Calcule l'état de suivi d'une série à partir des données TMDB /tv/{id}
 * et du nombre de saisons entièrement vues.
 * state :
 *  - available : la saison suivante (seasonsWatched + 1) est sortie (ou en cours de diffusion)
 *  - announced : la saison suivante existe chez TMDB (avec ou sans date)
 *  - waiting   : rien d'annoncé, série toujours en cours
 *  - ended     : série terminée / annulée et tout est vu
 */
export function computeTvTracking(show, seasonsWatched = 0, now = todayISO()) {
  const seasons = (show.seasons || []).filter((s) => s.season_number > 0).sort((a, b) => a.season_number - b.season_number);
  const aired = airedSeasonsCount(show, now);
  const next = show.next_episode_to_air;
  const target = (seasonsWatched || 0) + 1;
  const ended = ["Ended", "Canceled"].includes(show.status);

  let state;
  let nextSeason = null;
  let nextAirDate = null;
  let airing = false;

  if (target <= aired) {
    state = "available";
    nextSeason = target;
    const s = seasons.find((x) => x.season_number === target);
    nextAirDate = s?.air_date || null;
    airing = !!(next && next.season_number === target);
  } else {
    const upcoming = seasons.find((x) => x.season_number === target);
    if (next && next.season_number >= target && next.air_date) {
      state = "announced";
      nextSeason = next.season_number;
      nextAirDate = next.air_date;
    } else if (upcoming && !ended) {
      state = "announced";
      nextSeason = target;
      nextAirDate = upcoming.air_date && upcoming.air_date > now ? upcoming.air_date : null;
    } else if (ended) {
      state = "ended";
    } else {
      state = "waiting";
    }
  }

  return {
    state,
    nextSeason,
    nextAirDate,
    airing,
    airedSeasons: aired,
    totalSeasons: show.number_of_seasons || seasons.length || 0,
    tmdbStatus: show.status || null,
    lastAirDate: show.last_air_date || null,
    checkedAt: new Date().toISOString(),
  };
}

/** Date de sortie FR (cinéma/limitée) si dispo, sinon date principale TMDB. */
export function movieReleaseDate(movie, region = "FR") {
  const r = movie.release_dates?.results?.find((x) => x.iso_3166_1 === region);
  const dates = (r?.release_dates || [])
    .filter((d) => [2, 3].includes(d.type))
    .map((d) => d.release_date?.slice(0, 10))
    .filter(Boolean)
    .sort();
  return dates[0] || movie.release_date || null;
}

export function computeMovieTracking(movie, now = todayISO()) {
  const releaseDate = movieReleaseDate(movie);
  return {
    state: releaseDate && releaseDate > now ? "upcoming" : "released",
    nextAirDate: releaseDate,
    checkedAt: new Date().toISOString(),
  };
}

/** Faut-il suivre ce titre (appels TMDB + notifs) ? */
export function isTracked(item) {
  if (item.type === "tv") return item.status === "watching" || item.status === "seen";
  if (item.type === "movie") return item.status === "watchlist";
  return false;
}

/**
 * Clés d'événements "notifiables" pour un titre suivi.
 * Le job compare avec item.notified (déjà envoyées) pour ne jamais envoyer 2 fois.
 */
export function eventKeys(item, tracking, now = todayISO()) {
  const keys = [];
  const t = tracking;
  if (!t) return keys;
  if (item.type === "tv") {
    if (t.state === "announced" && t.nextAirDate) {
      keys.push({ key: `announced:S${t.nextSeason}:${t.nextAirDate}`, kind: "announced" });
      const d = daysBetween(now, t.nextAirDate);
      if (d >= 0 && d <= 7) keys.push({ key: `soon:S${t.nextSeason}`, kind: "soon" });
    }
    if (t.state === "announced" && !t.nextAirDate) {
      keys.push({ key: `renewed:S${t.nextSeason}`, kind: "renewed" });
    }
    // "Dispo" seulement si la saison est sortie récemment (évite un mail quand elle finit une saison et que la suite existe déjà).
    if (t.state === "available" && t.nextAirDate && daysBetween(t.nextAirDate, now) <= 14) {
      keys.push({ key: `available:S${t.nextSeason}`, kind: "available" });
    }
    if (t.state === "ended") keys.push({ key: "ended", kind: "ended" });
  } else if (item.type === "movie" && t.nextAirDate) {
    const d = daysBetween(now, t.nextAirDate);
    if (d >= 0 && d <= 7) keys.push({ key: `movie_soon:${t.nextAirDate}`, kind: "movie_soon" });
    if (d <= 0 && d >= -7) keys.push({ key: `movie_out:${t.nextAirDate}`, kind: "movie_out" });
  }
  return keys;
}

export function formatDateFR(iso, opts = { day: "numeric", month: "long", year: "numeric" }) {
  if (!iso) return "";
  return new Date(iso + "T12:00:00Z").toLocaleDateString("fr-FR", { timeZone: "Europe/Paris", ...opts });
}

export function relativeFR(iso, now = todayISO()) {
  if (!iso) return "";
  const d = daysBetween(now, iso);
  if (d === 0) return "aujourd'hui";
  if (d === 1) return "demain";
  if (d === -1) return "hier";
  if (d > 1 && d < 60) return `dans ${d} jours`;
  if (d < -1 && d > -60) return `il y a ${-d} jours`;
  return formatDateFR(iso);
}

/** Texte court affiché sous l'affiche / dans le mail. */
export function trackingText(item) {
  const t = item.tracking;
  if (!t) return "";
  if (item.type === "movie") {
    return t.state === "upcoming" ? `Sortie ${relativeFR(t.nextAirDate)}` : "";
  }
  switch (t.state) {
    case "available":
      return t.airing ? `Saison ${t.nextSeason} en cours de diffusion` : `Saison ${t.nextSeason} dispo`;
    case "announced":
      return t.nextAirDate ? `Saison ${t.nextSeason} : ${formatDateFR(t.nextAirDate)}` : `Saison ${t.nextSeason} confirmée, date inconnue`;
    case "waiting":
      return "Pas encore de suite annoncée";
    case "ended":
      return "Série terminée";
    default:
      return "";
  }
}
