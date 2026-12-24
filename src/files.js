// Reads and writes files entirely in the browser: text encodings, zip, gz and CSV.
export const LIMIT = 300e6;
const u16 = (b, i) => b[i] | b[i + 1] << 8, u32 = (b, i) => (u16(b, i) | u16(b, i + 2) << 16) >>> 0;

// Turns bytes into text, and says which encoding was used so a guess can be shown.
export const decode = (bytes, declared) => {
  const as = (enc, fatal) => new TextDecoder(enc, { fatal }).decode(bytes);
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return { text: as('utf-16le'), encoding: 'utf-16le' };
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return { text: as('utf-16be'), encoding: 'utf-16be' };
  if (declared && !/^utf-?8$/i.test(declared)) {
    try { return { text: as(declared), encoding: declared.toLowerCase() }; } catch { /* unknown name: work it out below */ }
  }
  try { return { text: as('utf-8', true), encoding: 'utf-8' }; } catch { return { text: as('windows-1252'), encoding: 'windows-1252' }; }
};
export const decodeXml = bytes => {
  const head = String.fromCharCode(...bytes.subarray(0, 200));
  const name = /^[^<]*<\?xml[^>]*encoding\s*=\s*["']([\w.:-]+)["']/i.exec(head)?.[1];
  return decode(bytes, name && !/^utf-?16/i.test(name) ? name : undefined).text;
};

const pump = async (bytes, stream, limit = LIMIT) => {
  const reader = new Blob([bytes]).stream().pipeThrough(stream).getReader();
  const parts = []; let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if ((size += value.length) > limit) { reader.cancel().catch(() => {}); throw new Error('It unpacks to more than 300 MB, which is too big to open here.'); }
    parts.push(value);
  }
  const all = new Uint8Array(size); let at = 0;
  for (const p of parts) { all.set(p, at); at += p.length; }
  return all;
};
const TABLE = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ n >>> 1 : n >>> 1; return n; });
export const crc32 = b => { let c = -1; for (let i = 0; i < b.length; i++) c = TABLE[(c ^ b[i]) & 255] ^ c >>> 8; return ~c >>> 0; };

