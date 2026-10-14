#!/usr/bin/env node
// Receives the contact sheets rendered by demo/film.html and writes them to qa/film/<name>.png.
//   node scripts/film-server.mjs   (port 8792, local only)
import { createServer } from 'node:http';
import { mkdirSync, writeFileSync } from 'node:fs';
mkdirSync('qa/film', { recursive: true });
createServer((req, res) => {
  const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': '*' };
  if (req.method === 'OPTIONS') { res.writeHead(204, cors).end(); return; }
  const url = new URL(req.url, 'http://x');
  if (req.method !== 'POST' || url.pathname !== '/save') { res.writeHead(404, cors).end(); return; }
  const name = (url.searchParams.get('name') ?? 'sheet').replace(/[^a-z0-9_-]/gi, '_').slice(0, 60);
  const chunks = []; req.on('data', (c) => chunks.push(c)); req.on('end', () => { writeFileSync(`qa/film/${name}.png`, Buffer.concat(chunks)); res.writeHead(200, cors).end('ok'); console.log('saved', name); });
}).listen(8792, '127.0.0.1', () => console.log('film capture server on http://127.0.0.1:8792'));
