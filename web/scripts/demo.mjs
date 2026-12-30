import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { setup, fund } from './devnet-support.mjs';
const path = process.argv.filter((a) => a !== '--')[2];
const { sys, client, deployment } = await setup(path);
const bundle = await build({
  entryPoints: [fileURLToPath(new URL('../src/demo.ts', import.meta.url))],
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  write: false,
});
let funded = 0;
const server = createServer(async (req, res) => {
  try {
    if (req.headers.host !== '127.0.0.1:5179') throw new Error('Use http://127.0.0.1:5179.');
    if (req.method === 'GET' && req.url === '/local-demo-setup') {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ sys, deployment }));
      return;
    }
    if (req.method === 'POST' && req.url === '/local-demo-fund') {
      if (req.headers.origin !== 'http://127.0.0.1:5179' || funded >= 20)
        throw new Error('Local demo faucet request refused.');
      let body = '';
      for await (const chunk of req) {
        body += chunk;
        if (body.length > 1000) throw new Error('Request too large.');
      }
      const { address } = JSON.parse(body);
      funded++;
      await fund(client, address);
      res.end('Funded');
      return;
    }
    if (req.method !== 'GET') {
      res.writeHead(405);
      res.end();
      return;
    }
    if (req.url === '/main.js') {
      res.setHeader('Content-Type', 'text/javascript');
      res.end(bundle.outputFiles[0].contents);
      return;
    }
    const file =
      req.url === '/' || req.url === '/index.html' ? 'index.html' : req.url === '/style.css' ? 'style.css' : undefined;
    if (!file) {
      res.writeHead(404);
      res.end();
      return;
    }
    res.setHeader('Content-Type', file.endsWith('.css') ? 'text/css' : 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.end(await readFile(new URL(`../${file}`, import.meta.url)));
  } catch (error) {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end(error.message);
  }
});
server.listen(5179, '127.0.0.1', () => console.log('Local demo: http://127.0.0.1:5179 (keys stay in memory)'));
