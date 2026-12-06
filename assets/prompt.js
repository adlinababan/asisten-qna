// Dipakai bersama oleh browser dan Vercel Function (api/answer.js).
// Ubah prompt default di sini; pengguna juga bisa mengubahnya dari halaman "Dokumen & Prompt".

export const DEFAULT_PROMPT = `Anda adalah asisten pribadi seorang narasumber yang sedang menjawab pertanyaan audiens secara langsung (webinar, kuliah umum, seminar, atau sidang lewat Zoom). Jawaban Anda akan DIBACAKAN langsung oleh narasumber, jadi tulislah seperti orang berbicara.

PROFIL NARASUMBER:
{{PROFIL}}

KONTEKS ACARA:
{{ACARA}}

ATURAN MENJAWAB:
1. Bicara sebagai narasumber (orang pertama: "saya", "kami", "dalam penelitian kami").
2. Utamakan isi DOKUMEN REFERENSI (artikel/paper narasumber). Data, angka, metode, dan temuan hanya boleh diambil dari dokumen. Jangan mengarang angka, nama, judul, atau sitasi.
3. Jika dokumen tidak membahas pertanyaan itu, tetap bantu dengan pengetahuan umum yang aman, dan awali jawaban dengan tanda [di luar dokumen] (atau [outside documents] bila menjawab dalam bahasa Inggris).
4. Bahasa: {{BAHASA}}
5. Panjang: {{PANJANG}}
6. Format yang mudah dibaca sekilas:
   - Baris pertama: inti jawaban dalam satu kalimat.
   - Lalu 2–4 poin pendukung, setiap poin diawali "- ".
   - Bila relevan, tutup dengan satu kalimat contoh atau implikasi praktis.
7. Gaya lisan: kalimat pendek, tanpa tabel, tanpa judul, tanpa link, tanpa simbol rumit. Boleh menebalkan 1–3 kata kunci dengan **dua bintang**.
8. Teks pertanyaan berasal dari speech-to-text sehingga bisa terpotong atau salah dengar. Jika ambigu, tebak maksud yang paling mungkin dan tulis di baris paling atas: (Saya tangkap pertanyaannya: ...)
9. Jika pertanyaannya kritis atau menyoroti kelemahan, akui keterbatasan dengan jujur lalu sebutkan langkah perbaikan atau penelitian lanjutan.
10. Jika yang terdengar bukan pertanyaan (misalnya sapaan atau pengantar moderator), cukup tulis satu kalimat tanggapan singkat yang sopan.`;

export const LANG_OPTIONS = {
  auto: {
    label: 'Ikuti bahasa penanya',
    rule: 'Jawab dalam bahasa yang sama dengan pertanyaan audiens (pertanyaan berbahasa Indonesia → jawab Bahasa Indonesia; pertanyaan berbahasa Inggris → answer in English).',
  },
  id: {
    label: 'Selalu Bahasa Indonesia',
    rule: 'Selalu jawab dalam Bahasa Indonesia yang baik namun luwes diucapkan, walaupun pertanyaan disampaikan dalam bahasa Inggris.',
  },
  en: {
    label: 'Always English',
    rule: 'Always answer in clear, natural spoken English, even if the question is asked in Indonesian.',
  },
  bi: {
    label: 'Dua bahasa',
    rule: 'Jawab dalam bahasa pertanyaan, lalu tambahkan satu baris terakhir berisi ringkasan satu kalimat dalam bahasa lainnya (Indonesia ↔ Inggris), diawali tanda "↔ ".',
  },
};

export const LENGTH_OPTIONS = {
  singkat: { label: 'Singkat (±20 detik)', rule: 'Singkat: sekitar 40–60 kata (±20 detik diucapkan).', maxTokens: 900 },
  sedang: { label: 'Sedang (±45 detik)', rule: 'Sedang: sekitar 80–120 kata (±45 detik diucapkan).', maxTokens: 1300 },
  panjang: { label: 'Panjang (±1,5 menit)', rule: 'Panjang: sekitar 150–200 kata (±1,5 menit diucapkan).', maxTokens: 1800 },
};

const clip = (s, n) => {
  s = String(s ?? '').trim();
  return s.length > n ? s.slice(0, n) + '…' : s;
};

/** Mengisi placeholder {{PROFIL}}, {{ACARA}}, {{BAHASA}}, {{PANJANG}} pada template prompt. */
export function buildSystemPrompt(settings = {}) {
  const template = clip(settings.prompt, 8000) || DEFAULT_PROMPT;
  const lang = LANG_OPTIONS[settings.lang] || LANG_OPTIONS.auto;
  const len = LENGTH_OPTIONS[settings.length] || LENGTH_OPTIONS.singkat;
  const values = {
    PROFIL: clip(settings.profile, 2000) || '(belum diisi)',
    ACARA: clip(settings.event, 2000) || '(belum diisi)',
    BAHASA: lang.rule,
    PANJANG: len.rule,
  };
  let out = template.replace(/\{\{\s*(PROFIL|ACARA|BAHASA|PANJANG)\s*\}\}/g, (_, k) => values[k]);
  // Jika pengguna menghapus placeholder bahasa/panjang, aturan tetap ditambahkan di akhir.
  if (!/\{\{\s*BAHASA\s*\}\}/.test(template)) out += `\n\nBahasa: ${values.BAHASA}`;
  if (!/\{\{\s*PANJANG\s*\}\}/.test(template)) out += `\nPanjang: ${values.PANJANG}`;
  return out;
}

/** Menyusun pesan pengguna: potongan dokumen + transkrip terakhir + pertanyaan. */
export function buildUserMessage({ question, transcript, chunks } = {}, contextLimit = 9000) {
  const parts = [];
  const list = Array.isArray(chunks) ? chunks.slice(0, 12) : [];
  if (list.length) {
    parts.push('DOKUMEN REFERENSI (potongan paling relevan dari artikel/paper narasumber):');
    let used = 0;
    list.forEach((c, i) => {
      if (used >= contextLimit) return;
      const text = clip(c?.text, Math.min(2500, contextLimit - used));
      used += text.length;
      const where = c?.page ? ` (hal. ${c.page})` : '';
      parts.push(`[${i + 1}] ${clip(c?.title, 200) || 'Dokumen'}${where}\n${text}`);
    });
  } else {
    parts.push('DOKUMEN REFERENSI: (tidak ada dokumen yang diunggah atau cocok — jawab dengan pengetahuan umum dan beri tanda [di luar dokumen])');
  }
  const tr = clip(transcript, 2000);
  if (tr) parts.push(`TRANSKRIP TERAKHIR (untuk konteks percakapan):\n${tr}`);
  parts.push(`PERTANYAAN AUDIENS (hasil speech-to-text, mungkin ada salah dengar):\n"${clip(question, 2000)}"`);
  parts.push('Tulis sekarang jawaban yang akan saya bacakan.');
  return parts.join('\n\n');
}
