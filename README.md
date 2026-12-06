# Asisten Q&A untuk Narasumber

Aplikasi web yang **mendengarkan pertanyaan dari Zoom**, mencari bagian yang relevan dari **artikel/paper Anda**, lalu menampilkan **jawaban siap dibacakan** dalam Bahasa Indonesia atau Inggris. Aplikasi berjalan di Vercel, tanpa aplikasi desktop dan tanpa `npm install`.

## Fitur

| Halaman | Isi |
|---|---|
| **Sesi Live** (`/`) | Tombol *Mulai dengarkan Zoom*, transkrip langsung, deteksi pertanyaan otomatis, jawaban yang di-stream, tombol **Spasi** untuk menjawab kalimat terakhir, input pertanyaan manual, ukuran huruf A−/A+, dan **jendela melayang** di atas Zoom |
| **Dokumen & Prompt** (`/dokumen.html`) | Unggah PDF/DOCX/TXT/MD (bisa banyak sekaligus), opsi membuang Daftar Pustaka, tempel teks manual, profil narasumber, konteks acara, bahasa dan panjang jawaban, **prompt AI yang bisa diedit**, serta tombol **Uji jawaban** |

### Pilihan penyedia AI

| Key yang diisi | AI penjawab | Mesin "Transkripsi AI" | Biaya |
|---|---|---|---|
| `OPENROUTER_API_KEY` (**paling akurat**) | Claude Sonnet terbaru (default). Bisa diganti di aplikasi ke Claude Opus, Gemini Flash/Pro, atau slug lain | `openai/gpt-4o-transcribe`, dikirim setiap ±1,5 detik | Kredit OpenRouter |
| `GROQ_API_KEY` | `openai/gpt-oss-120b` | `whisper-large-v3-turbo`, dikirim setiap ±5 detik | Gratis (free tier) |
| `GEMINI_API_KEY` | `gemini-flash-latest` | — | Gratis (free tier) |

Jika beberapa key diisi sekaligus, OpenRouter dipakai lebih dulu. Urutan ini bisa diubah dengan `LLM_PROVIDER` atau `STT_PROVIDER`. Mesin **Chrome/Edge bawaan** (Web Speech API, gratis, tanpa key, butuh Chrome/Edge versi 135+) selalu tersedia sebagai pilihan speech-to-text.

Model yang tersedia di OpenRouter memakai alias `~…-latest`, sehingga otomatis menunjuk ke versi terbaru.

## Deploy ke Vercel (±10 menit)

