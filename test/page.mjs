// Opens the page in Chrome and checks that it works, also with no network. Run: node test/page.mjs
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const root = new URL('../', import.meta.url), TYPES = { html: 'text/html', js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml' };
const server = createServer(async (q, r) => {
  const path = q.url === '/' ? 'index.html' : q.url.slice(1);
  try { const b = await readFile(new URL(path, root)); r.writeHead(200, { 'content-type': TYPES[path.split('.').pop()] ?? 'application/octet-stream' }).end(b); } catch { r.writeHead(404).end(); }
}).listen(0);
await new Promise(r => server.once('listening', r));
const url = `http://localhost:${server.address().port}/`, browser = await chromium.launch({ channel: 'chrome' }), context = await browser.newContext(), page = await context.newPage();
const asked = [], faults = [];
page.on('request', q => asked.push(q)); page.on('pageerror', e => faults.push(e.message)); page.on('console', m => m.type() === 'error' && faults.push(m.text()));
await page.goto(url);
await page.click('#sample');
await page.waitForSelector('#out button');
assert.match(await page.textContent('#out'), /made-up sample data/);
assert.ok(asked.every(q => q.method() === 'GET' && q.url().startsWith(url)), 'the page only loads its own files');

await context.setOffline(true);
const before = asked.length;
await page.setInputFiles('#file', new URL('samples/sample-mt940.sta', root).pathname);
await page.waitForFunction(() => document.querySelector('#out button') && !document.querySelector('#out').textContent.includes('made-up sample data'));
const [file] = await Promise.all([page.waitForEvent('download'), page.click('#out button')]);
assert.ok((await readFile(await file.path(), 'utf8')).split('\r\n').length > 3, 'the CSV has rows');
assert.deepEqual(asked.slice(before).map(q => q.url()).filter(u => !u.startsWith('blob:')), [], 'opening a file asks for nothing');
assert.deepEqual(faults, []);
await browser.close(); server.close();
console.log('The page works, offline too.');
