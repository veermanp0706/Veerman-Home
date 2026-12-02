"use strict";
/* Stroom → Voorspelling: het advies voor vannacht, vandaag en morgen uur voor uur,
   wat de batterij gaat doen, waar de verwachting op rust en of die gisteren klopte. */

let vsData = null;
let vsT = 0;
let vsDag = null;         // "vandaag" | "morgen"
let vsGekozen = null;     // index van het aangetikte uur
let vsTimer = null;
let blokLengte = 2;
try { blokLengte = parseInt(localStorage.getItem("blok") || "2", 10) || 2; } catch (e) { /* geen opslag */ }

const VS_KLEUR = { net: "var(--net)", laden: "url(#vs-streep)", levert: "var(--bat)", zon: "var(--zon)", vol: "var(--bat-licht)", rust: "var(--normaal)" };
const VS_KLEUR_CSS = {
  net: "var(--net)", levert: "var(--bat)", zon: "var(--zon)", vol: "var(--bat-licht)", rust: "var(--normaal)",
  laden: "repeating-linear-gradient(135deg, var(--bat) 0 5px, var(--bat-licht) 5px 9px)",
};
const vsUur = (u) => String(((u % 24) + 24) % 24).padStart(2, "0") + ":00";
const vsUurEind = (u) => (u === 24 ? "24:00" : vsUur(u));
const vsKwh = (v, d = 1) => (v == null ? "–" : fmtGetal(v, d) + " kWh");

async function verversVoorspelling(stil = false) {
  clearTimeout(vsTimer);
  if (!stil) tekenVoorspelling();
  try {
    const d = await haal("api/voorspelling");
    vsData = d; vsT = Date.now();
  } catch (e) { if (!vsData) vsData = { fout: String(e) }; }
  tekenVoorspelling();
  laadAdvies().then(() => { laadVergelijking().then(tekenVergelijkKaarten); });
  tekenVergelijkKaarten();
  if (tab === "voorspelling") vsTimer = setTimeout(() => verversVoorspelling(true), 10 * MIN);
}

function vsAdviesDag() {
  const d = vsData;
  if (!d || !d.advies || !d.advies.dag) return null;
  if (d.morgen && d.morgen.datum === d.advies.dag) return d.morgen;
  if (d.vandaag && d.vandaag.datum === d.advies.dag) return d.vandaag;
  return null;
}

function tekenVoorspelling() {
  const d = vsData;
  const fout = d && d.fout;
  $("vs-leeg").hidden = !fout;
  if (fout) $("vs-leeg").textContent = t("vs2.fout", { fout });
  if (!d || fout || !d.vandaag) {
    $("vs-kop").textContent = d ? "–" : "…";
    return;
  }
  if (!vsDag || (vsDag === "morgen" && !d.morgen)) vsDag = d.morgen ? "morgen" : "vandaag";
  tekenVsBand();
  tekenVsUur();
  tekenVsBatterij();
  tekenVsBasis();
  tekenVsGisteren();
  tekenBeste();
}

/* ---------- Band: het advies ---------- */

function vsTegel(label, waarde, klein, cls = "") {
  return `<div class="tile"><span>${esc(label)}</span><b class="${cls}">${esc(waarde)}</b>${klein ? `<small>${esc(klein)}</small>` : ""}</div>`;
}

