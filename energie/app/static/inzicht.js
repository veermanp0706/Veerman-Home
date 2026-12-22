/* Stroom → Overzicht: wat de batterij opleverde, sluipverbruik en de Rekenhulpen (ontwerp 16). */

let izBat = null, izSluip = null, izExtra = null, izT = 0, ovPagina = null;
const OV_OUDER = { airco: "rekenhulpen", extra: "rekenhulpen", contract: "rekenhulpen" };
const izEuro0 = (v) => "€ " + fmtGetal(Math.round(Math.abs(v || 0)), 0);
// met teken: − € 10 bij een negatief bedrag (izEuro0 laat het teken weg, voor bedragen die altijd positief bedoeld zijn)
const izEuroT = (v, plus = false) => (Math.round(v || 0) < 0 ? "− " : plus && Math.round(v || 0) > 0 ? "+ " : "") + izEuro0(v);
const izMaand = (iso, lang = false) => new Date(iso + "T12:00:00").toLocaleDateString(locale(), lang ? { month: "short", year: "numeric" } : { month: "short" }).replace(".", "");
const izDag = (iso) => new Date(iso + "T12:00:00").toLocaleDateString(locale(), { day: "numeric", month: "short" }).replace(".", "");

async function laadInzicht(vers = false) {
  if (!vers && izBat && Date.now() - izT < 10 * 60 * 1000) return;
  try {
    [izBat, izSluip] = await Promise.all([haal("api/inzicht/batterij"), haal("api/inzicht/sluip")]);
    izT = Date.now();
  } catch (e) { /* volgende keer */ }
  tekenInzicht();
}

/* ---------- Kaarten op Overzicht ---------- */

function tekenInzicht() {
  const ob = $("ov-opbr"), sl = $("ov-sluip");
  const b = izBat;
  if (b && b.status === "ok") {
    ob.hidden = false;
    ob.setAttribute("aria-label", t("iz.bat_aria", { euro: izEuroT(b.opbrengst) }));
    ob.innerHTML = `<h2>${esc(t("iz.bat_titel"))}</h2><span class="kaart-rechts">${esc(t("iz.sinds", { datum: izMaand(b.sinds, true) }))}</span>
      <b class="iz-teller ${b.opbrengst < 0 ? "c-net" : "c-bat"}">${izEuroT(b.opbrengst)}</b>
      <div class="iz-balk" aria-hidden="true"><i style="width:${Math.max(1, Math.max(0, b.procent || 0))}%"></i></div>
      <div class="iz-rij"><span>${esc(t("iz.van_prijs", { pct: fmtGetal(Math.max(0, b.procent || 0), 1), prijs: izEuro0(b.prijs) }))}</span><span>${esc(b.terug_jaren ? t("iz.terug_in", { jaar: fmtGetal(b.terug_jaren, 0) }) : "")}</span></div>
      <div class="grid3">
        <div class="stat"><span>${esc(t("iz.deze_maand"))}</span><b>${izEuroT(b.deze_maand)}</b><small>${esc(t("iz.tot_nu"))}</small></div>
        <div class="stat"><span>${esc(t("iz.per_jaar_k"))}</span><b>${izEuroT(b.per_jaar)}</b><small>${esc(t("ac.per_jaar"))}</small></div>
        <div class="stat"><span>${esc(t("iz.cycli"))}</span><b>${fmtGetal(b.cycli || 0, 0)}</b><small>${esc(t("iz.van_cycli", { n: fmtGetal(b.cycli_max, 0) }))}</small></div>
      </div>`;
  } else ob.hidden = true;
  const s = izSluip;
  if (s && s.status === "ok") {
    sl.hidden = false;
    const trend = s.trend && Math.abs(s.trend) >= 15 && s.sinds
      ? `<span class="iz-trend ${s.trend > 0 ? "" : "goed"}">${s.trend > 0 ? "+ " : "− "}${Math.abs(s.trend)} W ${esc(t("iz.sinds_kort", { datum: izDag(s.sinds) }))}</span>` : "";
    sl.setAttribute("aria-label", t("iz.sluip_aria", { w: s.w, euro: izEuro0(s.euro_jaar) }));
    sl.innerHTML = `<h2>${esc(t("iz.sluip_titel"))}</h2><span class="kaart-rechts">${esc(t("iz.elke_nacht"))}</span>
      <div><b class="iz-w">${s.w} W</b>${trend}</div>
      <p class="note iz-zin">${esc(t("iz.sluip_zin", { kwh: fmtGetal(s.kwh_jaar, 0), euro: izEuro0(s.euro_jaar) }))}</p>
      ${izSpark(s.nachten.slice(-30), s.basis)}`;
  } else sl.hidden = true;
  if (ovPagina) tekenOvPagina();
}

