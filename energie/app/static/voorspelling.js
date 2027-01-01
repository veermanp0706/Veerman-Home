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

const VS_KLEUR = { net: "var(--net)", laden: "url(#vs-streep)", levert: "var(--bat)", zon_bat: "var(--bat)", zon: "var(--zon)", zon_vol: "var(--zon)", vol: "var(--bat-licht)", rust: "var(--normaal)" };
const VS_KLEUR_CSS = {
  net: "var(--net)", levert: "var(--bat)", zon: "var(--zon)", vol: "var(--bat-licht)", rust: "var(--normaal)",
  zon_bat: "linear-gradient(180deg, var(--zon) 0 30%, var(--bat) 30% 100%)", zon_vol: "linear-gradient(180deg, var(--zon) 0 70%, var(--bat-licht) 70% 100%)",
  laden: "repeating-linear-gradient(135deg, var(--bat) 0 5px, var(--bat-licht) 5px 9px)",
};
const vsUur = (u) => String(((u % 24) + 24) % 24).padStart(2, "0") + ":00";
const vsUurEind = (u) => (u === 24 ? "24:00" : vsUur(u));
const vsKwh = (v, d = 1) => (v == null ? "–" : fmtGetal(v, d) + " kWh");

/* ---------- Assen voor grafieken (ook gebruikt door warmte.js) ---------- */

/** Nette verdeling van een as: een paar ronde getallen van lo tot hi. */
function netteTicks(lo, hi, n = 3) {
  if (!(hi > lo)) hi = lo + 1;
  const ruw = (hi - lo) / n, macht = Math.pow(10, Math.floor(Math.log10(ruw)));
  const stap = [1, 2, 2.5, 5, 10].map((f) => f * macht).find((s) => s >= ruw) || 10 * macht;
  const start = Math.floor(lo / stap + 1e-9) * stap, eind = Math.ceil(hi / stap - 1e-9) * stap;
  const ticks = [];
  for (let v = start; v <= eind + stap / 2; v += stap) ticks.push(Number((Math.round(v / stap) * stap).toFixed(10)) || 0);
  return { ticks, lo: start, hi: eind, stap };
}

/** Labels (en bij de linkeras lichte hulplijnen) van een y-as in een svg. */
function yAs(g, o) {
  // o: { ticks, lo, hi, y0 (boven), y1 (onder), x0, x1 (plotvlak), kant: "l"|"r", fmt, lijnen }
  for (const v of o.ticks) {
    const y = o.y1 - (v - o.lo) / (o.hi - o.lo) * (o.y1 - o.y0);
    if (o.lijnen !== false && o.kant !== "r") g.push(`<line x1="${o.x0}" y1="${y.toFixed(1)}" x2="${o.x1}" y2="${y.toFixed(1)}" class="as-lijn"/>`);
    const x = o.kant === "r" ? o.x1 + 4 : o.x0 - 4;
    g.push(`<text x="${x}" y="${(y + 3.2).toFixed(1)}" class="as-tekst${o.kant === "r" ? " rechts" : ""}" text-anchor="${o.kant === "r" ? "start" : "end"}">${esc(o.fmt(v))}</text>`);
  }
}
const AS_L = 44, AS_R = 30; // ruimte voor de labels links en rechts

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
  if (tab === "vandaag" || tab === "morgen") vsTimer = setTimeout(() => verversVoorspelling(true), 10 * MIN);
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
  if (!vsDag) vsDag = "morgen";
  if (vsDag === "vandaag") tekenVsVandaag(); else tekenVsBand();
  tekenVsUur();
  tekenVsBatterij();
  tekenVsBasis();
  tekenVsGisteren();
}

/* ---------- Band: het advies ---------- */

/** Tegel 'Je schema': wat het advies scheelt tegenover het schema dat nu in je logboek staat.
    Verschillen onder 5 cent (ook als het advies een fractie duurder uitkomt) heten 'even goed'. */
function schemaTegel(p) {
  const sc = schemaTekst(p.schema), v = p.besparing_vs_schema || 0;
  if (p.gelijk_aan_schema) return vsTegel(t("vs2.je_schema"), t("vs2.schema_zelfde"), t("vs2.schema_zelfde_sub", { schema: sc }));
  if (v < 0.05) return vsTegel(t("vs2.je_schema"), t("vs2.gelijk"), t("vs2.schema_even_goed", { schema: sc }));
  return vsTegel(t("vs2.je_schema"), euro2(v), t("vs2.schema_goedkoper", { schema: sc }));
}

function vsTegel(label, waarde, klein, cls = "") {
  return `<div class="tile"><span>${esc(label)}</span><b class="${cls}">${esc(waarde)}</b>${klein ? `<small>${esc(klein)}</small>` : ""}</div>`;
}

