import { drawDisc } from './pins.js';

// Karttamerkit lajeittain (canvasilla piirretyt, sovelluksen omat; suni-ui ei sisällä karttamerkkejä).
export const KIND_STYLE = {
  camera: { color: '#FEB70C', glyph: '📷', prio: 0, label: 'Nopeuskamera' },
  accident: { color: '#E8304A', glyph: '💥', prio: 1, label: 'Onnettomuus' },
  disruption: { color: '#FF8C2B', glyph: '⚠️', prio: 1, label: 'Liikennehäiriö' },
  jam: { color: '#D8435E', glyph: '🚗', prio: 2, label: 'Ruuhka' },
  roadwork: { color: '#FFC23D', glyph: '🚧', prio: 3, label: 'Tietyö' },
  rest: { color: '#2E7DD7', glyph: 'P', prio: 4, label: 'Levähdysalue' },
  services: { color: '#2E7DD7', glyph: 'H', prio: 4, label: 'Huoltoalue' },
  fuel: { color: '#1E64C8', glyph: '⛽', prio: 5, label: 'Huoltoasema' },
  weather: { color: '#FEB70C', glyph: '⚠️', prio: 1, label: 'Huono ajokeli' },
  camp: { color: '#2E9E5B', glyph: '⛺', prio: 6, label: 'Leirintäalue' },
  caravan: { color: '#2E9E5B', glyph: '🚐', prio: 6, label: 'Matkailuvaunualue' },
};

// Huoltoaseman opastemerkki (Pekan valinta 10.12.2026): sininen neliö, valkoinen reunus ja polttoainemittari.
const FUEL_SVG =
  '<svg class="fuel-sign" viewBox="0 0 24 24" aria-hidden="true"><rect x="1" y="1" width="22" height="22" rx="2.5" fill="#1E64C8" stroke="#fff" stroke-width="1.2"/><g transform="translate(1.2 .2) scale(.9)"><path d="M7 5.5h8.5a1 1 0 0 1 1 1V19H6V6.5a1 1 0 0 1 1-1z" fill="#fff"/><rect x="8.3" y="7.6" width="6" height="4" rx=".6" fill="#1E64C8"/><path d="M5 19h12.5v1.6H5z" fill="#fff"/><path d="M16.5 9.5h1.4a1 1 0 0 1 1 1v6a1.2 1.2 0 0 0 2.4 0V9.8l-2-2.3" fill="none" stroke="#fff" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></g></svg>';

function drawFuel(g, s) {
  const k = s / 24;
  g.save();
  g.scale(k, k);
  g.fillStyle = '#1E64C8';
  g.strokeStyle = '#fff';
  g.lineWidth = 1.2;
  g.beginPath();
  g.roundRect(1, 1, 22, 22, 2.5);
  g.fill();
  g.stroke();
  g.translate(1.2, 0.2);
  g.scale(0.9, 0.9);
  g.fillStyle = '#fff';
  g.fill(new Path2D('M7 5.5h8.5a1 1 0 0 1 1 1V19H6V6.5a1 1 0 0 1 1-1z'));
  g.fill(new Path2D('M5 19h12.5v1.6H5z'));
  g.fillStyle = '#1E64C8';
  g.beginPath();
  g.roundRect(8.3, 7.6, 6, 4, 0.6);
  g.fill();
  g.strokeStyle = '#fff';
  g.lineWidth = 1.5;
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.stroke(new Path2D('M16.5 9.5h1.4a1 1 0 0 1 1 1v6a1.2 1.2 0 0 0 2.4 0V9.8l-2-2.3'));
  g.restore();
}

export function drawIcon(kind, px = 34) {
  const ratio = 2;
  const s = px * ratio;
  const c = document.createElement('canvas');
  c.width = c.height = s;
  const g = c.getContext('2d');
  if (kind === 'fuel') {
    drawFuel(g, s);
    return { data: g.getImageData(0, 0, s, s), ratio };
  }
  const st = KIND_STYLE[kind];
  g.beginPath();
  g.arc(s / 2, s / 2, s / 2 - 3 * ratio, 0, Math.PI * 2);
  g.fillStyle = '#0b1630';
  g.fill();
  g.lineWidth = 3 * ratio;
  g.strokeStyle = st.color;
  g.stroke();
  g.fillStyle = st.color;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = `700 ${Math.round(s * 0.46)}px -apple-system, system-ui, sans-serif`;
  g.fillText(st.glyph, s / 2, s / 2 + ratio);
  return { data: g.getImageData(0, 0, s, s), ratio };
}

