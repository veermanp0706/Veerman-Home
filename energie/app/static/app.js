
/* ---------- Eye candy (ontwerp 18) ---------- */

/** Zet een getal neer en laat het optellen: van het vorige getal (of 0) naar het nieuwe, in ruim een seconde.
    waarde = het getal zelf, fmt = hoe het getal getoond wordt. Zonder waarde wordt de tekst direct gezet. */
const TEL_DUUR = 1400;
function rolGetal(el, tekst, waarde, fmt) {
  if (!el) return;
  if (waarde == null || !fmt || isNaN(waarde)) { el.textContent = tekst; delete el.dataset.v; return; }
  const oud = el.dataset.v != null ? +el.dataset.v : 0;
  if (oud === waarde && el.textContent === tekst) return;
  el.dataset.v = waarde;
  const rustig = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (rustig || document.hidden) { el.textContent = tekst; return; }
  const start = performance.now(), duur = el.dataset.geteld ? TEL_DUUR * 0.6 : TEL_DUUR;
  el.dataset.geteld = "1";
  const id = (el._telId || 0) + 1; el._telId = id;
  const stap = (nu) => {
    if (el._telId !== id) return;
    const f = Math.min(1, (nu - start) / duur), e = 1 - Math.pow(1 - f, 3);
    el.textContent = f >= 1 ? tekst : fmt(oud + (waarde - oud) * e);
    if (f < 1) requestAnimationFrame(stap);
  };
  requestAnimationFrame(stap);
}
/** Laat alle [data-tel]-getallen in een blok optellen (voor HTML die als tekst is opgebouwd). */
function telOp(blok) {
  if (!blok) return;
  blok.querySelectorAll("[data-tel]").forEach((el) => {
    const v = +el.dataset.tel, d = +(el.dataset.dec || 0), voor = el.dataset.voor || "", na = el.dataset.na || "";
    const tekst = el.textContent;
    el.textContent = voor + fmtGetal(0, d) + na;
    rolGetal(el, tekst, v, (x) => voor + fmtGetal(Math.abs(x), d) + na);
  });
}

/** Pagina's wisselen met een vloeiende overgang (Safari 18+, Chrome); zonder steun gewoon direct. */
function metOvergang(fn) {
  // De overgang zelf zit in CSS (pagina-in), zodat hij ook werkt in de Home Assistant-app op oudere iOS-versies.
  return fn();
}

// Animaties pauzeren als de app niet in beeld is: scheelt batterij en warmte op de iPad
document.addEventListener("visibilitychange", () => {
  const weg = document.hidden;
  document.documentElement.classList.toggle("gepauzeerd", weg);
  document.querySelectorAll("svg").forEach((x) => { try { weg ? x.pauseAnimations() : x.unpauseAnimations(); } catch (e) { /* oud */ } });
});
"use strict";

const $ = (id) => document.getElementById(id);

const fmtGetal = (v, d) => v.toLocaleString(locale(), { minimumFractionDigits: d, maximumFractionDigits: d });
// Bedragen altijd hetzelfde: euroteken, (vaste) spatie, komma; bij een min het minteken ervoor
const euro = (v, d = 3) => (v == null ? "–" : (v < 0 ? "− €\u00a0" : "€\u00a0") + fmtGetal(Math.abs(v), d));
const watt = (w) => (w == null ? "–" : Math.round(Math.abs(w)).toLocaleString(locale()) + " W");
const kwh = (v, d = 3) => (v == null ? "–" : fmtGetal(v, d) + " kWh");
const kwh3 = (v) => kwh(v, 3);
const niveau = (l) => t("niveau." + l);

let tab = "overzicht";
let nuTimer = null;

async function haal(pad) {
  const r = await fetch(pad, { cache: "no-store" });
  if (!r.ok) throw new Error(pad + " gaf " + r.status);
  return r.json();
}
const metTaal = (pad) => pad + (pad.includes("?") ? "&" : "?") + "taal=" + TAAL;

/* ---------- Thema ---------- */

const donkerMedia = window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;
let themaKeus = "auto";
try { themaKeus = localStorage.getItem("thema") || "auto"; } catch (e) { /* geen opslag */ }

function huidigThema() {
  if (themaKeus === "licht") return "light";
  if (themaKeus === "donker") return "dark";
  if (themaKeus === "zon" && zonStand) return zonStand.boven ? "light" : "dark";
  return donkerMedia && donkerMedia.matches ? "dark" : "light";
}

/* ---------- De zon: band die meekleurt, thema 'Met de zon' ---------- */

let zonData = null, zonStand = null;
const MIN = 60000;
function berekenZonStand() {
  if (!zonData || !zonData.op || !zonData.onder) return null;
  const nu = Date.now(), R = Date.parse(zonData.op), S = Date.parse(zonData.onder);
  if (!Number.isFinite(R) || !Number.isFinite(S)) return null;
  const dag = 24 * 60 * MIN;
  // R en S zijn de vólgende zonsopkomst en -ondergang. Ligt R vóór S, dan is de zon nu onder.
  // Liggen ze al in het verleden (oude gegevens), dan schuiven we ze een dag op.
  let r = R, o = S;
  while (r < nu - 30 * MIN) r += dag;
  while (o < nu - 30 * MIN) o += dag;
  const boven = o < r;
  let deel;
  if (boven) {
    if (o - nu < 60 * MIN) deel = "avond";
    else if (nu - (r - dag) < 45 * MIN) deel = "ochtend";
    else deel = "dag";
  } else {
    if (r - nu < 40 * MIN) deel = "ochtend";
    else if (nu - (o - dag) < 30 * MIN) deel = "avond";
    else deel = "nacht";
  }
  return { boven, deel };
}
function pasZonToe() {
  zonStand = berekenZonStand();
  const deel = zonStand ? zonStand.deel : "dag";
  document.documentElement.dataset.dagdeel = deel;
  if (zonStand) { try { localStorage.setItem("zonDonker", zonStand.boven ? "0" : "1"); } catch (e) { /* geen opslag */ } }
  if (themaKeus === "zon") pasThemaToe();
}
async function laadZon() {
  try { zonData = await haal("api/zon"); } catch (e) { /* later opnieuw */ }
  pasZonToe();
}

function pasThemaToe() {
  const thema = huidigThema();
  document.documentElement.dataset.theme = thema;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", thema === "dark" ? "#120C08" : "#FFF1E4");
  document.querySelectorAll("[data-thema]").forEach((b) => b.setAttribute("aria-checked", String(b.dataset.thema === themaKeus)));
  $("thema-uitleg").textContent = themaKeus === "auto"
    ? t("inst.uitleg_auto", { stand: t(thema === "dark" ? "inst.stand_donker" : "inst.stand_licht") })
    : themaKeus === "zon" ? t("inst.uitleg_zon", { stand: t(thema === "dark" ? "inst.stand_donker" : "inst.stand_licht") })
    : t("inst.uitleg_vast");
}

if (donkerMedia) {
  const wissel = () => { if (themaKeus === "auto") pasThemaToe(); };
  if (donkerMedia.addEventListener) donkerMedia.addEventListener("change", wissel);
  else if (donkerMedia.addListener) donkerMedia.addListener(wissel);
}

document.querySelectorAll("[data-thema]").forEach((b) =>
  b.addEventListener("click", () => {
    themaKeus = b.dataset.thema;
    try { localStorage.setItem("thema", themaKeus); } catch (e) { /* geen opslag */ }
    pasThemaToe();
  })
);

/* ---------- Taal ---------- */

function pasTaalToe() {
  vertaalPagina();
  document.querySelectorAll("[data-taal]").forEach((b) => b.setAttribute("aria-checked", String(b.dataset.taal === TAAL)));
  pasThemaToe();
}

document.querySelectorAll("[data-taal]").forEach((b) =>
  b.addEventListener("click", () => {
    if (TAAL === b.dataset.taal) return;
    TAAL = b.dataset.taal;
    try { localStorage.setItem("taal", TAAL); } catch (e) { /* geen opslag */ }
    pasTaalToe();
    stroomSleutel = "";
    if (typeof zetStroomKnoppen === "function") zetStroomKnoppen();
    verversNu();
    verversStatus();
  })
);

/* ---------- Nu ---------- */

/* De energiestromen staan in stromen.js. */

function svg(tag, attrs) {
  const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, val] of Object.entries(attrs)) el.setAttribute(k, val);
  return el;
}

function tekenNu(d) {
  const live = $("live");
  live.classList.toggle("uit", !d.ok);
  $("live-tekst").textContent = d.ok ? t("live.live", { tijd: d.tijd }) : d.tijd ? t("live.laatst", { tijd: d.tijd }) : t("live.geen");

  const fout = $("fout-nu");
  fout.hidden = d.ok || !d.fout;
  fout.textContent = d.fout ? t("nu.gatewayfout", { fout: d.fout }) : "";

  $("prijs-nu").innerHTML = (d.prijs ? euro(d.prijs.allin) : "–") + "<small> /kWh</small>";
  if (d.vermogen) tekenStromen(d.vermogen, d.interval);

  const td = d.vandaag;
  rolGetal($("t-kosten"), euro(td.kosten, 2), td.kosten, (x) => euro(x, 2));

  // Batterij op Overzicht
  laatsteVermogen = d.vermogen || null;
  zetKwBat();
  const soc = d.vermogen ? d.vermogen.laadtoestand : null;
  rolGetal($("ob-soc"), soc == null ? "–" : Math.round(soc) + "%", soc == null ? null : Math.round(soc), (x) => Math.round(x) + "%");
  const vl = $("ob-vloei");
  if (vl) {
    vl.style.setProperty("--soc", (soc == null ? 0 : Math.max(0, Math.min(100, soc))) + "%");
    vl.classList.toggle("laadt", !!(d.vermogen && d.vermogen.batterij < -15));
    vl.classList.toggle("ontlaadt", !!(d.vermogen && d.vermogen.batterij > 15));
  }
  if (d.vermogen) {
    const b = d.vermogen.batterij;
    $("ob-status").textContent = Math.abs(b) < 15 ? t("bat.rust") : t(b > 0 ? "bat.ontlaadt" : "bat.laadt", { w: watt(b) });
    $("ob-status").className = "status" + (b < -15 ? "" : " stil");
  }
  return d.interval;
}

async function verversNu() {
  clearTimeout(nuTimer);
  let interval = 5;
  try {
    interval = tekenNu(await haal("api/now")) || 5;
  } catch (e) {
    $("live").classList.add("uit");
    $("live-tekst").textContent = t("live.geen");
  }
  if (tab === "overzicht" || tab === "systeem") nuTimer = setTimeout(verversNu, Math.max(3, interval) * 1000);
}

/* ---------- Prijzen ---------- */

/* Prijzen, advies en inzicht staan op Voorspelling: zie voorspelling.js */

/* ---------- Historie ---------- */

let periode = "dag";
let periodeDatum = null; // null = de lopende periode
let histTimer = null;
let histData = null;

