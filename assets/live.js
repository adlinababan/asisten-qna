import { loadSettings, saveSettings, answerSettings } from './settings.js';
import { LANG_OPTIONS, LENGTH_OPTIONS } from './prompt.js';
import { listDocs } from './db.js';
import { retrieve } from './rag.js';
import { classify } from './detect.js';
import { escapeHtml } from './render.js';
import { apiFetch, streamAnswer } from './api.js';
import { toast, initBadge, createAnswerCard, runAnswer, fillModelSelect } from './ui.js';
import { WebSpeechEngine, WhisperEngine, webSpeechSupport } from './stt.js';

const $ = (s) => document.querySelector(s);
const S = loadSettings();
let docs = [];
let status = null;

const state = {
  running: false,
  stream: null,
  track: null,
  engine: null,
  lines: [],
  interim: '',
  finalBuf: '',
  flushTimer: null,
  auto: null, // jawaban otomatis terakhir (untuk menggabungkan kalimat lanjutan)
  awaitQ: null, // kalimat pembuka yang sedang menunggu isi pertanyaan
  lastAnswered: -1,
  meterStop: null,
  audioCtx: null,
  wakeLock: null,
  autoPauseUntil: 0, // mode mikrofon: jeda deteksi otomatis saat narasumber membacakan jawaban
};

const IS_MOBILE = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent));
const sourceMode = () => S.source || (IS_MOBILE || !navigator.mediaDevices?.getDisplayMedia ? 'mic' : 'zoom');
const engineMode = () => S.sttEngine || (status?.stt ? 'whisper' : 'browser');
const MIC_COOLDOWN_MS = 15000;
const MERGE_WINDOW_MS = 4000;
const INTRO_WAIT_MS = 12000; // setelah "I have a question for you", tunggu isi pertanyaannya
const TOPIC_FALLBACK_MS = 5000; // "Saya ada pertanyaan terkait X" tanpa lanjutan → jawab topiknya

// ------------------------------------------------------------------ UI dasar
function setFont(px) {
  S.fontSize = Math.max(14, Math.min(44, px));
  document.documentElement.style.setProperty('--answer-size', S.fontSize + 'px');
  if (pipWin) pipWin.document.documentElement.style.setProperty('--answer-size', S.fontSize + 'px');
  saveSettings(S);
}

function fillSelect(sel, options, current) {
  sel.innerHTML = Object.entries(options).map(([k, o]) => `<option value="${k}" ${k === current ? 'selected' : ''}>${escapeHtml(o.label)}</option>`).join('');
}

function showNotice(html) {
  const n = $('#notice');
  if (!html) {
    n.hidden = true;
    return;
  }
  n.innerHTML = html;
  n.hidden = false;
}

function setSttState(text, on = state.running) {
  $('#sttState').textContent = text;
  $('#dot').classList.toggle('on', on);
}

function updateButtons() {
  $('#btnStart').textContent = sourceMode() === 'mic' ? '▶ Mulai dengarkan (mikrofon)' : '▶ Mulai dengarkan Zoom';
  $('#btnStart').hidden = state.running;
  document.body.classList.toggle('running', state.running);
  $('#btnStop').hidden = !state.running;
}

// ------------------------------------------------------------------ transkrip
const fmt = (t) => new Date(t).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

function renderLine(line) {
  $('#trEmpty')?.remove();
  const el = document.createElement('div');
  el.className = 'line' + (line.q ? ' q' : '') + (line.kind?.startsWith('intro') ? ' intro' : '');
  el.dataset.id = line.id;
  el.innerHTML = `<time>${fmt(line.t)}</time><span class="lt">${escapeHtml(line.text)}</span><button class="btn small" title="Jawab kalimat ini">Jawab</button>`;
  el.querySelector('button').addEventListener('click', () => answer(line.text, [line.id]));
  const box = $('#transcript');
  const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 60;
  box.appendChild(el);
  if (atBottom) box.scrollTop = box.scrollHeight;
}

