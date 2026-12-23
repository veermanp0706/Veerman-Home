/* Tab Inzicht: deze week, batterijopbrengst, sluipverbruik, warmte en de Rekenhulpen (ontwerp 16 en 17). */

let izBat = null, izSluip = null, izExtra = null, izWeek = null, izWarmte = null, izT = 0, ovPagina = null;
const izEuro0 = (v) => "€ " + fmtGetal(Math.round(Math.abs(v || 0)), 0);
// met teken: − € 10 bij een negatief bedrag (izEuro0 laat het teken weg, voor bedragen die altijd positief bedoeld zijn)
const izEuroT = (v, plus = false) => (Math.round(v || 0) < 0 ? "− " : plus && Math.round(v || 0) > 0 ? "+ " : "") + izEuro0(v);
const izMaand = (iso, lang = false) => new Date(iso + "T12:00:00").toLocaleDateString(locale(), lang ? { month: "short", year: "numeric" } : { month: "short" }).replace(".", "");
const izDag = (iso) => new Date(iso + "T12:00:00").toLocaleDateString(locale(), { day: "numeric", month: "short" }).replace(".", "");

async function laadInzicht(vers = false) {
  if (!vers && izBat && Date.now() - izT < 10 * 60 * 1000) return;
  try {
    [izBat, izSluip, izWeek, izWarmte] = await Promise.all([haal("api/inzicht/batterij"), haal("api/inzicht/sluip"),
      haal("api/inzicht/week").catch(() => null), haal("api/inzicht/warmte").catch(() => null)]);
    izT = Date.now();
  } catch (e) { /* volgende keer */ }
  tekenInzicht();
}

/* ---------- Kaarten op Overzicht ---------- */

function inzichtGetoond() {
  if (ovPagina) sluitOvPagina();
  laadInzicht();
  tekenReken();
  if (!acData && typeof laadAirco === "function") laadAirco().then(tekenReken);
  if (!izExtra) haal("api/rekenhulp/batterij").then((d) => { izExtra = d; tekenReken(); }).catch(() => {});
  if (!vergelijking) laadVergelijking().then(tekenReken);
}

const izTegel = (label, groot, klein, pil = "", pilKlasse = "", grootKlasse = "", tel = "") =>
  `<span class="iz-label">${esc(label)}</span><b class="iz-groot ${grootKlasse}"${tel}>${esc(groot)}</b>`
  + (klein ? `<span class="iz-klein">${esc(klein)}</span>` : "") + (pil ? `<span class="iz-pil ${pilKlasse}">${esc(pil)}</span>` : "");

const izTel = (v, dec, voor, na) => ` data-tel="${v}" data-dec="${dec}" data-voor="${esc(voor)}" data-na="${esc(na)}"`;
const izEuroVoor = (v, plus) => (Math.round(v || 0) < 0 ? "− " : plus && Math.round(v || 0) > 0 ? "+ " : "") + "€ ";

function tekenInzicht() {
  const ob = $("ov-opbr"), sl = $("ov-sluip");
  const b = izBat;
  if (b && b.status === "ok") {
    ob.hidden = false;
    ob.setAttribute("aria-label", t("iz.bat_aria", { euro: izEuroT(b.opbrengst) }));
    const pil = b.terug_jaren ? t("iz.terug_in", { jaar: fmtGetal(b.terug_jaren, 0) }) : t("iz.van_prijs", { pct: fmtGetal(Math.max(0, b.procent || 0), 1), prijs: izEuro0(b.prijs) });
    ob.innerHTML = izTegel(t("iz.t_bat"), izEuroT(b.opbrengst), t("iz.sinds", { datum: izMaand(b.sinds, true) }), pil, b.opbrengst < 0 ? "slecht" : "", b.opbrengst < 0 ? "c-net" : "c-bat", izTel(Math.round(Math.abs(b.opbrengst)), 0, izEuroVoor(b.opbrengst), ""));
  } else ob.hidden = true;
  const s = izSluip;
  if (s && s.status === "ok") {
    sl.hidden = false;
    sl.setAttribute("aria-label", t("iz.sluip_aria", { w: s.w, euro: izEuro0(s.euro_jaar) }));
    const trend = s.trend && Math.abs(s.trend) >= 15 && s.sinds
      ? (s.trend > 0 ? "+ " : "− ") + Math.abs(s.trend) + " W " + t("iz.sinds_kort", { datum: izDag(s.sinds) }) : "";
    sl.innerHTML = izTegel(t("iz.sluip_titel"), s.w + " W", t("iz.t_sluip", { euro: izEuro0(s.euro_jaar) }), trend, s.trend > 0 ? "slecht" : "", "", izTel(s.w, 0, "", " W"));
  } else sl.hidden = true;
  $("iz-s-stroom").hidden = ob.hidden && sl.hidden;
  if (tab === "inzicht") { telOp(ob); telOp(sl); }
  tekenWeek();
  tekenWarmteTegels();
  if (ovPagina) tekenOvPagina();
}