export const isZip = b => b[0] === 0x50 && b[1] === 0x4b && (b[2] === 3 || b[2] === 5);
export const isGzip = b => b[0] === 0x1f && b[1] === 0x8b;
export const gunzip = async b => {
  try { return await pump(b, new DecompressionStream('gzip')); }
  catch (e) { throw /300 MB/.test(e.message) ? e : new Error('The gz file is damaged or incomplete.'); }
};
// Lists what is in a zip. Each entry's read() unpacks it and checks it against the zip's own checksum.
export const unzip = b => {
  let e = b.length - 22;
  while (e >= 0 && e > b.length - 65558 && u32(b, e) !== 0x06054b50) e--;
  if (e < 0 || u32(b, e) !== 0x06054b50) throw new Error('The zip file is damaged or incomplete.');
  const total = u16(b, e + 10); let at = u32(b, e + 16);
  if (total === 0xffff || at === 0xffffffff) throw new Error('This zip is too big to open here.');
  const list = [];
  for (let i = 0; i < total; i++) {
    if (u32(b, at) !== 0x02014b50) throw new Error('The zip file is damaged or incomplete.');
    const flags = u16(b, at + 8), method = u16(b, at + 10), crc = u32(b, at + 16);
    const nl = u16(b, at + 28), raw = b.subarray(at + 46, at + 46 + nl);
    const name = decode(raw).text.replace(/\\/g, '/');
    let size = u32(b, at + 24), packed = u32(b, at + 20), start = u32(b, at + 42);
    // Some programs keep these three in an extra field, even in small zips. It holds only the ones marked ffffffff, in this order.
    const extra = at + 46 + nl, extraEnd = extra + u16(b, at + 30);
    for (let x = extra; x + 4 <= extraEnd; x += 4 + u16(b, x + 2)) if (u16(b, x) === 1) {
      let p = x + 4; const end = p + u16(b, x + 2);
      const wide = v => { if (v !== 0xffffffff || p + 8 > end) return v; const n = u32(b, p) + u32(b, p + 4) * 2 ** 32; p += 8; return n; };
      size = wide(size); packed = wide(packed); start = wide(start);
    }
    at += 46 + nl + u16(b, at + 30) + u16(b, at + 32);
    if (name.endsWith('/')) continue;
    list.push({ name, size, read: async () => {
      if (flags & 1) throw new Error('The zip has a password. Unzip it on your computer first.');
      if (u32(b, start) !== 0x04034b50) throw new Error('The zip file is damaged or incomplete.');
      const from = start + 30 + u16(b, start + 26) + u16(b, start + 28), data = b.subarray(from, from + packed);
      let out;
      if (method === 0) out = data;
      else if (method === 8) { try { out = await pump(data, new DecompressionStream('deflate-raw')); } catch (x) { throw /300 MB/.test(x.message) ? x : new Error(`“${name}” in the zip is damaged.`); } }
      else throw new Error('The zip uses a packing method this tool can’t open. Unzip it on your computer first.');
      if (out.length !== size || crc32(out) !== crc) throw new Error(`“${name}” in the zip is damaged.`);
      return out;
    } });
  }
  return list;
};
export const zip = async files => {
  const enc = new TextEncoder(), parts = [], dir = []; let at = 0;
  const head = (n, set) => { const v = new DataView(new ArrayBuffer(n)); set(v); return new Uint8Array(v.buffer); };
  for (const { name, data } of files) {
    const nm = enc.encode(name), crc = crc32(data), body = await pump(data, new CompressionStream('deflate-raw'), Infinity);
    // Flag 0x800 marks names as UTF-8. The date is fixed at 1 January 1980, the earliest a zip can hold.
    const common = (v, o) => { v.setUint16(o, 20, true); v.setUint16(o + 2, 0x800, true); v.setUint16(o + 4, 8, true); v.setUint16(o + 8, 33, true); v.setUint32(o + 10, crc, true); v.setUint32(o + 14, body.length, true); v.setUint32(o + 18, data.length, true); v.setUint16(o + 22, nm.length, true); };
    const start = at;
    parts.push(head(30, v => { v.setUint32(0, 0x04034b50, true); common(v, 4); }), nm, body);
    at += 30 + nm.length + body.length;
    dir.push(head(46, v => { v.setUint32(0, 0x02014b50, true); v.setUint16(4, 20, true); common(v, 6); v.setUint32(42, start, true); }), nm);
  }
  const size = dir.reduce((n, p) => n + p.length, 0);
  if (files.length > 65534 || at + size > 4e9) throw new Error('That is too much for one zip file.');
  const end = head(22, v => { v.setUint32(0, 0x06054b50, true); v.setUint16(8, files.length, true); v.setUint16(10, files.length, true); v.setUint32(12, size, true); v.setUint32(16, at, true); });
  return new Uint8Array(await new Blob([...parts, ...dir, end]).arrayBuffer());
};

// Opens zips and gz files, including ones inside each other, and returns the plain files with any that couldn't be read.
export const unpack = async (name, bytes, depth = 0) => {
  if (depth > 3) return [{ name, error: 'It has too many files packed inside each other.' }];
  try {
    if (isGzip(bytes)) return await unpack(name.replace(/\.gz$/i, ''), await gunzip(bytes), depth + 1);
    if (isZip(bytes)) {
      const out = [];
      for (const f of unzip(bytes)) {
        if (/(^|\/)(__MACOSX\/|\.)/.test(f.name)) continue;
        try { out.push(...await unpack(f.name, await f.read(), depth + 1)); } catch (e) { out.push({ name: f.name, error: e.message }); }
      }
      return out.length ? out : [{ name, error: 'The zip is empty.' }];
    }
  } catch (e) { return [{ name, error: e.message }]; }
  return [bytes.length ? { name, bytes } : { name, error: 'The file is empty.' }];
};

// One CSV cell. A spreadsheet can run a cell that starts with = + - or @ as a formula, so text cells like that get a leading apostrophe.
export const risky = s => /^[=+\-@\t\r]/.test(s) && !/^[+-]?\d+([.,]\d+)?$/.test(s);
export const toCsv = (rows, sep = ',') => '\ufeff' + rows.map(r => r.map(v => {
  const s = risky(String(v)) ? `'${v}` : String(v);
  return s.includes(sep) || /["\r\n]|^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}).join(sep)).join('\r\n') + '\r\n';
