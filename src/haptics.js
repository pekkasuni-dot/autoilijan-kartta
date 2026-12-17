// Värinäpalaute Revontulen tapaan (suni-ui createHaptics/installHaptics): vain sovelluksessa, Capacitorin
// Haptics-lisäosalla (@capacitor/haptics, natiivipuoli). Kytkimet ja valinnat: "valinta muuttui"; napit
// (valikko, sijainti/kompassi, Äänet, Merkitse kamera, Kumoa, sulje, takaisin): kevyt isku; voimakkuusliuku:
// naksahdus askelilla. Asetus Valikko > Ääni > Värinäpalaute.
import { Capacitor } from '@capacitor/core';
import { prefs } from './main.js';

let h = null;
export const hapticsSupported = Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('Haptics');
export const haptic = {
  selection: () => h?.selection(),
  impact: () => h?.impact(),
  tick: () => h?.tick(),
  end: () => h?.end(),
};
// Luodaan vasta käynnistyksessä, kun Capacitorin silta on varmasti valmis (9.12. versio loi sen moduulin latautuessa).
export function initHaptics() {
  const UI = window.SuniUI;
  if (!UI || !hapticsSupported) return;
  h = UI.createHaptics({ isEnabled: () => prefs.haptics !== false });
  UI.installHaptics(h, { impactSel: '.sheet-close, .sheet-back, .gbtn, .big, #flash button, .pick' });
}
