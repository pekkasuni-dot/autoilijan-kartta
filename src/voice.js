// Puhehaku (Pekka 19.12.): mikrofoninappi hakukenttään kuten Googlessa.
// iPhonessa Applen puheentunnistus (SFSpeechRecognizer, suomi) lisäosalla
// @capacitor-community/speech-recognition. iOS ei lopeta kuuntelua itse hiljaisuuteen,
// joten lopetetaan, kun tulos ei ole muuttunut hetkeen.
import { Capacitor, registerPlugin } from '@capacitor/core';

const SR = registerPlugin('SpeechRecognition');
const SILENCE_MS = 1400; // tauko puheen jälkeen -> valmis
const NO_SPEECH_MS = 7000; // ei puhetta lainkaan -> lopetus
const MAX_MS = 15000;

export const voiceSupported = () => Capacitor.isNativePlatform();

let session = null;

/**
 * Kuuntelee yhden lauseen. onText(teksti) kutsutaan välituloksilla, onState('listening'|'idle').
 * Palauttaa lopullisen tekstin ('' jos ei puhetta) tai heittää virheen { code: 'denied'|'unavailable'|... }.
 */
export async function listen({ onText = () => {}, onState = () => {} } = {}) {
  if (session) {
    stopListening();
    return '';
  }
  const { available } = await SR.available().catch(() => ({ available: false }));
  if (!available) throw Object.assign(new Error('unavailable'), { code: 'unavailable' });
  let perm = await SR.checkPermissions().catch(() => ({ speechRecognition: 'denied' }));
  if (perm.speechRecognition !== 'granted') perm = await SR.requestPermissions().catch(() => ({ speechRecognition: 'denied' }));
  if (perm.speechRecognition !== 'granted') throw Object.assign(new Error('denied'), { code: 'denied' });

  return new Promise((resolve) => {
    let text = '';
    let silence = 0;
    const s = (session = { done: null });
    const finish = async () => {
      if (session !== s) return;
      session = null;
      clearTimeout(silence);
      clearTimeout(noSpeech);
      clearTimeout(cap);
      await SR.stop().catch(() => {});
      await SR.removeAllListeners().catch(() => {});
      onState('idle');
      resolve(text.trim());
    };
    s.done = finish;
    const noSpeech = setTimeout(() => { if (!text) finish(); }, NO_SPEECH_MS);
    const cap = setTimeout(finish, MAX_MS);
    SR.addListener('partialResults', (d) => {
      const t = d?.matches?.[0] || '';
      if (!t || t === text) return;
      text = t;
      onText(t);
      clearTimeout(silence);
      silence = setTimeout(finish, SILENCE_MS);
    });
    SR.addListener('listeningState', (d) => { if (d?.status === 'stopped') finish(); });
    onState('listening');
    SR.start({ language: 'fi-FI', maxResults: 1, partialResults: true, popup: false }).catch(() => finish());
  });
}

export function stopListening() {
  session?.done?.();
}
