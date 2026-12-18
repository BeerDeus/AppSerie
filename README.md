# La Suite 📺

App web (PWA) pour noter les séries/films vus et **ne plus oublier la saison suivante**.

- Connexion Google (Firebase Auth), données dans Firestore
- Catalogue + recherche + tendances via **TMDB** (FR)
- Statuts séries : `À voir` · `En cours` · `À jour` · `Abandonnée` + nb de saisons vues
- Statuts films : `À voir` · `Vu` · `Abandonné`
- Note ⭐ 1–5 + note perso, plateformes où regarder (JustWatch via TMDB)
- Accueil « Suivi » : nouvelle saison dispo / en cours / bientôt (avec date) / en attente d'annonce / terminées
- **Job quotidien (GitHub Action)** : met à jour les dates de prochaine saison + email récap

---

## 🚀 Déploiement Hostinger

> **Branche à lier en auto-deploy : `main`**

Aucun build : le repo **est** le site (HTML/CSS/JS statiques).

1. hPanel → Sites web → *ton site* → **Avancé → GIT**
2. Dépôt : `https://github.com/BeerDeus/AppSerie.git`
   (repo privé → utiliser `git@github.com:BeerDeus/AppSerie.git` et ajouter la clé SSH affichée par Hostinger dans GitHub → *Settings → Deploy keys*)
3. Branche : **`main`**
4. Répertoire : vide (= `public_html`). ⚠️ `public_html` doit être vide avant le 1er déploiement.
5. Créer → **Auto Deployment** → copier l'URL du webhook
6. GitHub → repo → *Settings → Webhooks → Add webhook* : coller l'URL, `Content type: application/json`, événement *push*.

Chaque push sur `main` redéploie le site. Le `.htaccess` force HTTPS et masque `scripts/`, `.github/`, `package.json`, etc.

---

## 🔧 Configuration Firebase (console, une seule fois)

Projet : `appserie-64abb`

1. **Authentication → Sign-in method → Google** : activer.
2. **Authentication → Settings → Authorized domains** : ajouter le domaine Hostinger (ex: `lasuite.mondomaine.fr`).
3. **Firestore Database → Créer** (mode production, région `eur3` ou `europe-west`).
4. **Règles Firestore** : publiées **automatiquement** par la GitHub Action [`deploy-rules.yml`](.github/workflows/deploy-rules.yml) à chaque modif de [`firestore.rules`](firestore.rules) (nécessite le secret `FIREBASE_SERVICE_ACCOUNT`, voir plus bas). Lancement manuel : Actions → *Publier les règles Firestore* → Run workflow.
   À défaut : Firestore → Règles → coller le contenu de `firestore.rules` → Publier.

Config web : [`js/config.js`](js/config.js) (valeurs publiques par nature, la sécurité = règles Firestore).

## 🎬 TMDB

Clé API v3 dans `js/config.js` → `TMDB_API_KEY` (un jeton v4 `eyJ…` marche aussi).
Elle est visible côté navigateur : c'est normal pour une clé TMDB en lecture seule. Si besoin de la changer : https://www.themoviedb.org/settings/api

---

## ⏰ Job quotidien (GitHub Action)

Fichier : [`.github/workflows/refresh.yml`](.github/workflows/refresh.yml) — tous les jours à 06:23 UTC (~7h/8h Paris) + lancement manuel.

