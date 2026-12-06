// Uji unit tanpa dependensi:  node tests/unit.test.mjs
import assert from 'node:assert/strict';
import { isQuestion, classify } from '../assets/detect.js';
import { renderAnswer } from '../assets/render.js';
import { chunkPages, retrieve, stripReferences, tokenize } from '../assets/rag.js';
import { buildSystemPrompt, buildUserMessage, DEFAULT_PROMPT } from '../assets/prompt.js';
import { getLLMConfig, getSTTConfig, resolveModel } from '../api/_shared.js';

let passed = 0;
const test = async (name, fn) => {
  try {
    await fn();
    passed++;
    console.log('✓', name);
  } catch (err) {
    console.error('✗', name, '\n ', err.message);
    process.exitCode = 1;
  }
};

await test('deteksi pertanyaan ID/EN', () => {
  for (const q of [
    'Apakah metode ini bisa diterapkan di sekolah dasar',
    'bagaimana cara mengukur akurasinya pak',
    'Izin bertanya Bu terkait dataset yang dipakai',
    'What are the main limitations of your approach',
    'could you explain the sampling method',
    'Berapa jumlah responden?',
  ]) assert.equal(isQuestion(q), true, q);
  for (const s of ['Terima kasih atas waktunya', 'Baik kita lanjut ke sesi berikutnya ya', 'Selamat pagi semuanya', 'oke']) {
    assert.equal(isQuestion(s), false, s);
  }
});

await test('kalimat pembuka pertanyaan (intro) ID/EN', () => {
  const cases = {
    'I have a question for you': 'intro',
    'Can I ask you a question?': 'intro',
    'Thank you for your presentation. I have a question.': 'intro',
    'Terima kasih Pak, saya mau bertanya': 'intro',
    'boleh saya bertanya bu': 'intro',
    'My question is': 'intro',
    'I have a question about your dataset size': 'intro-topic',
    'Saya ada pertanyaan terkait biaya implementasinya': 'intro-topic',
    'In your opinion, what are the limitations of your research?': 'question',
    'in your opinion the limitations of your research': 'question',
    'Izin bertanya Bu terkait dataset yang dipakai': 'question',
    'Baik pak': 'other',
    'Terima kasih atas presentasinya': 'other',
    'Baik kita lanjut ke sesi berikutnya ya': 'other',
  };
  for (const [t, want] of Object.entries(cases)) assert.equal(classify(t), want, t);
});

await test('pertanyaan EN cocok dengan paper ID (kamus istilah)', () => {
  const docs = [{ id: 'a', title: 'P', chunks: [
    { text: 'Pendahuluan tentang akuaponik dan IoT di Medan.', page: 1 },
    { text: 'Keterbatasan penelitian ini adalah jumlah kolam uji yang hanya tiga unit.', page: 7 },
    { text: 'Hasil menunjukkan akurasi 92 persen.', page: 5 },
  ] }];
  assert.equal(retrieve('what are the limitations of your research', docs, { budget: 200 })[0].page, 7);
  assert.equal(retrieve('how accurate is the model', docs, { budget: 200 })[0].page, 5);
});

await test('render jawaban aman & berformat', () => {
  const html = renderAnswer('(Saya tangkap pertanyaannya: X)\nInti **penting**.\n- satu\n- dua <script>\n[di luar dokumen] umum');
  assert.match(html, /<p class="caught">/);
  assert.match(html, /<strong>penting<\/strong>/);
  assert.match(html, /<ul><li>satu<\/li><li>dua &lt;script&gt;<\/li><\/ul>/);
  assert.match(html, /tag-out/);
  assert.doesNotMatch(html, /<script>/);
});