function signedEuro(v) {
  if (v == null) return "–";
  return (v > 0 ? "+" : "") + euro(v, 3);
}

function zetOpbrengst(el, v) {
  el.textContent = signedEuro(v);
  el.classList.toggle("c-min", v != null && v < 0);
}

function tekenHistorie(d) {
  histData = d;
  if (d.lopend) periodeDatum = null;
  $("h-titel").textContent = d.titel;
  $("h-volgende").disabled = !d.volgende;
  $("h-vorige").disabled = !d.eerder_beschikbaar;
  const tt = d.totaal;
  $("h-kosten-label").textContent = t(d.lopend ? "hist.kosten_lopend" : "hist.kosten");
  // Uitzondering: stroomkosten op Historie met twee decimalen
  $("h-kosten").textContent = tt.meetminuten ? euro(tt.kosten, 2) : "–";
  $("h-vergelijk").textContent = d.vergelijk ? `${d.vergelijk.label} ${euro(d.vergelijk.kosten, 2)}` : "";
  // Overzicht met ring
  $("h-verbruik").textContent = fmtGetal(tt.verbruik_kwh, 3);
  $("h-afname").innerHTML = kwhKlein(tt.afname_kwh);
  $("h-opgewekt").innerHTML = kwhKlein(tt.opgewekt_kwh);
  $("h-bat-uit").innerHTML = kwhKlein(tt.uit_batterij_kwh);
  $("h-terug").innerHTML = kwhKlein(tt.terug_kwh);
  $("h-netto").innerHTML = kwhKlein(tt.netto_afname_kwh);
  $("h-bat-in").innerHTML = kwhKlein(tt.in_batterij_kwh);
  tekenRing(tt);

  tekenTweezijdig(d);

  // Zelfvoorzienend en eigen gebruik van zon
  const verbruik = tt.verbruik_kwh || 0, zon = tt.opgewekt_kwh || 0;
  $("h-zelf").textContent = verbruik > 0.01 ? Math.round(Math.max(0, Math.min(1, 1 - (tt.huis_uit_net_kwh || 0) / verbruik)) * 100) + "%" : "–";
  $("h-eigen").textContent = zon > 0.01 ? Math.round(Math.max(0, Math.min(1, (zon - (tt.terug_kwh || 0)) / zon)) * 100) + "%" : "–";
  const b = tt.batterij;
  $("h-laadnoot").textContent = b.uit_net_kwh > 0.05 ? t("hist.laadnoot", { kwh: kwh3(b.uit_net_kwh) }) : "";
  let dekking = "";
  if (!tt.meetminuten) dekking = t("hist.geen");
  else if (tt.uren_zonder_prijs) dekking = t("hist.zonderprijs", { uren: tt.uren_zonder_prijs });
  $("h-dekking").textContent = dekking;
}

const kwhKlein = (v) => (v == null ? "–" : `${fmtGetal(v, 3)}<small> kWh</small>`);

function tekenRing(tt) {
  const delen = [["zon", tt.huis_uit_zon_kwh], ["bat", tt.huis_uit_batterij_kwh], ["net", tt.huis_uit_net_kwh]];
  const som = delen.reduce((a, [, v]) => a + (v || 0), 0);
  const g = $("h-ring-delen");
  g.textContent = "";
  const r = 52, omtrek = 2 * Math.PI * r;
  let af = 0;
  const pct = {};
  for (const [k, v] of delen) {
    const deel = som > 0 ? (v || 0) / som : 0;
    pct[k] = Math.round(deel * 100);
    if (deel <= 0.001) continue;
    const l = deel * omtrek;
    g.appendChild(svg("circle", {
      cx: 64, cy: 64, r, class: "ring-deel r-" + k,
      "stroke-dasharray": `${Math.max(l - 3, 0.5).toFixed(1)} ${omtrek.toFixed(1)}`, "stroke-dashoffset": (-af).toFixed(1),
    }));
    af += l;
  }
  $("h-aandelen").innerHTML = som > 0
    ? `<span><b class="c-zon">${pct.zon}%</b> ${t("naam.zon")}</span><span><b class="c-bat">${pct.bat}%</b> ${t("naam.batterij")}</span><span><b class="c-net">${pct.net}%</b> ${t("naam.net")}</span>`
    : "";
  $("h-ring").setAttribute("aria-label", t("hist.ring_aria", { kwh: kwh3(tt.verbruik_kwh), zon: pct.zon || 0, bat: pct.bat || 0, net: pct.net || 0 }));
}

const IN = [["zon", "zon"], ["bat_uit", "bat"], ["net", "net"]];
const UIT = [["huis", "huis"], ["bat_in", "batin"], ["terug", "terug"]];

function netteSchaal(max) {
  const stappen = [0.05, 0.1, 0.2, 0.25, 0.5, 1, 2, 2.5, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000];
  return stappen.find((s) => s >= max) || Math.ceil(max / 1000) * 1000;
}

