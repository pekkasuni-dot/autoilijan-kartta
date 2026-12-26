import { A13_PATH, A13_CX, A13_CY } from './a13.js';
import { SIGN_GLYPHS, glyphFit } from './sign-glyphs.js';
// Karttamerkit Google Mapsin tapaan (Pekan mallikuva 10.12.2026): värillinen kiekko, valkoinen reuna ja pieni kärki
// alhaalla. Kärki osoittaa kohteen paikkaan (icon-anchor bottom). Piirretään canvasille 56 x 66 -yksikön ruudukossa.
const W = 56;
const H = 62; // alareuna = pyöristetyn kärjen alin kohta (61,6), jotta icon-anchor bottom osuu tarkalleen kohteen paikkaan
// Opastemerkkien sininen, sama kaikissa (levähdys, huolto, huoltoasema, leirintä, matkailuvaunu).
export const SIGN_BLUE = '#2E7DD7';
export const PIN_COLORS = {
  speed: '#FEB70C',
  signal: '#14B39A',
  user: '#E8304A',
  fuel: SIGN_BLUE,
  rest: SIGN_BLUE,
  services: SIGN_BLUE,
  accident: '#E8304A',
  disruption: '#FF8C2B',
  jam: '#D8435E',
  roadwork: '#FFC23D',
  weather: '#FEB70C',
  camp: SIGN_BLUE,
  caravan: SIGN_BLUE,
  voice: '#8E5CF7', // kuljettajien ääniviestit (violetti, ei sekoitu muihin)
};

