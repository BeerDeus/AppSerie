// Config publique (côté navigateur). Ces valeurs ne sont PAS des secrets :
// la sécurité des données repose sur les règles Firestore (firestore.rules).

export const firebaseConfig = {
  apiKey: "AIzaSyBiUPhoalhvPrxBJ78pv99ZERLwZhte34A",
  authDomain: "appserie-64abb.firebaseapp.com",
  projectId: "appserie-64abb",
  storageBucket: "appserie-64abb.firebasestorage.app",
  messagingSenderId: "843727601988",
  appId: "1:843727601988:web:c1f86d291b058022ab5711",
};

// Clé API TMDB (v3 "API Key") ou jeton "API Read Access Token" (v4, commence par eyJ).
// À créer sur https://www.themoviedb.org/settings/api — voir README.
export const TMDB_API_KEY = "54be4f015e349299ceadc053eb7f24a5";

export const TMDB_LANG = "fr-FR";
export const TMDB_REGION = "FR";

// Les infos de suivi (prochaine saison…) sont rafraîchies côté app si plus vieilles que ça.
export const CLIENT_REFRESH_HOURS = 12;