function izSpark(n, basis) {
  if (n.length < 2) return "";
  return `<p class="note iz-as-uitleg">${esc(t("iz.as_uitleg", { n: n.length }))}</p>` + izGrafiekNachten(n, basis, true);
}

/* ---------- Pagina's (paneel rechts op de iPad) ---------- */

function openOvPagina(soort) {
  ovPagina = soort;
  const el = $("ov-detail");
  el.hidden = false;
  $("scherm-overzicht").classList.add("met-detail");
  tekenOvPagina();
  if (!window.matchMedia("(min-width: 900px) and (orientation: landscape)").matches) window.scrollTo(0, 0);
  const k = el.querySelector(".terug, .sluit-paneel"); if (k) k.focus({ preventScroll: true });
}
function sluitOvPagina() {
  ovPagina = null;
  const el = $("ov-detail");
  el.hidden = true; el.textContent = ""; delete el.dataset.airco;
  if (acHost === el) acHost = null;
  $("scherm-overzicht").classList.remove("met-detail");
}

function tekenOvPagina() {
  const el = $("ov-detail");
  const terug = t("et.overzicht");
  if (ovPagina !== "airco") { delete el.dataset.airco; if (acHost === el) acHost = null; }
  if (ovPagina === "batterij") el.innerHTML = batterijPagina(terug);
  else if (ovPagina === "sluip") el.innerHTML = sluipPagina(terug);
  else if (ovPagina === "rekenhulpen") el.innerHTML = rekenhulpenPagina(terug);
  else if (ovPagina === "airco") { if (!el.dataset.airco) aircoPagina(el); }
  else if (ovPagina === "extra") el.innerHTML = extraPagina();
  else if (ovPagina === "contract") {
    if (!vergelijking) { el.innerHTML = paginaKop(t("rh.titel"), t("c27.titel"), "") + `<p class="card leeg">${esc(t("w.laden"))}</p>`; laadVergelijking().then(() => { if (ovPagina === "contract") tekenOvPagina(); }); return; }
    el.innerHTML = contractHtml(vergelijking, t("rh.titel"));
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
  const kop = paginaKop(t("rh.titel"), t("rh.extra"), d && d.status === "ok" ? t("c27.sub", { van: datumKort(d.van), tot: datumKort(d.tot) }) : "");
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
$("scherm-overzicht").addEventListener("click", (e) => {
  if (e.target.closest("#ov-detail [data-a='sluit']")) {
    const ouder = OV_OUDER[ovPagina];
    if (ouder) openOvPagina(ouder); else sluitOvPagina();
    return;
  }
  ovKlik(e);
});
$("scherm-overzicht").addEventListener("keydown", (e) => {
  const k = e.target.closest("[data-ov][role='button']");
  if (k && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); openOvPagina(k.dataset.ov); }
});
$("ov-detail").addEventListener("change", async (e) => {
  if (e.target.id !== "c27-tarief" && e.target.id !== "c27-terug") return;
  await bewaarVastTarief($("c27-tarief").value, $("c27-terug").value);
  if (ovPagina === "contract") tekenOvPagina();
});

laadInzicht();
setInterval(() => laadInzicht(true), 30 * 60 * 1000);