await test('chunk + buang referensi + retrieval', () => {
  const p1 = 'Abstrak. Penelitian ini mengusulkan sistem akuaponik pintar berbasis IoT untuk petani di Medan. '.repeat(12);
  const p2 = 'Model random forest mencapai akurasi 92 persen pada data uji. Sensor pH dan suhu dipasang setiap kolam. '.repeat(12);
  const p3 = 'Keterbatasan penelitian ini adalah jumlah kolam yang hanya tiga unit. '.repeat(6) + ' References [1] Smith, J. (2020). Aquaponics. [2] Doe. '.repeat(3);
  const pages = stripReferences([{ page: 1, text: p1 }, { page: 2, text: p2 }, { page: 3, text: p3 }]);
  assert.ok(!pages.map((p) => p.text).join(' ').includes('Smith'), 'references dibuang');
  const chunks = chunkPages(pages);
  assert.ok(chunks.length >= 4);
  assert.ok(chunks.every((c) => c.text.length < 1500));
  const docs = [{ id: 'd1', title: 'Paper Akuaponik', active: true, chunks }];
  const r = retrieve('berapa akurasi model random forest', docs, { budget: 3000 });
  assert.equal(r[0].page, 2);
  const r2 = retrieve('apa keterbatasan penelitian', docs, { budget: 3000 });
  assert.equal(r2[0].page, 3);
  // pertanyaan bahasa lain tanpa kecocokan → tetap dapat abstrak
  const r3 = retrieve('zzz qqq', docs, { budget: 3000 });
  assert.equal(r3[0].page, 1);
  assert.deepEqual(retrieve('apa', [], {}), []);
  assert.deepEqual(retrieve('akurasi', [{ ...docs[0], active: false }]), []);
});

await test('tokenize membuang stopword', () => {
  assert.deepEqual(tokenize('Apa yang dimaksud dengan akuaponiknya?'), ['dimaksud', 'akuaponik']);
});

