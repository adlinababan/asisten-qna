// File berawalan "_" tidak dijadikan endpoint oleh Vercel; hanya dipakai bersama.

export function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...extraHeaders,
    },
  });
}

/** Jika APP_PASSWORD diisi, setiap request wajib membawa header x-app-password yang sama. */
export function checkAuth(request) {
  const pw = process.env.APP_PASSWORD;
  if (!pw) return null;
  const got = request.headers.get('x-app-password') || '';
  if (got !== pw) {
    return json({ error: 'Password aplikasi salah atau belum diisi.', code: 'auth' }, 401);
  }
  return null;
}

/** Pilihan model yang ditampilkan di aplikasi saat memakai OpenRouter (alias "~…-latest" selalu menunjuk versi terbaru). */
export const OPENROUTER_MODELS = [
  { id: '~anthropic/claude-sonnet-latest', label: 'Claude Sonnet (terbaru) — akurat & cepat' },
  { id: '~anthropic/claude-opus-latest', label: 'Claude Opus (terbaru) — paling akurat, lebih lambat' },
  { id: '~google/gemini-flash-latest', label: 'Gemini Flash (terbaru) — tercepat & hemat' },
  { id: '~google/gemini-pro-latest', label: 'Gemini Pro (terbaru) — akurat' },
];

/**
 * Memilih penyedia LLM dari environment variable.
 * Prioritas: LLM_PROVIDER (jika diisi) → OPENROUTER_API_KEY → GROQ_API_KEY → GEMINI_API_KEY → LLM_BASE_URL+LLM_API_KEY.
 * Semua memakai format OpenAI-compatible Chat Completions.
 */
export function getLLMConfig(env = process.env) {
  const candidates = {
    openrouter: env.OPENROUTER_API_KEY && {
      provider: 'openrouter',
      baseURL: 'https://openrouter.ai/api/v1',
      apiKey: env.OPENROUTER_API_KEY,
      model: env.LLM_MODEL || OPENROUTER_MODELS[0].id,
      headers: { 'X-Title': 'Asisten Q&A Narasumber' },
    },
    groq: env.GROQ_API_KEY && {
      provider: 'groq',
      baseURL: 'https://api.groq.com/openai/v1',
      apiKey: env.GROQ_API_KEY,
      model: env.LLM_MODEL || 'openai/gpt-oss-120b',
    },
    gemini: env.GEMINI_API_KEY && {
      provider: 'gemini',
      baseURL: 'https://generativelanguage.googleapis.com/v1beta/openai',
      apiKey: env.GEMINI_API_KEY,
      model: env.LLM_MODEL || 'gemini-flash-latest',
    },
    custom: env.LLM_BASE_URL && env.LLM_API_KEY && {
      provider: 'custom',
      baseURL: env.LLM_BASE_URL.replace(/\/+$/, ''),
      apiKey: env.LLM_API_KEY,
      model: env.LLM_MODEL || 'gpt-4o-mini',
    },
  };
  const wanted = (env.LLM_PROVIDER || '').toLowerCase().trim();
  if (wanted && candidates[wanted]) return candidates[wanted];
  return candidates.openrouter || candidates.groq || candidates.gemini || candidates.custom || null;
}

/** Model yang boleh dipilih dari aplikasi (hanya untuk OpenRouter). */
export function resolveModel(cfg, requested, env = process.env) {
  const m = String(requested || '').trim();
  if (!m || cfg.provider !== 'openrouter') return cfg.model;
  if (!/^~?[\w.-]+\/[\w.:-]+$/.test(m)) return cfg.model;
  const allowed = (env.ALLOWED_MODELS || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (allowed.length && !allowed.includes(m) && !OPENROUTER_MODELS.some((x) => x.id === m)) return cfg.model;
  return m;
}

/**
 * Penyedia speech-to-text untuk mode "AI transcription".
 * Prioritas: STT_PROVIDER → OPENROUTER_API_KEY → GROQ_API_KEY.
 */
export function getSTTConfig(env = process.env) {
  const candidates = {
    openrouter: env.OPENROUTER_API_KEY && {
      provider: 'openrouter',
      apiKey: env.OPENROUTER_API_KEY,
      model: env.STT_MODEL || 'openai/gpt-4o-transcribe',
      minGapMs: 1500,
    },
    groq: env.GROQ_API_KEY && {
      provider: 'groq',
      apiKey: env.GROQ_API_KEY,
      model: env.STT_MODEL || env.WHISPER_MODEL || 'whisper-large-v3-turbo',
      minGapMs: 5000, // free tier ±20 request/menit
    },
  };
  const wanted = (env.STT_PROVIDER || '').toLowerCase().trim();
  if (wanted && candidates[wanted]) return candidates[wanted];
  return candidates.openrouter || candidates.groq || null;
}
