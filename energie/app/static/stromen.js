/* Energiestromen op Stroom → Overzicht: drie weergaven met een schakelaar.
   A "gloed"  – vertrouwde indeling, gloeiende buizen met deeltjes
   B "huis"   – het huis groot in het midden, kometen, een lucht die meekleurt
   C "rivier" – van waar naar waar; de breedte is het vermogen
   De SVG wordt alleen opnieuw opgebouwd als de weergave of de set stromen verandert,
   zodat de animaties niet bij elke verversing opnieuw beginnen. Getallen en diktes
   worden ter plekke bijgewerkt. */

const NAAM = { zon: "naam.zon", bat: "naam.batterij", net: "naam.net", huis: "naam.huis" };
const DREMPEL = 15; // watt; daaronder geen stroom tonen
const WEERGAVEN = ["gloed", "huis", "rivier"];
const KV = { zon: "var(--zon)", bat: "var(--bat)", net: "var(--net)", huis: "var(--inkt)" };
const KT = { zon: "var(--zon-tekst)", bat: "var(--bat-tekst)", net: "var(--net-tekst)", huis: "var(--inkt)" };
let stroomSleutel = "";
let laatsteStroom = null;
let stroomModus = (() => {
  try {
    // 1.18: de vertrouwde vierhoek is weer de standaard (eenmalig, daarna telt de eigen keuze weer)
    if (localStorage.getItem("stromen_v18") !== "1") { localStorage.setItem("stromen_v18", "1"); localStorage.setItem("stromen", "gloed"); }
    const m = localStorage.getItem("stromen"); return WEERGAVEN.includes(m) ? m : "gloed";
  } catch (e) { return "gloed"; }
})();

/** Verdeelt de gemeten vermogens over de verbindingen: van welke bron naar welke bestemming. */
function verdeelStromen(v) {
  const pv = Math.max(v.zon, 0);
  let load = Math.max(v.huis, 0);
  const ontlaad = Math.max(v.batterij, 0);
  const laad = Math.max(-v.batterij, 0);
  const afname = Math.max(v.net, 0);
  const terug = Math.max(-v.net, 0);
  const s = {};
  let restZon = pv, restLaad = laad, restTerug = terug, restAfname = afname, restOntlaad = ontlaad;
  const neem = (van, naar, a, b) => { const x = Math.min(a, b); if (x > 0) s[van + ">" + naar] = x; return x; };
  let x = neem("zon", "huis", restZon, load); restZon -= x; load -= x;
  x = neem("zon", "bat", restZon, restLaad); restZon -= x; restLaad -= x;
  x = neem("zon", "net", restZon, restTerug); restZon -= x; restTerug -= x;
  x = neem("bat", "huis", restOntlaad, load); restOntlaad -= x; load -= x;
  x = neem("bat", "net", restOntlaad, restTerug); restOntlaad -= x; restTerug -= x;
  x = neem("net", "huis", restAfname, load); restAfname -= x; load -= x;
  x = neem("net", "bat", restAfname, restLaad); restAfname -= x; restLaad -= x;
  return s;
}

/* ---------- Hulpjes ---------- */

