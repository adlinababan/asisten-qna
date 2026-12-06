import { json, checkAuth, getLLMConfig, resolveModel } from './_shared.js';
import { buildSystemPrompt, buildUserMessage, LENGTH_OPTIONS } from '../assets/prompt.js';

// POST /api/answer
// Body: { question, transcript, chunks: [{title, page, text}], settings: {profile, event, lang, length, prompt} }
// Respons: teks jawaban di-stream (text/plain).

export default {
  async fetch(request) {
    if (request.method === 'GET') return new Response(null, { status: 204 }); // pemanasan (warm-up)
    if (request.method !== 'POST') return json({ error: 'Gunakan metode POST.' }, 405);
    const denied = checkAuth(request);
    if (denied) return denied;

    const base = getLLMConfig();
    if (!base) {
      return json({
        error: 'Belum ada API key AI di server. Isi OPENROUTER_API_KEY, GROQ_API_KEY (gratis), atau GEMINI_API_KEY di Environment Variables Vercel, lalu redeploy.',
        code: 'nokey',
      }, 500);
    }

    let body;
    try {
      body = await request.json();
    } catch {
      return json({ error: 'Body harus JSON.' }, 400);
    }
    const question = String(body?.question ?? '').trim();
    if (!question) return json({ error: 'Pertanyaan kosong.' }, 400);

    const settings = body?.settings || {};
    const cfg = { ...base, model: resolveModel(base, settings.model) };
    const limit = Number(process.env.CONTEXT_CHAR_LIMIT) || 9000;
    const messages = [
      { role: 'system', content: buildSystemPrompt(settings) },
      { role: 'user', content: buildUserMessage({ question, transcript: body?.transcript, chunks: body?.chunks }, limit) },
    ];
    const maxTokens = (LENGTH_OPTIONS[settings.length] || LENGTH_OPTIONS.singkat).maxTokens;

    let upstream;
    try {
      upstream = await callLLM(cfg, messages, maxTokens, request.signal);
    } catch (err) {
      if (err?.name === 'AbortError') return new Response(null, { status: 499 });
      return json({ error: 'Tidak bisa menghubungi penyedia AI: ' + (err?.message || err) }, 502);
    }
    if (!upstream.ok) {
      const detail = await upstream.text().catch(() => '');
      return json({ error: friendlyError(upstream.status, detail, cfg), detail: detail.slice(0, 600) }, upstream.status === 429 ? 429 : 502);
    }

    return new Response(sseToText(upstream.body), {
      headers: {
        'content-type': 'text/plain; charset=utf-8',
        'cache-control': 'no-store',
        'x-llm': `${cfg.provider}:${cfg.model}`,
      },
    });
  },
};

function reasoningEffort(cfg) {
  const e = (process.env.LLM_REASONING_EFFORT || '').toLowerCase().trim();
  if (e === 'off') return null;
  if (e) return e;
  // Model "berpikir" dibuat secepat mungkin agar jawaban segera muncul.
  if (/gpt-oss|gemini|deepseek|\/o\d/i.test(cfg.model)) return 'low';
  if (cfg.provider === 'gemini') return 'low';
  return null;
}

async function callLLM(cfg, messages, maxTokens, signal) {
  const base = { model: cfg.model, messages, stream: true, temperature: 0.4, max_tokens: maxTokens };
  // OpenRouter: pilih penyedia dengan waktu respons tercepat untuk model ini.
  if (cfg.provider === 'openrouter') base.provider = { sort: 'latency' };
  const effort = reasoningEffort(cfg);
  const withEffort = !effort
    ? base
    : cfg.provider === 'openrouter'
      ? { ...base, reasoning: { effort, exclude: true } }
      : { ...base, reasoning_effort: effort };
  const post = (payload) => fetch(`${cfg.baseURL}/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${cfg.apiKey}`, ...(cfg.headers || {}) },
    body: JSON.stringify(payload),
    signal,
  });
  let res = await post(withEffort);
  if (!res.ok && res.status === 400 && effort) {
    const text = await res.clone().text().catch(() => '');
    if (/reason/i.test(text)) res = await post(base); // model tidak mendukung pengaturan reasoning
  }
  return res;
}

function friendlyError(status, detail, cfg) {
  if (status === 401 || status === 403) return `API key ditolak oleh ${cfg.provider}. Periksa kembali key di Environment Variables.`;
  if (status === 402) return 'Saldo/kredit OpenRouter habis. Isi ulang di openrouter.ai/settings/credits.';
  if (status === 429) return 'Kuota gratis penyedia AI sedang penuh (rate limit). Tunggu ±1 menit, atau pilih jawaban "Singkat".';
  if (status === 404 || /model/i.test(detail)) return `Model "${cfg.model}" tidak tersedia. Atur LLM_MODEL di Environment Variables.`;
  return `Penyedia AI mengembalikan error ${status}.`;
}

/** Mengubah stream SSE OpenAI-compatible menjadi stream teks biasa. */
function sseToText(body) {
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  let reader;
  let buffer = '';
  return new ReadableStream({
    start() {
      reader = body.getReader();
    },
    async pull(controller) {
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) {
            controller.close();
            return;
          }
          buffer += decoder.decode(value, { stream: true });
          let out = '';
          let idx;
          while ((idx = buffer.indexOf('\n')) >= 0) {
            const line = buffer.slice(0, idx).trim();
            buffer = buffer.slice(idx + 1);
            if (!line.startsWith('data:')) continue;
            const data = line.slice(5).trim();
            if (!data || data === '[DONE]') continue;
            try {
              const j = JSON.parse(data);
              if (j.error) {
                out += `\n\n⚠️ ${j.error.message || 'Error dari penyedia AI.'}`;
                continue;
              }
              const t = j.choices?.[0]?.delta?.content;
              if (t) out += t;
            } catch {
              /* baris SSE tidak lengkap/bukan JSON: abaikan */
            }
          }
          if (out) {
            controller.enqueue(encoder.encode(out));
            return;
          }
        }
      } catch (err) {
        if (err?.name !== 'AbortError') controller.enqueue(encoder.encode('\n\n⚠️ Koneksi ke AI terputus.'));
        controller.close();
      }
    },
    cancel(reason) {
      reader?.cancel(reason).catch(() => {});
    },
  });
}