function tekenVsBand() {
  const d = vsData, p = d.advies || {};
  const pil = $("vs-pil");
  if (p.status === "ok") {
    const dagX = vsAdviesDag() || d.morgen || d.vandaag;
    const welke = dagX === d.morgen ? t("prijs.morgen") : t("prijs.vandaag");
    $("vs-label").textContent = nachtLabel(p);
    pil.hidden = !p.prijzen_sinds;
    pil.textContent = p.prijzen_sinds ? t("adv.sinds", { tijd: p.prijzen_sinds }) : "";
    $("vs-kop").textContent = adviesKop(p);
    const zon = dagX.zon_kwh, verbruik = dagX.verbruik_kwh;
    const zonWoord = zon < 2 ? t("vs2.zon_weinig") : zon < 6 ? t("vs2.zon_wat") : t("vs2.zon_veel");
    let zin = t("vs2.uitleg_basis", { dag: welke, zonwoord: zonWoord, zon: fmtGetal(zon, 1), verbruik: fmtGetal(verbruik, 1) });
    if (p.advies) zin += " " + (dagX.leeg_om ? t("vs2.uitleg_tot", { tijd: dagX.leeg_om }) : t("vs2.uitleg_hele_dag"));
    else zin += " " + t("vs2.uitleg_niet");
    $("vs-uitleg").textContent = zin;
    $("vs-tegels").innerHTML =
      vsTegel(welke, euro2(dagX.kosten_rest), t("vs2.verwacht")) +
      vsTegel(t("vs2.scheelt"), euro2(p.besparing_vs_niets), t("vs2.tov_niet")) +
      vsTegel(t("vs2.je_schema"), p.gelijk_aan_schema ? t("vs2.gelijk") : euro2(p.besparing_vs_schema),
        p.gelijk_aan_schema ? schemaTekst(p.schema) : t("vs2.scheelt_schema"));
  } else {
    $("vs-label").textContent = t("vs2.advies_nacht");
    pil.hidden = false;
    pil.textContent = t("vs2.volgt");
    $("vs-kop").textContent = t("vs2.wachten");
    $("vs-uitleg").textContent = t("vs2.wacht_uitleg");
    const v = d.vandaag;
    const nu = v.uren.find((u) => u.uur === d.nu);
    $("vs-tegels").innerHTML =
      vsTegel(t("vs2.rest_vandaag"), euro2(v.kosten_rest), t("vs2.verwacht")) +
      vsTegel(t("vs2.batterij_leeg"), v.leeg_om || t("vs2.niet_vandaag"), t("vs2.verwacht")) +
      vsTegel(t("vs2.nu"), nu && nu.allin != null ? euro(nu.allin) : "–", t("vs2.per_kwh"));
  }
}

/* ---------- Uur voor uur ---------- */

function vsDagData() {
  return vsData && (vsDag === "morgen" ? vsData.morgen : vsData.vandaag);
}

