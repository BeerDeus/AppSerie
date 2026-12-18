import { initializeApp } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js";
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithRedirect,
  onAuthStateChanged,
  signOut,
} from "https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js";
import {
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  doc,
  collection,
  getDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  onSnapshot,
  serverTimestamp,
} from "https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js";
import { firebaseConfig } from "./config.js";

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
auth.languageCode = "fr";

let db;
try {
  db = initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) });
} catch {
  db = initializeFirestore(app, {});
}

const provider = new GoogleAuthProvider();
provider.setCustomParameters({ prompt: "select_account" });

export async function login() {
  try {
    await signInWithPopup(auth, provider);
  } catch (e) {
    if (e.code === "auth/popup-blocked" || e.code === "auth/operation-not-supported-in-this-environment") {
      await signInWithRedirect(auth, provider);
    } else if (e.code !== "auth/popup-closed-by-user" && e.code !== "auth/cancelled-popup-request") {
      throw e;
    }
  }
}

export const logout = () => signOut(auth);
export const onUser = (cb) => onAuthStateChanged(auth, cb);

const userRef = (uid) => doc(db, "users", uid);
const titlesCol = (uid) => collection(db, "users", uid, "titles");
export const titleId = (type, tmdbId) => `${type}_${tmdbId}`;

/** Crée/maj le profil à la connexion. notifyEmail activé par défaut. */
export async function ensureProfile(user) {
  const ref = userRef(user.uid);
  const snap = await getDoc(ref);
  const base = {
    email: user.email,
    displayName: user.displayName || "",
    photoURL: user.photoURL || "",
    lastLoginAt: serverTimestamp(),
  };
  if (!snap.exists()) {
    await setDoc(ref, { ...base, notifyEmail: true, notifyEmailTo: user.email, createdAt: serverTimestamp() });
  } else {
    await setDoc(ref, base, { merge: true });
  }
}

export const watchProfile = (uid, cb) => onSnapshot(userRef(uid), (s) => cb(s.data() || {}));
export const updateProfile = (uid, data) => setDoc(userRef(uid), data, { merge: true });

export function watchTitles(uid, cb) {
  return onSnapshot(titlesCol(uid), (snap) => {
    const map = new Map();
    snap.forEach((d) => map.set(d.id, { id: d.id, ...d.data({ serverTimestamps: "estimate" }) }));
    cb(map);
  });
}

export function addTitle(uid, data) {
  const id = titleId(data.type, data.tmdbId);
  return setDoc(doc(db, "users", uid, "titles", id), { ...data, addedAt: serverTimestamp(), updatedAt: serverTimestamp() });
}

export function patchTitle(uid, id, data, { touch = true } = {}) {
  return updateDoc(doc(db, "users", uid, "titles", id), touch ? { ...data, updatedAt: serverTimestamp() } : data);
}

export const removeTitle = (uid, id) => deleteDoc(doc(db, "users", uid, "titles", id));
