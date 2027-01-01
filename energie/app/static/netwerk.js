/* Netwerk: de Deco's en alle apparaten (TP-Link Deco-integratie in Home Assistant). Alleen kijken. */

let nwData = null;
let nwTimer = null;
let nwFilter = "deco";
let nwDetail = null;      // mac van het geopende apparaat
let nwApparaat = null;    // gegevens van dat apparaat
let nwOfflineOpen = false;
const nwOpen = new Set(); // Deco's waarvan alle apparaten getoond worden
const NW_MAX = 5;

function netwerkGetoond() {
  if (tab !== "netwerk") { clearTimeout(nwTimer); if (nwDetail) nwSluit(true); return; }
  tekenNetwerk();
  verversNetwerk();
}

async function verversNetwerk() {
  clearTimeout(nwTimer);
  try { nwData = await haal("api/netwerk"); } catch (e) { nwData = nwData || { ok: false, fout: e.message }; }
  if (nwDetail) { try { nwApparaat = await haal("api/netwerk/apparaat?mac=" + encodeURIComponent(nwDetail)); } catch (e) { /* later */ } }
  if (tab !== "netwerk") return;
  tekenNetwerk();
  if (nwDetail) tekenNwDetail();
  nwTimer = setTimeout(verversNetwerk, document.hidden ? 60000 : 10000);
}

const mbit = (v) => (v >= 0.05 ? fmtGetal(v, v < 10 ? 1 : 0) : v > 0 ? "<" + fmtGetal(0.1, 1) : "0");
const nwVerb = (v) => (v ? v.split("+").map((d) => (d === "kabel" ? t("nw.kabel") : d + " GHz")).join(" + ") : t("nw.onbekend"));
const nwTagKlasse = (v) => (v === "kabel" ? "kabel" : v === "2,4" ? "g24" : v ? "g5" : "kabel");

function nwIcoon(naam, fab) {
  const n = ((naam || "") + " " + (fab || "")).toLowerCase();
  const regels = [[/watch/, "⌚"], [/iphone|galaxy|pixel|phone|telefoon|android/, "📱"], [/ipad|tablet/, "📱"], [/apple tv|chromecast|oled|\btv\b|lg |samsung tv|bravia/, "📺"],
    [/macbook|laptop|\bmac\b|imac|thinkpad|surface|pc\b|desktop/, "💻"], [/nas|synology|ugreen|dxp/, "🗄️"], [/home assistant|homeassistant/, "🏠"],
    [/hue|philips lighting|signify|lamp|licht/, "💡"], [/nest|google home|sonos|speaker|homepod|echo|amazon/, "🔊"], [/kookplaat|oven|vaatwas|wasmachine|droger|koelkast|bosch|bsh|miele|siemens/, "🍳"],
    [/tado|thermostaat/, "🌡️"], [/p1|homewizard|enphase|envoy|gateway|omvormer/, "⚡"], [/playstation|xbox|switch|ps5|ps4|nintendo|sony interactive/, "🎮"], [/camera|eufy|deurbel|ring/, "📷"],
    [/printer|epson|hp |brother|canon/, "🖨️"], [/espressif|tuya|shelly|sonoff/, "🔌"], [/raspberry/, "🍓"]];
  for (const [re, ic] of regels) if (re.test(n)) return ic;
  return "🔌";
}

function nwTijd(iso, klein) {
  if (!iso) return "–";
  const d = new Date(iso);
  const vandaag = new Date();
  const gister = new Date(Date.now() - 86400000);
  const uur = d.toLocaleTimeString(locale(), { hour: "2-digit", minute: "2-digit" });
  const k = (s) => (klein ? s.charAt(0).toLowerCase() + s.slice(1) : s);
  if (d.toDateString() === vandaag.toDateString()) return k(t("nw.vandaag_om", { tijd: uur }));
  if (d.toDateString() === gister.toDateString()) return k(t("nw.gister_om", { tijd: uur }));
  return d.toLocaleDateString(locale(), { day: "numeric", month: "short" }) + " " + uur;
}