function vakRegel(nr, v) {
  const soort = v.soort === "dag" ? t("vs3.middag_of_dag", { deel: v.start < 12 ? t("vs3.ochtend") : v.start < 18 ? t("vs3.middag") : t("vs3.avond") }) : t("vs3.nacht");
  const prijs = v.gem_prijs != null ? euro(v.gem_prijs) : "–";
  const sub = t(v.soort === "dag" ? "vs3.vak_dag_uitleg" : "vs3.vak_nacht_uitleg", { prijs });
  return `<div class="vs-vak"><span class="vs-vak-nr">${nr}</span><span class="stack"><b>${esc(soort)} · ${uurT(v.start)} – ${uurT(v.eind)}</b><small>${esc(sub)}</small></span><b class="vs-vak-lim">${v.limiet}%</b></div>`;
}

function adviesDatum(p) {
  return new Date(p.dag + "T12:00:00").toLocaleDateString(locale(), { weekday: "long", day: "numeric", month: "short" }).replace(".", "");
}

function tekenVsBand() {
  const d = vsData, p = d.advies || {};
  const pil = $("vs-pil");
  const vakkenEl = $("vs-vakken");
  if (p.status === "ok" && d.morgen && p.dag === d.morgen.datum) {
    const dagX = d.morgen;
    const welke = dagX === d.morgen ? t("prijs.morgen") : t("prijs.vandaag");
    $("vs-label").textContent = t("vs3.advies_voor", { dag: adviesDatum(p) });
    const vakken = (p.advies && p.advies.vakken) || (p.advies ? [p.advies] : []);
    pil.hidden = !vakken.length;
    pil.textContent = t(vakken.length === 1 ? "vs3.n_moment" : "vs3.n_momenten", { n: vakken.length });
    $("vs-kop").hidden = vakken.length > 0;
    $("vs-kop").textContent = vakken.length ? "" : adviesKop(p);
    vakkenEl.hidden = !vakken.length;
    vakkenEl.innerHTML = vakken.map((v, i) => vakRegel(i + 1, v)).join("");
    const zon = dagX.zon_kwh, verbruik = dagX.verbruik_kwh;
    const zonWoord = zon < 2 ? t("vs2.zon_weinig") : zon < 6 ? t("vs2.zon_wat") : t("vs2.zon_veel");
    let zin = t("vs2.uitleg_basis", { dag: welke, zonwoord: zonWoord, zon: fmtGetal(zon, 1), verbruik: fmtGetal(verbruik, 1) });
    if (p.advies) zin += " " + (dagX.leeg_om ? t("vs2.uitleg_tot", { tijd: dagX.leeg_om }) : t("vs2.uitleg_hele_dag"));
    else zin += " " + t("vs2.uitleg_niet");
    if (p.extra_winst > 0) zin += " " + t("vs3.extra_ja", { bedrag: euro2(p.extra_winst) });
    else if (p.extra_afgewezen) zin += " " + t("vs3.extra_nee", { bedrag: euro2(p.extra_afgewezen), drempel: euro2(p.drempel || 0.25) });
    if (d.ai && d.ai.morgen) {
      // De AI-modus beslist morgen zelf: het advies is alleen nog ter vergelijking.
      $("vs-label").textContent = t("ai3.label", { dag: adviesDatum(p) });
      pil.hidden = false;
      pil.textContent = t("ai3.pil");
      $("vs-kop").hidden = false;
      $("vs-kop").textContent = t("ai3.kop");
      vakkenEl.hidden = !vakken.length;
      vakkenEl.innerHTML = vakken.length ? `<p class="note">${esc(t("ai3.vergelijk"))}</p>` + vakken.map((v, i) => vakRegel(i + 1, v)).join("") : "";
      $("vs-uitleg").textContent = t("vs2.uitleg_basis", { dag: welke, zonwoord: zonWoord, zon: fmtGetal(zon, 1), verbruik: fmtGetal(verbruik, 1) }) + " " + t("ai3.uitleg");
      $("vs-tegels").innerHTML =
        vsTegel(welke, euro2(dagX.kosten_rest), t("ai3.zonder_laden")) +
        vsTegel(t("ai3.advies_tegel"), euro2(p.besparing_vs_niets), t("ai3.advies_tegel_sub"));
      return;
    }
    $("vs-uitleg").textContent = zin;
    $("vs-tegels").innerHTML =
      vsTegel(welke, euro2(dagX.kosten_rest), t("vs2.verwacht")) +
      vsTegel(t("vs2.scheelt"), euro2(p.besparing_vs_niets), t("vs2.tov_niet")) +
      (p.extra_winst > 0
        ? vsTegel(t("vs3.extra_tegel"), euro2(p.extra_winst), t("vs3.na_slijtage"))
        : schemaTegel(p));
  } else {
    const m = d.morgen;
    const dagM = m ? new Date(m.datum + "T12:00:00").toLocaleDateString(locale(), { weekday: "long", day: "numeric", month: "short" }).replace(".", "") : null;
    $("vs-label").textContent = dagM ? t("vs3.advies_voor", { dag: dagM }) : t("vs3.advies_morgen");
    pil.hidden = false;
    pil.textContent = t("vs2.volgt");
    $("vs-kop").hidden = false;
    vakkenEl.hidden = true;
    $("vs-kop").textContent = t("vs2.wachten");
    $("vs-uitleg").textContent = t("vs3.wacht_uitleg");
    const soc = d.basis && d.basis.soc_middernacht;
    $("vs-tegels").innerHTML = m
      ? vsTegel(t("vs2.g_verbruik"), vsKwh(m.verbruik_kwh), t("vs2.verwacht")) +
        vsTegel(t("vs2.g_zon"), vsKwh(m.zon_kwh), t("vs2.verwacht")) +
        vsTegel(t("vs3.om_middernacht"), soc != null ? "≈ " + soc + "%" : "–", t("vs2.batterij").toLowerCase())
      : "";
  }
}

