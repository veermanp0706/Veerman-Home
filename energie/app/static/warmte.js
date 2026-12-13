"use strict";
/* Huis → Klimaat → Warmte: stadsverwarming van SVP. Het blok op Klimaat en de pagina Warmte. */

let wSamen = null;           // samenvatting voor het blok
let wData = null;            // gegevens van de pagina
let wPeriode = "dag";        // dag | maand | jaar
let wDatum = null;           // ISO-datum van de getoonde periode
let wGekozen = null;         // index van de aangetikte staaf
let wBlokT = 0;

const gj = (v) => (v == null ? "–" : fmtGetal(v, 3) + " GJ"); // GJ altijd met drie cijfers achter de komma
const gj3 = (v) => fmtGetal(v, 3);
const wIsoVan = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const W_ICOON = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 14.8V4a2 2 0 0 0-4 0v10.8a4 4 0 1 0 4 0z"/></svg>';

/* ---------- Het blok op Klimaat ---------- */

async function verversWarmteBlok() {
  if (Date.now() - wBlokT < 5 * MIN && wSamen) { tekenWarmteBlok(); return; }
  try { wSamen = await haal("api/warmte/samenvatting"); wBlokT = Date.now(); } catch (e) { /* later */ }
  tekenWarmteBlok();
}

function staafSvg(waarden, opts = {}) {
  const W = opts.w || 320, H = opts.h || 76, n = waarden.length;
  const X0 = AS_L, X1 = W - 6, bw = (X1 - X0) / n, Y0 = 18, Y1 = H - 2;
  const a = netteTicks(0, Math.max(opts.min || 0.01, ...waarden.map((v) => v || 0)), 2);
  const g = [`<svg viewBox="0 0 ${W} ${H}" class="w-svg" style="width:100%;height:auto;display:block" aria-hidden="true">`];
  yAs(g, { ...a, y0: Y0, y1: Y1, x0: X0, x1: X1, fmt: gj3 });
  waarden.forEach((v, i) => {
    if (v == null) return;
    const h = Math.max(1.5, (v / a.hi) * (Y1 - Y0));
    g.push(`<rect x="${(X0 + i * bw + bw * 0.14).toFixed(1)}" y="${(Y1 - h).toFixed(1)}" width="${(bw * 0.72).toFixed(1)}" height="${h.toFixed(1)}" rx="2" class="w-staaf"/>`);
  });
  g.push(`<text x="0" y="9" class="as-eenheid">GJ</text>`);
  g.push("</svg>");
  return g.join("");
}

function tekenWarmteBlok() {
  const el = $("kl-warmte");
  if (!el) return;
  const s = wSamen;
  el.hidden = !s;
  if (!s) return;
  if (!s.ingesteld) {
    el.innerHTML = `<div class="row"><h2 class="w-titel"><span class="w-ico">${W_ICOON}</span>${esc(t("w.titel"))}</h2><span class="note">›</span></div>
      <p class="note">${esc(t("w.koppel"))}</p>`;
    el.dataset.ga = "instellingen";
    return;
  }
  delete el.dataset.ga;
  const vgl = s.gisteren_tot_nu != null && s.vandaag != null && s.gisteren_tot_nu > 0.005
    ? (() => { const p = Math.round((s.vandaag / s.gisteren_tot_nu - 1) * 100);
        return Math.abs(p) < 8 ? t("w.vgl_gelijk") : p < 0 ? t("w.vgl_minder", { pct: -p }) : t("w.vgl_meer", { pct: p }); })()
    : "";
  const fout = s.status === "inlog_fout" || s.status === "fout" ? `<p class="note c-duur">${esc(t("w.fout_kort"))}</p>` : "";
  el.innerHTML = `<div class="row"><h2 class="w-titel"><span class="w-ico">${W_ICOON}</span>${esc(t("w.titel"))}</h2><span class="note">${esc(t("w.stadsverwarming"))} ›</span></div>
    <div class="grid3">
      <div class="stat"><span>${esc(t("prijs.vandaag"))}</span><b>${gj(s.vandaag)}</b></div>
      <div class="stat"><span>${esc(t("w.kost"))}</span><b>${euro(s.kosten, 2)}</b></div>
      <div class="stat"><span>${esc(t("w.gisteren"))}</span><b>${gj(s.gisteren)}</b></div>
    </div>
    ${staafSvg(s.uren || [], { w: Math.max(280, Math.round(($("kl-warmte").clientWidth || 340) - 32)) })}
    <div class="axis as-l"><span>00</span><span>06</span><span>12</span><span>18</span><span>24</span></div>
    <p class="note">${esc([vgl, s.bijgewerkt ? t("w.bijgewerkt", { tijd: s.bijgewerkt }) : ""].filter(Boolean).join(" "))}</p>${fout}`;
  el.setAttribute("aria-label", t("w.blok_aria", { gj: gj(s.vandaag), kost: euro(s.kosten, 2) }));
}

