/* Airco-check (Verwarming → Warmte): wat kosten twee airco's aan koelen, en wat leveren ze op als
   je er in voor- en najaar mee stookt? Een kaart op de Warmte-pagina en een eigen pagina. */

let acData = null, acT = 0, acAanpassen = false;
const AC_KLEUR = { woon: "var(--koel-woon)", slaap: "var(--koel-slaap)" };
const acEuro0 = (v) => (v == null ? "–" : "€ " + fmtGetal(Math.round(Math.abs(v)), 0));
const acKwh = (v) => (v == null ? "–" : fmtGetal(v, 0) + " kWh");

async function laadAirco(vers = false) {
  if (!vers && acData && Date.now() - acT < 10 * MIN) return acData;
  try { acData = await haal("api/airco"); acT = Date.now(); } catch (e) { if (!acData) acData = { fout: String(e) }; }
  return acData;
}

function acMaand(m) {
  return new Date(2026, m - 1, 15).toLocaleDateString(locale(), { month: "short" }).replace(".", "");
}

/* ---------- Kaart op de Warmte-pagina ---------- */

function aircoKaart() {
  const d = acData;
  if (!d) {
    laadAirco().then(() => { const el = $("ac-kaart"); if (el) el.outerHTML = aircoKaart(); });
    return `<section class="card" id="ac-kaart"><h2>${esc(t("ac.titel"))}</h2><p class="note">${esc(t("w.laden"))}</p></section>`;
  }
  const k = d.koelen, v = (d.verwarmen || {}).gemiddeld;
  const units = Object.values((d.instellingen || {}).kamers || {}).filter((x) => x.aan).length;
  if (!k && !v) return `<section class="card" id="ac-kaart"><h2>${esc(t("ac.titel"))}</h2><p class="note">${esc(t("ac.te_weinig"))}</p></section>`;
  const zin = t("ac.kaart_zin", { koel: acEuro0(k && k.kosten), warm: acEuro0(v && v.besparing) });
  const terug = d.terug_jaren ? "≈ " + fmtGetal(d.terug_jaren, 0) + " " + t("ac.jr") : "–";
  return `<section class="card tik" id="ac-kaart" role="button" tabindex="0" data-ac="open" aria-label="${esc(t("ac.titel") + ": " + zin)}">
    <h2>${esc(t("ac.titel"))}</h2><span class="kaart-rechts">${esc(t("ac.aantal", { n: units }))}</span>
    <p class="ac-zin">${esc(zin)}</p>
    <div class="grid3">
      <div class="stat"><span>${esc(t("ac.koelen"))}</span><b class="c-duur">${k ? "− " + acEuro0(k.kosten) : "–"}</b><small>${esc(t("ac.per_jaar"))}</small></div>
      <div class="stat"><span>${esc(t("ac.verwarmen"))}</span><b class="c-goed">${v ? "+ " + acEuro0(v.besparing) : "–"}</b><small>${esc(t("ac.per_jaar"))}</small></div>
      <div class="stat"><span>${esc(t("ac.terug_in"))}</span><b>${esc(terug)}</b><small>${esc(t("ac.bij", { euro: acEuro0(d.instellingen.offerte) }))}</small></div>
    </div>
    <p class="note">${esc(t("ac.kaart_noot", { jaar: k ? k.jaar : "–" }))}</p></section>`;
}

/* ---------- Grafieken ---------- */