const f1 = (x) => (+x).toFixed(1);
function kort(w) {
  w = Math.abs(w || 0);
  if (w >= 1000) return (w / 1000).toLocaleString(locale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + " kW";
  return Math.round(w) + " W";
}
function waarden(v) {
  return { zon: Math.max(v.zon, 0), bat: Math.abs(v.batterij), net: Math.abs(v.net), huis: Math.max(v.huis, 0) };
}
function namen(c) {
  const v = c.v;
  return {
    zon: t("node.zon"),
    bat: t("node.batterij") + (c.soc != null ? " " + Math.round(c.soc) + "%" : ""),
    net: t(v.net > DREMPEL ? "node.afname" : v.net < -DREMPEL ? "node.terug" : "node.net"),
    huis: t("node.huis"),
  };
}
const emmer = (w) => (w < 500 ? 0 : w < 1500 ? 1 : 2);
const dikte = (w) => Math.min(w / 1000, 3);
function rng(zaad) { let s = zaad; return () => ((s = (s * 16807) % 2147483647) / 2147483647); }

/** Iconen, gecentreerd rond 0,0. */
function ico(soort, kleur, s) {
  const st = `style="stroke:${kleur}"`;
  if (soort === "zon") {
    let r = "";
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4;
      r += `<line x1="${f1(9 * Math.cos(a))}" y1="${f1(9 * Math.sin(a))}" x2="${f1(12.5 * Math.cos(a))}" y2="${f1(12.5 * Math.sin(a))}"/>`;
    }
    return `<g transform="scale(${s})"><circle r="6" style="fill:var(--zon)"/><g style="stroke:var(--zon)" stroke-width="2" stroke-linecap="round">${r}</g></g>`;
  }
  if (soort === "huis") {
    return `<g transform="scale(${s})" fill="none" ${st} stroke-width="2" stroke-linejoin="round" stroke-linecap="round">` +
      '<path d="M-11 0 L0-10 L11 0"/><path d="M-8-2 V10 H8 V-2"/><rect x="-2.5" y="3" width="5" height="7" fill="#F2B21B" stroke="none"/></g>';
  }
  if (soort === "net") {
    return `<g transform="scale(${s})" fill="none" ${st} stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">` +
      '<path d="M-7 12 L0-12 L7 12"/><path d="M-9-6 H9"/><path d="M-6 0 H6"/><path d="M-4.5 5 L4.5 12 M4.5 5 L-4.5 12"/></g>';
  }
  // batterij, met vulling naar de laadtoestand
  return `<g transform="scale(${s})"><g fill="none" ${st} stroke-width="2" stroke-linejoin="round"><rect x="-7" y="-11" width="14" height="22" rx="3"/><path d="M-3-13 H3"/></g>` +
    '<rect data-vul x="-4" y="8" width="8" height="0" rx="1.5" style="fill:var(--bat)"/></g>';
}

function deeltjeAnim(pad, dur, begin, extra) {
  return `<animateMotion path="${pad}" dur="${dur}s" begin="${begin}s" repeatCount="indefinite"${extra || ""}/>` +
    `<animate attributeName="opacity" values="0;1;1;0" keyTimes="0;.14;.82;1" dur="${dur}s" begin="${begin}s" repeatCount="indefinite"/>`;
}

const FILTERS =
  '<filter id="fl-gl" x="-80%" y="-80%" width="260%" height="260%"><feGaussianBlur stdDeviation="3.5" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>' +
  '<filter id="fl-zacht" x="-100%" y="-100%" width="300%" height="300%"><feGaussianBlur stdDeviation="14"/></filter>';

/** Werkt de gedeelde stukjes bij: waarden, namen, batterijvulling en de dikte van de stromen. */
function werkAlgemeen(el, c) {
  const w = waarden(c.v), n = namen(c);
  el.querySelectorAll("[data-w]").forEach((x) => { x.textContent = kort(w[x.dataset.w]); });
  el.querySelectorAll("[data-l]").forEach((x) => { x.textContent = n[x.dataset.l]; });
  const soc = c.soc != null ? Math.max(0, Math.min(100, c.soc)) / 100 : 0;
  el.querySelectorAll("[data-vul]").forEach((x) => { x.setAttribute("y", f1(8.5 - 17 * soc)); x.setAttribute("height", f1(17 * soc)); });
  el.querySelectorAll("[data-d]").forEach((x) => {
    const sw = (+x.dataset.basis + dikte(c.stromen[x.dataset.d] || 0) * +x.dataset.per) * +x.dataset.f;
    x.setAttribute("stroke-width", f1(sw));
  });
}

/* ---------- A · Gloed ---------- */

const PA = { zon: [165, 62], bat: [62, 166], net: [268, 166], huis: [165, 248] };
const RA = 38;