function openWarmte() {
  const el = $("kl-warmte");
  if (el.dataset.ga) { toon(el.dataset.ga); return; }
  wPeriode = "dag"; wDatum = null; wGekozen = null; wData = null;
  openPagina("klimaat", "warmte");
}
$("kl-warmte").addEventListener("click", openWarmte);
$("kl-warmte").addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openWarmte(); } });

/* ---------- De pagina Warmte ---------- */

async function laadWarmte() {
  try {
    wData = await haal(`api/warmte?periode=${wPeriode}${wDatum ? "&datum=" + wDatum : ""}`);
    if (!wDatum) wDatum = wData.datum;
  } catch (e) { wData = { fout: String(e) }; }
}

function warmtePagina(el) {
  el.dataset.warmte = "1";
  el.innerHTML = paginaKop(t("tab.klimaat"), t("w.titel"), t("w.laden"));
  laadWarmte().then(() => { if (pagina && pagina.soort === "warmte") tekenWarmtePagina(el); });
}

function wPeriodeTekst(d) {
  const datum = new Date(d.datum + "T12:00:00");
  if (d.periode === "maand") return datum.toLocaleDateString(locale(), { month: "long", year: "numeric" });
  if (d.periode === "jaar") { const j = d.stookjaar ? parseInt(d.stookjaar.van.slice(0, 4), 10) : datum.getFullYear();
    return t("w.stookjaar", { van: j, tot: String(j + 1).slice(2) }); }
  return datum.toLocaleDateString(locale(), { weekday: "long", day: "numeric", month: "long" });
}

function wKaart(d) {
  const st = d.staven || [];
  const W = Math.max(280, Math.round(wBreedte || 320)), H = 160, n = st.length || 1;
  const temps = st.map((x) => x.temp).filter((x) => x != null);
  const dubbel = temps.length > 1;
  const X0 = AS_L, X1 = W - (dubbel ? AS_R : 6), bw = (X1 - X0) / n, Y0 = 22, Y1 = H - 4;
  const a = netteTicks(0, Math.max(d.periode === "dag" ? 0.01 : 0.05, ...st.map((x) => x.gj || 0)), 3);
  const g = [`<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;display:block" aria-hidden="true">`];
  yAs(g, { ...a, y0: Y0, y1: Y1, x0: X0, x1: X1, fmt: gj3 });
  g.push(`<text x="0" y="8" class="as-eenheid">GJ</text>`);
  if (wGekozen != null && st[wGekozen]) g.push(`<rect x="${(X0 + wGekozen * bw).toFixed(1)}" y="${Y0}" width="${bw.toFixed(1)}" height="${Y1 - Y0}" rx="3" class="vs-gekozen"/>`);
  st.forEach((x, i) => {
    if (x.gj == null) return;
    const h = Math.max(1.5, (x.gj / a.hi) * (Y1 - Y0));
    g.push(`<rect x="${(X0 + i * bw + bw * 0.14).toFixed(1)}" y="${(Y1 - h).toFixed(1)}" width="${(bw * 0.72).toFixed(1)}" height="${h.toFixed(1)}" rx="2" class="w-staaf${wGekozen != null && wGekozen !== i ? " dim" : ""}"/>`);
  });
  if (dubbel) {
    const ta = netteTicks(Math.min(0, Math.floor(Math.min(...temps))), Math.ceil(Math.max(...temps)), 3);
    yAs(g, { ...ta, y0: Y0, y1: Y1, x0: X0, x1: X1, kant: "r", fmt: (v) => fmtGetal(v, 0) + "°" });
    g.push(`<text x="${W}" y="8" class="as-eenheid buiten" text-anchor="end">°C</text>`);
    const pts = st.map((x, i) => (x.temp == null ? null : `${(X0 + i * bw + bw / 2).toFixed(1)},${(Y1 - (x.temp - ta.lo) / (ta.hi - ta.lo) * (Y1 - Y0)).toFixed(1)}`)).filter(Boolean);
    g.push(`<polyline points="${pts.join(" ")}" class="w-temp"/>`);
  }
  st.forEach((x, i) => g.push(`<rect x="${(X0 + i * bw).toFixed(1)}" y="0" width="${bw.toFixed(1)}" height="${H}" class="vs-tik" data-wi="${i}"/>`));
  g.push("</svg>");
  const as = d.periode === "dag" ? ["00", "06", "12", "18", "24"] : d.periode === "maand" ? ["1", "8", "15", "22", String(n)]
    : ["mrt", "jun", "sep", "dec", "feb"].map((m) => t("w.m_" + m));
  return g.join("") + `<div class="axis ${dubbel ? "as-lr" : "as-l"}">${as.map((x) => `<span>${esc(x)}</span>`).join("")}</div>`;
}

