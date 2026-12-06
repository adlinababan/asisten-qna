// Server lokal untuk mencoba aplikasi tanpa Vercel:  node dev-server.mjs
// - Membaca .env.local (GROQ_API_KEY=..., dst.)
// - MOCK=1 node dev-server.mjs  → jawaban & transkripsi palsu (untuk uji tanpa API key/internet)
import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;

if (existsSync(path.join(root, '.env.local'))) {
  for (const line of readFileSync(path.join(root, '.env.local'), 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

if (process.env.MOCK === '1') {
  if (!process.env.OPENROUTER_API_KEY) process.env.GROQ_API_KEY ||= 'mock-key';
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url);
    if (u.includes('/chat/completions')) {
      const body = JSON.parse(opts.body);
      globalThis.__lastLLMRequest = body;
      const user = body.messages.find((m) => m.role === 'user').content;
      const q = (user.match(/PERTANYAAN AUDIENS[^\n]*\n"([^"]*)"/) || [])[1] || '';
      const words = `Inti jawabannya: ini **jawaban uji** untuk "${q.slice(0, 60)}" (model: ${body.model}).\n- Poin pertama dari dokumen.\n- Poin kedua yang singkat.\nContoh penerapan praktis.`.split(/(?<= )/);
      const enc = new TextEncoder();
      const stream = new ReadableStream({
        async start(c) {
          for (const w of words) {
            c.enqueue(enc.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: w } }] })}\n\n`));
            await new Promise((r) => setTimeout(r, 15));
          }
          c.enqueue(enc.encode('data: [DONE]\n\n'));
          c.close();
        },
      });
      return new Response(stream, { headers: { 'content-type': 'text/event-stream' } });
    }
    if (u.includes('/audio/transcriptions')) {
      globalThis.__transcribeCalls = (globalThis.__transcribeCalls || 0) + 1;
      return Response.json({ text: 'Apakah metode ini bisa diterapkan di sekolah?' });
    }
    return realFetch(url, opts);
  };
  console.log('MOCK mode aktif: jawaban & transkripsi palsu.');
}

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon',
  '.md': 'text/plain; charset=utf-8', '.txt': 'text/plain; charset=utf-8',
};

async function handleApi(req, res, name) {
  const file = path.join(root, 'api', `${name}.js`);
  if (name.startsWith('_') || !existsSync(file)) {
    res.writeHead(404).end('Not found');
    return;
  }
  const mod = await import(pathToFileURL(file).href);
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const body = Buffer.concat(chunks);
  const ac = new AbortController();
  res.on('close', () => { if (!res.writableEnded) ac.abort(); });
  const request = new Request(`http://localhost:${PORT}${req.url}`, {
    method: req.method,
    headers: req.headers,
    body: ['GET', 'HEAD'].includes(req.method) ? undefined : body,
    signal: ac.signal,
  });
  const response = await mod.default.fetch(request);
  res.writeHead(response.status, Object.fromEntries(response.headers));
  if (response.body) for await (const chunk of response.body) res.write(chunk);
  res.end();
}

http
  .createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      const api = url.pathname.match(/^\/api\/([\w-]+)$/);
      if (api) return await handleApi(req, res, api[1]);
      let p = decodeURIComponent(url.pathname);
      if (p.endsWith('/')) p += 'index.html';
      const file = path.normalize(path.join(root, p));
      if (!file.startsWith(root) || file.includes(`${path.sep}api${path.sep}`)) return res.writeHead(403).end();
      const st = await stat(file).catch(() => null);
      if (!st?.isFile()) return res.writeHead(404).end('Not found');
      res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
      res.end(await readFile(file));
    } catch (err) {
      console.error(err);
      if (!res.headersSent) res.writeHead(500);
      res.end(String(err?.message || err));
    }
  })
  .listen(PORT, () => console.log(`Asisten Q&A berjalan di http://localhost:${PORT}`));
