import { loadSettings, saveSettings, answerSettings } from './settings.js';
import { DEFAULT_PROMPT, LANG_OPTIONS, LENGTH_OPTIONS } from './prompt.js';
import { listDocs, putDoc, deleteDoc } from './db.js';
import { cleanText, stripReferences, chunkPages, retrieve } from './rag.js';
import { streamAnswer } from './api.js';
import { toast, initBadge, createAnswerCard, runAnswer, fillModelSelect } from './ui.js';
import { escapeHtml } from './render.js';

const PDFJS = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js';
const PDFJS_WORKER = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
const MAMMOTH = 'https://cdn.jsdelivr.net/npm/mammoth@1/mammoth.browser.min.js';

const $ = (s) => document.querySelector(s);
const S = loadSettings();
let docs = [];

// ---------------------------------------------------------------- pengaturan
function flash(id) {
  const el = $(id);
  el.classList.add('show');
  clearTimeout(el._t);
  el._t = setTimeout(() => el.classList.remove('show'), 1400);
}

let saveTimer;
function persist(flashId) {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveSettings(S);
    if (flashId) flash(flashId);
  }, 350);
}

function buildSeg(container, name, options, current, onChange) {
  container.innerHTML = Object.entries(options)
    .map(([k, o]) => `<label><input type="radio" name="${name}" value="${k}" ${k === current ? 'checked' : ''}/><span>${escapeHtml(o.label)}</span></label>`)
    .join('');
  container.addEventListener('change', (e) => onChange(e.target.value));
}

function initSettings() {
  $('#profile').value = S.profile;
  $('#event').value = S.event;
  $('#prompt').value = S.prompt || DEFAULT_PROMPT;
  $('#skipRefs').checked = S.skipRefs;
  $('#profile').addEventListener('input', (e) => { S.profile = e.target.value; persist('#saved1'); });
  $('#event').addEventListener('input', (e) => { S.event = e.target.value; persist('#saved1'); });
  $('#prompt').addEventListener('input', (e) => { S.prompt = e.target.value; persist('#saved3'); });
  $('#skipRefs').addEventListener('change', (e) => { S.skipRefs = e.target.checked; persist(); });
  $('#resetPrompt').addEventListener('click', () => {
    if (!confirm('Kembalikan prompt ke versi default? Perubahan Anda akan hilang.')) return;
    S.prompt = '';
    $('#prompt').value = DEFAULT_PROMPT;
    persist('#saved3');
  });
  buildSeg($('#langSeg'), 'lang', LANG_OPTIONS, S.lang, (v) => { S.lang = v; persist('#saved2'); });
  buildSeg($('#lengthSeg'), 'length', LENGTH_OPTIONS, S.length, (v) => { S.length = v; persist('#saved2'); });
}

// ---------------------------------------------------------------- ekstraksi teks
const loaded = {};
function loadScript(src) {
  if (!loaded[src]) {
    loaded[src] = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src;
      s.onload = resolve;
      s.onerror = () => {
        delete loaded[src];
        reject(new Error('Gagal memuat pustaka pembaca file. Periksa koneksi internet.'));
      };
      document.head.appendChild(s);
    });
  }
  return loaded[src];
}

async function extractPdf(file, report) {
  await loadScript(PDFJS);
  const pdfjs = window.pdfjsLib;
  pdfjs.GlobalWorkerOptions.workerSrc = PDFJS_WORKER;
  const pdf = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
  const pages = [];
  for (let p = 1; p <= pdf.numPages; p++) {
    report(`membaca halaman ${p}/${pdf.numPages}…`);
    const page = await pdf.getPage(p);
    const content = await page.getTextContent();
    const text = content.items.map((it) => (it.str || '') + (it.hasEOL ? '\n' : ' ')).join('');
    pages.push({ page: p, text: cleanText(text) });
  }
  let title = '';
  try {
    const meta = await pdf.getMetadata();
    const t = String(meta?.info?.Title || '').trim();
    if (t.length > 8 && !/^(microsoft word|untitled|document)/i.test(t) && !/\.(docx?|pdf|tex)$/i.test(t)) title = t;
  } catch {
    /* tanpa metadata */
  }
  return { pages, title, pageCount: pdf.numPages };
}

async function extractDocx(file) {
  await loadScript(MAMMOTH);
  const { value } = await window.mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() });
  return { pages: [{ page: null, text: cleanText(value) }], title: '', pageCount: null };
}