function renderInterim() {
  const parts = [state.finalBuf, state.interim].filter(Boolean).join(' ');
  $('#interim').textContent = parts ? parts + ' …' : '';
}

function markAnswered(ids) {
  for (const id of ids) document.querySelector(`.line[data-id="${id}"]`)?.classList.add('answered');
}

function startAuto(lines) {
  const card = answer(lines.map((l) => l.text).join(' '), lines.map((l) => l.id));
  state.auto = { lines: [...lines], card, startedAt: Date.now() };
}

function commitLine(text) {
  text = String(text || '').replace(/\s+/g, ' ').trim();
  if (!text) return;
  const kind = classify(text);
  const line = { id: state.lines.length, text, t: Date.now(), kind, q: kind === 'question' };
  state.lines.push(line);
  if (state.lines.length > 400) state.lines.splice(0, 100); // batasi memori
  renderLine(line);

  const now = Date.now();
  const a = state.auto;
  // Kalimat lanjutan dari penanya yang sama → gabungkan & ulangi jawaban (masih sangat awal).
  if (a && now - a.startedAt < MERGE_WINDOW_MS && (sourceMode() === 'zoom' || a.card.text.length < 40)) {
    a.lines.push(line);
    answer(a.lines.map((l) => l.text).join(' '), a.lines.map((l) => l.id), a.card, true);
    return;
  }
  if (!S.autoAnswer || now <= state.autoPauseUntil) {
    state.awaitQ = null;
    return;
  }

  // Sedang menunggu isi pertanyaan setelah kalimat pembuka.
  const w = state.awaitQ;
  if (w && now < w.until) {
    clearTimeout(w.timer);
    w.lines.push(line);
    if (kind === 'intro' || (kind === 'other' && text.split(' ').length < 3)) {
      w.until = now + INTRO_WAIT_MS; // "okay", "yes please", pembuka lagi → terus menunggu
      return;
    }
    state.awaitQ = null;
    setWaiting(false);
    startAuto(w.lines);
    return;
  }

  if (kind === 'intro' || kind === 'intro-topic') {
    state.awaitQ = { lines: [line], until: now + INTRO_WAIT_MS };
    setWaiting(true);
    const ref = state.awaitQ;
    ref.timer = setTimeout(() => {
      if (state.awaitQ !== ref) return;
      state.awaitQ = null;
      setWaiting(false);
      if (kind === 'intro-topic' && ref.lines.length === 1) startAuto(ref.lines);
    }, kind === 'intro-topic' ? TOPIC_FALLBACK_MS : INTRO_WAIT_MS);
    return;
  }
  if (kind === 'question') startAuto([line]);
}

function setWaiting(on) {
  document.querySelectorAll('.line.waiting').forEach((el) => el.classList.remove('waiting'));
  if (on) document.querySelector('#transcript .line:last-of-type')?.classList.add('waiting');
}

// Web Speech mengirim potongan final per frasa; satukan sampai ada jeda 0,8 detik.
function onFinalPhrase(text) {
  state.finalBuf = (state.finalBuf + ' ' + text).trim();
  renderInterim();
  clearTimeout(state.flushTimer);
  state.flushTimer = setTimeout(flushFinal, 800);
}

function flushFinal() {
  clearTimeout(state.flushTimer);
  const t = state.finalBuf;
  state.finalBuf = '';
  renderInterim();
  if (t) commitLine(t);
}

// ------------------------------------------------------------------ menjawab
function answerLatest() {
  state.autoPauseUntil = 0;
  state.auto = null;
  if (state.awaitQ) clearTimeout(state.awaitQ.timer);
  state.awaitQ = null;
  setWaiting(false);
  if (state.finalBuf) flushFinal();
  const fresh = state.lines.filter((l) => l.id > state.lastAnswered).slice(-3);
  let text = fresh.map((l) => l.text).join(' ');
  let ids = fresh.map((l) => l.id);
  if (state.interim) text = (text + ' ' + state.interim).trim();
  if (!text && state.lines.length) {
    const last = state.lines[state.lines.length - 1];
    text = last.text;
    ids = [last.id];
  }
  if (!text) return toast('Belum ada transkrip untuk dijawab.');
  answer(text, ids);
}