function wPop(d) {
  const x = wGekozen != null ? (d.staven || [])[wGekozen] : null;
  if (!x) return "";
  let titel;
  if (d.periode === "dag") titel = `${x.label}:00 – ${String((x.uur + 1) % 24).padStart(2, "0")}:00`;
  else if (d.periode === "maand") titel = new Date(x.datum + "T12:00:00").toLocaleDateString(locale(), { weekday: "long", day: "numeric", month: "long" });
  else titel = new Date(x.jaar || 2000, x.maand - 1, 1).toLocaleDateString(locale(), { month: "long", year: "numeric" });
  const vak = (l, v) => `<div><span>${esc(l)}</span><b>${esc(v)}</b></div>`;
  return `<div class="vs-pop w-pop" data-w="pop-sluit" role="status"><div class="row"><b>${esc(titel)}</b></div>
    <div class="vs-pop-vakken drie">${vak(t("w.titel"), gj(x.gj))}${vak(t("w.kost"), x.kosten == null ? "–" : euro(x.kosten, 2))}${vak(t("w.buiten"), x.temp == null ? "–" : fmtGetal(x.temp, 1) + "°")}</div></div>`;
}

/** Label van de eerste tegel: 'Vandaag', of de datum als je terugkijkt. */
function wTegelLabel(d) {
  if (d.periode !== "dag") return t("w.totaal");
  if (d.datum === wIsoVan(new Date())) return t("prijs.vandaag");
  return new Date(d.datum + "T12:00:00").toLocaleDateString(locale(), { weekday: "short", day: "numeric", month: "short" });
}

function wBand(d) {
  const tegel = (l, v, k) => `<div class="tile"><span>${esc(l)}</span><b>${esc(v)}</b>${k ? `<small>${esc(k)}</small>` : ""}</div>`;
  let kop;
  if (d.periode === "dag") {
    const g = d.gisteren_tot_nu ?? d.gisteren;
    kop = d.totaal == null ? t("w.nog_niets") : g ? (Math.abs(d.totaal / g - 1) < 0.08 ? t("w.k_gelijk") : d.totaal < g ? t("w.k_minder") : t("w.k_meer")) : t("w.k_dag");
  } else if (d.periode === "maand") {
    kop = d.vorig_jaar && d.totaal != null ? (() => { const p = Math.round((d.totaal / d.vorig_jaar - 1) * 100);
      return p <= 0 ? t("w.k_maand_minder", { pct: -p }) : t("w.k_maand_meer", { pct: p }); })() : t("w.k_maand");
  } else kop = t("w.k_jaar");
  return `<div class="band pa-band w-band"><span class="sub">${esc(t("w.titel"))}</span><b class="adv-hero">${esc(kop)}</b>
    <div class="tiles">${tegel(wTegelLabel(d), gj(d.totaal), "")}
      ${d.vast != null && d.kosten != null
        ? tegel(t("w.kost_totaal"), euro(d.kosten + d.vast, 2), t("w.kost_opbouw", { warmte: euro(d.kosten, 2), vast: euro(d.vast, 2) }))
        : tegel(t("w.kost"), euro(d.kosten, 2), t("w.per_gj", { prijs: euro(d.prijs_gj, 2) }))}
      ${tegel(t("w.buiten"), d.temp_gem == null ? "–" : fmtGetal(d.temp_gem, 1) + "°", t("w.gemiddeld"))}</div></div>`;
}

