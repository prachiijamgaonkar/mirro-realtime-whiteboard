// Voice to sticky notes using the browser's SpeechRecognition (Chrome, Edge, Safari). No audio leaves
// the app: the browser vendor's recogniser does the transcription; we only receive text.
export type VoiceState = 'idle' | 'listening' | 'error';

export const voiceSupported = () => !!((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition);

/** A browser set to (usually default) US or UK English in India is heard far better as Indian English. */
function voiceLang() {
  const lang = navigator.language || 'en-US';
  const inIndia = ['Asia/Kolkata', 'Asia/Calcutta'].includes(Intl.DateTimeFormat().resolvedOptions().timeZone);
  return inIndia && lang.startsWith('en') ? 'en-IN' : lang;
}

export function startVoice(onNote: (text: string) => void, onState: (s: VoiceState, msg?: string) => void) {
  const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
  if (!SR) { onState('error', 'Voice input is not supported in this browser. Try Chrome, Edge or Safari.'); return () => {}; }
  const rec = new SR();
  rec.continuous = true; rec.interimResults = false; rec.lang = voiceLang();
  let wantOn = true;
  rec.onresult = (ev: any) => {
    for (let i = ev.resultIndex; i < ev.results.length; i++) {
      if (!ev.results[i].isFinal) continue;
      const text = String(ev.results[i][0].transcript).trim();
      if (text) onNote(text.charAt(0).toUpperCase() + text.slice(1));
    }
  };
  rec.onerror = (ev: any) => {
    if (ev.error === 'no-speech' || ev.error === 'aborted') return; // normal pauses
    wantOn = false;
    onState('error', ev.error === 'not-allowed' ? 'Microphone permission was denied.' : `Voice error: ${ev.error}`);
  };
  rec.onend = () => { if (wantOn) { try { rec.start(); } catch { /* already restarting */ } } else onState('idle'); }; // browsers stop after silence; keep going until the user stops
  try { rec.start(); onState('listening'); } catch (e: any) { onState('error', e.message); }
  return () => { wantOn = false; try { rec.stop(); } catch { /* not started */ } onState('idle'); };
}
