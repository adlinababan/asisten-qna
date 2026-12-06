// Pemotongan dokumen & pencarian potongan relevan (BM25 sederhana) — berjalan di browser, tanpa server.

const STOPWORDS = new Set(`
yang dan di ke dari ini itu untuk dengan pada adalah dalam tidak akan juga atau karena oleh sebagai bisa dapat ada
kami kita saya anda mereka dia ia nya pun lah kah tersebut para sudah telah masih sangat lebih agar supaya jika kalau
maka bahwa namun tetapi tapi serta hingga sampai antara setelah sebelum saat ketika apa apakah bagaimana mengapa kenapa
kapan dimana mana siapa berapa bapak ibu pak bu mas mbak terima kasih tolong mohon ya iya oke baik nah jadi gitu begitu
seperti ini itu saja hanya bagi tentang terhadap secara sehingga yaitu yakni misalnya contoh
the a an and or of to in on for with by is are was were be been being this that these those it its as at from
we our you your they their he she i my me us them do does did can could would should will may might have has had
not no yes so if then than but about into over under what how why when where who which whose there here also just
very more most such each other any some all one two
`.split(/\s+/).filter(Boolean));

function stem(t) {
  if (t.length > 5 && t.endsWith('nya')) t = t.slice(0, -3);
  if (t.length > 4 && /^[a-z]+$/.test(t) && /[^s]s$/.test(t)) t = t.slice(0, -1);
  return t;
}

