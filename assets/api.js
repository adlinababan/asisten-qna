// Pemanggilan ke Vercel Functions (/api/*).

const PW_KEY = 'qna.password';

export async function apiFetch(path, opts = {}, retry = true) {
  const headers = new Headers(opts.headers || {});
  const pw = localStorage.getItem(PW_KEY);
  if (pw) headers.set('x-app-password', pw);
  const res = await fetch(path, { ...opts, headers });
  if (res.status === 401 && retry) {
    const next = window.prompt('Aplikasi ini dikunci. Masukkan password aplikasi (APP_PASSWORD):');
    if (next) {
      localStorage.setItem(PW_KEY, next);
      return apiFetch(path, opts, false);
    }
  }
  return res;
}

export async function getStatus() {
  try {
    const r = await fetch('/api/status', { cache: 'no-store' });
    if (!r.ok) return null;
    return await r.json();
  } catch {
    return null;
  }
}

/** Meminta jawaban dan memanggil onText(potongan) setiap ada teks baru. */
export async function streamAnswer(payload, onText, signal) {
  const res = await apiFetch('/api/answer', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
    signal,
  });
  if (!res.ok) {
    let d = {};
    try {
      d = await res.json();
    } catch {
      /* bukan JSON */
    }
    throw new Error(d.error || `Gagal meminta jawaban (HTTP ${res.status}).`);
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    const t = dec.decode(value, { stream: true });
    if (t) onText(t);
  }
  return res.headers.get('x-llm') || '';
}

export function llmLabel(status) {
  if (!status) return { text: 'Server belum terhubung', ok: false };
  if (!status.llm) return { text: 'API key AI belum diisi', ok: false };
  return { text: `AI: ${status.llm.provider} · ${status.llm.model}`, ok: true };
}
