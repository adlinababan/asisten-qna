// Dua mesin Speech-to-Text gratis:
// 1) WebSpeechEngine — Web Speech API bawaan Chrome/Edge, membaca langsung audio Zoom (MediaStreamTrack). Tanpa API key.
// 2) WhisperEngine   — memotong audio per kalimat (deteksi jeda) lalu mengirimnya ke Groq Whisper (free tier) lewat /api/transcribe.

export function browserVersion() {
  const m = navigator.userAgent.match(/(?:Edg|Chrome|Chromium)\/(\d+)/);
  return m ? parseInt(m[1], 10) : 0;
}

export function webSpeechSupport(needTrack = true) {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) return { ok: false, reason: 'Browser ini tidak memiliki Web Speech API. Gunakan Google Chrome atau Microsoft Edge versi terbaru, atau pilih mesin "Transkripsi AI".' };
  const v = browserVersion();
  if (needTrack && v && v < 135) {
    return { ok: false, reason: `Browser versi ${v} belum bisa mengenali audio dari Zoom (butuh versi 135 atau lebih baru). Perbarui Chrome/Edge, atau pilih mesin "Transkripsi AI".` };
  }
  return { ok: true };
}

export class WebSpeechEngine {
  constructor({ track, lang = 'id-ID', onInterim, onFinal, onError, onState }) {
    this.track = track;
    this.lang = lang;
    this.onInterim = onInterim || (() => {});
    this.onFinal = onFinal || (() => {});
    this.onError = onError || (() => {});
    this.onState = onState || (() => {});
    this.running = false;
    this.quickEnds = 0;
  }

  start() {
    this.running = true;
    this._spawn();
  }

  _spawn() {
    if (!this.running) return;
    if (this.track && this.track.readyState !== 'live') {
      this.running = false;
      this.onError('ended', 'Audio berhenti dibagikan.');
      return;
    }
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    const rec = new SR();
    rec.lang = this.lang;
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    const startedAt = Date.now();

    rec.onstart = () => this.onState('listening');
    rec.onresult = (e) => {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i];
        const text = res[0]?.transcript || '';
        if (res.isFinal) {
          if (text.trim()) this.onFinal(text.trim());
        } else {
          interim += text;
        }
      }
      this.onInterim(interim.trim());
    };
    rec.onerror = (e) => {
      if (e.error === 'no-speech' || e.error === 'aborted') return;
      if (['not-allowed', 'service-not-allowed', 'language-not-supported', 'audio-capture'].includes(e.error)) {
        this.running = false;
      }
      this.onError(e.error, e.message || '');
    };
    rec.onend = () => {
      this.onInterim('');
      if (!this.running) {
        this.onState('stopped');
        return;
      }
      // Chrome menghentikan sesi secara berkala; mulai ulang otomatis.
      this.quickEnds = Date.now() - startedAt < 1500 ? this.quickEnds + 1 : 0;
      if (this.quickEnds >= 6) {
        this.running = false;
        this.onError('loop', 'Pengenalan suara terus berhenti. Coba mesin "Transkripsi AI".');
        this.onState('stopped');
        return;
      }
      this.timer = setTimeout(() => this._spawn(), this.quickEnds ? 600 : 150);
    };

    try {
      if (this.track) rec.start(this.track);
      else rec.start(); // mode mikrofon: langsung dari mikrofon perangkat
      this.rec = rec;
    } catch (err) {
      this.running = false;
      this.onError('unsupported', err?.message || String(err));
    }
  }

  stop() {
    this.running = false;
    clearTimeout(this.timer);
    try {
      this.rec?.abort();
    } catch {
      /* sudah berhenti */
    }
  }
}

// ---------------------------------------------------------------------------

const WORKLET_SRC = `class QnaCapture extends AudioWorkletProcessor {
  process(inputs) { const ch = inputs[0] && inputs[0][0]; if (ch) this.port.postMessage(ch.slice(0)); return true; }
}
registerProcessor('qna-capture', QnaCapture);`;