function wRegressie(r) {
  const welk = r && r.periode === "dag" ? t("w.r_over_dag") : r && r.periode === "jaar" ? t("w.r_over_jaar") : t("w.r_over_maand");
  if (!r || r.te_weinig) return `<section class="card"><h2>${esc(t("w.r_titel"))}</h2><p class="note">${esc(t(r && r.periode === "dag" ? "w.r_te_weinig_dag" : "w.r_te_weinig2", { welk }))}</p></section>`;
  const W = Math.max(280, Math.round(wBreedte || 300)), H = 190, xs = r.punten.map((p) => p.temp), ys = r.punten.map((p) => p.gj);
  const X0 = AS_L, X1 = W - 8, Y0 = 22, Y1 = H - 38;
  const xa = netteTicks(Math.floor(Math.min(...xs)) - 1, Math.ceil(Math.max(...xs)) + 1, 4);
  const ya = netteTicks(0, Math.max(0.003, ...ys), 3); // stappen van minstens 0,001 GJ (drie decimalen)
  const px = (x) => X0 + (x - xa.lo) / (xa.hi - xa.lo) * (X1 - X0), py = (y) => Y1 - (y - ya.lo) / (ya.hi - ya.lo) * (Y1 - Y0);
  const g = [];
  yAs(g, { ...ya, y0: Y0, y1: Y1, x0: X0, x1: X1, fmt: gj3 });
  for (const v of xa.ticks) g.push(`<text x="${px(v).toFixed(1)}" y="${Y1 + 14}" class="as-tekst" text-anchor="middle">${esc(fmtGetal(v, 0))}°</text>`);
  const pts = r.punten.map((p) => `<circle cx="${px(p.temp).toFixed(1)}" cy="${py(p.gj).toFixed(1)}" r="3.6" class="w-stip"/>`).join("");
  const lijn = `<line x1="${px(xa.lo).toFixed(1)}" y1="${py(Math.max(0, r.a + r.b * xa.lo)).toFixed(1)}" x2="${px(xa.hi).toFixed(1)}" y2="${py(Math.max(0, r.a + r.b * xa.hi)).toFixed(1)}" class="w-trend"/>`;
  const svg = `<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;display:block" role="img" aria-label="${esc(t("w.r_aria"))}">${g.join("")}${lijn}${pts}
    <text x="0" y="8" class="as-eenheid">${esc(t(r.eenheid === "uur" ? "w.gj_per_uur" : "w.gj_per_dag"))}</text><text x="${X1}" y="${H - 3}" class="as-eenheid" text-anchor="end">${esc(t("w.buitentemp"))} (°C)</text></svg>`;
  const prijs = wData && wData.prijs_gj;
  const tekst = r.per_graad > 0.0005
    ? t(r.eenheid === "uur" ? "w.r_tekst_uur" : "w.r_tekst", { gj: fmtGetal(r.per_graad, 3), euro: euro(r.per_graad * (prijs || 0), 2), nul: fmtGetal(r.bij_nul, 3) })
    : t("w.r_vlak2", { welk });
  return `<section class="card"><h2>${esc(t("w.r_titel"))}</h2>${svg}<p class="w-r-tekst">${tekst}</p><p class="note">${esc(t(r.eenheid === "uur" ? "w.r_uitleg_uur" : "w.r_uitleg2", { welk }))}</p></section>`;
}