1. **Siapkan API key:** OpenRouter (<https://openrouter.ai/settings/keys>, pastikan ada kredit) dan/atau Groq gratis (<https://console.groq.com/keys>).
2. **Unggah kode:**
   - *Lewat GitHub:* push folder ini ke repo baru → di <https://vercel.com/new> pilih repo → *Framework Preset: Other* → Deploy.
   - *Lewat CLI:* `npm i -g vercel` lalu `vercel` di folder ini.
3. Di Vercel buka **Project → Settings → Environment Variables**, tambahkan:
   - `OPENROUTER_API_KEY` dan/atau `GROQ_API_KEY` = key dari langkah 1
   - `APP_PASSWORD` = password bebas (**disarankan**, agar orang yang tahu URL Anda tidak menghabiskan kuota Anda)
4. **Redeploy** (Deployments → ⋯ → Redeploy). Lencana di kanan atas akan berwarna hijau, misalnya `AI: openrouter · ~anthropic/claude-sonnet-latest`.

## Mencoba di komputer sendiri

```bash
cp .env.example .env.local    # isi OPENROUTER_API_KEY / GROQ_API_KEY
node dev-server.mjs           # buka http://localhost:3000
MOCK=1 node dev-server.mjs    # mode uji tanpa API key (jawaban palsu)
node tests/unit.test.mjs      # uji otomatis
```

## Cara memakai saat acara

### Cara A — HP sebagai pendengar (paling mudah)
1. Di laptop, buka **Dokumen & Prompt** → unggah paper → klik **⬇ Ekspor**. Kirim file `.json`-nya ke HP (WhatsApp/Drive).
2. Di HP, buka aplikasi (Chrome di Android / Safari di iPhone) → **Dokumen & Prompt** → **⬆ Impor** file tadi.
3. Buka **Sesi Live** di HP, pilih sumber suara **Mikrofon**, tekan **Mulai**, lalu izinkan mikrofon. Layar HP dijaga tetap menyala.
4. Letakkan HP di dekat **speaker laptop**. Jangan pakai headset di laptop, karena HP harus bisa mendengar suara Zoom. Presentasikan PPT di Zoom seperti biasa.
5. Setelah jawaban muncul, deteksi otomatis dijeda 15 detik agar suara Anda saat membacakan jawaban tidak dianggap pertanyaan baru. Tombol **⚡ Jawab terakhir** tetap bisa dipakai kapan saja.

### Cara B — langsung di laptop

1. Unggah paper di **Dokumen & Prompt**, isi profil dan konteks acara, lalu coba beberapa pertanyaan di **Uji jawaban**.
2. Masuk ke Zoom. Buka **Sesi Live** → **Mulai dengarkan Zoom**, lalu pilih sumber:
   - **Windows + Zoom desktop:** *Seluruh layar* → nyalakan **Bagikan juga audio sistem**.
   - **Mac + Zoom desktop:** Chrome versi 141 ke atas → *Jendela*/*Seluruh layar* → nyalakan audio sistem.
   - **Paling aman di semua OS:** ikuti Zoom lewat browser (*Join from your browser*) → pilih *Tab Chrome* → tab Zoom → nyalakan **Bagikan juga audio tab**.
3. Yang ditangkap hanya suara peserta lain di Zoom, bukan mikrofon Anda.
4. Pertanyaan terdeteksi otomatis. Beberapa kalimat beruntun dari penanya digabung jadi satu pertanyaan. Tekan **Spasi** kapan saja untuk menjawab kalimat terakhir.
5. Klik **⧉ Jendela melayang** agar jawaban tampil di jendela kecil yang selalu berada di atas Zoom.

> Tip: lakukan uji coba 5 menit dengan rekan di Zoom sebelum acara untuk memastikan audio terdengar dan jawaban muncul.

## Biaya, batas, dan privasi

- **OpenRouter:** setiap jawaban mengirim ±2–3 ribu token (prompt + potongan paper) dan menerima beberapa ratus token. Transkripsi AI dihitung per detik audio. Pantau pemakaian di <https://openrouter.ai/activity>. Untuk menghemat, pilih Gemini Flash atau mesin Chrome bawaan.
- **Saran untuk akurasi terbaik:** pakai mesin *Transkripsi AI* (gpt-4o-transcribe) + model *Claude Sonnet*. Gunakan *Claude Opus* untuk sidang atau pertanyaan reviewer yang sangat teknis.

- **Groq gratis:** Whisper dibatasi sekitar 20 request/menit. Aplikasi menggabungkan potongan suara dan mengirim paling cepat setiap 5 detik. Model chat juga punya batas token per menit, jadi bila muncul pesan *rate limit*, tunggu ±1 menit atau pilih jawaban *Singkat*. Batas pastinya ada di halaman *Limits* akun Groq Anda.
- **Speech-to-text bawaan Chrome** memproses suara di server Google. **Transkripsi AI** memproses audio di OpenRouter (dan penyedia model) atau di Groq.
- **Dokumen** tersimpan di IndexedDB browser Anda. Hanya ±7.000 karakter potongan yang paling relevan yang dikirim ke AI setiap kali menjawab. Karena tersimpan per browser, unggah ulang bila memakai laptop atau browser lain.
- Firefox dan Safari tidak bisa menangkap audio sistem. Gunakan **Chrome atau Edge**.

## Struktur

```
index.html, dokumen.html      halaman
assets/live.js                tangkap audio, transkrip, deteksi pertanyaan, jawaban, jendela melayang
assets/stt.js                 mesin Web Speech & Whisper (deteksi jeda, encoder WAV)
assets/docs.js                unggah & baca PDF/DOCX/TXT, pengaturan, uji jawaban
assets/rag.js                 pemotongan dokumen & pencarian BM25
assets/prompt.js              PROMPT DEFAULT + aturan bahasa/panjang (dipakai browser & server)
api/answer.js                 Vercel Function: stream jawaban dari OpenRouter/Groq/Gemini
api/transcribe.js             Vercel Function: audio → OpenRouter / Groq Whisper
api/status.js                 info penyedia AI yang aktif
```

## Mengatasi masalah

| Gejala | Solusi |
|---|---|
| "Audio tidak ikut dibagikan" | Ulangi, lalu nyalakan opsi *Bagikan audio* di jendela pilihan |
| Transkrip tidak muncul (mesin Chrome) | Perbarui Chrome/Edge ke versi terbaru, atau ganti ke **Transkripsi AI** |
| Lencana "API key AI belum diisi" | Isi `GROQ_API_KEY` di Vercel, lalu **Redeploy** |
| Jawaban "rate limit" | Tunggu ±1 menit, gunakan jawaban *Singkat* |
| "Saldo/kredit OpenRouter habis" | Isi kredit di <https://openrouter.ai/settings/credits> |
| PDF "hampir tidak ada teks" | PDF hasil scan. Ekspor ulang dari Word/LaTeX, atau tempel teksnya |
| Model tidak tersedia | Pilih model lain di aplikasi, atau atur `LLM_MODEL` ke slug yang aktif (<https://openrouter.ai/models>) |