function tekenWeek() {
  const el = $("iz-week"), w = izWeek;
  if (!w || !w.heeft_data) { el.hidden = true; return; }
  el.hidden = false;
  el.classList.add("iz-week");
  const rij = (titel, sub, waarde) => `<div class="ac-rij"><span><b>${esc(titel)}</b>${sub ? `<small>${esc(sub)}</small>` : ""}</span><b>${esc(waarde)}</b></div>`;
  let vgl = "";
  if (w.vorige != null) {
    const v = w.kosten - w.vorige;
    vgl = Math.abs(v) < 0.5 ? t("iz.w_gelijk") : t(v < 0 ? "iz.w_minder" : "iz.w_meer", { euro: euro(Math.abs(v), 2) });
  }
  const dag = w.duurste ? new Date(w.duurste + "T12:00:00").toLocaleDateString(locale(), { weekday: "long" }) : "";
  el.innerHTML = `<div class="row"><h2>${esc(t("iz.deze_week"))}</h2><span class="kaart-rechts">${esc(t("iz.w_periode", { van: izDag(w.van), tot: izDag(w.tot) }))}</span></div>
    ${rij(t("tab.stroom"), vgl, euro(w.kosten, 2))}
    ${w.batterij != null ? rij(t("iz.w_bat"), "", izEuroT(w.batterij)) : ""}
    ${w.zon_kwh ? rij(t("node.zon"), "", fmtGetal(w.zon_kwh, 1) + " kWh") : ""}
    ${w.warmte ? rij(t("iz.warmte"), fmtGetal(w.warmte.gj, 3) + " GJ", euro(w.warmte.euro, 2)) : ""}
    ${dag && w.dagen > 1 ? rij(t("iz.w_duurste"), "", dag) : ""}
    <p class="note">${esc(t("iz.w_noot"))}</p>`;
}

function tekenWarmteTegels() {
  const d = izWarmte, st = $("iz-stook"), tr = $("iz-tarief");
  st.hidden = tr.hidden = true;
  if (d && d.status === "ok") {
    const s = d.stookjaar;
    if (s && s.dagen >= 7) {
      st.hidden = false;
      let klein = t("iz.stook_sinds", { datum: izDag(s.van) }), pil = "", kl = "";
      if (s.verschil_pct != null) {
        const p = s.verschil_pct;
        klein = Math.abs(p) < 3 ? t("iz.stook_gelijk") : t(p < 0 ? "iz.stook_minder" : "iz.stook_meer", { pct: Math.abs(p) });
        pil = Math.abs(p) < 3 ? t("iz.stook_p_gelijk") : t(p < 0 ? "iz.stook_p_zuinig" : "iz.stook_p_meer");
        kl = p >= 3 ? "warm" : "";
      }
      st.innerHTML = izTegel(t("iz.stook"), fmtGetal(s.gj, 3) + " GJ", klein, pil, kl, "", izTel(s.gj, 3, "", " GJ"));
    }
    const n = d.nieuw_tarief;
    if (n) {
      tr.hidden = false;
      const jaar = n.vanaf.slice(0, 4);
      tr.innerHTML = izTegel(t("iz.tarief", { jaar }), izEuroT(n.extra_jaar, true), t("iz.tarief_sub"), t("iz.tarief_pil", { pct: fmtGetal(n.pct_gj, 0) }), "warm", n.extra_jaar > 0 ? "c-net" : "c-bat", izTel(Math.abs(n.extra_jaar), 0, izEuroVoor(n.extra_jaar, true), ""));
    }
  }
  if (tab === "inzicht") { telOp(st); telOp(tr); }
  const leeg = st.hidden && tr.hidden;
  $("iz-s-warmte").hidden = $("iz-t-warmte").hidden = leeg;
}

