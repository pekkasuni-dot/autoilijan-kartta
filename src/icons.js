// Karttamerkit lajeittain (canvasilla piirretyt, sovelluksen omat; suni-ui ei sisällä karttamerkkejä).
export const KIND_STYLE = {
  camera: { color: '#FFC53D', glyph: '📷', prio: 0, label: 'Nopeuskamera' },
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
