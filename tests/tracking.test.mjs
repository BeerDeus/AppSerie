import { test } from "node:test";
import assert from "node:assert/strict";
import { computeTvTracking, eventKeys, computeMovieTracking } from "../js/tracking.js";

const NOW = "2026-12-18";
const show = (o) => ({ status: "Returning Series", number_of_seasons: 2, seasons: [], ...o });
const s = (n, d) => ({ season_number: n, air_date: d, episode_count: 8 });

test("saison suivante déjà sortie → available", () => {
  const t = computeTvTracking(show({ seasons: [s(0, "2020-01-01"), s(1, "2024-01-01"), s(2, "2026-12-10")] }), 1, NOW);
  assert.equal(t.state, "available");
  assert.equal(t.nextSeason, 2);
});

test("saison suivante avec date future → announced", () => {
  const t = computeTvTracking(show({ seasons: [s(1, "2024-01-01"), s(2, "2027-03-12")] }), 1, NOW);
  assert.deepEqual([t.state, t.nextSeason, t.nextAirDate], ["announced", 2, "2027-03-12"]);
});

test("saison suivante sans date → announced sans date", () => {
  const t = computeTvTracking(show({ seasons: [s(1, "2024-01-01"), s(2, null)] }), 1, NOW);
  assert.deepEqual([t.state, t.nextAirDate], ["announced", null]);
});

test("next_episode_to_air prioritaire", () => {
  const t = computeTvTracking(show({ seasons: [s(1, "2024-01-01")], next_episode_to_air: { season_number: 2, air_date: "2027-01-05" } }), 1, NOW);
  assert.deepEqual([t.state, t.nextSeason, t.nextAirDate], ["announced", 2, "2027-01-05"]);
});

test("rien d'annoncé → waiting ; terminée → ended", () => {
  assert.equal(computeTvTracking(show({ seasons: [s(1, "2024-01-01")] }), 1, NOW).state, "waiting");
  assert.equal(computeTvTracking(show({ status: "Ended", seasons: [s(1, "2024-01-01")] }), 1, NOW).state, "ended");
  assert.equal(computeTvTracking(show({ status: "Canceled", seasons: [s(1, "2024-01-01")] }), 1, NOW).state, "ended");
});

test("série terminée mais saison non vue → available", () => {
  const t = computeTvTracking(show({ status: "Ended", seasons: [s(1, "2020-01-01"), s(2, "2021-01-01")] }), 1, NOW);
  assert.equal(t.state, "available");
});

test("eventKeys : available récent seulement", () => {
  const it = { type: "tv" };
  assert.deepEqual(eventKeys(it, { state: "available", nextSeason: 2, nextAirDate: "2026-12-10" }, NOW).map((k) => k.key), ["available:S2"]);
  assert.deepEqual(eventKeys(it, { state: "available", nextSeason: 2, nextAirDate: "2025-01-01" }, NOW), []);
});

test("eventKeys : annonce + bientôt", () => {
  const keys = eventKeys({ type: "tv" }, { state: "announced", nextSeason: 3, nextAirDate: "2026-12-22" }, NOW).map((k) => k.key);
  assert.deepEqual(keys, ["announced:S3:2026-12-22", "soon:S3"]);
});

test("film : upcoming/released", () => {
  assert.equal(computeMovieTracking({ release_date: "2027-02-01" }, NOW).state, "upcoming");
  const fr = { release_date: "2026-11-01", release_dates: { results: [{ iso_3166_1: "FR", release_dates: [{ type: 3, release_date: "2027-01-07T00:00:00.000Z" }] }] } };
  assert.deepEqual([computeMovieTracking(fr, NOW).state, computeMovieTracking(fr, NOW).nextAirDate], ["upcoming", "2027-01-07"]);
});