async function extractText(file) {
  return { pages: [{ page: null, text: cleanText(await file.text()) }], title: '', pageCount: null };
}

function titleFromName(name) {
  return name.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim();
}

async function makeDoc({ title, filename, kind, pages, pageCount }) {
  const usePages = S.skipRefs ? stripReferences(pages) : pages;
  const chunks = chunkPages(usePages);
  const full = usePages.map((p) => p.text).join('\n');
  const doc = {
    id: crypto.randomUUID ? crypto.randomUUID() : String(Date.now() + Math.random()),
    title: title || titleFromName(filename || 'Dokumen'),
    filename: filename || '',
    kind,
    pages: pageCount,
    words: (full.match(/\S+/g) || []).length,
    chunks,
    preview: full.slice(0, 2500),
    active: true,
    addedAt: Date.now(),
  };
  await putDoc(doc);
  return doc;
}

async function handleFiles(fileList) {
  for (const file of [...fileList]) {
    const job = document.createElement('div');
    job.className = 'job';
    $('#jobs').prepend(job);
    const report = (msg) => (job.textContent = `${file.name}: ${msg}`);
    report('memproses…');
    try {
      const ext = file.name.split('.').pop().toLowerCase();
      let res;
      if (ext === 'pdf' || file.type === 'application/pdf') res = await extractPdf(file, report);
      else if (ext === 'docx') res = await extractDocx(file);
      else if (['txt', 'md', 'markdown'].includes(ext) || file.type.startsWith('text/')) res = await extractText(file);
      else throw new Error('format tidak didukung (gunakan PDF, DOCX, TXT, atau MD).');

      const chars = res.pages.reduce((n, p) => n + p.text.length, 0);
      if (chars < 200) {
        throw new Error('hampir tidak ada teks yang terbaca. Kemungkinan PDF hasil scan/gambar — ekspor ulang dari Word/LaTeX, atau tempel teksnya manual.');
      }
      const doc = await makeDoc({ ...res, filename: file.name, kind: ext });
      job.className = 'job done';
      report(`selesai ✓ (${doc.words.toLocaleString('id-ID')} kata, ${doc.chunks.length} potongan)`);
    } catch (err) {
      job.className = 'job err';
      report('gagal — ' + (err?.message || err));
    }
  }
  await refresh();
}

// ---------------------------------------------------------------- daftar dokumen
async function refresh() {
  docs = await listDocs();
  const list = $('#docList');
  const active = docs.filter((d) => d.active !== false).length;
  $('#docCount').textContent = docs.length ? `(${active} dari ${docs.length} aktif)` : '';
  if (!docs.length) {
    list.innerHTML = '<div class="empty">Belum ada dokumen. Unggah paper Anda di atas.</div>';
    return;
  }
  list.innerHTML = '';
  for (const d of docs) {
    const el = document.createElement('div');
    el.className = 'doc' + (d.active === false ? ' off' : '');
    const meta = [
      d.kind?.toUpperCase(),
      d.pages ? `${d.pages} hal.` : null,
      `${(d.words || 0).toLocaleString('id-ID')} kata`,
      `${d.chunks?.length || 0} potongan`,
    ].filter(Boolean).join(' · ');
    el.innerHTML = `
      <div class="doc-head">
        <input type="text" value="${escapeHtml(d.title)}" aria-label="Judul dokumen" />
        <label class="switch"><input type="checkbox" ${d.active !== false ? 'checked' : ''}/> Aktif</label>
        <button class="btn small danger" data-del>Hapus</button>
      </div>
      <div class="doc-meta">${escapeHtml(meta)}${d.filename ? ' · ' + escapeHtml(d.filename) : ''}</div>
      <details><summary>Lihat teks yang terbaca</summary><pre>${escapeHtml(d.preview || '')}${(d.preview || '').length >= 2500 ? '\n…' : ''}</pre></details>`;
    el.querySelector('input[type=text]').addEventListener('change', async (e) => {
      d.title = e.target.value.trim() || d.title;
      await putDoc(d);
      toast('Judul disimpan.');
    });
    el.querySelector('input[type=checkbox]').addEventListener('change', async (e) => {
      d.active = e.target.checked;
      await putDoc(d);
      refresh();
    });
    el.querySelector('[data-del]').addEventListener('click', async () => {
      if (!confirm(`Hapus "${d.title}"?`)) return;
      await deleteDoc(d.id);
      refresh();
    });
    list.appendChild(el);
  }
}

