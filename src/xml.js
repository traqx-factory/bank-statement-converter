// A small, strict XML reader. Damaged or cut-off files are refused, never half read.
const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
export const unescape = s => s.includes('&') ? s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (all, k) => {
  if (k[0] !== '#') return NAMED[k] ?? all;
  const n = /^#x/i.test(k) ? parseInt(k.slice(2), 16) : Number(k.slice(1));
  return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : all;
}) : s;
const local = n => n.slice(n.indexOf(':') + 1);
const damaged = why => new Error(`The XML is damaged or incomplete (${why}).`);

// Calls open(name, attributes, start), text(string) and close(name, end) in order. Names have any prefix removed;
// start and end are positions in the original text.
export const walk = (s, { open = () => {}, text = () => {}, close = () => {} }) => {
  const stack = [];
  let i = s.charCodeAt(0) === 0xfeff ? 1 : 0, rooted = false;
  while (i < s.length) {
    const lt = s.indexOf('<', i);
    const t = s.slice(i, lt < 0 ? s.length : lt);
    if (t) {
      if (stack.length) text(unescape(t.includes('\r') ? t.replace(/\r\n?/g, '\n') : t));
      else if (t.trim()) throw damaged('text outside the document');
    }
    if (lt < 0) break;
    if (s.startsWith('<!--', lt)) {
      const e = s.indexOf('-->', lt + 4); if (e < 0) throw damaged('unfinished comment');
      i = e + 3; continue;
    }
    if (s.startsWith('<![CDATA[', lt)) {
      const e = s.indexOf(']]>', lt + 9); if (e < 0 || !stack.length) throw damaged('unfinished text block');
      text(s.slice(lt + 9, e)); i = e + 3; continue;
    }
    if (s[lt + 1] === '?') {
      const e = s.indexOf('?>', lt); if (e < 0) throw damaged('unfinished instruction');
      i = e + 2; continue;
    }
    if (s[lt + 1] === '!') {
      const e = s.indexOf('>', lt), b = s.indexOf('[', lt);
      if (e < 0 || (b > 0 && b < e)) throw new Error('This XML defines its own shortcuts, which this tool doesn’t accept.');
      i = e + 1; continue;
    }
    // Find the end of the tag, ignoring any > inside a quoted value.
    let e = s.indexOf('>', lt), q = '';
    if (e < 0) e = s.length;
    else if ((s.slice(lt, e).split('"').length & 1) === 0 || s.slice(lt, e).includes("'")) for (e = lt + 1; e < s.length; e++) {
      const c = s[e];
      if (q) { if (c === q) q = ''; } else if (c === '"' || c === "'") q = c; else if (c === '>') break;
    }
    if (e >= s.length) throw damaged('the file ends inside a tag');
    i = e + 1;
    if (s[lt + 1] === '/') {
      const raw = s.slice(lt + 2, e).trim();
      if (stack.pop() !== raw) throw damaged(`unexpected </${raw.slice(0, 40)}>`);
      close(local(raw), i); continue;
    }
    const empty = s[e - 1] === '/', tag = s.slice(lt + 1, empty ? e - 1 : e);
    const m = /^[^\s/<>=]+/.exec(tag);
    if (!m) throw damaged('a tag has no name');
    if (!stack.length) { if (rooted) throw damaged('more than one document in the file'); rooted = true; }
    const raw = m[0], attrs = {};
    if (tag.length > raw.length) for (const a of tag.slice(raw.length).matchAll(/([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attrs[a[1]] = unescape(a[2] ?? a[3]);
    open(local(raw), attrs, lt);
    if (empty) close(local(raw), i); else stack.push(raw);
  }
  if (stack.length) throw damaged(`<${stack.at(-1).slice(0, 40)}> is never closed`);
  if (!rooted) throw damaged('it has no content');
};

export class Node {
  constructor(name, attrs) { this.name = name; this.attrs = attrs; this.kids = []; this.own = ''; }
  all(name) { return this.kids.filter(k => k.name === name); }
  // First match along a path such as 'Acct/Id/IBAN'.
  at(path) {
    let n = this;
    for (const p of path.split('/')) if (!(n = n.kids.find(k => k.name === p))) return undefined;
    return n;
  }
  text(path) { return (path ? this.at(path)?.own : this.own)?.trim() ?? ''; }
}
export const tree = s => {
  let root; const stack = [];
  walk(s, {
    open: (name, attrs) => { const n = new Node(name, attrs); if (stack.length) stack.at(-1).kids.push(n); else root = n; stack.push(n); },
    text: t => { stack.at(-1).own += t; },
    close: () => { stack.pop(); },
  });
  return root;
};