function tekenVsUur() {
  const d = vsData, dag = vsDagData();
  document.querySelectorAll("[data-vdag]").forEach((b) => {
    b.setAttribute("aria-pressed", String(b.dataset.vdag === vsDag));
    b.disabled = b.dataset.vdag === "morgen" && !d.morgen;
  });
  const datum = new Date(dag.datum + "T12:00:00");
  $("vs-uur-dag").textContent = datum.toLocaleDateString(locale(), { weekday: "long", day: "numeric", month: "short" });
  const uren = dag.uren, n = 24, W = Math.max(300, Math.round($("vs-grafiek").clientWidth || 320)), bw = W / n;
  const ns = "http://www.w3.org/2000/svg";
  const g = [];
  g.push(`<svg viewBox="0 0 ${W} 292" xmlns="${ns}" style="width:100%;height:auto;display:block" aria-hidden="true">`);
  g.push(`<defs><pattern id="vs-streep" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="6" height="6" fill="var(--bat)"/><rect width="2.5" height="6" fill="var(--bat-licht)"/></pattern></defs>`);
  const col = (u) => parseInt(u.uur, 10);
  // laadblok over alle rijen
  for (const u of uren) if (u.laden) g.push(`<rect x="${(col(u) * bw).toFixed(1)}" y="0" width="${bw.toFixed(1)}" height="280" class="vs-laadvlak"/>`);
  if (vsGekozen != null && uren[vsGekozen]) g.push(`<rect x="${(col(uren[vsGekozen]) * bw).toFixed(1)}" y="0" width="${bw.toFixed(1)}" height="280" rx="3" class="vs-gekozen"/>`);
  // nu-lijn
  if (vsDag === "vandaag" && d.nu) {
    const x = parseInt(d.nu, 10) * bw;
    g.push(`<line x1="${x.toFixed(1)}" y1="0" x2="${x.toFixed(1)}" y2="280" class="vs-nu"/>`);
  }
  // rij 1: prijs
  g.push(`<text x="0" y="10" class="vs-rijlabel">${esc(t("vs2.r_prijs"))}</text>`);
  const prijzen = uren.map((u) => u.allin).filter((x) => x != null);
  const lo = Math.min(...prijzen, 0.15) * 0.92, hi = Math.max(...prijzen, lo + 0.05);
  const top = 16, hoog = 68;
  for (const u of uren) {
    if (u.allin == null) continue;
    const h = Math.max(3, ((u.allin - lo) / (hi - lo)) * hoog);
    g.push(`<rect x="${(col(u) * bw + 1.3).toFixed(1)}" y="${(top + hoog - h).toFixed(1)}" width="${(bw - 2.6).toFixed(1)}" height="${h.toFixed(1)}" rx="2" class="vs-p ${u.niveau || "normaal"}${u.bron === "gemeten" ? " voorbij" : ""}"/>`);
  }
  g.push(`<text x="${W}" y="10" class="vs-schaal" text-anchor="end">${esc(euro(hi, 2))}</text>`);
  // rij 2: verbruik en zon
  const y0 = 106, h2 = 72;
  g.push(`<text x="0" y="${y0 - 8}" class="vs-rijlabel">${esc(t("vs2.r_verbruik"))}</text>`);
  const maxE = Math.max(0.5, ...uren.map((u) => Math.max(u.verbruik || 0, u.zon || 0))) * 1.1;
  const pt = (u, v) => `${(col(u) * bw + bw / 2).toFixed(1)},${(y0 + h2 - (v / maxE) * h2).toFixed(1)}`;
  const metZon = uren.filter((u) => u.zon != null);
  if (metZon.some((u) => u.zon > 0.01)) {
    const z = metZon.map((u) => pt(u, u.zon)).join(" ");
    g.push(`<polygon points="${(col(metZon[0]) * bw + bw / 2).toFixed(1)},${y0 + h2} ${z} ${(col(metZon[metZon.length - 1]) * bw + bw / 2).toFixed(1)},${y0 + h2}" class="vs-zonvlak"/>`);
    g.push(`<polyline points="${z}" class="vs-zonlijn"/>`);
  }
  const vb = uren.filter((u) => u.verbruik != null);
  const verledenV = vb.filter((u) => u.bron === "gemeten"), komendV = vb.filter((u) => u.bron !== "gemeten");
  if (komendV.length && verledenV.length) komendV.unshift(verledenV[verledenV.length - 1]);
  if (verledenV.length > 1) g.push(`<polyline points="${verledenV.map((u) => pt(u, u.verbruik)).join(" ")}" class="vs-verbruik gemeten"/>`);
  if (komendV.length > 1) g.push(`<polyline points="${komendV.map((u) => pt(u, u.verbruik)).join(" ")}" class="vs-verbruik"/>`);
  g.push(`<text x="${W}" y="${y0 - 8}" class="vs-schaal" text-anchor="end">${esc(fmtGetal(maxE, 1))}</text>`);
  // rij 3: batterij
  const y3 = 206, h3 = 70;
  g.push(`<text x="0" y="${y3 - 8}" class="vs-rijlabel">${esc(t("vs2.r_batterij"))}</text>`);
  const ry = y3 + h3 - (d.reserve / 100) * h3;
  g.push(`<line x1="0" y1="${ry.toFixed(1)}" x2="${W}" y2="${ry.toFixed(1)}" class="vs-reserve"/>`);
  g.push(`<text x="${W}" y="${(ry - 3).toFixed(1)}" class="vs-schaal" text-anchor="end">${esc(t("vs2.reserve"))}</text>`);
  g.push(`<text x="${W}" y="${y3 + 8}" class="vs-schaal" text-anchor="end">100%</text>`);
  const soc = uren.filter((u) => u.soc != null).map((u) => `${((col(u) + 1) * bw).toFixed(1)},${(y3 + h3 - (u.soc / 100) * h3).toFixed(1)}`);
  if (soc.length > 1) {
    const eerste = uren.find((u) => u.soc != null);
    g.push(`<polygon points="${(col(eerste) * bw + bw).toFixed(1)},${y3 + h3} ${soc.join(" ")} ${soc[soc.length - 1].split(",")[0]},${y3 + h3}" class="vs-socvlak"/>`);
    g.push(`<polyline points="${soc.join(" ")}" class="vs-soclijn"/>`);
  }
  // tikvlakken
  uren.forEach((u, i) => g.push(`<rect x="${(col(u) * bw).toFixed(1)}" y="0" width="${bw.toFixed(1)}" height="280" class="vs-tik" data-i="${i}"/>`));
  g.push("</svg>");
  const el = $("vs-grafiek");
  el.innerHTML = g.join("");
  el.setAttribute("aria-label", t("vs2.grafiek_aria", { dag: $("vs-uur-dag").textContent }));
  tekenVsPop();
}