Script : [`scripts/refresh.mjs`](scripts/refresh.mjs). Pour chaque utilisateur :
1. lit ses titres suivis (séries `En cours`/`À jour`, films `À voir`)
2. interroge TMDB, recalcule `tracking` (même logique que l'app : [`js/tracking.js`](js/tracking.js))
3. détecte les nouveautés et envoie **un email récap** (chaque événement n'est envoyé qu'une fois, mémorisé dans `notified`)

Événements notifiés :
| Événement | Quand |
|---|---|
| 🎉 Saison dispo | la saison suivante est sortie (il y a ≤ 14 j) |
| ⏰ Bientôt | sortie dans ≤ 7 jours |
| 📅 Date annoncée | une date de sortie apparaît / change |
| ✅ Saison confirmée | saison suivante créée chez TMDB, sans date |
| 🏁 Terminée | la série passe en *Ended/Canceled* |
| 🎬 Film | film de la liste « À voir » qui sort dans ≤ 7 j / vient de sortir |

Un titre tout juste ajouté est « mémorisé » au 1er passage sans email (pas de spam à l'ajout).

### Secrets à créer

GitHub → repo → *Settings → Secrets and variables → Actions*

| Nom | Type | Valeur |
|---|---|---|
| `FIREBASE_SERVICE_ACCOUNT` | Secret | Firebase console → ⚙️ Paramètres du projet → *Comptes de service* → **Générer une nouvelle clé privée** → coller **tout le JSON** |
| `TMDB_API_KEY` | Secret | même clé que dans `js/config.js` |
| `GMAIL_USER` | Secret | adresse Gmail expéditrice (ex: compte dédié) |
| `GMAIL_APP_PASSWORD` | Secret | [mot de passe d'application](https://myaccount.google.com/apppasswords) (validation en 2 étapes requise) — 16 caractères |
| `APP_URL` | **Variable** (onglet *Variables*) | URL du site, ex: `https://lasuite.mondomaine.fr` |

Sans `GMAIL_*`, le job met quand même les dates à jour, sans envoyer d'email.

### Tester

Actions → *Rappels séries* → **Run workflow** → cocher *Dry run* pour voir les logs sans rien écrire ni envoyer.

> ℹ️ Sur un repo **public**, GitHub désactive les crons après 60 jours sans commit : réactiver dans l'onglet Actions si besoin (pas le cas en repo privé).

---

## 🗂️ Données Firestore

```
users/{uid}
  email, displayName, photoURL, notifyEmail (bool), notifyEmailTo, createdAt, lastLoginAt
users/{uid}/titles/{tv_1399 | movie_550}
  type: "tv" | "movie", tmdbId, title, originalTitle, posterPath, backdropPath, year, genres[]
  status: "watchlist" | "watching" | "seen" | "dropped"
  seasonsWatched (séries), rating (1-5|null), note
  tracking: { state, nextSeason, nextAirDate, airing, airedSeasons, totalSeasons, tmdbStatus, lastAirDate, checkedAt }
     state séries : available | announced | waiting | ended   ·   films : upcoming | released
  notified: [clés d'événements déjà envoyés]   (écrit par le job)
  addedAt, updatedAt, jobCheckedAt
```

Règles auto côté app :
- statut `À jour` ⇒ saisons vues = saisons sorties
- cocher la dernière saison sortie ⇒ passe `À jour`
- décocher ⇒ repasse `En cours`
- l'app rafraîchit elle-même le `tracking` des titres suivis vieux de > 12 h à l'ouverture

## 📦 Prime Video / Netflix

Pas de liaison possible : aucune des deux plateformes n'expose d'API publique pour lire l'historique. Ajout manuel via la recherche.

---

## 🧑‍💻 Dev local

```bash
python3 -m http.server 5173        # puis http://localhost:5173 (ajouter localhost aux domaines autorisés Firebase si besoin)
npm install && npm test            # tests de la logique de suivi
FIREBASE_SERVICE_ACCOUNT="$(cat sa.json)" TMDB_API_KEY=xxx npm run refresh:dry
```

Structure :
```
index.html  css/style.css  manifest.webmanifest  icons/   → site
js/config.js     config Firebase + TMDB
js/firebase.js   auth + Firestore (client)
js/tmdb.js       client TMDB (navigateur + Node)
js/tracking.js   logique de suivi pure (navigateur + Node)
js/app.js        UI
scripts/         job planifié (Node, firebase-admin, nodemailer)
tests/           tests node:test
firestore.rules  règles de sécurité
```

Crédits : ce produit utilise l'API TMDB mais n'est ni approuvé ni certifié par TMDB. Plateformes : JustWatch.