/* ---------- Band: vandaag ---------- */

function tekenVsVandaag() {
  const d = vsData, v = d.vandaag;
  const datum = new Date(v.datum + "T12:00:00").toLocaleDateString(locale(), { weekday: "long", day: "numeric", month: "short" }).replace(".", "");
  $("vv-label").textContent = t("vs3.vandaag_datum", { dag: datum });
  $("vv-pil").textContent = t("vs3.live_om", { tijd: new Date().toLocaleTimeString(locale(), { hour: "2-digit", minute: "2-digit" }) });
  $("vv-kop").textContent = v.soc_nu != null ? t("vs3.batterij_pct", { pct: v.soc_nu }) : "–";
  const opReserve = v.soc_nu != null && v.soc_nu <= d.reserve + 2;
  $("vv-leeg").textContent = opReserve ? t("vs3.op_reserve") : v.leeg_om ? t("vs3.leeg_rond", { tijd: v.leeg_om }) : t("vs3.niet_leeg");
  const vakken = v.vakken || [];
  const el = $("vv-vakken");
  el.hidden = !vakken.length;
  el.innerHTML = vakken.map((x, i) => {
    const soort = x.soort === "dag" ? (x.start < 12 ? t("vs3.ochtend") : x.start < 18 ? t("vs3.middag") : t("vs3.avond")) : t("vs3.nacht");
    const sub = x.status === "nog" ? t("vs3.vak_nog", { prijs: x.gem_prijs != null ? euro(x.gem_prijs) : "–" })
      : x.geladen ? t("vs3.vak_geladen", { pct: x.soc_eind != null ? Math.round(x.soc_eind) : x.limiet })
      : t("vs3.vak_niet_geladen");
    const st = { klaar: t("vs3.st_klaar"), bezig: t("vs3.st_bezig"), nog: t("vs3.st_nog") }[x.status];
    return `<div class="vs-vak ${x.status}"><span class="vs-vak-nr">${i + 1}</span><span class="stack"><b>${esc(soort)} · ${uurT(x.start)} – ${uurT(x.eind)} ${esc(t("vs3.tot"))} ${x.limiet}%</b><small>${esc(sub)}</small></span><span class="vs-vak-status ${x.status}">${esc(st)}</span></div>`;
  }).join("");
  let zin;
  if (!vakken.length) zin = t("vs3.vv_geen_laden");
  else if (vakken.some((x) => x.status !== "nog" && !x.geladen)) zin = t("vs3.vv_niet_gevolgd");
  else zin = t("vs3.vv_volgt");
  if (opReserve) zin += " " + t("vs3.vv_reserve");
  else if (v.leeg_om) zin += " " + t("vs3.vv_leeg", { tijd: v.leeg_om });
  $("vv-uitleg").textContent = zin;
  const nu = v.uren.find((u) => u.uur === d.nu);
  $("vv-tegels").innerHTML =
    vsTegel(t("vs3.tot_nu"), euro2(v.kosten_tot_nu || 0), t("vs3.betaald")) +
    vsTegel(t("vs3.rest"), euro2(v.kosten_rest), t("vs2.verwacht")) +
    vsTegel(t("vs2.nu"), nu && nu.allin != null ? euro(nu.allin) : "–", t("vs2.per_kwh"));
}

/* ---------- Uur voor uur ---------- */

function vsDagData() {
  return vsData && (vsDag === "morgen" ? vsData.morgen || vsData.vandaag : vsData.vandaag);
}