function answer(question, ids = [], reuseCard = null, merged = false) {
  if (sourceMode() === 'mic') state.autoPauseUntil = Date.now() + MIC_COOLDOWN_MS;
  if (ids.length) {
    state.lastAnswered = Math.max(state.lastAnswered, ...ids);
    markAnswered(ids);
  }
  const transcript = state.lines.slice(-8).map((l) => l.text).join('\n');
  const chunks = retrieve(question, docs, { budget: 5000, maxChunks: 6 });
  let card = reuseCard;
  if (card) {
    card.controller.abort();
    card.reset();
    card.setQuestion(question, chunks);
    if (merged) card.el.dataset.merged = '1';
  } else {
    card = createAnswerCard(question, chunks);
    const box = (pipWin ? pipWin.document : document).getElementById('answers');
    box.querySelector('#ansEmpty')?.remove();
    box.querySelectorAll('.answer-card.latest').forEach((c) => c.classList.remove('latest'));
    box.prepend(card.el);
    box.scrollTop = 0;
    const cards = box.querySelectorAll('.answer-card');
    for (let i = 30; i < cards.length; i++) cards[i].remove();
  }

  const payload = {
    question,
    transcript,
    chunks: chunks.map(({ title, page, text }) => ({ title, page, text })),
    settings: answerSettings(S),
  };
  const go = () => runAnswer(card, payload, streamAnswer);
  card.onRetry = () => {
    card.reset();
    go();
  };
  go();
  return card;
}

// ------------------------------------------------------------------ pemanasan server
// Vercel Function yang "dingin" butuh waktu ekstra pada permintaan pertama; panggil ringan secara berkala.
let warmTimer;
function warmUp() {
  for (const path of ['/api/answer', '/api/transcribe']) fetch(path, { method: 'GET', cache: 'no-store' }).catch(() => {});
}
function keepWarm(on) {
  clearInterval(warmTimer);
  if (on) warmTimer = setInterval(warmUp, 4 * 60 * 1000);
}

// ------------------------------------------------------------------ audio
function startMeter(track, ctx) {
  try {
    const src = ctx.createMediaStreamSource(new MediaStream([track]));
    const an = ctx.createAnalyser();
    an.fftSize = 1024;
    src.connect(an);
    const data = new Float32Array(an.fftSize);
    let raf;
    const tick = () => {
      an.getFloatTimeDomainData(data);
      let s = 0;
      for (const x of data) s += x * x;
      const rms = Math.sqrt(s / data.length);
      $('#meter').style.width = Math.min(100, rms * 600) + '%';
      raf = requestAnimationFrame(tick);
    };
    tick();
    state.meterStop = () => {
      cancelAnimationFrame(raf);
      src.disconnect();
      $('#meter').style.width = '0';
    };
  } catch {
    /* meter opsional */
  }
}

function sttError(code, msg) {
  const map = {
    network: 'Pengenalan suara Chrome butuh koneksi internet yang stabil.',
    'not-allowed': 'Izin pengenalan suara ditolak browser.',
    'service-not-allowed': 'Layanan pengenalan suara tidak diizinkan di browser ini. Coba mesin "Transkripsi AI".',
    'language-not-supported': 'Bahasa ini tidak didukung pengenalan suara browser.',
    'audio-capture': 'Audio dari Zoom tidak bisa dibaca.',
    unsupported: 'Browser ini belum bisa mengenali audio dari Zoom. Perbarui Chrome/Edge atau pilih mesin "Transkripsi AI".',
    rate: 'Batas transkripsi tercapai sementara — dilanjutkan otomatis.',
    ended: 'Berbagi audio dihentikan.',
  };
  toast(map[code] || `Speech-to-text: ${msg || code}`, 6000);
  if (['unsupported', 'not-allowed', 'service-not-allowed', 'language-not-supported', 'loop', 'audio-capture'].includes(code)) {
    setSttState('Pengenalan suara berhenti — lihat pesan', false);
  }
}