await test('prompt terisi placeholder', () => {
  const sys = buildSystemPrompt({ profile: 'Dr. X', event: 'Seminar Y', lang: 'en', length: 'sedang' });
  assert.match(sys, /Dr\. X/);
  assert.match(sys, /Seminar Y/);
  assert.match(sys, /Always answer in clear, natural spoken English/);
  assert.match(sys, /80–120 kata/);
  assert.doesNotMatch(sys, /\{\{/);
  const custom = buildSystemPrompt({ prompt: 'Jawab singkat saja.', lang: 'id' });
  assert.match(custom, /Bahasa: Selalu jawab dalam Bahasa Indonesia/);
  assert.ok(buildSystemPrompt({}).startsWith(DEFAULT_PROMPT.slice(0, 40)));
  const user = buildUserMessage({ question: 'Apa itu?', transcript: 'moderator: silakan', chunks: [{ title: 'P', page: 3, text: 'isi' }] });
  assert.match(user, /\[1\] P \(hal\. 3\)\nisi/);
  assert.match(user, /PERTANYAAN AUDIENS[\s\S]*"Apa itu\?"/);
});

await test('pemilihan penyedia LLM', () => {
  assert.equal(getLLMConfig({}), null);
  assert.equal(getLLMConfig({ GROQ_API_KEY: 'g' }).model, 'openai/gpt-oss-120b');
  assert.equal(getLLMConfig({ GEMINI_API_KEY: 'k' }).provider, 'gemini');
  assert.equal(getLLMConfig({ GROQ_API_KEY: 'g', GEMINI_API_KEY: 'k', LLM_PROVIDER: 'gemini' }).provider, 'gemini');
  assert.equal(getLLMConfig({ LLM_BASE_URL: 'https://x/v1/', LLM_API_KEY: 'a', LLM_MODEL: 'm' }).baseURL, 'https://x/v1');
  const or = getLLMConfig({ GROQ_API_KEY: 'g', OPENROUTER_API_KEY: 'o' });
  assert.equal(or.provider, 'openrouter');
  assert.equal(or.model, '~anthropic/claude-sonnet-latest');
  assert.equal(resolveModel(or, '~anthropic/claude-opus-latest', {}), '~anthropic/claude-opus-latest');
  assert.equal(resolveModel(or, 'openai/gpt-5.2', {}), 'openai/gpt-5.2');
  assert.equal(resolveModel(or, 'openai/gpt-5.2', { ALLOWED_MODELS: 'x/y' }), or.model);
  assert.equal(resolveModel(or, 'bad model!', {}), or.model);
  assert.equal(resolveModel(getLLMConfig({ GROQ_API_KEY: 'g' }), 'x/y', {}), 'openai/gpt-oss-120b');
  assert.equal(getSTTConfig({ GROQ_API_KEY: 'g', OPENROUTER_API_KEY: 'o' }).model, 'openai/gpt-4o-transcribe');
  assert.equal(getSTTConfig({ GROQ_API_KEY: 'g', OPENROUTER_API_KEY: 'o', STT_PROVIDER: 'groq' }).provider, 'groq');
  assert.equal(getSTTConfig({}), null);
});

// ---- API dengan fetch tiruan
const realFetch = globalThis.fetch;
function mockFetch(handler) {
  globalThis.fetch = async (url, opts) => handler(String(url), opts);
}
const sse = (parts) => {
  const enc = new TextEncoder();
  return new Response(new ReadableStream({
    start(c) {
      for (const p of parts) c.enqueue(enc.encode(p));
      c.close();
    },
  }), { headers: { 'content-type': 'text/event-stream' } });
};

await test('api/answer men-stream teks & reasoning_effort low', async () => {
  process.env.GROQ_API_KEY = 'test';
  delete process.env.APP_PASSWORD;
  let sent;
  mockFetch((url, opts) => {
    sent = { url, body: JSON.parse(opts.body), auth: opts.headers.authorization };
    // potongan SSE sengaja terbelah di tengah baris
    return sse([
      'data: {"choices":[{"delta":{"reasoning":"hmm"}}]}\n\ndata: {"choices":[{"delta":{"content":"Halo "}}]}\n',
      '\ndata: {"choices":[{"delta":{"con',
      'tent":"dunia"}}]}\n\ndata: [DONE]\n\n',
    ]);
  });
  const { default: answer } = await import('../api/answer.js');
  const res = await answer.fetch(new Request('http://x/api/answer', {
    method: 'POST',
    body: JSON.stringify({ question: 'Apa itu?', chunks: [{ title: 'P', text: 'isi' }], settings: { length: 'singkat' } }),
  }));
  assert.equal(res.status, 200);
  assert.equal(await res.text(), 'Halo dunia');
  assert.equal(sent.url, 'https://api.groq.com/openai/v1/chat/completions');
  assert.equal(sent.auth, 'Bearer test');
  assert.equal(sent.body.reasoning_effort, 'low');
  assert.equal(sent.body.stream, true);
  assert.equal(sent.body.messages[0].role, 'system');
});

await test('api/answer mencoba ulang tanpa reasoning_effort bila ditolak', async () => {
  let calls = 0;
  mockFetch((url, opts) => {
    calls++;
    const b = JSON.parse(opts.body);
    if (b.reasoning_effort) return new Response('{"error":{"message":"reasoning_effort not supported"}}', { status: 400 });
    return sse(['data: {"choices":[{"delta":{"content":"ok"}}]}\n\n']);
  });
  const { default: answer } = await import('../api/answer.js');
  const res = await answer.fetch(new Request('http://x', { method: 'POST', body: JSON.stringify({ question: 'q' }) }));
  assert.equal(await res.text(), 'ok');
  assert.equal(calls, 2);
});

await test('api/answer: 429, password, tanpa key', async () => {
  mockFetch(() => new Response('rate', { status: 429 }));
  const { default: answer } = await import('../api/answer.js');
  let res = await answer.fetch(new Request('http://x', { method: 'POST', body: JSON.stringify({ question: 'q' }) }));
  assert.equal(res.status, 429);
  assert.match((await res.json()).error, /Kuota gratis/);

  process.env.APP_PASSWORD = 'rahasia';
  res = await answer.fetch(new Request('http://x', { method: 'POST', body: JSON.stringify({ question: 'q' }) }));
  assert.equal(res.status, 401);
  delete process.env.APP_PASSWORD;

  delete process.env.GROQ_API_KEY;
  res = await answer.fetch(new Request('http://x', { method: 'POST', body: JSON.stringify({ question: 'q' }) }));
  assert.equal(res.status, 500);
  assert.match((await res.json()).error, /GROQ_API_KEY/);
});

await test('api/transcribe meneruskan audio ke Groq Whisper', async () => {
  process.env.GROQ_API_KEY = 'test';
  let form;
  mockFetch(async (url, opts) => {
    assert.equal(url, 'https://api.groq.com/openai/v1/audio/transcriptions');
    form = opts.body;
    return Response.json({ text: '  Apa kontribusi utamanya?  ' });
  });
  const { default: tr } = await import('../api/transcribe.js');
  const res = await tr.fetch(new Request('http://x/api/transcribe?lang=id&hint=Paper%20Akuaponik', {
    method: 'POST', headers: { 'content-type': 'audio/wav' }, body: new Uint8Array(5000),
  }));
  assert.deepEqual(await res.json(), { text: 'Apa kontribusi utamanya?' });
  assert.equal(form.get('model'), 'whisper-large-v3-turbo');
  assert.equal(form.get('language'), 'id');
  assert.match(form.get('prompt'), /Paper Akuaponik/);
  assert.equal(form.get('file').size, 5000);
});

await test('api/status', async () => {
  const { default: st } = await import('../api/status.js');
  let d = await (await st.fetch(new Request('http://x/api/status'))).json();
  assert.deepEqual(d.llm, { provider: 'groq', model: 'openai/gpt-oss-120b' });
  assert.deepEqual(d.models, []);
  assert.equal(d.stt.provider, 'groq');
  process.env.OPENROUTER_API_KEY = 'or';
  d = await (await st.fetch(new Request('http://x/api/status'))).json();
  assert.equal(d.llm.provider, 'openrouter');
  assert.equal(d.models.length, 4);
  assert.deepEqual(d.stt, { provider: 'openrouter', model: 'openai/gpt-4o-transcribe', minGapMs: 800 });
  delete process.env.OPENROUTER_API_KEY;
});

await test('api/answer lewat OpenRouter: model pilihan, header, reasoning', async () => {
  process.env.OPENROUTER_API_KEY = 'or-key';
  const sent = [];
  mockFetch((url, opts) => {
    sent.push({ url, body: JSON.parse(opts.body), headers: opts.headers });
    return sse([': OPENROUTER PROCESSING\n\n', 'data: {"choices":[{"delta":{"content":"Jawaban"}}]}\n\n', 'data: [DONE]\n\n']);
  });
  const { default: answer } = await import('../api/answer.js');
  let res = await answer.fetch(new Request('http://x', { method: 'POST', body: JSON.stringify({ question: 'q', settings: {} }) }));
  assert.equal(await res.text(), 'Jawaban');
  assert.equal(sent[0].url, 'https://openrouter.ai/api/v1/chat/completions');
  assert.equal(sent[0].body.model, '~anthropic/claude-sonnet-latest');
  assert.equal(sent[0].body.reasoning, undefined);
  assert.deepEqual(sent[0].body.provider, { sort: 'latency' });
  assert.equal(sent[0].headers.authorization, 'Bearer or-key');
  assert.ok(sent[0].headers['X-Title']);
  res = await answer.fetch(new Request('http://x', { method: 'POST', body: JSON.stringify({ question: 'q', settings: { model: '~google/gemini-flash-latest' } }) }));
  await res.text();
  assert.equal(sent[1].body.model, '~google/gemini-flash-latest');
  assert.deepEqual(sent[1].body.reasoning, { effort: 'low', exclude: true });
  assert.equal(sent[1].body.reasoning_effort, undefined);
  mockFetch(() => new Response('{"error":{"message":"Insufficient credits"}}', { status: 402 }));
  res = await answer.fetch(new Request('http://x', { method: 'POST', body: JSON.stringify({ question: 'q' }) }));
  assert.match((await res.json()).error, /kredit OpenRouter habis/);
});

await test('api/transcribe lewat OpenRouter (JSON base64)', async () => {
  let call;
  mockFetch(async (url, opts) => {
    call = { url, body: JSON.parse(opts.body) };
    return Response.json({ text: 'What is the novelty?', usage: { seconds: 2 } });
  });
  const { default: tr } = await import('../api/transcribe.js');
  const audio = new Uint8Array(4000).fill(7);
  const res = await tr.fetch(new Request('http://x/api/transcribe?lang=en&hint=Paper%20X', { method: 'POST', body: audio }));
  assert.deepEqual(await res.json(), { text: 'What is the novelty?' });
  assert.equal(call.url, 'https://openrouter.ai/api/v1/audio/transcriptions');
  assert.equal(call.body.model, 'openai/gpt-4o-transcribe');
  assert.equal(call.body.input_audio.format, 'wav');
  assert.equal(Buffer.from(call.body.input_audio.data, 'base64').length, 4000);
  assert.equal(call.body.language, 'en');
  assert.match(call.body.prompt, /Paper X/);
  delete process.env.OPENROUTER_API_KEY;
});

globalThis.fetch = realFetch;
console.log(`\n${passed} uji lulus${process.exitCode ? ', ada yang GAGAL' : ''}.`);
