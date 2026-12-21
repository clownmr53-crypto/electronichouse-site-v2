// Electronic HOUSE — Cloudflare Pages (_worker.js), version du 04/10/2026 ; restauré le 20/10/2026 (perdu lors du passage au dépôt GitHub).
// Fichiers de vérification (Google, Bing, Yandex, Naver) -> contenu exact
// Google Merchant Center / Search Console (06/10/2026) : sans redéployer, poser le jeton en KV (EH_KV) :
//   site:google_verif_meta  = valeur(s) content="..." de la balise <meta name="google-site-verification"> (séparées par espace) -> injectée dans <head> de l'accueil
//   site:google_verif_files = nom(s) de fichier googleXXXXXXXXXXXXXXXX.html (séparés par espace) -> servi(s) à la racine
// /sitemap.xml     -> sitemap DYNAMIQUE Phase 6 : generee depuis l'API catalogue live
//   (pages statiques FR + EN, fiches /p/<slug> + /en/p/<slug>, lastmod = meta catalogue,
//    cache 1 h via Cache API, 503 si l'API est injoignable et sans cache)
// /api/chat, /inbox*  -> worker eh-whatsapp (liaison BOT)
// /img/*, /feeds/*    -> worker eh-catalog (liaison CATALOG)
// /tt/m/<id>.<ext>   -> médias du miroir TikTok (KV tt:m:<id>, écrits par eh-facebook, TTL 2 j) ; préfixe vérifié chez TikTok, jamais de redirection
// /ig/k/<c>/<id>.jpg -> robot Instagram (06/10/2026) : affiches/photos déjà en KV (liste blanche de préfixes, lecture seule)
// /api/submit         -> Google Apps Script (Sheet "Commandes"/"Newsletter"), URL dans APPS_SCRIPT_URL ou KV site:apps_script_url
// /studio*           -> worker eh-facebook (Electronic HOUSE Studio TikTok + OAuth TikTok), liaison FB ; jeton/KV restent dans eh-facebook
// le reste            -> fichiers statiques (pages /p/<id> générées, sitemap, robots), 404 propre sinon.
// Ce worker ne redirige JAMAIS vers WhatsApp : seuls les boutons du site le font.
const BOT_ORIGIN = "https://eh-whatsapp.domingohoreb.workers.dev";
const VERIF = {"/naverb15fec6eddf6694517699616b9c7efdc.html": ["naver-site-verification: naverb15fec6eddf6694517699616b9c7efdc.html", "text/html; charset=utf-8"], "/yandex_c99a6aa691b85dea.html": ["<html>\n    <head>\n        <meta http-equiv=\"Content-Type\" content=\"text/html; charset=UTF-8\">\n    </head>\n    <body>Verification: c99a6aa691b85dea</body>\n</html>", "text/html; charset=utf-8"], "/BingSiteAuth.xml": ["<?xml version=\"1.0\"?>\n<users>\n\t<user>33090AE020D2FAD88864055BC2F7EEB5</user>\n</users>", "application/xml; charset=utf-8"]};
VERIF["/google90da190dccd423ca.html"] = ["google-site-verification: google90da190dccd423ca.html", "text/html; charset=utf-8"];
const MOVED = {
  "/retours": "/retours-garantie",
  "/mentions": "/mentions-legales",
  "/conditions": "/conditions-de-vente",
  "/confidentialite": "/politique-de-confidentialite",
  "/cookies": "/politique-des-cookies",
  "/p/tel-iphone-14-pro-256go-venu-haut": "/p/tel-iphone-14-pro-256go-venu-bas", // ancienne ligne du catalogue Meta
  "/en/retours": "/en/retours-garantie",
  "/en/mentions": "/en/mentions-legales",
  "/en/conditions": "/en/conditions-de-vente",
  "/en/confidentialite": "/en/politique-de-confidentialite",
  "/en/cookies": "/en/politique-des-cookies",
};
const FB_ORIGIN = "https://eh-facebook.domingohoreb.workers.dev";
// /studio -> /tiktok/compose · /studio/<x> -> /tiktok/compose/<x> · /studio/tiktok/{start,callback,media/<id>} -> /tiktok/... (06/10/2026)
async function studio(req, env, url, p) {
  let t = null;
  if (p === "/studio" || p === "/studio/") t = "/tiktok/compose";
  else if (p.startsWith("/studio/tiktok/")) { t = p.slice(7); if (!/^\/tiktok\/(start|callback|media\/[A-Za-z0-9]{8,40})$/.test(t)) t = null; }
  else if (/^\/studio\/[A-Za-z0-9/_-]{1,80}$/.test(p)) t = "/tiktok/compose" + p.slice(7);
  if (!t) return notFound(env, url);
  const o = req.headers.get("Origin"), sfs = req.headers.get("Sec-Fetch-Site");
  if (req.method === "POST" && (sfs === "cross-site" || (o && o !== "null" && o !== url.origin))) return new Response("Forbidden", { status: 403 });
  const h = new Headers(req.headers);
  h.set("x-eh-studio-base", "/studio"); h.delete("x-eh-internal"); h.delete("Referer");
  if (o) h.set("Origin", FB_ORIGIN);
  const init = { method: req.method, headers: h, body: ["GET", "HEAD"].includes(req.method) ? undefined : req.body, redirect: "manual" };
  const target = FB_ORIGIN + t + url.search;
  const r = env.FB ? await env.FB.fetch(new Request(target, init)) : await fetch(target, init);
  const out = new Response(r.body, r);
  const loc = out.headers.get("Location");
  if (loc && loc.startsWith(FB_ORIGIN)) out.headers.set("Location", loc.slice(FB_ORIGIN.length) || "/");
  out.headers.set("X-Robots-Tag", "noindex");
  return out;
}
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });

function sameOrigin(req, url) {
  const o = req.headers.get("Origin");
  const sfs = req.headers.get("Sec-Fetch-Site");
  if (sfs && sfs !== "same-origin" && sfs !== "none") return false;
  if (o && o !== url.origin) return false;
  return true;
}

async function submit(req, env, url) {
  if (req.method !== "POST") return json({ ok: false, error: "method" }, 405);
  if (!sameOrigin(req, url)) return json({ ok: false, error: "forbidden" }, 403);
  const len = Number(req.headers.get("Content-Length") || 0);
  if (len > 8192) return json({ ok: false, error: "too_large" }, 413);
  const raw = await req.text();
  if (raw.length > 8192) return json({ ok: false, error: "too_large" }, 413);
  let data;
  try { data = JSON.parse(raw); } catch { return json({ ok: false, error: "bad_json" }, 400); }
  if (!data || typeof data !== "object" || Array.isArray(data)) return json({ ok: false, error: "bad_json" }, 400);
  if (data.website) return json({ ok: true, number: null }); // pot de miel : on fait semblant
  let target = env.APPS_SCRIPT_URL || "";
  if (!target && env.EH_KV) { try { target = (await env.EH_KV.get("site:apps_script_url")) || ""; } catch {} }
  if (!/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(target.trim())) return json({ ok: false, error: "not_configured" }, 503);
  data.ip = req.headers.get("CF-Connecting-IP") || "";
  data.token = env.EH_SUBMIT_SECRET || "";
  try {
    const r = await fetch(target.trim(), { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: JSON.stringify(data), redirect: "follow" });
    const t = await r.text();
    let o;
    try { o = JSON.parse(t); } catch { return json({ ok: false, error: "upstream" }, 502); }
    return json({ ok: !!o.ok, number: o.number || null, error: o.ok ? undefined : String(o.error || "refused").slice(0, 40) }, o.ok ? 200 : 400);
  } catch {
    return json({ ok: false, error: "upstream" }, 502);
  }
}

async function notFound(env, url) {
  const r = await env.ASSETS.fetch(new Request(new URL(url.pathname.startsWith("/en/") ? "/404" : "/404", url)));
  return new Response(r.ok ? r.body : "404", { status: 404, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
}

// Miroir TikTok (06/10/2026) : TikTok télécharge ici (PULL_FROM_URL) les images/vidéos des posts. Lecture seule du KV.
async function ttMedia(req, env, p) {
  const id = p.slice(6).replace(/\.(jpe?g|webp|mp4|mov)$/i, "");
  if (!/^[a-z0-9]{8,40}$/i.test(id) || !env.EH_KV) return new Response("not found", { status: 404 });
  const { value, metadata } = await env.EH_KV.getWithMetadata("tt:m:" + id, { type: "arrayBuffer" });
  if (!value) return new Response("not found", { status: 404, headers: { "Cache-Control": "no-store" } });
  const type = (metadata && metadata.mime) || "image/jpeg";
  const size = value.byteLength;
  const base = { "Content-Type": type, "Accept-Ranges": "bytes", "Cache-Control": "public, max-age=3600", "X-Robots-Tag": "noindex" };
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.get("Range") || "");
  if (m && (m[1] || m[2])) {
    let a = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2])), b = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
    if (a >= size || a > b) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
    return new Response(req.method === "HEAD" ? null : value.slice(a, b + 1), { status: 206, headers: { ...base, "Content-Range": `bytes ${a}-${b}/${size}`, "Content-Length": String(b - a + 1) } });
  }
  return new Response(req.method === "HEAD" ? null : value, { headers: { ...base, "Content-Length": String(size) } });
}

// Robot Instagram (06/10/2026) : Meta télécharge ici (image_url) les affiches déjà rendues en KV — aucune copie.
// Seuls ces préfixes sont lisibles : b=fb:poster:bcol: o=fb:poster:own: m=fb:poster:brand: s=fb:poster:safe: p=fb:phone_img:
const IG_KEYS = { b: "fb:poster:bcol:", o: "fb:poster:own:", m: "fb:poster:brand:", s: "fb:poster:safe:", p: "fb:phone_img:" };
async function igMedia(req, env, p) {
  const m = /^\/ig\/k\/([bomsp])\/([^/]{1,120})\.jpg$/.exec(p);
  let id = null; try { id = m && decodeURIComponent(m[2]); } catch {}
  if (!m || !id || !/^[a-z0-9:._-]{1,100}$/i.test(id) || !env.EH_KV) return new Response("not found", { status: 404 });
  const value = await env.EH_KV.get(IG_KEYS[m[1]] + id, { type: "arrayBuffer" });
  if (!value) return new Response("not found", { status: 404, headers: { "Cache-Control": "no-store" } });
  return new Response(req.method === "HEAD" ? null : value, { headers: { "Content-Type": "image/jpeg", "Content-Length": String(value.byteLength), "Cache-Control": "public, max-age=3600", "X-Robots-Tag": "noindex" } });
}


