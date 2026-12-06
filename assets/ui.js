import { escapeHtml, renderAnswer } from './render.js';
import { getStatus, llmLabel } from './api.js';

let toastTimer;
export function toast(msg, ms = 4200) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), ms);
}

export async function initBadge() {
  const status = await getStatus();
  const el = document.getElementById('llmBadge');
  if (el) {
    const { text, ok } = llmLabel(status);
    el.textContent = text;
    el.className = 'badge ' + (ok ? 'ok' : 'bad');
    if (!ok) el.title = 'Isi GROQ_API_KEY atau GEMINI_API_KEY di Environment Variables Vercel, lalu redeploy.';
  }
  return status;
}

const fmtTime = (d) => d.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

/** Kartu jawaban: pertanyaan + jawaban yang di-stream + sumber. */
export function createAnswerCard(question, chunks = []) {
  const el = document.createElement('article');
  el.className = 'answer-card latest';
  const sources = [];
  const seen = new Set();
  for (const c of chunks) {
    const label = c.page ? `${c.title} · hal. ${c.page}` : c.title;
    if (seen.has(label)) continue;
    seen.add(label);
    sources.push(label);
  }
  el.innerHTML = `
    <div class="q"><span class="qt">❓ ${escapeHtml(question)}</span><time>${fmtTime(new Date())}</time></div>
    <div class="a typing"></div>
    <div class="meta">
      ${sources.length ? sources.slice(0, 5).map((s) => `<span class="chip" title="${escapeHtml(s)}">📄 ${escapeHtml(s)}</span>`).join('') : '<span class="chip">Tanpa dokumen</span>'}
      <span class="spacer"></span>
      <button class="btn small" data-act="stop">Hentikan</button>
      <button class="btn small" data-act="copy" hidden>Salin</button>
      <button class="btn small" data-act="retry" hidden>Ulangi</button>
    </div>`;
  const body = el.querySelector('.a');
  let text = '';
  const card = {
    el,
    question,
    controller: new AbortController(),
    append(t) {
      text += t;
      body.innerHTML = renderAnswer(text);
    },
    get text() {
      return text;
    },
    reset() {
      text = '';
      body.innerHTML = '';
      body.classList.add('typing');
      card.controller = new AbortController();
      el.querySelector('[data-act=stop]').hidden = false;
      el.querySelector('[data-act=copy]').hidden = true;
      el.querySelector('[data-act=retry]').hidden = true;
    },
    finish(note) {
      body.classList.remove('typing');
      if (!text.trim() && !note) body.innerHTML = '<p class="warn">⚠️ AI tidak mengembalikan teks. Coba Ulangi.</p>';
      if (note) body.insertAdjacentHTML('beforeend', `<p class="warn">${escapeHtml(note)}</p>`);
      el.querySelector('[data-act=stop]').hidden = true;
      el.querySelector('[data-act=copy]').hidden = !text.trim();
      el.querySelector('[data-act=retry]').hidden = false;
    },
    fail(message) {
      body.classList.remove('typing');
      body.innerHTML = `<p class="err">⚠️ ${escapeHtml(message)}</p>`;
      el.querySelector('[data-act=stop]').hidden = true;
      el.querySelector('[data-act=retry]').hidden = false;
    },
    onRetry: null,
  };
  el.querySelector('[data-act=stop]').addEventListener('click', () => card.controller.abort());
  el.querySelector('[data-act=copy]').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(text.replace(/\*\*/g, ''));
      toast('Jawaban disalin.');
    } catch {
      toast('Tidak bisa menyalin otomatis.');
    }
  });
  el.querySelector('[data-act=retry]').addEventListener('click', () => card.onRetry?.());
  return card;
}

/** Menjalankan permintaan jawaban ke sebuah kartu (dipakai halaman live & uji). */
export async function runAnswer(card, payload, streamAnswer) {
  try {
    await streamAnswer(payload, (t) => card.append(t), card.controller.signal);
    card.finish();
  } catch (err) {
    if (err?.name === 'AbortError') card.finish(card.text ? '' : 'Dihentikan.');
    else card.fail(err?.message || String(err));
  }
}

/** Mengisi <select> model AI dari /api/status (hanya bila server memakai OpenRouter). */
export function fillModelSelect(select, status, current) {
  const models = status?.models || [];
  if (!models.length) return false;
  const def = status.llm?.model;
  const opts = [`<option value="">Default server (${escapeHtml(def)})</option>`]
    .concat(models.filter((m) => m.id !== def).map((m) => `<option value="${escapeHtml(m.id)}">${escapeHtml(m.label)}</option>`));
  const defLabel = models.find((m) => m.id === def)?.label;
  if (defLabel) opts[0] = `<option value="">${escapeHtml(defLabel)} · default</option>`;
  if (current && !models.some((m) => m.id === current)) opts.push(`<option value="${escapeHtml(current)}">${escapeHtml(current)}</option>`);
  select.innerHTML = opts.join('');
  select.value = current || '';
  return true;
}