function whisperHint() {
  return docs
    .filter((d) => d.active !== false)
    .map((d) => d.title)
    .join('; ')
    .slice(0, 300);
}

async function startEngine() {
  const track = state.track;
  if (engineMode() === 'whisper') {
    if (status && !status.whisper) {
      showNotice('Mode <b>Transkripsi AI</b> butuh <code>OPENROUTER_API_KEY</code> atau <code>GROQ_API_KEY</code> di Environment Variables Vercel. Sementara ini pakai mesin bawaan browser.');
      S.sttEngine = 'browser';
      $('#engine').value = 'browser';
      saveSettings(S);
    } else {
      const lang = S.sttLang === 'auto' ? '' : S.sttLang;
      const eng = new WhisperEngine({
        track,
        ctx: state.audioCtx,
        minGapMs: status?.stt?.minGapMs ?? 5000,
        silenceMs: 700,
        send: async (wav) => {
          const q = new URLSearchParams({ lang, hint: whisperHint() });
          const r = await apiFetch('/api/transcribe?' + q, { method: 'POST', headers: { 'content-type': 'audio/wav' }, body: wav });
          const d = await r.json().catch(() => ({}));
          if (!r.ok) {
            const err = new Error(d.error || `HTTP ${r.status}`);
            err.status = r.status;
            throw err;
          }
          return d.text || '';
        },
        onText: (t) => commitLine(t),
        onError: sttError,
        onState: (s) => {
          const label = { listening: `Mendengarkan (${status?.stt?.provider || 'AI'})…`, speech: 'Ada yang berbicara…', transcribing: 'Menyalin ucapan…', stopped: 'Berhenti' }[s];
          if (label) setSttState(label, s !== 'stopped');
        },
      });
      state.engine = eng;
      await eng.start();
      return;
    }
  }

  const useTrack = sourceMode() === 'zoom';
  const sup = webSpeechSupport(useTrack);
  if (!sup.ok) {
    showNotice(escapeHtml(sup.reason));
    setSttState('Mesin bawaan tidak tersedia', false);
    return;
  }
  const eng = new WebSpeechEngine({
    track: useTrack ? track : null,
    lang: S.sttLang === 'en' ? 'en-US' : 'id-ID',
    onInterim: (t) => {
      state.interim = t;
      renderInterim();
    },
    onFinal: onFinalPhrase,
    onError: sttError,
    onState: (s) => {
      if (s === 'listening') setSttState('Mendengarkan (browser)…', true);
    },
  });
  state.engine = eng;
  eng.start();
}

async function stopEngine() {
  const eng = state.engine;
  state.engine = null;
  if (eng) await eng.stop();
  flushFinal();
  state.interim = '';
  renderInterim();
}

async function captureZoomAudio() {
  if (!navigator.mediaDevices?.getDisplayMedia) {
    showNotice('Perangkat ini tidak bisa mengambil audio Zoom secara langsung. Pilih sumber suara <b>Mikrofon</b> dan letakkan perangkat di dekat speaker laptop.');
    return null;
  }
  let stream;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: 1 },
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      systemAudio: 'include',
      selfBrowserSurface: 'exclude',
      surfaceSwitching: 'include',
    });
  } catch {
    toast('Pemilihan sumber dibatalkan.');
    return null;
  }
  if (!stream.getAudioTracks()[0]) {
    stream.getTracks().forEach((t) => t.stop());
    $('#help').open = true;
    showNotice('Audio tidak ikut dibagikan. Ulangi, lalu <b>nyalakan opsi "Bagikan audio"</b> di jendela pilihan (lihat <i>Cara memakai</i> di bawah).');
    return null;
  }
  return stream;
}