function tekenVsUur() {
  const d = vsData, dag = vsDagData();
  const datum = new Date(dag.datum + "T12:00:00");
  $("vs-uur-dag").textContent = datum.toLocaleDateString(locale(), { weekday: "long", day: "numeric", month: "short" });
  const uren = dag.uren, n = 24, W = Math.max(300, Math.round($("vs-grafiek").clientWidth || 320));
  const X0 = AS_L, X1 = W - 6, bw = (X1 - X0) / n, H = 392;
  const g = [];
  g.push(`<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;display:block" aria-hidden="true">`);
  const col = (u) => parseInt(u.uur, 10);
  const xv = (u) => X0 + col(u) * bw;
  const rij = (y, titel, eenheid) => g.push(`<text x="0" y="${y}" class="vs-rijlabel"><tspan class="vs-rijtitel">${esc(titel)}</tspan> ${esc(eenheid)}</text>`);
  // laadblokken over alle rijen, genummerd
  const blokken = [];
  for (const u of uren) {
    if (!u.laden) continue;
    const laatste = blokken[blokken.length - 1];
    if (laatste && laatste.eind === col(u)) laatste.eind++;
    else blokken.push({ start: col(u), eind: col(u) + 1 });
  }
  for (const bl of blokken) g.push(`<rect x="${(X0 + bl.start * bw).toFixed(1)}" y="16" width="${((bl.eind - bl.start) * bw).toFixed(1)}" height="${H - 34}" rx="3" class="vs-laadvlak"/>`);
  if (vsGekozen != null && uren[vsGekozen]) g.push(`<rect x="${xv(uren[vsGekozen]).toFixed(1)}" y="16" width="${bw.toFixed(1)}" height="${H - 34}" rx="3" class="vs-gekozen"/>`);
  // rij 1: prijs (€ per kWh), vanaf 0
  rij(10, t("vs2.r_prijs"), t("vs3.eenheid_prijs"));
  const prijzen = uren.map((u) => u.allin).filter((x) => x != null);
  const pa = netteTicks(Math.min(0, ...prijzen), Math.max(0.1, ...prijzen), 3);
  const top = 22, onder = 108;
  const yp = (v) => onder - (v - pa.lo) / (pa.hi - pa.lo) * (onder - top);
  if (prijzen.length) yAs(g, { ...pa, y0: top, y1: onder, x0: X0, x1: X1, fmt: (v) => fmtGetal(v, 2) });
  if (!prijzen.length) g.push(`<text x="${((X0 + X1) / 2).toFixed(0)}" y="${(top + onder) / 2 + 4}" class="vs-prijs-wacht" text-anchor="middle">${esc(t("vs3.prijzen_volgen"))}</text>`);
  // kleur loopt door van koel (goedkoopste uur) naar warm (duurste uur)
  const pmin = Math.min(...prijzen), pmax = Math.max(...prijzen);
  const KLEUREN = [[21, 151, 176], [120, 170, 160], [232, 162, 0], [255, 122, 26], [224, 69, 123]];
  const prijsKleur = (v) => {
    const f = pmax - pmin < 0.01 ? 0.5 : (v - pmin) / (pmax - pmin), i = Math.min(KLEUREN.length - 2, Math.floor(f * (KLEUREN.length - 1)));
    const r = f * (KLEUREN.length - 1) - i, a = KLEUREN[i], b = KLEUREN[i + 1];
    return `rgb(${a.map((c, k) => Math.round(c + (b[k] - c) * r)).join(",")})`;
  };
  if (prijzen.length) g.unshift('<defs><linearGradient id="vs-glans" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".45"/><stop offset=".5" stop-color="#fff" stop-opacity="0"/></linearGradient></defs>');
  for (const u of uren) {
    if (u.allin == null) continue;
    const y = yp(u.allin), y0 = yp(0);
    const rx = (xv(u) + 1.3).toFixed(1), ry = Math.min(y, y0).toFixed(1), rw = (bw - 2.6).toFixed(1), rh = Math.max(1.5, Math.abs(y0 - y)).toFixed(1);
    g.push(`<rect x="${rx}" y="${ry}" width="${rw}" height="${rh}" rx="2" class="vs-p ${u.niveau || "normaal"}${u.bron === "gemeten" ? " voorbij" : ""}" style="fill:${prijsKleur(u.allin)}"/>`);
    g.push(`<rect x="${rx}" y="${ry}" width="${rw}" height="${rh}" rx="2" fill="url(#vs-glans)" pointer-events="none"${u.bron === "gemeten" ? ' opacity=".4"' : ""}/>`);
  }
  // rij 2: verbruik en zon (kWh per uur): doorgetrokken = gemeten, stippel = verwacht
  const y0 = 146, y1 = 248;
  rij(y0 - 12, t("vs3.r_verbruik_zon"), t("vs3.eenheid_kwh"));
  const alle = uren.flatMap((u) => [u.verbruik, u.zon, u.verbruik_v, u.zon_v]).filter((x) => x != null);
  const ea = netteTicks(0, Math.max(0.4, ...alle), 2);
  yAs(g, { ...ea, y0, y1, x0: X0, x1: X1, fmt: (v) => fmtGetal(v, ea.stap < 0.1 ? 2 : 1) });
  const pt = (u, v) => `${(xv(u) + bw / 2).toFixed(1)},${(y1 - (v - ea.lo) / (ea.hi - ea.lo) * (y1 - y0)).toFixed(1)}`;
  const gem = uren.filter((u) => u.bron === "gemeten");
  const verw = uren.filter((u) => u.bron !== "gemeten");
  // verwachting: voor voorbije uren de toenmalige verwachting, daarna de verwachting
  const zonV = uren.map((u) => ({ u, v: u.bron === "gemeten" ? u.zon_v : u.zon })).filter((x) => x.v != null);
  const verbrV = uren.map((u) => ({ u, v: u.bron === "gemeten" ? u.verbruik_v : u.verbruik })).filter((x) => x.v != null);
  if (zonV.some((x) => x.v > 0.01)) {
    const z = zonV.map((x) => pt(x.u, x.v)).join(" ");
    g.push(`<polygon points="${(xv(zonV[0].u) + bw / 2).toFixed(1)},${y1} ${z} ${(xv(zonV[zonV.length - 1].u) + bw / 2).toFixed(1)},${y1}" class="vs-zonvlak"/>`);
    g.push(`<polyline points="${z}" class="vs-zonlijn verwacht"/>`);
  }
  if (verbrV.length > 1) g.push(`<polyline points="${verbrV.map((x) => pt(x.u, x.v)).join(" ")}" class="vs-verbruik verwacht"/>`);
  const gz = gem.filter((u) => u.zon != null), gv = gem.filter((u) => u.verbruik != null);
  if (gz.length > 1 && gz.some((u) => u.zon > 0.01)) g.push(`<polyline points="${gz.map((u) => pt(u, u.zon)).join(" ")}" class="vs-zonlijn"/>`);
  if (gv.length > 1) g.push(`<polyline points="${gv.map((u) => pt(u, u.verbruik)).join(" ")}" class="vs-verbruik"/>`);
  // rij 3: batterij (%)
  const y3 = 286, y4 = 360;
  rij(y3 - 12, t("vs2.r_batterij"), t("vs3.eenheid_soc"));
  yAs(g, { ticks: [0, 50, 100], lo: 0, hi: 100, y0: y3, y1: y4, x0: X0, x1: X1, fmt: (v) => v + "%" });
  const ry = y4 - (d.reserve / 100) * (y4 - y3);
  g.push(`<line x1="${X0}" y1="${ry.toFixed(1)}" x2="${X1}" y2="${ry.toFixed(1)}" class="vs-reserve"/>`);
  g.push(`<text x="${X1}" y="${(ry - 3).toFixed(1)}" class="vs-schaal" text-anchor="end">${esc(t("vs2.reserve"))}</text>`);
  const soc = uren.filter((u) => u.soc != null).map((u) => `${(xv(u) + bw).toFixed(1)},${(y4 - (u.soc / 100) * (y4 - y3)).toFixed(1)}`);
  if (soc.length > 1) {
    const eerste = uren.find((u) => u.soc != null);
    g.push(`<polygon points="${(xv(eerste) + bw).toFixed(1)},${y4} ${soc.join(" ")} ${soc[soc.length - 1].split(",")[0]},${y4}" class="vs-socvlak"/>`);
    g.push(`<polyline points="${soc.join(" ")}" class="vs-soclijn"/>`);
  }
  // nummers zoals in de band: de laadmomenten van vandaag of van het advies voor morgen
  const vk = vsDag === "vandaag" ? (d.vandaag.vakken || []) : (((d.advies || {}).advies || {}).vakken || []);
  blokken.forEach((bl, i) => {
    const nr = vk.length ? vk.findIndex((x) => x.start === bl.start) + 1 : (verw.length ? i + 1 : 0);
    if (!nr) return;
    const x = X0 + (bl.start + bl.eind) / 2 * bw;
    g.push(`<circle cx="${x.toFixed(1)}" cy="${y3 - 3}" r="8" class="vs-vak-bol"/><text x="${x.toFixed(1)}" y="${y3 + 0.5}" class="vs-vak-bol-t" text-anchor="middle">${nr}</text>`);
  });
  // nu-lijn
  if (vsDag === "vandaag" && d.nu) {
    const x = X0 + parseInt(d.nu, 10) * bw;
    g.push(`<line x1="${x.toFixed(1)}" y1="16" x2="${x.toFixed(1)}" y2="${H - 18}" class="vs-nu"/><text x="${x.toFixed(1)}" y="10" class="vs-nu-t" text-anchor="middle">${esc(t("weer.nu").toLowerCase())}</text>`);
    // kloppend stipje boven op de prijs van dit uur
    const un = uren.find((u) => u.allin != null && Math.abs(xv(u) - x) < bw / 2);
    if (un) {
      const cx = (x + bw / 2).toFixed(1), cy = yp(un.allin).toFixed(1);
      const rustig = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      if (!rustig) g.push(`<circle cx="${cx}" cy="${cy}" r="5" class="vs-puls"><animate attributeName="r" values="5;16" dur="1.6s" repeatCount="indefinite"/><animate attributeName="opacity" values=".9;0" dur="1.6s" repeatCount="indefinite"/></circle>`);
      g.push(`<circle cx="${cx}" cy="${cy}" r="5.5" class="vs-puls-stip"/>`);
    }
  }
  for (const h of [0, 6, 12, 18, 24]) g.push(`<text x="${(X0 + h * bw).toFixed(1)}" y="${H - 3}" class="as-tekst" text-anchor="${h === 24 ? "end" : "middle"}">${String(h).padStart(2, "0")}</text>`);
  // tikvlakken
  uren.forEach((u, i) => g.push(`<rect x="${xv(u).toFixed(1)}" y="0" width="${bw.toFixed(1)}" height="${H - 16}" class="vs-tik" data-i="${i}"/>`));
  g.push("</svg>");
  const el = $("vs-grafiek");
  el.innerHTML = g.join("");
  el.setAttribute("aria-label", t("vs2.grafiek_aria", { dag: $("vs-uur-dag").textContent }));
  // legenda en zin over hoe goed het tot nu klopte
  const lijn = (cls, tekst) => `<span><svg width="18" height="6" aria-hidden="true"><line x1="0" y1="3" x2="18" y2="3" class="${cls}"/></svg>${esc(tekst)}</span>`;
  const blok = (cls, tekst) => `<span><i class="sw ${cls}"></i>${esc(tekst)}</span>`;
  const metGemeten = gem.length > 0;
  $("vs-legenda").innerHTML = blok("goedkoop", niveau("goedkoop")) + blok("normaal", niveau("normaal")) + blok("duur", niveau("duur"))
    + (metGemeten ? lijn("vs-verbruik", t("vs3.verbruik_gemeten")) : "") + lijn("vs-verbruik verwacht", t("vs3.verbruik_verwacht"))
    + (metGemeten ? lijn("vs-zonlijn", t("vs3.zon_gemeten")) : "") + lijn("vs-zonlijn verwacht", t("vs3.zon_verwacht"))
    + lijn("vs-soclijn", t("vs2.batterij")) + (blokken.length ? blok("laad", t("vs3.laden_net")) : "");
  const tn = dag.tot_nu;
  const pct = (v) => (v > 0 ? "+" : "") + v + "%";
  $("vs-uur-noot").textContent = metGemeten
    ? t("vs3.noot_vandaag") + (tn && tn.verbruik_pct != null ? " " + t(tn.zon_pct != null ? "vs3.noot_ernaast_zon" : "vs3.noot_ernaast", { v: pct(tn.verbruik_pct), z: tn.zon_pct != null ? pct(tn.zon_pct) : "" }) : "")
    : dag.bekend === false ? t("vs3.noot_schema") : t("vs3.noot_morgen");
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
  else if (u.actie === "zon" || u.actie === "zon_bat" || u.actie === "zon_vol") zin = t("vs2.p_" + u.actie);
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
  if ((tab === "vandaag" || tab === "morgen") && vsData && vsData.vandaag && Math.abs(b - vsBreedte) > 8) { vsBreedte = b; tekenVsUur(); }
});
$("vs-pop").addEventListener("click", () => { vsGekozen = null; tekenVsUur(); });