function acGrafiekMaanden(k) {
  const W = Math.max(280, Math.round(wBreedte || 320)), H = 170, X0 = AS_L, X1 = W - 6, Y0 = 24, Y1 = H - 20;
  const ms = k.maanden, n = ms.length, bw = (X1 - X0) / n;
  const a = netteTicks(0, Math.max(1, ...ms.map((m) => m.zon + m.bat + m.net)) * 1.1, 3);
  const g = [`<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;display:block" role="img" aria-label="${esc(t("ac.g_maand"))}">`];
  yAs(g, { ...a, y0: Y0, y1: Y1, x0: X0, x1: X1, fmt: (v) => fmtGetal(v, 0) });
  g.push(`<text x="0" y="8" class="as-eenheid">kWh</text>`);
  ms.forEach((m, i) => {
    let y = Y1;
    const x = X0 + i * bw + bw * 0.2;
    for (const [b, kl] of [["zon", "var(--zon)"], ["bat", "var(--bat)"], ["net", "var(--net)"]]) {
      const h = (m[b] / a.hi) * (Y1 - Y0);
      if (h <= 0) continue;
      y -= h;
      g.push(`<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${(bw * 0.6).toFixed(1)}" height="${h.toFixed(1)}" rx="2" style="fill:${kl}"/>`);
    }
    const tot = m.zon + m.bat + m.net;
    if (tot > 0) g.push(`<text x="${(x + bw * 0.3).toFixed(1)}" y="${(y - 4).toFixed(1)}" class="w-getal" text-anchor="middle">${fmtGetal(tot, 0)}</text>`);
    g.push(`<text x="${(x + bw * 0.3).toFixed(1)}" y="${H - 4}" class="vs-schaal" text-anchor="middle">${esc(acMaand(m.maand))}</text>`);
  });
  g.push("</svg>");
  return g.join("") + `<div class="legend wrap"><span><i class="sw" style="background:var(--zon)"></i><span>${esc(t("ac.eigen_zon"))}</span></span>
    <span><i class="sw" style="background:var(--bat)"></i><span>${esc(t("node.batterij"))}</span></span><span><i class="sw" style="background:var(--net)"></i><span>${esc(t("node.net"))}</span></span></div>`;
}

function acGrafiekUren(k) {
  const W = Math.max(280, Math.round(wBreedte || 320)), H = 170, X0 = AS_L, X1 = W - AS_R, Y0 = 24, Y1 = H - 20;
  const p = k.per_uur, bw = (X1 - X0) / 24;
  const a = netteTicks(0, Math.max(1, ...p.woon.map((x, i) => x + p.slaap[i])) * 1.1, 3);
  const b = netteTicks(0, Math.max(1, ...p.over) * 1.05, 3);
  const g = [`<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;display:block" role="img" aria-label="${esc(t("ac.g_uur"))}">`];
  yAs(g, { ...a, y0: Y0, y1: Y1, x0: X0, x1: X1, fmt: (v) => fmtGetal(v, 0) });
  yAs(g, { ...b, y0: Y0, y1: Y1, x0: X0, x1: X1, kant: "r", fmt: (v) => fmtGetal(v, 0) });
  g.push(`<text x="0" y="8" class="as-eenheid">kWh</text><text x="${W}" y="8" class="as-eenheid ac-zon" text-anchor="end">kWh</text>`);
  for (let u = 0; u < 24; u++) {
    let y = Y1;
    for (const s of ["woon", "slaap"]) {
      const h = (p[s][u] / a.hi) * (Y1 - Y0);
      if (h <= 0) continue;
      y -= h;
      g.push(`<rect x="${(X0 + u * bw + 1).toFixed(1)}" y="${y.toFixed(1)}" width="${(bw - 2).toFixed(1)}" height="${h.toFixed(1)}" rx="1.5" style="fill:${AC_KLEUR[s]}"/>`);
    }
    if (u % 6 === 0) g.push(`<text x="${(X0 + u * bw + bw / 2).toFixed(1)}" y="${H - 4}" class="vs-schaal" text-anchor="middle">${String(u).padStart(2, "0")}</text>`);
  }
  const pts = p.over.map((v, u) => `${(X0 + u * bw + bw / 2).toFixed(1)},${(Y1 - (v / b.hi) * (Y1 - Y0)).toFixed(1)}`);
  g.push(`<polyline points="${pts.join(" ")}" class="ac-over"/></svg>`);
  return g.join("") + `<div class="legend wrap"><span><i class="sw" style="background:var(--koel-woon)"></i><span>${esc(t("ac.airco_woon"))}</span></span>
    <span><i class="sw" style="background:var(--koel-slaap)"></i><span>${esc(t("ac.airco_slaap"))}</span></span>
    <span><i class="lijn-sw" style="background:var(--zon)"></i><span>${esc(t("ac.overschot"))}</span></span></div>`;
}