export function tokenize(text) {
  const m = String(text || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .match(/[\p{L}\p{N}]+/gu);
  if (!m) return [];
  const out = [];
  for (const raw of m) {
    if (raw.length < 2 || STOPWORDS.has(raw)) continue;
    out.push(stem(raw));
  }
  return out;
}

export function cleanText(text) {
  return String(text || '')
    .replace(/­/g, '')
    .replace(/(\p{L})-\s*\n\s*(\p{Ll})/gu, '$1$2') // sambung kata terpotong di akhir baris
    .replace(/[ \t\f\v]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .trim();
}

/** Membuang bagian Daftar Pustaka/References bila berada di 40% akhir dokumen. */
export function stripReferences(pages) {
  const total = pages.reduce((n, p) => n + p.text.length, 0);
  if (!total) return pages;
  const re = /\b(REFERENCES|References|DAFTAR PUSTAKA|Daftar Pustaka|BIBLIOGRAPHY|Bibliography|REFERENSI|DAFTAR RUJUKAN)\b/g;
  let offset = 0;
  let cut = null;
  pages.forEach((p, pi) => {
    let m;
    re.lastIndex = 0;
    while ((m = re.exec(p.text))) {
      const pos = offset + m.index;
      if (!cut && pos / total >= 0.6) cut = { pi, idx: m.index }; // kemunculan pertama di bagian akhir
    }
    offset += p.text.length;
  });
  if (!cut) return pages;
  const out = pages.slice(0, cut.pi + 1).map((p) => ({ ...p }));
  out[cut.pi].text = out[cut.pi].text.slice(0, cut.idx);
  return out.filter((p) => p.text.trim());
}

function splitSentences(text) {
  const flat = text.replace(/\s+/g, ' ').trim();
  if (!flat) return [];
  const parts = flat.split(/(?<=[.!?;:])\s+(?=[\p{Lu}\p{N}"“(\[])/u);
  const out = [];
  for (const s of parts) {
    if (s.length <= 1200) out.push(s);
    else for (let i = 0; i < s.length; i += 1000) out.push(s.slice(i, i + 1000));
  }
  return out;
}

/** pages: [{page, text}] → chunks: [{text, page}] berukuran ±target karakter dengan sedikit tumpang tindih. */
export function chunkPages(pages, target = 900) {
  const chunks = [];
  let cur = []; // [{s, page}]
  let len = 0;
  const mainPage = (items) => {
    const count = new Map();
    for (const it of items) count.set(it.page, (count.get(it.page) || 0) + it.s.length);
    let best = null;
    let max = -1;
    for (const [pg, n] of count) if (n > max) [best, max] = [pg, n];
    return best ?? null;
  };
  const emit = () => chunks.push({ text: cur.map((x) => x.s).join(' '), page: mainPage(cur) });
  for (const p of pages) {
    for (const s of splitSentences(p.text)) {
      cur.push({ s, page: p.page ?? null });
      len += s.length + 1;
      if (len >= target) {
        emit();
        const last = cur[cur.length - 1];
        if (cur.length > 1 && last.s.length < 300) {
          cur = [last]; // kalimat terakhir diulang agar konteks tidak terputus
          len = last.s.length + 1;
        } else {
          cur = [];
          len = 0;
        }
      }
    }
  }
  const tail = chunks[chunks.length - 1];
  if (cur.length && !(tail && cur.length === 1 && tail.text.endsWith(cur[0].s))) emit();
  return chunks;
}

// Kamus kecil istilah tanya-jawab akademik (Indonesia ↔ Inggris) agar pertanyaan dan paper beda bahasa tetap cocok.
const SYNONYM_GROUPS = [
  ['limitation', 'keterbatasan', 'kelemahan', 'weakness', 'kekurangan', 'drawback', 'constraint', 'kendala'],
  ['future', 'selanjutnya', 'lanjutan', 'saran', 'recommendation', 'rekomendasi', 'pengembangan'],
  ['contribution', 'kontribusi', 'novelty', 'kebaruan', 'originality', 'state', 'gap', 'celah'],
  ['method', 'metode', 'methodology', 'metodologi', 'approach', 'pendekatan', 'framework', 'kerangka'],
  ['result', 'hasil', 'finding', 'temuan', 'outcome', 'performance', 'kinerja', 'performa'],
  ['accuracy', 'accurate', 'akurasi', 'akurat', 'precision', 'presisi', 'recall', 'f1', 'error', 'galat'],
  ['data', 'dataset', 'sample', 'sampel', 'respondent', 'responden', 'participant', 'partisipan'],
  ['implementation', 'implementasi', 'deployment', 'penerapan', 'application', 'aplikasi'],
  ['cost', 'biaya', 'price', 'harga', 'budget', 'anggaran'],
  ['evaluation', 'evaluasi', 'validation', 'validasi', 'testing', 'pengujian', 'uji'],
  ['conclusion', 'kesimpulan', 'simpulan'],
  ['challenge', 'tantangan', 'problem', 'masalah', 'permasalahan', 'issue'],
  ['benefit', 'manfaat', 'impact', 'dampak', 'advantage', 'kelebihan', 'keunggulan'],
  ['security', 'keamanan', 'privacy', 'privasi'],
  ['user', 'pengguna', 'users'],
];
const SYNONYMS = new Map();
for (const group of SYNONYM_GROUPS) {
  const stems = group.map(stem);
  for (const w of stems) SYNONYMS.set(w, stems);
}
export function expandQuery(tokens) {
  const out = new Set(tokens);
  for (const t of tokens) for (const s of SYNONYMS.get(t) || []) out.add(s);
  return [...out];
}

const tokenCache = new WeakMap();
function chunkTokens(chunk) {
  let t = tokenCache.get(chunk);
  if (!t) {
    const tf = new Map();
    const toks = tokenize(chunk.text);
    for (const w of toks) tf.set(w, (tf.get(w) || 0) + 1);
    t = { tf, len: toks.length || 1 };
    tokenCache.set(chunk, t);
  }
  return t;
}

/**
 * Mengambil potongan dokumen paling relevan untuk pertanyaan.
 * docs: [{id, title, active, chunks:[{text,page}]}]
 * Mengembalikan [{docId, title, page, text, score}]
 */
export function retrieve(query, docs, { budget = 7000, maxChunks = 8 } = {}) {
  const active = (docs || []).filter((d) => d && d.active !== false && d.chunks?.length);
  if (!active.length) return [];
  const all = [];
  for (const d of active) d.chunks.forEach((c, i) => all.push({ d, c, i }));

  const q = expandQuery([...new Set(tokenize(query))]);
  const results = [];
  const used = new Set();
  let size = 0;

  if (q.length) {
    const N = all.length;
    let totalLen = 0;
    const df = new Map();
    for (const { c } of all) {
      const { tf, len } = chunkTokens(c);
      totalLen += len;
      for (const w of q) if (tf.has(w)) df.set(w, (df.get(w) || 0) + 1);
    }
    const avgdl = totalLen / N;
    const k1 = 1.2;
    const b = 0.75;
    const scored = [];
    for (const item of all) {
      const { tf, len } = chunkTokens(item.c);
      let s = 0;
      for (const w of q) {
        const f = tf.get(w);
        if (!f) continue;
        const n = df.get(w) || 0;
        const idf = Math.log(1 + (N - n + 0.5) / (n + 0.5));
        s += idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + (b * len) / avgdl)));
      }
      if (s > 0) scored.push({ ...item, score: s });
    }
    scored.sort((a, b2) => b2.score - a.score);
    for (const it of scored) {
      if (results.length >= maxChunks || size + it.c.text.length > budget) continue;
      results.push(it);
      used.add(`${it.d.id}:${it.i}`);
      size += it.c.text.length;
    }
  }

  // Cadangan: bila sedikit yang cocok (mis. beda bahasa), sertakan bagian awal (abstrak) tiap dokumen.
  if (size < budget * 0.5) {
    for (const d of active) {
      for (const i of [0, 1]) {
        const c = d.chunks[i];
        const key = `${d.id}:${i}`;
        if (!c || used.has(key) || results.length >= maxChunks || size + c.text.length > budget) continue;
        results.push({ d, c, i, score: 0 });
        used.add(key);
        size += c.text.length;
      }
    }
  }

  return results.map((r) => ({ docId: r.d.id, title: r.d.title, page: r.c.page, text: r.c.text, score: Number(r.score.toFixed(3)) }));
}
