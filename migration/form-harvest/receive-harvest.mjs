/**
 * Local receiver: browser on Atlantis POSTs JSON → migration/output/form-harvest/manual/
 *
 *   npm run harvest:receive
 *   (keep running while you paste browser-console-harvest.js on each form/tab)
 */
import { createServer } from 'node:http';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dir = dirname(fileURLToPath(import.meta.url));
const OUT_DIR = join(__dir, '..', 'output', 'form-harvest', 'manual');
const PORT = Number(process.env.HARVEST_RECEIVE_PORT || 3939);
const HOST = '127.0.0.1';

function cors(res, origin) {
  res.setHeader('Access-Control-Allow-Origin', origin || '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
}

function slugFromUrl(url) {
  try {
    const hash = new URL(url).hash || '';
    return hash.replace(/^#\/?/, '').replace(/[^\w-]+/g, '_').slice(0, 72) || 'form';
  } catch {
    return 'form';
  }
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

await mkdir(OUT_DIR, { recursive: true });

const server = createServer(async (req, res) => {
  const origin = req.headers.origin;

  if (req.method === 'OPTIONS') {
    cors(res, origin);
    res.writeHead(204);
    res.end();
    return;
  }

  if (req.method === 'GET' && req.url === '/health') {
    cors(res, origin);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, outDir: OUT_DIR }));
    return;
  }

  if (req.method !== 'POST' || req.url !== '/save') {
    cors(res, origin);
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('POST /save with JSON body');
    return;
  }

  try {
    const raw = await readBody(req);
    const payload = JSON.parse(raw);
    const ctx = payload.context || {};
    const slug =
      payload.slug ||
      (ctx.hashPath || slugFromUrl(payload.url || '')).replace(/[^\w-]+/g, '_').slice(0, 72);
    const screen = ctx.screen ? `-${String(ctx.screen).replace(/[^\w-]+/g, '_').slice(0, 36)}` : '';
    const tab = (ctx.formTab || ctx.tab || payload.tab)
      ? `-${String(ctx.formTab || ctx.tab || payload.tab).replace(/[^\w-]+/g, '_').slice(0, 36)}`
      : '';
    const file = join(OUT_DIR, `${slug}${screen}${tab}-${Date.now()}.json`);
    await writeFile(file, JSON.stringify(payload, null, 2), 'utf8');

    cors(res, origin);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, file, fieldCount: payload.fieldCount ?? payload.fields?.length }));
    console.log('Saved', file);
  } catch (e) {
    cors(res, origin);
    res.writeHead(400, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: false, error: e.message || String(e) }));
    console.error(e);
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Harvest receiver → ${OUT_DIR}`);
  console.log(`Listening http://${HOST}:${PORT}  (POST /save, GET /health)`);
  console.log('Paste browser-console-harvest.js on Atlantis while this runs.');
});
