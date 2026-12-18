import nodemailer from "nodemailer";
import { img } from "../js/tmdb.js";
import { formatDateFR, relativeFR } from "../js/tracking.js";

const APP_URL = process.env.APP_URL || "";

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

const ORDER = ["available", "soon", "movie_out", "movie_soon", "announced", "renewed", "ended"];
const HEAD = {
  available: "🎉 C'est sorti !",
  soon: "⏰ Ça sort cette semaine",
  movie_out: "🎬 Films sortis",
  movie_soon: "🎬 Films qui sortent bientôt",
  announced: "📅 Date annoncée",
  renewed: "✅ Nouvelle saison confirmée",
  ended: "🏁 Séries terminées",
};

function line(ev) {
  const t = ev.item.tracking;
  const S = `Saison ${t.nextSeason}`;
  switch (ev.kind) {
    case "available":
      return `${S} est disponible${t.airing ? " (en cours de diffusion)" : ""}`;
    case "soon":
      return `${S} sort ${relativeFR(t.nextAirDate)} (${formatDateFR(t.nextAirDate)})`;
    case "announced":
      return `${S} arrive le ${formatDateFR(t.nextAirDate)}`;
    case "renewed":
      return `${S} est confirmée (date pas encore connue)`;
    case "ended":
      return "La série est terminée : plus besoin d'attendre la suite";
    case "movie_soon":
      return `Sort ${relativeFR(t.nextAirDate)} (${formatDateFR(t.nextAirDate)})`;
    case "movie_out":
      return `Sorti le ${formatDateFR(t.nextAirDate)}`;
    default:
      return "";
  }
}

function subject(events) {
  const avail = events.filter((e) => e.kind === "available" || e.kind === "movie_out");
  if (events.length === 1) return `${events[0].item.title} : ${line(events[0])}`;
  if (avail.length) {
    const rest = events.length - Math.min(avail.length, 2);
    return `🎉 Dispo : ${avail.map((e) => e.item.title).slice(0, 2).join(", ")}${rest > 0 ? ` (+${rest} nouveauté${rest > 1 ? "s" : ""})` : ""}`;
  }
  return `📺 ${events.length} nouveautés dans tes séries`;
}

export function renderDigest(name, events) {
  const first = (name || "").split(" ")[0];
  const groups = ORDER.map((k) => [k, events.filter((e) => e.kind === k)]).filter(([, v]) => v.length);
  const blocks = groups
    .map(
      ([k, evs]) => `
      <tr><td style="padding:22px 0 8px;font:700 16px system-ui,sans-serif;color:#fff">${HEAD[k]}</td></tr>
      ${evs
        .map(
          (e) => `<tr><td style="padding:6px 0">
          <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="background:#17151f;border-radius:12px">
            <tr>
              <td width="64" style="padding:10px">${e.item.posterPath ? `<img src="${img(e.item.posterPath, "w154")}" width="54" style="border-radius:8px;display:block" alt="">` : ""}</td>
              <td style="padding:10px 12px 10px 4px;font:15px system-ui,sans-serif;color:#f3f1f8">
                <b>${esc(e.item.title)}</b><br><span style="color:#ff9cbc">${esc(line(e))}</span>
              </td>
            </tr>
          </table></td></tr>`
        )
        .join("")}`
    )
    .join("");
  const html = `<!doctype html><html><body style="margin:0;background:#0e0d14">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#0e0d14"><tr><td align="center" style="padding:24px 12px">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px">
      <tr><td style="font:800 24px system-ui,sans-serif;color:#fff">Salut ${esc(first)} 👋</td></tr>
      <tr><td style="font:15px system-ui,sans-serif;color:#9a94ab;padding-top:4px">Du nouveau dans tes séries :</td></tr>
      ${blocks}
      ${APP_URL ? `<tr><td style="padding:26px 0" align="center"><a href="${esc(APP_URL)}" style="background:#ff5d8f;color:#fff;text-decoration:none;font:700 15px system-ui,sans-serif;padding:12px 22px;border-radius:999px;display:inline-block">Ouvrir La Suite</a></td></tr>` : ""}
      <tr><td style="font:11px system-ui,sans-serif;color:#6b6680;padding-top:16px" align="center">Rappels désactivables dans l'app (Profil). Données TMDB.</td></tr>
    </table>
  </td></tr></table></body></html>`;
  const text = groups.map(([k, evs]) => `${HEAD[k]}\n${evs.map((e) => `- ${e.item.title} : ${line(e)}`).join("\n")}`).join("\n\n") + (APP_URL ? `\n\n${APP_URL}` : "");
  return { subject: subject(events), html, text };
}

export async function sendDigest(to, name, events) {
  const user = process.env.GMAIL_USER;
  const pass = process.env.GMAIL_APP_PASSWORD;
  if (!user || !pass) return false;
  const transport = nodemailer.createTransport({ service: "gmail", auth: { user, pass } });
  const { subject, html, text } = renderDigest(name, events);
  await transport.sendMail({ from: `"La Suite" <${user}>`, to, subject, html, text });
  return true;
}
