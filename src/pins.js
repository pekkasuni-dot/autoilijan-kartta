import { A13_PATH, A13_CX, A13_CY } from './a13.js';
// Karttamerkit Google Mapsin tapaan (Pekan mallikuva 10.12.2026): värillinen kiekko, valkoinen reuna ja pieni kärki
// alhaalla. Kärki osoittaa kohteen paikkaan (icon-anchor bottom). Piirretään canvasille 56 x 66 -yksikön ruudukossa.
const W = 56;
const H = 62; // alareuna = pyöristetyn kärjen alin kohta (61,6), jotta icon-anchor bottom osuu tarkalleen kohteen paikkaan
export const PIN_COLORS = {
  speed: '#FEB70C',
  signal: '#14B39A',
  user: '#E8304A',
  fuel: '#1E64C8',
  rest: '#2E7DD7',
  services: '#2E7DD7',
  accident: '#E8304A',
  disruption: '#FF8C2B',
  jam: '#D8435E',
  roadwork: '#FFC23D',
  weather: '#FEB70C',
  camp: '#2E9E5B',
  caravan: '#2E9E5B',
};

function base(color, px, disc = false) {
  const ratio = 2;
  const k = (px / W) * ratio;
  const c = document.createElement('canvas');
  c.width = Math.round(W * k);
  c.height = Math.round((disc ? W : H) * k);
  const g = c.getContext('2d');
  g.scale(k, k);
  if (disc) {
    // Tietoikkunan kuvake (Pekka 11.12.): pelkkä värillinen kiekko ja kuvio, ei pisaraa. Kiekko täyttää ruudun.
    g.beginPath();
    g.arc(28, 28, 28, 0, Math.PI * 2);
    g.fillStyle = color;
    g.fill();
    g.translate(28, 28);
    g.scale(1.18 * (28 / 22.4), 1.18 * (28 / 22.4));
    return { c, g, ratio };
  }
  g.shadowColor = 'rgba(0,0,0,0.55)';
  g.shadowBlur = 3;
  g.shadowOffsetY = 1.5;
  // Ääriviiva mitattu Pekan Google Maps -kuvakaappauksesta: ympyrä, josta sivut lähtevät 48° vaakatason alapuolelta
  // suorina kohti kärkeä, ja kärki on pyöristetty (korkeus/leveys noin 1,16).
  const R = 27, cy = 27, th = (48 * Math.PI) / 180;
  const tx = R * Math.cos(th), ty = cy + R * Math.sin(th);
  g.beginPath();
  g.arc(28, cy, R, th, Math.PI - th, true);
  g.arcTo(28, cy + 37.5, 28 + tx, ty, 7.5);
  g.closePath();
  g.fillStyle = '#fff';
  g.fill();
  g.shadowColor = 'transparent';
  g.beginPath();
  g.arc(28, cy, 22.4, 0, Math.PI * 2);
  g.fillStyle = color;
  g.fill();
  g.translate(28, cy);
  g.scale(1.18, 1.18); // kuviot isommiksi (Pekka 10.12.: "aavistuksen isompia")
  return { c, g, ratio };
}
const done = ({ c, g, ratio }) => ({ data: g.getImageData(0, 0, c.width, c.height), ratio });