// Vérification Google pilotée par KV (06/10/2026) — voir en-tête. Lecture seule, valeurs filtrées.
async function kvList(env, key, re) {
  try { const v = env.EH_KV ? await env.EH_KV.get(key) : null; return String(v || "").split(/[\s,]+/).filter((x) => re.test(x)).slice(0, 5); } catch { return []; }
}
async function googleVerifFile(env, p) {
  const name = p.slice(1);
  const files = await kvList(env, "site:google_verif_files", /^google[0-9a-f]{8,32}\.html$/);
  if (!files.includes(name)) return null;
  return new Response("google-site-verification: " + name, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache" } });
}
async function withGoogleMeta(env, res) {
  if (res.status !== 200) return res;
  const tags = await kvList(env, "site:google_verif_meta", /^[A-Za-z0-9_-]{20,100}$/);
  if (!tags.length) return res;
  const html = tags.map((t) => `<meta name="google-site-verification" content="${t}">`).join("");
  return new HTMLRewriter().on("head", { element(e) { e.prepend(html, { html: true }); } }).transform(res);
}

// ---- V7 Centre de contrôle (14/10/2026) : réglages du site en KV (site:cfg:live, écrits par eh-relay depuis le tableau de bord)
// + compteur de visites / clics WhatsApp -> eh-relay /site/hit (liaison RELAY). Sans clé KV : site inchangé.
const ORIG = { wa_main: "2290159716716", wa_second: "2290153632000", phone: "+2290153632000", delivery_text: "Livraison partout au Bénin et dans le monde" };
let CFG = null, CFG_AT = 0, HITK = null;
async function siteCfg(env) {
  if (CFG_AT > Date.now() - 30000) return CFG;
  try { CFG = env.EH_KV ? await env.EH_KV.get("site:cfg:live", "json") : null; HITK = env.EH_KV ? await env.EH_KV.get("site:hit_key") : null; } catch { }
  CFG_AT = Date.now(); return CFG;
}
const BOTS = /bot|crawl|spider|slurp|preview|facebookexternalhit|whatsapp|curl|wget|python|headless|lighthouse|monitor/i;
function logHit(req, env, ctx, kind, path) {
  try {
    if (!env.RELAY || !HITK || BOTS.test(req.headers.get("user-agent") || "")) return;
    const ua = req.headers.get("user-agent") || "", ref = (() => { try { return new URL(req.headers.get("referer") || "").hostname; } catch { return ""; } })();
    const body = JSON.stringify({ kind, path, country: (req.cf && req.cf.country) || "", ref, device: /mobi|android|iphone/i.test(ua) ? "mobile" : "ordinateur" });
    const pr = env.RELAY.fetch("https://eh-relay.internal/site/hit", { method: "POST", headers: { "content-type": "application/json", "x-eh-hit": HITK }, body }).catch(() => { });
    if (ctx && ctx.waitUntil) ctx.waitUntil(pr);
  } catch { }
}
const TRACK = `<script>document.addEventListener("click",function(e){var a=e.target.closest&&e.target.closest('a[href*="wa.me"],a[href*="whatsapp.com"],a[href*="api.whatsapp"]');if(!a)return;try{navigator.sendBeacon("/api/hit",new Blob([JSON.stringify({kind:"wa",path:location.pathname})],{type:"application/json"}))}catch(x){}},true)</script>`;
function applyCfg(html, c) {
  const esc = (t) => String(t || "").replace(/[&<>"]/g, (x) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[x]);
  let css = "";
  if (c) {
    for (const r of c.replacements || []) if (r.from && r.from.length >= 3) html = html.split(r.from).join(r.to || "");
    if (c.delivery_text && c.delivery_text !== ORIG.delivery_text) html = html.split(ORIG.delivery_text).join(esc(c.delivery_text));
    if (c.phone && c.phone !== ORIG.phone) html = html.split("tel:" + ORIG.phone).join("tel:" + c.phone);
    if (c.wa_main && c.wa_main !== ORIG.wa_main) html = html.split("wa.me/" + ORIG.wa_main).join("wa.me/" + c.wa_main);
    if (c.wa_second && c.wa_second !== ORIG.wa_second) html = html.split("wa.me/" + ORIG.wa_second).join("wa.me/" + c.wa_second);
    if (c.show_prices === false) css += ".p,.price,p.price,.eh-price{display:none!important}";
    for (const id of c.hidden_products || []) if (/^[a-z0-9-]+$/.test(id)) css += `article.card:has(a[href="/p/${id}"]),article:has(a[href="/p/${id}"]){display:none!important}`;
    if (c.banner_on && c.banner_text) { css += "header.fixed,header[class*=fixed]{top:34px!important}body{padding-top:34px}"; html = html.replace(/<body([^>]*)>/i, (m) => m + `<div id="eh-banner" style="position:fixed;top:0;left:0;right:0;z-index:9999;height:34px;line-height:34px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;text-align:center;font:600 14px system-ui,sans-serif;color:#fff;background:${/^#[0-9a-f]{3,8}$/i.test(c.banner_color) ? c.banner_color : "#2f7bff"};padding:0 10px">${esc(c.banner_text)}</div>`); }
  }
  const inj = (css ? `<style id="eh-cfg">${css}</style>` : "") + TRACK;
  return html.replace(/<\/head>/i, inj + "</head>");
}
async function withCfg(req, env, ctx, res, p) {
  const ct = res.headers.get("content-type") || "";
  if (req.method !== "GET" || res.status !== 200) return res;
  if (p === "/js/eh-config.js") { const c = await siteCfg(env); if (!c) return res; let t = await res.text(); if (c.wa_main) t = t.split('"' + ORIG.wa_main + '"').join('"' + c.wa_main + '"'); if (c.wa_second) t = t.split('"' + ORIG.wa_second + '"').join('"' + c.wa_second + '"'); const h = new Headers(res.headers); h.delete("content-length"); h.set("cache-control", "no-cache"); return new Response(t, { status: 200, headers: h }); }
  if (!ct.includes("text/html")) return res;
  const c = await siteCfg(env); logHit(req, env, ctx, "view", p.replace(/\.html$/, "") || "/");
  const raw = await res.text(); const t = raw.includes("navigator.sendBeacon(\"/api/hit\"") ? raw : applyCfg(raw, c); /* pages du dépôt déjà rendues (bannière + suivi) : pas de double injection */ const h = new Headers(res.headers); h.delete("content-length"); h.delete("etag"); h.set("cache-control", "no-cache");
  return new Response(t, { status: 200, headers: h });
}


// ---- Phase 6 : sitemap dynamique (catalogue live, FR + EN) ----
const CATALOG_ORIGIN = "https://eh-catalog.domingohoreb.workers.dev";
// Pages statiques existantes dans le depot (panier exclu : Disallow dans robots.txt).
const SITEMAP_STATIC = ["/", "/produits", "/a-propos", "/contact", "/livraison", "/mentions-legales",
  "/conditions-de-vente", "/politique-de-confidentialite", "/politique-des-cookies", "/retours-garantie",
  "/credits-images", "/desinscription",
  "/en/", "/en/produits", "/en/a-propos", "/en/contact", "/en/livraison", "/en/mentions-legales",
  "/en/conditions-de-vente", "/en/politique-de-confidentialite", "/en/politique-des-cookies",
  "/en/retours-garantie", "/en/credits-images", "/en/desinscription"];
const escXml = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
async function sitemap(req, env, ctx) {
  const cache = caches.default;
  // Cle versionnee : l'ancienne entree servait Content-Type text/html
  // (Google refusait de lire le sitemap, 21/12/2026).
  const key = new Request(new URL("/sitemap.xml?v=2", req.url));
  try {
    const hit = await cache.match(key);
    if (hit) {
      const h = new Headers(hit.headers);
      h.set("Content-Type", "application/xml; charset=utf-8");
      return new Response(hit.body, { status: hit.status, headers: h });
    }
  } catch {}
  try {
    const meta = await (await fetch(CATALOG_ORIGIN + "/api/v1/meta")).json();
    const total = Number(meta.count) || 0;
    const pages = Math.max(1, Math.ceil(total / 100)); // l'API plafonne a 100 items/page
    const slugs = [];
    for (let pg = 1; pg <= pages; pg++) {
      const d = await (await fetch(CATALOG_ORIGIN + "/api/v1/products?per=100&page=" + pg)).json();
      for (const it of d.items || []) if (it.slug && /^[a-z0-9][a-z0-9-]*$/.test(it.slug)) slugs.push(it.slug);
    }
    const lm = String(meta.updated_at || "").slice(0, 10) || "2026-10-20";
    let xml = '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">';
    const add = (loc) => { xml += "<url><loc>https://electronichouse.pages.dev" + escXml(loc) + "</loc><lastmod>" + lm + "</lastmod></url>"; };
    for (const s of SITEMAP_STATIC) add(s);
    for (const s of SEO_SITEMAP_EXTRA) add(s);
    for (const slug of slugs) { add("/p/" + slug); add("/en/p/" + slug); }
    xml += "</urlset>";
    const res = new Response(xml, { headers: { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "public, max-age=3600" } });
    try { if (ctx && ctx.waitUntil) ctx.waitUntil(cache.put(key, res.clone())); } catch {}
    return res;
  } catch {
    return new Response("sitemap unavailable", { status: 503, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
  }
}

// ===== SEO VAGUE 1 (21/12/2026) — module a inserer dans _worker.js AVANT "export default" =====
// Principe : tout est genere cote serveur depuis l'API catalogue live (prix reels, aucun prix invente).
// - Fiches /p/<slug> et /en/p/<slug> : titre + description gabarit plan SEO, JSON-LD Product + BreadcrumbList,
//   hreflang FR/EN, fil d'Ariane visible, liens vers la page marque et produits voisins.
// - Pages marques /<marque> et /en/<marque> (16) + hub /guides et 4 guides, rendus serveur.
// - Sitemap : SEO_SITEMAP_EXTRA ajoute les nouvelles URLs.
// Aucune route existante n'est modifiee ; en cas d'erreur catalogue, le site retombe sur le comportement actuel.

const SEO_ORIGIN = "https://electronichouse.pages.dev";
const SEO_WA = "2290159716716"; // numero WhatsApp principal affiche par le site (meme valeur que ORIG.wa_main)

function seoEsc(s) {
  return String(s == null ? "" : s).replace(/[&<>"]/g, (x) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[x]));
}
function seoPrix(n) {
  const v = Number(n) || 0;
  return v > 0 ? v.toString().replace(/\B(?=(\d{3})+(?!\d))/g, " ") : "";
}
function seoHay(it) {
  return ((it.nom || "") + " " + (it.categorie || "") + " " + (it.famille || "") + " " + (it.slug || "")).toLowerCase();
}

// ---- Nom d'affichage propre (gabarit plan SEO §4) : marque + produit + caracteristique, sans rien inventer ----
function seoNom(it, lang) {
  let n = String(it.nom || "").trim();
  const cat = String(it.categorie || "");
  const hay = seoHay(it);
  // Etats lisibles
  const venu = /\bvenu\b/i.test(n) || /venu/i.test(cat);
  const scelle = /scell/i.test(n) || /scell/i.test(cat);
  n = n.replace(/\b(scelle|scellé|venu)\b/gi, "").replace(/\s{2,}/g, " ").trim();
  // Unites : 256gb -> 256 Go ; 256/8 -> 256 Go / 8 Go RAM
  n = n.replace(/(\d+)\s*gb\b/gi, "$1 Go").replace(/(\d+)\s*go\b/gi, "$1 Go");
  n = n.replace(/(\d+)\/(\d+)(\+\d+)?\b/g, (m, a, b, c) => a + " Go / " + b + (c || "") + " Go RAM");
  n = n.replace(/(\d+)\s*mm\b/gi, "$1 mm");
  // Prefixes marque quand le nom brut ne la porte pas
  if (/apple watch/i.test(cat)) n = n.replace(/^serie/i, "Series").replace(/^série/i, "Series"), n = "Apple Watch " + n;
  else if (/ecrans/i.test(cat)) n = (lang === "en" ? "iPhone screen " : "Écran iPhone ") + n + (lang === "en" ? " (spare part)" : " (pièce détachée)");
  else if (/iphone/i.test(cat) && !/iphone/i.test(n)) n = "iPhone " + n;
  else if (/samsung/i.test(cat) && !/samsung|galaxy/i.test(n)) n = "Samsung " + n;
  else if (/pixel/i.test(cat) && !/pixel/i.test(n)) n = "Google Pixel " + n;
  else if (/^pixel\b/i.test(n)) n = "Google " + n;
  // Durees digitales FR
  if (lang === "fr") {
    n = n.replace(/(\d+)\s*months?\b/gi, "$1 mois").replace(/(\d+)\s*years?\b/gi, "$1 an").replace(/\b1 an\b/g, "1 an");
    n = n.replace(/\bScreen\b/g, "(écran partagé)");
  } else {
    n = n.replace(/(\d+)\s*mois\b/gi, "$1 months");
  }
  n = n.replace(/\s{2,}/g, " ").trim();
  let etat = "";
  if (scelle) etat = lang === "en" ? " (brand new, sealed)" : " (neuf scellé)";
  else if (venu) etat = lang === "en" ? " (checked pre-owned)" : " (occasion vérifiée)";
  return n + etat;
}

function seoMarqueDe(it) {
  const hay = seoHay(it);
  for (const b of SEO_BRANDS) if (b.re.test(hay)) return b;
  return null;
}

// ---- Catalogue (cache 1 h, meme origine API que le sitemap) ----
async function seoCatalog(env, ctx) {
  const cache = caches.default;
  const key = new Request(SEO_ORIGIN + "/seo-catalog-cache.json");
  try { const hit = await cache.match(key); if (hit) return await hit.json(); } catch {}
  const meta = await (await fetch(CATALOG_ORIGIN + "/api/v1/meta")).json();
  const total = Number(meta.count) || 0;
  const pages = Math.max(1, Math.ceil(total / 100));
  const items = [];
  for (let pg = 1; pg <= pages; pg++) {
    const d = await (await fetch(CATALOG_ORIGIN + "/api/v1/products?per=100&page=" + pg)).json();
    for (const it of d.items || []) if (it.slug) items.push(it);
  }
  const out = { items, updated_at: meta.updated_at || "" };
  try {
    const res = new Response(JSON.stringify(out), { headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=3600" } });
    if (ctx && ctx.waitUntil) ctx.waitUntil(cache.put(key, res));
  } catch {}
  return out;
}
async function seoProduit(slug) {
  try {
    const r = await fetch(CATALOG_ORIGIN + "/api/v1/p/" + slug);
    if (!r.ok) return null;
    const d = await r.json();
    if (!d || !d.nom) return null;
    return { slug, nom: d.nom, prix: d.prix_fcfa, dispo: d.dispo, categorie: d.categorie || "", famille: d.famille || "", type: d.type || "", image: d.image || "", garantie: d.garantie || "" };
  } catch { return null; }
}

// ---- Fiche produit : gabarits titre/description + JSON-LD ----
function seoFicheData(it, lang, slug) {
  const nom = seoNom(it, lang);
  const prix = seoPrix(it.prix);
  const fr = lang === "fr";
  const title = prix
    ? nom + " — " + prix + " F" + (fr ? " · Electronic HOUSE" : " | Electronic HOUSE")
    : nom + (fr ? " · Electronic HOUSE" : " | Electronic HOUSE");
  const desc = prix
    ? (fr
      ? nom + " disponible à Cotonou. Prix : " + prix + " F, paiement à la livraison ou Mobile Money. Commandez sur WhatsApp, réponse rapide."
      : nom + " available in Cotonou, Benin. " + prix + " FCFA, pay on delivery or Mobile Money. Order on WhatsApp.")
    : (fr
      ? nom + " chez Electronic HOUSE, Cotonou. Prix sur demande, commande sur WhatsApp, réponse rapide."
      : nom + " at Electronic HOUSE, Cotonou. Price on request, order on WhatsApp.");
  const url = SEO_ORIGIN + (fr ? "/p/" : "/en/p/") + slug;
  const brand = seoMarqueDe(it);
  const product = {
    "@context": "https://schema.org", "@type": "Product", name: nom, description: desc, sku: slug, url,
  };
  if (it.image && /^https:\/\//.test(it.image)) product.image = [it.image];
  if (brand) product.brand = { "@type": "Brand", name: brand.nom };
  if (Number(it.prix) > 0) {
    product.offers = { "@type": "Offer", url, priceCurrency: "XOF", price: Number(it.prix), itemCondition: /venu|occasion/i.test(nom) ? "https://schema.org/UsedCondition" : "https://schema.org/NewCondition", seller: { "@type": "Organization", name: "Electronic HOUSE" } };
    if (it.dispo === "oui") product.offers.availability = "https://schema.org/InStock";
  }
  const crumbs = [{ "@type": "ListItem", position: 1, name: fr ? "Accueil" : "Home", item: SEO_ORIGIN + (fr ? "/" : "/en/") }];
  if (brand) crumbs.push({ "@type": "ListItem", position: 2, name: brand.nom, item: SEO_ORIGIN + (fr ? "/" : "/en/") + brand.slug });
  crumbs.push({ "@type": "ListItem", position: crumbs.length + 1, name: nom, item: url });
  const breadcrumb = { "@context": "https://schema.org", "@type": "BreadcrumbList", itemListElement: crumbs };
  return { nom, prix, title, desc, url, brand, jsonld: [product, breadcrumb] };
}

function seoFicheExtraHtml(data, lang, voisins) {
  const fr = lang === "fr";
  const base = fr ? "" : "/en";
  let h = '<nav aria-label="breadcrumb" style="font-size:.9em;margin:.5em 0"><a href="' + base + '/">' + (fr ? "Accueil" : "Home") + "</a>";
  if (data.brand) h += ' › <a href="' + base + "/" + data.brand.slug + '">' + seoEsc(data.brand.nom) + "</a>";
  h += " › <span>" + seoEsc(data.nom) + "</span></nav>";
  if (data.brand) h += '<p><a href="' + base + "/" + data.brand.slug + '">' + (fr ? "Voir tous les produits " : "See all ") + seoEsc(data.brand.nom) + (fr ? "" : " products") + " →</a></p>";
  if (voisins && voisins.length) {
    h += '<section><h2>' + (fr ? "Produits voisins" : "Related products") + "</h2><ul>";
    for (const v of voisins) h += '<li><a href="' + base + "/p/" + v.slug + '">' + seoEsc(seoNom(v, lang)) + "</a>" + (seoPrix(v.prix) ? " — " + seoPrix(v.prix) + " F" : "") + "</li>";
    h += "</ul></section>";
  }
  return h;
}

// Applique le SEO serveur sur la reponse fiche (template ou statique). HTMLRewriter, aucun JS client requis.
function seoApplyFiche(res, data, lang, voisins) {
  const fr = lang === "fr";
  const slug = data.url.split("/p/")[1];
  const ld = data.jsonld.map((o) => '<script type="application/ld+json">' + JSON.stringify(o) + "</" + "script>").join("");
  const extra = seoFicheExtraHtml(data, lang, voisins);
  const rw = new HTMLRewriter()
    .on("title", { element(e) { e.setInnerContent(data.title); } })
    .on('meta[name="description"]', { element(e) { e.setAttribute("content", data.desc); } })
    .on('meta[property="og:title"]', { element(e) { e.setAttribute("content", data.title); } })
    .on('meta[property="og:description"]', { element(e) { e.setAttribute("content", data.desc); } })
    .on('meta[property="og:url"]', { element(e) { e.setAttribute("content", data.url); } })
    .on('meta[property="og:type"]', { element(e) { e.setAttribute("content", "product"); } })
    .on('link[rel="canonical"]', { element(e) { e.setAttribute("href", data.url); } })
    .on('link[rel="alternate"]', { element(e) { e.remove(); } })
    .on('script[type="application/ld+json"]', { element(e) { e.remove(); } })
    .on("head", {
      element(e) {
        e.append('<link rel="alternate" hreflang="fr" href="' + SEO_ORIGIN + "/p/" + slug + '"><link rel="alternate" hreflang="en" href="' + SEO_ORIGIN + "/en/p/" + slug + '"><link rel="alternate" hreflang="x-default" href="' + SEO_ORIGIN + "/p/" + slug + '">' + ld, { html: true });
      },
    })
    .on("#eh-p-nom", { element(e) { e.setInnerContent(data.nom); } })
    .on("main", { element(e) { e.append(extra, { html: true }); } });
  return rw.transform(res);
}

// ---- Pages marques / categories (16) ----
const SEO_BRANDS = [
  { slug: "netflix", nom: "Netflix", re: /netflix/, fr: { h1: "Abonnement Netflix au Bénin — prix en FCFA", intro: "Abonnements Netflix activés rapidement après paiement Mobile Money, avec aide en français. Choisissez la durée qui vous convient : le prix exact est affiché sur chaque offre.", guide: "1 mois pour essayer, 3 mois pour le meilleur équilibre, 12 mois pour le prix mensuel le plus bas. L'offre « écran partagé » donne accès à un profil sur un compte partagé ; l'offre Premium Ultra HD convient aux grandes TV 4K.", faq: [["Comment payer ?", "Par Mobile Money (MTN, Moov) ou espèces à la livraison pour les produits physiques. L'activation suit immédiatement la confirmation du paiement."], ["En combien de temps mon abonnement est-il actif ?", "En général quelques minutes après le paiement, pendant nos heures d'ouverture (24h/24)."], ["Puis-je regarder sur ma TV ?", "Oui : TV connectée, téléphone, tablette et ordinateur sont compatibles."] ] },
    en: { h1: "Netflix subscription in Benin — prices in FCFA", intro: "Netflix subscriptions activated quickly after Mobile Money payment, with support in English and French. Pick your duration: the exact price is shown on each offer.", guide: "1 month to try, 3 months for the best balance, 12 months for the lowest monthly price. The shared-screen offer gives you one profile on a shared account; Premium Ultra HD suits large 4K TVs.", faq: [["How do I pay?", "Mobile Money (MTN, Moov) or cash on delivery for physical products. Activation follows payment confirmation right away."], ["How fast is activation?", "Usually within minutes after payment, 24/7."], ["Can I watch on my TV?", "Yes: smart TVs, phones, tablets and computers are all supported."] ] } },
  { slug: "iphone", nom: "iPhone", re: /iphone|ecrans \(pieces/, fr: { h1: "iPhone au Bénin — prix en FCFA", intro: "iPhone neufs et occasions vérifiées, prix fermes en FCFA affichés sur chaque modèle. À la remise, vous vérifiez l'allumage, l'état et l'absence de compte iCloud.", guide: "Budget serré : les iPhone 11 à 13 restent excellents au quotidien. Photo et longévité : iPhone 14 et plus récents. Le stockage 256 Go est le choix sûr si vous gardez beaucoup de photos et vidéos.", faq: [["Les iPhone d'occasion sont-ils vérifiés ?", "Oui : allumage, état, batterie et absence de compte iCloud sont vérifiés avec vous à la remise."], ["Puis-je payer à la livraison ?", "Oui, à Cotonou et environs ; Mobile Money partout au Bénin."], ["Vendez-vous aussi les écrans iPhone ?", "Oui, les écrans de remplacement figurent dans la liste ci-dessous, clairement étiquetés « pièce détachée »."] ] },
    en: { h1: "iPhone in Benin — prices in FCFA", intro: "New and checked pre-owned iPhones, firm FCFA prices shown on every model. On handover you check power-on, condition and that no iCloud account is attached.", guide: "Tight budget: iPhone 11 to 13 remain great daily phones. Camera and longevity: iPhone 14 and newer. 256 GB is the safe pick if you keep many photos and videos.", faq: [["Are pre-owned iPhones checked?", "Yes: power-on, condition, battery and iCloud status are checked with you on handover."], ["Can I pay on delivery?", "Yes in Cotonou and surroundings; Mobile Money anywhere in Benin."], ["Do you sell iPhone screens too?", "Yes, replacement screens are listed below, clearly labelled as spare parts."] ] } },
  { slug: "samsung", nom: "Samsung", re: /samsung|galaxy/, fr: { h1: "Samsung Galaxy au Bénin — prix en FCFA", intro: "Samsung Galaxy neufs scellés et occasions vérifiées, prix fermes en FCFA. Des Galaxy A accessibles aux modèles haut de gamme.", guide: "Galaxy A : le meilleur rapport qualité-prix pour le quotidien. Galaxy S : photo et puissance maximales. Vérifiez la RAM (8 Go et plus pour durer) et le stockage (256 Go si possible).", faq: [["Neuf scellé ou occasion ?", "Chaque fiche précise l'état : « neuf scellé » = boîte d'origine fermée ; « occasion vérifiée » = testé avec vous à la remise."], ["Paiement à la livraison ?", "Oui à Cotonou et environs, Mobile Money partout au Bénin."] ] },
    en: { h1: "Samsung Galaxy in Benin — prices in FCFA", intro: "Brand-new sealed and checked pre-owned Samsung Galaxy phones, firm FCFA prices. From affordable Galaxy A models to flagships.", guide: "Galaxy A: best value for everyday use. Galaxy S: top camera and power. Check RAM (8 GB+ to last) and storage (256 GB if possible).", faq: [["New sealed or pre-owned?", "Each listing states the condition: sealed = original box unopened; checked pre-owned = tested with you on handover."], ["Pay on delivery?", "Yes in Cotonou and surroundings; Mobile Money anywhere in Benin."] ] } },
  { slug: "spotify", nom: "Spotify", re: /spotify/, fr: { h1: "Abonnement Spotify au Bénin — prix en FCFA", intro: "Spotify Premium sans publicité, activé rapidement après paiement Mobile Money. Écoutez hors ligne, en haute qualité.", guide: "3 mois pour commencer, 12 mois pour le prix mensuel le plus bas. L'activation se fait sur votre compte Spotify existant ou un nouveau compte créé avec vous.", faq: [["Faut-il un compte Spotify ?", "Nous activons sur votre compte existant ou nous vous aidons à en créer un."], ["Paiement ?", "Mobile Money ; activation quelques minutes après confirmation."] ] },
    en: { h1: "Spotify subscription in Benin — prices in FCFA", intro: "Spotify Premium without ads, activated quickly after Mobile Money payment. Offline listening in high quality.", guide: "3 months to start, 12 months for the lowest monthly price. Activation on your existing Spotify account or a new one created with you.", faq: [["Do I need a Spotify account?", "We activate on your existing account or help you create one."], ["Payment?", "Mobile Money; activation within minutes of confirmation."] ] } },
  { slug: "smartphones", nom: "Smartphones", re: /__telephones__/, fr: { h1: "Smartphones au Bénin — prix en FCFA", intro: "Tout le catalogue téléphones Electronic HOUSE : Samsung, iPhone, Tecno, Infinix, Xiaomi, Redmi, Pixel et plus. Prix fermes en FCFA, paiement à la livraison à Cotonou.", guide: "Petit budget (moins de 80 000 F) : Tecno, Infinix et Redmi d'entrée de gamme. Milieu de gamme : Galaxy A, Redmi Note, Pixel d'occasion vérifiée. Haut de gamme : iPhone récents et Galaxy S. Regardez d'abord la RAM (8 Go pour durer) puis le stockage.", faq: [["Puis-je payer à la livraison ?", "Oui à Cotonou et environs ; Mobile Money partout au Bénin."], ["Les occasions sont-elles vérifiées ?", "Oui : allumage, état et absence de compte verrouillé vérifiés avec vous."], ["Livraison hors de Cotonou ?", "Oui, partout au Bénin ; frais selon la destination, confirmés sur WhatsApp avant paiement."] ] },
    en: { h1: "Smartphones in Benin — prices in FCFA", intro: "The full Electronic HOUSE phone catalogue: Samsung, iPhone, Tecno, Infinix, Xiaomi, Redmi, Pixel and more. Firm FCFA prices, pay on delivery in Cotonou.", guide: "Small budget (under 80,000 F): entry-level Tecno, Infinix and Redmi. Mid-range: Galaxy A, Redmi Note, checked pre-owned Pixel. Flagship: recent iPhones and Galaxy S. Check RAM first (8 GB to last), then storage.", faq: [["Can I pay on delivery?", "Yes in Cotonou and surroundings; Mobile Money anywhere in Benin."], ["Are pre-owned phones checked?", "Yes: power-on, condition and account-lock status checked with you."], ["Delivery outside Cotonou?", "Yes, anywhere in Benin; fees depend on destination and are confirmed on WhatsApp before payment."] ] } },
  { slug: "tecno", nom: "Tecno", re: /tecno/, fr: { h1: "Tecno au Bénin — prix en FCFA", intro: "Smartphones Tecno au meilleur prix, prix fermes en FCFA. Idéaux pour un premier smartphone ou un budget maîtrisé.", guide: "Les Tecno Spark et Camon offrent de grands écrans et de bonnes batteries pour le prix. Visez 128 Go de stockage et 4 à 8 Go de RAM selon votre usage.", faq: [["Paiement à la livraison ?", "Oui à Cotonou et environs ; Mobile Money partout au Bénin."]] },
    en: { h1: "Tecno in Benin — prices in FCFA", intro: "Tecno smartphones at the best price, firm FCFA prices. Ideal as a first smartphone or on a tight budget.", guide: "Tecno Spark and Camon models offer large screens and strong batteries for the price. Aim for 128 GB storage and 4–8 GB RAM.", faq: [["Pay on delivery?", "Yes in Cotonou and surroundings; Mobile Money anywhere in Benin."]] } },
  { slug: "xiaomi-redmi", nom: "Xiaomi / Redmi", re: /xiaomi|redmi|poco/, fr: { h1: "Xiaomi et Redmi au Bénin — prix en FCFA", intro: "Xiaomi et Redmi : le meilleur rapport qualité-prix du marché, prix fermes en FCFA affichés sur chaque modèle.", guide: "Redmi 13C/14C/15 : l'essentiel bien fait à petit prix. Redmi Note : écrans et photos supérieurs. 256 Go / 8 Go RAM est la configuration qui dure.", faq: [["Paiement à la livraison ?", "Oui à Cotonou et environs ; Mobile Money partout au Bénin."]] },
    en: { h1: "Xiaomi and Redmi in Benin — prices in FCFA", intro: "Xiaomi and Redmi: the best value on the market, firm FCFA prices on every model.", guide: "Redmi 13C/14C/15: the essentials done well at a low price. Redmi Note: better screens and cameras. 256 GB / 8 GB RAM is the configuration that lasts.", faq: [["Pay on delivery?", "Yes in Cotonou and surroundings; Mobile Money anywhere in Benin."]] } },
  { slug: "infinix", nom: "Infinix", re: /infinix/, fr: { h1: "Infinix au Bénin — prix en FCFA", intro: "Smartphones Infinix Hot et Note, grands écrans et grosses batteries, prix fermes en FCFA.", guide: "Infinix Hot : petit prix, grand écran. Infinix Note : plus de puissance et de stockage. Vérifiez la RAM (8 Go) pour un usage fluide au quotidien.", faq: [["Paiement à la livraison ?", "Oui à Cotonou et environs ; Mobile Money partout au Bénin."]] },
    en: { h1: "Infinix in Benin — prices in FCFA", intro: "Infinix Hot and Note smartphones, large screens and big batteries, firm FCFA prices.", guide: "Infinix Hot: low price, big screen. Infinix Note: more power and storage. Check RAM (8 GB) for smooth daily use.", faq: [["Pay on delivery?", "Yes in Cotonou and surroundings; Mobile Money anywhere in Benin."]] } },
  { slug: "google-pixel", nom: "Google Pixel", re: /pixel/, fr: { h1: "Google Pixel au Bénin — prix en FCFA", intro: "Google Pixel neufs et occasions vérifiées : la photo exceptionnelle de Google, prix fermes en FCFA.", guide: "Les Pixel excellent en photo, surtout de nuit. Un Pixel 6 ou 7 d'occasion vérifiée offre une qualité photo de haut de gamme à prix doux. Mises à jour Android directes de Google.", faq: [["Les Pixel d'occasion sont-ils vérifiés ?", "Oui : allumage, état et absence de compte Google verrouillé vérifiés avec vous."], ["Paiement à la livraison ?", "Oui à Cotonou et environs."]] },
    en: { h1: "Google Pixel in Benin — prices in FCFA", intro: "New and checked pre-owned Google Pixel phones: Google's outstanding camera, firm FCFA prices.", guide: "Pixels excel at photography, especially at night. A checked pre-owned Pixel 6 or 7 gives flagship camera quality at a gentle price. Android updates straight from Google.", faq: [["Are pre-owned Pixels checked?", "Yes: power-on, condition and Google account-lock status checked with you."], ["Pay on delivery?", "Yes in Cotonou and surroundings."]] } },
  { slug: "iptv", nom: "IPTV", re: /iptv/, fr: { h1: "Abonnement IPTV au Bénin — prix en FCFA", intro: "Abonnements IPTV compatibles TV, téléphone et box, activation rapide après paiement Mobile Money, aide à l'installation en français.", guide: "1 mois pour tester votre connexion, 12 mois pour le meilleur prix. Prévoyez une connexion stable (fibre ou 4G correcte) pour une image fluide en HD. Nous vous aidons à installer sur Smart TV, Android TV, téléphone ou box.", faq: [["Sur quels appareils ?", "Smart TV, Android TV, boîtiers, téléphones et ordinateurs."], ["Comment payer ?", "Mobile Money ; activation quelques minutes après confirmation."], ["Aide à l'installation ?", "Oui, en français, par WhatsApp, étape par étape."]] },
    en: { h1: "IPTV subscription in Benin — prices in FCFA", intro: "IPTV subscriptions for TV, phone and box, fast activation after Mobile Money payment, setup help in English and French.", guide: "1 month to test your connection, 12 months for the best price. A stable connection (fibre or decent 4G) gives smooth HD. We help you install on Smart TV, Android TV, phone or box.", faq: [["Which devices?", "Smart TVs, Android TV, boxes, phones and computers."], ["How do I pay?", "Mobile Money; activation within minutes of confirmation."], ["Setup help?", "Yes, step by step on WhatsApp."]] } },
  { slug: "google-one", nom: "Google One", re: /google one|googleone/, fr: { h1: "Google One au Bénin — prix en FCFA", intro: "Google One : plus de stockage pour Gmail, Drive et Google Photos, activé sur votre compte Google après paiement Mobile Money.", guide: "100 Go suffisent pour la plupart des usages ; 200 Go et plus si vous sauvegardez beaucoup de photos et vidéos. L'abonnement s'active sur votre compte existant, sans perdre vos fichiers.", faq: [["Mon compte actuel est-il conservé ?", "Oui, l'abonnement s'ajoute à votre compte Google existant."], ["Paiement ?", "Mobile Money ; activation rapide après confirmation."]] },
    en: { h1: "Google One in Benin — prices in FCFA", intro: "Google One: more storage for Gmail, Drive and Google Photos, activated on your Google account after Mobile Money payment.", guide: "100 GB suits most people; 200 GB+ if you back up many photos and videos. The plan is added to your existing account, files untouched.", faq: [["Do I keep my current account?", "Yes, the plan is added to your existing Google account."], ["Payment?", "Mobile Money; fast activation after confirmation."]] } },
  { slug: "office-365", nom: "Office 365", re: /office|microsoft 365/, fr: { h1: "Microsoft Office et Office 365 — prix en FCFA", intro: "Licences Microsoft Office (Word, Excel, PowerPoint) et Office 365, activation immédiate, prix fermes en FCFA.", guide: "Office 365 : abonnement avec mises à jour continues et OneDrive. Office 2021/2024 : licence perpétuelle, un seul paiement. Choisissez selon votre durée d'usage.", faq: [["Activation immédiate ?", "Oui, la clé est livrée après paiement avec le guide d'installation."], ["Sur combien d'ordinateurs ?", "Chaque fiche précise le nombre d'appareils inclus."]] },
    en: { h1: "Microsoft Office and Office 365 — prices in FCFA", intro: "Microsoft Office licences (Word, Excel, PowerPoint) and Office 365, instant activation, firm FCFA prices.", guide: "Office 365: subscription with continuous updates and OneDrive. Office 2021/2024: perpetual licence, one payment. Choose by how long you will use it.", faq: [["Instant activation?", "Yes, the key is delivered after payment with an installation guide."], ["How many computers?", "Each listing states how many devices are included."]] } },
  { slug: "licences-windows", nom: "Windows", re: /windows/, fr: { h1: "Licence Windows 11 et 10 — prix en FCFA", intro: "Clés Windows 11/10 Pro et OEM pour activer votre PC, activation immédiate, prix fermes en FCFA, guide d'installation inclus.", guide: "OEM : lié à un seul PC, le moins cher. Pro : fonctions avancées (BitLocker, Bureau à distance). Vérifiez la compatibilité de votre PC avec Windows 11 avant l'achat.", faq: [["La clé fonctionne-t-elle pour Windows 11 ?", "Chaque fiche précise les versions compatibles (10, 11 ou les deux)."], ["Guide d'installation ?", "Oui, fourni avec la clé, aide en français sur WhatsApp."]] },
    en: { h1: "Windows 11 and 10 licences — prices in FCFA", intro: "Windows 11/10 Pro and OEM keys to activate your PC, instant activation, firm FCFA prices, installation guide included.", guide: "OEM: tied to one PC, cheapest. Pro: advanced features (BitLocker, Remote Desktop). Check your PC's Windows 11 compatibility before buying.", faq: [["Does the key work for Windows 11?", "Each listing states compatible versions (10, 11 or both)."], ["Installation guide?", "Yes, included with the key, WhatsApp help available."]] } },
  { slug: "antivirus", nom: "Antivirus", re: /eset|kaspersky|norton|mcafee|antivirus|bitdefender|avast|avg|ccleaner/, fr: { h1: "Antivirus au Bénin — prix en FCFA", intro: "Antivirus ESET, Kaspersky, Norton et autres : licences officielles 1 an et plus, activation assistée, prix fermes en FCFA.", guide: "ESET Internet Security : léger et complet, notre recommandation la plus fréquente. Choisissez le nombre d'appareils (1 PC, ou packs multi-appareils) et la durée.", faq: [["Licences officielles ?", "Oui, clés officielles avec activation assistée."], ["Combien d'appareils ?", "Chaque fiche précise PC, mobile ou pack multi-appareils."]] },
    en: { h1: "Antivirus in Benin — prices in FCFA", intro: "ESET, Kaspersky, Norton and other antivirus: official 1-year+ licences, assisted activation, firm FCFA prices.", guide: "ESET Internet Security: light and complete, our most frequent recommendation. Choose device count (1 PC or multi-device packs) and duration.", faq: [["Official licences?", "Yes, official keys with assisted activation."], ["How many devices?", "Each listing states PC, mobile or multi-device pack."]] } },
  { slug: "tablettes", nom: "Tablettes", re: /tablette|tablet|ipad/, fr: { h1: "Tablettes au Bénin — prix en FCFA", intro: "Tablettes pour l'école, le travail et les loisirs, prix fermes en FCFA affichés sur chaque modèle.", guide: "Pour les cours et la lecture : un modèle simple suffit. Pour le dessin ou le travail : visez plus de RAM et un grand stockage.", faq: [["Paiement à la livraison ?", "Oui à Cotonou et environs ; Mobile Money partout au Bénin."]] },
    en: { h1: "Tablets in Benin — prices in FCFA", intro: "Tablets for school, work and leisure, firm FCFA prices on every model.", guide: "For classes and reading: a simple model is enough. For drawing or work: aim for more RAM and larger storage.", faq: [["Pay on delivery?", "Yes in Cotonou and surroundings; Mobile Money anywhere in Benin."]] } },
  { slug: "accessoires", nom: "Accessoires", re: /apple watch|montre|watch|écouteur|ecouteur|airpod|chargeur|coque|buds|serie \d|serie se|serie ultra/, fr: { h1: "Accessoires et montres connectées — prix en FCFA", intro: "Montres connectées Apple Watch, écouteurs, chargeurs et accessoires, prix fermes en FCFA.", guide: "Apple Watch : Series SE pour le prix, Series 9/10 et Ultra pour les fonctions sport et santé avancées. Vérifiez la taille du boîtier (40 à 49 mm) selon votre poignet.", faq: [["Les montres sont-elles neuves scellées ?", "Chaque fiche précise l'état ; les Apple Watch listées sont neuves scellées sauf mention contraire."], ["Paiement à la livraison ?", "Oui à Cotonou et environs."]] },
    en: { h1: "Accessories and smartwatches — prices in FCFA", intro: "Apple Watch smartwatches, earbuds, chargers and accessories, firm FCFA prices.", guide: "Apple Watch: Series SE for price, Series 9/10 and Ultra for advanced sport and health features. Check case size (40–49 mm) for your wrist.", faq: [["Are the watches brand new sealed?", "Each listing states the condition; listed Apple Watches are new sealed unless stated otherwise."], ["Pay on delivery?", "Yes in Cotonou and surroundings."]] } },
];
function seoBrandItems(brand, items) {
  if (brand.slug === "smartphones") return items.filter((i) => i.type === "telephone");
  return items.filter((i) => brand.re.test(seoHay(i)));
}

function seoPageShell(lang, title, desc, canonical, bodyHtml, jsonld) {
  const fr = lang === "fr";
  const ld = (jsonld || []).map((o) => '<script type="application/ld+json">' + JSON.stringify(o) + "</" + "script>").join("");
  const slugPath = canonical.replace(SEO_ORIGIN, "");
  const frPath = slugPath.startsWith("/en/") ? slugPath.slice(3) : slugPath;
  const enPath = slugPath.startsWith("/en/") ? slugPath : "/en" + slugPath;
  return "<!doctype html><html lang=\"" + lang + "\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">"
    + "<title>" + seoEsc(title) + "</title><meta name=\"description\" content=\"" + seoEsc(desc) + "\">"
    + "<link rel=\"canonical\" href=\"" + canonical + "\">"
    + "<link rel=\"alternate\" hreflang=\"fr\" href=\"" + SEO_ORIGIN + frPath + "\"><link rel=\"alternate\" hreflang=\"en\" href=\"" + SEO_ORIGIN + enPath + "\"><link rel=\"alternate\" hreflang=\"x-default\" href=\"" + SEO_ORIGIN + frPath + "\">"
    + "<meta property=\"og:type\" content=\"website\"><meta property=\"og:site_name\" content=\"Electronic HOUSE\"><meta property=\"og:title\" content=\"" + seoEsc(title) + "\"><meta property=\"og:description\" content=\"" + seoEsc(desc) + "\"><meta property=\"og:url\" content=\"" + canonical + "\">"
    + "<link rel=\"stylesheet\" href=\"https://fonts.googleapis.com/css2?family=Sora:wght@600;700&display=swap\"><link rel=\"stylesheet\" href=\"/css/eh-site.css?v=172bfd01\">"
    + ld + "</head><body><header><p><a href=\"" + (fr ? "/" : "/en/") + "\">Electronic HOUSE</a> · <a href=\"" + (fr ? "/produits" : "/en/produits") + "\">" + (fr ? "Tous les produits" : "All products") + "</a></p></header><main id=\"main\">"
    + bodyHtml
    + "</main><footer><p>Electronic HOUSE — Cotonou, Bénin · <a href=\"https://wa.me/" + SEO_WA + "\">WhatsApp</a></p></footer></body></html>";
}

function seoBrandPage(brand, lang, items) {
  const fr = lang === "fr";
  const t = brand[lang];
  const base = fr ? "" : "/en";
  const list = seoBrandItems(brand, items).slice().sort((a, b) => (Number(a.prix) || 1e12) - (Number(b.prix) || 1e12));
  const min = list.find((i) => Number(i.prix) > 0);
  const title = t.h1 + " | Electronic HOUSE";
  const desc = (fr ? brand.nom + " au Bénin : " + list.length + " produits" + (min ? " dès " + seoPrix(min.prix) + " F" : "") + ", prix fermes en FCFA, commande WhatsApp, paiement à la livraison."
    : brand.nom + " in Benin: " + list.length + " products" + (min ? " from " + seoPrix(min.prix) + " FCFA" : "") + ", firm prices, WhatsApp ordering, pay on delivery.");
  let h = '<nav aria-label="breadcrumb"><a href="' + base + '/">' + (fr ? "Accueil" : "Home") + "</a> › <span>" + seoEsc(brand.nom) + "</span></nav>";
  h += "<h1>" + seoEsc(t.h1) + "</h1><p>" + seoEsc(t.intro) + "</p>";
  if (min) h += "<p><strong>" + (fr ? "À partir de " : "From ") + seoPrix(min.prix) + " F</strong> · " + list.length + (fr ? " produits" : " products") + "</p>";
  h += '<section><h2>' + (fr ? "Nos produits " : "Our ") + seoEsc(brand.nom) + (fr ? "" : " products") + "</h2>";
  for (const it of list) {
    const p = seoPrix(it.prix);
    h += '<article><h3><a href="' + base + "/p/" + it.slug + '">' + seoEsc(seoNom(it, lang)) + "</a></h3>"
      + (p ? '<p class="price">' + p + " F</p>" : "<p>" + (fr ? "Prix sur demande" : "Price on request") + "</p>")
      + '<p><a href="https://wa.me/' + SEO_WA + "?text=" + encodeURIComponent((fr ? "Bonjour, je veux : " : "Hello, I want: ") + seoNom(it, lang)) + '">WhatsApp</a></p></article>';
  }
  h += "</section><section><h2>" + (fr ? "Comment choisir" : "How to choose") + "</h2><p>" + seoEsc(t.guide) + "</p></section>";
  h += "<section><h2>FAQ</h2>";
  for (const [q, a] of t.faq) h += "<h3>" + seoEsc(q) + "</h3><p>" + seoEsc(a) + "</p>";
  h += "</section><section><h2>" + (fr ? "Autres catégories" : "Other categories") + "</h2><p>";
  h += SEO_BRANDS.filter((b) => b.slug !== brand.slug).map((b) => '<a href="' + base + "/" + b.slug + '">' + seoEsc(b.nom) + "</a>").join(" · ");
  h += '</p><p><a href="' + base + '/guides">' + (fr ? "Nos guides d'achat" : "Our buying guides") + "</a></p></section>";
  const canonical = SEO_ORIGIN + base + "/" + brand.slug;
  const itemList = { "@context": "https://schema.org", "@type": "ItemList", name: t.h1, numberOfItems: list.length, itemListElement: list.slice(0, 50).map((it, i) => ({ "@type": "ListItem", position: i + 1, url: SEO_ORIGIN + base + "/p/" + it.slug, name: seoNom(it, lang) })) };
  const faqLd = { "@context": "https://schema.org", "@type": "FAQPage", mainEntity: t.faq.map(([q, a]) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } })) };
  const crumbLd = { "@context": "https://schema.org", "@type": "BreadcrumbList", itemListElement: [{ "@type": "ListItem", position: 1, name: fr ? "Accueil" : "Home", item: SEO_ORIGIN + base + "/" }, { "@type": "ListItem", position: 2, name: brand.nom, item: canonical }] };
  return seoPageShell(lang, title, desc, canonical, h, [itemList, faqLd, crumbLd]);
}

// ---- Guides (4 premiers contenus, prix reels injectes au rendu) ----
function seoPrixTable(items, lang, limit) {
  const fr = lang === "fr"; const base = fr ? "" : "/en";
  let h = "<table><thead><tr><th>" + (fr ? "Produit" : "Product") + "</th><th>" + (fr ? "Prix" : "Price") + "</th></tr></thead><tbody>";
  for (const it of items.slice(0, limit || 8)) h += '<tr><td><a href="' + base + "/p/" + it.slug + '">' + seoEsc(seoNom(it, lang)) + "</a></td><td>" + (seoPrix(it.prix) ? seoPrix(it.prix) + " F" : (fr ? "Sur demande" : "On request")) + "</td></tr>";
  return h + "</tbody></table>";
}
const SEO_GUIDES = [
  { slug: "quel-smartphone-choisir-benin-2027", fr: { title: "Quel smartphone choisir au Bénin en 2027 ? Guide complet", desc: "Guide d'achat smartphone au Bénin : budgets, marques (Tecno, Infinix, Redmi, Samsung, iPhone, Pixel), RAM et stockage, avec prix réels en FCFA." },
    en: { title: "Which smartphone to buy in Benin in 2027? Complete guide", desc: "Smartphone buying guide for Benin: budgets, brands (Tecno, Infinix, Redmi, Samsung, iPhone, Pixel), RAM and storage, with real FCFA prices." },
    body(items, lang) {
      const fr = lang === "fr";
      const tels = items.filter((i) => i.type === "telephone" && Number(i.prix) > 0).sort((a, b) => a.prix - b.prix);
      const petit = tels.filter((i) => i.prix < 80000), moyen = tels.filter((i) => i.prix >= 80000 && i.prix < 180000), haut = tels.filter((i) => i.prix >= 180000);
      if (fr) return "<p>Choisir un smartphone au Bénin, c'est d'abord choisir un budget, puis une marque, puis deux chiffres : la RAM (la fluidité) et le stockage (vos photos et applications). Ce guide s'appuie sur les prix réels du catalogue Electronic HOUSE, mis à jour en continu.</p>"
        + "<h2>Petit budget : moins de 80 000 F</h2><p>Tecno, Infinix et Redmi dominent ce segment : grands écrans, grosses batteries, l'essentiel pour WhatsApp, les réseaux et la photo du quotidien. Visez 128 Go de stockage et au moins 4 Go de RAM.</p>" + seoPrixTable(petit, lang, 6)
        + "<h2>Milieu de gamme : 80 000 à 180 000 F</h2><p>C'est le meilleur équilibre : Galaxy A, Redmi Note, Pixel d'occasion vérifiée. La photo devient nettement meilleure et 8 Go de RAM rendent le téléphone fluide pour des années.</p>" + seoPrixTable(moyen, lang, 6)
        + "<h2>Haut de gamme : 180 000 F et plus</h2><p>iPhone récents et Galaxy S : photo de référence, puissance maximale, longue durée de vie. En occasion vérifiée, un iPhone 14 ou un Pixel récent offre l'essentiel du haut de gamme pour bien moins cher.</p>" + seoPrixTable(haut, lang, 6)
        + "<h2>Les 3 chiffres à vérifier</h2><p><strong>RAM</strong> : 8 Go pour durer, 4 Go minimum. <strong>Stockage</strong> : 256 Go si vous filmez beaucoup, 128 Go sinon. <strong>Batterie</strong> : 5 000 mAh ou plus pour tenir la journée. À la remise chez Electronic HOUSE, vous vérifiez l'allumage, l'état et l'absence de compte verrouillé, et vous payez à la livraison à Cotonou.</p>"
        + '<p><a href="/smartphones">Voir tous les smartphones et leurs prix →</a></p>';
      return "<p>Choosing a smartphone in Benin starts with a budget, then a brand, then two numbers: RAM (smoothness) and storage (your photos and apps). This guide uses real prices from the Electronic HOUSE catalogue, updated continuously.</p>"
        + "<h2>Small budget: under 80,000 F</h2><p>Tecno, Infinix and Redmi lead this segment: big screens, big batteries, everything you need for WhatsApp, social apps and everyday photos. Aim for 128 GB storage and at least 4 GB RAM.</p>" + seoPrixTable(petit, lang, 6)
        + "<h2>Mid-range: 80,000 to 180,000 F</h2><p>The best balance: Galaxy A, Redmi Note, checked pre-owned Pixel. Cameras get much better and 8 GB RAM keeps the phone smooth for years.</p>" + seoPrixTable(moyen, lang, 6)
        + "<h2>Flagship: 180,000 F and up</h2><p>Recent iPhones and Galaxy S: reference cameras, maximum power, long life. Checked pre-owned, an iPhone 14 or recent Pixel gives most of the flagship experience for far less.</p>" + seoPrixTable(haut, lang, 6)
        + "<h2>The 3 numbers to check</h2><p><strong>RAM</strong>: 8 GB to last, 4 GB minimum. <strong>Storage</strong>: 256 GB if you film a lot, 128 GB otherwise. <strong>Battery</strong>: 5,000 mAh or more to last the day. At Electronic HOUSE you check power-on, condition and account-lock status on handover, and pay on delivery in Cotonou.</p>"
        + '<p><a href="/en/smartphones">See all smartphones and prices →</a></p>';
    } },
  { slug: "netflix-benin-payer-activer", fr: { title: "Netflix au Bénin : payer et activer en 5 minutes", desc: "Comment payer Netflix au Bénin par Mobile Money et activer son abonnement en quelques minutes : offres, prix en FCFA et étapes détaillées." },
    en: { title: "Netflix in Benin: pay and activate in 5 minutes", desc: "How to pay for Netflix in Benin with Mobile Money and activate your subscription in minutes: offers, FCFA prices and step-by-step instructions." },
    body(items, lang) {
      const fr = lang === "fr";
      const list = items.filter((i) => /netflix/.test(seoHay(i))).sort((a, b) => (a.prix || 0) - (b.prix || 0));
      if (fr) return "<p>Payer Netflix au Bénin sans carte bancaire internationale, c'est simple : vous payez par Mobile Money, nous activons votre abonnement, vous regardez. Voici les offres et les étapes.</p>"
        + "<h2>Les offres et leurs prix</h2>" + seoPrixTable(list, lang, 8)
        + "<h2>Les étapes</h2><p>1. Choisissez la durée (1, 3, 6 ou 12 mois). 2. Écrivez-nous sur WhatsApp. 3. Payez par Mobile Money (MTN ou Moov). 4. Nous activons votre accès en quelques minutes et vous recevez vos identifiants ou l'activation sur votre profil. 5. Connectez-vous sur TV, téléphone ou ordinateur et regardez.</p>"
        + "<h2>Écran partagé ou Premium ?</h2><p>L'offre « écran partagé » vous donne un profil personnel sur un compte partagé : le prix le plus bas. L'offre Premium Ultra HD convient aux grandes TV 4K et aux familles. Dans les deux cas, votre historique et vos listes restent personnels.</p>"
        + '<p><a href="/netflix">Voir les offres Netflix →</a></p>';
      return "<p>Paying for Netflix in Benin without an international bank card is simple: you pay by Mobile Money, we activate your subscription, you watch. Here are the offers and steps.</p>"
        + "<h2>Offers and prices</h2>" + seoPrixTable(list, lang, 8)
        + "<h2>The steps</h2><p>1. Choose a duration (1, 3, 6 or 12 months). 2. Message us on WhatsApp. 3. Pay by Mobile Money (MTN or Moov). 4. We activate your access within minutes. 5. Sign in on TV, phone or computer and watch.</p>"
        + "<h2>Shared screen or Premium?</h2><p>The shared-screen offer gives you a personal profile on a shared account: the lowest price. Premium Ultra HD suits large 4K TVs and families. Either way, your history and lists stay personal.</p>"
        + '<p><a href="/en/netflix">See Netflix offers →</a></p>';
    } },
  { slug: "iptv-installer-tv-telephone-box", fr: { title: "IPTV : installer sur TV, téléphone et box — guide pas à pas", desc: "Guide d'installation IPTV : Smart TV, Android TV, téléphone et boîtiers. Offres et prix en FCFA au Bénin, activation rapide et aide en français." },
    en: { title: "IPTV: install on TV, phone and box — step-by-step guide", desc: "IPTV installation guide: Smart TV, Android TV, phone and boxes. Offers and FCFA prices in Benin, fast activation and setup help." },
    body(items, lang) {
      const fr = lang === "fr";
      const list = items.filter((i) => /iptv/.test(seoHay(i)) && Number(i.prix) > 0).sort((a, b) => a.prix - b.prix);
      if (fr) return "<p>L'IPTV transforme votre TV ou votre téléphone en bouquet de chaînes et de films. L'installation prend quelques minutes ; voici la méthode pour chaque appareil, avec les prix réels de nos abonnements.</p>"
        + "<h2>Avant de commencer</h2><p>Il vous faut une connexion internet stable : fibre ou 4G correcte. Pour une image HD fluide, comptez environ 10 Mb/s. Votre abonnement vous donne un lien M3U ou des identifiants selon l'offre choisie.</p>"
        + "<h2>Sur Smart TV / Android TV</h2><p>1. Installez une application lecteur IPTV depuis la boutique de la TV. 2. Ouvrez l'application et choisissez « Ajouter une playlist M3U » ou la connexion par identifiants. 3. Collez le lien reçu après activation. 4. Laissez la liste se charger, puis choisissez votre chaîne.</p>"
        + "<h2>Sur téléphone</h2><p>1. Installez un lecteur IPTV depuis le Play Store ou l'App Store. 2. Ajoutez votre playlist M3U. 3. Regardez en Wi-Fi de préférence pour économiser vos données mobiles.</p>"
        + "<h2>Nos abonnements et prix</h2>" + seoPrixTable(list, lang, 8)
        + "<p>Après le paiement Mobile Money, nous activons votre abonnement et nous vous accompagnons sur WhatsApp jusqu'à la première chaîne affichée.</p>"
        + '<p><a href="/iptv">Voir les offres IPTV →</a></p>';
      return "<p>IPTV turns your TV or phone into a bouquet of channels and movies. Installation takes a few minutes; here is the method for each device, with real prices for our subscriptions.</p>"
        + "<h2>Before you start</h2><p>You need a stable internet connection: fibre or decent 4G. For smooth HD, plan on about 10 Mb/s. Your subscription gives you an M3U link or login details depending on the offer.</p>"
        + "<h2>On Smart TV / Android TV</h2><p>1. Install an IPTV player app from the TV store. 2. Open it and choose “Add M3U playlist” or login. 3. Paste the link received after activation. 4. Let the list load, then pick your channel.</p>"
        + "<h2>On your phone</h2><p>1. Install an IPTV player from the Play Store or App Store. 2. Add your M3U playlist. 3. Watch on Wi-Fi when possible to save mobile data.</p>"
        + "<h2>Our subscriptions and prices</h2>" + seoPrixTable(list, lang, 8)
        + "<p>After Mobile Money payment, we activate your subscription and stay with you on WhatsApp until the first channel is on screen.</p>"
        + '<p><a href="/en/iptv">See IPTV offers →</a></p>';
    } },
  { slug: "iphone-14-ou-samsung-galaxy", fr: { title: "iPhone 14 ou Samsung Galaxy : lequel choisir ?", desc: "Comparatif iPhone 14 contre Samsung Galaxy au Bénin : photo, batterie, prix réels en FCFA et pour qui chaque modèle est fait." },
    en: { title: "iPhone 14 or Samsung Galaxy: which to choose?", desc: "iPhone 14 vs Samsung Galaxy comparison in Benin: camera, battery, real FCFA prices and who each model is for." },
    body(items, lang) {
      const fr = lang === "fr";
      const ip = items.filter((i) => /iphone/.test(seoHay(i)) && i.type === "telephone" && Number(i.prix) > 0).sort((a, b) => a.prix - b.prix);
      const sa = items.filter((i) => /samsung|galaxy/.test(seoHay(i)) && i.type === "telephone" && Number(i.prix) > 0).sort((a, b) => a.prix - b.prix);
      if (fr) return "<p>iPhone 14 ou Samsung Galaxy : les deux sont excellents, mais ils ne s'adressent pas aux mêmes usages. Voici le comparatif honnête, avec les prix réels de notre catalogue.</p>"
        + "<h2>Photo et vidéo</h2><p>L'iPhone 14 excelle en vidéo (stabilisation, couleurs fidèles) et en photo de nuit. Les Galaxy haut de gamme rivalisent en zoom et en détails de jour ; les Galaxy A offrent une très bonne photo pour leur prix.</p>"
        + "<h2>Batterie et charge</h2><p>Les Galaxy A et S récents tiennent facilement la journée avec des batteries généreuses. L'iPhone 14 est plus économe qu'il n'y paraît grâce à l'optimisation d'iOS, mais sa batterie est plus petite.</p>"
        + "<h2>Écosystème</h2><p>iPhone : simplicité, mises à jour longues, revente facile. Samsung : personnalisation, double SIM et carte microSD sur plusieurs modèles A, prix souvent plus doux à caractéristiques égales.</p>"
        + "<h2>Les prix chez Electronic HOUSE</h2><h3>iPhone</h3>" + seoPrixTable(ip, lang, 6) + "<h3>Samsung Galaxy</h3>" + seoPrixTable(sa, lang, 6)
        + "<h2>Notre verdict</h2><p>Vidéo, simplicité et revente : iPhone 14. Rapport qualité-prix, batterie et liberté Android : Samsung Galaxy. Dans les deux cas, vérifiez l'état avec nous à la remise et payez à la livraison à Cotonou.</p>"
        + '<p><a href="/iphone">Voir les iPhone →</a> · <a href="/samsung">Voir les Samsung →</a></p>';
      return "<p>iPhone 14 or Samsung Galaxy: both are excellent, but they suit different uses. Here is the honest comparison, with real prices from our catalogue.</p>"
        + "<h2>Camera and video</h2><p>The iPhone 14 excels at video (stabilisation, true colours) and night photos. High-end Galaxy models compete on zoom and daylight detail; Galaxy A models offer very good cameras for their price.</p>"
        + "<h2>Battery and charging</h2><p>Recent Galaxy A and S models easily last the day with generous batteries. The iPhone 14 is more efficient than it looks thanks to iOS optimisation, but its battery is smaller.</p>"
        + "<h2>Ecosystem</h2><p>iPhone: simplicity, long updates, easy resale. Samsung: customisation, dual SIM and microSD on several A models, often gentler prices at equal specs.</p>"
        + "<h2>Prices at Electronic HOUSE</h2><h3>iPhone</h3>" + seoPrixTable(ip, lang, 6) + "<h3>Samsung Galaxy</h3>" + seoPrixTable(sa, lang, 6)
        + "<h2>Our verdict</h2><p>Video, simplicity and resale: iPhone 14. Value, battery and Android freedom: Samsung Galaxy. Either way, check the phone with us on handover and pay on delivery in Cotonou.</p>"
        + '<p><a href="/en/iphone">See iPhones →</a> · <a href="/en/samsung">See Samsung →</a></p>';
    } },
];
function seoGuidePage(guide, lang, items) {
  const fr = lang === "fr"; const t = guide[lang]; const base = fr ? "" : "/en";
  const canonical = SEO_ORIGIN + base + "/guides/" + guide.slug;
  const h = '<nav aria-label="breadcrumb"><a href="' + base + '/">' + (fr ? "Accueil" : "Home") + '</a> › <a href="' + base + '/guides">Guides</a> › <span>' + seoEsc(t.title) + "</span></nav><h1>" + seoEsc(t.title) + "</h1>" + guide.body(items, lang);
  const ld = [{ "@context": "https://schema.org", "@type": "Article", headline: t.title, description: t.desc, inLanguage: fr ? "fr" : "en", author: { "@type": "Organization", name: "Electronic HOUSE" }, publisher: { "@type": "Organization", name: "Electronic HOUSE" }, mainEntityOfPage: canonical },
    { "@context": "https://schema.org", "@type": "BreadcrumbList", itemListElement: [{ "@type": "ListItem", position: 1, name: fr ? "Accueil" : "Home", item: SEO_ORIGIN + base + "/" }, { "@type": "ListItem", position: 2, name: "Guides", item: SEO_ORIGIN + base + "/guides" }, { "@type": "ListItem", position: 3, name: t.title, item: canonical }] }];
  return seoPageShell(lang, t.title + " | Electronic HOUSE", t.desc, canonical, h, ld);
}
function seoGuidesHub(lang) {
  const fr = lang === "fr"; const base = fr ? "" : "/en";
  let h = "<h1>" + (fr ? "Guides d'achat Electronic HOUSE" : "Electronic HOUSE buying guides") + "</h1><p>" + (fr ? "Nos guides pour choisir et activer vos produits, avec les prix réels du catalogue." : "Our guides to choose and activate your products, with real catalogue prices.") + "</p><ul>";
  for (const g of SEO_GUIDES) h += '<li><a href="' + base + "/guides/" + g.slug + '">' + seoEsc(g[lang].title) + "</a> — " + seoEsc(g[lang].desc) + "</li>";
  h += "</ul>";
  return seoPageShell(lang, (fr ? "Guides d'achat" : "Buying guides") + " | Electronic HOUSE", fr ? "Guides d'achat Electronic HOUSE : smartphones, Netflix, IPTV, comparatifs, avec prix réels en FCFA." : "Electronic HOUSE buying guides: smartphones, Netflix, IPTV, comparisons, with real FCFA prices.", SEO_ORIGIN + base + "/guides", h, []);
}

// ---- Routage SEO (marques + guides) : retourne une Response ou null ----
async function seoRoutes(req, env, ctx, url) {
  if (req.method !== "GET") return null;
  const p = url.pathname.replace(/\/$/, "") || "/";
  const m = p.match(/^\/(en\/)?([a-z0-9-]+)(\/([a-z0-9-]+))?$/);
  if (!m) return null;
  const lang = m[1] ? "en" : "fr";
  const head = m[2], tail = m[4] || "";
  const html = (body) => new Response(body, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "public, max-age=3600" } });
  try {
    if (head === "guides" && !tail) return html(seoGuidesHub(lang));
    if (head === "guides" && tail) {
      const g = SEO_GUIDES.find((x) => x.slug === tail);
      if (!g) return null;
      const cat = await seoCatalog(env, ctx);
      return html(seoGuidePage(g, lang, cat.items));
    }
    if (!tail) {
      const b = SEO_BRANDS.find((x) => x.slug === head);
      if (!b) return null;
      const cat = await seoCatalog(env, ctx);
      return html(seoBrandPage(b, lang, cat.items));
    }
  } catch { return null; } // en cas d'erreur catalogue : comportement actuel du site
  return null;
}

// ---- Accueil : liens vers les pages marques (maillage interne, plan §6) ----
function seoHomeLinks(res, lang) {
  const fr = lang === "fr"; const base = fr ? "" : "/en";
  const links = SEO_BRANDS.map((b) => '<a href="' + base + "/" + b.slug + '">' + seoEsc(b.nom) + "</a>").join(" · ");
  const block = '<section aria-label="' + (fr ? "Nos marques" : "Our brands") + '" style="padding:1em"><h2>' + (fr ? "Nos marques et catégories" : "Our brands and categories") + "</h2><p>" + links + '</p><p><a href="' + base + '/guides">' + (fr ? "Guides d'achat" : "Buying guides") + "</a></p></section>";
  return new HTMLRewriter().on("body", { element(e) { e.append(block, { html: true }); } }).transform(res);
}

// ---- Sitemap : nouvelles URLs (a ajouter dans sitemap() apres SITEMAP_STATIC) ----
const SEO_SITEMAP_EXTRA = [];
for (const b of SEO_BRANDS) { SEO_SITEMAP_EXTRA.push("/" + b.slug, "/en/" + b.slug); }
SEO_SITEMAP_EXTRA.push("/guides", "/en/guides");
for (const g of SEO_GUIDES) { SEO_SITEMAP_EXTRA.push("/guides/" + g.slug, "/en/guides/" + g.slug); }
// ===== FIN SEO VAGUE 1 =====

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    const p = url.pathname;
    if (p === "/api/hit" && req.method === "POST") { await siteCfg(env); const b = await req.json().catch(() => ({})); logHit(req, env, ctx, "wa", String(b.path || "/").slice(0, 200)); return new Response(null, { status: 204 }); }
    if (p.startsWith("/p/")) { const c = await siteCfg(env); const id = p.slice(3).replace(/\.html$/, "").replace(/\/$/, ""); if (c && (c.hidden_products || []).includes(id)) return notFound(env, url); }
    if (VERIF[p]) return new Response(VERIF[p][0], { headers: { "Content-Type": VERIF[p][1] } });
    if (/^\/google[0-9a-f]{8,32}\.html$/.test(p)) { const r = await googleVerifFile(env, p); if (r) return r; }
    if (MOVED[p]) return Response.redirect(new URL(MOVED[p] + url.search, url).toString(), 301);
    if (p === "/sitemap.xml" && req.method === "GET") return sitemap(req, env, ctx);
    const seoR = await seoRoutes(req, env, ctx, url);
    if (seoR) return withCfg(req, env, ctx, seoR, p);
    if (p === "/api/submit") return submit(req, env, url);
    if (p === "/inbox" || p.startsWith("/inbox/")) {
      const target = new URL(p + url.search, BOT_ORIGIN);
      const h = new Headers(req.headers);
      const o = req.headers.get("Origin");
      const sfs = req.headers.get("Sec-Fetch-Site");
      if (req.method === "POST" && (sfs === "cross-site" || (o && o !== "null" && o !== url.origin))) return new Response("Forbidden", { status: 403 });
      if (o) h.set("Origin", BOT_ORIGIN);
      h.delete("Referer");
      const r = await env.BOT.fetch(new Request(target, { method: req.method, headers: h, body: ["GET", "HEAD"].includes(req.method) ? undefined : req.body, redirect: "manual" }));
      const out = new Response(r.body, r);
      const loc = out.headers.get("Location");
      if (loc && loc.startsWith(BOT_ORIGIN)) out.headers.set("Location", loc.slice(BOT_ORIGIN.length) || "/");
      return out;
    }
    if (p === "/api/chat") {
      if (req.method !== "POST") return new Response("Method Not Allowed", { status: 405 });
      const o = req.headers.get("Origin");
      if (o && o !== url.origin) return new Response("Forbidden", { status: 403 });
      const body = await req.text();
      if (body.length > 12000) return new Response("Too Large", { status: 413 });
      const h = new Headers({ "Content-Type": "application/json", Origin: url.origin, "CF-Connecting-IP": req.headers.get("CF-Connecting-IP") || "" });
      const r = await env.BOT.fetch(new Request(BOT_ORIGIN + "/site-chat", { method: "POST", headers: h, body }));
      return new Response(r.body, { status: r.status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
    }
    if (p === "/studio" || p.startsWith("/studio/")) return studio(req, env, url, p);
    if (p.startsWith("/tt/m/") && (req.method === "GET" || req.method === "HEAD")) return ttMedia(req, env, p);
    if (p.startsWith("/ig/k/") && (req.method === "GET" || req.method === "HEAD")) return igMedia(req, env, p);
    if ((p.startsWith("/img/") && !p.startsWith("/img/shop/")) || p.startsWith("/feeds/")) return env.CATALOG.fetch(req);
    if (p.startsWith("/api/")) return json({ ok: false, error: "not_found" }, 404);
    let res = await env.ASSETS.fetch(req);
    const pm = p.match(/^\/(en\/)?p\/([a-z0-9][a-z0-9-]*)\/?$/i);
    if (pm && req.method === "GET") {
      let isStatic = res.status === 200;
      if (isStatic) { const body = await res.clone().text(); isStatic = body.includes(pm[2]); }
      if (!isStatic) {
        const tpl = await env.ASSETS.fetch(new Request(new URL(pm[1] ? "/en/p.html" : "/p.html", url)));
        if (tpl.status === 200) res = tpl;
      }
    }
    if (res.status === 404) return notFound(env, url);
    if (pm && req.method === "GET") {
      try {
        const it = await seoProduit(pm[2]);
        if (it) {
          const lang = pm[1] ? "en" : "fr";
          const cat = await seoCatalog(env, ctx);
          const brand = seoMarqueDe(it);
          const voisins = brand ? seoBrandItems(brand, cat.items).filter((x) => x.slug !== pm[2]).slice(0, 4) : [];
          res = seoApplyFiche(res, seoFicheData(it, lang, pm[2]), lang, voisins);
        }
      } catch {}
    }
    if (p === "/" || p === "/index.html") return withCfg(req, env, ctx, seoHomeLinks(await withGoogleMeta(env, res), "fr"), p);
    if (p === "/en/" || p === "/en/index.html") return withCfg(req, env, ctx, seoHomeLinks(res, "en"), p);
    return withCfg(req, env, ctx, res, p);
  },
};