async function captureMic() {
  if (!navigator.mediaDevices?.getUserMedia) {
    showNotice('Browser ini tidak bisa memakai mikrofon. Buka lewat <b>Chrome</b> (Android) atau <b>Safari</b> (iPhone), dan pastikan alamatnya diawali https://.');
    return null;
  }
  try {
    return await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: true, autoGainControl: true },
    });
  } catch (err) {
    showNotice('Izin mikrofon ditolak atau mikrofon sedang dipakai aplikasi lain. Izinkan mikrofon untuk situs ini di pengaturan browser, lalu coba lagi.' + (err?.name ? ` <span class="muted">(${escapeHtml(err.name)})</span>` : ''));
    return null;
  }
}

async function keepAwake() {
  try {
    if ('wakeLock' in navigator && document.visibilityState === 'visible' && state.running) {
      state.wakeLock = await navigator.wakeLock.request('screen');
    }
  } catch {
    /* tidak didukung / ditolak */
  }
}

async function start() {
  if (state.running) return;
  showNotice('');
  // AudioContext dibuat langsung saat tombol ditekan (wajib di iPhone/Safari).
  const ctx = new (window.AudioContext || window.webkitAudioContext)();
  ctx.resume().catch(() => {});
  const stream = sourceMode() === 'mic' ? await captureMic() : await captureZoomAudio();
  if (!stream) {
    ctx.close().catch(() => {});
    return;
  }
  const track = stream.getAudioTracks()[0];
  state.audioCtx = ctx;
  state.stream = stream;
  state.track = track;
  state.running = true;
  state.autoPauseUntil = 0;
  track.addEventListener('ended', stop);
  stream.getVideoTracks()[0]?.addEventListener('ended', stop);
  updateButtons();
  setSttState('Menyiapkan…', true);
  startMeter(track, ctx);
  keepAwake();
  warmUp();
  keepWarm(true);
  await startEngine();
}

async function stop() {
  if (!state.running) return;
  state.running = false;
  await stopEngine();
  state.meterStop?.();
  state.stream?.getTracks().forEach((t) => t.stop());
  state.stream = null;
  state.track = null;
  keepWarm(false);
  state.wakeLock?.release().catch(() => {});
  state.wakeLock = null;
  state.audioCtx?.close().catch(() => {});
  state.audioCtx = null;
  updateButtons();
  setSttState('Belum mendengarkan', false);
}

async function restartEngine() {
  if (!state.running) return;
  await stopEngine();
  await startEngine();
}

// ------------------------------------------------------------------ jendela melayang
let pipWin = null;
async function openPip() {
  if (pipWin) return pipWin.focus();
  if (!('documentPictureInPicture' in window)) {
    return toast('Jendela melayang butuh Chrome/Edge versi 116 atau lebih baru.');
  }
  const panel = $('#answersPanel');
  pipWin = await window.documentPictureInPicture.requestWindow({ width: 460, height: 620 });
  for (const sheet of document.styleSheets) {
    try {
      const style = pipWin.document.createElement('style');
      style.textContent = [...sheet.cssRules].map((r) => r.cssText).join('\n');
      pipWin.document.head.appendChild(style);
    } catch {
      const link = pipWin.document.createElement('link');
      link.rel = 'stylesheet';
      link.href = sheet.href;
      pipWin.document.head.appendChild(link);
    }
  }
  pipWin.document.title = 'Jawaban';
  pipWin.document.body.classList.add('pip');
  pipWin.document.documentElement.style.setProperty('--answer-size', S.fontSize + 'px');
  pipWin.document.body.append(panel);
  pipWin.document.addEventListener('keydown', onKey);
  pipWin.document.getElementById('btnPip').textContent = '⤓ Kembalikan';
  pipWin.addEventListener('pagehide', () => {
    $('#answersHome').append(panel);
    $('#btnPip').textContent = '⧉ Jendela melayang';
    pipWin = null;
  });
}

// ------------------------------------------------------------------ input
function onKey(e) {
  const tag = (e.target?.tagName || '').toLowerCase();
  if (['input', 'textarea', 'select'].includes(tag) || e.target?.isContentEditable) return;
  if (e.code === 'Space' && !e.repeat) {
    e.preventDefault();
    answerLatest();
  }
}