function tekenReken() {
  const ac = typeof acData !== "undefined" ? acData : null, ex = izExtra, v = vergelijking;
  const acW = ac && ac.netto != null ? (ac.netto >= 0 ? "+ " : "− ") + izEuro0(ac.netto) + t("iz.per_jr") : "";
  const exW = ex && ex.status === "ok" ? izEuroT(ex.na_2027.winst, true) + t("iz.per_jr") : "";
  let cW = "";
  const c = v && v.contract;
  if (c && c.status === "ok") {
    const best = c.opties.find((o) => o.id === c.beste);
    cW = best ? t({ dynamisch: "rh.c_dyn", dynamisch_zonder: "rh.c_dyn_zonder", vast: "rh.c_vast" }[best.id]) : "";
  }
  const rij = (soort, titel, sub, w) => `<button type="button" data-ov="${soort}"><span><b>${esc(titel)}</b><small>${esc(sub)}</small></span><span class="rh-w">${esc(w)} ›</span></button>`;
  $("ov-reken").innerHTML = rij("airco", t("ac.titel"), t("rh.airco"), acW) + rij("extra", t("rh.extra"), t("rh.extra_sub"), exW) + rij("contract", t("rh.contract"), t("rh.contract_sub"), cW);
}

function openStookjaar() {
  toon("klimaat");
  if (typeof wPeriode === "undefined") return;
  wPeriode = "jaar"; wDatum = null; wGekozen = null; wData = null;
  openPagina("klimaat", "warmte");
}

function izSpark(n, basis) {
  if (n.length < 2) return "";
  return `<p class="note iz-as-uitleg">${esc(t("iz.as_uitleg", { n: n.length }))}</p>` + izGrafiekNachten(n, basis, true);
}

/* ---------- Pagina's (paneel rechts op de iPad) ---------- */

function openOvPagina(soort) { return metOvergang(() => _openOvPagina(soort)); }
function _openOvPagina(soort) {
  ovPagina = soort;
  const el = $("ov-detail");
  el.hidden = false;
  $("scherm-inzicht").classList.add("met-detail");
  tekenOvPagina();
  if (!window.matchMedia("(min-width: 900px) and (orientation: landscape)").matches) window.scrollTo(0, 0);
  const k = el.querySelector(".terug, .sluit-paneel"); if (k) k.focus({ preventScroll: true });
}
function sluitOvPagina() { return metOvergang(() => _sluitOvPagina()); }
function _sluitOvPagina() {
  ovPagina = null;
  const el = $("ov-detail");
  el.hidden = true; el.textContent = ""; delete el.dataset.airco;
  if (acHost === el) acHost = null;
  $("scherm-inzicht").classList.remove("met-detail");
}

function tekenOvPagina() {
  const el = $("ov-detail");
  const terug = t("tab.inzicht");
  if (ovPagina !== "airco") { delete el.dataset.airco; if (acHost === el) acHost = null; }
  if (ovPagina === "batterij") el.innerHTML = batterijPagina(terug);
  else if (ovPagina === "sluip") el.innerHTML = sluipPagina(terug);
  else if (ovPagina === "rekenhulpen") el.innerHTML = rekenhulpenPagina(terug);
  else if (ovPagina === "airco") { if (!el.dataset.airco) aircoPagina(el); }
  else if (ovPagina === "extra") el.innerHTML = extraPagina();
  else if (ovPagina === "contract") {
    if (!vergelijking) { el.innerHTML = paginaKop(t("tab.inzicht"), t("c27.titel"), "") + `<p class="card leeg">${esc(t("w.laden"))}</p>`; laadVergelijking().then(() => { if (ovPagina === "contract") tekenOvPagina(); }); return; }
    el.innerHTML = contractHtml(vergelijking, t("tab.inzicht"));
  }
}

