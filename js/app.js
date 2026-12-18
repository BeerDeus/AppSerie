import { TMDB_API_KEY, TMDB_LANG, TMDB_REGION, CLIENT_REFRESH_HOURS } from "./config.js";
import { createTmdb, img } from "./tmdb.js";
import {
  TV_STATUS,
  MOVIE_STATUS,
  computeTvTracking,
  computeMovieTracking,
  airedSeasonsCount,
  isTracked,
  trackingText,
  formatDateFR,
  relativeFR,
  todayISO,
} from "./tracking.js";
import {
  login,
  logout,
  onUser,
  ensureProfile,
  watchProfile,
  updateProfile,
  watchTitles,
  addTitle,
  patchTitle,
  removeTitle,
  titleId,
} from "./firebase.js";

/* ---------- état ---------- */
const S = {
  user: null,
  profile: {},
  titles: new Map(),
  titlesLoaded: false,
  view: "suivi",
  list: { type: "all", status: "all", q: "" },
  search: { q: "", results: null, trending: null, loading: false },
  detail: null, // { type, tmdbId, data, error }
};
const tmdb = TMDB_API_KEY ? createTmdb(TMDB_API_KEY, { lang: TMDB_LANG, region: TMDB_REGION }) : null;
const cache = new Map();
let unsubs = [];

const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const ms = (ts) => (ts?.toMillis ? ts.toMillis() : 0);
const yearOf = (d) => (d ? d.slice(0, 4) : "");

/* ---------- TMDB helpers ---------- */
async function getDetails(type, id, { fresh = false } = {}) {
  const k = `${type}_${id}`;
  if (!fresh && cache.has(k)) return cache.get(k);
  const p = tmdb.details(type, id);
  cache.set(k, p);
  try {
    return await p;
  } catch (e) {
    cache.delete(k);
    throw e;
  }
}

function baseFromDetails(type, d) {
  return {
    type,
    tmdbId: d.id,
    title: d.name || d.title || "",
    originalTitle: d.original_name || d.original_title || "",
    posterPath: d.poster_path || null,
    backdropPath: d.backdrop_path || null,
    year: yearOf(d.first_air_date || d.release_date),
    genres: (d.genres || []).map((g) => g.name),
  };
}

function trackingFor(item, d) {
  return item.type === "tv" ? computeTvTracking(d, item.seasonsWatched || 0) : computeMovieTracking(d);
}

/* ---------- actions données ---------- */
const uid = () => S.user.uid;

async function addFromTmdb(type, tmdbId, status) {
  const d = await getDetails(type, tmdbId);
  const item = { ...baseFromDetails(type, d), status, rating: null, note: "" };
  if (type === "tv") item.seasonsWatched = status === "seen" ? airedSeasonsCount(d) : 0;
  item.tracking = trackingFor(item, d);
  await addTitle(uid(), item);
  toast(`Ajouté : ${item.title}`);
}

/** Change statut / saisons vues d'une série avec les règles auto. */
async function updateTv(item, changes) {
  const d = await getDetails("tv", item.tmdbId);
  const aired = airedSeasonsCount(d);
  const next = { status: item.status, seasonsWatched: item.seasonsWatched || 0, ...changes };
  if (changes.status === "seen" && next.seasonsWatched < aired) next.seasonsWatched = aired;
  if (changes.seasonsWatched !== undefined) {
    next.seasonsWatched = Math.max(0, Math.min(next.seasonsWatched, d.number_of_seasons || aired || 99));
    if (next.seasonsWatched >= aired && aired > 0 && ["watching", "watchlist"].includes(next.status)) next.status = "seen";
    else if (next.seasonsWatched < aired && next.status === "seen") next.status = "watching";
    else if (next.seasonsWatched > 0 && next.status === "watchlist") next.status = "watching";
  }
  next.tracking = computeTvTracking(d, next.seasonsWatched);
  await patchTitle(uid(), item.id, next);
  if (next.status === "seen" && item.status !== "seen") {
    toast(next.tracking.state === "ended" ? "Série terminée, bravo !" : `À jour ! ${trackingText({ ...item, ...next })}`);
  }
}

async function setStatus(item, status) {
  if (item.type === "tv") return updateTv(item, { status });
  await patchTitle(uid(), item.id, { status });
}