const nwOnbekend = (x) => /^(unknown|onbekend|)$/i.test((x.naam || "").trim()) || x.naam === x.mac;
function nwNaam(x) {
  if (!nwOnbekend(x)) return x.naam;
  return t("nw.onbekend") + (x.fabrikant ? " · " + x.fabrikant : x.prive ? " · " + t("nw.prive_kort") : "");
}

function nwRij(x, metDeco) {
  const snel = x.online && x.down + x.up >= 0.05 ? `<span class="nw-snel">${mbit(x.down + x.up)} Mbit/s</span>` : "";
  const sub = x.online ? [x.ip, metDeco ? x.deco : null].filter(Boolean).join(" · ") : t("nw.laatst", { tijd: nwTijd(x.sinds, true) });
  return `<button type="button" class="nw-app${x.online ? "" : " uit"}" data-nw="open" data-mac="${esc(x.mac)}">
      <span class="nw-ic" aria-hidden="true">${nwIcoon(x.naam, x.fabrikant)}</span><b>${esc(nwNaam(x))}</b><small>${esc(sub || "–")}</small>
      <span class="nw-r">${x.gast ? `<span class="nw-tag gast">${esc(t("nw.gast"))}</span>` : ""}<span class="nw-tag ${nwTagKlasse(x.verbinding)}">${esc(nwVerb(x.verbinding))}</span>${snel}</span>
    </button>`;
}

function nwDecoKaart(d, lijst) {
  const open = nwOpen.has(d.naam);
  const toon = open ? lijst : lijst.slice(0, NW_MAX);
  const sub = d.hoofd ? t("nw.hoofd") : [d.via ? t("nw.via", { naam: d.via }) : null, d.verbinding ? nwVerb(d.verbinding) : null].filter(Boolean).join(" · ");
  const rest = lijst.length - NW_MAX;
  return `<section class="card nw-deco">
      <div class="nw-kop"><span class="nw-paal${d.aan ? "" : " uit"}" aria-hidden="true"></span>
        <span class="nw-kop-t"><b>${esc(d.naam)}</b><small>${esc([d.model, sub].filter(Boolean).join(" · "))}</small></span>
        <span class="nw-kop-r"><b>${esc(t(lijst.length === 1 ? "nw.apparaat_1" : "nw.apparaten_n", { n: lijst.length }))}</b>${d.aan ? esc(mbit(d.mbit) + " Mbit/s") : esc(t("nw.deco_uit"))}</span></div>
      ${toon.map((x) => nwRij(x, false)).join("") || `<p class="note">${esc(t("nw.geen_hier"))}</p>`}
      ${rest > 0 ? `<button type="button" class="nw-meer" data-nw="meer" data-deco="${esc(d.naam)}">${esc(open ? t("nw.minder") : t(rest === 1 ? "nw.meer_1" : "nw.meer_n", { n: rest }))}</button>` : ""}
    </section>`;
}

