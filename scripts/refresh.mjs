// Job planifié : pour chaque utilisateur, met à jour le suivi (prochaine saison / série finie / sortie film)
// depuis TMDB, puis envoie un email récap des nouveautés (une seule fois par événement).
//
// Env requis :
//   FIREBASE_SERVICE_ACCOUNT  JSON du compte de service Firebase (Admin SDK)
//   TMDB_API_KEY              clé v3 ou jeton v4 TMDB
// Env optionnels :
//   GMAIL_USER, GMAIL_APP_PASSWORD  pour l'envoi d'emails (sinon : pas d'email)
//   APP_URL                         lien dans les emails
//   DRY_RUN=1                       n'écrit rien, n'envoie rien, affiche seulement

import { initializeApp, cert } from "firebase-admin/app";
import { getFirestore, FieldValue } from "firebase-admin/firestore";
import { createTmdb } from "../js/tmdb.js";
import { computeTvTracking, computeMovieTracking, isTracked, eventKeys } from "../js/tracking.js";
import { sendDigest } from "./email.mjs";

const DRY = ["1", "true", "yes"].includes(String(process.env.DRY_RUN || "").toLowerCase());
const need = (k) => {
  const v = process.env[k];
  if (!v) {
    console.error(`❌ Variable ${k} manquante`);
    process.exit(1);
  }
  return v;
};

initializeApp({ credential: cert(JSON.parse(need("FIREBASE_SERVICE_ACCOUNT"))) });
const db = getFirestore();
const tmdb = createTmdb(need("TMDB_API_KEY"));
const MAX_NOTIFIED = 60;

async function processUser(userDoc) {
  const user = userDoc.data();
  const titlesSnap = await userDoc.ref.collection("titles").get();
  const events = [];
  let checked = 0;
  let errors = 0;

  for (const doc of titlesSnap.docs) {
    const item = { id: doc.id, ...doc.data() };
    if (!isTracked(item)) continue;
    try {
      const d = item.type === "tv" ? await tmdb.tv(item.tmdbId) : await tmdb.movie(item.tmdbId);
      const tracking = item.type === "tv" ? computeTvTracking(d, item.seasonsWatched || 0) : computeMovieTracking(d);
      const keys = eventKeys(item, tracking);
      const firstSeen = !Array.isArray(item.notified);
      const already = new Set(item.notified || []);
      const fresh = keys.filter((k) => !already.has(k.key));

      // Premier passage sur ce titre : on mémorise l'état sans notifier (elle vient de l'ajouter, elle sait déjà).
      // "Bientôt" et "Date annoncée" le même jour → un seul message.
      const hasSoon = fresh.some((k) => k.kind === "soon");
      if (!firstSeen) {
        for (const k of fresh) if (!(hasSoon && k.kind === "announced")) events.push({ ...k, item: { ...item, tracking } });
      }

      const notified = [...already, ...fresh.map((k) => k.key)].slice(-MAX_NOTIFIED);
      const patch = {
        tracking,
        notified,
        title: d.name || d.title || item.title,
        posterPath: d.poster_path || item.posterPath || null,
        jobCheckedAt: FieldValue.serverTimestamp(),
      };
      if (!DRY) await doc.ref.update(patch);
      checked++;
      console.log(`  ${item.type === "tv" ? "📺" : "🎬"} ${patch.title} → ${tracking.state}${tracking.nextAirDate ? " " + tracking.nextAirDate : ""}${fresh.length ? ` [${fresh.map((k) => k.key).join(", ")}]${firstSeen ? " (init)" : ""}` : ""}`);
    } catch (e) {
      errors++;
      console.warn(`  ⚠️ ${item.title}: ${e.message}`);
    }
  }

  const to = user.notifyEmailTo || user.email;
  if (events.length && user.notifyEmail !== false && to) {
    if (DRY) console.log(`  ✉️ (dry-run) ${events.length} événement(s) pour ${to}`);
    else {
      const sent = await sendDigest(to, user.displayName, events);
      console.log(sent ? `  ✉️ Email envoyé (${events.length} événement(s))` : "  ✉️ Email non configuré, ignoré");
    }
  }
  return { checked, errors, events: events.length };
}

const users = await db.collection("users").get();
let totalErr = 0;
let totalChecked = 0;
console.log(`${DRY ? "[DRY RUN] " : ""}${users.size} utilisateur(s)`);
for (const u of users.docs) {
  console.log(`👤 ${u.id}`);
  const r = await processUser(u);
  totalErr += r.errors;
  totalChecked += r.checked;
  console.log(`  ✔ ${r.checked} titre(s) vérifié(s), ${r.events} nouveauté(s), ${r.errors} erreur(s)`);
}
// Échec du job seulement si TOUT a planté (ex: clé TMDB invalide) → visible dans GitHub Actions.
process.exit(totalErr > 0 && totalChecked === 0 ? 1 : 0);