function tekenVsPop() {
  const pop = $("vs-pop");
  const dag = vsDagData();
  const u = dag && vsGekozen != null ? dag.uren[vsGekozen] : null;
  if (!u) { pop.hidden = true; return; }
  const h = parseInt(u.uur, 10);
  const res = vsData.reserve;
  let zin;
  if (u.actie === "laden") zin = t("vs2.p_laden");
  else if (u.actie === "levert") zin = t("vs2.p_levert");
  else if (u.actie === "zon") zin = t("vs2.p_zon");
  else if (u.soc != null && u.soc <= res + 2) zin = t("vs2.p_reserve");
  else zin = t("vs2.p_net");
  if (u.bron === "gemeten") zin = t("vs2.p_gemeten") + " " + zin.charAt(0).toLowerCase() + zin.slice(1);
  const vak = (l, v) => `<div><span>${esc(l)}</span><b>${esc(v)}</b></div>`;
  pop.innerHTML = `<div class="row"><b>${vsUur(h)} – ${vsUurEind(h + 1)}</b>${u.niveau ? `<span class="pop-niveau ${u.niveau}">${esc(niveau(u.niveau))}</span>` : ""}</div>
    <div class="vs-pop-vakken">${vak(t("vs2.r_prijs"), u.allin != null ? euro(u.allin) : "–")}${vak(t("vs2.verbruik"), u.verbruik != null ? fmtGetal(u.verbruik, 2) : "–")}${vak(t("vs2.zon"), u.zon != null ? fmtGetal(u.zon, 2) : "–")}${vak(t("vs2.batterij"), u.soc != null ? Math.round(u.soc) + "%" : "–")}</div>
    <p>${esc(zin)}</p>`;
  pop.hidden = false;
}

$("vs-grafiek").addEventListener("click", (e) => {
  const r = e.target.closest("[data-i]");
  if (!r) return;
  const i = parseInt(r.dataset.i, 10);
  vsGekozen = vsGekozen === i ? null : i;
  tekenVsUur();
});
let vsBreedte = 0;
window.addEventListener("resize", () => {
  const b = $("vs-grafiek").clientWidth;
  if (tab === "voorspelling" && vsData && vsData.vandaag && Math.abs(b - vsBreedte) > 8) { vsBreedte = b; tekenVsUur(); }
});
$("vs-pop").addEventListener("click", () => { vsGekozen = null; tekenVsUur(); });
document.querySelectorAll("[data-vdag]").forEach((b) => b.addEventListener("click", () => {
  vsDag = b.dataset.vdag; vsGekozen = null;
  tekenVsUur(); tekenVsBatterij(); tekenBeste();
}));

/* ---------- Zo gaat de batterij ---------- */

