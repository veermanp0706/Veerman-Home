"use strict";
/* Klimaat, Licht en Zonwering: alles via Home Assistant (api/thuis). */

const THUIS_TABS = ["klimaat", "licht", "zonwering"];
let thuisData = null;
let nuData = null;
let thuisTimer = null;
const wachtTemp = {};   // id -> doeltemperatuur die nog verstuurd wordt
const wachtRail = {};   // entity_id -> stand (PowerView-percentage) die nog verstuurd wordt
const wachtGroep = {};  // id -> {aan, helderheid} die nog verstuurd wordt
const wachtLamp = {};   // id -> aan, voor een losse lamp die nog verstuurd wordt
const openLampen = new Set();  // groepen waarvan de lijst met lampen open staat
const verstuurTimers = {};
let schuiftNu = false;  // niet opnieuw tekenen terwijl iemand een schuif vasthoudt
let sheetGroep = null;  // groep waarvan de scènes open staan

const graden = (v) => (v == null ? "–" : fmtGetal(v, 1) + "°");
const procent = (v) => (v == null ? "–" : Math.round(v) + "%");

/* ---------- Ophalen en acties ---------- */

async function verversThuis() {
  clearTimeout(thuisTimer);
  const [th, nu] = await Promise.allSettled([haal("api/thuis"), haal("api/now")]);
  if (th.status === "fulfilled") thuisData = th.value;
  else thuisData = { ok: false, fout: th.reason ? th.reason.message : "" };
  if (nu.status === "fulfilled") nuData = nu.value;
  tekenThuisTab();
  if (THUIS_TABS.includes(tab)) thuisTimer = setTimeout(verversThuis, 5000);
}

function thuisGetoond(naam) {
  if (naam !== "licht") sluitSheet();
  if (pagina && pagina.scherm !== naam) sluitPagina(true);
  if (THUIS_TABS.includes(naam)) { tekenThuisTab(); verversThuis(); }
  else clearTimeout(thuisTimer);
  if (naam === "instellingen") { vulAdres(); vulSvp(); }
  if (naam === "klimaat") verversWarmteBlok();
}

/* Adres van de woning (Instellingen → Woning) */
async function vulAdres() {
  try {
    const d = thuisData && thuisData.ok ? thuisData : await haal("api/thuis");
    if (!d.ok) return;
    const veld = $("i-adres");
    if (document.activeElement !== veld) veld.value = d.adres_eigen || "";
    veld.placeholder = d.adres || "";
    const bronnen = d.weerbronnen || [];
    const keus = $("i-weer");
    keus.innerHTML = `<option value="">${esc(t("inst.weer_auto", { naam: d.weer ? (bronnen.find((b) => b.id === d.weer.id) || {}).naam || d.weer.id : "–" }))}</option>`
      + bronnen.map((b) => `<option value="${esc(b.id)}">${esc(b.naam)}</option>`).join("");
    keus.value = d.weer_keus || "";
    $("i-weer-tip").hidden = bronnen.some((b) => b.id.includes("buienradar"));
  } catch (e) { /* later */ }
}
$("i-weer").addEventListener("change", async (e) => {
  try {
    await fetch("api/thuis/instellingen", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ weer: e.target.value }) });
    thuisData = null;
    vulAdres();
  } catch (err) { melding(t("th.actie_mis", { fout: err.message })); }
});
$("i-adres").addEventListener("change", async (e) => {
  try {
    await fetch("api/thuis/instellingen", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ adres: e.target.value }) });
    thuisData = null;
  } catch (err) { melding(t("th.actie_mis", { fout: err.message })); }
});

function tekenThuisTab() {
  if (schuiftNu) return;
  tekenFilm();
  if (tab === "klimaat") tekenKlimaat();
  if (tab === "licht") tekenLicht();
  if (tab === "zonwering") tekenZonwering();
}

async function actie(body) {
  try {
    const r = await fetch("api/thuis/actie", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.fout || r.status);
  } catch (e) {
    melding(t("th.actie_mis", { fout: e.message }));
  }
  setTimeout(verversThuis, 700);
  setTimeout(verversThuis, 3000);
}

function later(sleutel, ms, fn) {
  clearTimeout(verstuurTimers[sleutel]);
  verstuurTimers[sleutel] = setTimeout(fn, ms);
}

let meldingTimer = null;
function melding(tekst) {
  let el = $("toast");
  if (!el) {
    el = document.createElement("div");
    el.id = "toast";
    el.className = "toast";
    el.setAttribute("role", "status");
    document.body.appendChild(el);
  }
  el.textContent = tekst;
  el.hidden = false;
  clearTimeout(meldingTimer);
  meldingTimer = setTimeout(() => { el.hidden = true; }, 5000);
}

/* ---------- Gedeelde stukjes ---------- */

const PIJL_OP = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m18 15-6-6-6 6"/></svg>';
const PIJL_NEER = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';
const INFO = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/></svg>';
const VINK = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>';
const LAMP = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18h6M10 22h4M12 2a7 7 0 0 0-4 12.7c.6.5 1 1.3 1 2.3h6c0-1 .4-1.8 1-2.3A7 7 0 0 0 12 2z"/></svg>';
const STER = '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2l1.8 6.2L20 10l-6.2 1.8L12 18l-1.8-6.2L4 10l6.2-1.8z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z"/></svg>';


/** Weerbericht met het weer als achtergrond (Klimaat en Zonwering). */
const LUCHT = {
  zon: ["#1F6FD1", "#6FB2F2", "#BFE0FF"], halfbewolkt: ["#3D7CCB", "#86B6EA", "#F6D3A0"], bewolkt: ["#64788F", "#A2AFBF", "#D6CDBF"],
  mist: ["#8D97A3", "#B9C0C8", "#D8D2C8"], regen: ["#4A5870", "#7C889C", "#A9AFB8"], onweer: ["#323A4C", "#5A6276", "#8C8480"],
  sneeuw: ["#8EA3BD", "#C9D5E3", "#EFEDE8"], wind: ["#4F7FB5", "#9DBADA", "#E5D3B6"], nacht: ["#0B1230", "#1D2856", "#3C3366"],
};
let weerTeller = 0;
const ZACHT_BEWEGEN = !(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);

/** Wolken drijven echt de lucht over: van rechts buiten beeld naar links buiten beeld, en weer opnieuw.
    De start is zo gekozen dat een wolk bij het openen op zijn eigen plek staat. */
function drijf(x) {
  const van = 470 - x + 90, naar = -x - 140, dur = 55 + (x % 23);
  const begin = -(dur * van / (van - naar)).toFixed(1);
  return `<animateTransform attributeName="transform" type="translate" additive="sum" values="${van} 0;${naar} 0" dur="${dur}s" begin="${begin}s" repeatCount="indefinite"/>`;
}

/** Mengt twee kleuren (#rrggbb); f = 0 geeft a, f = 1 geeft b. */
function mengKleur(a, b, f) {
  const p = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const x = p(a), y = p(b);
  return "#" + x.map((v, i) => Math.round(v + (y[i] - v) * f).toString(16).padStart(2, "0")).join("");
}

