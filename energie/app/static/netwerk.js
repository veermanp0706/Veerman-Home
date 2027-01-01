/* Netwerk (ontwerp 25, variant C): de Deco's en alle apparaten, naar het voorbeeld van de Deco-app.
   Gegevens uit de TP-Link Deco-integratie en Nmap Tracker in Home Assistant. Alleen kijken. */

let nwData = null;
let nwTimer = null;
let nwFilter = "alle";        // alle | kabel | wifi | modem
let nwSort = "druk";          // druk | az | ip
let nwStapel = [];            // geopende pagina's: {soort: "deco"|"modem"|"apparaat", id}
let nwApparaat = null;        // gegevens van het geopende apparaat
let nwOfflineOpen = false;
let nwBezig = false;
let nwNaamBewerk = false;
const NW_MODEM = "#4F86C9";
const NW_HOOFD = "#1597B0";
const NW_PALET = ["#8A63D2", "#E8A200", "#E0457B", "#18946B", "#C2560A"];

function netwerkGetoond() {
  if (tab !== "netwerk") { clearTimeout(nwTimer); if (nwStapel.length) nwSluitAlles(); return; }
  tekenNetwerk();
  verversNetwerk();
}

async function verversNetwerk() {
  clearTimeout(nwTimer);
  try { nwData = await haal("api/netwerk"); } catch (e) { nwData = nwData || { ok: false, fout: e.message }; }
  const top = nwStapel[nwStapel.length - 1];
  if (top && top.soort === "apparaat") { try { nwApparaat = await haal("api/netwerk/apparaat?mac=" + encodeURIComponent(top.id)); } catch (e) { /* later */ } }
  if (tab !== "netwerk") return;
  tekenNetwerk();
  if (nwStapel.length && !nwNaamBewerk) tekenNwPagina();
  nwTimer = setTimeout(verversNetwerk, document.hidden ? 60000 : 10000);
}

/* ---------- Hulpjes ---------- */

function nwSnel(mbit) {
  if (!mbit || mbit <= 0) return { getal: "0", eenheid: "kbit/s" };
  if (mbit >= 1) return { getal: fmtGetal(mbit, mbit < 10 ? 1 : 0), eenheid: "Mbit/s" };
  return { getal: fmtGetal(Math.max(1, Math.round(mbit * 1000)), 0), eenheid: "kbit/s" };
}
const nwSnelTekst = (mbit) => { const s = nwSnel(mbit); return s.getal === "0" ? "0" : s.getal + " " + s.eenheid; };
const nwVerb = (v) => (v ? v.split("+").map((d) => (d === "kabel" ? t("nw.kabel") : d + " GHz")).join(" + ") : t("nw.onbekend"));
const mbit = (v) => (v >= 0.05 ? fmtGetal(v, v < 10 ? 1 : 0) : v > 0 ? "<" + fmtGetal(0.1, 1) : "0");

function nwKleur(deco) {
  if (!nwData || !nwData.decos) return NW_HOOFD;
  if (!deco) return NW_MODEM;
  const d = nwData.decos.find((x) => x.naam === deco);
  if (!d) return "#9C8A7C";
  if (d.hoofd) return NW_HOOFD;
  const rest = nwData.decos.filter((x) => !x.hoofd);
  return NW_PALET[Math.max(0, rest.indexOf(d)) % NW_PALET.length];
}
const nwTint = (kl, a) => { const h = kl.replace("#", ""); return `rgba(${parseInt(h.slice(0, 2), 16)},${parseInt(h.slice(2, 4), 16)},${parseInt(h.slice(4, 6), 16)},${a})`; };
const nwKort = (naam) => String(naam || "").replace(/^slaapkamer\s+/i, "");