function socBoog(x, y, rr, soc) {
  const p = Math.max(0.001, Math.min(0.999, (soc || 0) / 100));
  const a0 = -Math.PI / 2, a1 = a0 + 2 * Math.PI * p;
  return `M${f1(x + rr * Math.cos(a0))},${f1(y + rr * Math.sin(a0))} A${rr},${rr} 0 ${p > 0.5 ? 1 : 0} 1 ${f1(x + rr * Math.cos(a1))},${f1(y + rr * Math.sin(a1))}`;
}

function bouwGloed(c) {
  const P = PA, R = RA;
  let d = "<defs>" + FILTERS;
  for (const [k] of c.actief) {
    const [a, b] = k.split(">");
    d += `<linearGradient id="fl-g-${a}-${b}" gradientUnits="userSpaceOnUse" x1="${P[a][0]}" y1="${P[a][1]}" x2="${P[b][0]}" y2="${P[b][1]}">` +
      `<stop offset="0" style="stop-color:${KV[a]}"/><stop offset="1" style="stop-color:${KV[b]}"/></linearGradient>`;
  }
  d += "</defs>";
  for (const [a, b] of [["zon", "bat"], ["zon", "net"], ["zon", "huis"], ["bat", "net"], ["bat", "huis"], ["net", "huis"]]) {
    d += `<line class="fl-basis" x1="${P[a][0]}" y1="${P[a][1]}" x2="${P[b][0]}" y2="${P[b][1]}"/>`;
  }
  for (const [k, w] of c.actief) {
    const [a, b] = k.split(">");
    let [x1, y1] = P[a], [x2, y2] = P[b];
    const L = Math.hypot(x2 - x1, y2 - y1), ux = (x2 - x1) / L, uy = (y2 - y1) / L;
    x1 += ux * R; y1 += uy * R; x2 -= ux * R; y2 -= uy * R;
    const pad = `M${f1(x1)},${f1(y1)} L${f1(x2)},${f1(y2)}`;
    const g = `url(#fl-g-${a}-${b})`;
    d += `<path d="${pad}" stroke="${g}" data-d="${k}" data-basis="3" data-per="3" data-f="2.4" stroke-linecap="round" opacity=".2" filter="url(#fl-zacht)"/>`;
    d += `<path d="${pad}" stroke="${g}" data-d="${k}" data-basis="3" data-per="3" data-f="1" stroke-linecap="round" opacity=".6"/>`;
    if (!c.rustig) {
      d += `<path d="${pad}" class="fl-glans" data-d="${k}" data-basis="3" data-per="3" data-f=".25" stroke-linecap="round" stroke-dasharray="6 14">` +
        `<animate attributeName="stroke-dashoffset" from="40" to="0" dur="${f1(Math.max(0.5, 1.6 - w / 2000))}s" repeatCount="indefinite"/></path>`;
      const n = 3 + Math.floor(Math.min(w, 2500) / 400), dur = Math.max(1, 2.6 - w / 1500).toFixed(2);
      for (let i = 0; i < n; i++) {
        d += `<circle r="${f1(2.2 + Math.min(w / 1000, 2))}" style="fill:${KV[a]}" filter="url(#fl-gl)" opacity="0">${deeltjeAnim(pad, dur, ((i * dur) / n).toFixed(2))}</circle>`;
      }
    }
  }
  const wn = waarden(c.v);
  for (const k of ["zon", "bat", "net", "huis"]) {
    const [x, y] = P[k];
    const actief = wn[k] > DREMPEL;
    if (actief) {
      const r2 = R + 8 + Math.min(wn[k] / 1000, 2.5) * 5;
      d += `<circle cx="${x}" cy="${y}" r="${f1(r2)}" style="fill:${KV[k]}" opacity=".28" filter="url(#fl-zacht)">` +
        (c.rustig ? "" : `<animate attributeName="r" values="${f1(r2 - 4)};${f1(r2 + 10)};${f1(r2 - 4)}" dur="2.6s" repeatCount="indefinite"/>` +
          `<animate attributeName="opacity" values=".18;.55;.18" dur="2.6s" repeatCount="indefinite"/>`) + "</circle>";
      if (!c.rustig) d += `<circle cx="${x}" cy="${y}" r="${R}" fill="none" style="stroke:${KV[k]}" stroke-width="2" opacity="0">` +
        `<animate attributeName="r" values="${R};${R + 16}" dur="2.6s" repeatCount="indefinite"/><animate attributeName="opacity" values=".55;0" dur="2.6s" repeatCount="indefinite"/></circle>`;
    }
    d += `<circle class="fl-bol" cx="${x}" cy="${y}" r="${R}" style="stroke:${KV[k]}" stroke-width="${actief ? 3 : 1.6}" stroke-opacity="${actief ? 1 : 0.45}"/>`;
    if (k === "bat") d += `<path data-soc d="" fill="none" style="stroke:var(--bat)" stroke-width="3.5" stroke-linecap="round"/>`;
    const draai = k === "zon" && actief && !c.rustig
      ? '<animateTransform attributeName="transform" type="rotate" from="0" to="360" dur="18s" repeatCount="indefinite"/>' : "";
    d += `<circle class="fl-icobg" cx="${x}" cy="${y - 12}" r="14"/><g transform="translate(${x},${y - 12})"><g>${ico(k, "#20150E", 0.82)}${draai}</g></g>`;
    d += `<text class="fl-waarde" x="${x}" y="${y + 17}" data-w="${k}"></text>`;
    const ly = k === "zon" ? y - R - 10 : y + R + 18;
    d += `<text class="fl-naam" x="${x}" y="${ly}" style="fill:${KT[k]}" data-l="${k}"></text>`;
  }
  return { w: 330, h: 318, svg: d };
}

