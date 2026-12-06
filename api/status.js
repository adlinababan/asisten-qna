import { json, getLLMConfig, getSTTConfig, OPENROUTER_MODELS } from './_shared.js';

// GET /api/status — memberi tahu halaman web penyedia AI mana yang aktif (tanpa membocorkan key).
export default {
  async fetch() {
    const cfg = getLLMConfig();
    const stt = getSTTConfig();
    return json({
      ok: true,
      llm: cfg ? { provider: cfg.provider, model: cfg.model } : null,
      models: cfg?.provider === 'openrouter' ? OPENROUTER_MODELS : [],
      stt: stt ? { provider: stt.provider, model: stt.model, minGapMs: stt.minGapMs } : null,
      whisper: Boolean(stt),
      auth: Boolean(process.env.APP_PASSWORD),
    });
  },
};