function nwIcoon(naam, fab) {
  const n = ((naam || "") + " " + (fab || "")).toLowerCase();
  const regels = [[/watch/, "⌚"], [/iphone|galaxy|pixel|phone|telefoon|android/, "📱"], [/ipad|tablet/, "📱"], [/apple tv|chromecast|oled|\btv\b|lg |samsung tv|bravia/, "📺"],
    [/macbook|laptop|\bmac\b|imac|thinkpad|surface|\bpc\b|desktop|micro-star|msi/, "💻"], [/nas|synology|ugreen|dxp/, "🗄️"], [/home assistant|homeassistant/, "🏠"],
    [/hue|philips lighting|signify|lamp|licht/, "💡"], [/nest|google home|sonos|speaker|homepod|echo|amazon/, "🔊"], [/kookplaat|oven|vaatwas|wasmachine|droger|koelkast|bosch|bsh|miele|siemens/, "🍳"],
    [/tado|thermostaat/, "🌡️"], [/ugreen/, "🗄️"], [/p1|homewizard|enphase|envoy|gateway|omvormer/, "⚡"], [/playstation|xbox|switch|ps5|ps4|nintendo|sony interactive/, "🎮"], [/camera|eufy|deurbel|ring/, "📷"],
    [/printer|epson|hp |brother|canon/, "🖨️"], [/raspberry/, "🍓"], [/espressif|tuya|shelly|sonoff/, "🔌"]];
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

function nwIpGetal(ip) {
  const d = String(ip || "").split(".").map(Number);
  return d.length === 4 && d.every((n) => n >= 0 && n < 256) ? ((d[0] * 256 + d[1]) * 256 + d[2]) * 256 + d[3] : Number.MAX_SAFE_INTEGER;
}
const nwOnbekend = (x) => /^(unknown|onbekend|)$/i.test((x.naam || "").trim()) || x.naam === x.mac;
function nwNaam(x) {
  if (!nwOnbekend(x)) return x.naam;
  return t("nw.onbekend") + (x.fabrikant ? " · " + x.fabrikant : x.prive ? " · " + t("nw.prive_kort") : "");
}
const nwWaar = (x) => (x.modem ? t("nw.modem") : nwKort(x.deco) || "–");

const NW_KABEL = '<svg width="18" height="16" viewBox="0 0 18 16" aria-hidden="true"><path d="M2 3.5h14v8h-3.5v2.5h-7v-2.5H2z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M6 6.5v2M9 6.5v2M12 6.5v2" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>';
const NW_WIFI = '<svg width="20" height="15" viewBox="0 0 20 15" aria-hidden="true"><circle cx="10" cy="13" r="1.6" fill="currentColor"/><path d="M6.5 10a5 5 0 0 1 7 0M3.5 7a9 9 0 0 1 13 0M1 4a12.5 12.5 0 0 1 18 0" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
const NW_MODEMIC = '<svg width="20" height="15" viewBox="0 0 20 15" aria-hidden="true"><rect x="1.5" y="6" width="17" height="7" rx="2" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M5 9.5h1M8 9.5h1M14 6V2" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';

function nwVerbIcoon(x) {
  if (x.modem) return `<span class="nw-vb">${NW_MODEMIC}<span>${esc(t("nw.modem_kort"))}</span></span>`;
  if (x.verbinding === "kabel") return `<span class="nw-vb">${NW_KABEL}<span>${esc(t("nw.kabel"))}</span></span>`;
  return `<span class="nw-vb wifi">${NW_WIFI}<span>${esc(x.verbinding ? x.verbinding + " GHz" : t("nw.wifi"))}</span></span>`;
}

function nwRij(x, metDeco) {
  const kl = nwKleur(x.deco);
  let sub = x.online ? `<span class="ip">${esc(x.ip || "–")}</span>` : `<span>${esc(t("nw.laatst", { tijd: nwTijd(x.sinds, true) }))}</span>`;
  if (metDeco) sub += `<span class="nw-stip"><i style="background:${kl}"></i>${esc(nwWaar(x))}</span>`;
  if (x.online && !x.modem && x.down + x.up >= 0.001) sub += `<span class="nw-snel2"><span class="d">↓ ${esc(nwSnelTekst(x.down))}</span><span class="u">↑ ${esc(nwSnelTekst(x.up))}</span></span>`;
  return `<button type="button" class="nw-cl${x.online ? "" : " uit"}" data-nw="open" data-mac="${esc(x.mac)}">
      <span class="nw-ic" style="background:${nwTint(kl, 0.13)}" aria-hidden="true">${nwIcoon(x.naam, x.fabrikant)}</span>
      <b>${esc(nwNaam(x))}${x.gast ? ` <span class="nw-tag gast">${esc(t("nw.gast"))}</span>` : ""}</b><small>${sub}</small>
      ${nwVerbIcoon(x)}
    </button>`;
}

function nwSorteer(lijst) {
  const l = lijst.slice();
  if (nwSort === "az") l.sort((a, b) => nwNaam(a).localeCompare(nwNaam(b), locale(), { sensitivity: "base" }));
  else if (nwSort === "ip") l.sort((a, b) => nwIpGetal(a.ip) - nwIpGetal(b.ip));
  else {
    // Drukste: alleen apparaten met echt verkeer (≥ 50 kbit/s) bovenaan op snelheid, de rest vast op naam.
    // Zo springen stille apparaten niet steeds van plek.
    const druk = (x) => (x.down + x.up >= 0.05 ? x.down + x.up : 0);
    l.sort((a, b) => druk(b) - druk(a) || nwNaam(a).localeCompare(nwNaam(b), locale(), { sensitivity: "base" }));
  }
  return l;
}

function nwSorteerKnop() {
  return `<span class="nw-sorteer" role="group" aria-label="${esc(t("nw.sorteer"))}">
      <button type="button" data-nw="sort" data-s="druk" aria-pressed="${nwSort === "druk"}">${esc(t("nw.s_druk"))}</button>
      <button type="button" data-nw="sort" data-s="az" aria-pressed="${nwSort === "az"}">A–Z</button>
      <button type="button" data-nw="sort" data-s="ip" aria-pressed="${nwSort === "ip"}">IP</button></span>`;
}

/* ---------- Het netwerkplaatje ---------- */

function nwToren(cx, cy, h, kl, tel, groot, uit, px = "nw") {
  const w = h * 0.52, r = h * 0.82, x = cx - w / 2, y = cy - h / 2;
  let s = groot ? `<circle cx="${cx}" cy="${cy}" r="${r + 14}" fill="${nwTint(kl, 0.1)}"/>` : "";
  s += `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${uit ? "rgba(140,120,105,.18)" : `url(#${px}bol${kl.slice(1)})`}"/>`;
  s += `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${h}" rx="${(w * 0.42).toFixed(1)}" fill="url(#${px}wit)" stroke="rgba(32,21,14,.18)" stroke-width="1"/>`;
  s += `<ellipse cx="${cx}" cy="${(y + w * 0.28).toFixed(1)}" rx="${(w * 0.42).toFixed(1)}" ry="${(w * 0.13).toFixed(1)}" fill="#3A3330"/>`;
  s += `<rect x="${cx - 3}" y="${(y + h * 0.72).toFixed(1)}" width="6" height="1.8" rx=".9" fill="${uit ? "#E0457B" : kl}"/>`;
  const bx = cx + r * 0.62, by = cy + r * 0.62;
  s += `<rect x="${bx - 15}" y="${by - 10}" width="30" height="20" rx="10" class="nw-badge" stroke="${kl}" stroke-width="1.6"/><text x="${bx}" y="${by + 4}" class="nw-tel" fill="${kl}">${tel}</text>`;
  return s;
}

function nwPlaatje(d) {
  const hoofd = d.decos.find((x) => x.hoofd) || d.decos[0];
  if (!hoofd) return "";
  const rest = d.decos.filter((x) => x !== hoofd);
  const modem = d.modem || 0;
  const W = 362, G = [181, 30], M = [181, modem ? 176 : 150];
  const H = M[1] + 112;
  const kleuren = [NW_HOOFD, NW_MODEM, ...rest.map((x) => nwKleur(x.naam))];
  let s = `<defs><linearGradient id="nwwit" x1="0" x2="1"><stop offset="0" stop-color="#ECE6E0"/><stop offset=".45" stop-color="#FFFFFF"/><stop offset="1" stop-color="#DDD5CD"/></linearGradient>`;
  s += [...new Set(kleuren)].map((k) => `<radialGradient id="nwbol${k.slice(1)}" cx=".5" cy=".45" r=".6"><stop offset="0" stop-color="${k}" stop-opacity=".55"/><stop offset="1" stop-color="${k}" stop-opacity=".16"/></radialGradient>`).join("") + "</defs>";
  // plekken van de andere Deco's
  const plek = rest.length === 1 ? [[300, M[1] - 10]] : rest.length === 2 ? [[300, M[1] - 10], [62, M[1] - 10]]
    : rest.map((_, i) => { const a = Math.PI * (0.05 + 0.9 * (i / Math.max(1, rest.length - 1))); return [181 + 125 * Math.cos(a), M[1] + 20 + 40 * Math.sin(a)]; });
  // lijnen
  s += `<line x1="${G[0]}" y1="${G[1] + 22}" x2="${M[0]}" y2="${M[1] - 58}" stroke="${nwTint(NW_MODEM, 0.5)}" stroke-width="2.5"/>`;
  rest.forEach((x, i) => {
    const [px, py] = plek[i], kl = nwKleur(x.naam);
    const wifi = x.verbinding && !x.verbinding.includes("kabel");
    const dx = px - M[0], dy = py - M[1], len = Math.hypot(dx, dy);
    const a = [M[0] + dx / len * 58, M[1] + dy / len * 58], b = [px - dx / len * 40, py - dy / len * 40];
    s += `<line x1="${a[0].toFixed(1)}" y1="${a[1].toFixed(1)}" x2="${b[0].toFixed(1)}" y2="${b[1].toFixed(1)}" stroke="${nwTint(kl, 0.6)}" stroke-width="2.5" stroke-linecap="round"${wifi ? ' stroke-dasharray="1 6"' : ""}/>`;
  });
  // internet
  s += `<g><circle cx="${G[0]}" cy="${G[1]}" r="26" fill="url(#nwbol${NW_MODEM.slice(1)})"/><circle cx="${G[0]}" cy="${G[1]}" r="13" fill="none" stroke="#fff" stroke-width="2.2"/><ellipse cx="${G[0]}" cy="${G[1]}" rx="5.5" ry="13" fill="none" stroke="#fff" stroke-width="2"/><line x1="${G[0] - 13}" y1="${G[1]}" x2="${G[0] + 13}" y2="${G[1]}" stroke="#fff" stroke-width="2"/></g>`;
  // modem (alleen als Nmap apparaten aan de modem ziet)
  if (modem) {
    const my = 92;
    s += `<g class="nw-klik" data-nw="modem" role="button" tabindex="0" aria-label="${esc(t("nw.modem_aria", { n: modem }))}">
      <rect x="${181 - 46}" y="${my - 15}" width="92" height="30" rx="15" class="nw-modem" stroke="${NW_MODEM}" stroke-width="1.6"/>
      <text x="181" y="${my + 4.5}" class="nw-nm" fill="${NW_MODEM}">${esc(t("nw.modem_kort"))}</text>
      <rect x="${181 + 34}" y="${my - 22}" width="26" height="18" rx="9" class="nw-badge" stroke="${NW_MODEM}" stroke-width="1.4"/><text x="${181 + 47}" y="${my - 9}" class="nw-tel" fill="${NW_MODEM}">${modem}</text></g>`;
  }
  const telHier = (naam) => d.apparaten.filter((x) => x.online && x.deco === naam).length;
  // Deco's
  s += `<g class="nw-klik" data-nw="deco" data-deco="${esc(hoofd.naam)}" role="button" tabindex="0" aria-label="${esc(hoofd.naam)}">${nwToren(M[0], M[1], 58, NW_HOOFD, telHier(hoofd.naam), true, !hoofd.aan)}
    <text x="${M[0]}" y="${M[1] + 80}" class="nw-nm">${esc(nwKort(hoofd.naam))}</text><text x="${M[0]}" y="${M[1] + 94}" class="nw-sub">${esc(t("nw.hoofd"))} · ${esc(nwSnelTekst(hoofd.down + hoofd.up))}</text></g>`;
  rest.forEach((x, i) => {
    const [px, py] = plek[i], kl = nwKleur(x.naam);
    s += `<g class="nw-klik" data-nw="deco" data-deco="${esc(x.naam)}" role="button" tabindex="0" aria-label="${esc(x.naam)}">${nwToren(px, py, 44, kl, telHier(x.naam), false, !x.aan)}
      <text x="${px}" y="${py + 58}" class="nw-nm">${esc(nwKort(x.naam))}</text><text x="${px}" y="${py + 72}" class="nw-sub">${esc(x.aan ? nwSnelTekst(x.down + x.up) : t("nw.deco_uit"))}</text></g>`;
  });
  return `<svg class="nw-topo" viewBox="0 0 ${W} ${H}" role="group" aria-label="${esc(t("nw.plaatje_aria"))}">${s}</svg>`;
}

/* ---------- Overzicht ---------- */

function nwStatus(d) {
  const hoofd = d.decos.find((x) => x.hoofd);
  const uit = d.decos.filter((x) => !x.aan);
  if (hoofd && hoofd.internet === false) return { kl: "rood", tekst: t("nw.st_internet"), deco: hoofd.naam };
  if (uit.length === 1) return { kl: "rood", tekst: t("nw.st_deco_uit", { naam: nwKort(uit[0].naam) }), deco: uit[0].naam };
  if (uit.length > 1) return { kl: "rood", tekst: t("nw.st_decos_uit", { n: uit.length }), deco: uit[0].naam };
  return { kl: "ok", tekst: t("nw.st_ok") };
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
  let html = "";
  if (d.uit) html += `<section class="nw-banner uit"><span class="nw-ic" aria-hidden="true">⚠️</span>
      <span class="nw-banner-t"><span><b>${esc(t(d.uit === 1 ? "nw.uit_1" : "nw.uit_n", { n: d.uit }))}</b><small>${esc(t("nw.uit_uitleg"))}</small></span></span>
      <button type="button" class="chip-knop vol" data-nw="inschakelen" ${nwBezig ? "disabled" : ""}>${esc(t(nwBezig ? "nw.bezig" : "nw.inschakelen"))}</button></section>`;
  html += d.nieuw.slice(0, 3).map((n) => `<section class="nw-banner"><span class="nw-ic" aria-hidden="true">🆕</span>
      <button type="button" class="nw-banner-t" data-nw="open" data-mac="${esc(n.mac)}">
        <span><b>${esc(t("nw.nieuw", { naam: n.naam }))}</b><small>${esc([nwTijd(n.eerst), nwKort(n.deco) || t("nw.modem"), n.verbinding ? nwVerb(n.verbinding) : null].filter(Boolean).join(" · "))}</small></span></button>
      <button type="button" class="chip-knop" data-nw="bekend" data-mac="${esc(n.mac)}">${esc(t("nw.is_bekend"))}</button>
    </section>`).join("");
  const st = nwStatus(d);
  const dn = nwSnel(d.down), up = nwSnel(d.up);
  html += `<section class="card nw-net">
      ${st.deco ? `<button type="button" class="nw-status ${st.kl}" data-nw="deco" data-deco="${esc(st.deco)}"><i></i>${esc(st.tekst)}<span class="nw-pijl">›</span></button>`
        : `<div class="nw-status ${st.kl}"><i></i>${esc(st.tekst)}</div>`}
      <div class="nw-tot">
        <div><i class="d">↓</i><b>${esc(dn.getal)}</b><small>${esc(dn.eenheid)}</small></div>
        <div><i class="u">↑</i><b>${esc(up.getal)}</b><small>${esc(up.eenheid)}</small></div>
      </div>
      ${nwPlaatje(d)}
    </section>`;
  const lijst = nwSorteer(online.filter((x) => nwFilter === "alle" || (nwFilter === "modem" ? x.modem
    : nwFilter === "kabel" ? !x.modem && x.verbinding === "kabel" : !x.modem && x.verbinding !== "kabel")));
  const filters = ["alle", "kabel", "wifi"].concat(d.modem ? ["modem"] : []);
  html += `<section class="card">
      <div class="row"><h2>${esc(t("nw.online_kop"))} <span class="nw-aantal">(${online.length})</span></h2>${nwSorteerKnop()}</div>
      <div class="chips" role="group" aria-label="${esc(t("nw.filter"))}">
        ${filters.map((f) => `<button type="button" class="chip-knop${nwFilter === f ? " vol" : ""}" aria-pressed="${nwFilter === f}" data-nw="filter" data-f="${f}">${esc(t("nw.f_" + f))}</button>`).join("")}
      </div>
      ${lijst.map((x) => nwRij(x, true)).join("") || `<p class="note">${esc(t("nw.geen_hier"))}</p>`}
    </section>`;
  if (offline.length) {
    html += `<section class="card"><button type="button" class="nw-vouw" data-nw="offline" aria-expanded="${nwOfflineOpen}"><h2>${esc(t("nw.offline", { n: offline.length }))}</h2>${nwOfflineOpen ? PIJL_OP : PIJL_NEER}</button>
      ${nwOfflineOpen ? offline.map((x) => nwRij(x, true)).join("") : ""}</section>`;
  }
  html += `<section class="card"><label class="keuze rij"><span class="stack"><b>${esc(t("nw.m_nieuw"))}</b><small>${esc(t(d.melden_kan ? "nw.m_nieuw_uitleg" : "nw.m_geen_telefoon"))}</small></span>
      <input type="checkbox" class="schakel" data-nw="nieuw_melding" ${d.nieuw_melding ? "checked" : ""} ${d.melden_kan ? "" : "disabled"}></label></section>
    <p class="note nw-voet">${esc(t("nw.voet2"))}</p>`;
  el.innerHTML = html;
}

/* ---------- Pagina's: Deco, modem, apparaat ---------- */

function nwOpen(item) {
  const eerste = !nwStapel.length;
  const doe = () => {
    nwNaamBewerk = false;
    nwStapel.push(item);
    if (item.soort === "apparaat") nwApparaat = nwData && nwData.apparaten ? nwData.apparaten.find((x) => x.mac === item.id) || null : null;
    const el = $("nw-detail");
    el.hidden = false;
    $("scherm-netwerk").classList.add("met-detail");
    tekenNwPagina();
    if (!window.matchMedia("(min-width: 900px) and (orientation: landscape)").matches) window.scrollTo(0, 0);
  };
  if (eerste) metOvergang(doe); else doe();
  if (item.soort === "apparaat") {
    haal("api/netwerk/apparaat?mac=" + encodeURIComponent(item.id)).then((x) => {
      const top = nwStapel[nwStapel.length - 1];
      if (top && top.soort === "apparaat" && top.id === item.id) { nwApparaat = x; tekenNwPagina(); }
    }).catch(() => {});
  }
}

function nwSluitAlles() {
  nwStapel = [];
  nwApparaat = null;
  const el = $("nw-detail");
  if (el) { el.hidden = true; el.textContent = ""; }
  const sc = $("scherm-netwerk");
  if (sc) sc.classList.remove("met-detail");
}

function nwTerug() {
  nwNaamBewerk = false;
  if (nwStapel.length > 1) {
    nwStapel.pop();
    nwApparaat = null;
    tekenNwPagina();
    if (!window.matchMedia("(min-width: 900px) and (orientation: landscape)").matches) window.scrollTo(0, 0);
  } else metOvergang(nwSluitAlles);
}

function nwTerugNaar() {
  const vorige = nwStapel[nwStapel.length - 2];
  if (!vorige) return t("tab.netwerk");
  if (vorige.soort === "modem") return t("nw.modem");
  return nwKort(vorige.id);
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

function nwDecoPagina(top) {
  const d = nwData;
  const deco = d && d.decos ? d.decos.find((x) => x.naam === top.id) : null;
  if (!deco) return paginaKop(nwTerugNaar(), nwKort(top.id), "") + `<section class="card leeg">${esc(t("nw.deco_weg"))}</section>`;
  const kl = nwKleur(deco.naam);
  const hier = nwSorteer(d.apparaten.filter((x) => x.online && x.deco === deco.naam));
  const weg = d.apparaten.filter((x) => !x.online && x.deco === deco.naam);
  const verb = deco.hoofd ? t("nw.verb_internet") : deco.via ? t("nw.verb_via", { verb: nwVerb(deco.verbinding).replace(/^./, (c) => c.toLowerCase()), naam: nwKort(deco.via) }) : nwVerb(deco.verbinding);
  const svg = `<svg class="nw-topo klein" viewBox="0 0 120 110" aria-hidden="true"><defs><linearGradient id="nwpwit" x1="0" x2="1"><stop offset="0" stop-color="#ECE6E0"/><stop offset=".45" stop-color="#FFFFFF"/><stop offset="1" stop-color="#DDD5CD"/></linearGradient><radialGradient id="nwpbol${kl.slice(1)}" cx=".5" cy=".45" r=".6"><stop offset="0" stop-color="${kl}" stop-opacity=".55"/><stop offset="1" stop-color="${kl}" stop-opacity=".16"/></radialGradient></defs>${nwToren(60, 55, 50, kl, hier.length, true, !deco.aan, "nwp")}</svg>`;
  return paginaKop(nwTerugNaar(), nwKort(deco.naam), deco.hoofd ? t("nw.hoofd") : t("nw.deco"))
    + `<section class="card nw-decokop" style="background:linear-gradient(135deg, ${nwTint(kl, 0.16)}, transparent 70%)">
        ${svg}
        <dl class="nw-det">
          <dt>${esc(t("nw.status"))}</dt><dd class="${deco.aan ? "ok" : "rood"}">● ${esc(t(deco.aan ? "nw.aan" : "nw.deco_uit"))}</dd>
          <dt>${esc(t("nw.verbinding"))}</dt><dd>${esc(verb)}</dd>
          <dt>${esc(t("nw.nu"))}</dt><dd>↓ ${esc(nwSnelTekst(deco.down))} · ↑ ${esc(nwSnelTekst(deco.up))}</dd>
          ${deco.model ? `<dt>${esc(t("nw.model"))}</dt><dd>${esc(deco.model)}</dd>` : ""}
        </dl>
      </section>
      <section class="card">
        <div class="row"><h2>${esc(t("nw.apparaten_kop"))} <span class="nw-aantal">(${hier.length})</span></h2>${nwSorteerKnop()}</div>
        ${hier.map((x) => nwRij(x, false)).join("") || `<p class="note">${esc(t("nw.geen_hier"))}</p>`}
      </section>
      ${weg.length ? `<section class="card"><h2>${esc(t("nw.offline", { n: weg.length }))}</h2>${weg.map((x) => nwRij(x, false)).join("")}</section>` : ""}
      <section class="card"><h2>${esc(t("nw.deco_gegevens"))}</h2><dl class="nw-det">
        <dt>${esc(t("nw.ip"))}</dt><dd>${esc(deco.ip || "–")}</dd>
        <dt>${esc(t("nw.mac"))}</dt><dd>${esc(deco.mac || "–")}</dd>
        ${deco.versie ? `<dt>${esc(t("nw.firmware"))}</dt><dd>${esc(deco.versie)}</dd>` : ""}
      </dl></section>`;
}

function nwModemPagina() {
  const d = nwData;
  const hier = nwSorteer((d.apparaten || []).filter((x) => x.online && x.modem));
  const weg = (d.apparaten || []).filter((x) => !x.online && x.modem);
  return paginaKop(nwTerugNaar(), t("nw.modem"), t("nw.modem_sub"))
    + `<section class="card">
        <div class="row"><h2>${esc(t("nw.apparaten_kop"))} <span class="nw-aantal">(${hier.length})</span></h2>${nwSorteerKnop()}</div>
        ${hier.map((x) => nwRij(x, false)).join("") || `<p class="note">${esc(t("nw.geen_hier"))}</p>`}
        <p class="note">${esc(t("nw.modem_uitleg"))}</p>
      </section>
      ${weg.length ? `<section class="card"><h2>${esc(t("nw.offline", { n: weg.length }))}</h2>${weg.map((x) => nwRij(x, false)).join("")}</section>` : ""}`;
}

function nwApparaatPagina() {
  const x = nwApparaat;
  if (!x) return paginaKop(nwTerugNaar(), "–", "") + `<section class="card leeg">${esc(t("th.laden"))}</section>`;
  const kan = nwData && nwData.melden_kan;
  const kl = nwKleur(x.deco);
  const status = x.online ? t("nw.online_sinds", { tijd: nwTijd(x.sinds, true) }) : t("nw.offline_sinds", { tijd: nwTijd(x.sinds, true) });
  return paginaKop(nwTerugNaar(), nwNaam(x), x.modem ? t("nw.modem") : [nwVerb(x.verbinding), nwKort(x.deco)].filter(Boolean).join(" · "))
    + `<section class="card" style="background:linear-gradient(135deg, ${nwTint(kl, 0.12)}, transparent 60%)">
        <span class="nw-status-pil${x.online ? "" : " uit"}">● ${esc(status)}</span>
        <dl class="nw-det">
          <dt>${esc(t("nw.ip"))}</dt><dd>${esc(x.ip || "–")}</dd>
          <dt>${esc(t("nw.mac"))}</dt><dd>${esc(x.mac || "–")}</dd>
          <dt>${esc(t("nw.fabrikant"))}</dt><dd>${esc(x.fabrikant || (x.prive ? t("nw.prive") : t("nw.onbekend")))}</dd>
          <dt>${esc(x.modem ? t("nw.aangesloten") : t("nw.deco"))}</dt><dd>${x.modem ? esc(t("nw.modem")) : `<button type="button" class="nw-link" data-nw="deco" data-deco="${esc(x.deco || "")}" style="color:${kl}">${esc(nwKort(x.deco) || "–")}</button>`}</dd>
          ${x.modem ? "" : `<dt>${esc(t("nw.verbinding"))}</dt><dd>${esc(nwVerb(x.verbinding) + (x.gast ? " · " + t("nw.gast") : ""))}</dd>
          <dt>${esc(t("nw.nu"))}</dt><dd>${x.online ? `↓ ${esc(nwSnelTekst(x.down))} · ↑ ${esc(nwSnelTekst(x.up))}` : "–"}</dd>`}
          ${x.eerst ? `<dt>${esc(t("nw.eerst"))}</dt><dd>${esc(nwTijd(x.eerst))}</dd>` : ""}
          ${x.host && x.host !== x.naam ? `<dt>${esc(t("nw.host"))}</dt><dd>${esc(x.host)}</dd>` : ""}
        </dl>
      </section>
      ${nwNaamKaart(x)}
      ${nwOnbekend(x) ? `<section class="card"><h2>${esc(t("nw.wat_is_dit"))}</h2><p class="note">${esc(t(x.prive ? "nw.tip_prive" : x.modem ? (x.fabrikant ? "nw.tip_modem_fab" : "nw.tip_modem") : x.fabrikant ? "nw.tip_fabrikant" : "nw.tip_geen", { fab: x.fabrikant || "", ip: x.ip || "" }))}</p></section>` : ""}
      ${x.modem ? "" : `<section class="card">
        <div class="row"><h2>${esc(t("nw.verkeer_vandaag"))}</h2><span class="note">Mbit/s</span></div>
        ${nwGrafiek(x.vandaag, x.vak_min || 10)}
        <p class="note">${esc(t("nw.grafiek_uitleg", { min: x.vak_min || 10 }))}</p>
      </section>`}
      <section class="card">
        <h2>${esc(t("nw.meldingen"))}</h2>
        <label class="keuze rij"><span class="stack"><b>${esc(t("nw.m_offline"))}</b><small>${esc(t(kan ? "nw.m_offline_uitleg" : "nw.m_geen_telefoon"))}</small></span>
          <input type="checkbox" class="schakel" data-nw="offline_melding" data-mac="${esc(x.mac)}" ${x.melding ? "checked" : ""} ${kan ? "" : "disabled"}></label>
        <label class="keuze rij"><span class="stack"><b>${esc(t("nw.m_bekend"))}</b><small>${esc(t("nw.m_bekend_uitleg"))}</small></span>
          <input type="checkbox" class="schakel" data-nw="bekend" data-mac="${esc(x.mac)}" ${x.bekend ? "checked" : ""}></label>
      </section>`;
}

function nwNaamKaart(x) {
  if (nwNaamBewerk) {
    return `<section class="card"><h2>${esc(t("nw.naam_kop"))}</h2>
      <form class="nw-naam" data-nw-form="naam" data-mac="${esc(x.mac)}">
        <input type="text" class="nw-invoer" name="naam" maxlength="60" value="${esc(x.eigen_naam ? x.naam : (nwOnbekend(x) ? "" : x.naam))}" placeholder="${esc(t("nw.naam_plek"))}" autocomplete="off" enterkeyhint="done">
        <div class="nw-naam-knoppen">
          ${x.eigen_naam ? `<button type="button" class="chip-knop" data-nw="naam_weg" data-mac="${esc(x.mac)}">${esc(t("nw.naam_weg"))}</button>` : ""}
          <button type="button" class="chip-knop" data-nw="naam_stop">${esc(t("nw.annuleren"))}</button>
          <button type="submit" class="chip-knop vol">${esc(t("nw.bewaren"))}</button>
        </div>
      </form>
      <p class="note">${esc(t("nw.naam_bron", { naam: x.naam_bron || "–" }))}</p></section>`;
  }
  return `<section class="card"><div class="row"><span class="stack"><h2>${esc(t("nw.naam_kop"))}</h2>
      <small class="note">${esc(x.eigen_naam ? t("nw.naam_eigen", { naam: x.naam_bron || "–" }) : nwOnbekend(x) ? t("nw.naam_geen") : t(x.modem ? "nw.naam_uit_ha" : "nw.naam_uit_deco"))}</small></span>
      <button type="button" class="chip-knop${nwOnbekend(x) && !x.eigen_naam ? " vol" : ""}" data-nw="naam_geef">${esc(t(x.eigen_naam || !nwOnbekend(x) ? "nw.naam_wijzig" : "nw.naam_geef"))}</button></div></section>`;
}

async function nwNaamBewaren(mac, naam) {
  nwNaamBewerk = false;
  if (nwApparaat && nwApparaat.mac === mac) {
    nwApparaat.eigen_naam = !!naam;
    if (naam) nwApparaat.naam = naam; else nwApparaat.naam = nwApparaat.naam_bron || nwApparaat.naam;
  }
  tekenNwPagina();
  await nwBewaar({ mac, naam });
}

function tekenNwPagina() {
  const el = $("nw-detail");
  const top = nwStapel[nwStapel.length - 1];
  if (!el || !top) return;
  el.innerHTML = top.soort === "deco" ? nwDecoPagina(top) : top.soort === "modem" ? nwModemPagina() : nwApparaatPagina();
}

async function nwBewaar(body) {
  try {
    const r = await fetch("api/netwerk/instellingen", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (!r.ok) throw new Error(r.status);
  } catch (e) { melding(t("th.actie_mis", { fout: e.message })); }
  verversNetwerk();
}

async function nwInschakelen() {
  nwBezig = true;
  tekenNetwerk();
  try {
    const r = await fetch("api/netwerk/inschakelen", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.ok) throw new Error(j.fout || r.status);
    melding(t("nw.ingeschakeld", { n: j.aantal || 0 }));
  } catch (e) { melding(t("nw.inschakelen_mis", { fout: e.message })); }
  nwBezig = false;
  verversNetwerk();
}

/* ---------- Klikken ---------- */

function nwKlik(b) {
  if (b.dataset.a === "sluit") { nwTerug(); return; }
  const a = b.dataset.nw;
  if (a === "open") nwOpen({ soort: "apparaat", id: b.dataset.mac });
  else if (a === "deco" && b.dataset.deco) nwOpen({ soort: "deco", id: b.dataset.deco });
  else if (a === "modem") nwOpen({ soort: "modem", id: "modem" });
  else if (a === "filter") { nwFilter = b.dataset.f; try { localStorage.setItem("nw-filter", nwFilter); } catch (err) { /* geen opslag */ } tekenNetwerk(); }
  else if (a === "sort") { nwSort = b.dataset.s; try { localStorage.setItem("nw-sort", nwSort); } catch (err) { /* geen opslag */ } tekenNetwerk(); if (nwStapel.length) tekenNwPagina(); }
  else if (a === "offline") { nwOfflineOpen = !nwOfflineOpen; tekenNetwerk(); }
  else if (a === "inschakelen") nwInschakelen();
  else if (a === "naam_geef") { nwNaamBewerk = true; tekenNwPagina(); const i = $("nw-detail").querySelector(".nw-invoer"); if (i) { i.focus(); i.select(); } }
  else if (a === "naam_stop") { nwNaamBewerk = false; tekenNwPagina(); }
  else if (a === "naam_weg") nwNaamBewaren(b.dataset.mac, "");
  else if (a === "bekend" && b.tagName === "BUTTON") {
    if (nwData) nwData.nieuw = nwData.nieuw.filter((n) => n.mac !== b.dataset.mac);
    tekenNetwerk();
    nwBewaar({ mac: b.dataset.mac, bekend: true });
  }
}

for (const id of ["nw-main", "nw-detail"]) {
  const el = $(id);
  if (!el) continue;
  el.addEventListener("click", (e) => {
    const b = e.target.closest("[data-nw], [data-a]");
    if (b) nwKlik(b);
  });
  el.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    const g = e.target.closest("g[data-nw]");
    if (g) { e.preventDefault(); nwKlik(g); }
  });
  el.addEventListener("submit", (e) => {
    const f = e.target.closest("form[data-nw-form]");
    if (!f) return;
    e.preventDefault();
    nwNaamBewaren(f.dataset.mac, (f.elements.naam.value || "").trim());
  });
  el.addEventListener("change", (e) => {
    const i = e.target.closest("input[data-nw]");
    if (!i) return;
    if (i.dataset.nw === "nieuw_melding") nwBewaar({ nieuw_melding: i.checked });
    else nwBewaar({ mac: i.dataset.mac, [i.dataset.nw]: i.checked });
  });
}
try {
  const f = localStorage.getItem("nw-filter"); if (["alle", "kabel", "wifi", "modem"].includes(f)) nwFilter = f;
  const s = localStorage.getItem("nw-sort"); if (["druk", "az", "ip"].includes(s)) nwSort = s;
} catch (e) { /* geen opslag */ }
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && nwStapel.length && tab === "netwerk") nwTerug(); });