function tekenTweezijdig(d) {
  const reeks = d.reeks;
  const n = reeks.length;
  const somIn = (r) => (r.in ? r.in.zon + r.in.bat_uit + r.in.net : 0);
  const somUit = (r) => (r.uit ? r.uit.huis + r.uit.bat_in + r.uit.terug : 0);
  const max = Math.max(0.01, ...reeks.map(somIn), ...reeks.map(somUit));
  const top = netteSchaal(max * 1.05);
  const dec = top < 1 ? 2 : top < 10 ? 1 : 0;
  $("hy-max").textContent = fmtGetal(top, dec);
  $("hy-min").textContent = fmtGetal(top, dec);
  const metLijn = d.periode === "dag" && (d.laadtoestand || []).length > 1;
  const halfDec = Number.isInteger(Math.round((top / 2) * 10 ** dec * 1000) / 1000) ? dec : dec + 1;
  $("hy-half1").textContent = metLijn ? fmtGetal(top / 2, halfDec) : "";
  $("hy-half2").textContent = $("hy-half1").textContent;
  $("h-grafiek-titel").textContent = t(d.periode === "dag" ? "hist.per_kwartier" : d.periode === "jaar" ? "hist.per_maand_titel" : "hist.per_dag_titel");

  const W = 316, H = 220, M = H / 2, bw = W / n, gat = n > 40 ? 0.9 : 3;
  const el = $("h-bars");
  el.setAttribute("viewBox", `0 0 ${W} ${H}`);
  el.textContent = "";
  for (const y of [0, H / 4, (3 * H) / 4, H]) el.appendChild(svg("line", { x1: 0, x2: W, y1: y, y2: y, class: "grid" }));
  const netBlokken = d.periode === "dag" ? laadBlokken(reeks) : [];
  for (const [a, b] of netBlokken) el.appendChild(svg("rect", { x: (a * bw).toFixed(2), y: 0, width: ((b - a + 1) * bw).toFixed(2), height: H, class: "kw-laadvlak" }));
  const nl = $("kw-netladen");
  nl.hidden = !netBlokken.length;
  if (netBlokken.length) {
    const tijd = (i) => { const m = (i * 15) % 1440; return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`; };
    nl.lastElementChild.textContent = netBlokken.map(([a, b]) => t("ov.netladen", { van: tijd(a), tot: tijd(b + 1) })).join(" · ");
  }
  const sy = (v) => (v / top) * M;
  reeks.forEach((r, i) => {
    const x = i * bw;
    const g = svg("g", { class: r.per_uur ? "kolom per-uur" : "kolom", "data-i": i });
    g.appendChild(svg("rect", { x: x.toFixed(2), y: 0, width: bw.toFixed(2), height: H, class: "raak" }));
    let y = M;
    if (r.in) for (const [k, c] of IN) {
      const h = Math.min(sy(r.in[k]), y);
      if (h < 0.05) continue;
      y -= h;
      g.appendChild(svg("rect", { x: x.toFixed(2), y: y.toFixed(2), width: Math.max(bw - gat, 0.6).toFixed(2), height: h.toFixed(2), class: "r-" + c }));
    }
    y = M;
    if (r.uit) for (const [k, c] of UIT) {
      const h = Math.min(sy(r.uit[k]), H - y);
      if (h < 0.05) continue;
      g.appendChild(svg("rect", { x: x.toFixed(2), y: y.toFixed(2), width: Math.max(bw - gat, 0.6).toFixed(2), height: h.toFixed(2), class: "r-" + c }));
      y += h;
    }
    el.appendChild(g);
  });
  el.appendChild(svg("line", { x1: 0, x2: W, y1: M, y2: M, class: "nul" }));
  tekenLading(d, el, W, H, bw);
  if (gekozen != null && gekozen < n) toonDetail(gekozen); else sluitDetail();
  el.setAttribute("aria-label", t("hist.bars_aria2", { in: kwh3(d.totaal.opgewekt_kwh + d.totaal.afname_kwh + d.totaal.uit_batterij_kwh), huis: kwh3(d.totaal.verbruik_kwh) }));

  // As
  const as = $("h-as");
  as.textContent = "";
  as.className = d.periode === "dag" && (d.laadtoestand || []).length > 1 ? "axis as-lr" : "axis pad";
  if (d.periode === "dag") {
    for (const l of ["00", "06", "12", "18", "24"]) { const s = document.createElement("span"); s.textContent = l; as.appendChild(s); }
  } else {
    as.className = "axis pad dicht";
    const ticks = d.periode === "maand" ? [0, 9, 19, n - 1] : reeks.map((_, i) => i);
    reeks.forEach((r, i) => { const s = document.createElement("span"); s.textContent = ticks.includes(i) ? r.label : ""; as.appendChild(s); });
  }
}


/* Kwartieren waarin de batterij van het net laadde, als aaneengesloten blokken [van, tot] */
function laadBlokken(reeks) {
  const ja = reeks.map((r) => !!(r.in && r.uit && r.uit.bat_in > 0.02 && r.in.net >= r.uit.bat_in * 0.7 && r.in.zon < r.uit.bat_in));
  const uit = [];
  ja.forEach((v, i) => {
    if (!v) return;
    const laatste = uit[uit.length - 1];
    if (laatste && laatste[1] >= i - 2) laatste[1] = i; else uit.push([i, i]);
  });
  return uit.filter(([a, b]) => b - a >= 1);
}

/* Lading van de batterij als punten [positie in kwartieren, %], gesorteerd */
function ladingPunten(d) {
  return (d.laadtoestand || []).map((q) => [q.uur * 4 + 0.5, Math.max(0, Math.min(100, q.soc))]).sort((a, b) => a[0] - b[0]);
}
/* Lading op een positie (in kwartieren), tussen twee metingen in; buiten de metingen null */
function ladingOp(pts, p) {
  if (!pts.length || p < pts[0][0] - 0.5 || p > pts[pts.length - 1][0] + 0.5) return null;
  if (p <= pts[0][0]) return pts[0][1];
  for (let k = 1; k < pts.length; k++) {
    const [p1, v1] = pts[k];
    if (p <= p1) { const [p0, v0] = pts[k - 1]; return v0 + ((v1 - v0) * (p - p0)) / (p1 - p0 || 1); }
  }
  return pts[pts.length - 1][1];
}

/* De lading als groene lijn door de kwartiergrafiek, met eigen as rechts */
function tekenLading(d, el, W, H, bw) {
  const metLijn = d.periode === "dag" && (d.laadtoestand || []).length > 1;
  $("hy-r").hidden = !metLijn;
  $("kw-eenh").hidden = !metLijn;
  $("kw-eenheid").hidden = metLijn;
  $("kw-leg-lijn").hidden = !metLijn;
  const nu = $("kw-nu");
  nu.hidden = true;
  zetKwBat();
  if (!metLijn) return;
  const pts = ladingPunten(d).map(([p, v]) => [p * bw, (H / 2) * (1 - v / 100), v]);  // 0% ligt op de x-as
  const pad = "M" + pts.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join(" L");
  el.appendChild(svg("path", { d: pad, class: "soc-halo" }));
  el.appendChild(svg("path", { d: pad, class: "soc-lijn2" }));
  if (d.lopend) {
    const [x, y, v] = pts[pts.length - 1];
    el.appendChild(svg("line", { x1: x.toFixed(1), x2: x.toFixed(1), y1: 0, y2: H, class: "nu-lijn" }));
    nu.style.left = (x / W * 100) + "%";
    nu.style.top = (y / H * 100) + "%";
    nu.lastElementChild.textContent = Math.round(v) + "%";
    nu.classList.toggle("onder", y < H * 0.12);
    nu.hidden = false;
  }
}

/* Batterij nu, rechts in de kop van de kwartiergrafiek (alleen bij vandaag) */
let laatsteVermogen = null;
function zetKwBat() {
  const chip = $("kw-bat");
  if (!chip) return;
  const v = laatsteVermogen;
  const tonen = !!(histData && histData.periode === "dag" && histData.lopend && v && v.laadtoestand != null);
  chip.hidden = !tonen;
  $("kw-eenheid").hidden = tonen || !$("hy-r").hidden;
  if (!tonen) return;
  const soc = Math.max(0, Math.min(100, v.laadtoestand));
  $("kw-bat-vul").style.height = soc + "%";
  $("kw-bat-pct").textContent = Math.round(soc) + "%";
  const b = v.batterij || 0;
  $("kw-bat-status").textContent = Math.abs(b) < 15 ? t("bat.rust") : (([e, ...r]) => e.toLowerCase() + r.join(""))(t(b > 0 ? "bat.ontlaadt" : "bat.laadt", { w: watt(b) }));
  chip.setAttribute("aria-label", t("kw.nu_aria", { pct: Math.round(soc) }));
}

/* Tik op een staaf: details van dat moment; tik ernaast: terug naar het overzicht */
let gekozen = null;
function sluitDetail() {
  gekozen = null;
  const d = $("h-detail");
  if (d) d.hidden = true;
  if ($("h-tik")) $("h-tik").hidden = false;
  document.querySelectorAll("#h-bars .kolom").forEach((k) => k.classList.remove("sel", "dim"));
  $("h-bars").classList.remove("gekozen");
  if ($("kw-sel")) $("kw-sel").hidden = true;
  if ($("kw-nu")) $("kw-nu").classList.remove("weg");
}
function batRij(i) {
  const sel = $("kw-sel");
  sel.hidden = true;
  if (!histData || histData.periode !== "dag") return "";
  const pts = ladingPunten(histData);
  const van = ladingOp(pts, i), tot = ladingOp(pts, i + 1), mid = ladingOp(pts, i + 0.5);
  if (van == null || tot == null || mid == null) return "";
  const n = histData.reeks.length;
  sel.style.left = ((i + 0.5) / n * 100) + "%";
  sel.style.top = (50 - mid / 2) + "%";
  sel.hidden = false;
  $("kw-nu").classList.add("weg");
  return `<div class="kw-batrij"><span class="mbat" aria-hidden="true"><i style="height:${tot}%"></i></span><span>${esc(t("kw.detail_bat", { van: Math.round(van), tot: Math.round(tot) }))}</span><span class="bar" aria-hidden="true"><i style="width:${tot}%"></i></span></div>`;
}
function toonDetail(i) {
  const r = histData && histData.reeks[i];
  if (!r) return sluitDetail();
  gekozen = i;
  $("h-bars").classList.add("gekozen");
  document.querySelectorAll("#h-bars .kolom").forEach((k) => k.classList.toggle("sel", +k.dataset.i === i));
  const tijd = histData.periode === "dag"
    ? (() => { const [h, m] = r.label.split(":").map(Number); const e = (h * 60 + m + 15) % 1440; return `${r.label}–${String(Math.floor(e / 60)).padStart(2, "0")}:${String(e % 60).padStart(2, "0")}`; })()
    : r.label;
  const v = (x) => (x == null ? "–" : fmtGetal(x, histData.periode === "dag" ? 3 : 2));
  const rij = (cls, naam, x) => `<div><i class="sw ${cls}"></i><span>${esc(naam)}</span><b>${v(x)}</b></div>`;
  const ri = r.in || {}, ru = r.uit || {};
  const d = $("h-detail");
  d.innerHTML = `<div class="row"><b>${esc(tijd)}</b><span class="note">kWh${r.kosten != null ? " · " + esc(euro(r.kosten, 2)) : ""}</span>
      <button type="button" class="rond klein" id="h-detail-sluit" aria-label="${esc(t("li.sluiten"))}">×</button></div>
    <div class="detail-kol"><small>${esc(t("hist.kwam_binnen"))}</small>${rij("c-bg-zon", t("node.zon"), ri.zon)}${rij("c-bg-bat", t("node.batterij"), ri.bat_uit)}${rij("c-bg-net", t("node.net"), ri.net)}</div>
    <div class="detail-kol"><small>${esc(t("hist.ging_naar"))}</small>${rij("c-bg-huis", t("node.huis"), ru.huis)}${rij("c-bg-batin", t("node.batterij"), ru.bat_in)}${rij("c-bg-terug", t("node.terug"), ru.terug)}</div>
    ${batRij(i)}
    ${r.in ? "" : `<p class="note">${esc(t("hist.geen_meting"))}</p>`}`;
  d.hidden = false;
  $("h-tik").hidden = true;
  $("h-detail-sluit").addEventListener("click", (e) => { e.stopPropagation(); sluitDetail(); });
}
$("h-bars").addEventListener("click", (e) => {
  const k = e.target.closest(".kolom");
  if (!k) return sluitDetail();
  e.stopPropagation();
  const i = +k.dataset.i;
  if (i === gekozen) sluitDetail(); else toonDetail(i);
});
$("h-detail").addEventListener("click", (e) => e.stopPropagation());
document.addEventListener("click", () => { if (gekozen != null) sluitDetail(); });

async function verversHistorie() {
  clearTimeout(histTimer);
  try {
    const q = `api/history?periode=${periode}` + (periodeDatum ? `&datum=${periodeDatum}` : "");
    tekenHistorie(await haal(metTaal(q)));
  } catch (e) {
    $("h-dekking").textContent = t("hist.fout");
  }
  if (tab === "overzicht" && !periodeDatum) histTimer = setTimeout(verversHistorie, 60 * 1000);
}

document.querySelectorAll("[data-periode]").forEach((b) =>
  b.addEventListener("click", () => {
    periode = b.dataset.periode;
    periodeDatum = null;
    gekozen = null;
    document.querySelectorAll("[data-periode]").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
    verversHistorie();
  })
);
$("h-vorige").addEventListener("click", (e) => { e.stopPropagation(); gekozen = null; if (histData) { periodeDatum = histData.vorige; verversHistorie(); } });
$("h-volgende").addEventListener("click", (e) => {
  e.stopPropagation(); gekozen = null;
  if (histData && histData.volgende) { periodeDatum = histData.volgende; verversHistorie(); }
});

/* ---------- Batterij ---------- */

let sysTimer = null;
let laatsteSysteem = null;

const datumKort = (iso) => (iso ? new Date(iso + "T12:00:00").toLocaleDateString(locale(), { day: "numeric", month: "short", year: "numeric" }) : "–");

function tekenSysteem(d) {
  laatsteSysteem = d;
  const p = d.panelen;
  const box = $("y-panelen");
  box.textContent = "";
  const omv = new Map(((laatsteStatus && laatsteStatus.omvormers.lijst) || []).map((o) => [o.nr, o]));
  if (p && p.lijst.length) {
    const best = Math.max(0.001, ...p.lijst.map((x) => x.vandaag_kwh || 0));
    const zwak = new Set((p.zwak || []).map((z) => z.nr));
    for (const x of p.lijst) {
      const o = omv.get(x.nr) || {};
      const st = o.status || x.status || "ok";
      const r = (x.vandaag_kwh || 0) / best;
      const el = document.createElement("div");
      el.className = "ptegel" + (zwak.has(x.nr) ? " zwak" : "") + (st === "fout" ? " fout" : st === "let_op" ? " let_op" : "");
      el.style.setProperty("--licht", Math.max(0.15, Math.min(1, (r - 0.4) / 0.6)).toFixed(2));
      el.title = o.reden || (o.serie ? t("status.omvormer", { serie: o.serie }) : "");
      const nu = x.slaapt || o.slaapt ? t("status.slaapt") : x.watt == null ? "–" : watt(x.watt);
      el.innerHTML = `<div class="pkop"><span>${esc(t("status.paneel", { nr: x.nr }))}</span><i class="pstip ${st}" aria-label="${esc(t("status." + (["ok", "let_op", "fout"].includes(st) ? st : "onbekend")))}"></i></div>
        <b>${x.vandaag_kwh == null ? "–" : fmtGetal(x.vandaag_kwh, 3)}</b><small class="eenheid">kWh</small>
        <div class="meter"><i style="width:${(r * 100).toFixed(0)}%"></i></div>
        <div class="pvoet"><span>${esc(nu)}</span><span>${x.temp == null ? "" : Math.round(x.temp) + "°"}</span></div>`;
      box.appendChild(el);
    }
    $("y-noot").textContent = p.bron === "eigen telling" ? t("sys.eigen_telling") : "";
  } else {
    box.innerHTML = `<p class="note">${esc(t("status.geen_omv"))}</p>`;
  }

  const b = d.batterij;
  const v = b.vandaag;
  $("b-in").textContent = kwh3(v.geladen_kwh);
  $("b-uit").textContent = kwh3(v.ontladen_kwh);
  $("b-cycli").textContent = v.cycli == null ? "–" : fmtGetal(v.cycli, 3);
  zetOpbrengst($("b-op-vandaag"), v.opbrengst);
  const pts = b.curve || [];
  if (pts.length) {
    const xy = pts.map((q) => [((q.uur / 24) * 316).toFixed(1), (78 - (q.soc / 100) * 76).toFixed(1)]);
    const lijn = "M" + xy.map(([x, y]) => `${x} ${y}`).join(" L");
    $("b-lijn").setAttribute("d", lijn);
    $("b-vlak").setAttribute("d", `${lijn} L${xy[xy.length - 1][0]} 78 L${xy[0][0]} 78 Z`);
    $("b-curve").setAttribute("aria-label", t("bat.curve_nu", { pct: Math.round(pts[pts.length - 1].soc) }));
  }
  // het laadblok toont wanneer de batterij vandaag echt van het net laadde (gemeten), niet het ingestelde schema
  const vlak = $("b-laadvlak");
  vlak.textContent = "";
  const uren = b.netladen || [];
  $("ob-leg-nacht").hidden = !uren.length;
  if (uren.length) {
    for (const h of uren) vlak.appendChild(svg("rect", { x: (h / 24 * 316).toFixed(1), y: 2, width: (316 / 24).toFixed(1), height: 76, class: "laadvlak" }));
    $("ob-nacht-tekst").textContent = t("ov.netladen", { van: uurT(Math.min(...uren)), tot: uurT(Math.max(...uren) + 1) });
  }
  const n = b.nachtladen;
  const nacht = $("b-nacht");
  if (n.vol_om) { nacht.textContent = t("bat.vol_om", { tijd: n.vol_om }); nacht.className = "status"; }
  else if (n.geladen && n.max_procent != null && new Date().getHours() >= 9) { nacht.textContent = t("bat.niet_vol", { pct: n.max_procent }); nacht.className = "status mis"; }
  else nacht.textContent = "";
}

async function verversSysteem() {
  clearTimeout(sysTimer);
  try { tekenSysteem(await haal("api/systeem")); } catch (e) { /* volgende keer opnieuw */ }
  if (tab === "systeem" || tab === "overzicht") sysTimer = setTimeout(verversSysteem, 60 * 1000);
}

/* ---------- Status ---------- */

const ICOON = {
  ok: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>',
  let_op: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"><path d="M12 7v6M12 17h.01"/></svg>',
  fout: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>',
};
let statusTimer = null;
let laatsteStatus = null;

function esc(s) { return String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])); }

function badge(id, status) {
  const el = $(id);
  const s = ["ok", "let_op", "fout"].includes(status) ? status : "onbekend";
  el.className = "badge " + s;
  el.textContent = t("status." + s);
}

function rijen(id, items) {
  const dl = $(id);
  dl.innerHTML = items
    .filter(([, v]) => v !== null && v !== undefined && v !== "")
    .map(([k, v, cls]) => `<dt>${esc(k)}</dt><dd class="${cls || ""}">${esc(v)}</dd>`)
    .join("") || `<dt>${esc(t("status.geen_gegevens"))}</dt><dd></dd>`;
}

const jaNee = (v, ja = "ja", nee = "nee") => (v === true ? t(ja) : v === false ? t(nee) : null);

function tekenStatus(d) {
  laatsteStatus = d;
  // Stip bij Instellingen (daar staat Systeem): geel = let op, roze = storing
  $("tab-melding").hidden = d.niveau === "ok";
  $("tab-melding").classList.toggle("let_op", d.niveau !== "fout");
  $("tab-melding").title = d.niveau === "ok" ? "" : t("status.stip");
  const ic = $("s-icoon");
  ic.className = "s-icoon " + d.niveau;
  ic.innerHTML = ICOON[d.niveau] || "";
  const n = d.meldingen.length;
  $("s-kop").textContent = d.niveau === "ok" ? t("status.alles") : n === 1 ? t("status.een") : t("status.meer", { n });
  $("s-tijd").textContent = t("status.tijd", { tijd: d.gecontroleerd });

  const box = $("s-meldingen");
  box.hidden = !n;
  box.innerHTML = d.meldingen
    .map((m) => `<div class="melding ${m.niveau}"><span class="stip"></span><div><small>${esc(m.onderdeel)}</small>${esc(m.tekst)}</div></div>`)
    .join("");

  // Omvormers: status per paneel in de tegels van Systeem
  const o = d.omvormers;
  $("s-omv-noot").textContent = o.aantal && o.slapen
    ? t("status.omv_slapen", { aantal: o.aantal })
    : o.aantal
    ? t("status.omv_noot", { actief: o.actief, aantal: o.aantal, watt: watt(o.totaal_watt) })
    : o.ophaalfout ? t("status.niet_opgehaald", { fout: o.ophaalfout }) : "";
  if (laatsteSysteem) tekenSysteem(laatsteSysteem);

  // Batterij
  const b = d.batterij;
  badge("s-bat-badge", b.status);
  const bat = b.lijst[0];
  rijen("s-bat", bat ? [
    [t("rij.status"), bat.reden ? bat.reden : t("status.ok"), bat.status],
    [t("rij.laadtoestand"), bat.laadtoestand != null ? bat.laadtoestand + "%" : null],
    [t("rij.temperatuur"), bat.temperatuur != null ? bat.temperatuur + " °C" : null],
    [t("rij.capaciteit"), bat.capaciteit_kwh != null ? fmtGetal(bat.capaciteit_kwh, 1) + " kWh" : null],
    [t("rij.communiceert"), jaNee(bat.communiceert)],
    [t("rij.actief"), jaNee(bat.actief)],
    [t("rij.slaapstand"), jaNee(bat.slaapstand, "aan", "uit")],
    [t("rij.signaal"), bat.signaal != null ? t("rij.signaal_van", { n: bat.signaal }) : null],
    [t("rij.laatste"), bat.laatste],
    [t("rij.serie"), bat.serie],
  ] : [[t("rij.status"), b.ophaalfout ? t("status.niet_opgehaald_kort") : t("status.geen_batterij"), "let_op"]]);

  // Gateway
  const g = d.gateway;
  badge("s-gw-badge", g.status);
  rijen("s-gw", [
    [t("rij.bereikbaar"), t(g.bereikbaar ? "ja" : "nee"), g.bereikbaar ? "ok" : "fout"],
    [t("rij.laatste_meting"), g.laatste_meting],
    [t("rij.verbinding"), g.verbinding ? g.verbinding + (g.signaal ? t("rij.signaal_kort", { s: g.signaal }) : "") : null],
    [t("rij.cloud"), g.cloud == null ? null : t(g.cloud ? "rij.verbonden" : "rij.geen_verbinding"), g.cloud === false ? "let_op" : ""],
    [t("rij.laatste_cloud"), g.laatste_cloud],
    [t("rij.opslag"), g.opslag_procent != null ? t("rij.opslag_vol", { pct: g.opslag_procent }) : null],
    [t("rij.firmware"), g.firmware],
    [t("rij.serie"), g.serienummer],
    [t("rij.token"), g.token_verloopt ? t("rij.token_dagen", { datum: g.token_verloopt, dagen: g.token_dagen }) : null, g.token_dagen != null && g.token_dagen < 30 ? "let_op" : ""],
  ]);

  // App
  const a = d.app;
  rijen("s-app", [
    [t("rij.versie"), a.versie],
    [t("rij.prijzen_vandaag"), t(a.prijzen_vandaag ? "rij.binnen" : "rij.ontbreken"), a.prijzen_vandaag ? "ok" : "let_op"],
    [t("rij.prijzen_morgen"), t(a.prijzen_morgen ? "rij.binnen" : "rij.nog_niet")],
    [t("rij.metingen_sinds"), a.metingen_sinds],
    [t("rij.database"), a.database_mb != null ? fmtGetal(a.database_mb, 1) + " MB" : null],
    ...haRijen(a.ha_historie),
    ...p1Rijen(a.p1),
  ]);

}

function p1Rijen(p) {
  if (!p) return [];
  if (p.status === "fout") return [[t("rij.p1"), t("rij.ha_fout", { fout: p.fout || "" }), "let_op"]];
  if (p.status === "niet_gevonden") return [[t("rij.p1"), t("rij.p1_niet")]];
  if (p.uren) return [[t("rij.p1"), t("rij.p1_ok", { sinds: p.sinds, tot: p.tot }), "ok"]];
  return [[t("rij.p1"), t(p.status === "bezig" ? "rij.ha_bezig" : "rij.ha_wacht")]];
}

function haRijen(h) {
  if (!h) return [];
  if (h.status === "uit") return [[t("rij.ha"), t("rij.ha_uit_" + (h.reden || "uitgezet")), h.reden === "geen_toegang" ? "let_op" : ""]];
  if (h.status === "fout") return [[t("rij.ha"), t("rij.ha_fout", { fout: h.fout || "" }), "let_op"]];
  if (h.sinds) return [[t("rij.ha"), t("rij.ha_sinds", { datum: h.sinds }) + (h.status === "bezig" ? " · " + t("rij.ha_bezig") : ""), "ok"]];
  return [[t("rij.ha"), t(h.status === "bezig" ? "rij.ha_bezig" : "rij.ha_wacht")]];
}

async function verversStatus(vernieuw = false) {
  clearTimeout(statusTimer);
  if (vernieuw) $("s-kop").textContent = t("status.controleren");
  try { tekenStatus(await haal(metTaal("api/system" + (vernieuw ? "?vernieuw=1" : "")))); }
  catch (e) { $("s-kop").textContent = t("status.ophaalfout"); }
  statusTimer = setTimeout(() => verversStatus(false), (tab === "systeem" ? 60 : 300) * 1000);
}
$("s-vernieuw").addEventListener("click", () => verversStatus(true));

/* ---------- Advies ---------- */

let advies = null;
let adviesT = 0;
const uurT = (h) => String(((h % 24) + 24) % 24).padStart(2, "0") + ":00";
const euro2 = (v) => euro(v, 2);

function adviesKop(p) {
  const a = p.advies;
  return a ? t("adv.kop_laden", { van: uurT(a.start), tot: uurT(a.eind), limiet: a.limiet }) : t("adv.kop_niet");
}

function nachtLabel(p) {
  const d = new Date(p.dag + "T12:00:00");
  const v = new Date(d.getTime() - 86400000);
  const f = (x) => x.toLocaleDateString(locale(), { weekday: "long" });
  return t("adv.nacht", { van: f(v), tot: f(d) });
}

function schemaTekst(sc) {
  return sc.limiet ? `${uurT(sc.start)} – ${uurT(sc.eind)} (${sc.limiet}%)` : t("adv.geen_schema");
}

async function laadAdvies(vernieuw = false) {
  if (!vernieuw && advies && Date.now() - adviesT < 5 * 60 * 1000) return advies;
  try { advies = await haal("api/advies" + (vernieuw ? "?vernieuw=1" : "")); adviesT = Date.now(); } catch (e) { /* later opnieuw */ }
  return advies;
}

function tekenAdvies() { if (typeof tekenVoorspelling === "function") tekenVoorspelling(); }

// Instellingen voor het advies
function vulAdviesInstellingen() {
  const c = advies && advies.instellingen;
  vulEnphase();
  vulVasteKosten();
  vulVastTarief();
  if (!c) return;
  $("ai-kwp").value = c.kwp;
  $("ai-azimut").value = c.azimut;
  $("ai-helling").value = c.helling;
  $("sl-prijs").value = c.batterij_prijs ?? 5000;
  $("sl-cycli").value = c.batterij_cycli ?? 6000;
  $("sl-drempel").value = c.extra_drempel ?? 0.25;
  toonSlijtage();
}

// Vaste kosten meetellen in de bedragen (zoals Mijn Vattenfall)
async function vulVasteKosten() {
  try {
    const v = await haal("api/stroomkosten");
    $("vk-mee").checked = !!v.mee;
    $("vk-uitleg").textContent = t("vk.uitleg", {
      dag: euro(v.per_dag, 2), levering: euro(v.levering, 2), netbeheer: euro(v.netbeheer, 2), korting: euro(v.vermindering, 2),
    });
  } catch (e) { /* laat staan */ }
}
$("vk-mee").addEventListener("change", async (e) => {
  try {
    await fetch("api/stroomkosten", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mee: e.target.checked }) });
  } catch (err) { /* volgende keer opnieuw */ }
  vulVasteKosten();
  if (typeof verversNu === "function") verversNu();
});

function toonSlijtage() {
  const cap = (advies && advies.plan && advies.plan.capaciteit) || 5;
  const p = parseFloat($("sl-prijs").value), n = parseFloat($("sl-cycli").value);
  const per = Number.isFinite(p) && n > 0 ? p / (cap * n) : null;
  $("sl-per-kwh").textContent = per == null ? "–" : euro(per);
  $("sl-uitleg").textContent = per == null ? "" : t("sl.per_kwh_u", { prijs: fmtGetal(p, 0), kwh: fmtGetal(cap, 0), cycli: fmtGetal(n, 0) });
}

async function bewaarAdviesInstellingen(extra) {
  const body = extra && ("vast_tarief" in extra || "batterij_prijs" in extra) ? extra : {
    kwp: parseFloat($("ai-kwp").value), azimut: parseInt($("ai-azimut").value, 10), helling: parseInt($("ai-helling").value, 10),
  };
  for (const k of Object.keys(body)) if (!Number.isFinite(body[k]) && !(k.startsWith("vast_") && body[k] === null)) delete body[k];
  try {
    const r = await fetch("api/advies/instellingen", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (r.ok) { advies = await r.json(); adviesT = Date.now(); }
  } catch (e) { /* blijft zoals het was */ }
}
for (const id of ["ai-kwp", "ai-azimut", "ai-helling"]) $(id).addEventListener("change", () => bewaarAdviesInstellingen());
for (const id of ["sl-prijs", "sl-cycli", "sl-drempel"]) {
  $(id).addEventListener("input", toonSlijtage);
  $(id).addEventListener("change", () => bewaarAdviesInstellingen({
    batterij_prijs: parseFloat($("sl-prijs").value), batterij_cycli: parseFloat($("sl-cycli").value), extra_drempel: parseFloat($("sl-drempel").value),
  }));
}

/* ---------- Enphase-instellingen: wat staat er in de Enphase-app ---------- */

const vandaagIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const morgenIso = () => { const d = new Date(Date.now() + 86400000); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const modusNaam = (m) => t(m === "ai" ? "en.ai" : m === "backup" ? "en.backup" : "en.zelfverbruik");
function schemaKort(x) {
  if (!x || !x.limiet) return t("en.niet_laden");
  return t("en.schema", { van: uurT(x.start), tot: uurT(x.eind), limiet: x.limiet });
}
function instellingTekst(x) {
  if (!x) return "–";
  if (x.modus === "ai") return `${modusNaam("ai")} · ${t("en.reserve_k", { r: x.reserve })}`;
  return `${modusNaam(x.modus)} · ${schemaKort(x)} · ${t("en.reserve_k", { r: x.reserve })}`;
}
const vanafTekst = (x) => (x.bron === "begin" ? t("en.vanaf_begin") : t("en.vanaf_datum", { datum: datumKort(x.vanaf) }));
let enModus = "zelfverbruik";

function zetEnModus(m) {
  enModus = m;
  document.querySelectorAll("[data-modus]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.modus === m)));
  $("en-schema-rij").hidden = m === "ai";
}

let enLogAlles = false;  // alle regels van het logboek tonen
function vulEnphase() {
  const uren = Array.from({ length: 24 }, (_, h) => `<option value="${h}">${uurT(h)}</option>`).join("");
  if (!$("en-start").options.length) {
    $("en-start").innerHTML = uren;
    $("en-eind").innerHTML = uren;
    $("en-limiet").innerHTML = Array.from({ length: 21 }, (_, i) => `<option value="${i * 5}">${i * 5}%</option>`).join("");
    $("en-reserve").innerHTML = Array.from({ length: 21 }, (_, i) => `<option value="${i * 5}">${i * 5}%</option>`).join("");
  }
  const e = advies && advies.enphase;
  if (!e) return;
  const nu = e.nu;
  const gw = e.gateway;
  let gwRegel = "";
  if (gw && gw.modus) {
    const anders = gw.modus !== nu.modus;
    gwRegel = `<p class="en-gw ${anders ? "c-duur" : ""}">${esc(t(anders ? "en.gw_anders" : "en.gw_zelfde", { modus: modusNaam(gw.modus) }))}</p>`;
  } else {
    gwRegel = `<p class="note">${esc(t("en.gw_onbekend"))}</p>`;
  }
  $("en-nu").innerHTML = `<span class="note">${esc(t("en.nu"))}</span><b>${esc(instellingTekst(nu))}</b><small class="note">${esc(vanafTekst(nu))}</small>${gwRegel}`;
  // formulier: begin bij wat er nu staat
  if (!$("en-vanaf").value) {
    zetEnModus(nu.modus === "ai" ? "ai" : "zelfverbruik");
    $("en-start").value = nu.start; $("en-eind").value = nu.eind;
    $("en-limiet").value = Math.round(nu.limiet / 5) * 5;
    $("en-reserve").value = Math.round((nu.reserve ?? 5) / 5) * 5;
    $("en-vanaf").value = vandaagIso();
  }
  // Kort houden: wat nog komt, wat vandaag geldt en de twee regels daarvoor. De rest achter ‘Ouder’.
  const iNu = e.log.findIndex((x) => x.vanaf === nu.vanaf);
  const kort = iNu < 0 ? 3 : iNu + 3;
  const toon = enLogAlles || e.log.length <= kort + 1 ? e.log : e.log.slice(0, kort);
  const ouder = e.log.length - toon.length;
  $("en-log").innerHTML = toon.map((x, i) => `
    <div class="keuze rij en-regel"><span class="stack"><b>${esc(instellingTekst(x))}</b><small>${esc(vanafTekst(x))}${x.bron === "advies" ? " · " + esc(t("en.bron_advies")) : x.bron === "vast" ? " · " + esc(t("en.bron_vast")) : ""}${x.vanaf === nu.vanaf ? " · " + esc(t("en.geldt_nu")) : x.vanaf > nu.vanaf ? " · " + esc(t("en.komt_nog")) : ""}</small></span>
      ${e.log.length > 1 ? `<button type="button" class="rond klein" data-weg="${esc(x.vanaf)}" aria-label="${esc(t("en.verwijder"))}">${SLUIT}</button>` : ""}</div>`).join("")
    + (ouder > 0 ? `<button type="button" class="en-meer" data-en-meer="1">${esc(t("en.ouder", { n: ouder, sinds: datumKort(e.log[e.log.length - 1].vanaf) }))}</button>`
      : enLogAlles && e.log.length > kort + 1 ? `<button type="button" class="en-meer" data-en-meer="0">${esc(t("en.minder"))}</button>` : "");
}
$("en-log").addEventListener("click", (ev) => {
  const k = ev.target.closest("[data-en-meer]");
  if (!k) return;
  enLogAlles = k.dataset.enMeer === "1";
  vulEnphase();
});

async function enphaseVastleggen(regel) {
  const r = await fetch("api/advies/enphase", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(regel) });
  const d = await r.json();
  if (!r.ok) throw new Error(d.fout || r.status);
  advies = d; adviesT = Date.now();
  vergelijking = null;
  return d;
}

document.querySelectorAll("[data-modus]").forEach((b) => b.addEventListener("click", () => zetEnModus(b.dataset.modus)));
$("en-bewaar").addEventListener("click", async () => {
  const m = $("en-melding");
  const regel = {
    vanaf: $("en-vanaf").value || vandaagIso(), modus: enModus,
    start: parseInt($("en-start").value, 10), eind: parseInt($("en-eind").value, 10),
    limiet: parseInt($("en-limiet").value, 10), reserve: parseInt($("en-reserve").value, 10), bron: "hand",
  };
  try {
    await enphaseVastleggen(regel);
    $("en-vanaf").value = "";
    vulEnphase();
    m.hidden = false; m.textContent = t("en.bewaard");
  } catch (e) { m.hidden = false; m.textContent = t("en.fout", { fout: e.message }); }
});
$("en-log").addEventListener("click", async (ev) => {
  const k = ev.target.closest("[data-weg]");
  if (!k || !confirmWeg(k.dataset.weg)) return;
  try { await enphaseVastleggen({ verwijder: k.dataset.weg }); $("en-vanaf").value = ""; vulEnphase(); } catch (e) { /* laat staan */ }
});
// Bevestigen in de app zelf (geen browserdialoog): twee keer tikken
let wegKlaar = null;
function confirmWeg(vanaf) {
  if (wegKlaar === vanaf) { wegKlaar = null; return true; }
  wegKlaar = vanaf;
  const m = $("en-melding"); m.hidden = false; m.textContent = t("en.nogmaals");
  setTimeout(() => { if (wegKlaar === vanaf) wegKlaar = null; }, 4000);
  return false;
}

/* ---------- Terugrekenen: vast schema, contract 2027, AI-modus ---------- */

let vergelijking = null, vergelijkingT = 0;
let paPagina = null; // "vast" | "contract" | "ai"

async function laadVergelijking(vernieuw = false) {
  if (!vernieuw && vergelijking && Date.now() - vergelijkingT < 10 * 60 * 1000) return vergelijking;
  try { vergelijking = await haal("api/advies/vergelijk"); vergelijkingT = Date.now(); } catch (e) { /* later */ }
  return vergelijking;
}

const pil = (tekst, soort = "") => `<span class="pil-s ${soort}">${esc(tekst)}</span>`;
const dagKort = (iso) => new Date(iso + "T12:00:00").toLocaleDateString(locale(), { weekday: "short", day: "numeric", month: "short" });

function tekenVergelijkKaarten() {
  const v = vergelijking;
  const nuModus = advies && advies.enphase && advies.enphase.nu.modus;
  const zet = (id, tekst) => { const el = $(id); if (el) el.textContent = tekst; };
  const vs = v && v.vast;
  zet("vs-rij-vast", !vs ? t("vs2.verder_vast") : vs.status !== "ok" ? t("vs.te_weinig", { n: vs.dagen || 0 })
    : vs.goed ? t("vs2.vast_goed", { schema: schemaKort(vs.nu) }) : t("vs2.vast_beter", { schema: schemaKort(vs.beste), bedrag: euro2(vs.scheelt) }));
  const c = v && v.contract;
  let ct = t("vs2.verder_2027");
  if (c && c.status === "ok") {
    const per = Object.fromEntries(c.opties.map((o) => [o.id, o]));
    ct = !per.vast ? t("c27.dyn_kop", { bedrag: euro2(Math.min(per.dynamisch.maand, per.dynamisch_zonder.maand)) })
      : c.verschil_maand >= 1 ? t("c27.dyn_beter", { bedrag: euro2(c.verschil_maand) })
      : c.verschil_maand <= -1 ? t("c27.vast_beter", { bedrag: euro2(-c.verschil_maand) }) : t("c27.gelijk");
  }
  zet("vs-rij-contract", ct);
  const ai = v && v.ai;
  let at = t("vs2.verder_ai");
  if (ai && ai.status === "ok") {
    const n = ai.dagen.length, d = ai.verschil;
    at = Math.abs(d) < 0.05 * n ? t("ai.gelijk") : d > 0 ? t("ai.goedkoper", { bedrag: euro2(d) }) : t("ai.duurder", { bedrag: euro2(-d) });
  } else if (nuModus === "ai") at = t("ai.eerste_dag");
  zet("vs-rij-ai", at);
  if (paPagina) tekenPaPagina();
}

function openPaPagina(soort) {
  paPagina = soort;
  const el = $("pa-detail");
  el.hidden = false;
  $("scherm-voorspelling").classList.add("met-detail");
  tekenPaPagina();
  if (!window.matchMedia("(min-width: 900px) and (orientation: landscape)").matches) window.scrollTo(0, 0);
  const k = el.querySelector(".terug, .sluit-paneel"); if (k) k.focus({ preventScroll: true });
}
function sluitPaPagina() {
  if (!paPagina) return;
  paPagina = null;
  aiDag = null;
  $("pa-detail").hidden = true;
  $("pa-detail").textContent = "";
  $("scherm-voorspelling").classList.remove("met-detail");
  document.querySelectorAll("#vs-verder .tik").forEach((k) => k.classList.remove("gekozen"));
}

function balken(rijen, label) {
  const w = rijen.map((r) => r.maand);
  const lo = Math.min(...w) * 0.9, hi = Math.max(...w);
  return rijen.map((r) => `<div class="vg-rij">
      <div class="row"><b>${esc(label(r))}</b>${r.soort === "beste" ? pil(t("vs.beste"), "groen") : r.soort === "nu" ? pil(t("vs.je_nu")) : ""}</div>
      <div class="vg-balk"><i class="vg-${r.soort || "ander"}" style="width:${hi > lo ? Math.max(6, ((r.maand - lo) / (hi - lo)) * 100) : 100}%"></i><b>${euro2(r.maand)}</b></div></div>`).join("");
}

function contractHtml(v, terug) {
    const c = v.contract;
    const kop = paginaKop(terug, t("c27.titel"), c && c.status === "ok" ? t("c27.sub", { van: datumKort(c.van), tot: datumKort(c.tot) }) : "");
    const aannames = `<section class="card list"><h2>${esc(t("c27.aannames"))}</h2>
        <label class="keuze rij"><span class="stack"><b>${esc(t("c27.a_tarief"))}</b><small>${esc(t("c27.a_tarief_u"))}</small></span><input id="c27-tarief" type="number" step="0.001" min="0" max="2" inputmode="decimal" value="${c && c.aannames.tarief != null ? c.aannames.tarief : ""}" placeholder="0,000"></label>
        <label class="keuze rij"><span class="stack"><b>${esc(t("c27.a_terug"))}</b><small>${esc(t("c27.a_terug_u"))}</small></span><input id="c27-terug" type="number" step="0.001" min="-1" max="2" inputmode="decimal" value="${c && c.aannames.terug != null ? c.aannames.terug : ""}" placeholder="0,000"></label>
        <p class="note pad-y">${esc(t("c27.a_uitleg"))}</p></section>`;
    if (!c || c.status !== "ok") return kop + `<p class="card leeg">${esc(t("c27.te_weinig"))}</p>` + aannames;
    const naam = { dynamisch: t("c27.r_dyn"), dynamisch_zonder: t("c27.r_dyn_zonder"), vast: t("c27.r_vast") };
    const rijen = c.opties.map((o) => ({ ...o, soort: o.id === c.beste ? "beste" : "" })).sort((a, b) => a.maand - b.maand);
    return kop +
      `<section class="card"><div class="row"><h2>${esc(t("c27.per_maand"))}</h2><span class="note">${esc(t("c27.na_2027"))}</span></div>
        ${balken(rijen, (r) => naam[r.id])}
        <p class="note">${esc(t("c27.nu_saldering", { bedrag: euro2(c.met_saldering.maand) }))}</p></section>` +
      `<section class="card"><h2>${esc(t("c27.jouw_jaar"))}</h2><dl class="kv">
        <dt>${esc(t("c27.zon"))}</dt><dd>${fmtGetal(c.zon_kwh, 0)} kWh</dd><dt>${esc(t("c27.verbruik"))}</dt><dd>${fmtGetal(c.verbruik_kwh, 0)} kWh</dd>
        <dt>${esc(t("c27.afname"))}</dt><dd>${fmtGetal(c.import_kwh, 0)} kWh</dd><dt>${esc(t("c27.teruglevering"))}</dt><dd>${fmtGetal(c.export_kwh, 0)} kWh</dd>
        <dt>${esc(t("c27.dagen"))}</dt><dd>${c.dagen}</dd></dl></section>` + aannames +
      `<section class="card"><h2>${esc(t("vs.hoe"))}</h2><ul class="stappen"><li>${esc(t("c27.hoe1"))}</li><li>${esc(t("c27.hoe2"))}</li><li>${esc(t("c27.hoe3"))}</li><li>${esc(t("c27.hoe4"))}</li></ul></section>`;
}

function tekenPaPagina() {
  const el = $("pa-detail");
  const v = vergelijking;
  document.querySelectorAll("#vs-verder .tik").forEach((k) => k.classList.toggle("gekozen", k.dataset.pagina === paPagina));
  const terug = t("et.morgen");
  if (!v) { el.innerHTML = paginaKop(terug, "…", ""); return; }
  if (paPagina === "vast") {
    const vs = v.vast;
    if (!vs || vs.status !== "ok") { el.innerHTML = paginaKop(terug, t("vs.titel"), "") + `<p class="card leeg">${esc(t("vs.te_weinig", { n: (vs && vs.dagen) || 0 }))}</p>`; return; }
    const b = vs.beste;
    el.innerHTML = paginaKop(terug, t("vs.titel"), t("vs.sub", { van: datumKort(vs.van), tot: datumKort(vs.tot) })) +
      `<div class="band pa-band"><span class="sub">${esc(vs.goed ? t("vs.goed") : t("vs.beste_vast"))}</span><b class="adv-hero">${esc(schemaKort(b))}</b>
        <div class="tiles"><div class="tile"><span>${esc(t("vs.scheelt_k"))}</span><b>${euro2(vs.goed ? 0 : vs.scheelt)}</b><small>${esc(t("vs.per_maand"))}</small></div>
        <div class="tile"><span>${esc(t("vs.start"))}</span><b>${b.laden ? uurT(b.start) : "–"}</b></div>
        <div class="tile"><span>${esc(t("vs.tot"))}</span><b>${b.laden ? b.limiet + "%" : "–"}</b></div></div></div>
      <section class="card"><div class="row"><h2>${esc(t("vs.vergelijking"))}</h2><span class="note">${esc(datumKort(vs.van))} – ${esc(datumKort(vs.tot))}</span></div>
        ${balken(vs.vergelijking, (r) => schemaKort(r))}
        <p class="note">${esc(t("vs.vergelijking_uitleg"))}</p></section>` +
      (vs.goed ? "" : `<section class="card"><h2>${esc(t("vs.omzetten"))}</h2>
        <ol class="stappen"><li>${esc(t("vs.stap1"))}</li><li>${esc(b.laden ? t("vs.stap2", { van: uurT(b.start), tot: uurT(b.eind), limiet: b.limiet }) : t("vs.stap2_niet"))}</li><li>${esc(t("vs.stap3"))}</li></ol>
        <button type="button" class="knop vol breed" data-a="aangepast">${esc(t("vs.aangepast"))}</button>
        <p class="note" id="vs-melding" role="status" hidden></p></section>`) +
      `<section class="card"><h2>${esc(t("vs.hoe"))}</h2><ul class="stappen">
        <li>${esc(t("vs.hoe1"))}</li><li>${esc(t("vs.hoe2", { kwh: fmtGetal(vs.capaciteit, 0), reserve: vs.reserve }))}</li><li>${esc(t("vs.hoe3"))}</li><li>${esc(t("vs.hoe4"))}</li></ul></section>`;
  } else if (paPagina === "contract") {
    el.innerHTML = contractHtml(v, terug);
  } else if (paPagina === "ai") {
    el.innerHTML = aiDag ? aiDagHtml() : aiOverzichtHtml(v.ai, terug);
  }
}

/* ---------- AI-modus tegenover het advies (ontwerp 26) ---------- */

let aiDag = null, aiDagData = null;
const aiTeken = (v) => (v > 0.005 ? "+" : v < -0.005 ? "−" : "");
const aiBedrag = (v) => aiTeken(v) + euro2(Math.abs(v));
const dagLang = (iso) => { const x = new Date(iso + "T12:00:00").toLocaleDateString(locale(), { weekday: "long", day: "numeric", month: "long" }); return x.charAt(0).toUpperCase() + x.slice(1); };

function aiStaven(dagen) {
  const W = 330, H = 160, L = 40, R = 8, T = 22, B = 22;
  const vals = dagen.map((d) => d.verschil);
  const m = Math.max(0.1, ...vals.map(Math.abs));
  const stap = [0.05, 0.1, 0.2, 0.25, 0.5, 1, 2, 5].find((x) => x * 2 >= m) || Math.ceil(m / 2);
  const top = stap * 2;
  const y = (v) => T + (H - T - B) * (top - v) / (2 * top);
  let s = "";
  for (const v of [-top, -stap, 0, stap, top]) {
    s += `<line x1="${L}" x2="${W - R}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}" class="${v === 0 ? "ai-nul" : "ai-lijn"}"/><text x="${L - 5}" y="${(y(v) + 3).toFixed(1)}" text-anchor="end" class="ai-as">${esc((v > 0 ? "+" : v < 0 ? "−" : "") + fmtGetal(Math.abs(v), 2))}</text>`;
  }
  s += `<text x="${L - 5}" y="${T - 10}" text-anchor="end" class="ai-as">€</text>`;
  const bw = (W - L - R) / Math.max(1, vals.length);
  const elk = Math.max(1, Math.ceil(vals.length / 8));
  vals.forEach((v, i) => {
    const x = L + i * bw + bw * 0.2, w = Math.max(2, bw * 0.6), y0 = y(0), y1 = y(v);
    s += `<rect x="${x.toFixed(1)}" y="${Math.min(y0, y1).toFixed(1)}" width="${w.toFixed(1)}" height="${Math.max(1.5, Math.abs(y1 - y0)).toFixed(1)}" rx="3" class="${v >= 0 ? "ai-plus" : "ai-min"}"/>`;
    if (i % elk === 0) s += `<text x="${(x + w / 2).toFixed(1)}" y="${H - 6}" text-anchor="middle" class="ai-as">${esc(new Date(dagen[i].dag + "T12:00:00").toLocaleDateString(locale(), { day: "numeric", month: "numeric" }))}</text>`;
  });
  return `<svg class="ai-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(t("ai2.staven_aria"))}">${s}</svg>`;
}

function aiOverzichtHtml(ai, terug) {
  const kop = paginaKop(terug, t("ai2.titel"), ai && ai.ai_sinds ? t("ai2.sinds", { datum: dagLang(ai.ai_sinds), n: (ai.dagen || []).length }) : "");
  const hoe = `<section class="card"><h2>${esc(t("ai2.eerlijk"))}</h2><ul class="stappen"><li>${esc(t("ai2.hoe1"))}</li><li>${esc(t("ai2.hoe2"))}</li><li>${esc(t("ai2.hoe3"))}</li></ul>
    <p class="note">${esc(ai && ai.kalibratie_dagen >= 5 ? t("ai.correctie", { bedrag: euro2(ai.correctie), n: ai.kalibratie_dagen }) : t("ai.geen_correctie"))}</p></section>`;
  if (!ai || ai.status !== "ok") return kop + `<p class="card leeg">${esc(t("ai.uitleg_lang"))}</p>` + hoe;
  const n = ai.dagen.length, d = ai.verschil;
  const gelijk = Math.abs(d) < 0.05 * n;
  const kopTekst = gelijk ? t("ai2.gelijk") : d > 0 ? t("ai2.goedkoper") : t("ai2.duurder");
  return kop +
    `<div class="band pa-band"><span class="sub">${esc(kopTekst)}</span>
      <b class="adv-hero ${gelijk ? "" : d > 0 ? "c-bat" : "c-duur"}">${esc(gelijk ? "≈ " + euro2(0) : aiBedrag(d))}</b>
      <span class="sub">${esc(t("ai2.in_dagen", { n, beter: ai.beter, slechter: ai.slechter }))}</span>
      <div class="tiles"><div class="tile"><span>${esc(t("ai2.t_ai"))}</span><b>${euro2(ai.totaal_ai)}</b><small>${esc(t("ai.gemeten"))}</small></div>
      <div class="tile"><span>${esc(t("ai2.t_advies"))}</span><b>${euro2(ai.totaal_advies)}</b><small>${esc(t("ai.berekend"))}</small></div>
      <div class="tile"><span>${esc(t("ai2.t_vast"))}</span><b>${euro2(ai.totaal_vast)}</b><small>${esc(t("ai.berekend"))}</small></div></div></div>
    <section class="card"><div class="row"><h2>${esc(t("ai2.per_dag"))}</h2><span class="note">${esc(t("ai2.plus_uitleg"))}</span></div>${aiStaven(ai.dagen)}</section>
    <section class="card"><h2>${esc(t("ai2.dagen"))}</h2>
      ${ai.dagen.slice().reverse().map((x) => `<button type="button" class="ai-rij" data-a="ai-dag" data-dag="${esc(x.dag)}">
        <b>${esc(dagKort(x.dag))}</b><small>${esc(t("ai2.r_ai", { bedrag: euro2(x.ai) }))}</small><small>${esc(t(x.heeft_advies ? "ai2.r_advies" : "ai2.r_vast", { bedrag: euro2(x.advies) }))}</small>
        <span class="${x.verschil > 0.02 ? "c-bat" : x.verschil < -0.02 ? "c-duur" : ""}">${esc(aiBedrag(x.verschil))}</span></button>`).join("")}
      <p class="note">${esc(t("ai2.tik_dag"))}</p></section>` + hoe;
}

function aiDagSvg(d) {
  const W = 330, H = 200, L = 32, R = 44, T = 22, B = 22;
  const x = (h) => L + (W - L - R) * h / 24;
  const yS = (p) => T + (H - T - B) * (1 - p / 100);
  const pmax = Math.max(0.1, ...d.uren.map((u) => u.prijs));
  const ps = [0.05, 0.1, 0.2, 0.25, 0.5, 1].find((v) => v * 4 >= pmax) || 0.25;
  const ptop = ps * 4;
  const yP = (e) => T + (H - T - B) * (1 - Math.max(0, e) / ptop);
  let s = "";
  for (const u of d.uren) if (u.ai_net_laden >= 0.15) s += `<rect x="${x(u.uur).toFixed(1)}" y="${T}" width="${(x(u.uur + 1) - x(u.uur)).toFixed(1)}" height="${H - T - B}" class="ai-netvlak"/>`;
  for (const p of [0, 25, 50, 75, 100]) s += `<line x1="${L}" x2="${W - R}" y1="${yS(p).toFixed(1)}" y2="${yS(p).toFixed(1)}" class="ai-lijn"/><text x="${L - 5}" y="${(yS(p) + 3).toFixed(1)}" text-anchor="end" class="ai-as">${p}</text>`;
  for (let i = 0; i <= 4; i++) s += `<text x="${W - R + 5}" y="${(yP(ps * i) + 3).toFixed(1)}" class="ai-as">${esc(fmtGetal(ps * i, 2))}</text>`;
  s += `<text x="${L - 5}" y="${T - 10}" text-anchor="end" class="ai-as">%</text><text x="${W - R + 5}" y="${T - 10}" class="ai-as">€/kWh</text>`;
  s += `<path d="${d.uren.map((u, i) => `${i ? "L" : "M"}${x(u.uur).toFixed(1)} ${yP(u.prijs).toFixed(1)} L${x(u.uur + 1).toFixed(1)} ${yP(u.prijs).toFixed(1)}`).join(" ")}" class="ai-prijs"/>`;
  const adv = [[0, d.soc0], ...d.uren.map((u) => [u.uur + 1, u.soc_advies])];
  s += `<path d="${adv.map(([h, v], i) => `${i ? "L" : "M"}${x(h).toFixed(1)} ${yS(v).toFixed(1)}`).join(" ")}" class="ai-advies"/>`;
  const gem = d.uren.filter((u) => u.soc_ai != null);
  if (gem.length) s += `<path d="${gem.map((u, i) => `${i ? "L" : "M"}${x(u.uur + 0.5).toFixed(1)} ${yS(u.soc_ai).toFixed(1)}`).join(" ")}" class="ai-ai"/>`;
  for (const h of [0, 6, 12, 18, 24]) s += `<text x="${x(h).toFixed(1)}" y="${H - 6}" text-anchor="middle" class="ai-as">${String(h).padStart(2, "0")}</text>`;
  return `<svg class="ai-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(t("ai2.grafiek_aria"))}">${s}</svg>`;
}

function aiActies(d) {
  const uit = [];
  const vakken = d.advies_schema ? (d.advies_schema.vakken || (d.advies_schema.limiet ? [d.advies_schema] : [])) : [];
  const advTekst = vakken.length ? vakken.map((v) => t("ai2.adv_vak", { van: uurT(v.start), tot: uurT(v.eind), limiet: v.limiet })).join(t("fi.en"))
    : t("ai2.adv_geen");
  for (const b of d.ai_laden) {
    uit.push({ ic: "🔌", k: "net", titel: t("ai2.a_laden", { van: uurT(b.van), tot: uurT(b.tot), soc: Math.round(b.soc_tot) }),
      sub: t("ai2.a_laden_sub", { min: euro(b.prijs_min, 2), max: euro(b.prijs_max, 2), kwh: fmtGetal(b.kwh, 1) }) + " " + t(d.heeft_advies ? "ai2.adv_was" : "ai2.vast_was", { wat: advTekst }) });
  }
  if (!d.ai_laden.length) uit.push({ ic: "🔌", k: "net", titel: t("ai2.a_niet_laden"), sub: t(d.heeft_advies ? "ai2.adv_was" : "ai2.vast_was", { wat: advTekst }) });
  const p = d.ai_piek;
  if (p) uit.push({ ic: "⚡", k: "bat", titel: t("ai2.a_piek", { van: uurT(p.van), tot: uurT(p.tot), kwh: fmtGetal(p.kwh, 1) }),
    sub: t("ai2.a_piek_sub", { min: euro(p.prijs_min, 2), max: euro(p.prijs_max, 2), ai: p.soc_eind_ai == null ? "–" : Math.round(p.soc_eind_ai), adv: Math.round(p.soc_eind_advies) }) });
  uit.push({ ic: "☀️", k: "zon", titel: t(d.zon_kwh < 2 ? "ai2.a_weinig_zon" : "ai2.a_zon", { kwh: fmtGetal(d.zon_kwh, 1) }), sub: t("ai2.a_zon_sub") });
  return uit.map((a) => `<div class="ai-actie"><span class="ai-ic ${a.k}" aria-hidden="true">${a.ic}</span><span><b>${esc(a.titel)}</b><small>${esc(a.sub)}</small></span></div>`).join("");
}

function aiDagHtml() {
  const d = aiDagData;
  const kop = (sub) => paginaKop(t("ai2.titel"), aiDag ? dagLang(aiDag) : "…", sub).replace(/data-a="sluit"/g, 'data-a="ai-terug"');
  if (!d) return kop("") + `<p class="card leeg">${esc(t("th.laden"))}</p>`;
  if (d.fout) return kop("") + `<p class="card leeg">${esc(d.fout)}</p>`;
  const v = d.verschil;
  const sub = Math.abs(v) < 0.02 ? t("ai2.d_gelijk") : v > 0 ? t("ai2.d_goedkoper", { bedrag: euro2(v) }) : t("ai2.d_duurder", { bedrag: euro2(-v) });
  const c = d.cijfers;
  const kwh = (x) => fmtGetal(x, 1) + " kWh";
  return kop(sub) +
    `<section class="card"><h2>${esc(t("ai2.bat_prijs"))}</h2>${aiDagSvg(d)}
      <div class="ai-leg"><span><i class="ai-l-ai"></i>${esc(t("ai2.l_ai"))}</span><span><i class="ai-l-adv"></i>${esc(t(d.heeft_advies ? "ai2.l_adv" : "ai2.l_vast"))}</span><span><i class="ai-l-prijs"></i>${esc(t("ai2.l_prijs"))}</span><span><i class="ai-l-net"></i>${esc(t("ai2.l_net"))}</span></div></section>
    <section class="card"><h2>${esc(t("ai2.anders"))}</h2>${aiActies(d)}</section>
    <section class="card"><h2>${esc(t("ai2.cijfers"))}</h2><div class="ai-tab">
      <span></span><span class="k">${esc(t("ai2.t_ai"))}</span><span class="k">${esc(t(d.heeft_advies ? "ai2.t_advies_kort" : "ai2.t_vast"))}</span>
      <span>${esc(t("ai2.c_net"))}</span><span>${kwh(c.ai.import)}</span><span>${kwh(c.advies.import)}</span>
      <span>${esc(t("ai2.c_terug"))}</span><span>${kwh(c.ai.export)}</span><span>${kwh(c.advies.export)}</span>
      <span>${esc(t("ai2.c_gem"))}</span><span>${c.ai.gem_prijs == null ? "–" : euro(c.ai.gem_prijs, 3)}</span><span>${c.advies.gem_prijs == null ? "–" : euro(c.advies.gem_prijs, 3)}</span>
      <span>${esc(t("ai2.c_kosten"))}</span><span>${euro2(d.kosten.ai)}</span><span>${euro2(d.heeft_advies ? d.kosten.advies : d.kosten.vast)}</span></div>
      <p class="note">${esc(t(d.heeft_advies ? "ai2.c_uitleg" : "ai2.c_uitleg_vast"))}</p></section>`;
}

async function openAiDag(dag) {
  aiDag = dag; aiDagData = null;
  tekenPaPagina();
  if (!window.matchMedia("(min-width: 900px) and (orientation: landscape)").matches) window.scrollTo(0, 0);
  try { aiDagData = await haal("api/advies/ai_dag?dag=" + encodeURIComponent(dag)); } catch (e) { aiDagData = { fout: e.message }; }
  if (aiDag === dag && paPagina === "ai") tekenPaPagina();
}

document.querySelectorAll("#vs-verder .tik").forEach((k) => {
  const open = () => { if (paPagina === k.dataset.pagina) sluitPaPagina(); else openPaPagina(k.dataset.pagina); };
  k.addEventListener("click", open);
  k.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); } });
});
$("pa-detail").addEventListener("click", async (e) => {
  const a = e.target.closest("[data-a]");
  if (!a) return;
  if (a.dataset.a === "sluit") { aiDag = null; sluitPaPagina(); return; }
  if (a.dataset.a === "ai-dag") { openAiDag(a.dataset.dag); return; }
  if (a.dataset.a === "ai-terug") { aiDag = null; aiDagData = null; tekenPaPagina(); return; }
  if (a.dataset.a === "aangepast") {
    const b = vergelijking && vergelijking.vast && vergelijking.vast.beste;
    if (!b) return;
    a.disabled = true;
    try {
      await enphaseVastleggen({ vanaf: morgenIso(), modus: "zelfverbruik", start: b.start, eind: b.eind, limiet: b.laden ? b.limiet : 0,
        reserve: advies.enphase.nu.reserve, bron: "vast" });
      await laadVergelijking(true);
      tekenAdvies(); tekenVergelijkKaarten();
      const m = $("vs-melding"); if (m) { m.hidden = false; m.textContent = t("vs.vastgelegd"); }
    } catch (err) { a.disabled = false; }
  }
});
$("pa-detail").addEventListener("change", async (e) => {
  if (e.target.id !== "c27-tarief" && e.target.id !== "c27-terug") return;
  await bewaarVastTarief($("c27-tarief").value, $("c27-terug").value);
});

// Vast contract om mee te vergelijken (Instellingen → Stroom, en op de pagina Na 1 januari 2027)
const getalOfNiets = (v) => { const x = parseFloat(String(v).replace(",", ".")); return Number.isFinite(x) ? x : null; };
async function bewaarVastTarief(tarief, terug) {
  await bewaarAdviesInstellingen({ vast_tarief: getalOfNiets(tarief), vast_terug: getalOfNiets(terug) });
  vulVastTarief();
  await laadVergelijking(true);
  tekenVergelijkKaarten();
}
function vulVastTarief() {
  const c = advies && advies.instellingen;
  if (!c) return;
  for (const [id, k] of [["vt-tarief", "vast_tarief"], ["vt-terug", "vast_terug"]]) {
    if (document.activeElement !== $(id)) $(id).value = c[k] != null ? String(c[k]).replace(".", ",") : "";
  }
}
for (const id of ["vt-tarief", "vt-terug"]) $(id).addEventListener("change", () => bewaarVastTarief($("vt-tarief").value, $("vt-terug").value));

/* ---------- Meldingen ---------- */

let meldingen = null;

async function laadMeldingen() {
  try { meldingen = await haal("api/meldingen"); } catch (e) { meldingen = null; }
  tekenMeldingen();
}

function tekenMeldingen() {
  const m = meldingen;
  const beschikbaar = !!(m && m.beschikbaar);
  const niet = $("m-niet");
  niet.hidden = beschikbaar && m.doelen.length > 0;
  niet.textContent = !beschikbaar ? t("inst.m_geen_toegang") : t("inst.m_geen_telefoon");
  const sel = $("m-doel");
  sel.innerHTML = `<option value="">${esc(t("inst.m_kies"))}</option>` +
    (m ? m.doelen.map((d) => `<option value="${esc(d.id)}">${esc(d.naam)}</option>`).join("") : "");
  sel.value = (m && m.instellingen.doel) || "";
  sel.disabled = !beschikbaar;
  document.querySelectorAll("[data-melding]").forEach((c) => {
    c.checked = !!(m && m.instellingen[c.dataset.melding]);
    c.disabled = !beschikbaar || !sel.value;
  });
  $("m-test").disabled = !beschikbaar || !sel.value;
}

async function bewaarMeldingen(wijziging) {
  try {
    const r = await fetch("api/meldingen", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...wijziging, taal: TAAL }) });
    if (r.ok) meldingen = await r.json();
  } catch (e) { /* blijft zoals het was */ }
  tekenMeldingen();
}

$("m-doel").addEventListener("change", (e) => bewaarMeldingen({ doel: e.target.value || null }));
document.querySelectorAll("[data-melding]").forEach((c) => c.addEventListener("change", () => bewaarMeldingen({ [c.dataset.melding]: c.checked })));
$("m-test").addEventListener("click", async () => {
  const k = $("m-test");
  k.disabled = true;
  let ok = false;
  try { ok = (await (await fetch("api/meldingen/test", { method: "POST" })).json()).ok; } catch (e) { /* mislukt */ }
  $("m-test-tekst").textContent = t(ok ? "inst.m_test_ok" : "inst.m_test_mis");
  k.disabled = false;
});

/* ---------- Navigatie ---------- */

// Hoofdmenu: Stroom · Klimaat · Licht · Zonwering · Instellingen. Stroom heeft drie tabbladen.
// Drie werelden met elk drie onderdelen; de app onthoudt per wereld waar je was
const GROEPEN = {
  energie: ["overzicht", "vandaag", "morgen"],
  huis: ["klimaat", "zonwering", "licht", "netwerk"],
  inzicht: ["inzicht"],
  instellingen: ["instellingen", "inst-stroom", "systeem"],
};
const ENERGIE = GROEPEN.energie;
const OUD = { nu: "overzicht", historie: "overzicht", status: "systeem", batterij: "systeem", advies: "morgen", prijzen: "morgen", voorspelling: "morgen", thuis: "klimaat" };
const isVs = (naam) => naam === "vandaag" || naam === "morgen";
const TABS = Object.values(GROEPEN).flat();
const laatste = { energie: "overzicht", huis: "klimaat", inzicht: "inzicht", instellingen: "instellingen" };
for (const g of Object.keys(GROEPEN)) {
  try { const v = localStorage.getItem("laatste-" + g) || (g === "energie" ? localStorage.getItem("energie") : null);
    if (GROEPEN[g].includes(OUD[v] || v)) laatste[g] = OUD[v] || v; } catch (e) { /* geen opslag */ }
}
function hoofdVan(naam) {
  return Object.keys(GROEPEN).find((g) => GROEPEN[g].includes(naam)) || "energie";
}

function toon(naam) {
  if (OUD[naam]) naam = OUD[naam];
  if (GROEPEN[naam] && !GROEPEN[naam].includes(naam)) naam = laatste[naam];
  if (!TABS.includes(naam)) naam = "overzicht";
  tab = naam;
  const scherm = isVs(naam) ? "voorspelling" : naam;   // Vandaag en Morgen delen één scherm
  for (const s of document.querySelectorAll(".screen")) s.hidden = s.id !== "scherm-" + scherm;
  const sc = $("scherm-" + scherm);
  if (sc) { sc.classList.remove("in"); void sc.offsetWidth; sc.classList.add("in"); }
  const actief = hoofdVan(naam);
  for (const b of document.querySelectorAll(".tabs [data-tab]")) {
    if (b.dataset.tab === actief) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current");
  }
  document.querySelectorAll("[data-sub]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.sub === naam)));
  window.scrollTo(0, 0);
  if (naam === "overzicht" || naam === "systeem") verversNu();
  if (naam !== "morgen") sluitPaPagina();
  if (isVs(naam)) {
    if (vsDag !== naam) vsGekozen = null;
    vsDag = naam;
    $("scherm-voorspelling").dataset.dag = naam;
    verversVoorspelling();
  }
  if (naam === "overzicht") { sluitDetail(); verversHistorie(); verversSysteem(); laadAdvies().then(() => laatsteSysteem && tekenSysteem(laatsteSysteem)); }
  if (naam === "systeem") { verversSysteem(); verversStatus(); }
  if (naam === "inzicht" && typeof inzichtGetoond === "function") inzichtGetoond();
  if (naam === "instellingen") { pasTaalToe(); if (!laatsteStatus) verversStatus(); laadMeldingen(); }
  if (naam === "inst-stroom") laadAdvies().then(vulAdviesInstellingen);
  if (typeof thuisGetoond === "function") thuisGetoond(naam);
  if (typeof netwerkGetoond === "function") netwerkGetoond();
  laatste[actief] = naam;
  try { localStorage.setItem("laatste-" + actief, naam); } catch (e) { /* geen opslag */ }
  if (TABS.includes(naam)) { try { localStorage.setItem("scherm", naam); } catch (e) { /* geen opslag */ } }
}

document.querySelectorAll(".tabs [data-tab]").forEach((b) => b.addEventListener("click", () => toon(laatste[b.dataset.tab] || b.dataset.tab)));
document.querySelectorAll("[data-sub]").forEach((b) => b.addEventListener("click", () => toon(b.dataset.sub)));
document.addEventListener("visibilitychange", () => { if (!document.hidden) toon(tab); });
document.addEventListener("keydown", (e) => { if (e.key === "Tab") document.body.classList.add("toetsenbord"); });
document.addEventListener("pointerdown", () => document.body.classList.remove("toetsenbord"));

pasTaalToe();
laadZon();
setInterval(pasZonToe, MIN);
setInterval(laadZon, 15 * MIN);
document.addEventListener("visibilitychange", () => { if (!document.hidden) laadZon(); });
let start = "overzicht";
try { start = localStorage.getItem("scherm") || "overzicht";
  if (OUD[start]) start = OUD[start]; } catch (e) { /* geen opslag */ }
// Opstarten gebeurt in thuis.js, zodra ook die schermen klaar zijn