function izGrafiekMaanden(ms) {
  const W = 320, H = 170, X0 = AS_L, X1 = W - 6, Y0 = 24, Y1 = H - 20;
  const lo = Math.min(0, ...ms.map((m) => m.opbrengst)), hi = Math.max(1, ...ms.map((m) => m.opbrengst));
  const a = netteTicks(lo < 0 ? lo - (hi - lo) * 0.15 : 0, hi + (hi - lo) * 0.15, 3);
  const y = (v) => Y1 - ((v - a.lo) / (a.hi - a.lo)) * (Y1 - Y0);
  const g = [`<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;display:block" role="img" aria-label="${esc(t("iz.per_maand"))}">`];
  yAs(g, { ...a, y0: Y0, y1: Y1, x0: X0, x1: X1, fmt: (v) => (v < 0 ? "− " : "") + "€ " + fmtGetal(Math.abs(v), 0) });
  g.push(`<text x="0" y="8" class="as-eenheid">€</text>`);
  const bw = (X1 - X0) / ms.length, stap = Math.ceil(ms.length / 8);
  ms.forEach((m, i) => {
    const x = X0 + i * bw + bw * 0.18, y0 = y(Math.max(0, m.opbrengst)), y1 = y(Math.min(0, m.opbrengst));
    g.push(`<rect x="${x.toFixed(1)}" y="${y0.toFixed(1)}" width="${(bw * 0.64).toFixed(1)}" height="${Math.max(1, y1 - y0).toFixed(1)}" rx="2.5" class="iz-staaf${m.lopend ? " lopend" : ""}"/>`);
    if (i === 0 && a.lo < 0) g.push(`<line x1="${X0}" x2="${X1}" y1="${y(0).toFixed(1)}" y2="${y(0).toFixed(1)}" class="iz-nul"/>`);
    if (ms.length <= 12) g.push(`<text x="${(x + bw * 0.32).toFixed(1)}" y="${(m.opbrengst < 0 ? y1 + 11 : y0 - 4).toFixed(1)}" class="vs-schaal iz-staaf-bedrag" text-anchor="middle">${esc(izEuroT(m.opbrengst))}</text>`);
    if (i % stap === 0 || i === ms.length - 1) g.push(`<text x="${(x + bw * 0.32).toFixed(1)}" y="${H - 4}" class="vs-schaal" text-anchor="middle">${esc(izMaand(m.maand))}</text>`);
  });
  g.push("</svg>");
  return g.join("");
}

function batterijPagina(terug) {
  const b = izBat;
  if (!b || b.status !== "ok") return paginaKop(terug, t("iz.bat_titel"), "") + `<p class="card leeg">${esc(t("iz.geen_data"))}</p>`;
  const o = b.opbouw;
  const rij = (titel, sub, waarde, cls = "") => `<div class="ac-rij"><span><b>${esc(titel)}</b>${sub ? `<small>${esc(sub)}</small>` : ""}</span><b class="${cls}">${esc(waarde)}</b></div>`;
  return paginaKop(terug, t("iz.bat_titel"), "")
    + `<section class="card ac-held iz-held-bat"><span class="ac-label">${esc(t("iz.sinds", { datum: izMaand(b.sinds, true) }))}</span><b class="ac-groot ${b.opbrengst < 0 ? "c-net" : "c-bat"}">${izEuroT(b.opbrengst)}</b>
        <p>${esc(t("iz.bat_uitleg", { prijs: izEuro0(b.prijs) }) + " " + (b.terug_jaren ? t("iz.bat_tempo", { jaar: fmtGetal(b.terug_jaren, 0) }) : b.opbrengst < 0 ? t("iz.bat_min") : ""))}</p></section>
      <section class="card"><h2>${esc(t("iz.per_maand"))}</h2>${izGrafiekMaanden(b.maanden)}
        <p class="note">${esc(t("iz.per_maand_uitleg"))}</p></section>
      <section class="card"><h2>${esc(t("iz.opbouw"))}</h2>
        ${rij(t("iz.o_waarde"), t("iz.o_waarde_sub", { kwh: fmtGetal(o.huis_kwh, 0) }), izEuro0(o.waarde))}
        ${rij(t("iz.o_net"), t("iz.o_net_sub"), "− " + izEuro0(o.laden_net))}
        ${rij(t("iz.o_zon"), t("iz.o_zon_sub"), "− " + izEuro0(o.laden_zon))}
        ${rij(t("iz.o_samen"), "", izEuroT(b.opbrengst), b.opbrengst < 0 ? "c-net" : "c-bat")}
        <p class="note">${esc(t("iz.o_noot", { n: fmtGetal(b.cycli || 0, 0), max: fmtGetal(b.cycli_max, 0) }))}</p></section>`;
}