async function refreshItem(item) {
  const d = await getDetails(item.type, item.tmdbId, { fresh: true });
  const { title, posterPath, backdropPath } = baseFromDetails(item.type, d);
  await patchTitle(uid(), item.id, { title, posterPath, backdropPath, tracking: trackingFor(item, d) }, { touch: false });
}

let refreshing = false;
async function refreshTracked({ force = false } = {}) {
  if (!tmdb || refreshing) return 0;
  refreshing = true;
  const limit = Date.now() - CLIENT_REFRESH_HOURS * 3600e3;
  const todo = [...S.titles.values()].filter(
    (it) => isTracked(it) && (force || !it.tracking?.checkedAt || Date.parse(it.tracking.checkedAt) < limit)
  );
  let i = 0;
  const worker = async () => {
    while (i < todo.length) {
      const it = todo[i++];
      try {
        await refreshItem(it);
      } catch (e) {
        console.warn("refresh", it.title, e);
      }
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  refreshing = false;
  return todo.length;
}

/* ---------- UI composants ---------- */
function poster(path, alt, size = "w342") {
  return path
    ? `<img loading="lazy" src="${img(path, size)}" alt="${esc(alt)}">`
    : `<div class="noposter">${esc(alt).slice(0, 40)}</div>`;
}

function statusLabel(item) {
  return (item.type === "tv" ? TV_STATUS : MOVIE_STATUS)[item.status] || "";
}

function card(r, { sub = "" } = {}) {
  const type = r.type || r.media_type;
  const tmdbId = r.tmdbId || r.id;
  const mine = S.titles.get(titleId(type, tmdbId));
  const title = r.title || r.name;
  const path = r.posterPath !== undefined ? r.posterPath : r.poster_path;
  const year = r.year ?? yearOf(r.first_air_date || r.release_date);
  return `<button class="card" data-action="open" data-type="${type}" data-id="${tmdbId}">
    <div class="poster">${poster(path, title)}
      <span class="kind">${type === "tv" ? "Série" : "Film"}</span>
      ${mine ? `<span class="badge st-${mine.status}">${esc(statusLabel(mine))}</span>` : ""}
    </div>
    <div class="card-title">${esc(title)}</div>
    <div class="card-sub">${esc(sub || year)}</div>
  </button>`;
}

function row(item, { action = "", actionLabel = "", tone = "" } = {}) {
  return `<div class="row ${tone}">
    <button class="row-main" data-action="open" data-type="${item.type}" data-id="${item.tmdbId}">
      <div class="row-poster">${poster(item.posterPath, item.title, "w154")}</div>
      <div class="row-text">
        <div class="row-title">${esc(item.title)}</div>
        <div class="row-sub">${esc(rowSub(item))}</div>
      </div>
    </button>
    ${action ? `<button class="btn small ${tone ? "primary" : ""}" data-action="${action}" data-key="${item.id}">${esc(actionLabel)}</button>` : ""}
  </div>`;
}

function rowSub(item) {
  const t = item.tracking;
  if (item.type === "tv" && item.status === "watching") {
    const s = (item.seasonsWatched || 0) + 1;
    return t?.state === "available" || !t ? `Saison ${s} à regarder` : trackingText(item);
  }
  if (t?.state === "announced" && t.nextAirDate) return `Saison ${t.nextSeason} · ${relativeFR(t.nextAirDate)} (${formatDateFR(t.nextAirDate, { day: "numeric", month: "short" })})`;
  return trackingText(item) || statusLabel(item);
}

function section(title, items, opts = {}, { collapsed = false, count = true } = {}) {
  if (!items.length) return "";
  const body = items.map((it) => row(it, typeof opts === "function" ? opts(it) : opts)).join("");
  const h = `${esc(title)}${count ? ` <span class="count">${items.length}</span>` : ""}`;
  return collapsed
    ? `<details class="section"><summary><h2>${h}</h2></summary><div class="rows">${body}</div></details>`
    : `<section class="section"><h2>${h}</h2><div class="rows">${body}</div></section>`;
}

/* ---------- vues ---------- */
function viewSuivi() {
  const all = [...S.titles.values()];
  if (!S.titlesLoaded) return `<div class="loader"></div>`;
  if (!all.length) {
    return `<div class="empty">
      <div class="empty-emoji">🍿</div>
      <h2>Ta liste est vide</h2>
      <p>Ajoute les séries et films que tu regardes : on te préviendra dès que la suite arrive.</p>
      <a class="btn primary" href="#/recherche">Chercher une série</a>
    </div>`;
  }
  const tv = all.filter((x) => x.type === "tv");
  const byDate = (a, b) => (a.tracking?.nextAirDate || "9999").localeCompare(b.tracking?.nextAirDate || "9999");

  const newSeason = tv.filter((x) => x.status === "seen" && x.tracking?.state === "available");
  const watching = all.filter((x) => x.status === "watching").sort((a, b) => ms(b.updatedAt) - ms(a.updatedAt));
  const soon = [
    ...tv.filter((x) => x.status === "seen" && x.tracking?.state === "announced"),
    ...all.filter((x) => x.type === "movie" && x.status === "watchlist" && x.tracking?.state === "upcoming"),
  ].sort(byDate);
  const waiting = tv.filter((x) => x.status === "seen" && x.tracking?.state === "waiting");
  const ended = tv.filter((x) => x.status === "seen" && x.tracking?.state === "ended");
  const toWatch = all.filter((x) => x.status === "watchlist" && !(x.type === "movie" && x.tracking?.state === "upcoming"));

  const first = (S.user.displayName || "").split(" ")[0];
  return `
    <header class="hello"><h1>Salut ${esc(first)} 👋</h1><p>${summary(newSeason.length, soon.length)}</p></header>
    ${section("🎉 Nouvelle saison dispo", newSeason, { action: "start", actionLabel: "Je commence", tone: "hot" })}
    ${section("▶️ En cours", watching, (it) =>
      it.type === "tv" ? { action: "season-done", actionLabel: `S${(it.seasonsWatched || 0) + 1} vue ✓` } : { action: "movie-done", actionLabel: "Vu ✓" }
    )}
    ${section("📅 Bientôt", soon)}
    ${section("⏳ En attente d'annonce", waiting)}
    ${toWatch.length ? `<section class="section"><h2>📌 À voir <span class="count">${toWatch.length}</span></h2><div class="hscroll">${toWatch
      .sort((a, b) => ms(b.addedAt) - ms(a.addedAt))
      .map((x) => card(x))
      .join("")}</div></section>` : ""}
    ${section("✅ Séries terminées", ended, {}, { collapsed: true })}
  `;
}

function summary(nNew, nSoon) {
  const parts = [];
  if (nNew) parts.push(`${nNew} nouvelle${nNew > 1 ? "s" : ""} saison${nNew > 1 ? "s" : ""} à regarder`);
  if (nSoon) parts.push(`${nSoon} sortie${nSoon > 1 ? "s" : ""} à venir`);
  return parts.length ? parts.join(" · ") : "Rien de neuf pour l'instant.";
}

function viewListe() {
  const { type, status, q } = S.list;
  const statuses = type === "movie" ? MOVIE_STATUS : TV_STATUS;
  const ql = q.trim().toLowerCase();
  let items = [...S.titles.values()]
    .filter((x) => type === "all" || x.type === type)
    .filter((x) => status === "all" || x.status === status)
    .filter((x) => !ql || x.title.toLowerCase().includes(ql) || (x.originalTitle || "").toLowerCase().includes(ql))
    .sort((a, b) => ms(b.updatedAt) - ms(a.updatedAt));
  const chip = (group, val, label) =>
    `<button class="chip ${S.list[group] === val ? "on" : ""}" data-action="filter" data-group="${group}" data-val="${val}">${esc(label)}</button>`;
  return `
    <header class="page-head"><h1>Ma liste</h1></header>
    <input class="input" type="search" placeholder="Filtrer ma liste…" value="${esc(q)}" data-input="list-q">
    <div class="chips">${chip("type", "all", "Tout")}${chip("type", "tv", "Séries")}${chip("type", "movie", "Films")}</div>
    <div class="chips">${chip("status", "all", "Tous")}${Object.entries(statuses)
      .map(([k, v]) => chip("status", k, type === "all" && k === "seen" ? "À jour / Vu" : v))
      .join("")}</div>
    <div id="list-grid">${items.length ? `<div class="grid">${items.map((x) => card(x, { sub: rowSub(x) })).join("")}</div>` : `<p class="muted center">Rien ici.</p>`}</div>`;
}

function viewRecherche() {
  return `
    <header class="page-head"><h1>Rechercher</h1></header>
    ${tmdb ? "" : noKeyMsg()}
    <div class="searchbar">
      <input id="q" class="input big" type="search" placeholder="Une série, un film…" value="${esc(S.search.q)}" autocomplete="off" data-input="search">
    </div>
    <div id="results">${resultsHtml()}</div>`;
}

function resultsHtml() {
  const s = S.search;
  if (!tmdb) return "";
  if (s.loading && !s.results) return `<div class="loader"></div>`;
  if (s.q.trim() && s.results) {
    return s.results.length
      ? `<div class="grid">${s.results.map((r) => card(r)).join("")}</div>`
      : `<p class="muted center">Aucun résultat pour « ${esc(s.q)} ».</p>`;
  }
  if (s.trending) return `<h2 class="sub-h">🔥 Tendances de la semaine</h2><div class="grid">${s.trending.map((r) => card(r)).join("")}</div>`;
  return `<div class="loader"></div>`;
}

function viewProfil() {
  const p = S.profile;
  const all = [...S.titles.values()];
  const nTv = all.filter((x) => x.type === "tv").length;
  const nMovie = all.length - nTv;
  const nSeen = all.filter((x) => x.status === "seen").length;
  return `
    <header class="page-head"><h1>Profil</h1></header>
    <div class="profile">
      ${S.user.photoURL ? `<img class="avatar" src="${esc(S.user.photoURL)}" alt="" referrerpolicy="no-referrer">` : ""}
      <div><div class="row-title">${esc(S.user.displayName)}</div><div class="muted">${esc(S.user.email)}</div></div>
    </div>
    <div class="stats">
      <div><b>${nTv}</b><span>séries</span></div>
      <div><b>${nMovie}</b><span>films</span></div>
      <div><b>${nSeen}</b><span>vus / à jour</span></div>
    </div>
    <section class="card-box">
      <h2>Rappels par email</h2>
      <label class="switch"><input type="checkbox" data-input="notify" ${p.notifyEmail !== false ? "checked" : ""}><span></span> Me prévenir (nouvelle saison annoncée, sortie dans 7 jours, saison dispo)</label>
      <label class="field">Adresse
        <input class="input" type="email" value="${esc(p.notifyEmailTo || S.user.email)}" data-input="notify-to">
      </label>
      <p class="muted small">Vérification automatique chaque matin.</p>
    </section>
    <section class="card-box">
      <h2>Données</h2>
      <button class="btn" data-action="refresh-all">↻ Actualiser toutes les dates maintenant</button>
    </section>
    <button class="btn danger wide" data-action="logout">Se déconnecter</button>
    <p class="credits">
      <img src="https://www.themoviedb.org/assets/2/v4/logos/v2/blue_short-8e7b30f73a4020692ccca9c88bafe5dcb6f8a62a4c6bc55cd9ba82bb2cd95f6c.svg" alt="TMDB" height="12"><br>
      Ce produit utilise l'API TMDB mais n'est ni approuvé ni certifié par TMDB.<br>Plateformes de streaming : données JustWatch.
    </p>`;
}

function noKeyMsg() {
  return `<div class="warn">⚠️ Clé TMDB manquante : renseigne <code>TMDB_API_KEY</code> dans <code>js/config.js</code> (voir README).</div>`;
}

/* ---------- fiche détail ---------- */
async function openDetail(type, tmdbId) {
  if (!tmdb) return toast("Clé TMDB manquante");
  const wasOpen = !!S.detail;
  S.detail = { type, tmdbId: Number(tmdbId), data: null };
  if (!wasOpen) history.pushState({ sheet: 1 }, "");
  renderSheet();
  try {
    S.detail.data = await getDetails(type, tmdbId);
  } catch (e) {
    S.detail.error = e.message;
  }
  if (S.detail?.tmdbId === Number(tmdbId)) renderSheet();
}

function closeDetail({ fromPop = false } = {}) {
  if (!S.detail) return;
  S.detail = null;
  $("#sheet").classList.remove("open");
  document.body.classList.remove("noscroll");
  if (!fromPop && history.state?.sheet) history.back();
}

function renderSheet() {
  const el = $("#sheet");
  const D = S.detail;
  if (!D) return;
  el.classList.add("open");
  document.body.classList.add("noscroll");
  const inner = $("#sheet-body");
  if (D.error) {
    inner.innerHTML = `<p class="warn">Erreur : ${esc(D.error)}</p>`;
    return;
  }
  if (!D.data) {
    inner.innerHTML = `<div class="loader"></div>`;
    return;
  }
  const d = D.data;
  const mine = S.titles.get(titleId(D.type, D.tmdbId));
  const isTv = D.type === "tv";
  const title = d.name || d.title;
  const meta = [
    isTv ? "Série" : "Film",
    yearOf(d.first_air_date || d.release_date),
    isTv ? `${d.number_of_seasons || 0} saison${d.number_of_seasons > 1 ? "s" : ""}` : d.runtime ? `${Math.floor(d.runtime / 60)}h${String(d.runtime % 60).padStart(2, "0")}` : "",
    ...(d.genres || []).slice(0, 2).map((g) => g.name),
  ].filter(Boolean);

  const prov = d["watch/providers"]?.results?.[TMDB_REGION];
  const flat = [...(prov?.flatrate || []), ...(prov?.free || []), ...(prov?.ads || [])].filter(
    (p, i, arr) => arr.findIndex((x) => x.provider_id === p.provider_id) === i
  );

  const statuses = isTv ? TV_STATUS : MOVIE_STATUS;
  const liveTracking = mine ? trackingFor(mine, d) : isTv ? computeTvTracking(d, 0) : computeMovieTracking(d);
  const tText = mine ? trackingText({ ...mine, tracking: liveTracking }) : "";
  const showStatus = isTv ? { "Returning Series": "En cours de production", Ended: "Terminée", Canceled: "Annulée", "In Production": "En production", Planned: "Prévue" }[d.status] || d.status : "";

  inner.innerHTML = `
    <div class="hero" style="${d.backdrop_path ? `background-image:url(${img(d.backdrop_path, "w780")})` : ""}"></div>
    <div class="d-head">
      <div class="d-poster">${poster(d.poster_path, title)}</div>
      <div class="d-info">
        <h2>${esc(title)}</h2>
        ${d.original_name && d.original_name !== title ? `<div class="muted small">${esc(d.original_name)}</div>` : ""}
        ${d.original_title && d.original_title !== title ? `<div class="muted small">${esc(d.original_title)}</div>` : ""}
        <div class="meta">${meta.map(esc).join(" · ")}</div>
        ${showStatus ? `<div class="pill">${esc(showStatus)}</div>` : ""}
        ${!isTv && liveTracking.state === "upcoming" ? `<div class="pill hot">Sortie le ${formatDateFR(liveTracking.nextAirDate)}</div>` : ""}
      </div>
    </div>
    ${tText ? `<div class="banner st-${liveTracking.state}">${esc(tText)}</div>` : ""}
    ${flat.length ? `<div class="providers"><span class="muted small">Dispo sur</span>${flat
      .map((p) => `<img src="${img(p.logo_path, "w92")}" alt="${esc(p.provider_name)}" title="${esc(p.provider_name)}">`)
      .join("")}</div>` : ""}

    <div class="d-block">
      <div class="label">${mine ? "Statut" : "Ajouter à ma liste"}</div>
      <div class="chips">${Object.entries(statuses)
        .map(([k, v]) => `<button class="chip ${mine?.status === k ? "on" : ""}" data-action="${mine ? "set-status" : "add"}" data-val="${k}">${esc(v)}</button>`)
        .join("")}</div>
    </div>

    ${mine && isTv ? seasonsBlock(mine, d) : ""}
    ${mine ? ratingBlock(mine) : ""}

    ${d.overview ? `<p class="overview">${esc(d.overview)}</p>` : ""}
    ${isTv && !mine ? `<div class="d-block"><div class="label">Saisons</div>${seasonsList(d, 0, false)}</div>` : ""}

    <div class="d-foot">
      <a class="muted small" href="https://www.themoviedb.org/${D.type}/${D.tmdbId}" target="_blank" rel="noopener">Voir sur TMDB ↗</a>
      ${mine ? `<button class="btn danger small" data-action="remove">Retirer de ma liste</button>` : ""}
    </div>`;
}

function seasonsBlock(mine, d) {
  const sw = mine.seasonsWatched || 0;
  return `<div class="d-block">
    <div class="label">Saisons vues</div>
    <div class="stepper">
      <button class="btn round" data-action="sw" data-val="${sw - 1}" ${sw <= 0 ? "disabled" : ""}>−</button>
      <span><b>${sw}</b> / ${airedSeasonsCount(d)} sortie${airedSeasonsCount(d) > 1 ? "s" : ""}</span>
      <button class="btn round" data-action="sw" data-val="${sw + 1}" ${sw >= (d.number_of_seasons || 0) ? "disabled" : ""}>+</button>
    </div>
    ${seasonsList(d, sw, true)}
  </div>`;
}

function seasonsList(d, sw, clickable) {
  const now = todayISO();
  const seasons = (d.seasons || []).filter((s) => s.season_number > 0);
  if (!seasons.length) return "";
  return `<ul class="seasons">${seasons
    .map((s) => {
      const done = s.season_number <= sw;
      const future = !s.air_date || s.air_date > now;
      const date = s.air_date ? (future ? `sort ${relativeFR(s.air_date)}` : formatDateFR(s.air_date, { month: "short", year: "numeric" })) : "date inconnue";
      const inner = `<span class="check">${done ? "✓" : ""}</span><span>Saison ${s.season_number}</span><span class="muted small">${s.episode_count || "?"} ép. · ${esc(date)}</span>`;
      return clickable && !future
        ? `<li><button class="season ${done ? "done" : ""}" data-action="sw" data-val="${done && s.season_number === sw ? s.season_number - 1 : s.season_number}">${inner}</button></li>`
        : `<li><div class="season ${future ? "future" : ""}">${inner}</div></li>`;
    })
    .join("")}</ul>`;
}

function ratingBlock(mine) {
  const r = mine.rating || 0;
  return `<div class="d-block">
    <div class="label">Ma note</div>
    <div class="stars">${[1, 2, 3, 4, 5]
      .map((n) => `<button class="star ${n <= r ? "on" : ""}" data-action="rate" data-val="${n === r ? 0 : n}" aria-label="${n} étoile${n > 1 ? "s" : ""}">★</button>`)
      .join("")}</div>
    <textarea class="input" rows="2" placeholder="Une note perso…" data-input="note">${esc(mine.note || "")}</textarea>
  </div>`;
}

/* ---------- rendu global ---------- */
function render() {
  const app = $("#app");
  if (!S.user) {
    app.innerHTML = "";
    $("#login").hidden = false;
    $("#nav").hidden = true;
    return;
  }
  $("#login").hidden = true;
  $("#nav").hidden = false;
  document.querySelectorAll("#nav a").forEach((a) => a.classList.toggle("on", a.dataset.view === S.view));
  const views = { suivi: viewSuivi, liste: viewListe, recherche: viewRecherche, profil: viewProfil };
  app.innerHTML = (views[S.view] || viewSuivi)();
  if (S.view === "recherche") {
    if (tmdb && !S.search.trending) loadTrending();
  }
}

/** Re-rendu après changement de données, sans casser le focus d'un champ. */
function rerender() {
  if (!S.user) return;
  if (S.view === "recherche") {
    const r = $("#results");
    if (r) r.innerHTML = resultsHtml();
  } else if (S.view === "liste" && document.activeElement?.dataset?.input === "list-q") {
    // ne rien faire pendant la saisie
  } else if (S.view === "profil" && ["notify-to"].includes(document.activeElement?.dataset?.input)) {
    // idem
  } else {
    const y = window.scrollY;
    render();
    window.scrollTo(0, y);
  }
  if (S.detail?.data && document.activeElement?.dataset?.input !== "note") renderSheet();
}

async function loadTrending() {
  try {
    S.search.trending = await tmdb.trending();
  } catch (e) {
    S.search.trending = [];
    toast("Erreur TMDB : " + e.message);
  }
  const r = $("#results");
  if (r) r.innerHTML = resultsHtml();
}

let searchTimer;
let searchSeq = 0;
function onSearchInput(q) {
  S.search.q = q;
  clearTimeout(searchTimer);
  if (!q.trim()) {
    S.search.results = null;
    $("#results").innerHTML = resultsHtml();
    return;
  }
  searchTimer = setTimeout(async () => {
    const seq = ++searchSeq;
    S.search.loading = true;
    try {
      const r = await tmdb.search(q.trim());
      if (seq !== searchSeq) return;
      S.search.results = r.results;
    } catch (e) {
      toast("Erreur recherche : " + e.message);
    }
    S.search.loading = false;
    const el = $("#results");
    if (el) el.innerHTML = resultsHtml();
  }, 300);
}

let toastTimer;
function toast(msg) {
  const t = $("#toast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("show"), 2800);
}

const run = (p) => Promise.resolve(p).catch((e) => (console.error(e), toast("Erreur : " + (e.message || e))));

/* ---------- événements ---------- */
document.addEventListener("click", (e) => {
  const el = e.target.closest("[data-action]");
  if (!el) return;
  const a = el.dataset.action;
  const val = el.dataset.val;
  const D = S.detail;
  const mineDetail = D && S.titles.get(titleId(D.type, D.tmdbId));
  const byKey = el.dataset.key && S.titles.get(el.dataset.key);

  switch (a) {
    case "login":
      return run(login());
    case "logout":
      return run(logout());
    case "open":
      return run(openDetail(el.dataset.type, el.dataset.id));
    case "close":
      return closeDetail();
    case "filter":
      S.list[el.dataset.group] = val;
      if (el.dataset.group === "type") S.list.status = "all";
      return render();
    case "add":
      return run(addFromTmdb(D.type, D.tmdbId, val));
    case "set-status":
      return run(setStatus(mineDetail, val));
    case "sw":
      return run(updateTv(mineDetail, { seasonsWatched: Number(val) }));
    case "rate":
      return run(patchTitle(uid(), mineDetail.id, { rating: Number(val) || null }));
    case "remove":
      if (!confirm(`Retirer « ${mineDetail.title} » de ta liste ?`)) return;
      closeDetail();
      return run(removeTitle(uid(), mineDetail.id));
    case "start":
      return run(updateTv(byKey, { status: "watching" }));
    case "season-done":
      return run(updateTv(byKey, { seasonsWatched: (byKey.seasonsWatched || 0) + 1 }));
    case "movie-done":
      return run(setStatus(byKey, "seen").then(() => toast("Film vu ✓")));
    case "refresh-all":
      el.disabled = true;
      return run(
        refreshTracked({ force: true }).then((n) => {
          toast(`${n} titre${n > 1 ? "s" : ""} actualisé${n > 1 ? "s" : ""}`);
          el.disabled = false;
        })
      );
  }
});

document.addEventListener("input", (e) => {
  const k = e.target.dataset?.input;
  if (k === "search") onSearchInput(e.target.value);
  if (k === "list-q") {
    S.list.q = e.target.value;
    const pos = e.target.selectionStart;
    render();
    const inp = document.querySelector('[data-input="list-q"]');
    inp.focus();
    inp.setSelectionRange(pos, pos);
  }
});

document.addEventListener("change", (e) => {
  const k = e.target.dataset?.input;
  const D = S.detail;
  if (k === "note" && D) {
    const mine = S.titles.get(titleId(D.type, D.tmdbId));
    if (mine) run(patchTitle(uid(), mine.id, { note: e.target.value.trim() }).then(() => toast("Note enregistrée")));
  }
  if (k === "notify") run(updateProfile(uid(), { notifyEmail: e.target.checked }).then(() => toast(e.target.checked ? "Rappels activés" : "Rappels désactivés")));
  if (k === "notify-to") run(updateProfile(uid(), { notifyEmailTo: e.target.value.trim() }).then(() => toast("Adresse enregistrée")));
});

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && S.detail) closeDetail();
});