function tekenVsBatterij() {
  const dag = vsDagData();
  $("vs-bat-titel").textContent = t(vsDag === "morgen" ? "vs2.zo_morgen" : "vs2.zo_vandaag");
  const seg = dag.segmenten || [];
  $("vs-bat").hidden = !seg.length;
  $("vs-balk").innerHTML = seg.map((s) =>
    `<i style="left:${(s.start / 24 * 100).toFixed(2)}%;width:${((s.eind - s.start) / 24 * 100).toFixed(2)}%;background:${VS_KLEUR_CSS[s.actie] || "var(--normaal)"}"></i>`).join("");
  const tekst = (s) => s.actie === "laden" ? t("vs2.s_laden", { kwh: fmtGetal(s.kwh, 1) }) : t("vs2.s_" + s.actie, { reserve: vsData.reserve });
  $("vs-bat-rijen").innerHTML = seg.map((s) => `<div class="vs-seg"><i style="background:${VS_KLEUR_CSS[s.actie] || "var(--normaal)"}"></i>
      <b>${vsUur(s.start)} – ${vsUurEind(s.eind)}</b><span>${esc(tekst(s))}</span></div>`).join("");
}

/* ---------- Waar de voorspelling op rust ---------- */

const VS_ICOON = {
  huis: '<path d="M3 11 12 3l9 8"/><path d="M5 9.5V21h14V9.5"/>',
  zon: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  prijs: '<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>',
  batterij: '<rect x="3" y="7" width="16" height="10" rx="2"/><path d="M21 11v2"/><path d="M7 10v4M10 10v4"/>',
};
const vsIcoon = (n, kleur) => `<span class="vs-ico" style="color:${kleur}"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${VS_ICOON[n]}</svg></span>`;

function tekenVsBasis() {
  const b = vsData.basis;
  if (!b) { $("vs-basis").hidden = true; return; }
  $("vs-basis").hidden = false;
  const rij = (ico, titel, tekst) => `<div class="vs-basis-rij">${ico}<div class="stack"><b>${esc(titel)}</b><span class="note">${esc(tekst)}</span></div></div>`;
  const wd = new Date(b.dag + "T12:00:00").toLocaleDateString(locale(), { weekday: "long" });
  const n = b.voorbeelden.length;
  const max = Math.max(0.4, ...b.profiel, ...b.voorbeelden.flatMap((v) => v.uren.filter((x) => x != null))) * 1.05;
  const lijn = (vals) => vals.map((v, i) => (v == null ? null : `${(i * 11 + 5).toFixed(1)},${(52 - (v / max) * 46).toFixed(1)}`)).filter(Boolean).join(" ");
  const mini = `<svg viewBox="0 0 264 56" class="vs-mini" aria-hidden="true">${b.voorbeelden.map((v) => `<polyline points="${lijn(v.uren)}" class="vs-mini-dag"/>`).join("")}<polyline points="${lijn(b.profiel)}" class="vs-mini-gem"/></svg>`;
  const prijsTekst = b.prijzen_sinds ? t("vs2.b_prijzen", { tijd: b.prijzen_sinds })
    : b.prijzen_bekend ? t(b.prijzen_dag === "morgen" ? "vs2.b_prijzen_morgen" : "vs2.b_prijzen_vandaag") : t("vs2.b_prijzen_niet");
  const soc = b.soc_middernacht;
  $("vs-basis-rijen").innerHTML =
    rij(vsIcoon("huis", "var(--inkt)"), t("vs2.b_verbruik", { kwh: fmtGetal(b.verbruik_kwh, 1) }),
      n >= 2 ? t("vs2.b_verbruik_u", { n, dag: wd }) : t("vs2.b_verbruik_u2")) + mini +
    rij(vsIcoon("zon", "var(--zon)"), t("vs2.b_zon", { kwh: fmtGetal(b.zon_kwh, 1) }),
      t("vs2.b_zon_u", { azimut: b.azimut, helling: b.helling, factor: Math.round((b.zon_factor || 1) * 100) })) +
    rij(vsIcoon("prijs", "var(--net)"), prijsTekst, t("vs2.b_prijzen_u")) +
    (soc != null ? rij(vsIcoon("batterij", "var(--bat)"), t("vs2.b_soc", { soc }), t("vs2.b_soc_u")) : "");
}

/* ---------- Klopte het gisteren? ---------- */