function acGrafiekJaren(v) {
  const js = v.jaren || [];
  if (!js.length) return "";
  const W = Math.max(280, Math.round(wBreedte || 320)), H = 170, X0 = AS_L, X1 = W - AS_R - 10, Y0 = 24, Y1 = H - 20;
  const n = js.length, bw = (X1 - X0) / n;
  const a = netteTicks(0, Math.max(1, ...js.map((j) => j.gj)) * 1.05, 3);
  const b = netteTicks(0, Math.max(10, ...js.map((j) => j.besparing)) * 1.1, 3);
  const g = [`<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;display:block" role="img" aria-label="${esc(t("ac.g_jaar"))}">`];
  yAs(g, { ...a, y0: Y0, y1: Y1, x0: X0, x1: X1, fmt: (x) => fmtGetal(x, 0) });
  yAs(g, { ...b, y0: Y0, y1: Y1, x0: X0, x1: X1, kant: "r", fmt: (x) => "€ " + fmtGetal(x, 0) });
  g.push(`<text x="0" y="8" class="as-eenheid">GJ</text><text x="${W}" y="8" class="as-eenheid ac-plus" text-anchor="end">€</text>`);
  const pts = [];
  js.forEach((j, i) => {
    const x = X0 + i * bw + bw * 0.18, w = bw * 0.64;
    const ht = (j.gj / a.hi) * (Y1 - Y0), ha = (j.airco_gj / a.hi) * (Y1 - Y0);
    g.push(`<rect x="${x.toFixed(1)}" y="${(Y1 - ht).toFixed(1)}" width="${w.toFixed(1)}" height="${ht.toFixed(1)}" rx="3" class="w-staaf" style="opacity:.32"/>`);
    g.push(`<rect x="${x.toFixed(1)}" y="${(Y1 - ha).toFixed(1)}" width="${w.toFixed(1)}" height="${ha.toFixed(1)}" rx="3" class="w-staaf"/>`);
    g.push(`<text x="${(x + w / 2).toFixed(1)}" y="${H - 4}" class="vs-schaal" text-anchor="middle">${j.jaar}${j.lopend || !j.volledig ? "*" : ""}</text>`);
    pts.push([x + w / 2, Y1 - (Math.max(0, j.besparing) / b.hi) * (Y1 - Y0)]);
  });
  g.push(`<polyline points="${pts.map((p) => p[0].toFixed(1) + "," + p[1].toFixed(1)).join(" ")}" class="ac-lijn"/>`);
  pts.forEach((p) => g.push(`<circle cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="3" class="ac-stip"/>`));
  g.push("</svg>");
  return g.join("") + `<div class="legend wrap"><span><i class="sw c-bg-warmte" style="opacity:.4"></i><span>${esc(t("ac.svp"))}</span></span>
    <span><i class="sw c-bg-warmte"></i><span>${esc(t("ac.overnemen"))}</span></span>
    <span><i class="lijn-sw" style="background:var(--goed-lijn)"></i><span>${esc(t("ac.besparing_lijn"))}</span></span></div>`;
}

/* ---------- De pagina ---------- */

function acRij(titel, sub, waarde, cls = "") {
  return `<div class="ac-rij"><span><b>${esc(titel)}</b>${sub ? `<small>${esc(sub)}</small>` : ""}</span><b class="${cls}">${esc(waarde)}</b></div>`;
}

function acInstellingen(c) {
  const kamer = (k) => `<div class="keuze rij"><span class="stack"><b>${esc(t("ac.kamer_" + k))}</b><small>${esc(t("ac.deel_warmte"))}</small></span>
      <span class="ac-velden"><input type="number" min="0" max="100" step="5" inputmode="numeric" data-ac-veld="aandeel_${k}" value="${c.kamers[k].aandeel}" aria-label="${esc(t("ac.deel_warmte"))}"><span>%</span>
      <input type="checkbox" class="schakel" data-ac-veld="aan_${k}" ${c.kamers[k].aan ? "checked" : ""} aria-label="${esc(t("ac.kamer_" + k))}"></span></div>`;
  const veld = (k, label, sub, stap, eenheid) => `<div class="keuze rij"><span class="stack"><b>${esc(label)}</b>${sub ? `<small>${esc(sub)}</small>` : ""}</span>
      <span class="ac-velden"><input type="number" step="${stap}" inputmode="decimal" data-ac-veld="${k}" value="${c[k]}" aria-label="${esc(label)}"><span>${esc(eenheid)}</span></span></div>`;
  return `<section class="card" id="ac-aanpassen"><h2>${esc(t("ac.aanpassen"))}</h2>
    ${kamer("woonkamer")}${kamer("slaapkamer")}
    <p class="note">${esc(t("ac.deel_uitleg"))}</p>
    ${veld("offerte", t("ac.offerte"), t("ac.offerte_sub"), 100, "€")}
    ${veld("koel_vanaf", t("ac.koel_vanaf"), t("ac.buitentemp"), 0.5, "°C")}
    <label class="keuze rij"><span class="stack"><b>${esc(t("ac.slaap_avond"))}</b><small>${esc(t("ac.slaap_avond_sub", { t: fmtGetal(c.koel_vanaf + 1, 0) }))}</small></span>
      <input type="checkbox" class="schakel" data-ac-veld="slaap_avond" ${c.slaap_avond ? "checked" : ""}></label>
    ${veld("warm_vanaf", t("ac.warm_vanaf"), t("ac.warm_vanaf_sub"), 0.5, "°C")}
    ${veld("seer", t("ac.seer"), t("ac.seer_sub"), 0.1, "")}
    ${veld("scop", t("ac.scop"), t("ac.scop_sub"), 0.1, "")}
    ${veld("prijs_gj", t("ac.prijs_gj"), t("ac.prijs_gj_sub"), 0.01, "€/GJ")}
    ${veld("vermogen_kw", t("ac.vermogen"), t("ac.vermogen_sub"), 0.1, "kW")}
    <button type="button" class="knop vol" data-ac="bewaar">${esc(t("ac.opnieuw"))}</button>
    <p class="note">${esc(t("ac.aanpassen_noot"))}</p></section>`;
}

