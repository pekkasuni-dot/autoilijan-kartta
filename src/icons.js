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
 * Kameramerkki nopeusrajoituksella (Pekan toive 9.12.2026): liikennemerkin näköinen valkoinen ympyrä punaisella
 * reunalla ja rajoitus numerona, oikeassa yläkulmassa pieni keltainen kamerasymboli. Rajoitukseton kamera käyttää
 * tavallista kameramerkkiä.
 */
export function drawCameraSign(limit, px = 48) {
  const ratio = 2;
  const s = px * ratio;
  const c = document.createElement('canvas');
  c.width = c.height = s;
  const g = c.getContext('2d');
  const r = s * 0.42;
  const cx = s * 0.46;
  const cy = s * 0.54;
  // Varjo erottaa merkin kartasta.
  g.shadowColor = 'rgba(0,0,0,0.5)';
  g.shadowBlur = 3 * ratio;
  g.beginPath();
  g.arc(cx, cy, r, 0, Math.PI * 2);
  g.fillStyle = '#E3001B';
  g.fill();
  g.shadowBlur = 0;
  g.beginPath();
  g.arc(cx, cy, r * 0.74, 0, Math.PI * 2);
  g.fillStyle = '#FFFFFF';
  g.fill();
  g.fillStyle = '#000000';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const txt = String(limit);
  g.font = `700 ${Math.round(r * (txt.length > 2 ? 0.72 : 0.9))}px -apple-system, system-ui, sans-serif`;
  g.fillText(txt, cx, cy + ratio);
  // Kamerasymboli: keltainen pyöreä kulma, jossa tumma kamera.
  const br = s * 0.17;
  const bx = s - br - ratio;
  const by = br + ratio;
  g.beginPath();
  g.arc(bx, by, br, 0, Math.PI * 2);
  g.fillStyle = KIND_STYLE.camera.color;
  g.fill();
  g.lineWidth = ratio;
  g.strokeStyle = '#011230';
  g.stroke();
  g.fillStyle = '#011230';
  const w = br * 1.15;
  const h = br * 0.75;
  g.fillRect(bx - w / 2, by - h / 2 + ratio * 0.5, w, h);
  g.fillRect(bx - w * 0.18, by - h / 2 - ratio * 1.2, w * 0.36, ratio * 1.6);
  g.beginPath();
  g.arc(bx, by + ratio * 0.5, h * 0.32, 0, Math.PI * 2);
  g.fillStyle = KIND_STYLE.camera.color;
  g.fill();
  return { data: g.getImageData(0, 0, s, s), ratio };
}