function werkGloed(el, c) {
  const s = el.querySelector("[data-soc]");
  if (s) {
    s.setAttribute("d", socBoog(PA.bat[0], PA.bat[1], RA + 6, c.soc));
    s.setAttribute("visibility", c.soc ? "visible" : "hidden");
  }
}

/* ---------- B · Huis in het midden ---------- */

const PB = { zon: [165, 64], bat: [44, 138], net: [286, 138], huis: [165, 252] };

function boogB(a, b) {
  const [x1, y1] = PB[a], [x2, y2] = PB[b];
  let cx = (x1 + x2) / 2, cy;
  if (a === "huis" || b === "huis") cy = (y1 + y2) / 2;
  else cy = Math.min(y1, y2) + 8;
  if (a === "zon" || b === "zon") {
    cx = (x1 + x2) / 2 + ((a === "net" || b === "net") ? 40 : (a === "bat" || b === "bat") ? -40 : 0);
    cy = (y1 + y2) / 2;
  }
  return `M${f1(x1)},${f1(y1)} Q${f1(cx)},${f1(cy)} ${f1(x2)},${f1(y2)}`;
}

function bouwHuis(c) {
  const W = 330, H = 352, [hx, hy] = PB.huis;
  let d = "<defs>" + FILTERS +
    `<radialGradient id="fl-lucht" cx="50%" cy="0%" r="90%"><stop offset="0" style="stop-color:var(${c.nacht ? "--fl-nacht" : "--fl-dag"})"/>` +
    `<stop offset="1" style="stop-color:var(${c.nacht ? "--fl-nacht" : "--fl-dag"})" stop-opacity="0"/></radialGradient>`;
  for (const k of ["zon", "bat", "net"]) {
    d += `<radialGradient id="fl-komeet-${k}"><stop offset="0" stop-color="#fff"/><stop offset=".35" style="stop-color:${KV[k]}"/><stop offset="1" style="stop-color:${KV[k]}" stop-opacity="0"/></radialGradient>`;
  }
  d += "</defs>";
  d += `<rect x="0" y="0" width="${W}" height="${H}" rx="18" fill="url(#fl-lucht)"/>`;
  if (c.nacht) {
    const r = rng(7);
    for (let i = 0; i < 26; i++) {
      const x = 8 + r() * (W - 16), y = 6 + r() * 114, rad = 0.5 + r() * 0.9, du = 2 + r() * 3, be = r() * 3;
      d += `<circle class="fl-ster" cx="${x.toFixed(0)}" cy="${y.toFixed(0)}" r="${f1(rad)}" opacity=".5">` +
        (c.rustig ? "" : `<animate attributeName="opacity" values=".15;.8;.15" dur="${f1(du)}s" begin="${f1(be)}s" repeatCount="indefinite"/>`) + "</circle>";
    }
  }
  for (const a of ["zon", "bat", "net"]) d += `<path class="fl-baan" d="${boogB(a, "huis")}"/>`;
  for (const [a, b] of [["bat", "net"], ["zon", "bat"], ["zon", "net"]]) d += `<path class="fl-basis" d="${boogB(a, b)}"/>`;
  for (const [k, w] of c.actief) {
    const [a, b] = k.split(">");
    const pad = boogB(a, b);
    const dik = 2 + dikte(w) * 2.2;
    d += `<path d="${pad}" fill="none" style="stroke:${KV[a]}" data-d="${k}" data-basis="2" data-per="2.2" data-f="3" opacity=".24" filter="url(#fl-zacht)"/>`;
    d += `<path d="${pad}" fill="none" style="stroke:${KV[a]}" data-d="${k}" data-basis="2" data-per="2.2" data-f="1" stroke-linecap="round" opacity=".75"/>`;
    if (!c.rustig) {
      const n = 2 + Math.floor(Math.min(w, 2500) / 700), dur = Math.max(1.1, 2.8 - w / 1400).toFixed(2);
      for (let i = 0; i < n; i++) {
        d += `<g opacity="0"><ellipse rx="${(9 + dik).toFixed(0)}" ry="${f1(2.5 + dik / 3)}" fill="url(#fl-komeet-${a})"/>` +
          `<circle r="${f1(1.8 + dik / 3)}" fill="#fff" style="stroke:${KV[a]}" stroke-width="1" filter="url(#fl-gl)"/>` +
          deeltjeAnim(pad, dur, ((i * dur) / n).toFixed(2), ' rotate="auto"') + "</g>";
      }
    }
  }
  const wn = waarden(c.v);
  for (const k of ["zon", "bat", "net"]) {
    const [x, y] = PB[k];
    const actief = wn[k] > DREMPEL;
    if (actief) d += `<circle cx="${x}" cy="${y}" r="34" style="fill:${KV[k]}" opacity=".25" filter="url(#fl-zacht)"/>`;
    d += `<circle class="fl-bol" cx="${x}" cy="${y}" r="24" style="stroke:${KV[k]}" stroke-width="${actief ? 2.5 : 1.4}" stroke-opacity="${actief ? 1 : 0.45}"/>`;
    d += `<g transform="translate(${x},${y})">${ico(k, KV[k], 0.9)}</g>`;
    // zon: naam bovenaan, waarde tussen naam en bol; batterij en net: naam en waarde eronder
    const ty = k === "zon" ? y - 47 : y + 40;
    d += `<text class="fl-naam klein" x="${x}" y="${ty}" style="fill:${KT[k]}" data-l="${k}"></text>`;
    d += `<text class="fl-waarde klein" x="${x}" y="${k === "zon" ? y - 31 : ty + 17}" opacity="${actief ? 1 : 0.5}" data-w="${k}"></text>`;
  }
  const gr = 46 + Math.min(wn.huis / 1000, 2) * 6;
  d += `<circle cx="${hx}" cy="${hy}" r="${(gr + 18).toFixed(0)}" style="fill:var(--oranje)" opacity=".16" filter="url(#fl-zacht)">` +
    (c.rustig ? "" : '<animate attributeName="opacity" values=".1;.24;.1" dur="3s" repeatCount="indefinite"/>') + "</circle>";
  d += `<circle class="fl-bol huis" cx="${hx}" cy="${hy}" r="${gr.toFixed(0)}" stroke-width="3"/>`;
  d += `<g transform="translate(${hx},${hy - 16})">${ico("huis", "var(--inkt)", 1.25)}</g>`;
  d += `<text class="fl-waarde groot" x="${hx}" y="${hy + 20}" data-w="huis"></text>`;
  d += `<text class="fl-naam" x="${hx}" y="${(hy + gr + 22).toFixed(0)}" style="fill:var(--inkt)" data-l="huis"></text>`;
  return { w: W, h: H, svg: d };
}