function aircoPagina(el) {
  el.dataset.airco = "1";
  wBreedte = Math.max(280, (el.clientWidth || 360) - 2 * 18);
  const d = acData;
  const kop = paginaKop(t("w.titel"), t("ac.titel"), t("ac.sub"));
  if (!d) {
    el.innerHTML = kop + `<p class="card leeg">${esc(t("w.laden"))}</p>`;
    laadAirco().then(() => { if (pagina && pagina.soort === "airco") aircoPagina(el); });
    return;
  }
  if (d.fout && !d.koelen && !d.verwarmen) { el.innerHTML = kop + `<p class="card leeg">${esc(d.fout)}</p>`; return; }
  const k = d.koelen, v = d.verwarmen && d.verwarmen.gemiddeld, c = d.instellingen;
  const netto = d.netto;
  let zin = "";
  if (k) zin += t(k.kosten && k.bron.net.kwh + k.bron.bat.kwh > k.bron.zon.kwh ? "ac.held_koel_avond" : "ac.held_koel_zon", { euro: acEuro0(k.kosten) }) + " ";
  if (v) zin += t("ac.held_warm", { euro: acEuro0(v.besparing) }) + " ";
  zin += d.terug_jaren ? t("ac.held_terug", { offerte: acEuro0(c.offerte), jaar: fmtGetal(d.terug_jaren, 0) }) : t("ac.held_geen_terug");
  let h = kop + `<div class="ac-knoppen"><button type="button" class="knop klein" data-ac="aanpassen" aria-expanded="${acAanpassen}">${esc(t("ac.aanpassen"))}</button></div>`;
  if (acAanpassen) h += acInstellingen(c);
  h += `<section class="card ac-held"><span class="ac-label">${esc(t("ac.per_jaar_jouw"))}</span>
      <b class="ac-groot">${netto == null ? "–" : (netto >= 0 ? "+ " : "− ") + acEuro0(netto)}</b><p>${esc(zin)}</p></section>`;
  if (k) {
    const tot = (b) => k.bron[b];
    h += `<section class="card"><h2>${esc(t("ac.koelen_maand"))}</h2><span class="kaart-rechts">${esc(t("ac.zomer", { jaar: k.jaar }))}</span>${acGrafiekMaanden(k)}
        <p class="note">${esc(t(c.slaap_avond ? "ac.koel_uitleg_avond" : "ac.koel_uitleg", { t: fmtGetal(c.koel_vanaf, 0) }))}</p></section>
      <section class="card"><h2>${esc(t("ac.wanneer"))}</h2><span class="kaart-rechts">${esc(t("ac.per_uur"))}</span><div class="ac-uur">${acGrafiekUren(k)}</div>
        <p class="note">${esc(t("ac.wanneer_uitleg"))}</p></section>
      <section class="card"><h2>${esc(t("ac.waar"))}</h2>
        ${c.kamers.woonkamer.aan ? acRij(t("ac.kamer_woonkamer"), t("ac.uren", { n: k.kamers.woon.uren }), acKwh(k.kamers.woon.kwh)) : ""}
        ${c.kamers.slaapkamer.aan ? acRij(t("ac.kamer_slaapkamer"), t("ac.uren", { n: k.kamers.slaap.uren }), acKwh(k.kamers.slaap.kwh)) : ""}
        <div class="ac-tussen"></div>
        ${acRij(t("ac.eigen_zon") + " · " + acKwh(tot("zon").kwh), t("ac.zon_sub", { p: euro(tot("zon").per_kwh || 0, 2) }), acEuro0(tot("zon").euro))}
        ${acRij(t("node.batterij") + " · " + acKwh(tot("bat").kwh), t("ac.bat_sub", { p: euro(tot("bat").per_kwh || 0, 2) }), acEuro0(tot("bat").euro))}
        ${acRij(t("node.net") + " · " + acKwh(tot("net").kwh), t("ac.net_sub", { p: euro(tot("net").per_kwh || 0, 2) }), acEuro0(tot("net").euro))}
        ${acRij(t("ac.koelen_samen"), "", acEuro0(k.kosten), "c-duur")}
        ${k.zonder_meting ? `<p class="note">${esc(t("ac.zonder_meting", { n: k.zonder_meting }))}</p>` : ""}</section>`;
  } else {
    h += `<p class="card leeg">${esc(t("ac.geen_zomer"))}</p>`;
  }
  if (d.verwarmen && d.verwarmen.jaren && d.verwarmen.jaren.length) {
    const js = d.verwarmen.jaren;
    h += `<section class="card"><h2>${esc(t("ac.verwarmen_titel"))}</h2><span class="kaart-rechts">${js[0].jaar}–${js[js.length - 1].jaar}</span><div class="ac-jaar">${acGrafiekJaren(d.verwarmen)}</div>
      <p class="note">${esc(v ? t(v.jaren ? "ac.warm_uitleg" : "ac.warm_uitleg_12", {
        woon: fmtGetal(c.kamers.woonkamer.aan ? c.kamers.woonkamer.aandeel : 0, 0), slaap: fmtGetal(c.kamers.slaapkamer.aan ? c.kamers.slaapkamer.aandeel : 0, 0),
        t: fmtGetal(c.warm_vanaf, 0), gj: fmtGetal(v.airco_gj, 1), warmte: acEuro0(v.warmte), stroom: acEuro0(v.stroom), n: v.jaren }) : t("ac.warm_geen_jaar"))}</p></section>`;
  }
  h += `<p class="note ac-voet">${esc(t("ac.voet"))}</p>`;
  el.innerHTML = h;
}