function tekenVsGisteren() {
  const g = vsData.gisteren;
  const kaart = $("vs-gisteren");
  kaart.hidden = !g;
  if (!g) return;
  const naam = { verbruik: t("vs2.g_verbruik"), zon: t("vs2.g_zon"), leeg: t("vs2.g_leeg") };
  const waarde = (r, v) => (v == null ? (r.wat === "leeg" ? t("vs2.g_niet_leeg") : "–") : r.wat === "leeg" ? v : vsKwh(v));
  let html;
  if (g.rijen.length) {
    html = `<div class="vs-gist"><span></span><span class="note">${esc(t("vs2.g_verwacht"))}</span><span class="note">${esc(t("vs2.g_echt"))}</span><span></span>` +
      g.rijen.map((r) => `<span class="note">${esc(naam[r.wat])}</span><span>${esc(waarde(r, r.verwacht))}</span><span>${esc(waarde(r, r.echt))}</span>
        <b class="${r.klopte ? "c-bat" : "c-duur"}">${esc(r.klopte ? t("vs2.g_klopte") : t("vs2.g_ernaast"))}</b>`).join("") + "</div>";
  } else {
    html = `<p class="vs-gist-los">${esc(t("vs2.g_alleen", { verbruik: fmtGetal(g.verbruik, 1), zon: fmtGetal(g.zon, 1) }))}</p>
      <p class="note">${esc(t("vs2.g_vanaf_morgen"))}</p>`;
  }
  const a = g.achteraf;
  if (a != null) html += `<p class="note">${esc(Math.abs(a) < 0.01 ? t("vs2.g_gelijk") : a > 0 ? t("vs2.g_beter", { bedrag: euro2(a) }) : t("vs2.g_schema_beter", { bedrag: euro2(-a) }))}</p>`;
  $("vs-gisteren-inhoud").innerHTML = html;
}

/* ---------- Beste moment voor apparaten ---------- */

function besteBlok(uren, n, van, tot) {
  let beste = null;
  for (let i = 0; i + n <= uren.length; i++) {
    const u = parseInt(uren[i].uur, 10);
    if (u < van || u + n > tot) continue;
    const blok = uren.slice(i, i + n);
    if (blok.some((x) => x.allin == null)) continue;
    if (parseInt(blok[n - 1].uur, 10) - u !== n - 1) continue;
    const gem = blok.reduce((a, h) => a + h.allin, 0) / n;
    if (!beste || gem < beste.gem) beste = { i, gem };
  }
  return beste;
}

function tekenBeste() {
  document.querySelectorAll("[data-blok]").forEach((b) => b.setAttribute("aria-pressed", String(parseInt(b.dataset.blok, 10) === blokLengte)));
  const kaart = $("p-beste");
  const dag = vsDagData();
  if (!dag) { kaart.hidden = true; return; }
  const vanaf = vsDag === "vandaag" ? parseInt(vsData.nu, 10) : 0;
  const b = besteBlok(dag.uren, blokLengte, vanaf, 24);
  kaart.hidden = !b;
  if (!b) return;
  const u = parseInt(dag.uren[b.i].uur, 10);
  $("p-beste-tijd").textContent = `${vsUur(u)} – ${vsUurEind(u + blokLengte)}`;
  $("p-beste-prijs").textContent = t("prijs.gem", { prijs: euro(b.gem) });
  const overdag = besteBlok(dag.uren, blokLengte, Math.max(vanaf, 8), 17);
  if (overdag && overdag.i !== b.i) {
    const v = parseInt(dag.uren[overdag.i].uur, 10);
    $("p-beste-dag").innerHTML = t("prijs.overdag", { tijd: `<b>${vsUur(v)} – ${vsUurEind(v + blokLengte)}</b>`, prijs: euro(overdag.gem) });
  } else {
    $("p-beste-dag").textContent = t(vsDag === "morgen" ? "vs2.beste_morgen" : "vs2.beste_vandaag");
  }
}

document.querySelectorAll("[data-blok]").forEach((b) =>
  b.addEventListener("click", () => {
    blokLengte = parseInt(b.dataset.blok, 10);
    try { localStorage.setItem("blok", String(blokLengte)); } catch (e) { /* geen opslag */ }
    tekenBeste();
  })
);