/** Sama merkki HTML:ään (kortit, listat). */
// Suomen nopeusvalvontamerkki (keltainen neliö, musta kamera), Pekan toive 10.12.2026 yläpalkkiin ja listoihin.
export const CAMERA_SIGN_SVG =
  '<svg class="cam-sign" viewBox="0 0 40 40" aria-hidden="true"><rect x="1.5" y="1.5" width="37" height="37" rx="4" fill="#F5A800" stroke="#111" stroke-width="2.2"/><rect x="8" y="10" width="16" height="22" rx="2.5" fill="#111"/><circle cx="20" cy="15" r="2.2" fill="none" stroke="#F5A800" stroke-width="1.3"/><circle cx="14.5" cy="25" r="4.2" fill="#111" stroke="#F5A800" stroke-width="1.6"/><path d="M25.5 13.5h1.6v15h-1.6zM28.3 15h1.6v12h-1.6zM31 18h2.8v6H31z" fill="#111"/></svg>';

// Listojen ja tietoikkunan kuvakkeet (Pekka 11.12.): pisaran sisältö ilman pisaraa, koska pisaran yläosa leikkautui.
// Poikkeukset: kamera, jonka rajoitusta ei tiedetä, ja huoltoasema pitävät neliön liikennemerkkinsä.
const discUrl = {};
function discImage(kind, limit, type) {
  const id = `${kind}-${limit || 0}-${type || ''}`;
  if (!discUrl[id]) {
    const { data } = drawDisc(kind, { limit, type });
    const c = document.createElement('canvas');
    c.width = data.width;
    c.height = data.height;
    c.getContext('2d').putImageData(data, 0, 0);
    discUrl[id] = c.toDataURL('image/png');
  }
  return discUrl[id];
}
/** kind + valinnaisesti kohde (kameralle rajoitus ja tyyppi). */
export function iconHtml(kind, it = null) {
  const type = it?.camType || 'speed';
  if (kind === 'camera' && !it?.limit && type !== 'signal') return `<span class="kicon cam">${CAMERA_SIGN_SVG}</span>`;
  if (kind === 'fuel') return `<span class="kicon cam">${FUEL_SVG}</span>`;
  try {
    return `<span class="kicon cam pin"><img src="${discImage(kind in KIND_STYLE ? kind : 'disruption', it?.limit, type)}" alt=""></span>`;
  } catch {
    const st = KIND_STYLE[kind] || KIND_STYLE.disruption;
    return `<span class="kicon" style="--k:${st.color}">${st.glyph}</span>`;
  }
}

/** Kameratyyppien pisaravärit (Pekka 9.12.2026: liikennevalokameroille ja itse ilmoitetuille omat merkit). */
export const CAM_TYPES = {
  speed: { color: '#FEB70C', label: 'Nopeuskamera' },
  signal: { color: '#14B39A', label: 'Liikennevalokamera' },
  user: { color: '#E8304A', label: 'Ilmoitettu kamera' },
};

/**
 * Kameramerkki (Pekan valinta 9.12.2026): pisara, jonka kärki osoittaa kameran paikkaan.
 * Nopeuskamera: keltainen pisara ja sisällä liikennemerkki (valkoinen ympyrä, punainen reuna, musta rajoitus).
 * Liikennevalokamera: vihreänsininen pisara ja liikennevalo. Ilmoitettu (itse merkitty): punainen pisara ja
 * liikennemerkki tai, jos rajoitusta ei tiedetä, kamera. Kuvan ankkuri on alareuna (kärki).
 */
