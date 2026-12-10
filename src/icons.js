// Karttamerkit lajeittain (canvasilla piirretyt, sovelluksen omat; suni-ui ei sisällä karttamerkkejä).
export const KIND_STYLE = {
  camera: { color: '#FEB70C', glyph: '📷', prio: 0, label: 'Nopeuskamera' },
  accident: { color: '#FF6B7A', glyph: '💥', prio: 1, label: 'Onnettomuus' },
  disruption: { color: '#FF9F43', glyph: '⚠️', prio: 1, label: 'Liikennehäiriö' },
  jam: { color: '#FF4D6D', glyph: '🚗', prio: 2, label: 'Ruuhka' },
  roadwork: { color: '#FFD166', glyph: '🚧', prio: 3, label: 'Tietyö' },
  rest: { color: '#5CB8FF', glyph: 'P', prio: 4, label: 'Levähdysalue' },
  services: { color: '#5CB8FF', glyph: 'H', prio: 4, label: 'Huoltoalue' },
  fuel: { color: '#B79CFF', glyph: '⛽', prio: 5, label: 'Huoltoasema' },
};

export function drawIcon(kind, px = 34) {
  const ratio = 2;
  const s = px * ratio;
  const c = document.createElement('canvas');
  c.width = c.height = s;
  const g = c.getContext('2d');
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

export function iconHtml(kind) {
  if (kind === 'camera') return `<span class="kicon cam">${CAMERA_SIGN_SVG}</span>`;
  const st = KIND_STYLE[kind] || KIND_STYLE.disruption;
  return `<span class="kicon" style="--k:${st.color}">${st.glyph}</span>`;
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
  const h = Math.round(px * 1.3) * ratio;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d');
  const R = w / 2 - 3 * ratio; // pisaran pyöreä osa
  const cx = w / 2;
  const cy = R + 2 * ratio;
  const tipY = h - 2 * ratio;
  // Pisara: ympyrä + kärki, joka kaartuu sivuilta.
  const a = Math.asin(R / (tipY - cy)); // tangenttikulma kärjestä ympyrään
  g.shadowColor = 'rgba(0,0,0,0.55)';
  g.shadowBlur = 3 * ratio;
  g.shadowOffsetY = ratio;
  g.beginPath();
  g.moveTo(cx, tipY);
  g.arc(cx, cy, R, Math.PI / 2 + a, Math.PI / 2 - a, false);
  g.closePath();
  g.fillStyle = (CAM_TYPES[type] || CAM_TYPES.speed).color;
  g.fill();
  g.shadowColor = 'transparent';
  g.lineWidth = ratio;
  g.strokeStyle = 'rgba(1,18,48,0.6)';
  g.stroke();
  const r = R * 0.84;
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
