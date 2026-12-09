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
export function iconHtml(kind) {
  const st = KIND_STYLE[kind] || KIND_STYLE.disruption;
  return `<span class="kicon" style="--k:${st.color}">${st.glyph}</span>`;
}

/**
 * Kameramerkki nopeusrajoituksella (Pekan valinta 9.12.2026): keltainen pisara, jonka kärki osoittaa kameran
 * paikkaan, ja pyöreässä osassa liikennemerkki (valkoinen ympyrä, punainen reuna, musta rajoitus). Ei kamerasymbolia.
 * Kuvan ankkuri on alareuna (kärki). Rajoitukseton kamera käyttää tavallista kameramerkkiä.
 */
export function drawCameraSign(limit, px = 46) {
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
  g.fillStyle = KIND_STYLE.camera.color;
  g.fill();
  g.shadowColor = 'transparent';
  g.lineWidth = ratio;
  g.strokeStyle = 'rgba(1,18,48,0.6)';
  g.stroke();
  // Liikennemerkki
  const r = R * 0.84;
  g.beginPath();
  g.arc(cx, cy, r, 0, Math.PI * 2);
  g.fillStyle = '#E3001B';
  g.fill();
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