function tekenNetwerk() {
  const el = $("nw-main");
  if (!el) return;
  const d = nwData;
  if (!d) { el.innerHTML = `<section class="card leeg">${esc(t("th.laden"))}</section>`; return; }
  if (!d.ok) { el.innerHTML = `<section class="card leeg">${esc(t("nw.fout", { fout: d.fout || "" }))}</section>`; return; }
  if (!d.gevonden) { el.innerHTML = `<section class="card leeg"><h2>${esc(t("nw.niet_gevonden"))}</h2><p>${esc(t("nw.niet_gevonden_uitleg"))}</p></section>`; return; }
  const online = d.apparaten.filter((x) => x.online);
  const offline = d.apparaten.filter((x) => !x.online).sort((a, b) => String(b.sinds).localeCompare(String(a.sinds)));
  const decosAan = d.decos.filter((x) => x.aan).length;
  let html = d.nieuw.slice(0, 3).map((n) => `<section class="nw-nieuw">
      <button type="button" class="nw-nieuw-t" data-nw="open" data-mac="${esc(n.mac)}"><span class="nw-ic" aria-hidden="true">🆕</span>
        <span><b>${esc(t("nw.nieuw", { naam: n.naam }))}</b><small>${esc([nwTijd(n.eerst), n.deco, n.verbinding ? nwVerb(n.verbinding) : null].filter(Boolean).join(" · "))}</small></span></button>
      <button type="button" class="chip-knop" data-nw="bekend" data-mac="${esc(n.mac)}">${esc(t("nw.is_bekend"))}</button>
    </section>`).join("");
  html += `<section class="card nw-stat">
      <div class="nw-tegels">
        <div class="tile"><b>${online.length}</b><span>${esc(t("nw.online"))}</span></div>
        <div class="tile"><b>${decosAan}</b><span>${esc(decosAan === d.decos.length ? t("nw.decos_aan", { n: d.decos.length }) : t("nw.decos_deels", { n: d.decos.length }))}</span></div>
        <div class="tile"><b>${mbit(d.mbit)}</b><span>${esc(t("nw.mbit_nu"))}</span></div>
      </div>
      <div class="chips" role="group" aria-label="${esc(t("nw.filter"))}">
        ${["deco", "alles", "kabel", "wifi"].map((f) => `<button type="button" class="chip-knop${nwFilter === f ? " vol" : ""}" aria-pressed="${nwFilter === f}" data-nw="filter" data-f="${f}">${esc(t("nw.f_" + f))}</button>`).join("")}
      </div>
    </section>`;
  if (nwFilter === "deco") {
    html += d.decos.map((deco) => nwDecoKaart(deco, online.filter((x) => x.deco === deco.naam))).join("");
    const los = online.filter((x) => !d.decos.some((deco) => deco.naam === x.deco));
    if (los.length) html += `<section class="card"><h2>${esc(t("nw.overig"))}</h2>${los.map((x) => nwRij(x, false)).join("")}</section>`;
  } else {
    const lijst = online.filter((x) => nwFilter === "alles" || (nwFilter === "kabel" ? x.verbinding === "kabel" : x.verbinding && x.verbinding !== "kabel"));
    html += `<section class="card"><h2>${esc(t(lijst.length === 1 ? "nw.apparaat_1" : "nw.apparaten_n", { n: lijst.length }))}</h2>${lijst.map((x) => nwRij(x, true)).join("") || `<p class="note">${esc(t("nw.geen_hier"))}</p>`}</section>`;
  }
  if (offline.length) {
    html += `<section class="card"><button type="button" class="nw-vouw" data-nw="offline" aria-expanded="${nwOfflineOpen}"><h2>${esc(t("nw.offline", { n: offline.length }))}</h2>${nwOfflineOpen ? PIJL_OP : PIJL_NEER}</button>
      ${nwOfflineOpen ? offline.map((x) => nwRij(x, true)).join("") : ""}</section>`;
  }
  html += `<section class="card"><label class="keuze rij"><span class="stack"><b>${esc(t("nw.m_nieuw"))}</b><small>${esc(t(d.melden_kan ? "nw.m_nieuw_uitleg" : "nw.m_geen_telefoon"))}</small></span>
      <input type="checkbox" class="schakel" data-nw="nieuw_melding" ${d.nieuw_melding ? "checked" : ""} ${d.melden_kan ? "" : "disabled"}></label></section>
    <p class="note nw-voet">${esc(t("nw.voet"))}</p>`;
  el.innerHTML = html;
}

/* ---------- Eén apparaat ---------- */

function nwOpenen(mac) {
  metOvergang(() => {
    nwDetail = mac;
    nwApparaat = nwData && nwData.apparaten ? nwData.apparaten.find((x) => x.mac === mac) || null : null;
    const el = $("nw-detail");
    el.hidden = false;
    $("scherm-netwerk").classList.add("met-detail");
    tekenNwDetail();
    if (!window.matchMedia("(min-width: 900px) and (orientation: landscape)").matches) window.scrollTo(0, 0);
  });
  haal("api/netwerk/apparaat?mac=" + encodeURIComponent(mac)).then((x) => { if (nwDetail === mac) { nwApparaat = x; tekenNwDetail(); } }).catch(() => {});
}

