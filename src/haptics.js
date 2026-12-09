// Värinäpalaute Revontulen ja Eräkarttojen tapaan (suni-ui createHaptics/installHaptics): vain sovelluksessa,
// Capacitorin Haptics-lisäosalla. Kytkimet ja valinnat: "valinta muuttui", sulje- ja takaisin-napit: kevyt isku,
// (natiivipuoli: @capacitor/haptics package.jsonissa, cap sync lisää sen iOS-projektiin) voimakkuusliuku: naksahdus askelilla. Ei karttanappeja eikä isoja nappeja. Asetus Valikko > Ääni > Värinäpalaute.
import { prefs } from './main.js';

const UI = window.SuniUI;
const h = UI?.createHaptics({ isEnabled: () => prefs.haptics !== false });
export const hapticsSupported = !!h?.supported;
export const haptic = {
  selection: () => h?.selection(),
  impact: () => h?.impact(),
  tick: () => h?.tick(),
  end: () => h?.end(),
};
export function initHaptics() {
  if (h) UI.installHaptics(h, { impactSel: '.sheet-close, .sheet-back' });
}