/* ---------- C · Rivier ---------- */

const LINKS = ["zon", "bat", "net"], RECHTS = ["huis", "bat", "net"];
const RV = { huis: "var(--oranje)", bat: "var(--bat)", net: "var(--net)" };
const RT = { huis: "var(--inkt)", bat: "var(--bat-tekst)", net: "var(--net-tekst)" };
const RW = 330, RXL = 92, RXR = RW - 86, SCHAAL = 70 / 1000, GAT = 16;

function legRivier(c) {
  const uit = {}, naar = {};
  for (const k of LINKS) uit[k] = 0;
  for (const k of RECHTS) naar[k] = 0;
  for (const [k, w] of c.actief) { const [a, b] = k.split(">"); uit[a] += w; naar[b] += w; }
  const blok = (lijst, val) => {
    let y = 30; const pos = {};
    for (const k of lijst) { const h = val[k] * SCHAAL; pos[k] = { y, h, vrij: y }; y += Math.max(h, 30) + GAT; }
    return { pos, eind: y };
  };
  const L = blok(LINKS, uit), R = blok(RECHTS, naar);
  // links gestapeld in de volgorde van de bestemmingen, rechts in de volgorde van de bronnen: zo kruisen de banden zo min mogelijk
  const ya = {}, yb = {};
  const op = (lijst, i) => [...c.actief].sort((p, q) => lijst.indexOf(p[0].split(">")[i]) - lijst.indexOf(q[0].split(">")[i]));
  for (const [k, w] of op(RECHTS, 1)) { const a = k.split(">")[0]; ya[k] = L.pos[a].vrij; L.pos[a].vrij += w * SCHAAL; }
  for (const [k, w] of op(LINKS, 0)) { const b = k.split(">")[1]; yb[k] = R.pos[b].vrij; R.pos[b].vrij += w * SCHAAL; }
  const banden = {};
  for (const [k, w] of c.actief) {
    const h = w * SCHAAL;
    const x0 = RXL + 8, y0 = ya[k], x1 = RXR, y1 = yb[k];
    const mx = (x0 + x1) / 2;
    banden[k] = {
      d: `M${x0},${f1(y0)} C${mx},${f1(y0)} ${mx},${f1(y1)} ${x1},${f1(y1)} L${x1},${f1(y1 + h)} C${mx},${f1(y1 + h)} ${mx},${f1(y0 + h)} ${x0},${f1(y0 + h)} Z`,
      tx: x0 + 8, ty: y0 + h / 2 + 4, h,
    };
  }
  return { uit, naar, L: L.pos, R: R.pos, banden, h: Math.max(L.eind, R.eind) + 4 };
}