function izGrafiekNachten(n, basis, klein) {
  const W = 320, H = klein ? 120 : 170, X0 = AS_L, X1 = W - 6, Y0 = 24, Y1 = H - 20;
  const a = netteTicks(0, Math.max(...n.map((x) => x.w)) * 1.1, 4);
  const y = (v) => Y1 - ((v - a.lo) / (a.hi - a.lo)) * (Y1 - Y0);
  const g = [`<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;display:block" role="img" aria-label="${esc(t("iz.nachten"))}">`];
  yAs(g, { ...a, y0: Y0, y1: Y1, x0: X0, x1: X1, fmt: (v) => fmtGetal(v, 0) });
  g.push(`<text x="0" y="8" class="as-eenheid">W</text>`);
  const bw = (X1 - X0) / n.length;
  n.forEach((x, i) => {
    g.push(`<rect x="${(X0 + i * bw + 0.8).toFixed(1)}" y="${y(x.w).toFixed(1)}" width="${Math.max(1, bw - 1.6).toFixed(1)}" height="${(Y1 - y(x.w)).toFixed(1)}" rx="1.5" class="iz-nacht${i >= n.length - 7 ? " recent" : ""}"/>`);
  });
  if (basis) g.push(`<line x1="${X0}" x2="${X1}" y1="${y(basis).toFixed(1)}" y2="${y(basis).toFixed(1)}" class="iz-basis"/>`);
  // x-as: elke nacht een staafje; een streepje en datum bij elke maandag, de laatste staaf is vannacht
  const xm = (i) => X0 + i * bw + bw / 2;
  let vorige = -99;
  n.forEach((x, i) => {
    if (new Date(x.datum + "T12:00").getDay() !== 1 || xm(i) > X1 - 58 || xm(i) - vorige < 44) return;
    vorige = xm(i);
    g.push(`<line x1="${xm(i).toFixed(1)}" x2="${xm(i).toFixed(1)}" y1="${Y1}" y2="${Y1 + 4}" class="as-lijn"/><text x="${xm(i).toFixed(1)}" y="${H - 4}" class="vs-schaal" text-anchor="middle">${esc(izDag(x.datum))}</text>`);
  });
  g.push(`<line x1="${X0}" x2="${X1}" y1="${Y1}" y2="${Y1}" class="as-lijn"/><text x="${X1}" y="${H - 4}" class="vs-schaal" text-anchor="end">${esc(t("iz.vannacht"))}</text>`);
  g.push("</svg>");
  return g.join("") + `<div class="legend wrap"><span><i class="sw" style="background:var(--net)"></i><span>${esc(t("iz.l_nacht"))}</span></span>${basis ? `<span><i class="lijn-sw" style="background:var(--inkt)"></i><span>${esc(t("iz.l_basis"))}</span></span>` : ""}</div>`;
}

function sluipPagina(terug) {
  const s = izSluip;
  if (!s || s.status !== "ok") return paginaKop(terug, t("iz.sluip_titel"), "") + `<p class="card leeg">${esc(t("iz.sluip_weinig"))}</p>`;
  const rij = (titel, sub, waarde) => `<div class="ac-rij"><span><b>${esc(titel)}</b><small>${esc(sub)}</small></span><b>${esc(waarde)}</b></div>`;
  let zin = t("iz.sluip_stabiel");
  if (s.trend && Math.abs(s.trend) >= 15 && s.sinds) {
    zin = t(s.trend > 0 ? "iz.sluip_hoger" : "iz.sluip_lager", { datum: izDag(s.sinds), w: Math.abs(s.trend), euro: izEuro0(s.euro_trend_jaar) });
  }
  return paginaKop(terug, t("iz.sluip_titel"), t("iz.sluip_sub"))
    + `<section class="card ac-held iz-held-sluip"><span class="ac-label">${esc(t("iz.vannacht"))}</span><b class="ac-groot">${s.w} W</b><p>${esc(zin)}</p></section>
      <section class="card"><h2>${esc(t("iz.nachten"))}</h2><span class="kaart-rechts">${esc(t("iz.n_nachten", { n: s.nachten.length }))}</span>${izGrafiekNachten(s.nachten, s.basis)}</section>
      <section class="card"><h2>${esc(t("iz.kost"))}</h2>
        ${rij(t("iz.per_dag"), t("iz.per_dag_sub", { w: s.w }), `${fmtGetal(s.kwh_dag, 1)} kWh · ${euro(s.euro_dag, 2)}`)}
        ${rij(t("iz.per_jaar"), t("iz.per_jaar_sub", { p: euro(s.prijs, 2) }), `${fmtGetal(s.kwh_jaar, 0)} kWh · ${izEuro0(s.euro_jaar)}`)}
        ${s.aandeel != null ? rij(t("iz.aandeel"), t("iz.aandeel_sub"), s.aandeel + "%") : ""}</section>
      <section class="card"><h2>${esc(t("iz.zoeken"))}</h2><p class="note">${esc(t("iz.zoeken_tekst"))}</p></section>
      <p class="note pad">${esc(t("iz.sluip_meting"))}</p>`;
}