export function drawCameraSign(limit, px = 46, type = 'speed') {
  const ratio = 2;
  const w = px * ratio;
  const h = Math.round(px * 1.5) * ratio;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d');
  const R = w / 2 - 3 * ratio; // pisaran pyöreä osa
  const cx = w / 2;
  const cy = R + 2 * ratio;
  const tipY = h - 2 * ratio;
  // Karttaneulan muoto (Pekan mallikuva 10.12.2026): pyöreä pää, sivut kaartuvat pehmeästi teräväksi kärjeksi.
  const t = 0.3; // kulma vaakatasosta, jossa sivu irtoaa ympyrästä
  const rx = cx + R * Math.cos(t), ry = cy + R * Math.sin(t);
  const lx = cx - R * Math.cos(t);
  const k = (tipY - ry) * 0.62;
  g.shadowColor = 'rgba(0,0,0,0.55)';
  g.shadowBlur = 3 * ratio;
  g.shadowOffsetY = ratio;
  g.beginPath();
  g.moveTo(lx, ry);
  g.arc(cx, cy, R, Math.PI - t, t, false);
  g.bezierCurveTo(rx - Math.sin(t) * k, ry + Math.cos(t) * k, cx + R * 0.12, tipY - R * 0.35, cx, tipY);
  g.bezierCurveTo(cx - R * 0.12, tipY - R * 0.35, lx + Math.sin(t) * k, ry + Math.cos(t) * k, lx, ry);
  g.closePath();
  g.fillStyle = (CAM_TYPES[type] || CAM_TYPES.speed).color;
  g.fill();
  g.shadowColor = 'transparent';
  g.lineWidth = ratio;
  g.strokeStyle = 'rgba(1,18,48,0.6)';
  g.stroke();
  const r = R * 0.76;
  const rr = (x, y, ww, hh, rad) => {
    g.beginPath();
    g.roundRect(x, y, ww, hh, rad);
  };
  if (type === 'signal') {
    // Liikennevalo: tumma kotelo ja kolme valoa.
    const bw = r * 0.78;
    const bh = r * 1.6;
    rr(cx - bw / 2, cy - bh / 2, bw, bh, bw * 0.32);
    g.fillStyle = '#0B1630';
    g.fill();
    const lr = bw * 0.3;
    ['#FF3B3B', '#FFC400', '#2BD66B'].forEach((col, i) => {
      g.beginPath();
      g.arc(cx, cy - bh / 2 + bh * (0.2 + i * 0.3), lr, 0, Math.PI * 2);
      g.fillStyle = col;
      g.fill();
    });
    return { data: g.getImageData(0, 0, w, h), ratio };
  }
  if (type === 'user' && !limit) {
    // Kamera: valkoinen runko ja tumma linssi.
    const bw = r * 1.4;
    const bh = r * 0.95;
    rr(cx - bw / 2, cy - bh / 2 + r * 0.08, bw, bh, r * 0.18);
    g.fillStyle = '#FFFFFF';
    g.fill();
    rr(cx - bw * 0.2, cy - bh / 2 - r * 0.12, bw * 0.4, r * 0.25, r * 0.06);
    g.fill();
    g.beginPath();
    g.arc(cx, cy + r * 0.08, r * 0.32, 0, Math.PI * 2);
    g.fillStyle = '#0B1630';
    g.fill();
    g.beginPath();
    g.arc(cx, cy + r * 0.08, r * 0.15, 0, Math.PI * 2);
    g.fillStyle = '#FFFFFF';
    g.fill();
    return { data: g.getImageData(0, 0, w, h), ratio };
  }
  // Liikennemerkki
  g.beginPath();
  g.arc(cx, cy, r, 0, Math.PI * 2);
  g.fillStyle = '#E3001B';
  g.fill();
  if (type === 'user') {
    // Punaisella pisaralla merkin punainen reuna erotetaan valkoisella renkaalla.
    g.lineWidth = 1.5 * ratio;
    g.strokeStyle = '#FFFFFF';
    g.stroke();
  }
  g.beginPath();
  g.arc(cx, cy, r * 0.74, 0, Math.PI * 2);
  g.fillStyle = '#FFFFFF';
  g.fill();
  g.fillStyle = '#000000';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const txt = String(limit);
  g.font = `700 ${Math.round(r * (txt.length > 2 ? 0.74 : 0.92))}px -apple-system, system-ui, sans-serif`;
  g.fillText(txt, cx, cy + ratio);
  return { data: g.getImageData(0, 0, w, h), ratio };
}
