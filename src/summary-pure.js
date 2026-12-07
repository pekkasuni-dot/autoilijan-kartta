// Ajon yhteenveto kahdesta lokista: selainosan (js) ja natiiviosan (native) rivit.
// Natiivi on vertailukohta: se saa sijainnit iOS:ltä suoraan eikä riipu selainosasta.

export const GAP_MS = 15000; // tätä pidempi tauko selainosan sijainneissa = katko
export const MATCH_MS = 20000; // sama kamera varoitettu molemmissa tämän ajan sisällä = osuma

export function summarize(js, nat) {
  const jsPos = js.filter((r) => r.type === 'pos').map((r) => r.t);
  const natPos = nat.filter((r) => r.type === 'pos').map((r) => r.t);
  const all = [...js, ...nat].map((r) => r.t);
  const start = all.length ? Math.min(...all) : 0;
  const end = all.length ? Math.max(...all) : 0;

  // Selainosan katkot: pitkä väli JS-sijainneissa, jonka aikana natiivi sai sijainteja.
  const gaps = [];
  const edges = [start, ...jsPos, end];
  for (let i = 1; i < edges.length; i++) {
    const a = edges[i - 1];
    const b = edges[i];
    if (b - a <= GAP_MS) continue;
    const natIn = natPos.filter((t) => t > a && t < b).length;
    if (natIn >= 5) gaps.push({ from: a, to: b, ms: b - a, natPos: natIn });
  }

  const jsWarn = js.filter((r) => r.type === 'warn');
  const natWarn = nat.filter((r) => r.type === 'warn');
  const used = new Set();
  const missed = [];
  let matched = 0;
  for (const n of natWarn) {
    const i = jsWarn.findIndex((j, k) => !used.has(k) && j.cam === n.cam && Math.abs(j.t - n.t) <= MATCH_MS);
    if (i >= 0) {
      used.add(i);
      matched++;
    } else missed.push(n);
  }
  const onlyJs = jsWarn.filter((_, k) => !used.has(k)).length;
  const reloads = js.filter((r) => r.type === 'boot' && r.resumed).length;
  const spoken = nat.filter((r) => r.type === 'speak').length;
  const spokenDone = nat.filter((r) => r.type === 'speak-done').length;
  const longest = gaps.reduce((m, g) => Math.max(m, g.ms), 0);
  const gapTotal = gaps.reduce((s, g) => s + g.ms, 0);

  let verdict;
  if (!natPos.length) verdict = 'Ei vertailudataa (natiiviloki tyhjä).';
  else if (!natWarn.length && !gaps.length) verdict = 'Ei katkoja, mutta yhtään kameraa ei ohitettu. Aja reitti, jolla on kamera tai testipiste.';
  else if (!missed.length && !gaps.length) verdict = 'Selainosa toimi koko ajon: kaikki varoitukset tulivat. Natiiviosaa ei tämän ajon perusteella tarvita.';
  else verdict = `Selainosa katkesi tai jätti varoituksia tulematta (${missed.length} puuttui, katkoja ${gaps.length}). Varoitusmoottori kannattaa siirtää natiiviksi.`;

  return {
    minutes: Math.round((end - start) / 60000),
    jsPositions: jsPos.length,
    nativePositions: natPos.length,
    gaps,
    gapSeconds: Math.round(gapTotal / 1000),
    longestGapSeconds: Math.round(longest / 1000),
    reloads,
    nativeWarnings: natWarn.length,
    matched,
    missed,
    onlyJs,
    spoken,
    spokenDone,
    verdict,
  };
}