function rekenhulpenPagina(terug) {
  const ac = acData, ex = izExtra, v = vergelijking;
  if (!acData) laadAirco().then(() => { if (ovPagina === "rekenhulpen") tekenOvPagina(); });
  if (!izExtra) haal("api/rekenhulp/batterij").then((d) => { izExtra = d; if (ovPagina === "rekenhulpen") tekenOvPagina(); }).catch(() => {});
  if (!vergelijking) laadVergelijking().then(() => { if (ovPagina === "rekenhulpen") tekenOvPagina(); });
  const acW = ac && ac.netto != null ? (ac.netto >= 0 ? "+ " : "− ") + izEuro0(ac.netto) + t("iz.per_jr") : "";
  const exW = ex && ex.status === "ok" ? izEuroT(ex.na_2027.winst, true) + t("iz.per_jr") : "";
  let cW = "";
  const c = v && v.contract;
  if (c && c.status === "ok") {
    const best = c.opties.find((o) => o.id === c.beste);
    cW = best ? t({ dynamisch: "rh.c_dyn", dynamisch_zonder: "rh.c_dyn_zonder", vast: "rh.c_vast" }[best.id]) : "";
  }
  const hulp = (soort, ic, kleur, titel, sub, waarde) => `<button type="button" class="rh-hulp" data-ov="${soort}">
      <span class="rh-ic" style="background:${kleur}" aria-hidden="true">${ic}</span>
      <span class="stack groei"><b>${esc(titel)}</b><small>${esc(sub)}</small></span><span class="rh-w">${esc(waarde)} ›</span></button>`;
  return paginaKop(terug, t("rh.titel"), "")
    + `<p class="note pad">${esc(t("rh.uitleg"))}</p>`
    + hulp("airco", "❄︎", "rgba(30,151,184,.18)", t("ac.titel"), t("rh.airco"), acW)
    + hulp("extra", "▮", "rgba(24,148,107,.2)", t("rh.extra"), t("rh.extra_sub"), exW)
    + hulp("contract", "€", "rgba(224,69,123,.18)", t("rh.contract"), t("rh.contract_sub"), cW);
}

function extraPagina() {
  const d = izExtra;
  const kop = paginaKop(t("tab.inzicht"), t("rh.extra"), d && d.status === "ok" ? t("c27.sub", { van: datumKort(d.van), tot: datumKort(d.tot) }) : "");
  if (!d) { haal("api/rekenhulp/batterij").then((x) => { izExtra = x; if (ovPagina === "extra") tekenOvPagina(); }).catch(() => {}); return kop + `<p class="card leeg">${esc(t("w.laden"))}</p>`; }
  if (d.status !== "ok") return kop + `<p class="card leeg">${esc(t("rh.extra_weinig"))}</p>`;
  const rij = (titel, sub, waarde, cls = "") => `<div class="ac-rij"><span><b>${esc(titel)}</b>${sub ? `<small>${esc(sub)}</small>` : ""}</span><b class="${cls}">${esc(waarde)}</b></div>`;
  return kop
    + `<section class="card ac-held iz-held-bat"><span class="ac-label">${esc(t("rh.extra_label", { kwh: fmtGetal(d.capaciteit, 0) }))}</span><b class="ac-groot">${izEuroT(d.na_2027.winst, true)}${esc(t("iz.per_jr"))}</b>
        <p>${esc(t("rh.extra_zin", { nu: izEuro0(d.nu.winst), na: izEuro0(d.na_2027.winst), prijs: izEuro0(d.prijs) }) + " " + (d.terug_jaren ? t("rh.extra_terug", { jaar: fmtGetal(d.terug_jaren, 0) }) : t("ac.held_geen_terug")))}</p></section>
      <section class="card"><h2>${esc(t("rh.extra_kosten"))}</h2>
        ${rij(t("rh.een"), t("rh.regels_nu"), izEuro0(d.nu.een))}
        ${rij(t("rh.twee"), t("rh.regels_nu"), izEuro0(d.nu.twee))}
        ${rij(t("rh.een"), t("rh.regels_27"), izEuro0(d.na_2027.een))}
        ${rij(t("rh.twee"), t("rh.regels_27"), izEuro0(d.na_2027.twee))}
        <p class="note">${esc(t("rh.extra_cycli", { kwh: fmtGetal(d.extra_ontladen_kwh, 0), n: fmtGetal(d.extra_cycli || 0, 0) }))}</p></section>
      <section class="card"><h2>${esc(t("vs.hoe"))}</h2><ul class="stappen"><li>${esc(t("rh.hoe1"))}</li><li>${esc(t("rh.hoe2"))}</li><li>${esc(t("rh.hoe3"))}</li></ul></section>`;
}