$("#sheet").addEventListener("click", (e) => {
  if (e.target.id === "sheet") closeDetail();
});

window.addEventListener("popstate", () => {
  if (S.detail && !history.state?.sheet) closeDetail({ fromPop: true });
});

function routeFromHash() {
  const v = location.hash.replace(/^#\/?/, "") || "suivi";
  S.view = ["suivi", "liste", "recherche", "profil"].includes(v) ? v : "suivi";
  render();
  window.scrollTo(0, 0);
  if (S.view === "recherche") setTimeout(() => $("#q")?.focus(), 50);
}
window.addEventListener("hashchange", routeFromHash);

/* ---------- auth ---------- */
onUser(async (user) => {
  unsubs.forEach((u) => u());
  unsubs = [];
  S.user = user;
  S.titles = new Map();
  S.titlesLoaded = false;
  document.body.classList.remove("booting");
  if (!user) return render();
  routeFromHash();
  run(ensureProfile(user));
  unsubs.push(
    watchProfile(user.uid, (p) => {
      S.profile = p;
      if (S.view === "profil") rerender();
    })
  );
  let first = true;
  unsubs.push(
    watchTitles(user.uid, (map) => {
      S.titles = map;
      S.titlesLoaded = true;
      rerender();
      if (first) {
        first = false;
        refreshTracked();
      }
    })
  );
});