function wJaren(j) {
  if (!j) return "";
  const l = j.lopend || {};
  // de afgesloten jaren van SVP, plus het lopende jaar tot nu (gestreept)
  const st = (j.standen || []).map((s) => ({ ...s, lopend: false }));
  if (l.van && l.gj != null) {
    const tot = `${parseInt(l.van.slice(0, 4), 10) + 1}${l.van.slice(4)}`;
    const jaar = parseInt(l.van.slice(0, 4), 10) - (parseInt(l.van.slice(5, 7), 10) < 3 ? 1 : 0);
    if (!st.some((s) => s.jaar === jaar)) st.push({ van: l.van, tot, gj: l.gj, jaar, lopend: true });
  }
  const W = Math.max(280, Math.round(wBreedte || 300)), H = 160, n = Math.max(st.length, 1);
  const X0 = AS_L, X1 = W - 6, bw = (X1 - X0) / n, Y0 = 26, Y1 = H - 18;
  const a = netteTicks(0, Math.max(1, ...st.map((s) => s.gj)) * 1.08, 3);
  // label per meetjaar: 23/24 = maart 2023 tot maart 2024
  const kort = (s) => { const j = s.jaar || parseInt(s.van.slice(0, 4), 10); return `${String(j).slice(2)}/${String(j + 1).slice(2)}`; };
  const g = [];
  yAs(g, { ...a, y0: Y0, y1: Y1, x0: X0, x1: X1, fmt: gj3 });
  const defs = `<defs><pattern id="w-streep" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="6" height="6" class="w-streep-a"/><rect width="2.5" height="6" class="w-streep-b"/></pattern></defs>`;
  const bars = defs + g.join("") + `<text x="0" y="8" class="as-eenheid">GJ</text>` + st.map((s, i) => {
    const h = Math.max(1.5, (s.gj / a.hi) * (Y1 - Y0));
    const x = X0 + i * bw + bw / 2;
    return `<rect x="${(X0 + i * bw + bw * 0.18).toFixed(1)}" y="${(Y1 - h).toFixed(1)}" width="${(bw * 0.64).toFixed(1)}" height="${h.toFixed(1)}" rx="3" class="${s.lopend ? "w-staaf-lopend" : "w-staaf dim"}"/>
      <text x="${x.toFixed(1)}" y="${H - 4}" class="vs-schaal" text-anchor="middle">${kort(s)}</text>
      <text x="${x.toFixed(1)}" y="${(Y1 - h - 4).toFixed(1)}" class="w-getal" text-anchor="middle">${esc(fmtGetal(s.gj, 3))}</text>
      ${s.lopend ? `<text x="${x.toFixed(1)}" y="${(Y1 - h - 16).toFixed(1)}" class="vs-schaal" text-anchor="middle">${esc(t("w.tot_nu"))}</text>` : ""}`;
  }).join("");
  return `<section class="card"><h2>${esc(t("w.j_titel"))}</h2>
    ${st.length ? `<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;display:block" role="img" aria-label="${esc(t("w.j_aria"))}">${bars}</svg>` : ""}
    <p class="note">${esc(t("w.j_uitleg2"))}</p>
    <div class="grid2"><div class="stat"><span>${esc(t("w.j_tot_nu"))}</span><b>${gj(l.gj)}</b><small>${esc(t("w.sinds", { datum: datumKort(l.van) }))}</small></div>
      <div class="stat"><span>${esc(t("w.j_kost"))}</span><b>${euro(l.kosten, 2)}</b><small>${esc(t("w.met_vast"))}</small></div></div></section>`;
}

let wBreedte = 320;
function tekenWarmtePagina(el) {
  const d = wData;
  wBreedte = Math.max(280, (el.clientWidth || 360) - 2 * 18);
  const sub = d && d.bijgewerkt ? t("w.sub", { tijd: d.bijgewerkt }) : t("w.stadsverwarming_lang");
  if (!d || d.fout && !d.staven) { el.innerHTML = paginaKop(t("tab.klimaat"), t("w.titel"), sub) + `<p class="card leeg">${esc(t("w.fout_kort"))}</p>`; return; }
  const seg = ["dag", "maand", "jaar"].map((p) => `<button type="button" data-w="periode" data-p="${p}" aria-pressed="${p === wPeriode}">${esc(t("w.p_" + p))}</button>`).join("");
  const melding = d.status === "inlog_fout" ? t("w.inlog_fout") : d.status === "fout" ? t("w.portaal_fout", { fout: d.fout || "" }) : "";
  el.innerHTML = paginaKop(t("tab.klimaat"), t("w.titel"), sub)
    + (melding ? `<p class="card leeg c-duur">${esc(melding)}</p>` : "")
    + wBand(d)
    + `<section class="card"><h2>${esc(t(d.periode === "dag" ? "w.per_uur" : d.periode === "maand" ? "w.per_dag" : "w.per_maand"))}</h2>
        <div class="segment donker drie" role="group" aria-label="${esc(t("w.periode"))}">${seg}</div>
        <div class="w-nav"><button type="button" class="rond" data-w="vorige" aria-label="${esc(t("w.vorige"))}">‹</button><b>${esc(wPeriodeTekst(d))}</b>
          <button type="button" class="rond" data-w="volgende" aria-label="${esc(t("w.volgende"))}" ${wVolgendeKan(d) ? "" : "disabled"}>›</button></div>
        <div class="w-grafiek" role="img" aria-label="${esc(t("w.grafiek_aria", { periode: wPeriodeTekst(d) }))}">${wKaart(d)}</div>
        ${wPop(d)}
        <div class="legend wrap"><span><i class="sw c-bg-warmte"></i><span>${esc(t("w.titel"))}</span></span><span><i class="lijn-sw c-bg-buiten"></i><span>${esc(t("w.buitentemp"))}</span></span></div>
        <p class="note">${esc(t("w.tik"))}</p></section>`
    + wRegressie(d.regressie) + aircoKaart() + wJaren(d.jaren);
}

function wVolgendeKan(d) {
  const nu = new Date(), x = new Date(d.datum + "T12:00:00");
  if (d.periode === "dag") return wIsoVan(x) < wIsoVan(nu);
  if (d.periode === "maand") return x.getFullYear() * 12 + x.getMonth() < nu.getFullYear() * 12 + nu.getMonth();
  const sj = (dd) => (dd.getMonth() >= 2 ? dd.getFullYear() : dd.getFullYear() - 1);
  return sj(x) < sj(nu);
}

function wSchuif(richting) {
  const x = new Date((wDatum || wIsoVan(new Date())) + "T12:00:00");
  if (wPeriode === "dag") x.setDate(x.getDate() + richting);
  else if (wPeriode === "maand") { x.setDate(1); x.setMonth(x.getMonth() + richting); }
  else x.setFullYear(x.getFullYear() + richting);
  wDatum = wIsoVan(x);
}

$("kl-detail").addEventListener("click", async (e) => {
  if (!pagina || pagina.soort !== "warmte") return;
  const el = $("kl-detail");
  const tik = e.target.closest("[data-wi]");
  if (tik) { const i = parseInt(tik.dataset.wi, 10); wGekozen = wGekozen === i ? null : i; tekenWarmtePagina(el); return; }
  const k = e.target.closest("[data-w]");
  if (!k || k.disabled) return;
  const a = k.dataset.w;
  if (a === "pop-sluit") { wGekozen = null; tekenWarmtePagina(el); return; }
  if (a === "periode") { wPeriode = k.dataset.p; wGekozen = null; }
  else if (a === "vorige") { wSchuif(-1); wGekozen = null; }
  else if (a === "volgende") { wSchuif(1); wGekozen = null; }
  else return;
  await laadWarmte();
  tekenWarmtePagina(el);
});

/* ---------- Instellingen → Algemeen → Stadsverwarming ---------- */

let svpCfg = null;
async function vulSvp() {
  try { svpCfg = await haal("api/warmte/instellingen"); } catch (e) { return; }
  let s = null;
  try { s = await haal("api/warmte/samenvatting"); } catch (e) { /* geen status */ }
  if (document.activeElement !== $("svp-gebruiker")) $("svp-gebruiker").value = svpCfg.gebruikersnaam || "";
  $("svp-wachtwoord").placeholder = svpCfg.wachtwoord_gezet ? "••••••••" : "";
  if (!$("svp-tarieven").contains(document.activeElement)) tekenTarieven(svpCfg.tarieven || []);
  tekenSvpStatus(s);
}

const komma = (v) => (v == null ? "" : String(v).replace(".", ","));
function tariefRij(x) {
  return `<div class="svp-tarief" role="group">
      <label><small>${esc(t("w.t_vanaf"))}</small><input type="date" class="veld" data-t-veld="vanaf" value="${esc(x.vanaf || "")}"></label>
      <label><small>${esc(t("w.t_gj"))}</small><input type="text" class="veld kort" inputmode="decimal" data-t-veld="prijs_gj" value="${esc(komma(x.prijs_gj))}" placeholder="0,00"></label>
      <label><small>${esc(t("w.t_dag"))}</small><input type="text" class="veld kort" inputmode="decimal" data-t-veld="vast_dag" value="${esc(komma(x.vast_dag))}" placeholder="0,0000"></label>
      <button type="button" class="rond klein" data-t-weg aria-label="${esc(t("w.t_weg"))}">×</button>
    </div>`;
}
function tekenTarieven(lijst) {
  $("svp-tarieven").innerHTML = lijst.map(tariefRij).join("");
}
function leesTarieven() {
  return [...document.querySelectorAll("#svp-tarieven .svp-tarief")].map((r) => {
    const v = (k) => r.querySelector(`[data-t-veld="${k}"]`).value;
    return { vanaf: v("vanaf"), prijs_gj: v("prijs_gj"), vast_dag: v("vast_dag") };
  }).filter((x) => x.vanaf && x.prijs_gj !== "" && x.vast_dag !== "");
}
$("svp-tarief-plus").addEventListener("click", () => {
  const lijst = leesTarieven();
  const laatste = lijst.length ? lijst[lijst.length - 1] : { vanaf: wIsoVan(new Date()) };
  const jaar = Math.max(new Date().getFullYear() + 1, parseInt((laatste.vanaf || "2026").slice(0, 4), 10) + 1);
  $("svp-tarieven").insertAdjacentHTML("beforeend", tariefRij({ vanaf: `${jaar}-01-01`, prijs_gj: "", vast_dag: "" }));
  const nieuw = $("svp-tarieven").lastElementChild.querySelector('[data-t-veld="prijs_gj"]');
  if (nieuw) nieuw.focus();
});
$("svp-tarieven").addEventListener("click", (e) => {
  const k = e.target.closest("[data-t-weg]");
  if (!k) return;
  if (document.querySelectorAll("#svp-tarieven .svp-tarief").length <= 1) return; // er moet één tarief blijven
  k.closest(".svp-tarief").remove();
});

function tekenSvpStatus(s) {
  const st = s && s.ingesteld ? s.status : "uit";
  const stip = $("svp-stip");
  stip.className = "svp-stip " + ({ klaar: "ok", bezig: "ok", wachten: "let_op", fout: "let_op", inlog_fout: "fout" }[st] || "uit");
  $("svp-status").textContent = t("w.s_" + (st || "uit"));
  $("svp-status-sub").textContent = st === "klaar" && s.bijgewerkt ? t("w.bijgewerkt", { tijd: s.bijgewerkt })
    : (st === "fout" || st === "inlog_fout") && s.fout ? s.fout : "";
}

$("svp-bewaar").addEventListener("click", async () => {
  const k = $("svp-bewaar");
  k.disabled = true;
  $("svp-test-tekst").textContent = t("w.testen");
  try {
    const body = { gebruikersnaam: $("svp-gebruiker").value, tarieven: leesTarieven() };
    if ($("svp-wachtwoord").value) body.wachtwoord = $("svp-wachtwoord").value;
    const nieuweLogin = !!body.wachtwoord || (svpCfg && body.gebruikersnaam.trim() !== (svpCfg.gebruikersnaam || ""));
    await fetch("api/warmte/instellingen", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    $("svp-wachtwoord").value = "";
    if (nieuweLogin) {
      // alleen bij nieuwe inloggegevens één keer bij SVP proberen
      const r = await (await fetch("api/warmte/test", { method: "POST" })).json();
      $("svp-test-tekst").textContent = r.ok ? t("w.test_ok") : t("w.test_mis", { fout: r.fout || "" });
    } else $("svp-test-tekst").textContent = t("w.bewaard");
    wSamen = null; wBlokT = 0;
  } catch (e) {
    $("svp-test-tekst").textContent = t("w.test_mis", { fout: String(e) });
  }
  k.disabled = false;
  vulSvp();
});