/* ---------- Zo gaat de batterij ---------- */

function tekenVsBatterij() {
  const dag = vsDagData();
  const vandaag = vsDag === "vandaag";
  $("vs-bat-titel").textContent = t(vandaag ? "vs3.zo_rest" : "vs2.zo_morgen");
  const nuU = vandaag ? parseInt(vsData.nu, 10) + new Date().getMinutes() / 60 : null;
  const alle = dag.segmenten || [];
  const seg = vandaag ? alle.filter((s) => s.eind > nuU) : alle;
  $("vs-bat").hidden = !seg.length;
  $("vs-balk").innerHTML = alle.map((s) =>
    `<i style="left:${(s.start / 24 * 100).toFixed(2)}%;width:${((s.eind - s.start) / 24 * 100).toFixed(2)}%;background:${VS_KLEUR_CSS[s.actie] || "var(--normaal)"}${vandaag && s.eind <= nuU ? ";opacity:.35" : ""}"></i>`).join("")
    + (vandaag ? `<b class="vs-balk-nu" style="left:${(nuU / 24 * 100).toFixed(2)}%"></b>` : "");
  const tekst = (s) => s.actie === "laden" ? t("vs2.s_laden", { kwh: fmtGetal(s.kwh, 1) }) : t("vs2.s_" + s.actie, { reserve: vsData.reserve });
  $("vs-bat-rijen").innerHTML = seg.map((s) => `<div class="vs-seg"><i style="background:${VS_KLEUR_CSS[s.actie] || "var(--normaal)"}"></i>
      <b>${vandaag && s.start < nuU ? esc(t("vs3.nu_kort")) : vsUur(s.start)} – ${vsUurEind(s.eind)}</b><span>${esc(tekst(s))}</span></div>`).join("");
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
  const datum = new Date(b.dag + "T12:00:00").toLocaleDateString(locale(), { day: "numeric", month: "short" }).replace(".", "");
  const zon = b.zon || [];
  const mw = Math.max(260, Math.round(($("vs-basis-rijen").clientWidth || 300) - 8)), mx0 = AS_L, mx1 = mw - 4, my0 = 8, my1 = 92;
  const ma = netteTicks(0, Math.max(0.3, ...b.profiel, ...zon, ...b.voorbeelden.flatMap((v) => v.uren.filter((x) => x != null))), 2);
  const px = (i) => mx0 + (i + 0.5) * (mx1 - mx0) / 24, py = (v) => my1 - v / ma.hi * (my1 - my0);
  const lijn = (vals) => vals.map((v, i) => (v == null ? null : `${px(i).toFixed(1)},${py(v).toFixed(1)}`)).filter(Boolean).join(" ");
  const mg = [];
  yAs(mg, { ...ma, y0: my0, y1: my1, x0: mx0, x1: mx1, fmt: (v) => fmtGetal(v, ma.stap < 0.1 ? 2 : 1) });
  mg.push(`<text x="0" y="6" class="as-eenheid">kWh</text>`);
  if (zon.some((z) => z > 0.01)) mg.push(`<polygon points="${px(0).toFixed(1)},${my1} ${lijn(zon)} ${px(23).toFixed(1)},${my1}" class="vs-zonvlak"/><polyline points="${lijn(zon)}" class="vs-zonlijn"/>`);
  for (const h of [0, 6, 12, 18, 24]) mg.push(`<text x="${(mx0 + h * (mx1 - mx0) / 24).toFixed(1)}" y="108" class="as-tekst" text-anchor="${h === 24 ? "end" : "middle"}">${String(h).padStart(2, "0")}</text>`);
  const mini = `<svg viewBox="0 0 ${mw} 112" class="vs-mini" role="img" aria-label="${esc(t("vs3.mini_aria"))}">${mg.join("")}${b.voorbeelden.map((v) => `<polyline points="${lijn(v.uren)}" class="vs-mini-dag"/>`).join("")}<polyline points="${lijn(b.profiel)}" class="vs-mini-gem"/></svg>`
    + `<div class="legend wrap"><span><i class="lijn-sw c-bg-inkt"></i>${esc(t("vs3.l_verwacht"))}</span><span><i class="lijn-sw vs-l-dag"></i>${esc(t("vs3.l_eerder"))}</span>${zon.some((z) => z > 0.01) ? `<span><i class="sw vs-l-zon"></i>${esc(t("vs3.l_zon"))}</span>` : ""}</div>`;
  const w = b.weging || {};
  const vak = (x, tekst) => `<div class="vs-weeg"><b>${x}</b><span>${esc(tekst)}</span></div>`;
  const weging = w.dagen ? `<div class="vs-weging">${vak("× 3", t("vs3.w_weekdag", { dag: wd, n: w.weekdag }))}${vak("× 2", t("vs3.w_recent", { n: w.recent }))}${vak("× 1", t(w.vorig_jaar ? "vs3.w_vorig_jaar" : "vs3.w_vorig_jaar_geen", { datum, n: w.vorig_jaar }))}</div>` : "";
  const prijsTekst = b.prijzen_sinds ? t("vs2.b_prijzen", { tijd: b.prijzen_sinds })
    : b.prijzen_bekend ? t(b.prijzen_dag === "morgen" ? "vs2.b_prijzen_morgen" : "vs2.b_prijzen_vandaag") : t("vs2.b_prijzen_niet");
  const soc = b.soc_middernacht;
  $("vs-basis-rijen").innerHTML = mini +
    rij(vsIcoon("huis", "var(--inkt)"), t("vs2.b_verbruik", { kwh: fmtGetal(b.verbruik_kwh, 1) }),
      w.dagen ? t("vs3.b_verbruik_u", { n: w.dagen }) : t("vs2.b_verbruik_u2")) + weging +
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
  $("vs-gisteren-dag").textContent = new Date(g.dag + "T12:00:00").toLocaleDateString(locale(), { weekday: "long", day: "numeric", month: "short" }).replace(".", "");
  let html = "";
  // bovenaan: wat het laden van het net opleverde
  const opbrengst = g.schema_vs_niets;
  if (opbrengst != null) {
    const goed = opbrengst >= 0;
    const sub = g.achteraf == null ? "" : Math.abs(g.achteraf) < 0.01 ? t("vs3.g_zelfde_als_advies")
      : g.achteraf > 0 ? t("vs3.g_advies_beter", { bedrag: euro2(g.achteraf) }) : t("vs3.g_schema_beter", { bedrag: euro2(-g.achteraf) });
    html += `<div class="vs-gist-kop ${goed ? "goed" : "slecht"}"><span class="vs-gist-vink" aria-hidden="true">${goed ? "✓" : "!"}</span>
      <div class="stack"><span class="vs-gist-label">${esc(t(g.modus === "ai" ? "vs3.g_ai" : "vs3.g_je_schema"))}</span>
      <b class="vs-gist-bedrag">${esc(goed ? t("vs3.g_bespaard", { bedrag: euro2(opbrengst) }) : t("vs3.g_kostte", { bedrag: euro2(-opbrengst) }))}</b>
      <span class="note">${esc(t("vs3.g_tov_niet") + (sub ? " · " + sub : ""))}</span></div></div>`;
  }
  const r = Object.fromEntries((g.rijen || []).map((x) => [x.wat, x]));
  const balkVak = (x, titel, kleur, schaal) => {
    const pct = x.echt && x.verwacht ? Math.round((x.echt - x.verwacht) / x.verwacht * 100) : null;
    const oordeel = pct == null ? "" : pct === 0 ? t("vs3.g_precies") : t(pct > 0 ? "vs3.g_meer" : "vs3.g_minder", { pct: Math.abs(pct) });
    const b = (v, op) => `<i class="vs-gbalk" style="width:${Math.min(100, v / schaal * 100).toFixed(0)}%;background:${kleur};opacity:${op}"></i>`;
    return `<div class="vs-gvak"><div class="row"><b>${esc(titel)}</b><span class="vs-oordeel ${x.klopte ? "c-bat" : "c-duur"}">${esc(oordeel)}</span></div>
      <div class="vs-gbalken"><span class="note">${esc(t("vs2.g_verwacht"))}</span><span class="vs-gspoor">${b(x.verwacht, 0.4)}</span><span>${esc(vsKwh(x.verwacht))}</span>
      <span class="note">${esc(t("vs2.g_echt"))}</span><span class="vs-gspoor">${b(x.echt, 1)}</span><b>${esc(vsKwh(x.echt))}</b></div></div>`;
  };
  if (r.verbruik || r.zon) {
    const schaal = Math.max(...[r.verbruik, r.zon].filter(Boolean).flatMap((x) => [x.verwacht || 0, x.echt || 0]), 1);
    html += (r.verbruik ? balkVak(r.verbruik, t("vs2.g_verbruik"), "var(--inkt)", Math.max(r.verbruik.verwacht, r.verbruik.echt) * 1.05) : "")
      + (r.zon ? balkVak(r.zon, t("vs2.g_zon"), "var(--zon)", Math.max(r.zon.verwacht, r.zon.echt, 0.5) * 1.05) : "");
    void schaal;
  }
  if (r.leeg) {
    const min = (x) => (x ? parseInt(x.slice(0, 2), 10) * 60 + parseInt(x.slice(3, 5), 10) : null);
    const a = min(r.leeg.verwacht), e = min(r.leeg.echt);
    let tekst;
    if (a != null && e != null) tekst = Math.abs(e - a) < 10 ? t("vs3.g_leeg_precies") : t(e < a ? "vs3.g_leeg_eerder" : "vs3.g_leeg_later", { min: Math.abs(e - a) });
    else tekst = "";
    const lo = Math.min(...[a, e].filter((x) => x != null), 17 * 60) - 60, hi = Math.max(...[a, e].filter((x) => x != null), 21 * 60) + 60;
    const pos = (m) => ((m - lo) / (hi - lo) * 100).toFixed(1);
    const ticks = []; for (let h = Math.ceil(lo / 120) * 2; h * 60 <= hi; h += 2) ticks.push(h);
    html += `<div class="vs-gvak"><div class="row"><b>${esc(t("vs2.g_leeg"))}</b><span class="vs-oordeel ${r.leeg.klopte ? "c-bat" : "c-duur"}">${esc(tekst)}</span></div>
      <div class="vs-tijdlijn">${a != null && e != null ? `<i class="vs-tl-band" style="left:${pos(Math.min(a, e))}%;width:${(pos(Math.max(a, e)) - pos(Math.min(a, e))).toFixed(1)}%"></i>` : ""}
        ${a != null ? `<i class="vs-tl-verwacht" style="left:${pos(a)}%"></i>` : ""}${e != null ? `<i class="vs-tl-echt" style="left:${pos(e)}%"></i>` : ""}
        ${ticks.map((h) => `<span style="left:${pos(h * 60)}%">${String(h).padStart(2, "0")}:00</span>`).join("")}</div>
      <div class="vs-tl-leg"><span><i class="vs-tl-echt klein"></i>${esc(t("vs2.g_echt"))} <b>${esc(r.leeg.echt || t("vs2.g_niet_leeg"))}</b></span><span class="note"><i class="vs-tl-verwacht klein"></i>${esc(t("vs2.g_verwacht"))} ${esc(r.leeg.verwacht || t("vs2.g_niet_leeg"))}</span></div></div>`;
  }
  if (!g.rijen || !g.rijen.length) {
    html += `<p class="vs-gist-los">${esc(t("vs2.g_alleen", { verbruik: fmtGetal(g.verbruik, 1), zon: fmtGetal(g.zon, 1) }))}</p><p class="note">${esc(t("vs2.g_vanaf_morgen"))}</p>`;
  }
  const tr = g.trend;
  if (tr && tr.dagen >= 2) {
    const cel = (label, waarde, sub) => `<div class="stack"><span class="note">${esc(label)}</span><b class="vs-trend-w">${esc(waarde)}</b><span class="note">${esc(sub)}</span></div>`;
    html += `<div class="vs-trend">${cel(t("vs2.g_verbruik"), tr.verbruik_pct != null ? "± " + tr.verbruik_pct + "%" : "–", t("vs3.g_gem_ernaast", { n: tr.dagen }))}${cel(t("vs2.g_zon"), tr.zon_pct != null ? "± " + tr.zon_pct + "%" : "–", t("vs3.g_gem_ernaast", { n: tr.dagen }))}${cel(t("vs3.g_laden"), tr.bespaard != null ? euro2(tr.bespaard) : "–", t("vs3.g_bespaard_n", { n: tr.dagen }))}</div>`;
  }
  $("vs-gisteren-inhoud").innerHTML = html;
}

