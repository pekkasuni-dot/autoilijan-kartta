// Kohteen tietoikkunan sisältö yhtenäisessä muodossa (Pekan hyväksymä ehdotus 11.12.2026):
// otsikko + alarivi, tärkein tieto isolla, haitat/palvelut lappuina, taulukko (Sijainti, Pituus, Voimassa,
// Aikataulu, Valvontasuunta ...), alkuperäinen tiedote ja työvaiheet piilotettuna alimpana.
// Vain rivit, joille on tietoa. Rakenteiset kentät ensin; Fintraffic-tekstistä tunnistetaan vain vakiomuotoiset rivit.

const LABEL = {
  camera: 'Nopeuskamera',
  accident: 'Onnettomuus',
  disruption: 'Liikennehäiriö',
  jam: 'Ruuhka',
  roadwork: 'Tietyö',
  rest: 'Levähdysalue',
  services: 'Huoltoalue',
  fuel: 'Huoltoasema',
  weather: 'Huono ajokeli',
  camp: 'Leirintäalue',
  caravan: 'Matkailuvaunualue',
};

// Työvaiheiden rajoitustyypit (Digitraffic, englanniksi) -> lyhyt suomenkielinen lappu. null = ei lappua.
const RESTR = {
  speed_limit: null,
  speed_limit_length: null,
  single_alternate_line_traffic: 'Vuorottelu',
  intermittent_short_term_stops: 'Pysäytyksiä',
  intermittent_stops_and_closure_effective: 'Pysäytyksiä',
  intermittent_short_term_closure: 'Lyhyitä sulkuja',
  narrow_lanes: 'Kavennetut kaistat',
  narrow_lane: 'Kavennettu kaista',
  lane_closed: 'Kaista suljettu',
  lanes_closed: 'Kaistoja suljettu',
  road_closed: 'Tie suljettu',
  detour: 'Kiertotie',
  traffic_lights: 'Liikennevalot',
  temporary_traffic_lights: 'Liikennevalot',
  slow_moving_maintenance_vehicle: 'Hidas työkone',
  uneven_road_surface: 'Epätasainen tie',
  no_overtaking: 'Ohituskielto',
  weight_limit: 'Painorajoitus',
  height_limit: 'Korkeusrajoitus',
  width_limit: 'Leveysrajoitus',
};
// Ominaisuuksien nimet (suomeksi, vapaata tekstiä) -> lappu, jos rajoitustyyppejä ei ole.
const FEAT_CHIPS = [
  [/vuorotellen|vuorottai/i, 'Vuorottelu'],
  [/pysäyt/i, 'Pysäytyksiä'],
  [/kavenn|kapea/i, 'Kavennetut kaistat'],
  [/kiertotie/i, 'Kiertotie'],
  [/liikennevalo/i, 'Liikennevalot'],
  [/suljettu/i, 'Suljettu'],
  [/ohituskielto/i, 'Ohituskielto'],
  [/epätasai|kuoppa|uraisuu/i, 'Epätasainen tie'],
];

const COMPASS = ['pohjoiseen', 'koilliseen', 'itään', 'kaakkoon', 'etelään', 'lounaaseen', 'länteen', 'luoteeseen'];
export const compassFi = (deg) => COMPASS[Math.round((((deg % 360) + 360) % 360) / 45) % 8];

const WD = { monday: 0, tuesday: 1, wednesday: 2, thursday: 3, friday: 4, saturday: 5, sunday: 6 };
const WD_FI = ['ma', 'ti', 'ke', 'to', 'pe', 'la', 'su'];
const hhmm = (t) => {
  const m = String(t || '').match(/(\d{1,2}):(\d{2})/);
  if (!m) return null;
  return m[2] === '00' ? String(Number(m[1])) : `${Number(m[1])}.${m[2]}`;
};
/** Työajat [{ weekday, startTime, endTime }] -> "ma–pe 7–18, la 9–15". Tuntematon muoto -> ''. */
export function workingHoursFi(hours) {
  const days = [];
  for (const h of Array.isArray(hours) ? hours : []) {
    const d = WD[String(h?.weekday || '').toLowerCase().replace(/[^a-z]/g, '')];
    const a = hhmm(h?.startTime);
    const b = hhmm(h?.endTime);
    if (d == null || a == null || b == null) continue;
    days[d] = `${a}–${b === '23.59' ? '24' : b}`;
  }
  const out = [];
  for (let i = 0; i < 7; i++) {
    if (!days[i]) continue;
    let j = i;
    while (j + 1 < 7 && days[j + 1] === days[i]) j++;
    const range = days[i] === '0–24' ? 'koko päivän' : days[i];
    out.push(`${j > i ? `${WD_FI[i]}–${WD_FI[j]}` : WD_FI[i]} ${range}`);
    i = j;
  }
  return out.join(', ');
}