async function acBewaar(el) {
  const v = (k) => { const x = el.querySelector(`[data-ac-veld="${k}"]`); return x ? x : null; };
  const num = (k) => { const x = v(k); return x ? parseFloat(String(x.value).replace(",", ".")) : undefined; };
  const nieuw = {
    kamers: {
      woonkamer: { aan: v("aan_woonkamer").checked, aandeel: num("aandeel_woonkamer") },
      slaapkamer: { aan: v("aan_slaapkamer").checked, aandeel: num("aandeel_slaapkamer") },
    },
    slaap_avond: v("slaap_avond").checked,
  };
  for (const k of ["offerte", "koel_vanaf", "warm_vanaf", "seer", "scop", "prijs_gj", "vermogen_kw"]) {
    const x = num(k);
    if (!Number.isNaN(x) && x != null) nieuw[k] = x;
  }
  try {
    const r = await fetch("api/airco/instellingen", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(nieuw) });
    acData = await r.json(); acT = Date.now();
  } catch (e) { /* laat de oude cijfers staan */ }
  acAanpassen = false;
  aircoPagina(el);
}

document.addEventListener("click", (e) => {
  const knop = e.target.closest("[data-ac]");
  if (!knop) return;
  const a = knop.dataset.ac;
  if (a === "open") { openPagina("klimaat", "airco"); return; }
  const el = $("kl-detail");
  if (a === "aanpassen") { acAanpassen = !acAanpassen; aircoPagina(el); return; }
  if (a === "bewaar") acBewaar(el);
});
document.addEventListener("keydown", (e) => {
  const k = e.target.closest && e.target.closest('[data-ac="open"]');
  if (k && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); openPagina("klimaat", "airco"); }
});
// ‘Terug’ op de airco-pagina gaat terug naar Warmte, niet naar Verwarming
$("kl-detail").addEventListener("click", (e) => {
  if (!pagina || pagina.soort !== "airco") return;
  if (e.target.closest('[data-a="sluit"]')) { e.stopPropagation(); e.preventDefault(); openPagina("klimaat", "warmte"); }
}, true);