function text(g, t, size, color, y = 0, weight = 800) {
  g.fillStyle = color;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = `${weight} ${size}px -apple-system, system-ui, sans-serif`;
  g.fillText(t, 0, y);
}
function sign(g, n) {
  g.beginPath();
  // Pekka 10.12.: värillistä reunaa vähemmän -> merkki lähes kiekon kokoinen.
  g.arc(0, 0, 17.8, 0, Math.PI * 2);
  g.fillStyle = '#E3001B';
  g.fill();
  g.beginPath();
  g.arc(0, 0, 13, 0, Math.PI * 2);
  g.fillStyle = '#fff';
  g.fill();
  text(g, String(n), n > 99 ? 12.5 : 16, '#000', 1, 700);
}
const GLYPH = {
  // Huono ajokeli (Pekan valinta 11.12.: keltainen kiekko, musta Liukas ajorata -kuvio, jäljitetty merkistä).
  weather(g) {
    g.save();
    g.scale(0.05, 0.05);
    g.translate(-A13_CX, -A13_CY);
    g.fillStyle = '#111';
    g.fill(new Path2D(A13_PATH), 'evenodd');
    g.restore();
  },
  camera(g) {
    g.fillStyle = '#111';
    g.beginPath();
    g.roundRect(-11, -7, 15, 14, 2.5);
    g.fill();
    g.fill(new Path2D('M5 -3l7 -4v14l-7 -4z'));
  },
  signal(g) {
    g.fillStyle = '#0B1630';
    g.beginPath();
    g.roundRect(-6, -13, 12, 26, 3.5);
    g.fill();
    for (const [y, col] of [[-7.5, '#FF3B3B'], [0, '#FFC400'], [7.5, '#2BD66B']]) {
      g.beginPath();
      g.arc(0, y, 3.4, 0, Math.PI * 2);
      g.fillStyle = col;
      g.fill();
    }
  },
  fuel(g) {
    g.save();
    g.scale(1.4, 1.4); // Pekka 10.12.: liian pieni ja ei keskellä -> isompi, pumppu+letku keskitetty
    g.translate(-13.1, -13.05);
    g.fillStyle = '#fff';
    g.fill(new Path2D('M7 5.5h8.5a1 1 0 0 1 1 1V19H6V6.5a1 1 0 0 1 1-1z'));
    g.fill(new Path2D('M5 19h12.5v1.6H5z'));
    g.fillStyle = PIN_COLORS.fuel;
    g.beginPath();
    g.roundRect(8.3, 7.6, 6, 4, 0.6);
    g.fill();
    g.strokeStyle = '#fff';
    g.lineWidth = 1.5;
    g.lineCap = 'round';
    g.lineJoin = 'round';
    g.stroke(new Path2D('M16.5 9.5h1.4a1 1 0 0 1 1 1v6a1.2 1.2 0 0 0 2.4 0V9.8l-2-2.3'));
    g.restore();
  },
  // Levähdysalue: pöytä ja penkit (piknik), huoltoalue: kahvikuppi ja polttoaine-tippa.
  // Virallisen P-merkin mittasuhteet, mitattu Pekan mallikuvasta pikseleittäin (10.12.): leveys/korkeus 0,77,
  // varsi 25 % leveydestä, kupu 61 % korkeudesta, kuvun ylä- ja alaosa 15 % korkeudesta, oikea kylki paksumpi (20 %).
  // Keskitetty ääriviivojen mukaan kiekon keskelle.
  rest(g) {
    const k = 22 / 319, X = (v) => (v - 370) * k - 245 * k / 2, Y = (v) => (v - 989) * k - 11;
    const R = 97.5 * k, r = 48 * k;
    g.fillStyle = '#fff';
    g.fill(new Path2D(
      `M${X(370)} ${Y(989)}H${X(517)}A${R} ${R} 0 0 1 ${X(517)} ${Y(1184)}H${X(431)}V${Y(1308)}H${X(370)}Z` +
      `M${X(431)} ${Y(1039)}H${X(501)}A${r} ${r} 0 0 1 ${X(501)} ${Y(1135)}H${X(431)}Z`), 'evenodd');
  },
  // Huoltoalue: kahvikuppi (Pekka 10.12.: pisara pois, kuppi isommaksi ja keskelle).
  services(g) {
    g.save();
    g.scale(1.25, 1.25);
    g.translate(4.7, -3.5); // kupin painopiste kiekon keskelle (Pekka 10.12.: oli liikaa vasemmalla)
    g.fillStyle = '#fff';
    g.beginPath();
    g.roundRect(-12, -5, 13, 13, [0, 0, 4, 4]);
    g.fill();
    g.strokeStyle = '#fff';
    g.lineWidth = 2;
    g.beginPath();
    g.arc(2, 1.5, 3.2, -Math.PI / 2, Math.PI / 2);
    g.stroke();
    g.fillRect(-13, 10, 15, 2);
    g.restore();
  },

  // Suomalainen nopeusvalvontamerkki (keltainen neliö, musta kamera), sama kuin yläpalkissa (CAMERA_SIGN_SVG).
  camSign(g) {
    g.save();
    g.scale(0.72, 0.72);
    g.translate(-20, -20);
    // Pekka 10.12.: neliön sijaan musta ympyrä kameran ympärille.
    g.strokeStyle = '#111';
    g.lineWidth = 2.6;
    g.beginPath();
    g.arc(20, 20, 23, 0, Math.PI * 2);
    g.stroke();
    // Pekka 10.12.: kamera hieman isommaksi ympyrän sisällä.
    g.translate(21, 21);
    g.scale(1.2, 1.2);
    g.translate(-21, -21);
    g.fillStyle = '#111';
    g.beginPath();
    g.roundRect(8, 10, 16, 22, 2.5);
    g.fill();
    g.strokeStyle = '#F5A800';
    g.lineWidth = 1.3;
    g.beginPath();
    g.arc(20, 15, 2.2, 0, Math.PI * 2);
    g.stroke();
    g.lineWidth = 1.6;
    g.beginPath();
    g.arc(14.5, 25, 4.2, 0, Math.PI * 2);
    g.fill();
    g.stroke();
    g.fillStyle = '#111';
    g.fill(new Path2D('M25.5 13.5h1.6v15h-1.6zM28.3 15h1.6v12h-1.6zM31 18h2.8v6H31z'));
    g.restore();
  },
  // Leirintäalue: teltta oviaukolla ja ristikkäisillä salkojen päillä (suomalaisen opastemerkin tapaan).
  camp(g) {
    g.fillStyle = '#fff';
    g.fill(new Path2D('M0 -11 14 11H-14Z M0 -1 6.5 11H-6.5Z'), 'evenodd');
    g.strokeStyle = '#fff';
    g.lineWidth = 2;
    g.lineCap = 'round';
    g.beginPath();
    g.moveTo(-4, -16); g.lineTo(1.5, -8.5);
    g.moveTo(4, -16); g.lineTo(-1.5, -8.5);
    g.stroke();
    g.fillRect(-16, 10.5, 32, 2);
  },
  // Matkailuvaunualue: matkailuvaunu sivulta, ikkuna, ovi, pyörä ja vetoaisa.
  caravan(g) {
    g.save();
    g.translate(-1.5, -1);
    g.fillStyle = '#fff';
    const body = new Path2D();
    body.roundRect(-13, -10, 24, 17, [6, 3, 2, 2]);
    g.fill(body);
    g.fillStyle = PIN_COLORS.caravan;
    g.beginPath(); g.roundRect(-9, -6, 8, 5, 1); g.fill();
    g.beginPath(); g.roundRect(3, -6, 4.5, 11, 1); g.fill();
    g.beginPath(); g.arc(-4, 8, 4.6, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#fff';
    g.beginPath(); g.arc(-4, 8, 3.2, 0, Math.PI * 2); g.fill();
    g.strokeStyle = '#fff'; g.lineWidth = 2; g.lineCap = 'round';
    g.beginPath(); g.moveTo(11, 5); g.lineTo(16.5, 5); g.stroke();
    g.restore();
  },
  accident: (g) => text(g, '!', 23, '#fff', 1, 900),
  disruption(g) {
    g.fillStyle = '#fff';
    g.fill(new Path2D('M0 -12 12 9H-12Z'));
    text(g, '!', 13, PIN_COLORS.disruption, 2.5, 900);
  },
  // Ruuhka: liikennemerkin A8 kolme autoa ilman kolmiota (Pekan mallikuva 10.12.). Koordinaatit mallikuvasta.
  jam(g) {
    g.save();
    g.scale(0.074, 0.074);
    g.translate(-616, -1134);
    const bg = PIN_COLORS.jam;
    const car = (x, y, k, fill) => {
      g.save();
      g.translate(x, y);
      g.scale(k, k);
      const cabin = new Path2D('M43 0H188L218 65H18Z');
      const body = new Path2D();
      body.roundRect(0, 60, 243, 82, 18);
      body.roundRect(15, 130, 33, 52, 6);
      body.roundRect(195, 130, 33, 52, 6);
      if (fill === bg) {
        g.lineWidth = 26;
        g.lineJoin = 'round';
        g.strokeStyle = bg;
        g.stroke(cabin);
        g.stroke(body);
      }
      g.fillStyle = fill === bg ? '#fff' : fill;
      g.fill(cabin);
      g.fill(body);
      g.fillStyle = bg;
      g.fill(new Path2D('M55 16H176L199 60H32Z'));
      g.restore();
    };
    car(433, 958, 0.67, bg);
    car(490, 1040, 0.78, bg);
    car(557, 1125, 1, bg);
    g.restore();
  },

  // Tietyö: lapioiva mies ilman kolmiota (Pekan mallikuva, suomalainen merkki A11). Koordinaatit mallikuvasta.
  roadwork(g) {
    g.save();
    g.scale(0.04, 0.04);
    g.translate(-640, -1125);
    g.fillStyle = '#111';
    g.strokeStyle = '#111';
    g.lineWidth = 55; // musta ympyrä (Pekka 10.12.)
    g.beginPath();
    g.arc(640, 1125, 410, 0, Math.PI * 2);
    g.stroke();
    g.lineCap = 'round';
    g.lineJoin = 'round';
    g.beginPath();
    g.arc(615, 925, 55, 0, Math.PI * 2);
    g.fill();
    const seg = (w, ...p) => {
      g.lineWidth = w;
      g.beginPath();
      g.moveTo(p[0], p[1]);
      for (let i = 2; i < p.length; i += 2) g.lineTo(p[i], p[i + 1]);
      g.stroke();
    };
    seg(115, 505, 1005, 485, 1140); // vartalo
    seg(55, 470, 990, 385, 1050); // takakäsi
    seg(55, 555, 1000, 565, 1160); // etukäsi
    seg(24, 520, 1110, 680, 1240); // lapion varsi
    seg(65, 470, 1160, 360, 1325); // vasen jalka
    seg(65, 530, 1160, 530, 1325); // oikea jalka
    g.fill(new Path2D('M640 1215 705 1200 728 1255 695 1290 648 1268Z')); // lapion terä
    g.fill(new Path2D('M615 1355 690 1300 745 1245 800 1195 845 1200 955 1355Z')); // maakasa
    g.restore();
  },
};

/** Kohteen merkki lajin mukaan (accident, jam, rest, fuel, ...). */
export function drawPin(kind, px = 40) {
  if (kind === 'camera') return drawCameraPin(0, 'speed', px);
  const b = base(PIN_COLORS[kind] || PIN_COLORS.disruption, px);
  (GLYPH[kind] || GLYPH.disruption)(b.g);
  return done(b);
}

/** Kameran merkki: type speed | signal | user; limit 0 = ei tiedossa. */
export function drawCameraPin(limit, type = 'speed', px = 40) {
  const b = base(PIN_COLORS[type] || PIN_COLORS.speed, px);
  if (type === 'signal') GLYPH.signal(b.g);
  else if (limit) sign(b.g, limit);
  else GLYPH.camSign(b.g); // Pekka 10.12.: raja ei tiedossa -> suomalainen kameramerkki
  return done(b);
}

/** Tietoikkunan ja listojen kuvake: pisaran sisältö ilman pisaraa (kiekko + kuvio). */
export function drawDisc(kind, { limit = 0, type = 'speed', px = 44 } = {}) {
  if (kind === 'camera') {
    const b = base(PIN_COLORS[type] || PIN_COLORS.speed, px, true);
    if (type === 'signal') GLYPH.signal(b.g);
    else if (limit) sign(b.g, limit);
    else GLYPH.camSign(b.g);
    return done(b);
  }
  const b = base(PIN_COLORS[kind] || PIN_COLORS.disruption, px, true);
  (GLYPH[kind] || GLYPH.disruption)(b.g);
  return done(b);
}

/** Pyöreä karttamerkki ilman kärkeä (huono ajokeli, Pekka 15.12.): valkoinen reunus, värillinen kiekko ja kuvio. */
export function drawCircleMark(kind, px = 34) {
  const ratio = 2;
  const k = (px / W) * ratio;
  const c = document.createElement('canvas');
  c.width = c.height = Math.round(W * k);
  const g = c.getContext('2d');
  g.scale(k, k);
  g.shadowColor = 'rgba(0,0,0,0.55)';
  g.shadowBlur = 3;
  g.shadowOffsetY = 1.5;
  g.beginPath();
  g.arc(28, 28, 26, 0, Math.PI * 2);
  g.fillStyle = '#fff';
  g.fill();
  g.shadowColor = 'transparent';
  g.beginPath();
  g.arc(28, 28, 22.4, 0, Math.PI * 2);
  g.fillStyle = PIN_COLORS[kind] || PIN_COLORS.disruption;
  g.fill();
  g.translate(28, 28);
  g.scale(1.18, 1.18);
  (GLYPH[kind] || GLYPH.disruption)(g);
  return done({ c, g, ratio });
}
