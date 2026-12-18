// Publie firestore.rules sur le projet Firebase via l'Admin SDK.
// Env : FIREBASE_SERVICE_ACCOUNT (JSON du compte de service)
import { readFileSync } from "node:fs";
import { initializeApp, cert } from "firebase-admin/app";
import { getSecurityRules } from "firebase-admin/security-rules";
import { getFirestore } from "firebase-admin/firestore";

const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
if (!raw) {
  console.error("❌ Secret FIREBASE_SERVICE_ACCOUNT manquant (GitHub → Settings → Secrets and variables → Actions)");
  process.exit(1);
}
const sa = JSON.parse(raw);
initializeApp({ credential: cert(sa) });
console.log(`Projet : ${sa.project_id}`);

// 1. La base Firestore existe-t-elle ?
try {
  await getFirestore().listCollections();
  console.log("✔ Base Firestore (default) OK");
} catch (e) {
  if (String(e.message).includes("does not exist") || e.code === 5) {
    console.error("❌ La base Firestore n'existe pas encore : Firebase console → Firestore Database → Créer une base de données.");
    process.exit(1);
  }
  console.warn("⚠️ Vérif Firestore impossible :", e.message);
}

// 2. Publication des règles
const source = readFileSync(new URL("../firestore.rules", import.meta.url), "utf8");
const ruleset = await getSecurityRules().releaseFirestoreRulesetFromSource(source);
console.log(`✔ Règles Firestore publiées : ${ruleset.name} (${ruleset.createTime})`);