function bouwRivier(c) {
  let d = "<defs>";
  for (const [k] of c.actief) {
    const [a, b] = k.split(">");
    const id = a + "-" + b;
    d += `<linearGradient id="fl-r-${id}" x1="0" x2="1"><stop offset="0" style="stop-color:${KV[a]}"/><stop offset="1" style="stop-color:${RV[b]}"/></linearGradient>`;
    if (!c.rustig) {
      d += `<linearGradient id="fl-gl-${id}" x1="0" x2="1"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".5" stop-color="#fff" stop-opacity=".55"/><stop offset="1" stop-color="#fff" stop-opacity="0"/>` +
        '<animate attributeName="x1" values="-1;1" dur="2.4s" repeatCount="indefinite"/><animate attributeName="x2" values="0;2" dur="2.4s" repeatCount="indefinite"/></linearGradient>';
    }
  }
  d += '<filter id="fl-rz"><feGaussianBlur stdDeviation="6"/></filter></defs>';
  for (const [k] of c.actief) {
    const id = k.replace(">", "-");
    d += `<path data-band="${k}" fill="url(#fl-r-${id})" opacity=".35" filter="url(#fl-rz)"/>`;
    d += `<path data-band="${k}" fill="url(#fl-r-${id})" opacity=".85"/>`;
    if (!c.rustig) d += `<path data-band="${k}" fill="url(#fl-gl-${id})" opacity=".7"/>`;
    d += `<text class="fl-bandtekst" data-bt="${k}"></text>`;
  }
  for (const k of LINKS) {
    d += `<rect data-lr="${k}" x="${RXL}" width="8" rx="3" style="fill:${KV[k]}"/>`;
    d += `<text class="fl-naam klein" data-ln="${k}" x="${RXL - 8}" text-anchor="end" style="fill:${KT[k]}"></text>`;
    d += `<text class="fl-waarde klein" data-lw="${k}" x="${RXL - 8}" text-anchor="end"></text>`;
  }
  for (const k of RECHTS) {
    d += `<rect data-rr="${k}" x="${RXR}" width="8" rx="3" style="fill:${RV[k]}"/>`;
    d += `<text class="fl-naam klein" data-rn="${k}" x="${RXR + 14}" text-anchor="start" style="fill:${RT[k]}"></text>`;
    d += `<text class="fl-waarde klein" data-rw="${k}" x="${RXR + 14}" text-anchor="start"></text>`;
  }
  d += `<text class="fl-kop" x="${RXL}" y="14">${t("flow.van")}</text><text class="fl-kop" x="${RXR}" y="14">${t("flow.naar")}</text>`;
  return { w: RW, h: legRivier(c).h, svg: d };
}