function nwSluit(stil) {
  const doe = () => {
    nwDetail = null;
    nwApparaat = null;
    const el = $("nw-detail");
    el.hidden = true;
    el.textContent = "";
    $("scherm-netwerk").classList.remove("met-detail");
  };
  if (stil) doe(); else metOvergang(doe);
}

function nwGrafiek(staven, vakMin) {
  if (!staven || !staven.some((v) => v != null)) return `<p class="note">${esc(t("nw.nog_geen_verkeer"))}</p>`;
  const hoogste = Math.max(0.1, ...staven.map((v) => v || 0));
  const stap = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500, 1000].find((s) => s * 2 >= hoogste) || Math.ceil(hoogste / 2);
  const top = stap * 2;
  const W = 300, H = 118, T = 8, L = 34, B = 18, n = staven.length, bw = (W - L) / n;
  const y = (v) => T + (H - B - T) * (1 - v / top);
  let svg = "";
  for (const v of [0, stap, top]) {
    svg += `<line x1="${L}" x2="${W}" y1="${y(v)}" y2="${y(v)}" class="nw-lijn"/><text x="${L - 5}" y="${y(v) + 3.5}" text-anchor="end" class="nw-as">${esc(fmtGetal(v, v > 0 && v < 1 ? 1 : 0))}</text>`;
  }
  staven.forEach((v, i) => {
    if (!v) return;
    const h = Math.max(0.8, (H - B) - y(v));
    svg += `<rect x="${(L + i * bw + 0.15).toFixed(2)}" y="${((H - B) - h).toFixed(2)}" width="${Math.max(0.5, bw - 0.3).toFixed(2)}" height="${h.toFixed(2)}" rx="0.6" class="nw-staaf"/>`;
  });
  const perUur = 60 / vakMin;
  for (const u of [0, 6, 12, 18, 24]) svg += `<text x="${Math.min(W - 6, L + u * perUur * bw)}" y="${H - 4}" text-anchor="${u === 0 ? "start" : u === 24 ? "end" : "middle"}" class="nw-as">${String(u).padStart(2, "0")}</text>`;
  return `<svg class="nw-grafiek" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(t("nw.grafiek_aria", { max: fmtGetal(hoogste, 1) }))}">${svg}</svg>`;
}