function initControls() {
  fillSelect($('#ansLang'), LANG_OPTIONS, S.lang);
  fillSelect($('#ansLen'), LENGTH_OPTIONS, S.length);
  $('#source').value = sourceMode();
  updateButtons();
  if (!('documentPictureInPicture' in window)) $('#btnPip').hidden = true;
  $('#sttLang').value = S.sttLang;
  $('#autoAnswer').checked = S.autoAnswer;
  setFont(S.fontSize);

  $('#ansLang').addEventListener('change', (e) => { S.lang = e.target.value; saveSettings(S); });
  $('#ansLen').addEventListener('change', (e) => { S.length = e.target.value; saveSettings(S); });
  $('#autoAnswer').addEventListener('change', (e) => { S.autoAnswer = e.target.checked; saveSettings(S); });
  $('#source').addEventListener('change', async (e) => {
    S.source = e.target.value;
    saveSettings(S);
    showNotice('');
    if (state.running) {
      await stop();
      toast('Sumber suara diganti. Tekan Mulai lagi.');
    }
    updateButtons();
  });
  $('#engine').addEventListener('change', (e) => {
    S.sttEngine = e.target.value;
    if (S.sttEngine === 'browser' && S.sttLang === 'auto') {
      S.sttLang = 'id';
      $('#sttLang').value = 'id';
    }
    saveSettings(S);
    showNotice('');
    restartEngine();
  });
  $('#sttLang').addEventListener('change', (e) => {
    S.sttLang = e.target.value;
    if (S.sttLang === 'auto' && engineMode() === 'browser') {
      toast('Mode campuran hanya untuk Transkripsi AI; mesin bawaan Chrome akan memakai Bahasa Indonesia.');
    }
    saveSettings(S);
    restartEngine();
  });

  $('#btnStart').addEventListener('click', start);
  $('#btnStop').addEventListener('click', stop);
  $('#btnAnswerLast').addEventListener('click', answerLatest);
  $('#fontUp').addEventListener('click', () => setFont(S.fontSize + 2));
  $('#fontDown').addEventListener('click', () => setFont(S.fontSize - 2));
  $('#btnPip').addEventListener('click', () => (pipWin ? pipWin.close() : openPip().catch((e) => toast('Gagal membuka jendela melayang: ' + e.message))));
  $('#btnClear').addEventListener('click', () => {
    state.lines = [];
    state.lastAnswered = -1;
    $('#transcript').innerHTML = '<div class="empty" id="trEmpty">Transkrip dibersihkan.</div>';
  });
  $('#askForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const q = $('#askInput').value.trim();
    if (!q) return;
    $('#askInput').value = '';
    answer(q);
  });
  document.addEventListener('keydown', onKey);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && state.running) keepAwake();
  });
}

async function init() {
  initControls();
  status = await initBadge();
  warmUp();
  docs = await listDocs().catch(() => []);
  const active = docs.filter((d) => d.active !== false);
  if (!active.length) {
    showNotice('Belum ada paper aktif. <a href="./dokumen.html">Unggah dokumen</a> agar jawaban sesuai isi penelitian Anda (tanpa dokumen, AI menjawab dengan pengetahuan umum).');
  }
  if (status && !status.llm) {
    showNotice('Server belum punya API key AI. Isi <code>GROQ_API_KEY</code> (gratis di console.groq.com) di <b>Vercel → Settings → Environment Variables</b>, lalu redeploy.');
  }
  $('#engine').value = engineMode();
  const opt = $('#engine').querySelector('option[value=whisper]');
  if (status?.stt) opt.textContent = `Transkripsi AI — ${status.stt.provider} · ${status.stt.model.replace(/^.*\//, '')}`;
  else if (status) opt.textContent = 'Transkripsi AI — butuh OPENROUTER/GROQ key';
  if (fillModelSelect($('#model'), status, S.model)) {
    $('#modelCtl').hidden = false;
    $('#model').addEventListener('change', (e) => { S.model = e.target.value; saveSettings(S); });
  }
}

// Kait untuk pengujian otomatis.
window.__qna = { commitLine, answerLatest, state, WhisperEngine };

init();
