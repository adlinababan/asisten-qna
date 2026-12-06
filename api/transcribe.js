import { json, checkAuth, getSTTConfig } from './_shared.js';

// POST /api/transcribe?lang=id|en&hint=...   body: audio/wav (potongan suara dari Zoom)
// Meneruskan audio ke OpenRouter (mis. gpt-4o-transcribe) atau Groq Whisper, mengembalikan { text }.

const MAX_BYTES = 4_000_000; // batas body Vercel Function ±4,5 MB

export default {
  async fetch(request) {
    if (request.method === 'GET') return new Response(null, { status: 204 }); // pemanasan (warm-up)
    if (request.method !== 'POST') return json({ error: 'Gunakan metode POST.' }, 405);
    const denied = checkAuth(request);
    if (denied) return denied;

    const cfg = getSTTConfig();
    if (!cfg) {
      return json({ error: 'Mode transkripsi AI butuh OPENROUTER_API_KEY atau GROQ_API_KEY di Environment Variables Vercel.', code: 'nokey' }, 500);
    }

    const url = new URL(request.url);
    const lang = (url.searchParams.get('lang') || '').slice(0, 5);
    const hint = (url.searchParams.get('hint') || '').slice(0, 400);

    const audio = await request.arrayBuffer();
    if (audio.byteLength < 2000) return json({ text: '' });
    if (audio.byteLength > MAX_BYTES) return json({ error: 'Potongan audio terlalu besar.' }, 413);
    const language = lang === 'id' || lang === 'en' ? lang : '';
    const prompt = hint ? `Kosakata yang mungkin muncul / expected vocabulary: ${hint}` : '';

    let res;
    try {
      res = cfg.provider === 'openrouter'
        ? await viaOpenRouter(cfg, audio, language, prompt, request.signal)
        : await viaGroq(cfg, audio, language, prompt, request.signal);
    } catch (err) {
      return json({ error: `Tidak bisa menghubungi ${cfg.provider}: ` + (err?.message || err) }, 502);
    }

    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      if (res.status === 429) {
        return json({ error: 'Batas transkripsi tercapai sementara. Dilanjutkan sebentar lagi.', code: 'rate' }, 429, {
          'retry-after': res.headers.get('retry-after') || '10',
        });
      }
      if (res.status === 401 || res.status === 403) return json({ error: `API key ${cfg.provider} ditolak. Periksa key Anda.` }, 502);
      if (res.status === 402) return json({ error: 'Saldo/kredit OpenRouter habis. Isi ulang di openrouter.ai/settings/credits.' }, 402);
      return json({ error: `Transkripsi ${cfg.provider} error ${res.status}.`, detail: detail.slice(0, 400) }, 502);
    }

    const data = await res.json().catch(() => ({}));
    return json({ text: String(data.text || '').trim() });
  },
};

function viaOpenRouter(cfg, audio, language, prompt, signal) {
  const body = {
    model: cfg.model,
    input_audio: { data: Buffer.from(audio).toString('base64'), format: 'wav' },
  };
  if (language) body.language = language;
  if (prompt) body.prompt = prompt;
  return fetch('https://openrouter.ai/api/v1/audio/transcriptions', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${cfg.apiKey}`, 'X-Title': 'Asisten Q&A Narasumber' },
    body: JSON.stringify(body),
    signal,
  });
}

function viaGroq(cfg, audio, language, prompt, signal) {
  const form = new FormData();
  form.append('file', new Blob([audio], { type: 'audio/wav' }), 'audio.wav');
  form.append('model', cfg.model);
  form.append('response_format', 'json');
  form.append('temperature', '0');
  if (language) form.append('language', language);
  if (prompt) form.append('prompt', prompt);
  return fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
    method: 'POST',
    headers: { authorization: `Bearer ${cfg.apiKey}` },
    body: form,
    signal,
  });
}