// Kallistettu pisara (Pekka 19.12., Googlen kameramerkin malli): ääriviiva kiertyy kärjen ympäri, kuvio pysyy pystyssä.
// Leveämpi kangas, jotta kärki pysyy alareunan keskellä (icon-anchor bottom).
const TILT_PAD = 22;
export const TILT_BOTTOM = 6;
function base(color, px, disc = false, tilt = 0) {
  const ratio = 2;
  const k = (px / W) * ratio;
  const pad = tilt ? TILT_PAD : 0;
  const c = document.createElement('canvas');
  c.width = Math.round((W + 2 * pad) * k);
  // Kallistetulla merkillä kärjen pyöristys menee hieman alareunan alle: 6 yksikön lisätila (kartalla icon-offset).
  c.height = Math.round(((disc ? W : H) + (tilt ? TILT_BOTTOM : 0)) * k);
  const g = c.getContext('2d');
  g.scale(k, k);
  if (pad) g.translate(pad, 0);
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
  const rad = (tilt * Math.PI) / 180;
  // Kärjen ympäri kierretty ääriviiva; kiekon keskipiste siirtyy samalla.
  g.save();
  g.translate(28, H);
  g.rotate(rad);
  g.translate(-28, -H);
  g.beginPath();
  g.arc(28, cy, R, th, Math.PI - th, true);
  g.arcTo(28, cy + 37.5, 28 + tx, ty, 7.5);
  g.closePath();
  g.fillStyle = '#fff';
  g.fill();
  g.restore();
  g.shadowColor = 'transparent';
  const ccx = 28 + (H - cy) * Math.sin(rad), ccy = H - (H - cy) * Math.cos(rad);
  g.beginPath();
  g.arc(ccx, ccy, 22.4, 0, Math.PI * 2);
  g.fillStyle = color;
  g.fill();
  g.translate(ccx, ccy);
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
const glyphPaths = {};
function signGlyph(g, name, diag = 30) {
  const { s, cx, cy } = glyphFit(name, diag);
  g.save();
  g.scale(s, s);
  g.translate(-cx, -cy);
  g.fillStyle = '#fff';
  g.fill((glyphPaths[name] ||= new Path2D(SIGN_GLYPHS[name].d)), 'evenodd');
  g.restore();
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
  // Huoltoasema, huoltoalue, leirintä- ja matkailuvaunualue: suomalaisten opastemerkkien kuviot (Pekka 15.12.),
  // valkoisina siniselle kiekolle. Lävistäjä 33–36 yksikköä, kuvio keskitetty rajojensa mukaan.
  fuel: (g) => signGlyph(g, 'fuel', 33),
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
  services: (g) => signGlyph(g, 'services', 35),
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
  camp: (g) => signGlyph(g, 'camp', 34),
  caravan: (g) => signGlyph(g, 'caravan', 34),
  // Onnettomuus (Pekka 19.12., vaihtoehto B): yksi auto sivulta ja keltainen törmäystähti keulan edessä. Yksi auto,
  // koska ilmoituksista ei tiedetä osallisten määrää. Suomessa ei ole virallista onnettomuusmerkkiä.
  accident(g) {
    g.save();
    g.translate(8.5, -6.5);
    g.beginPath();
    for (let i = 0; i < 16; i++) {
      const r = i % 2 ? 3.6 : 8.2;
      const a = (i * Math.PI) / 8 - Math.PI / 2;
      g.lineTo(r * Math.cos(a), r * Math.sin(a));
    }
    g.closePath();
    g.fillStyle = '#FFD200';
    g.fill();
    g.restore();
    g.save();
    g.translate(-2.5, 3.5);
    g.rotate(0.1);
    g.scale(1.12, 1.12);
    g.fillStyle = '#fff';
    g.fill(new Path2D('M-10 3 L-10 -1 Q-9 -2 -6 -2.5 L-3.5 -6.5 Q-3 -7 -2 -7 L4 -7 Q5 -7 5.5 -6.3 L8 -2.5 Q10 -2 10.5 -0.5 L10.5 3 Z'));
    for (const x of [-6, 6]) {
      g.beginPath();
      g.arc(x, 3.5, 2.6, 0, Math.PI * 2);
      g.fill();
    }
    g.fillStyle = PIN_COLORS.accident;
    g.fill(new Path2D('M-2.6 -5.6 L-1.6 -5.6 L-1.6 -2.8 L-4.6 -2.8 Z M0 -5.6 L3.8 -5.6 L5.8 -2.8 L0 -2.8 Z'));
    g.restore();
  },
  // Kuljettajan ääniviesti (Pekka 26.12.): valkoinen puhekupla, jossa violetit ääniaallot.
  voice(g) {
    g.fillStyle = '#fff';
    g.fill(new Path2D('M-8 -10h16a3.5 3.5 0 0 1 3.5 3.5v9.5a3.5 3.5 0 0 1-3.5 3.5H-0.5L-6.5 12V6.5H-8a3.5 3.5 0 0 1-3.5-3.5V-6.5A3.5 3.5 0 0 1-8 -10z'));
    g.strokeStyle = PIN_COLORS.voice;
    g.lineWidth = 2.2;
    g.lineCap = 'round';
    g.beginPath();
    for (const [x, h] of [[-5.4, 2], [-1.8, 4.2], [1.8, 3], [5.4, 1.3]]) {
      g.moveTo(x, -1.75 - h);
      g.lineTo(x, -1.75 + h);
    }
    g.stroke();
  },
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
// Pekka 26.12.: kartalla jokainen kamera samana virallisen näköisenä kameraliikennemerkkinä kuin kamerakortissa
// (keltainen neliö, musta kamera), ilman rajoituslukua. Tyypin erottaa merkin taustakiekon väri: valkoinen nopeus-,
// turkoosi liikennevalo- ja punainen oma kamera.
const CAM_BG = { speed: '#FFFFFF', signal: '#14B39A', user: '#E8304A' };
function camGlyph(g) {
  g.save();
  g.scale(0.74, 0.74);
  g.translate(-20, -20);
  g.beginPath();
  g.roundRect(1.5, 1.5, 37, 37, 4);
  g.fillStyle = '#F5A800';
  g.fill();
  g.lineWidth = 2.2;
  g.strokeStyle = '#111';
  g.stroke();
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
  g.fill(new Path2D('M25.5 13.5h1.6v15h-1.6zM28.3 15h1.6v12h-1.6zM31 18h2.8v6H31z'));
  g.restore();
}
export function drawCameraPin(limit, type = 'speed', px = 40, tilt = 0) {
  const b = base(CAM_BG[type] || CAM_BG.speed, px, false, tilt);
  camGlyph(b.g);
  return done(b);
}

/** Tietoikkunan ja listojen kuvake: pisaran sisältö ilman pisaraa (kiekko + kuvio). */
export function drawDisc(kind, { limit = 0, type = 'speed', px = 44 } = {}) {
  if (kind === 'camera') {
    const b = base(CAM_BG[type] || CAM_BG.speed, px, true);
    camGlyph(b.g);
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
