import { DEFAULT_PROMPT } from './prompt.js';

const KEY = 'qna.settings';

export const DEFAULTS = {
  profile: '',
  event: '',
  lang: 'auto', // auto | id | en | bi
  length: 'singkat', // singkat | sedang | panjang
  model: '', // kosong = model default server (pilihan hanya untuk OpenRouter)
  prompt: '', // kosong = pakai DEFAULT_PROMPT
  sttEngine: '', // '' = otomatis (Transkripsi AI bila tersedia) | browser | whisper
  source: '', // '' = otomatis (HP → mic, laptop → zoom) | zoom | mic
  sttLang: 'id', // id | en | auto (auto hanya untuk whisper)
  autoAnswer: true,
  fontSize: 22,
  skipRefs: true,
};

export function loadSettings() {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || '{}') };
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveSettings(s) {
  const copy = { ...s };
  if ((copy.prompt || '').trim() === DEFAULT_PROMPT.trim()) copy.prompt = '';
  try {
    localStorage.setItem(KEY, JSON.stringify(copy));
  } catch {
    /* penyimpanan penuh/diblokir */
  }
}

/** Bagian pengaturan yang dikirim ke server saat meminta jawaban. */
export function answerSettings(s) {
  return { profile: s.profile, event: s.event, lang: s.lang, length: s.length, prompt: s.prompt, model: s.model };
}