const HALLUCINATIONS = [
  'terima kasih telah menonton', 'terima kasih sudah menonton', 'terima kasih atas perhatiannya', 'jangan lupa subscribe',
  'thanks for watching', 'thank you for watching', 'please subscribe', 'subtitles by', 'sous titres', 'amara org',
  'subtitle by', 'terima kasih',
];

export function cleanTranscript(text) {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  if (!t) return '';
  const norm = t.toLowerCase().replace(/[^\p{L}\p{N} ]/gu, '').trim();
  if (norm.length < 3) return '';
  const fake = HALLUCINATIONS.some(
    (h) => norm === h || (h.split(' ').length >= 3 && norm.startsWith(h) && norm.length < h.length + 12),
  );
  if (fake) return '';
  return t;
}

export function downsample(buf, from, to = 16000) {
  if (from === to) return buf.slice(0);
  const ratio = from / to;
  const n = Math.floor(buf.length / ratio);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const a = Math.floor(i * ratio);
    const b = Math.min(buf.length, Math.floor((i + 1) * ratio));
    let s = 0;
    for (let j = a; j < b; j++) s += buf[j];
    out[i] = s / Math.max(1, b - a);
  }
  return out;
}

export function concatFloat(list) {
  const total = list.reduce((n, a) => n + a.length, 0);
  const out = new Float32Array(total);
  let o = 0;
  for (const a of list) {
    out.set(a, o);
    o += a.length;
  }
  return out;
}