/** De lucht van het weerblok: zon met gloed, wolken met diepte, de polder onderaan. */
function weerAchtergrond(soort) {
  const c = LUCHT[soort] || LUCHT.bewolkt;
  const id = "w" + soort + (++weerTeller);
  const anim = (x) => (ZACHT_BEWEGEN ? x : "");
  const defs = `<defs>
    <radialGradient id="${id}-zg"><stop offset="0" stop-color="#FFF6C8"/><stop offset=".25" stop-color="#FFD54A"/><stop offset=".26" stop-color="#FFE7A0" stop-opacity=".55"/><stop offset="1" stop-color="#FFE7A0" stop-opacity="0"/></radialGradient>
    <radialGradient id="${id}-mg"><stop offset="0" stop-color="#FFFBEA"/><stop offset=".22" stop-color="#F3EEDC"/><stop offset=".23" stop-color="#C9C3EE" stop-opacity=".35"/><stop offset="1" stop-color="#C9C3EE" stop-opacity="0"/></radialGradient>
    <linearGradient id="${id}-wg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FFFFFF"/><stop offset="1" stop-color="${["regen", "onweer", "bewolkt"].includes(soort) ? "#B8C2D0" : "#D9E4F2"}"/></linearGradient>
    <filter id="${id}-z" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="1.2"/></filter></defs>`;
  const wolk = (x, y, sc, o = 1, donker = false) => `<g transform="translate(${x} ${y}) scale(${sc})" opacity="${o}" filter="url(#${id}-z)">${anim(drijf(x))}
      <ellipse cx="2" cy="30" rx="78" ry="16" fill="#000" fill-opacity=".08"/>
      <path d="M-70 22 a22 22 0 0 1 22-22 a30 30 0 0 1 56-12 a24 24 0 0 1 44 14 a18 18 0 0 1 18 20 z" fill="${donker ? "#8D97A8" : `url(#${id}-wg)`}"/>
      <path d="M-52 6 a26 26 0 0 1 46-14" fill="none" stroke="#fff" stroke-opacity="${donker ? ".35" : ".9"}" stroke-width="3" stroke-linecap="round"/></g>`;
  const zon = `<circle cx="318" cy="70" r="130" fill="url(#${id}-zg)"/>` +
    '<g opacity=".35">' + [1, 2, 3, 4].map((i) => `<circle cx="${318 - i * 52}" cy="${70 + i * 34}" r="${6 + i * 3}" fill="#fff" fill-opacity="${(0.25 - i * 0.04).toFixed(2)}"/>`).join("") + "</g>";
  const regen = (van, stap, kleur = "#E3ECF8") => `<g stroke="${kleur}" stroke-opacity=".75" stroke-width="2" stroke-linecap="round">` + Array.from({ length: Math.floor((430 - van) / stap) }, (_, k) => {
    const x = van + k * stap, d = (0.7 + (x % 5) * 0.08).toFixed(2);
    return `<path d="M${x} ${96 + (x * 7) % 30}l-7 16">${anim(`<animateTransform attributeName="transform" type="translate" from="0 -10" to="-8 26" dur="${d}s" repeatCount="indefinite"/><animate attributeName="opacity" values="0;1;0" dur="${d}s" repeatCount="indefinite"/>`)}</path>`;
  }).join("") + "</g>";
  const sneeuw = '<g fill="#fff">' + Array.from({ length: 16 }, (_, k) => {
    const x = 200 + k * 14, d = (3 + (k % 4) * 0.6).toFixed(1);
    return `<circle cx="${x}" cy="${100 + (k * 13) % 40}" r="${2 + (k % 3) * 0.6}">${anim(`<animateTransform attributeName="transform" type="translate" values="0 -20;-6 60" dur="${d}s" repeatCount="indefinite"/><animate attributeName="opacity" values="0;1;0" dur="${d}s" repeatCount="indefinite"/>`)}</circle>`;
  }).join("") + "</g>";
  const sterren = [[40, 30, 1.4], [90, 72, 1], [150, 24, 1.6], [205, 92, 1], [240, 38, 1.2], [372, 128, 1], [122, 118, 1.3], [62, 150, 1], [404, 36, 1.4], [268, 150, 1], [180, 140, 0.9], [20, 96, 1.1]]
    .map(([x, y, r]) => `<circle cx="${x}" cy="${y}" r="${r}" fill="#fff" opacity=".8">${anim(`<animate attributeName="opacity" values=".3;1;.3" dur="${(2 + (x % 4) * 0.6).toFixed(1)}s" repeatCount="indefinite"/>`)}</circle>`).join("");
  const binnen = {
    zon: zon + wolk(150, 58, 0.45, 0.55),
    halfbewolkt: zon + wolk(285, 104, 1.05) + wolk(170, 52, 0.62, 0.75) + wolk(400, 168, 0.7, 0.85),
    bewolkt: wolk(200, 60, 1.0, 0.85) + wolk(330, 90, 1.25, 1) + wolk(400, 40, 0.8, 0.8),
    mist: '<g fill="#FFFFFF" fill-opacity=".32">' + [70, 105, 140, 175].map((y, i) => `<rect x="${-20 + i * 30}" y="${y}" width="480" height="18" rx="9">${anim(`<animateTransform attributeName="transform" type="translate" values="0 0;-30 0;0 0" dur="${12 + i * 3}s" repeatCount="indefinite"/>`)}</rect>`).join("") + "</g>",
    regen: wolk(250, 40, 1.0, 0.85, true) + wolk(340, 70, 1.25, 1) + wolk(400, 20, 0.8, 0.7, true) + regen(210, 15),
    onweer: wolk(250, 40, 1.05, 0.9, true) + wolk(350, 66, 1.3, 1, true) + regen(220, 18, "#C9D3E2") +
      `<path d="M300 112l-16 30h14l-8 28 28-38h-15l10-20z" fill="#FFD24A">${anim('<animate attributeName="opacity" values="1;1;.15;1;1" keyTimes="0;.8;.85;.9;1" dur="4s" repeatCount="indefinite"/>')}</path>`,
    sneeuw: wolk(260, 44, 1.0, 0.95) + wolk(360, 70, 1.2, 1) + sneeuw,
    wind: wolk(260, 70, 0.8, 0.8) + `<g fill="none" stroke="#fff" stroke-opacity=".6" stroke-width="4" stroke-linecap="round"><path d="M160 130h160a18 18 0 1 0-18-18M190 160h190a18 18 0 1 1-18 18">${anim('<animate attributeName="stroke-dasharray" values="0 400;400 0" dur="3s" repeatCount="indefinite"/>')}</path></g>`,
    nacht: `<circle cx="320" cy="64" r="110" fill="url(#${id}-mg)"/><circle cx="334" cy="56" r="22" fill="${c[1]}" fill-opacity=".9"/>` + sterren + wolk(150, 118, 0.7, 0.25),
  }[soort] || "";
  const donker = soort === "nacht" || soort === "onweer";
  const boom = (x) => `<g transform="translate(${x} 232)" fill="${donker ? "#152020" : "#2F5A3A"}" fill-opacity=".75"><rect x="-1" y="-2" width="2" height="8"/><ellipse cx="0" cy="-8" rx="${5 + (x % 4)}" ry="${8 + (x % 3)}"/></g>`;
  const molen = `<g transform="translate(170 214)" stroke="${donker ? "#152020" : "#2F4A3A"}" stroke-opacity=".8" stroke-width="2" fill="none" stroke-linecap="round"><path d="M0 22 L3 0 L6 22"/><g><path d="M3 0 l-11 -9M3 0 l11 9M3 0 l9 -11M3 0 l-9 11"/>${anim('<animateTransform attributeName="transform" type="rotate" from="0 3 0" to="360 3 0" dur="9s" repeatCount="indefinite"/>')}</g></g>`;
  // Twee lagen: de polder loopt over de hele breedte, zon/wolken/bomen staan rechts op ware grootte
  const polder = `<svg class="weer-polder" aria-hidden="true" viewBox="0 0 420 70" preserveAspectRatio="none">
      <path d="M0 8 Q70 -4 140 4 T280 0 T420 -2 V70 H0Z" fill="${donker ? "#1B2A2A" : "#3E6B4A"}" fill-opacity="${donker ? ".55" : ".45"}"/>
      <rect x="0" y="22" width="420" height="48" fill="${c[1]}" opacity=".35"/><rect x="0" y="22" width="420" height="1.5" fill="#fff" opacity=".25"/></svg>`;
  return `<svg class="weer-lucht" aria-hidden="true" viewBox="0 0 420 300" preserveAspectRatio="xMaxYMax meet">${defs}${binnen}${[34, 48, 238, 252, 260, 392].map(boom).join("")}${molen}</svg>${polder}<div class="weer-scrim" aria-hidden="true"></div>`;
}

const tijdVan = (iso) => (iso ? new Date(iso).toLocaleTimeString(locale(), { hour: "2-digit", minute: "2-digit" }) : "–");
function dagVan(iso) {
  if (!iso) return "";
  const d = new Date(iso), nu = new Date();
  return d.toDateString() === nu.toDateString() ? t("weer.vandaag") : t("weer.morgen");
}

/* Weerblok (Klimaat): kop met temperatuur, zonneboog met lijstje, en de komende 12 uur. */
const WINDI = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M3 8h10a3 3 0 1 0-3-3M3 12h15a3 3 0 1 1-3 3M3 16h7"/></svg>';
const windPijl = (graden, px = 11) => (graden == null ? "" : `<svg class="windpijl" width="${px}" height="${px}" viewBox="0 0 24 24" style="transform:rotate(${(graden + 180) % 360}deg)" aria-hidden="true"><path d="M12 3l6 15-6-4-6 4z" fill="currentColor"/></svg>`);
const mmTekst = (v) => (v == null ? "–" : fmtGetal(v, v < 10 ? 1 : 0) + " mm");
const toestandTekst = (code) => (code ? ((x) => (x.startsWith("weer.") ? code : x))(t("weer." + code)) : "");
const uurVan = (iso) => new Date(iso).toLocaleTimeString(locale(), { hour: "2-digit" }).replace(/\D+$/, "");

/** De korte zin onder de temperatuur: 'Regen · tot ongeveer 21:00' (radar van Buienradar). */
function weerZin(w) {
  if (!w) return "";
  const rz = w.regenzin;
  let toestand = toestandTekst(w.toestand);
  if (!rz) return toestand;
  if (rz.nu) return `${t("weer.rainy")} · ${rz.tot ? t("weer.rz_tot", { tijd: rz.tot }) : t("weer.rz_blijft")}`;
  if (["rainy", "pouring"].includes(w.toestand)) toestand = t("weer.droog");
  return `${toestand} · ${rz.vanaf ? t("weer.rz_vanaf", { tijd: rz.vanaf }) : t("weer.rz_droog")}`;
}

/** Zon op/onder voor vandaag (uit de verwachting), anders uit sun.sun. */
function zonVandaag(d, w) {
  const vv = vandaagVerwachting(w);
  if (vv && vv.op && vv.onder) return { op: vv.op, onder: vv.onder, morgen_op: ((w.verwachting || [])[1] || {}).op };
  const z = d && d.zon;
  return z ? { op: z.op, onder: z.onder } : null;
}

/** Schijngestalte van de maan: 0 = nieuwe maan, 0,5 = volle maan. */
function maanFase(ms) {
  const synodisch = 29.530588853 * 86400000;
  const nieuw = Date.UTC(2000, 0, 6, 18, 14);
  return (((ms - nieuw) % synodisch) + synodisch) % synodisch / synodisch;
}

/** De maan als schijf met een schaduw ervoor (via een masker), zodat hij op elke lucht klopt. */
function maanSvg(x, y, r, fase, id) {
  // wassend: licht rechts, schaduw schuift naar links weg; afnemend: andersom
  const wassend = fase < 0.5;
  const d = 2 * r * (wassend ? fase / 0.5 : (1 - fase) / 0.5);
  const sx = wassend ? x - d : x + d;
  return `<mask id="${id}"><rect x="${(x - r - 2).toFixed(1)}" y="${(y - r - 2).toFixed(1)}" width="${2 * r + 4}" height="${2 * r + 4}" fill="#fff"/>` +
    `<circle cx="${sx.toFixed(1)}" cy="${y.toFixed(1)}" r="${r * 1.02}" fill="#000"/></mask>` +
    `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${r}" fill="#F4F1E6" fill-opacity=".18"/>` +
    `<g class="boog-maan"><circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${r}" fill="#F4F1E6" mask="url(#${id})"/></g>`;
}

function zonBoog(zon) {
  const nu = Date.now();
  const op = zon && Date.parse(zon.op), onder = zon && Date.parse(zon.onder);
  const W = 150, cx = 75, cy = 70, r = 62;
  const aria = esc(t("weer.boog_aria", { op: zon ? tijdVan(zon.op) : "–", onder: zon ? tijdVan(zon.onder) : "–" }));
  const horizon = `<line x1="4" y1="${cy}" x2="${W - 4}" y2="${cy}" stroke="rgba(255,255,255,.5)" stroke-width="1"/>`;
  const tekst = (links, rechts, regel) => `<text x="6" y="88" class="boog-tijd">${links}</text><text x="${W - 6}" y="88" class="boog-tijd" text-anchor="end">${rechts}</text>
    <text x="${cx}" y="99" class="boog-regel" text-anchor="middle">${esc(regel)}</text>`;

  // Nacht: de boog loopt van zonsondergang (links) tot zonsopkomst (rechts) en de maan loopt mee
  const nacht = op && onder && onder > op && (nu < op || nu > onder);
  if (nacht) {
    const avond = nu > onder;
    const van = avond ? onder : onder - 86400000;          // ’s ochtends: de ondergang van gisteren (scheelt hooguit een paar minuten)
    const tot = avond ? (zon.morgen_op ? Date.parse(zon.morgen_op) : op + 86400000) : op;
    const frac = Math.max(0, Math.min(1, (nu - van) / (tot - van)));
    const hoek = Math.PI * (1 - frac), mx = cx + r * Math.cos(hoek), my = cy - r * Math.sin(hoek);
    const min = Math.round((tot - nu) / 60000);
    const duur = min >= 60 ? t("weer.duur_um", { u: Math.floor(min / 60), m: min % 60 }) : t("weer.duur_m", { m: min });
    const regel = avond ? t("weer.boog_morgen", { tijd: tijdVan(new Date(tot).toISOString()) }) : t("weer.boog_nog", { duur });
    const id = "bm" + (++weerTeller);
    let sterren = "";
    let zaad = 7;
    const rnd = () => ((zaad = (zaad * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 14; i++) {
      const sx = 6 + rnd() * (W - 12), sy = 4 + rnd() * 56, sr = 0.5 + rnd() * 0.7, du = 2 + rnd() * 3, be = rnd() * 3;
      sterren += `<circle cx="${sx.toFixed(0)}" cy="${sy.toFixed(0)}" r="${sr.toFixed(1)}" fill="#fff" opacity=".55">` +
        (ZACHT_BEWEGEN ? `<animate attributeName="opacity" values=".15;.85;.15" dur="${du.toFixed(1)}s" begin="${be.toFixed(1)}s" repeatCount="indefinite"/>` : "") + "</circle>";
    }
    return `<svg class="zon-boog" viewBox="0 0 ${W} 100" role="img" aria-label="${aria}">
    <defs><linearGradient id="${id}g" x1="0" x2="1"><stop offset="0" stop-color="#F2A65A"/><stop offset=".18" stop-color="#8FA6E8"/><stop offset=".82" stop-color="#8FA6E8"/><stop offset="1" stop-color="#FFC56B"/></linearGradient></defs>
    ${sterren}
    <path d="M${cx - r} ${cy} A${r} ${r} 0 0 1 ${cx + r} ${cy}" fill="none" stroke="url(#${id}g)" stroke-width="2" stroke-dasharray="3 4" opacity=".75"/>
    <path d="M${cx - r} ${cy} A${r} ${r} 0 0 1 ${mx.toFixed(1)} ${my.toFixed(1)}" fill="none" stroke="#B9C8FF" stroke-width="3" stroke-linecap="round" opacity=".9"/>
    ${maanSvg(mx, my, 7.5, maanFase(nu), id)}
    <path d="M${cx - r - 6} ${cy} A6 6 0 0 1 ${cx - r + 6} ${cy}" fill="#F2A65A"/><path d="M${cx + r - 6} ${cy} A6 6 0 0 1 ${cx + r + 6} ${cy}" fill="#FFC56B" opacity=".9"/>
    ${horizon}${tekst(tijdVan(new Date(van).toISOString()), tijdVan(new Date(tot).toISOString()), regel)}</svg>`;
  }

  let frac = null, regel = "";
  if (op && onder && onder > op) {
    frac = (nu - op) / (onder - op);
    const min = Math.round((onder - nu) / 60000);
    regel = t("weer.boog_licht", { duur: min >= 60 ? t("weer.duur_um", { u: Math.floor(min / 60), m: min % 60 }) : t("weer.duur_m", { m: min }) });
  }
  let zonnetje = "", gloed = "";
  if (frac != null) {
    const hoek = Math.PI * (1 - frac), zx = cx + r * Math.cos(hoek), zy = cy - r * Math.sin(hoek);
    gloed = `<path d="M${cx - r} ${cy} A${r} ${r} 0 0 1 ${zx.toFixed(1)} ${zy.toFixed(1)}" fill="none" stroke="#FFD54A" stroke-width="3" stroke-linecap="round"/>`;
    zonnetje = `<circle cx="${zx.toFixed(1)}" cy="${zy.toFixed(1)}" r="7" fill="#FFE58A" class="boog-zon"/>`;
  }
  return `<svg class="zon-boog" viewBox="0 0 ${W} 100" role="img" aria-label="${aria}">
    <path d="M${cx - r} ${cy} A${r} ${r} 0 0 1 ${cx + r} ${cy}" fill="none" stroke="rgba(255,255,255,.4)" stroke-width="2" stroke-dasharray="3 4"/>${gloed}${zonnetje}
    ${horizon}${tekst(zon ? tijdVan(zon.op) : "–", zon ? tijdVan(zon.onder) : "–", regel)}</svg>`;
}

/** De komende 12 uur: tijd, icoon, temperatuur en een staafje regen. */
function komendeUren(w, n = 12) {
  const begin = Math.floor(Date.now() / 3600000) * 3600;
  const uren = ((w && w.uren) || []).filter((u) => u.t >= begin).slice(0, n);
  if (!uren.length) return "";
  const maxr = Math.max(1.5, ...uren.map((u) => u.regen || 0));
  return `<div class="weer-uren"><div class="wu-kop"><span>${esc(t("weer.komende12"))}</span><span>${esc(t("weer.regen_mm"))}</span></div>
    <div class="wu-rij">${uren.map((u, i) => `<div class="wu-uur"><span class="wu-t">${i === 0 ? esc(t("weer.nu")) : uurVan(u.tijd)}</span>${dagIcoon(u.icoon, 24)}
      <b>${u.temp == null ? "–" : Math.round(u.temp) + "°"}</b>
      <span class="wu-staaf"><i style="height:${u.regen > 0 ? Math.max(2, u.regen / maxr * 22).toFixed(0) : 0}px"></i></span>
      <span class="wu-mm">${u.regen >= 0.1 ? fmtGetal(u.regen, 1) : ""}</span></div>`).join("")}</div></div>`;
}

function tekenWeer(id) {
  const el = $(id);
  const d = thuisData && thuisData.ok ? thuisData : null;
  const w = d && d.weer;
  const soort = w ? w.icoon : "bewolkt";
  const vv = vandaagVerwachting(w);
  const regel = (icoon, label, waarde) => `<div class="wl-regel"><span>${icoon}${esc(label)}</span><b>${waarde}</b></div>`;
  const lijst = regel(THERMO, t("weer.vandaag_kort"), vv && vv.min != null ? `${Math.round(vv.min)}° – ${Math.round(vv.max)}°` : "–")
    + regel(WINDI, t("weer.wind"), w && w.wind_bft != null ? `${w.wind_bft} Bft ${windPijl(w.wind_graden, 12)} ${esc(w.wind_richting || "")}` : "–")
    + regel(DRUPPEL, t("weer.regen_vandaag"), vv ? mmTekst(vv.regen) : "–");
  el.innerHTML = weerAchtergrond(soort) + `<div class="weer-waas" aria-hidden="true"></div><div class="weer-inhoud">
      <div class="weer-kop">${w && w.verwachting && w.verwachting.length && !(pagina && pagina.soort === "weer") ? `<span class="weer-meer">${esc(t("weer.dagen7"))} ›</span>` : ""}<span class="weer-adres">${esc((d && d.adres) || t("weer.buiten"))}</span>
        <span class="hero weer-temp">${graden(w ? w.temp : d ? d.buiten : null)}</span><span class="weer-toestand">${esc(weerZin(w))}</span></div>
      <div class="weer-dag"><div class="weer-boog">${zonBoog(zonVandaag(d, w))}</div><div class="weer-lijst">${lijst}</div></div>
      ${komendeUren(w)}</div>`;
  el.classList.toggle("nacht", soort === "nacht" || soort === "onweer");
  el.classList.toggle("klikbaar", !!(w && w.verwachting && w.verwachting.length));
  let c = LUCHT[soort] || LUCHT.bewolkt;
  // ’s avonds en ’s nachts wordt ook een regen- of wolkenlucht donker; bij zonsopkomst en -ondergang kleurt hij mee
  const deel = document.documentElement.dataset.dagdeel;
  if (soort !== "nacht" && deel === "nacht") c = c.map((k, i) => mengKleur(k, LUCHT.nacht[i], 0.78));
  else if (soort !== "nacht" && deel === "avond") c = c.map((k, i) => mengKleur(k, ["#3B2F6E", "#9A4E7E", "#F08A5D"][i], 0.55));
  else if (soort !== "nacht" && deel === "ochtend") c = c.map((k, i) => mengKleur(k, ["#F6A06B", "#F7C48D", "#9BC3E8"][i], 0.45));
  el.classList.toggle("nacht", soort === "nacht" || soort === "onweer" || deel === "nacht");
  el.style.background = `linear-gradient(180deg, ${c[0]}, ${c[1]} 62%, ${c[2]})`;
}

/** Smalle weerregel voor Zonwering en Licht: alleen wat daar telt. Tik voor 7 dagen. */
function tekenWeerStrook(id, voor) {
  const el = $(id);
  const d = thuisData && thuisData.ok ? thuisData : null;
  const w = d && d.weer;
  const soort = w ? w.icoon : "bewolkt";
  const z = d && d.zon;
  const toestand = w ? ((x) => (x.startsWith("weer.") ? w.toestand : x))(t("weer." + w.toestand)) : "";
  let regel = "";
  if (voor === "zonwering") {
    regel = [z && z.onder ? t("weer.strook_onder", { tijd: tijdVan(z.onder) }) : "", w && w.wind_bft != null ? t("weer.strook_wind", { bft: w.wind_bft, richting: w.wind_richting || "" }) : ""].filter(Boolean).join(" · ");
  } else if (z && z.op && z.onder) {
    const nu = Date.now(), op = Date.parse(z.op), onder = Date.parse(z.onder);
    if (onder > nu && onder < op) {
      const min = Math.max(0, Math.round((onder - nu) / 60000));
      const over = min >= 90 ? t("weer.over_uur", { n: Math.round(min / 60) }) : t("weer.over_min", { n: min });
      regel = t("weer.strook_licht", { tijd: tijdVan(z.onder), over });
    } else {
      regel = t("weer.strook_op", { tijd: tijdVan(z.op) });
    }
  }
  const c = LUCHT[soort] || LUCHT.bewolkt;
  el.style.background = `linear-gradient(120deg, ${c[0]}, ${c[1]})`;
  el.classList.toggle("klikbaar", !!(w && w.verwachting && w.verwachting.length));
  el.setAttribute("aria-label", t("weer.strook_aria", { toestand, temp: graden(w ? w.temp : null) }));
  el.innerHTML = `<i class="ws-glans" aria-hidden="true"></i><span class="hero weer-temp">${graden(w ? w.temp : d ? d.buiten : null)}</span>
    <span class="ws-tekst"><b>${esc((w && w.regenzin ? weerZin(w) : toestand) || t("weer.buiten"))}</b><span>${esc(regel)}</span></span>
    <span class="ws-icoon" aria-hidden="true">${dagIcoon(soort)}</span><span class="ws-pijl" aria-hidden="true">›</span>`;
}

/** Kleur bij een temperatuur: 10° blauw → 25° rood (zelfde stappen als het ontwerp). */
const TEMP_STOPS = [[10, [47, 111, 214]], [13.5, [141, 184, 238]], [17, [243, 231, 218]], [21, [242, 163, 107]], [25, [217, 68, 63]]];
function tempKleur(v) {
  if (v == null) return null;
  const x = Math.min(Math.max(v, 10), 25);
  for (let i = 1; i < TEMP_STOPS.length; i++) {
    const [t1, c1] = TEMP_STOPS[i];
    if (x <= t1) {
      const [t0, c0] = TEMP_STOPS[i - 1];
      const f = (x - t0) / (t1 - t0);
      return c0.map((c, k) => Math.round(c + (c1[k] - c) * f));
    }
  }
  return TEMP_STOPS[TEMP_STOPS.length - 1][1];
}
function tempStijl(v) {
  const c = tempKleur(v);
  if (!c) return "";
  const licht = 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2] > 150;
  return `--k:rgba(${c},.62);--kr:rgba(${c},.9);--kt:${licht ? "#2a1a10" : "#fff"}`;
}


function haFout(id) {
  const el = $(id);
  if (!el) return false;
  const fout = thuisData && !thuisData.ok;
  el.hidden = !fout;
  if (fout) el.textContent = thuisData.fout === "geen_toegang" ? t("th.geen_toegang") : t("th.ha_fout", { fout: thuisData.fout || "" });
  return fout;
}

function leegKaart(el) {
  const laden = !thuisData;
  el.innerHTML = laden ? '<div class="skel"></div><div class="skel"></div><div class="skel kort"></div>' : `<p class="card leeg">${esc(thuisData && thuisData.fout === "geen_toegang" ? t("th.geen_toegang") : thuisData && !thuisData.ok ? t("th.ha_fout", { fout: thuisData.fout || "" }) : t("th.laden"))}</p>`;
}

function railStand(g) {
  const rail = wachtRail[g.boven_id] ?? g.rail;
  const product = wachtRail[g.onder_id] ?? g.product;
  return { rail, product };
}

function groepStand(g) {
  const w = wachtGroep[g.id] || {};
  return { aan: w.aan ?? g.aan, helderheid: w.helderheid ?? g.helderheid };
}

/** Raampje met de stof tussen de bovenste rail (vanaf boven) en de onderste rail (vanaf onder). */
function raam(rail, product) {
  const boven = Math.min(Math.max(rail ?? 0, 0), 100);
  const onder = Math.min(Math.max(100 - (product ?? 100), boven), 100);
  return `<div class="raam" role="img" aria-label="${esc(t("zw.raam_aria", { rail: procent(rail), product: procent(product) }))}">
    <i class="stof" style="top:${boven}%;height:${onder - boven}%"></i>
    <i class="rail" style="top:${boven}%"></i><i class="rail" style="top:${onder}%"></i></div>`;
}

/** Kamers gegroepeerd per verdieping, in de volgorde van Home Assistant. */
/** Korte naam voor de plattegrond: "Slaapkamer Lotte" wordt "Lotte". De volledige naam staat op de kamerpagina. */
function kortNaam(naam) {
  const k = String(naam || "").replace(/^slaapkamer\s+/i, "").replace(/^logeerkamer$/i, "Logeer");
  return k || naam;
}

function perVerdieping(kl) {
  const uit = [];
  for (const r of kl) {
    const naam = r.verdieping || t("kl.overig");
    let v = uit.find((x) => x.naam === naam);
    if (!v) uit.push((v = { naam, kamers: [] }));
    v.kamers.push(r);
  }
  return uit;
}

function kamerStatus(r) {
  if (!r.bereikbaar) return t("th.onbereikbaar");
  if (r.modus === "off") return t("kl.uit");
  return r.actie === "heating" ? t("kl.verwarmt") : t("kl.op_temp");
}

/* ---------- Detailpagina's (kamer, gordijn, weer) ---------- */

let pagina = null; // { scherm: "klimaat"|"zonwering", soort: "kamer"|"gordijn"|"weer", id }
const TERUG = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg>';
const SLUIT = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>';
const DRUPPEL = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z"/></svg>';
const THERMO = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M14 14.8V4a2 2 0 0 0-4 0v10.8a4 4 0 1 0 4 0z"/></svg>';
const detailEl = (scherm) => $({ klimaat: "kl-detail", zonwering: "zw-detail", licht: "li-detail" }[scherm]);

function openPagina(scherm, soort, id) { return metOvergang(() => _openPagina(scherm, soort, id)); }
function _openPagina(scherm, soort, id) {
  if (pagina) sluitPagina(true);
  pagina = { scherm, soort, id };
  if (soort === "weer") weerOpen = null;
  const el = detailEl(scherm);
  el.hidden = false;
  $("scherm-" + scherm).classList.add("met-detail");
  tekenThuisTab();
  tekenPagina();
  if (!window.matchMedia("(min-width: 900px) and (orientation: landscape)").matches) window.scrollTo(0, 0);
  const knop = el.querySelector(".terug, .sluit-paneel");
  if (knop) knop.focus({ preventScroll: true });
}
function sluitPagina(stil) { return stil ? _sluitPagina(stil) : metOvergang(() => _sluitPagina(stil)); }
function _sluitPagina(stil) {
  if (!pagina) return;
  const el = detailEl(pagina.scherm);
  el.hidden = true;
  el.textContent = "";
  delete el.dataset.warmte;
  delete el.dataset.airco;
  $("scherm-" + pagina.scherm).classList.remove("met-detail");
  pagina = null;
  if (!stil) tekenThuisTab();
}
function paginaKop(terugNaar, titel, sub) {
  return `<div class="pagina-kop">
      <button type="button" class="terug" data-a="sluit">${TERUG}${esc(terugNaar)}</button>
      <button type="button" class="rond sluit-paneel" data-a="sluit" aria-label="${esc(t("li.sluiten"))}">${SLUIT}</button>
      <h1>${esc(titel)}</h1>${sub ? `<span class="kop-sub">${esc(sub)}</span>` : ""}
    </div>`;
}
function tekenPagina() {
  if (!pagina || schuiftNu) return;
  const el = detailEl(pagina.scherm);
  if (pagina.soort === "warmte") { if (!el.dataset.warmte) warmtePagina(el); return; }
  if (pagina.soort === "airco") { if (!el.dataset.airco) aircoPagina(el); return; }
  const d = thuisData && thuisData.ok ? thuisData : null;
  if (!d) return;
  if (pagina.soort === "kamer") el.innerHTML = kamerPagina(d.klimaat.find((r) => r.id === pagina.id));
  else if (pagina.soort === "gordijn") el.innerHTML = gordijnPagina(d.zonwering.gordijnen.find((g) => g.sleutel === pagina.id));
  else el.innerHTML = weerPagina(d);
}

/* ---------- Weerbericht ---------- */

/** '2026-12-08' (Open-Meteo) of een volledige tijd (Home Assistant) -> Date, op de eigen dag. */
const datumVan = (s) => new Date(/^\d{4}-\d{2}-\d{2}$/.test(s) ? s + "T12:00" : s);

function vandaagVerwachting(w) {
  const nu = new Date().toDateString();
  return ((w && w.verwachting) || []).find((v) => v.datum && datumVan(v.datum).toDateString() === nu) || null;
}

const DAG_ICOON = {
  zon: '<circle cx="12" cy="12" r="4.5" fill="#FFB020"/><g stroke="#FFB020" stroke-width="2" stroke-linecap="round"><path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M4.9 19.1l1.8-1.8M17.3 6.7l1.8-1.8"/></g>',
  halfbewolkt: '<circle cx="9" cy="9" r="4" fill="#FFB020"/><path d="M8 20h10a4 4 0 0 0 0-8 5.5 5.5 0 0 0-10.4 1.6A3.3 3.3 0 0 0 8 20z" fill="#fff" stroke="#B9AEA4" stroke-width="1.2"/>',
  bewolkt: '<path d="M7 19h11a4.5 4.5 0 0 0 0-9 6 6 0 0 0-11.4 1.8A3.6 3.6 0 0 0 7 19z" fill="#EFE9E3" stroke="#B9AEA4" stroke-width="1.2"/>',
  regen: '<path d="M7 15h11a4 4 0 0 0 0-8 5.5 5.5 0 0 0-10.4 1.6A3.3 3.3 0 0 0 7 15z" fill="#fff" stroke="#B9AEA4" stroke-width="1.2"/><g stroke="#4A8FE0" stroke-width="2" stroke-linecap="round"><path d="M9 18l-1 3M13 18l-1 3M17 18l-1 3"/></g>',
  onweer: '<path d="M7 14h11a4 4 0 0 0 0-8 5.5 5.5 0 0 0-10.4 1.6A3.3 3.3 0 0 0 7 14z" fill="#D9D2CC" stroke="#9A8F86" stroke-width="1.2"/><path d="M13 14l-3 5h3l-1.5 4 5-6h-3l1.5-3z" fill="#FFB020"/>',
  sneeuw: '<path d="M7 15h11a4 4 0 0 0 0-8 5.5 5.5 0 0 0-10.4 1.6A3.3 3.3 0 0 0 7 15z" fill="#fff" stroke="#B9AEA4" stroke-width="1.2"/><g fill="#8DB8EE"><circle cx="9" cy="19" r="1.3"/><circle cx="13" cy="21" r="1.3"/><circle cx="17" cy="19" r="1.3"/></g>',
  mist: '<g stroke="#B9AEA4" stroke-width="2" stroke-linecap="round"><path d="M4 9h16M6 13h14M4 17h16"/></g>',
  wind: '<g fill="none" stroke="#9A8F86" stroke-width="2" stroke-linecap="round"><path d="M3 9h11a3 3 0 1 0-3-3M3 13h15a3 3 0 1 1-3 3M3 17h7"/></g>',
  nacht: '<path d="M15 3a9 9 0 1 0 6 15A10 10 0 0 1 15 3z" fill="#C3CBEE" stroke="#5A6A9A" stroke-width="1.2" stroke-linejoin="round"/>',
};
const dagIcoon = (s, px = 30) => `<svg width="${px}" height="${px}" viewBox="0 0 24 24" aria-hidden="true">${DAG_ICOON[s] || DAG_ICOON.bewolkt}</svg>`;

/* ---------- Pagina 'Komende 7 dagen' ---------- */
let weerOpen = null; // datum van de opengeklapte dag (standaard vandaag)
const buitenKleur = (v) => tempKleur(v == null ? null : v + 10); // 0° blauw … 15° rood
const dagNaam = (datum, kort) => {
  const dt = datumVan(datum);
  if (dt.toDateString() === new Date().toDateString()) return t(kort ? "weer.vandaag_afk" : "weer.vandaag_kort");
  const n = dt.toLocaleDateString(locale(), { weekday: kort ? "short" : "long" }).replace(".", "");
  return n.charAt(0).toUpperCase() + n.slice(1);
};

/** 'Deze week': min–max per dag als staaf, neerslag erachter. °C links, mm rechts. */
function weekGrafiek(dagen) {
  const W = 340, H = 190, X0 = AS_L - 10, X1 = W - AS_R + 4, Y0 = 18, Y1 = 158;
  const ta = netteTicks(Math.min(...dagen.map((x) => x.min ?? x.max ?? 0)) - 1, Math.max(...dagen.map((x) => x.max ?? x.min ?? 0)) + 1, 3);
  const ra = netteTicks(0, Math.max(4, ...dagen.map((x) => x.regen || 0)), 3);
  const ty = (v) => Y1 - (v - ta.lo) / (ta.hi - ta.lo) * (Y1 - Y0), ry = (v) => Y1 - v / ra.hi * (Y1 - Y0);
  const bw = (X1 - X0) / dagen.length;
  const g = [];
  yAs(g, { ...ta, y0: Y0, y1: Y1, x0: X0, x1: X1, kant: "l", fmt: (v) => v + "°" });
  yAs(g, { ...ra, lo: 0, y0: Y0, y1: Y1, x0: X0, x1: X1, kant: "r", fmt: (v) => fmtGetal(v, 0) });
  g.push(`<text x="0" y="9" class="as-eenheid">°C</text><text x="${W}" y="9" class="as-eenheid regen" text-anchor="end">mm</text>`);
  const defs = [];
  dagen.forEach((x, i) => {
    const xm = X0 + i * bw + bw / 2;
    if (x.regen > 0) g.push(`<rect x="${(X0 + i * bw + bw * 0.12).toFixed(1)}" y="${ry(x.regen).toFixed(1)}" width="${(bw * 0.76).toFixed(1)}" height="${(Y1 - ry(x.regen)).toFixed(1)}" rx="3" class="wk-regen"/>`);
    if (x.min != null && x.max != null) {
      defs.push(`<linearGradient id="wk${i}" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stop-color="rgb(${buitenKleur(x.min)})"/><stop offset="1" stop-color="rgb(${buitenKleur(x.max)})"/></linearGradient>`);
      g.push(`<rect x="${(xm - 5).toFixed(1)}" y="${ty(x.max).toFixed(1)}" width="10" height="${Math.max(4, ty(x.min) - ty(x.max)).toFixed(1)}" rx="5" fill="url(#wk${i})"/>`
        + `<text x="${xm.toFixed(1)}" y="${(ty(x.max) - 5).toFixed(1)}" class="wk-max" text-anchor="middle">${Math.round(x.max)}°</text>`
        + `<text x="${xm.toFixed(1)}" y="${(ty(x.min) + 12).toFixed(1)}" class="as-tekst" text-anchor="middle">${Math.round(x.min)}°</text>`);
    }
    g.push(`<text x="${xm.toFixed(1)}" y="${H - 4}" class="wk-dag" text-anchor="middle">${esc(dagNaam(x.datum, true))}</text>`);
  });
  return `<section class="card"><h2>${esc(t("weer.deze_week"))}</h2>
    <svg class="wk-grafiek" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(t("weer.week_aria"))}"><defs>${defs.join("")}</defs>${g.join("")}</svg>
    <div class="legenda"><span><i class="lg-temp"></i>${esc(t("weer.min_max_lang"))}</span><span><i class="lg-regen"></i>${esc(t("weer.neerslag"))}</span></div></section>`;
}

/** Per uur van één dag: temperatuur (lijn, °C links) en neerslag (staaf, mm rechts). */
function dagUurGrafiek(uren) {
  const W = 340, H = 140, X0 = AS_L - 10, X1 = W - AS_R + 4, Y0 = 14, Y1 = 116;
  const temps = uren.map((u) => u.temp).filter((v) => v != null);
  if (!temps.length) return "";
  const ta = netteTicks(Math.min(...temps) - 0.5, Math.max(...temps) + 0.5, 3);
  const ra = netteTicks(0, Math.max(1, ...uren.map((u) => u.regen || 0)), 2);
  const ty = (v) => Y1 - (v - ta.lo) / (ta.hi - ta.lo) * (Y1 - Y0), ry = (v) => Y1 - v / ra.hi * (Y1 - Y0);
  const bw = (X1 - X0) / 24;
  const xVan = (u) => X0 + new Date(u.tijd).getHours() * bw;
  const g = [];
  yAs(g, { ...ta, y0: Y0, y1: Y1, x0: X0, x1: X1, kant: "l", fmt: (v) => fmtGetal(v, 0) + "°" });
  yAs(g, { ...ra, lo: 0, y0: Y0, y1: Y1, x0: X0, x1: X1, kant: "r", fmt: (v) => fmtGetal(v, ra.stap < 1 ? 1 : 0) });
  g.push(`<text x="0" y="8" class="as-eenheid">°C</text><text x="${W}" y="8" class="as-eenheid regen" text-anchor="end">mm</text>`);
  for (const u of uren) if (u.regen > 0) g.push(`<rect x="${(xVan(u) + 1).toFixed(1)}" y="${ry(u.regen).toFixed(1)}" width="${(bw - 2).toFixed(1)}" height="${(Y1 - ry(u.regen)).toFixed(1)}" rx="2" class="du-regen"/>`);
  g.push(`<polyline points="${uren.filter((u) => u.temp != null).map((u) => `${(xVan(u) + bw / 2).toFixed(1)},${ty(u.temp).toFixed(1)}`).join(" ")}" class="du-temp"/>`);
  const nu = new Date();
  if (new Date(uren[0].tijd).toDateString() === nu.toDateString()) {
    const x = X0 + (nu.getHours() + nu.getMinutes() / 60) * bw;
    g.push(`<line x1="${x.toFixed(1)}" y1="${Y0}" x2="${x.toFixed(1)}" y2="${Y1}" class="du-nu"/><text x="${x.toFixed(1)}" y="${Y0 - 3}" class="du-nu-t" text-anchor="middle">${esc(t("weer.nu").toLowerCase())}</text>`);
  }
  for (const h of [0, 6, 12, 18, 24]) g.push(`<text x="${(X0 + h * bw).toFixed(1)}" y="${H - 6}" class="as-tekst" text-anchor="middle">${String(h).padStart(2, "0")}</text>`);
  return `<svg class="du-grafiek" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(t("weer.uur_aria"))}">${g.join("")}</svg>`;
}

/** Een zin over de dag, uit de cijfers. */
function dagZin(x, uren) {
  const delen = [];
  const nat = uren.filter((u) => (u.regen || 0) >= 0.1);
  if (!nat.length) delen.push(t(x.regen > 0 ? "weer.zin_paar_druppels" : "weer.zin_droog"));
  else {
    const dagdeel = (h) => t(h < 6 ? "weer.dd_nacht" : h < 12 ? "weer.dd_ochtend" : h < 18 ? "weer.dd_middag" : "weer.dd_avond");
    const delenNat = [...new Set(nat.map((u) => dagdeel(new Date(u.tijd).getHours())))];
    const zwaar = Math.max(...nat.map((u) => u.regen)) >= 2;
    const wanneer = delenNat.length > 1 ? delenNat.slice(0, -1).join(", ") + t("weer.en") + delenNat[delenNat.length - 1] : delenNat[0];
    delen.push(t(zwaar ? "weer.zin_buien" : "weer.zin_regen", { wanneer }));
  }
  const bft = x.wind_bft;
  if (bft != null) {
    const woord = t(bft <= 2 ? "weer.wind_zwak" : bft <= 4 ? "weer.wind_matig" : bft <= 5 ? "weer.wind_vrij_krachtig" : bft <= 7 ? "weer.wind_krachtig" : "weer.wind_storm");
    delen.push(t("weer.zin_wind", { woord, richting: t("weer.uit_" + (x.wind_richting || "W")) }));
  }
  if (x.max != null) delen.push(t("weer.zin_temp", { min: Math.round(x.min), max: Math.round(x.max) }));
  return delen.join(" ");
}

function weerVak(label, waarde, sub) {
  return `<div class="wd-vak"><span>${esc(label)}</span><b>${waarde}</b><span>${esc(sub || "")}</span></div>`;
}

function dagKaart(x, uren, open, lo, hi) {
  const tekst = toestandTekst(x.toestand);
  const datum = datumVan(x.datum).toLocaleDateString(locale(), { day: "numeric", month: "short" }).replace(".", "");
  const span = Math.max(1, hi - lo);
  const balk = x.min != null && x.max != null ? `<span class="wd-balk"><i style="left:${((x.min - lo) / span * 100).toFixed(0)}%;right:${(100 - (x.max - lo) / span * 100).toFixed(0)}%;background:linear-gradient(90deg, rgb(${buitenKleur(x.min)}), rgb(${buitenKleur(x.max)}))"></i></span>` : "";
  const kop = `<div class="wd-kop">${dagIcoon(x.icoon, 46)}<div class="wd-naam"><b>${esc(dagNaam(x.datum))}</b><span>${esc(datum)} · ${esc(tekst)}</span></div>
      <div class="wd-temp"><b>${x.max == null ? "–" : Math.round(x.max) + "°"}</b><span>${x.min == null ? "–" : Math.round(x.min) + "°"}</span></div></div>
    <div class="wd-samen"><span class="wd-regen">${DRUPPEL} ${mmTekst(x.regen)}${x.regenkans != null ? " · " + Math.round(x.regenkans) + "%" : ""}</span>
      ${x.wind_bft != null ? `<span>${windPijl(x.wind_graden, 12)} ${x.wind_bft} Bft ${esc(x.wind_richting || "")}</span>` : ""}
      ${x.zonuren != null ? `<span>☀ ${fmtGetal(x.zonuren, 1)} u</span>` : ""}${balk}</div>`;
  if (!open) return `<button type="button" class="card wd-kaart" data-a="weerdag" data-dag="${esc(x.datum)}" aria-expanded="false">${kop}</button>`;
  const uv = x.uv == null ? null : Math.round(x.uv);
  const vakken = weerVak(t("weer.neerslag"), mmTekst(x.regen), x.regenkans != null ? t("weer.kans", { n: Math.round(x.regenkans) }) : "")
    + weerVak(t("weer.wind"), x.wind_bft != null ? `${windPijl(x.wind_graden, 13)}${x.wind_bft} Bft` : "–", x.wind_kmh != null ? `${x.wind_richting || ""} · ${x.wind_kmh} km/u` : "")
    + weerVak(t("weer.stoten"), x.stoten_kmh != null ? `${x.stoten_kmh} km/u` : "–", t("weer.max"))
    + weerVak(t("weer.zon"), x.zonuren != null ? `${fmtGetal(x.zonuren, 1)} u` : "–", x.op && x.onder ? `${tijdVan(x.op)} – ${tijdVan(x.onder)}` : "")
    + weerVak(t("weer.voelt_als"), x.voelt_min != null ? `${Math.round(x.voelt_min)}°` : "–", t("weer.voelt_min"))
    + weerVak(t("weer.uv"), uv == null ? "–" : String(uv), uv == null ? "" : t(uv <= 2 ? "weer.uv_laag" : uv <= 5 ? "weer.uv_matig" : uv <= 7 ? "weer.uv_hoog" : "weer.uv_zeer_hoog"));
  const begin = new Date(uren.length ? uren[0].tijd : 0).toDateString() === new Date().toDateString() ? Math.floor(Date.now() / 3600000) * 3600 : 0;
  const strook = uren.filter((u) => u.t >= begin).map((u, i) => `<div class="wd-uur${begin && i === 0 ? " wd-nu" : ""}"><span>${begin && i === 0 ? esc(t("weer.nu")) : uurVan(u.tijd)}</span>${dagIcoon(u.icoon, 22)}<b>${u.temp == null ? "–" : Math.round(u.temp) + "°"}</b><span class="wd-mm">${u.regen >= 0.1 ? fmtGetal(u.regen, 1) : ""}</span></div>`).join("");
  return `<section class="card wd-kaart open" aria-expanded="true"><button type="button" class="wd-knop" data-a="weerdag" data-dag="${esc(x.datum)}">${kop}</button>
    ${uren.length ? `<p class="wd-zin">${esc(dagZin(x, uren))}</p>` : ""}
    <div class="wd-vakken">${vakken}</div>
    ${uren.length ? `<div class="wd-per-uur"><b>${esc(t("weer.per_uur"))}</b>${dagUurGrafiek(uren)}<div class="wd-strook">${strook}</div></div>` : ""}</section>`;
}

function weerPagina(d) {
  const w = d.weer;
  const dagen = ((w && w.verwachting) || []).filter((x) => x.datum && datumVan(x.datum) >= new Date(new Date().toDateString()));
  const uren = (w && w.uren) || [];
  if (weerOpen === null || (weerOpen && !dagen.some((x) => x.datum === weerOpen))) weerOpen = dagen.length ? dagen[0].datum : null;
  const lo = Math.min(...dagen.map((x) => x.min ?? x.max ?? 0)), hi = Math.max(...dagen.map((x) => x.max ?? x.min ?? 0));
  const kaarten = dagen.map((x) => {
    const dag = datumVan(x.datum).toDateString();
    return dagKaart(x, uren.filter((u) => new Date(u.tijd).toDateString() === dag), x.datum === weerOpen, lo, hi);
  }).join("");
  const bron = w && w.verwachting_bron === "open-meteo" ? t("weer.bron_open_meteo") : t("weer.bron_ha");
  return paginaKop(t("tab." + pagina.scherm), t("weer.titel"), d.adres || "")
    + (dagen.length ? weekGrafiek(dagen) + kaarten : `<section class="card"><p class="note">${esc(t("weer.geen_verwachting"))}</p></section>`)
    + `<p class="note wd-bron">${esc(bron)}${w && w.regenzin && w.regenzin.bron === "buienradar" ? " " + esc(t("weer.bron_radar")) : ""}</p>`;
}

/* ---------- Klimaat ---------- */

function tekenKlimaat() {
  tekenWeer("kl-weer");
  if (pagina && pagina.scherm === "klimaat") tekenPagina();
  const main = $("kl-main");
  const d = thuisData && thuisData.ok ? thuisData : null;
  if (!d) return leegKaart(main);
  const kl = d.klimaat;
  if (!kl.length) { main.innerHTML = `<p class="card leeg">${esc(t("kl.geen"))}</p>`; return; }
  // Ontwerp 20: het huis als gevel met ramen; de woonkamer is de schuifpui (van buiten gezien)
  const verd = perVerdieping(kl);
  const opVolgorde = verd.some((v) => v.naam !== t("kl.overig")) ? verd.slice().reverse() : verd;
  const zon = !!(nuData && nuData.vermogen && nuData.vermogen.zon > 15);
  const nacht = ["avond", "nacht"].includes(document.documentElement.dataset.dagdeel);
  const panelen = Array.from({ length: 5 }, (_, i) => `<i class="hs-paneel" style="--i:${i}"><b></b></i>`).join("");
  const gordijnen = (d.zonwering && d.zonwering.gordijnen) || [];
  const vloeren = opVolgorde.map((v) => {
    const kamers = v.kamers.slice().sort((a, b) => volgordeIndex(a) - volgordeIndex(b));
    const woon = kamers.find((r) => isWoonkamer(r));
    const pui = woon ? schuifpui(gordijnen, { binnen: false, hoogte: 112 }) : "";
    const ramen = kamers.filter((r) => !(pui && r === woon));
    let html = "";
    if (ramen.length) {
      const breed = ramen.map((r) => Math.max(1, Math.min(1.4, kortNaam(r.naam).length / 10)).toFixed(2) + "fr").join(" ");
      html += `<div class="hv-vloer" style="grid-template-columns:${breed}">${ramen.map(raamKamer).join("")}</div>`;
    }
    if (pui) html += `<div class="hv-vloer hv-begane">${puiBlok(woon, pui)}</div>`;
    return `<div role="group" aria-label="${esc(v.naam)}">${html}</div>`;
  }).join("");
  main.innerHTML = `<div class="hv-lucht breed${nacht ? " nacht" : ""}${zon ? " zon" : ""}">${luchtDecor(nacht)}<div class="hv-huis">
      <button type="button" class="hs-dak" data-a="dak" aria-label="${esc(t(zon ? "kl.dak_zon" : "kl.dak_rust"))}">${panelen}</button>
      <div class="hv-trim"></div><div class="hv-gevel">${vloeren}</div><div class="hv-grond"></div></div></div>` +
    `<p class="note pad-l breed">${esc(t("kl.uitleg3"))}</p>`;
}

/* ---------- Het huis (ontwerp 20) ---------- */

/** Vaste volgorde van de kamers per verdieping, zoals ze in het echt naast elkaar liggen (van buiten gezien). */
const KAMER_VOLGORDE = ["waskamer", "berging", "peter & monique", "badkamer", "lotte", "logeer", "sander"];
function volgordeIndex(r) {
  const i = KAMER_VOLGORDE.indexOf(kortNaam(r.naam).toLowerCase());
  return i < 0 ? 99 : i;
}
function isWoonkamer(r) { return /woonkamer/i.test(r.naam || ""); }

const HV_DRUP = '<svg viewBox="0 0 10 12" aria-hidden="true"><path d="M5 .5S1 5 1 7.6a4 4 0 0 0 8 0C9 5 5 .5 5 .5Z" fill="currentColor"/></svg>';
const HV_VLAM = '<svg class="hv-vlam" viewBox="0 0 14 14" aria-hidden="true"><path d="M7 1c1 2.5 4 3.8 4 7a4 4 0 0 1-8 0c0-1.8 1-2.8 1.8-3.6C5 6 5.6 7 6.4 7 6 5 6 3 7 1Z" fill="#FFD27A" stroke="#fff" stroke-width=".6"/></svg>';

function luchtDecor(nacht) {
  if (nacht) return '<i class="hv-maan"></i>' + [[8, 12], [19, 30], [31, 8], [44, 22], [57, 6], [66, 26], [78, 40], [90, 52], [14, 50]]
    .map(([x, y]) => `<i class="hv-ster" style="left:${x}%;top:${y}px"></i>`).join("");
  return '<i class="hv-zon"></i><i class="hv-wolk" style="left:12%;top:18px;width:54px"></i><i class="hv-wolk" style="left:52%;top:34px;width:40px;opacity:.7"></i>';
}

function kamerRegels(r) {
  const doel = wachtTemp[r.id] ?? r.doel;
  const warmt = r.bereikbaar && r.modus !== "off" && r.actie === "heating";
  const voet = !r.bereikbaar ? esc(t("th.onbereikbaar")) : r.modus === "off" ? esc(t("kl.uit"))
    : `${warmt ? HV_VLAM : ""}${esc(t("kl.doel_kort"))} ${graden(doel)}`;
  const vocht = r.vocht != null ? `<span class="rh${r.vocht >= 65 ? " nat" : ""}">${HV_DRUP}${procent(r.vocht)}</span>` : "";
  return { doel, warmt, voet, vocht };
}

function raamKamer(r) {
  const { doel, warmt, voet, vocht } = kamerRegels(r);
  const c = tempKleur(r.temp);
  const gekozen = pagina && pagina.soort === "kamer" && pagina.id === r.id;
  const kl = "hv-raam" + (warmt ? " warmt" : "") + (r.bereikbaar ? "" : " weg") + (/bad/i.test(r.naam) ? " mat" : "") + (gekozen ? " gekozen" : "");
  return `<button type="button" class="${kl}" data-a="kamer" data-id="${esc(r.id)}" style="--t:${c ? `rgb(${c})` : "#8a8a8a"}"
      aria-label="${esc(t("kl.tegel_aria", { naam: r.naam, temp: graden(r.temp), doel: graden(doel), vocht: procent(r.vocht) }))}">
    <span class="gl"><b>${esc(kortNaam(r.naam))}</b><span class="tp">${graden(r.temp)}</span>${vocht}<span class="dl">${voet}</span></span></button>`;
}

/** Begane grond: de woonkamer als raam in het muurdeel links, de schuifpui rechts. */
function puiBlok(r, pui) {
  const { doel, warmt, voet, vocht } = kamerRegels(r);
  const kl = "hv-muur" + (warmt ? " warmt" : "") + (r.bereikbaar ? "" : " weg");
  return `<button type="button" class="${kl}" data-a="kamer" data-id="${esc(r.id)}"
      aria-label="${esc(t("kl.tegel_aria", { naam: r.naam, temp: graden(r.temp), doel: graden(doel), vocht: procent(r.vocht) }))}">
    <b>${esc(kortNaam(r.naam))}</b><span class="tp">${graden(r.temp)}</span>${vocht}<span class="dl">${voet}</span></button><div class="hv-pui-plek">${pui}</div>`;
}

/** Eén ruit van de schuifpui, met de Duette erin (stof tussen bovenrail en onderlat). */
function puiRuit(g, stand, kl, greep, knop) {
  const boven = Math.min(Math.max(stand.rail ?? 0, 0), 100);
  const onder = Math.min(Math.max(100 - (stand.product ?? 100), boven), 100);
  const inhoud = `<i class="heg"></i><i class="kast"></i><i class="koord" style="height:${Math.max(onder, 1.5)}%"></i>${onder > boven ? `<i class="stof" style="top:${boven}%;height:${onder - boven}%"></i>` : ""}
    <i class="lat" style="top:${Math.max(boven, 1.5)}%"></i><i class="lat hand" style="top:${Math.min(onder, 98.5)}%"></i>
    <i class="refl"></i>${greep ? `<i class="greep ${greep}"></i>` : ""}`;
  const aria = esc(`${g.naam}: ${t("zw.raam_aria", { rail: procent(stand.rail), product: procent(stand.product) })}`);
  return knop
    ? `<button type="button" class="pruit${kl}" data-a="gordijn" data-id="${esc(g.sleutel)}" aria-label="${aria}">${inhoud}</button>`
    : `<span class="pruit${kl}" role="img" aria-label="${aria}">${inhoud}</span>`;
}

/**
 * De schuifpui met de twee Duettes. Het schuifdeel is 'Links' (van binnen gezien).
 * binnen: Zonwering (links het schuifdeel); buiten: Verwarming (gespiegeld, schuifdeel rechts).
 * Geeft "" als er niet precies een 'Links' en een 'Rechts' is.
 */
function schuifpui(gordijnen, { binnen = true, hoogte = 240, sel = null, knop = false, stand = null } = {}) {
  const L = gordijnen.find((g) => /links/i.test(g.naam)), R = gordijnen.find((g) => /rechts/i.test(g.naam));
  if (!L || !R) return "";
  const st = (g) => (stand && stand[g.sleutel]) || railStand(g);
  const x = (g) => (sel ? (sel === g.sleutel ? " sel" : " dim") : "") + (g.bereikbaar ? "" : " weg");
  const ruiten = binnen
    ? puiRuit(L, st(L), " schuift-b" + x(L), "l", knop) + puiRuit(R, st(R), x(R), null, knop)
    : puiRuit(R, st(R), " vast-v" + x(R), null, false) + puiRuit(L, st(L), " schuift-a" + x(L), "r", false);
  const inhoud = `<span class="pui-in" style="height:${hoogte}px">${ruiten}</span><span class="dorpel"></span>`;
  return binnen ? `<div class="pui">${inhoud}</div>`
    : `<button type="button" class="pui" data-a="pui" aria-label="${esc(t("kl.pui_aria"))}">${inhoud}</button>`;
}

function kamerPagina(r) {
  if (!r) return paginaKop(t("tab.klimaat"), "–", "");
  const doel = wachtTemp[r.id] ?? r.doel ?? r.temp ?? 20;
  const uit = r.modus === "off" || !r.bereikbaar;
  const pct = (v) => ((v - r.min) / Math.max(0.1, r.max - r.min) * 100).toFixed(1);
  const verloop = [r.min, (r.min + r.max) / 2, r.max].map((v) => { const c = tempKleur(v); return `rgb(${c})`; });
  return paginaKop(t("tab.klimaat"), r.naam, [r.verdieping, kamerStatus(r)].filter(Boolean).join(" · "))
    + `<section class="kamer-groot" style="${tempStijl(r.temp)}">
        <div class="stat"><span>${THERMO} ${esc(t("kl.nu"))}</span><b>${graden(r.temp)}</b></div>
        <div class="stat"><span>${DRUPPEL} ${esc(t("weer.luchtvochtigheid_kort"))}</span><b>${procent(r.vocht)}</b></div>
        <div class="stat"><span>${esc(t("kl.ingesteld"))}</span><b>${graden(r.doel)}</b></div>
      </section>
      <section class="card">
        <h2>${esc(t("kl.gewenst"))}</h2>
        <b class="doel-groot" id="kp-doel">${graden(doel)}</b>
        <input type="range" class="schuif temp-schuif" data-pa="temp" data-id="${esc(r.id)}" min="${r.min}" max="${r.max}" step="${r.stap}" value="${doel}"
          style="--v:${pct(doel)}%;--verloop:linear-gradient(90deg, ${verloop.join(", ")})" aria-label="${esc(t("kl.gewenst"))}" ${uit ? "disabled" : ""}>
        <div class="schuif-as"><span>${graden(r.min)}</span><span>${graden(r.max)}</span></div>
        <p class="note">${esc(t(uit ? (r.bereikbaar ? "kl.staat_uit" : "th.onbereikbaar") : "kl.schuif_uitleg", { stap: fmtGetal(r.stap, 1) }))}</p>
      </section>`;
}

function stapTemp(id, richting) {
  const r = thuisData.klimaat.find((x) => x.id === id);
  if (!r) return;
  const huidig = wachtTemp[id] ?? r.doel ?? r.temp ?? 20;
  zetTemp(id, Math.min(Math.max(Math.round((huidig + richting * r.stap) / r.stap) * r.stap, r.min), r.max));
}
function zetTemp(id, nieuw) {
  wachtTemp[id] = nieuw;
  tekenThuisTab();
  later("temp:" + id, 300, async () => {
    await actie({ soort: "temperatuur", id, waarde: nieuw });
    setTimeout(() => { delete wachtTemp[id]; }, 3500);
  });
}

/* ---------- Licht ---------- */

function groepKaart(g) {
  const s = groepStand(g);
  const status = !g.bereikbaar ? t("th.onbereikbaar")
    : s.aan ? t("li.lampen_aan", { aan: g.lampen_aan || g.lampen, totaal: g.lampen }) + (g.dimbaar && s.helderheid != null ? " · " + s.helderheid + "%" : "")
    : t("li.uit_kort");
  const sub = g.ouder ? " sub" : "";
  return `<section class="card groep${s.aan ? " aan" : ""}${sub}${g.bereikbaar ? "" : " weg"}" aria-label="${esc(g.naam)}" style="--h:${s.aan ? (s.helderheid ?? 100) / 100 : 0}">
    <div class="groep-kop">
      <span class="lamp-icoon">${LAMP}</span>
      ${(g.lampen_lijst || []).length ? `<button type="button" class="stack groei groep-open" data-a="lampen" data-id="${esc(g.id)}" aria-expanded="${openLampen.has(g.id)}" aria-label="${esc(t("li.lampen_van", { naam: g.naam }))}">
        <b class="groep-naam">${g.ouder ? '<span class="zone">↳</span>' : ""}${esc(g.naam)}<span class="pijl" aria-hidden="true">›</span></b><small>${esc(status)}</small></button>`
      : `<div class="stack groei"><b class="groep-naam">${g.ouder ? '<span class="zone">↳</span>' : ""}${esc(g.naam)}</b><small>${esc(status)}</small></div>`}
      ${g.scenes.length ? `<button type="button" class="rond scene-open${g.scenes.some((x) => x.actief) ? " actief" : ""}" data-a="sheet" data-id="${esc(g.id)}" aria-label="${esc(t("li.scenes_van", { naam: g.naam }))}">${STER}</button>` : ""}
      <button type="button" class="schakel" role="switch" aria-checked="${s.aan}" data-a="groep" data-id="${esc(g.id)}" aria-label="${esc(g.naam)}" ${g.bereikbaar ? "" : "disabled"}><i></i></button>
    </div>
    ${g.dimbaar ? `<div class="dim${s.aan ? "" : " uit"}"><span class="dim-ico laag" aria-hidden="true">${LAMP}</span>
      <input type="range" min="1" max="100" step="1" value="${s.aan ? s.helderheid ?? 100 : 1}" style="--v:${s.aan ? s.helderheid ?? 100 : 0}%" data-a="helderheid" data-id="${esc(g.id)}" aria-label="${esc(t("li.helderheid", { naam: g.naam }))}" ${g.bereikbaar ? "" : "disabled"}>
      <span class="dim-ico" aria-hidden="true">${LAMP}</span></div>` : ""}
    ${openLampen.has(g.id) ? lampLijst(g) : ""}
  </section>`;
}

function lampLijst(g) {
  return `<ul class="lamp-lijst">` + (g.lampen_lijst || []).map((l) => {
    const aan = wachtLamp[l.id] ?? l.aan;
    const sub = !l.bereikbaar ? t("th.onbereikbaar") : aan ? (l.helderheid != null && wachtLamp[l.id] == null ? l.helderheid + "%" : t("li.lamp_aan")) : t("li.uit_kort");
    return `<li class="${aan ? "aan" : ""}${l.bereikbaar ? "" : " weg"}"><span class="lamp-mini" aria-hidden="true">${LAMP}</span>
      <span class="stack groei"><b>${esc(l.naam)}</b><small>${esc(sub)}</small></span>
      <button type="button" class="schakel klein" role="switch" aria-checked="${aan}" data-a="lamp" data-id="${esc(l.id)}" aria-label="${esc(l.naam)}" ${l.bereikbaar ? "" : "disabled"}><i></i></button></li>`;
  }).join("") + `</ul>`;
}

function zetLamp(id, aan) {
  wachtLamp[id] = aan;
  tekenThuisTab();
  actie({ soort: "licht", id, aan }).then(() => setTimeout(() => { delete wachtLamp[id]; }, 3500));
}

function tekenLicht() {
  tekenWeerStrook("li-strook", "licht");
  if (pagina && pagina.scherm === "licht") tekenPagina();
  const main = $("li-main");
  const d = thuisData && thuisData.ok ? thuisData : null;
  const li = d ? d.licht : null;
  $("li-groepen").innerHTML = li && li.groepen.length ? `${li.groepen_aan} <small>${esc(t("li.van_kort", { totaal: li.groepen.length }))}</small>` : "–";
  $("li-aan").innerHTML = li ? `${li.aan} <small>${esc(t("li.van_kort", { totaal: li.totaal }))}</small>` : "–";
  $("li-uit").disabled = !li || !li.aan;
  if (!li) return leegKaart(main);
  if (!li.groepen.length) { main.innerHTML = `<p class="card leeg">${esc(t(li.totaal ? "li.geen_groepen" : "li.geen"))}</p>`; return; }
  main.innerHTML = li.groepen.map(groepKaart).join("") + `<p class="note pad-l breed">${esc(t("li.uitleg"))}</p>`;
  if (sheetGroep) tekenSheet();
}

function vindGroep(id) { return thuisData && thuisData.licht ? thuisData.licht.groepen.find((g) => g.id === id) : null; }

function openSheet(id) {
  sheetGroep = id;
  tekenSheet();
  $("li-sheet-achter").hidden = false;
  $("li-sheet").hidden = false;
  requestAnimationFrame(() => { $("li-sheet").classList.add("open"); $("li-sheet-achter").classList.add("open"); });
  setTimeout(() => $("li-sheet-sluit").focus(), 50);
}
function sluitSheet() {
  if (!sheetGroep) return;
  const knop = document.querySelector(`.scene-open[data-id="${CSS.escape(sheetGroep)}"]`);
  sheetGroep = null;
  $("li-sheet").classList.remove("open");
  $("li-sheet-achter").classList.remove("open");
  $("li-sheet").hidden = true;
  $("li-sheet-achter").hidden = true;
  if (knop) knop.focus();
}
function tekenSheet() {
  const g = vindGroep(sheetGroep);
  if (!g) return sluitSheet();
  $("li-sheet-titel").textContent = t("li.scenes_titel", { naam: g.naam });
  $("li-sheet-sub").textContent = t(g.scenes.length === 1 ? "li.scene_1" : "li.scenes_n", { n: g.scenes.length });
  $("li-sheet-scenes").innerHTML = g.scenes.map((s) => `<button type="button" class="scene-knop${s.actief ? " vol" : ""}" data-a="scene" data-id="${esc(s.id)}" aria-pressed="${s.actief}">
      <span>${esc(s.naam)}</span>${s.actief ? VINK : ""}</button>`).join("");
}

function zetGroep(id, aan) {
  const g = vindGroep(id);
  if (!g) return;
  wachtGroep[id] = { ...(wachtGroep[id] || {}), aan };
  tekenThuisTab();
  actie({ soort: "groep", id, aan }).then(() => setTimeout(() => { delete wachtGroep[id]; }, 3500));
}

/* ---------- Zonwering ---------- */

function tekenZonwering() {
  tekenWeerStrook("zw-strook", "zonwering");
  if (pagina && pagina.scherm === "zonwering") tekenPagina();
  const main = $("zw-main");
  const d = thuisData && thuisData.ok ? thuisData : null;
  if (!d) return leegKaart(main);
  const zw = d.zonwering;
  let html = "";
  if (!zw.gordijnen.length) html += `<p class="card leeg">${esc(t("zw.geen"))}</p>`;
  else {
    const pui = schuifpui(zw.gordijnen, { binnen: true, hoogte: 240, knop: true, sel: pagina && pagina.soort === "gordijn" ? pagina.id : null });
    const volg = zw.gordijnen.slice().sort((a, b) => (/links/i.test(a.naam) ? 0 : 1) - (/links/i.test(b.naam) ? 0 : 1));
    const kaartje = (g) => {
      const s = railStand(g);
      const gekozen = pagina && pagina.soort === "gordijn" && pagina.id === g.sleutel;
      return `<button type="button" class="card gordijn-tegel${pui ? " zw-kaartje" : ""}${gekozen ? " gekozen" : ""}${g.bereikbaar ? "" : " weg"}" data-a="gordijn" data-id="${esc(g.sleutel)}">
      <b class="gt-naam">${esc(g.naam)}</b>${pui ? "" : raam(s.rail, s.product)}
      <span class="gt-standen">${esc(t("zw.rail"))} <b>${procent(s.rail)}</b><br>${esc(t("zw.product"))} <b>${procent(s.product)}</b></span>
      <span class="badge ${g.bereikbaar ? "ok" : "fout"}">${esc(t(g.bereikbaar ? "zw.bereikbaar" : "th.onbereikbaar"))}</span>
    </button>`;
    };
    html += pui
      ? `<section class="card breed zw-puikaart"><h2>${esc(t("zw.pui_titel"))}</h2><div class="zw-pui">${pui}</div>
          <div class="gordijn-tegels">${volg.map(kaartje).join("")}</div><p class="note">${esc(t("zw.pui_uitleg"))}</p></section>`
      : `<div class="gordijn-tegels">` + zw.gordijnen.map(kaartje).join("") + `</div>`;
  }
  const recent = zw.gordijnen.filter((g) => g.herstel && (g.herstel.bezig || (g.herstel.t && Date.now() / 1000 - g.herstel.t < 6 * 3600)));
  if (recent.length) html += `<p class="note info breed">${INFO}${esc(recent.map((g) => g.herstel.bezig ? t("zw.h_bezig_naam", { naam: g.naam }) : `${g.naam}: ${herstelTekst(g.herstel)}`).join(" "))}</p>`;
  if (zw.scenes.length) {
    html += `<section class="card breed" aria-label="${esc(t("zw.scenes"))}"><h2>${esc(t("zw.scenes"))}</h2><div class="scenes">`
      + zw.scenes.map((s) => {
        const actief = s.naam === zw.actief;
        return `<button type="button" class="scene-knop${actief ? " vol" : ""}${s.naam.length > 16 ? " lang" : ""}" data-a="zscene" data-id="${esc(s.id)}" aria-pressed="${actief}">
          <span>${esc(s.naam)}</span>${s.bezig ? `<span class="bezig" aria-label="${esc(t("zw.bezig"))}"></span>` : ""}</button>`;
      }).join("") + `</div>${zw.kan_herkennen ? `<p class="note info">${INFO}${esc(t(zw.actief ? (zw.herkend ? "zw.herkend" : "zw.bezig_naar") : "zw.eigen_stand", { naam: zw.actief || "" }))}</p>` : zw.helper ? "" : `<p class="note">${esc(t("zw.geen_helper"))}</p>`}</section>`;
  }
  html += `<p class="note pad-l breed">${esc(t("zw.uitleg2"))}</p>`;
  main.innerHTML = html;
}

function gordijnPagina(g) {
  if (!g) return paginaKop(t("tab.zonwering"), "–", "");
  const s = railStand(g);
  const schuif = (label, hint, id, waarde, links, rechts, soort) => `<div class="rail-schuif">
      <div class="row"><b>${esc(label)}</b><span class="note">${esc(hint)} · ${esc(t("zw.nu", { pct: procent(soort === "rail" ? g.rail : g.product) }))}</span></div>
      <div class="schuif-wrap"><span class="bubbel" hidden></span>
        <input type="range" class="schuif ${soort}" data-pa="rail" data-soort="${soort}" data-id="${esc(id)}" min="0" max="100" step="1" value="${waarde ?? 0}" style="--v:${waarde ?? 0}%"
          aria-label="${esc(label)}" ${id && g.bereikbaar ? "" : "disabled"}></div>
      <div class="schuif-as"><span>${esc(links)}</span><span>${esc(rechts)}</span></div>
    </div>`;
  return paginaKop(t("tab.zonwering"), g.naam, t(g.bereikbaar ? "zw.bereikbaar" : "th.onbereikbaar"))
    + `<section class="card gordijn-groot">${detailPui(g, s) || raam(s.rail, s.product)}
        <p class="note center" id="gp-nu">${esc(t("zw.nu_beide", { rail: procent(g.rail), product: procent(g.product) }))}</p>
        <p class="center gp-straks" id="gp-straks" hidden></p></section>
      <section class="card">
        <h2>${esc(t("zw.stand"))}</h2>
        ${schuif(t("zw.rail"), t("zw.vanaf_boven"), g.boven_id, s.rail, t("zw.boven0"), t("zw.onder100"), "rail")}
        <div class="lijn"></div>
        ${schuif(t("zw.product"), t("zw.vanaf_onder"), g.onder_id, s.product, t("zw.dicht0"), t("zw.open100"), "product")}
        <p class="note">${esc(t("zw.schuif_uitleg"))}</p>
      </section>`
    + herstelKaart(g);
}

function detailPui(g, s) {
  const stand = { [g.sleutel]: s };
  const pui = schuifpui(thuisData.zonwering.gordijnen, { binnen: true, hoogte: 230, sel: g.sleutel, stand });
  return pui ? `<div class="zw-pui" id="gp-pui">${pui}</div>` : "";
}

function herstelTekst(h) {
  if (!h || !h.t) return "";
  const tijd = new Date(h.t * 1000).toLocaleString(locale(), { weekday: "short", hour: "2-digit", minute: "2-digit" });
  if (!h.ok) return t("zw.h_mislukt", { tijd, fout: h.fout || "" });
  return t(h.auto ? "zw.h_auto" : "zw.h_hand", { tijd });
}

function herstelKaart(g) {
  const h = g.herstel || {};
  const kan = thuisData.zonwering.kan_herstellen;
  return `<section class="card herstel-kaart"><h2>${esc(t("zw.h_titel"))}</h2>
      <p class="note">${esc(kan ? t("zw.h_uitleg") : t("zw.h_kan_niet"))}</p>
      ${h.bezig ? `<p class="h-bezig"><span class="bezig" aria-hidden="true"></span>${esc(t("zw.h_bezig"))}</p>`
        : h.t ? `<p class="note">${esc((x => x.charAt(0).toUpperCase() + x.slice(1))(herstelTekst(h)))}</p>` : ""}
      <button type="button" class="knop" data-herstel="${esc(g.sleutel)}" ${kan && !h.bezig ? "" : "disabled"}>${esc(t("zw.h_knop"))}</button>
      <div class="lijn"></div>
      <p class="note">${esc(t("zw.ha_uitleg"))}</p>
      <button type="button" class="knop gevaar" data-ha-herstart ${haHerstartBevestig ? 'data-bevestig="1"' : ""}>${esc(t(haHerstartBevestig ? "zw.ha_bevestig" : "zw.ha_knop"))}</button>
    </section>`;
}

function stapRail(id, delta) {
  const g = thuisData.zonwering.gordijnen.find((x) => x.onder_id === id || x.boven_id === id);
  if (!g) return;
  const s = railStand(g);
  const huidig = id === g.boven_id ? s.rail : s.product;
  zetRail(id, Math.min(Math.max(Math.round(((huidig ?? 0) + delta) / 5) * 5, 0), 100));
}
function zetRail(id, nieuw) {
  wachtRail[id] = nieuw;
  tekenThuisTab();
  later("rail:" + id, 200, async () => {
    await actie({ soort: "rail", id, waarde: nieuw });
    // de app probeert het zelf tot 3 keer; tot die tijd de gekozen stand laten zien
    setTimeout(() => { if (wachtRail[id] === nieuw) delete wachtRail[id]; }, 30000);
  });
}

/* Schuiven op een detailpagina: live laten zien waar het naartoe gaat, versturen bij loslaten */
function schuifInvoer(k) {
  k.style.setProperty("--v", ((k.value - k.min) / (k.max - k.min) * 100).toFixed(1) + "%");
  if (k.dataset.pa === "temp") { $("kp-doel").textContent = graden(Number(k.value)); return; }
  const wrap = k.closest(".schuif-wrap");
  const b = wrap.querySelector(".bubbel");
  b.hidden = false;
  b.textContent = "→ " + k.value + "%";
  b.style.left = `calc(${(k.value / 100 * 100).toFixed(1)}% + ${(14 - k.value * 0.28).toFixed(1)}px)`;
  const g = thuisData.zonwering.gordijnen.find((x) => x.sleutel === pagina.id);
  if (!g) return;
  const rail = Number(document.querySelector('#zw-detail input[data-soort="rail"]').value);
  const product = Number(document.querySelector('#zw-detail input[data-soort="product"]').value);
  const gp = $("gp-pui");
  if (gp) gp.outerHTML = detailPui(g, { rail, product });
  else {
    const r = document.querySelector("#zw-detail .gordijn-groot .raam");
    if (r) r.outerHTML = raam(rail, product);
  }
  const straks = $("gp-straks");
  straks.hidden = false;
  straks.textContent = t("zw.straks", { rail: (k.dataset.soort === "rail" ? t("zw.rail") : t("zw.product")).toLowerCase(), pct: k.value + "%" });
}
function schuifLos(k) {
  schuiftNu = false;
  const v = Number(k.value);
  if (k.dataset.pa === "temp") zetTemp(k.dataset.id, v);
  else zetRail(k.dataset.id, v);
}
for (const id of ["kl-detail", "zw-detail", "li-detail"]) {
  const el = $(id);
  el.addEventListener("pointerdown", (e) => { if (e.target.matches("input[type=range]")) schuiftNu = true; });
  el.addEventListener("input", (e) => { if (e.target.matches("input[type=range]")) { schuiftNu = true; schuifInvoer(e.target); } });
  el.addEventListener("change", (e) => { if (e.target.matches("input[type=range]")) schuifLos(e.target); });
  el.addEventListener("click", (e) => {
    if (e.target.closest('[data-a="sluit"]')) { sluitPagina(); return; }
    const dag = e.target.closest('[data-a="weerdag"]');
    if (dag) {
      weerOpen = weerOpen === dag.dataset.dag ? "" : dag.dataset.dag;
      tekenPagina();
      const kaart = el.querySelector(`.wd-kaart.open`);
      if (kaart && kaart.getBoundingClientRect().top < 0) kaart.scrollIntoView({ block: "start", behavior: "smooth" });
    }
  });
}
for (const [id, scherm] of [["kl-weer", "klimaat"], ["zw-strook", "zonwering"], ["li-strook", "licht"]]) {
  $(id).addEventListener("click", () => {
    const d = thuisData && thuisData.ok ? thuisData : null;
    if (d && d.weer && d.weer.verwachting && d.weer.verwachting.length) openPagina(scherm, "weer");
  });
}

/* ---------- Klikken ---------- */

function klik(e) {
  const ga = e.target.closest("[data-ga]");
  if (ga) { toon(ga.dataset.ga); return; }
  const k = e.target.closest("[data-a]");
  if (!k || k.disabled || k.tagName === "INPUT") return;
  const a = k.dataset.a;
  if (a === "kamer") openPagina("klimaat", "kamer", k.dataset.id);
  if (a === "dak") toon("overzicht");
  else if (a === "pui") toon("zonwering");
  else if (a === "gordijn") openPagina("zonwering", "gordijn", k.dataset.id);
  else if (a === "temp") stapTemp(k.dataset.id, Number(k.dataset.delta));
  else if (a === "rail") stapRail(k.dataset.id, Number(k.dataset.delta));
  else if (a === "groep") { const g = vindGroep(k.dataset.id); if (g) zetGroep(g.id, !groepStand(g).aan); }
  else if (a === "sheet") openSheet(k.dataset.id);
  else if (a === "lampen") { const id = k.dataset.id; if (openLampen.has(id)) openLampen.delete(id); else openLampen.add(id); tekenThuisTab(); }
  else if (a === "lamp") {
    const l = thuisData.licht.lampen.find((x) => x.id === k.dataset.id);
    if (l) zetLamp(l.id, !(wachtLamp[l.id] ?? l.aan));
  }
  else if (a === "alles_uit") {
    thuisData.licht.lampen.forEach((l) => { l.aan = false; });
    thuisData.licht.groepen.forEach((g) => { g.aan = false; g.lampen_aan = 0; });
    thuisData.licht.aan = thuisData.licht.groepen_aan = 0;
    tekenThuisTab();
    actie({ soort: "alles_uit" });
  } else if (a === "scene") {
    const g = vindGroep(sheetGroep);
    if (g) { g.scenes.forEach((s) => { s.actief = s.id === k.dataset.id; }); wachtGroep[g.id] = { ...(wachtGroep[g.id] || {}), aan: true }; tekenThuisTab(); }
    actie({ soort: "scene", id: k.dataset.id }).then(() => { if (g) setTimeout(() => { delete wachtGroep[g.id]; }, 3500); });
    setTimeout(sluitSheet, 350);
  } else if (a === "zscene") {
    const s = thuisData.zonwering.scenes.find((x) => x.id === k.dataset.id);
    if (s) { thuisData.zonwering.actief = s.naam; s.bezig = true; tekenThuisTab(); }
    actie({ soort: "zonwering_scene", id: k.dataset.id });
  }
}
for (const id of ["kl-main", "li-main", "zw-main", "li-uit", "li-sheet-scenes"]) $(id).addEventListener("click", klik);
let haHerstartBevestig = false;
let haHerstartTimer = null;
$("zw-detail").addEventListener("click", (e) => {
  const ha = e.target.closest("[data-ha-herstart]");
  if (ha) {
    // twee keer tikken: eerst vraagt de knop om bevestiging (5 seconden geldig)
    clearTimeout(haHerstartTimer);
    if (!haHerstartBevestig) {
      haHerstartBevestig = true;
      haHerstartTimer = setTimeout(() => { haHerstartBevestig = false; tekenPagina(); }, 5000);
      tekenPagina();
      return;
    }
    haHerstartBevestig = false;
    tekenPagina();
    actie({ soort: "ha_herstart" }).then(() => melding(t("zw.ha_bezig")));
    return;
  }
  const k = e.target.closest("[data-herstel]");
  if (!k || k.disabled) return;
  const g = thuisData.zonwering.gordijnen.find((x) => x.sleutel === k.dataset.herstel);
  if (g) { g.herstel = { ...(g.herstel || {}), bezig: true }; tekenPagina(); }
  actie({ soort: "herstel_gordijn", id: k.dataset.herstel });
  for (const s of [10, 30, 60, 75, 90]) setTimeout(verversThuis, s * 1000);
});
$("li-uit").dataset.a = "alles_uit";
$("li-sheet-sluit").addEventListener("click", sluitSheet);
$("li-sheet-achter").addEventListener("click", sluitSheet);
document.addEventListener("keydown", (e) => { if (e.key === "Escape") { sluitSheet(); sluitPagina(); } });

const liMain = $("li-main");
liMain.addEventListener("pointerdown", (e) => { if (e.target.matches("input[type=range]")) schuiftNu = true; });
document.addEventListener("pointerup", () => { if (schuiftNu) schuiftNu = false; });
liMain.addEventListener("change", (e) => {
  const k = e.target;
  if (k.dataset.a !== "helderheid") return;
  schuiftNu = false;
  const waarde = Number(k.value);
  wachtGroep[k.dataset.id] = { aan: true, helderheid: waarde };
  actie({ soort: "helderheid", id: k.dataset.id, waarde }).then(() => setTimeout(() => { delete wachtGroep[k.dataset.id]; }, 3500));
  tekenThuisTab();
});
liMain.addEventListener("input", (e) => {
  const k = e.target;
  if (k.dataset.a !== "helderheid") return;
  const kaart = k.closest(".groep");
  k.style.setProperty("--v", k.value + "%");
  if (kaart) kaart.style.setProperty("--h", Number(k.value) / 100);
  const small = kaart && kaart.querySelector(".groep-kop small");
  if (small) small.textContent = small.textContent.replace(/\d+%$/, k.value + "%");
});

/* ---------- Opstarten ---------- */

toon(TABS.includes(start) ? start : "overzicht");
// Stip bij Energie als er iets aandacht nodig heeft, ook als je op een ander scherm bent
if (start !== "systeem") verversStatus();


/* ---------- Bioscoop (ontwerp 23): wat er op de tv speelt, met suggesties; er gebeurt niets vanzelf ---------- */

var filmBezig = {};   // suggestie -> tijdstip waarop erop getikt is
function filmTijd(sec) {
  sec = Math.max(0, Math.round(sec));
  const u = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return (u ? u + ":" + String(m).padStart(2, "0") : m) + ":" + String(s).padStart(2, "0");
}
function filmPositie(f) {
  if (f.positie == null) return null;
  let p = f.positie;
  if (f.staat === "playing" && f.positie_tijd) p += (Date.now() - new Date(f.positie_tijd).getTime()) / 1000;
  return f.duur ? Math.min(p, f.duur) : p;
}
function filmSuggesties(d, f) {
  const uit = [];
  const groepen = (d.licht && d.licht.groepen) || [];
  const vind = (naam) => groepen.find((g) => g.naam.toLowerCase() === naam && g.soort === "room");
  const woon = ["woonkamer", "eettafel"].map(vind).filter(Boolean);
  const keuken = vind("keuken");
  const nacht = ["avond", "nacht"].includes(document.documentElement.dataset.dagdeel);
  if (f.staat === "paused") {
    const doel = [...woon.slice(0, 1), keuken].filter(Boolean);
    const te_donker = doel.filter((g) => !g.aan || (g.helderheid != null && g.helderheid < 45));
    if (te_donker.length) uit.push({ k: "licht", ic: "🚶", titel: t("fi.pauze_titel"), sub: t("fi.pauze_sub", { namen: doel.map((g) => g.naam).join(t("fi.en")) }), knop: t("fi.licht_aan"), ids: doel.map((g) => g.id), waarde: 50 });
    return uit;
  }
  const fel = woon.filter((g) => g.aan && (g.helderheid == null || g.helderheid > 25));
  if (fel.length) uit.push({ k: "dim", ic: "💡", titel: t(fel.length > 1 ? "fi.fel_meer" : "fi.fel_een", { namen: fel.map((g) => g.naam).join(t("fi.en")) }), sub: t("fi.dim_sub"), knop: t("fi.dimmen"), ids: fel.map((g) => g.id), waarde: 15 });
  else if (woon.length) uit.push({ k: "dim", klaar: true, ic: "💡", titel: t("fi.al_zacht") });
  const zw = d.zonwering || {};
  const dicht = (zw.scenes || []).find((s) => /alles dicht/i.test(s.naam));
  if (dicht && (zw.gordijnen || []).length) {
    if (zw.actief && /alles dicht/i.test(zw.actief)) uit.push({ k: "duettes", klaar: true, ic: "🪟", titel: t("fi.duettes_dicht") });
    else uit.push({ k: "duettes", ic: "🪟", titel: t("fi.duettes_open"), sub: t(nacht ? "fi.duettes_avond" : "fi.duettes_dag"), knop: t("fi.dicht"), id: dicht.id });
  }
  if (keuken) {
    if (keuken.aan) uit.push({ k: "keuken", ic: "🍳", titel: t("fi.keuken_aan"), sub: t("fi.keuken_sub"), knop: t("fi.uit"), id: keuken.id });
    else uit.push({ k: "keuken", klaar: true, ic: "🍳", titel: t("fi.keuken_uit") });
  }
  return uit;
}
var filmLaatst = [];
var filmSleutel = "";
function filmRegel(f, pos) {
  const rest = pos != null && f.duur ? f.duur - pos : null;
  if (f.alleen_app) return t("fi.alleen_app", { app: f.titel });
  let sub = [f.app, f.seizoen].filter(Boolean).join(" · ");
  if (f.staat === "paused") sub += (sub ? " · " : "") + t("fi.gepauzeerd_om", { tijd: filmTijd(pos || 0) });
  else if (rest != null) {
    const eind = new Date(Date.now() + rest * 1000).toLocaleTimeString(locale(), { hour: "2-digit", minute: "2-digit" });
    const u = Math.floor(rest / 3600), m = Math.round((rest % 3600) / 60);
    sub += (sub ? " · " : "") + t("fi.nog", { tijd: u ? t("fi.uur_min", { u, m }) : t("fi.min", { m }) }) + " · " + t("fi.klaar_om", { tijd: eind });
  }
  return sub;
}
function tekenFilm(alleenTijd = false) {
  const d = thuisData;
  const f = d && d.ok ? d.film : null;
  for (const naam of THUIS_TABS) {
    const el = $("film-" + naam);
    if (!el) continue;
    if (!f || naam !== tab) { el.hidden = true; continue; }
    const pos = filmPositie(f);
    const pct = pos != null && f.duur ? Math.min(100, pos / f.duur * 100) : null;
    const sub = filmRegel(f, pos);
    filmLaatst = filmSuggesties(d, f);
    const sleutel = JSON.stringify([f.titel, f.aflevering, f.staat, f.beeld, f.app, document.documentElement.dataset.theme,
      filmLaatst.map((x) => [x.k, x.klaar, x.titel, x.sub, !!(filmBezig[x.k] && Date.now() - filmBezig[x.k] < 8000)])]);
    if (!el.hidden && el.dataset.sleutel === sleutel) {
      const b = el.querySelector(".fi-balk i"); if (b && pct != null) b.style.width = pct.toFixed(1) + "%";
      const tt = el.querySelector(".fi-tijd span"); if (tt && pos != null) tt.textContent = filmTijd(pos);
      const r = el.querySelector(".fi-regel"); if (r) r.textContent = sub;
      continue;
    }
    const sug = filmLaatst.map((s, i) => {
      const bezig = filmBezig[s.k] && Date.now() - filmBezig[s.k] < 8000;
      return `<div class="fi-sug${s.klaar ? " klaar" : ""}"><span class="fi-ic" aria-hidden="true">${s.ic}</span><span class="fi-tekst">${esc(s.titel)}${s.sub ? `<small>${esc(s.sub)}</small>` : ""}</span>${
        s.klaar ? `<span class="fi-vink" aria-label="${esc(t("fi.goed"))}">${VINK}</span>` : `<button type="button" class="fi-knop" data-fi="${i}" ${bezig ? "disabled" : ""}>${esc(bezig ? t("fi.bezig") : s.knop)}</button>`}</div>`;
    }).join("");
    const beeld = f.beeld ? `api/thuis/film_beeld?v=${encodeURIComponent(f.beeld)}` : "";
    el.hidden = false;
    el.classList.toggle("pauze", f.staat === "paused");
    el.classList.toggle("met-beeld", !!beeld);
    el.innerHTML = `${beeld ? `<i class="fi-gloed" aria-hidden="true" style="background-image:url('${beeld}')"></i>` : ""}
      <span class="fi-label"><i></i>${esc(t(f.staat === "paused" ? "fi.label_pauze" : "fi.label"))}</span>
      <div class="fi-kop">${beeld ? `<img class="fi-poster" src="${beeld}" alt="" onerror="this.remove()">` : ""}<div class="fi-kop-tekst"><div class="fi-titel">${esc(f.titel)}</div>${f.aflevering ? `<div class="fi-sub">${esc(f.aflevering)}</div>` : ""}<div class="fi-sub fi-regel">${esc(sub)}</div></div></div>
      ${pct != null && f.staat !== "paused" ? `<div><div class="fi-balk" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(pct)}"><i style="width:${pct.toFixed(1)}%"></i></div><div class="fi-tijd"><span>${filmTijd(pos)}</span><span>${filmTijd(f.duur)}</span></div></div>` : ""}
      ${sug}<p class="fi-noot">${esc(t(f.staat === "paused" ? "fi.noot_pauze" : "fi.noot"))}</p>`;
    el.dataset.sleutel = sleutel;
  }
}
for (const naam of THUIS_TABS) {
  const el = $("film-" + naam);
  if (!el) continue;
  el.addEventListener("click", (e) => {
    const b = e.target.closest("[data-fi]");
    if (!b || b.disabled) return;
    const s = filmLaatst[+b.dataset.fi];
    if (!s) return;
    filmBezig[s.k] = Date.now();
    if (s.k === "dim" || s.k === "licht") actie({ soort: "filmlicht", ids: s.ids, waarde: s.waarde });
    else if (s.k === "duettes") actie({ soort: "zonwering_scene", id: s.id });
    else if (s.k === "keuken") actie({ soort: "groep", id: s.id, aan: false });
    tekenFilm();
  });
}
setInterval(() => { if (thuisData && thuisData.film && thuisData.film.staat === "playing" && THUIS_TABS.includes(tab)) tekenFilm(true); }, 1000);