/* ---------- Klikken ---------- */

function ovKlik(e) {
  const k = e.target.closest("[data-ov]");
  if (k) { openOvPagina(k.dataset.ov); return true; }
  return false;
}
$("scherm-inzicht").addEventListener("click", (e) => {
  if (e.target.closest("#ov-detail [data-a='sluit']")) { sluitOvPagina(); window.scrollTo(0, 0); return; }
  if (e.target.closest("#iz-stook")) { openStookjaar(); return; }
  ovKlik(e);
});
$("scherm-inzicht").addEventListener("keydown", (e) => {
  const k = e.target.closest("[data-ov][role='button'], #iz-stook");
  if (k && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); if (k.id === "iz-stook") openStookjaar(); else openOvPagina(k.dataset.ov); }
});
$("ov-detail").addEventListener("change", async (e) => {
  if (e.target.id !== "c27-tarief" && e.target.id !== "c27-terug") return;
  await bewaarVastTarief($("c27-tarief").value, $("c27-terug").value);
  if (ovPagina === "contract") tekenOvPagina();
});

laadInzicht();
setInterval(() => { if (tab === "inzicht") laadInzicht(true); }, 30 * 60 * 1000);


/* ---------- Record met confetti op Overzicht (ontwerp 18) ---------- */

let izRecord = null;
async function laadRecord() {
  try { izRecord = await haal("api/inzicht/record"); } catch (e) { izRecord = null; }
  tekenRecord();
}
function tekenRecord() {
  const el = $("ov-record");
  if (!el) return;
  const r = izRecord;
  let weg = "";
  try { weg = localStorage.getItem("record_weg") || ""; } catch (e) { /* geen opslag */ }
  if (!r || r.status !== "ok" || weg === r.soort + r.datum) { el.hidden = true; return; }
  const dag = new Date(r.datum + "T12:00:00").toLocaleDateString(locale(), { weekday: "long" });
  const tekst = r.soort === "zelf" ? t("rec.zelf", { dag })
    : r.soort === "zon" ? t("rec.zon", { dag, kwh: fmtGetal(r.kwh, 1) })
    : t("rec.goedkoop", { dag, euro: euro(r.euro, 2) });
  const rustig = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const kl = ["var(--zon)", "var(--bat)", "var(--net)", "#1597B0", "var(--oranje)", "#9A8CF0"];
  let cf = "";
  if (!rustig) for (let i = 0; i < 28; i++) {
    cf += `<i class="cf" style="left:${(i * 37) % 100}%;background:${kl[i % kl.length]};animation-duration:${(2.4 + (i % 7) * 0.3).toFixed(1)}s;animation-delay:-${((i * 0.53) % 4).toFixed(2)}s"></i>`;
  }
  el.hidden = false;
  el.innerHTML = `<div class="cf-laag" aria-hidden="true">${cf}</div><div class="rec-inhoud"><div class="row"><h2>${esc(t("rec.titel"))}</h2>
    <button type="button" class="rond rec-weg" data-a="record-weg" aria-label="${esc(t("rec.weg"))}">✕</button></div><p>${esc(tekst)}</p></div>`;
}
$("ov-record") && $("ov-record").addEventListener("click", (e) => {
  if (!e.target.closest("[data-a='record-weg']") || !izRecord) return;
  try { localStorage.setItem("record_weg", izRecord.soort + izRecord.datum); } catch (er) { /* geen opslag */ }
  $("ov-record").hidden = true;
});
laadRecord();
setInterval(laadRecord, 3 * 3600 * 1000);