function werkRivier(el, c) {
  const l = legRivier(c);
  el.setAttribute("viewBox", `0 0 ${RW} ${l.h.toFixed(0)}`);
  el.querySelectorAll("[data-band]").forEach((x) => { const b = l.banden[x.dataset.band]; if (b) x.setAttribute("d", b.d); });
  el.querySelectorAll("[data-bt]").forEach((x) => {
    const b = l.banden[x.dataset.bt];
    if (!b) return;
    x.setAttribute("x", f1(b.tx)); x.setAttribute("y", f1(b.ty));
    x.textContent = kort(c.stromen[x.dataset.bt]);
    x.setAttribute("visibility", b.h > 14 ? "visible" : "hidden");
  });
  const n = namen(c);
  const naamL = { zon: n.zon, bat: n.bat, net: t("node.net") };
  const naamR = { huis: t("node.huis"), bat: t("node.batterij"), net: t("node.terug") };
  const zijde = (pos, val, r, nm, w, naamTekst) => {
    for (const k of Object.keys(pos)) {
      const p = pos[k], hm = Math.max(p.h, 30), aan = val[k] > 0;
      const rect = el.querySelector(`[${r}="${k}"]`);
      rect.setAttribute("y", f1(p.y)); rect.setAttribute("height", f1(Math.max(p.h, 3)));
      rect.setAttribute("opacity", p.h > 2 ? 1 : 0.3);
      const tn = el.querySelector(`[${nm}="${k}"]`), tw = el.querySelector(`[${w}="${k}"]`);
      tn.setAttribute("y", f1(p.y + hm / 2 - 2)); tn.setAttribute("opacity", aan ? 1 : 0.55); tn.textContent = naamTekst[k];
      tw.setAttribute("y", f1(p.y + hm / 2 + 13)); tw.setAttribute("opacity", aan ? 1 : 0.45); tw.textContent = kort(val[k]);
    }
  };
  zijde(l.L, l.uit, "data-lr", "data-ln", "data-lw", naamL);
  zijde(l.R, l.naar, "data-rr", "data-rn", "data-rw", naamR);
}