function tekenNwDetail() {
  const el = $("nw-detail");
  const x = nwApparaat;
  if (!el || !nwDetail) return;
  if (!x) { el.innerHTML = paginaKop(t("tab.netwerk"), "–", "") + `<section class="card leeg">${esc(t("th.laden"))}</section>`; return; }
  const kan = nwData && nwData.melden_kan;
  const status = x.online ? t("nw.online_sinds", { tijd: nwTijd(x.sinds, true) }) : t("nw.offline_sinds", { tijd: nwTijd(x.sinds, true) });
  el.innerHTML = paginaKop(t("tab.netwerk"), nwNaam(x), [nwVerb(x.verbinding), x.deco].filter(Boolean).join(" · "))
    + `<section class="card">
        <span class="nw-status${x.online ? "" : " uit"}">● ${esc(status)}</span>
        <dl class="nw-det">
          <dt>${esc(t("nw.ip"))}</dt><dd>${esc(x.ip || "–")}</dd>
          <dt>${esc(t("nw.mac"))}</dt><dd>${esc(x.mac || "–")}</dd>
          <dt>${esc(t("nw.fabrikant"))}</dt><dd>${esc(x.fabrikant || (x.prive ? t("nw.prive") : t("nw.onbekend")))}</dd>
          <dt>${esc(t("nw.deco"))}</dt><dd>${esc(x.deco || "–")}</dd>
          <dt>${esc(t("nw.verbinding"))}</dt><dd>${esc(nwVerb(x.verbinding) + (x.gast ? " · " + t("nw.gast") : ""))}</dd>
          <dt>${esc(t("nw.nu"))}</dt><dd>${x.online ? `↓ ${mbit(x.down)} · ↑ ${mbit(x.up)} Mbit/s` : "–"}</dd>
          ${x.eerst ? `<dt>${esc(t("nw.eerst"))}</dt><dd>${esc(nwTijd(x.eerst))}</dd>` : ""}
          ${x.host && x.host !== x.naam ? `<dt>${esc(t("nw.host"))}</dt><dd>${esc(x.host)}</dd>` : ""}
        </dl>
      </section>
      ${nwOnbekend(x) ? `<section class="card"><h2>${esc(t("nw.wat_is_dit"))}</h2><p class="note">${esc(t(x.prive ? "nw.tip_prive" : x.fabrikant ? "nw.tip_fabrikant" : "nw.tip_geen", { fab: x.fabrikant || "" }))}</p><p class="note">${esc(t("nw.tip_naam"))}</p></section>` : ""}
      <section class="card">
        <div class="row"><h2>${esc(t("nw.verkeer_vandaag"))}</h2><span class="note">Mbit/s</span></div>
        ${nwGrafiek(x.vandaag, x.vak_min || 10)}
        <p class="note">${esc(t("nw.grafiek_uitleg", { min: x.vak_min || 10 }))}</p>
      </section>
      <section class="card">
        <h2>${esc(t("nw.meldingen"))}</h2>
        <label class="keuze rij"><span class="stack"><b>${esc(t("nw.m_offline"))}</b><small>${esc(t(kan ? "nw.m_offline_uitleg" : "nw.m_geen_telefoon"))}</small></span>
          <input type="checkbox" class="schakel" data-nw="offline_melding" data-mac="${esc(x.mac)}" ${x.melding ? "checked" : ""} ${kan ? "" : "disabled"}></label>
        <label class="keuze rij"><span class="stack"><b>${esc(t("nw.m_bekend"))}</b><small>${esc(t("nw.m_bekend_uitleg"))}</small></span>
          <input type="checkbox" class="schakel" data-nw="bekend" data-mac="${esc(x.mac)}" ${x.bekend ? "checked" : ""}></label>
        <p class="note">${esc(t("nw.naam_uitleg"))}</p>
      </section>`;
}

async function nwBewaar(body) {
  try {
    const r = await fetch("api/netwerk/instellingen", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (!r.ok) throw new Error(r.status);
  } catch (e) { melding(t("th.actie_mis", { fout: e.message })); }
  verversNetwerk();
}

/* ---------- Klikken ---------- */

for (const id of ["nw-main", "nw-detail"]) {
  const el = $(id);
  if (!el) continue;
  el.addEventListener("click", (e) => {
    const b = e.target.closest("[data-nw], [data-a]");
    if (!b) return;
    if (b.dataset.a === "sluit") { nwSluit(); return; }
    const a = b.dataset.nw;
    if (a === "open") nwOpenen(b.dataset.mac);
    else if (a === "filter") { nwFilter = b.dataset.f; try { localStorage.setItem("nw-filter", nwFilter); } catch (err) { /* geen opslag */ } tekenNetwerk(); }
    else if (a === "meer") { const n = b.dataset.deco; if (nwOpen.has(n)) nwOpen.delete(n); else nwOpen.add(n); tekenNetwerk(); }
    else if (a === "offline") { nwOfflineOpen = !nwOfflineOpen; tekenNetwerk(); }
    else if (a === "bekend" && b.tagName === "BUTTON") {
      if (nwData) nwData.nieuw = nwData.nieuw.filter((n) => n.mac !== b.dataset.mac);
      tekenNetwerk();
      nwBewaar({ mac: b.dataset.mac, bekend: true });
    }
  });
  el.addEventListener("change", (e) => {
    const i = e.target.closest("input[data-nw]");
    if (!i) return;
    if (i.dataset.nw === "nieuw_melding") nwBewaar({ nieuw_melding: i.checked });
    else nwBewaar({ mac: i.dataset.mac, [i.dataset.nw]: i.checked });
  });
}
try { const f = localStorage.getItem("nw-filter"); if (["deco", "alles", "kabel", "wifi"].includes(f)) nwFilter = f; } catch (e) { /* geen opslag */ }
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && nwDetail && tab === "netwerk") nwSluit(); });