export function encodeWav(samples, sampleRate = 16000) {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const v = new DataView(buffer);
  const str = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF');
  v.setUint32(4, 36 + samples.length * 2, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  str(36, 'data');
  v.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Blob([buffer], { type: 'audio/wav' });
}

const BLOCK_SEC = 0.03; // 30 ms per blok analisis
const RATE = 16000;

export class WhisperEngine {
  /**
   * send(wavBlob) → Promise<string>  (memanggil /api/transcribe)
   * minGapMs: jarak minimum antar-request agar aman di batas gratis Groq.
   */
  constructor({ track, send, onText, onError, onState, ctx = null, minGapMs = 5000, silenceMs = 900, maxSegmentSec = 20 }) {
    Object.assign(this, { track, send, minGapMs, sharedCtx: ctx });
    this.onText = onText || (() => {});
    this.onError = onError || (() => {});
    this.onState = onState || (() => {});
    this.silenceBlocks = Math.round(silenceMs / 1000 / BLOCK_SEC);
    this.maxBlocks = Math.round(maxSegmentSec / BLOCK_SEC);
    this.queue = [];
    this.inflight = false;
    this.nextAllowed = 0;
    this.vad = { nf: 0.004, speaking: false, on: 0, silence: 0, voiced: 0, pre: [], seg: [] };
  }

  async start() {
    this.ctx = this.sharedCtx || new (window.AudioContext || window.webkitAudioContext)();
    if (this.ctx.state === 'suspended') await this.ctx.resume().catch(() => {});
    this.src = this.ctx.createMediaStreamSource(new MediaStream([this.track]));
    this.mute = this.ctx.createGain();
    this.mute.gain.value = 0;
    try {
      const url = URL.createObjectURL(new Blob([WORKLET_SRC], { type: 'text/javascript' }));
      await this.ctx.audioWorklet.addModule(url);
      URL.revokeObjectURL(url);
      this.node = new AudioWorkletNode(this.ctx, 'qna-capture');
      this.node.port.onmessage = (e) => this._frames(e.data);
    } catch {
      // Cadangan untuk browser lama / beberapa versi Safari.
      this.node = this.ctx.createScriptProcessor(4096, 1, 1);
      this.node.onaudioprocess = (e) => this._frames(e.inputBuffer.getChannelData(0).slice(0));
    }
    this.src.connect(this.node);
    this.node.connect(this.mute);
    this.mute.connect(this.ctx.destination);
    this.sr = this.ctx.sampleRate;
    this.blockLen = Math.round(this.sr * BLOCK_SEC);
    this.acc = new Float32Array(this.blockLen);
    this.accN = 0;
    this.running = true;
    this.pumpTimer = setInterval(() => this._pump(), 200);
    this.onState('listening');
  }

  _frames(f) {
    let i = 0;
    while (i < f.length) {
      const n = Math.min(f.length - i, this.blockLen - this.accN);
      this.acc.set(f.subarray(i, i + n), this.accN);
      this.accN += n;
      i += n;
      if (this.accN === this.blockLen) {
        this._block(this.acc.slice(0));
        this.accN = 0;
      }
    }
  }

  _block(b) {
    let sum = 0;
    for (let i = 0; i < b.length; i++) sum += b[i] * b[i];
    const rms = Math.sqrt(sum / b.length);
    const v = this.vad;
    const ds = downsample(b, this.sr, RATE);
    const thr = Math.max(0.006, v.nf * 3);

    if (!v.speaking) {
      v.nf = Math.max(0.0005, v.nf * 0.97 + Math.min(rms, v.nf * 1.5) * 0.03);
      v.pre.push(ds);
      if (v.pre.length > 10) v.pre.shift();
      if (rms > thr) {
        v.on++;
        if (v.on >= 3) {
          v.speaking = true;
          v.seg = v.pre;
          v.pre = [];
          v.voiced = v.on;
          v.silence = 0;
          v.on = 0;
          this.onState('speech');
        }
      } else {
        v.on = 0;
      }
      return;
    }

    v.seg.push(ds);
    if (rms > thr) {
      v.silence = 0;
      v.voiced++;
    } else {
      v.silence++;
    }
    if (v.silence >= this.silenceBlocks) this._endSegment(false);
    else if (v.seg.length >= this.maxBlocks) this._endSegment(true);
  }

  _endSegment(continuing) {
    const v = this.vad;
    const dropTail = Math.max(0, v.silence - 10); // sisakan ±300 ms hening di akhir
    const blocks = v.seg.slice(0, v.seg.length - dropTail);
    const voicedSec = v.voiced * BLOCK_SEC;
    v.seg = [];
    v.silence = 0;
    v.voiced = 0;
    v.speaking = continuing;
    if (!continuing) this.onState('listening');
    if (voicedSec >= 0.5) this.queue.push(concatFloat(blocks));
  }

  async _pump(force = false) {
    if (this.inflight || !this.queue.length) return;
    if (!force && Date.now() < this.nextAllowed) return;
    // Gabungkan antrean (maks ±28 detik) menjadi satu request.
    const take = [];
    let n = 0;
    while (this.queue.length && n + this.queue[0].length <= RATE * 28) {
      const a = this.queue.shift();
      take.push(a);
      n += a.length;
    }
    if (!take.length) take.push(this.queue.shift().subarray(0, RATE * 28));
    const pcm = concatFloat(take);
    this.inflight = true;
    this.nextAllowed = Date.now() + this.minGapMs;
    this.onState('transcribing');
    try {
      const text = cleanTranscript(await this.send(encodeWav(pcm, RATE)));
      if (text) this.onText(text);
    } catch (err) {
      if (err?.status === 429) {
        this.queue.unshift(pcm); // coba lagi nanti
        this.nextAllowed = Date.now() + 15000;
      }
      this.onError(err?.status === 429 ? 'rate' : 'transcribe', err?.message || String(err));
    } finally {
      this.inflight = false;
      if (this.running) this.onState(this.vad.speaking ? 'speech' : 'listening');
    }
  }

  async stop() {
    if (!this.running) return;
    this.running = false;
    clearInterval(this.pumpTimer);
    if (this.vad.speaking) this._endSegment(false);
    try {
      this.node?.disconnect();
      this.src?.disconnect();
      this.mute?.disconnect();
      if (!this.sharedCtx) await this.ctx?.close();
    } catch {
      /* abaikan */
    }
    await this._pump(true); // kirim sisa audio terakhir
    this.onState('stopped');
  }
}