function initUpload() {
  const drop = $('#drop');
  const input = $('#fileInput');
  drop.addEventListener('click', () => input.click());
  drop.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      input.click();
    }
  });
  input.addEventListener('change', () => {
    if (input.files.length) handleFiles(input.files);
    input.value = '';
  });
  ['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove('over'); }));
  drop.addEventListener('drop', (e) => e.dataTransfer?.files?.length && handleFiles(e.dataTransfer.files));

  $('#pasteAdd').addEventListener('click', async () => {
    const text = cleanText($('#pasteText').value);
    if (text.length < 20) return toast('Teks terlalu pendek.');
    const title = $('#pasteTitle').value.trim() || 'Catatan manual';
    await makeDoc({ title, filename: '', kind: 'teks', pages: [{ page: null, text }], pageCount: null });
    $('#pasteText').value = '';
    $('#pasteTitle').value = '';
    toast('Teks ditambahkan sebagai dokumen.');
    refresh();
  });
}

// ---------------------------------------------------------------- ekspor / impor
const PORTABLE_SETTINGS = ['profile', 'event', 'lang', 'length', 'prompt', 'model', 'skipRefs'];

async function exportData() {
  const all = await listDocs();
  const settings = Object.fromEntries(PORTABLE_SETTINGS.map((k) => [k, S[k]]));
  const data = { app: 'asisten-qna', version: 1, exportedAt: new Date().toISOString(), settings, docs: all };
  const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `asisten-qna-data-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  toast(`Diekspor: ${all.length} dokumen + pengaturan.`);
}

async function importData(file) {
  let data;
  try {
    data = JSON.parse(await file.text());
  } catch {
    return toast('File tidak valid (bukan JSON).');
  }
  if (data?.app !== 'asisten-qna' || !Array.isArray(data.docs)) return toast('Ini bukan file ekspor Asisten Q&A.');
  let n = 0;
  for (const d of data.docs) {
    if (d && typeof d.id === 'string' && Array.isArray(d.chunks)) {
      await putDoc(d);
      n++;
    }
  }
  if (data.settings && typeof data.settings === 'object') {
    for (const k of PORTABLE_SETTINGS) if (k in data.settings) S[k] = data.settings[k];
    saveSettings(S);
  }
  toast(`Diimpor: ${n} dokumen + pengaturan. Memuat ulang…`);
  setTimeout(() => location.reload(), 900);
}

function initTransfer() {
  $('#btnExport').addEventListener('click', () => exportData().catch((e) => toast('Gagal ekspor: ' + e.message)));
  $('#btnImport').addEventListener('click', () => $('#importInput').click());
  $('#importInput').addEventListener('change', (e) => {
    const f = e.target.files[0];
    e.target.value = '';
    if (f) importData(f).catch((err) => toast('Gagal impor: ' + err.message));
  });
}

// ---------------------------------------------------------------- uji jawaban
function initTest() {
  $('#testForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const question = $('#testQ').value.trim();
    if (!question) return;
    const chunks = retrieve(question, docs);
    const card = createAnswerCard(question, chunks);
    const out = $('#testOut');
    out.querySelectorAll('.answer-card').forEach((c) => c.classList.remove('latest'));
    out.prepend(card.el);
    const payload = { question, transcript: '', chunks: chunks.map(({ title, page, text }) => ({ title, page, text })), settings: answerSettings(S) };
    const go = () => runAnswer(card, payload, streamAnswer);
    card.onRetry = () => {
      card.reset();
      go();
    };
    go();
  });
}

function initModel(status) {
  if (!fillModelSelect($('#modelSel'), status, S.model)) return;
  $('#modelBox').hidden = false;
  if (S.model && !(status.models || []).some((m) => m.id === S.model)) $('#modelCustom').value = S.model;
  $('#modelSel').addEventListener('change', (e) => {
    S.model = e.target.value;
    $('#modelCustom').value = '';
    persist('#saved2');
  });
  $('#modelCustom').addEventListener('change', (e) => {
    const v = e.target.value.trim();
    if (v && !/^~?[\w.-]+\/[\w.:-]+$/.test(v)) return toast('Format slug model: penyedia/nama-model, mis. openai/gpt-5.2');
    S.model = v;
    if (v) fillModelSelect($('#modelSel'), status, v);
    persist('#saved2');
  });
}

initSettings();
initUpload();
initTransfer();
initTest();
initBadge().then(initModel);
refresh();