const WEERGAVE = {
  gloed: { bouw: bouwGloed, werk: werkGloed },
  huis: { bouw: bouwHuis, werk: null },
  rivier: { bouw: bouwRivier, werk: werkRivier },
};

/* ---------- Tekenen ---------- */

function rustigeBeweging() {
  return !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
}

function tekenStromen(v, interval) {
  laatsteStroom = { v, interval };
  const stromen = verdeelStromen(v);
  const actief = Object.entries(stromen).filter(([, w]) => w >= DREMPEL).sort((a, b) => (a[0] < b[0] ? -1 : 1));
  const zinnen = actief.map(([k, w]) => {
    const [van, naar] = k.split(">");
    return t("flow.stroom", { w: watt(w), van: t(NAAM[van]), naar: t(NAAM[naar]) });
  });
  const el = $("flow");
  el.setAttribute("aria-label", t("flow.aria", { lijst: zinnen.join(", ") || t("flow.geen") }));

  const deel = document.documentElement.dataset.dagdeel;
  const c = {
    v, stromen, actief,
    soc: v.laadtoestand != null ? Math.max(0, Math.min(100, v.laadtoestand)) : null,
    rustig: rustigeBeweging(),
    nacht: Math.max(v.zon, 0) < DREMPEL && deel !== "dag" && deel !== "ochtend",
  };
  const sleutel = [stroomModus, actief.map(([k, w]) => k + ":" + emmer(w)).join(","), c.nacht, c.rustig, TAAL].join("|");
  if (sleutel !== stroomSleutel) {
    stroomSleutel = sleutel;
    const r = WEERGAVE[stroomModus].bouw(c);
    el.setAttribute("viewBox", `0 0 ${r.w} ${r.h.toFixed(0)}`);
    el.dataset.weergave = stroomModus;
    el.innerHTML = r.svg;
  }
  werkAlgemeen(el, c);
  const werk = WEERGAVE[stroomModus].werk;
  if (werk) werk(el, c);
}

/* ---------- Schakelaar ---------- */

function zetStroomKnoppen() {
  document.querySelectorAll("[data-flow]").forEach((b) => {
    const aan = b.dataset.flow === stroomModus;
    b.setAttribute("aria-checked", String(aan));
    b.tabIndex = aan ? 0 : -1;
    b.title = t("flow." + b.dataset.flow);
    b.setAttribute("aria-label", t("flow." + b.dataset.flow));
  });
}

function kiesStroomWeergave(m, focus) {
  if (!WEERGAVEN.includes(m)) return;
  const wissel = m !== stroomModus;
  stroomModus = m;
  try { localStorage.setItem("stromen", m); } catch (e) { /* geen opslag */ }
  zetStroomKnoppen();
  if (focus) { const b = document.querySelector(`[data-flow="${m}"]`); if (b) b.focus(); }
  if (!wissel || !laatsteStroom) return;
  const el = $("flow");
  const doe = () => { stroomSleutel = ""; tekenStromen(laatsteStroom.v, laatsteStroom.interval); el.classList.remove("wissel"); };
  if (rustigeBeweging()) { doe(); return; }
  el.classList.add("wissel");
  setTimeout(doe, 180);
}

document.querySelectorAll("[data-flow]").forEach((b) => {
  b.addEventListener("click", () => kiesStroomWeergave(b.dataset.flow));
  b.addEventListener("keydown", (e) => {
    const i = WEERGAVEN.indexOf(stroomModus);
    if (e.key === "ArrowRight" || e.key === "ArrowDown") { e.preventDefault(); kiesStroomWeergave(WEERGAVEN[(i + 1) % 3], true); }
    if (e.key === "ArrowLeft" || e.key === "ArrowUp") { e.preventDefault(); kiesStroomWeergave(WEERGAVEN[(i + 2) % 3], true); }
  });
});
zetStroomKnoppen();