const pad = (n) => String(n).padStart(2, '0');
function hel(t) {
  const parts = new Intl.DateTimeFormat('fi-FI', { timeZone: 'Europe/Helsinki', year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(t));
  const g = (k) => Number(parts.find((p) => p.type === k)?.value);
  return { y: g('year'), m: g('month'), d: g('day'), h: g('hour'), min: g('minute') };
}
/** Voimassaolo: "12.10. – 31.12.2026" (kellonaika vain, jos se ei ole vuorokauden alku tai loppu). */
export function rangeFi(start, end, now = Date.now()) {
  if (start == null && end == null) return '';
  const year = hel(now).y;
  const one = (t, isEnd) => {
    const x = hel(t);
    const whole = isEnd ? (x.h === 23 && x.min === 59) || (x.h === 0 && x.min === 0) : x.h === 0 && x.min === 0;
    const date = `${x.d}.${x.m}.${isEnd || x.y !== year ? x.y : ''}`;
    return whole ? date : `${date} klo ${x.h}.${pad(x.min)}`;
  };
  if (start == null) return `${one(end, true)} asti`;
  if (end == null) return `${one(start, false)} alkaen`;
  return `${one(start, false)} – ${one(end, true)}`;
}

/** Fintraffic-paikkakuvaus -> { segment, place, length } (vakiomuotoiset rivit), linkkirivi pois. */
export function parseDesc(desc) {
  const out = { segment: '', place: '', length: '' };
  for (const raw of String(desc || '').split('\n')) {
    const line = raw.trim().replace(/\.$/, '');
    if (!line || /https?:\/\/|^Liikenne- ja kelitiedot/i.test(line)) continue;
    const m = line.match(/^Tarkempi paikka:\s*(.*)$/i);
    if (m) {
      let place = m[1];
      const len = place.match(/,?\s*vaikutusalue\s+([\d,. ]+\s*k?m)/i);
      if (len) {
        out.length = len[1].trim();
        place = place.replace(len[0], '');
      }
      out.place = place.replace(/^Paikasta\s+/i, '').replace(/\s+,/g, ',').trim();
    } else if (!out.segment) out.segment = line;
  }
  return out;
}

/**
 * Kohde -> { title, sub, key, chips, rows: [[otsikko, arvo]], more: { text, phases } | null }.
 * opts: { dist (m), distTxt (muotoiltu), now }
 */
export function detailModel(it, { distTxt = '', now = Date.now(), here = null } = {}) {
  const label = LABEL[it.kind] || 'Kohde';
  const rows = [];
  const chips = [];
  let title = it.title || label;
  let key = '';
  const subParts = [];
  let more = null;

  if (it.kind === 'camera') {
    title = it.camType === 'signal' ? 'Liikennevalokamera' : it.camType === 'user' ? 'Oma kamera' : 'Nopeuskamera';
    if (it.limit) key = `Rajoitus ${it.limit} km/h`;
    // Pekka 12.12.: suunta puuttuu useimmilta OSM-kameroilta -> ei väitetä molemmiksi suunniksi.
    rows.push(['Valvontasuunta', it.bearing != null ? `Ajo ${compassFi(it.bearing)}` : it.camType === 'user' ? 'Molemmat suunnat' : 'Ei tiedossa (varoitus molempiin suuntiin)']);
    if (it.winter != null && it.summer != null && it.winter !== it.summer) rows.push(['Talvella', `${it.winter} km/h (kesällä ${it.summer})`]);
    rows.push(['Tyyppi', it.camType === 'signal' ? 'Liikennevalojen valvonta' : it.camType === 'user' ? 'Oma merkintä' : 'Nopeusvalvonta']);
  } else if (['rest', 'services', 'fuel', 'camp', 'caravan'].includes(it.kind)) {
    title = it.title || label;
    if (it.title && it.title !== label) subParts.push(label);
    for (const s of it.services || []) chips.push(s.charAt(0).toUpperCase() + s.slice(1));
    if (it.chain) rows.push(['Ketju', it.chain]);
    if (it.hours) rows.push(['Aukiolo', it.hours]);
  } else if (it.kind === 'weather') {
    // Ilmatieteen laitoksen liikennesäävaroitus. Pekka 12.12.: ei samoja sanoja kahteen kertaan. Pääkohta = syy
    // tiivistettynä (tienpinnan syyt = "liukkaus"), lapuiksi vain tarkemmat tienpinnan tilat (esim. Jäiset tiet).
    // Pitkä maakuntalista lyhennetään; koko lista avattavaan osaan.
    title = it.title || label;
    subParts.push(`${it.levelFi || 'Keltainen'} varoitus · Ilmatieteen laitos`);
    const s = (it.summary || '').split(': ')[1] || '';
    key = s ? s.charAt(0).toUpperCase() + s.slice(1) : '';
    const inKey = s.toLowerCase();
    for (const c of it.causes || []) if (!inKey.includes(c.toLowerCase())) chips.push(c.charAt(0).toUpperCase() + c.slice(1));
    // Pekka 12.12.: oma maakunta ensin ("olet täällä"), pitkä lista lyhyenä + Näytä lisää (rivi { short, full }).
    let areas = it.areas || [];
    if (here && areas.includes(here)) areas = [`${here} (olet täällä)`, ...areas.filter((a) => a !== here)];
    if (areas.length) rows.push(['Alue', areas.length <= 3 ? areas.join(', ') : { short: `${areas.slice(0, 2).join(', ')} ja ${areas.length - 2} muuta`, full: areas.join(', ') }]);
    const when = rangeFi(it.start, it.end, now);
    if (when) rows.push(['Voimassa', when]);
    if (it.text) more = { text: it.text, phases: [] };
  } else if (it.kind === 'jam') {
    title = it.road ? `Ruuhka, tie ${it.road}` : 'Ruuhka';
    key = it.text || '';
  } else {
    const det = it.detail || {};
    const p = parseDesc(det.desc);
    title = it.road ? `${label}, tie ${it.road}` : label;
    if (p.segment) subParts.push(p.segment.replace(/^(Tie|Valtatie|Kantatie|Seututie)\s+\d+\s*(,\s*)?(välillä\s+)?/i, '').replace(/\s-\s/g, ' – '));
    if (it.kind !== 'roadwork' && it.title) key = it.title.replace(/\.$/, '');
    const speed = (det.feats || []).find((f) => /nopeusrajoitus/i.test(f.name) && f.q != null);
    if (speed && it.kind === 'roadwork') key = `Nopeusrajoitus ${speed.q} ${speed.unit || 'km/h'}`.trim();
    for (const r of det.restr || []) {
      const c = RESTR[String(r).toLowerCase().replace(/ /g, '_')];
      if (c && !chips.includes(c)) chips.push(c);
    }
    if (!chips.length) {
      for (const f of det.feats || []) {
        if (f === speed) continue;
        const hit = FEAT_CHIPS.find(([re]) => re.test(f.name));
        const c = hit ? hit[1] : f.name.length <= 28 ? f.name : '';
        if (c && !chips.includes(c)) chips.push(c);
      }
    }
    if (speed && it.kind !== 'roadwork') chips.unshift(`${speed.q} ${speed.unit || 'km/h'}`.trim());
    if (p.place) rows.push(['Sijainti', p.place]);
    if (p.length) rows.push(['Pituus', p.length]);
    const when = rangeFi(it.start, it.end, now);
    if (when) rows.push(['Voimassa', when]);
    const sched = workingHoursFi(det.hours);
    if (sched) rows.push(['Aikataulu', sched]);
    if (it.text || (it.info?.phases || []).length) more = { text: [it.text, det.extra].filter(Boolean).join('\n'), phases: it.info?.phases || [] };
  }
  if (distTxt) subParts.push(`${distTxt} edessä`);
  return { label, title, sub: subParts.filter(Boolean).join(' · '), key, chips, rows, more };
}
