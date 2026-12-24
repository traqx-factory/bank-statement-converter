// Reads MT940, MT942, CAMT.052, .053 and .054 bank files. Amounts are whole numbers of 1/100000, so nothing is ever rounded.
import { tree } from './xml.js';
import { decode, decodeXml, toCsv } from './files.js';

const UNIT = 100000n;
export const amount = s => {
  const m = /^(\d+)(?:[.,](\d*))?$/.exec(s.trim());
  if (!m) return null;
  const f = (m[2] ?? '').replace(/0+$/, '');
  return f.length > 5 ? null : BigInt(m[1]) * UNIT + BigInt(f.padEnd(5, '0'));
};
const PLACES = { JPY: 0, KRW: 0, VND: 0, CLP: 0, ISK: 0, XOF: 0, XAF: 0, UGX: 0, PYG: 0, BHD: 3, KWD: 3, OMR: 3, JOD: 3, TND: 3, IQD: 3, LYD: 3 };
export const show = (n, currency, point = '.') => {
  const a = n < 0n ? -n : n;
  let f = (a % UNIT).toString().padStart(5, '0').replace(/0+$/, '').padEnd(PLACES[currency] ?? 2, '0');
  return (n < 0n ? '-' : '') + a / UNIT + (f ? point + f : '');
};
const real = (y, m, d) => { const t = new Date(Date.UTC(y, m - 1, d)); return t.getUTCMonth() === m - 1 && t.getUTCDate() === d; };
const iso = (y, m, d) => [String(y).padStart(4, '0'), String(m).padStart(2, '0'), String(d).padStart(2, '0')].join('-');
const tidy = s => s.replace(/\s+/g, ' ').trim();
const blank = (file, format) => ({ file, format, account: '', number: '', currency: '', open: null, close: null, entries: [], problems: [], notes: [], pending: 0 });

// ---------- MT940 and MT942 ----------
const mtDate = s => { const y = Number(s.slice(0, 2)); return [y < 80 ? 2000 + y : 1900 + y, Number(s.slice(2, 4)), Number(s.slice(4, 6))]; };
// Some banks leave out the comma on whole amounts. That's only safe to read when a letter comes straight after.
const WHOLE = '\\d+(?=[A-Z])';
const AMT = '\\d+,\\d*|,\\d+|\\d+\\.\\d{2}(?!\\d)';
const LINE = new RegExp(`^(\\d{6})(\\d{4}| {4})? *(RC|RD|C|D)([A-Z])?(${AMT}|${WHOLE})(?![\\d.,])(.*)$`);
const BAL = new RegExp(`^([CD])(\\d{6})([A-Z]{3})? *(${AMT})\\s*$`);
const fix = s => amount(s.startsWith(',') ? '0' + s : s);

const balance = (st, raw, what) => {
  const m = BAL.exec(raw.trim());
  if (!m) { st.problems.push(`The ${what} balance couldn’t be read: ${raw.trim().slice(0, 40)}`); return null; }
  const n = fix(m[4]);
  if (n === null) { st.problems.push(`The ${what} balance couldn’t be read: ${raw.trim().slice(0, 40)}`); return null; }
  return { amount: m[1] === 'D' ? -n : n, date: iso(...mtDate(m[2])), currency: m[3] ?? '' };
};
// Full-width lines were cut mid-word by the bank, so they join directly. Shorter ones get a space.
const join = (parts, width) => tidy(parts.reduce((s, p, i) => s + (i && parts[i - 1].length < width ? ' ' : '') + p, ''));

export const mtDetails = lines => {
  const flat = lines.join(''), full = join(lines, 65), g = /^(\d{3})([^A-Za-z0-9\s])\d\d/.exec(flat);
  if (g) {
    const f = {}; let last;
    for (const part of flat.slice(3).split(g[2]).slice(1)) {
      const m = /^(0[0]|10|2\d|3[0-4]|6[0-3])([\s\S]*)$/.exec(part);
      if (m && !(m[1] in f)) f[last = m[1]] = m[2]; else if (last) f[last] += g[2] + part;
    }
    const get = (...ks) => join(ks.filter(k => k in f).map(k => f[k]), 27);
    const range = (a, n) => Array.from({ length: n }, (_, i) => String(a + i));
    return { name: get('32', '33'), iban: get('31'), text: get(...range(20, 10), ...range(60, 4)) || get('00'), full };
  }
  if (/^\/[A-Z]{3,4}\//.test(flat)) {
    const f = {}, re = /\/(TRTP|TRCD|CSID|NAME|MARF|REMI|IBAN|BIC|EREF|PREF|ORDP|BENM|ULTD|ULTB|ULTC|ISDT|PURP|CNTP|SVCL|RTRN|CREF|ADDR|ID)\//g;
    const hits = [...flat.matchAll(re)];
    // Codes can share a slash (/BENM//NAME/), and a value runs up to the next code.
    hits.forEach((h, i) => { f[h[1]] ??= tidy(flat.slice(h.index + h[0].length, hits[i + 1]?.index)); });
    const c = f.CNTP?.split('/') ?? [];
    const remi = (f.REMI ?? '').replace(/^USTD\/\//, '').replace(/^STRD\/(CUR\/)?/, '').replace(/\/+$/, '');
    return { name: f.NAME || c[2] || '', iban: f.IBAN || c[0] || '', text: remi || full, full };
  }
  return { name: '', iban: '', text: full, full };
};

export const readMt = (text, file = '') => {
  const lines = text.replace(/^\ufeff/, '').split(/\r\n|\r|\n/);
  const out = []; let st = null, last = '', entry = null, ended = true, info = [];
  const start = () => { st = blank(file, 'MT940'); st.said = {}; out.push(st); last = ''; entry = null; };
  // Text such as a time can wrap so that a line looks like a tag (":26:37"). Header tags only count where a header belongs.
  const tagOf = (l, i) => {
    const m = /^\s?:(\d\d[A-Z]?|NS):(.*)$/.exec(l);
    if (!m) return null;
    const [, t, v] = m, inText = last === '86' && !ended;
    if (t === '20') { if (inText && !st?.close && !/^\s?:(21|25P?|28C?):/.test(lines[i + 1] ?? '')) return null; return [t, v]; }
    if (/^(21|25P?|28C?|13D?|34F|90[CD])$/.test(t)) return inText ? null : [t, v];
    if (/^(60[FM]|62[FM]|61|64|65|86|NS)$/.test(t)) return [t, v];
    return null;
  };
  lines.forEach((l, i) => {
    if (/^-(\}.*|X+|\s*)$/.test(l)) { ended = true; return; }
    const inner = /^\{.*\{4:(.*)$/.exec(l) ?? /^\{4:(.*)$/.exec(l);
    if (inner) { ended = true; if (!inner[1]) return; l = inner[1]; }
    const hit = tagOf(l, i);
    if (!hit) {
      if (!st || ended || !l.trim()) return;
      if (last === '61') { if (entry.bad) { entry.bad += l; } else entry.extra.push(l); }
      else if (last === '86') (entry && !st.close ? entry.lines : info).push(l);
      return;
    }
    const [tag, v] = hit; ended = false;
    if (tag === '20' || (tag === '60F' && (!st || st.close))) { if (!st || last !== '' || st.entries.length) start(); }
    if (!st) start();
    if (tag === '25' || tag === '25P') st.account = v.trim();
    else if (tag === '28C' || tag === '28') st.number = v.trim();
    else if (tag === '34F') { st.format = 'MT942'; st.currency ||= v.slice(0, 3); }
    else if (tag === '90C' || tag === '90D') { st.format = 'MT942'; const m = new RegExp(`^(\\d+)([A-Z]{3})(${AMT})\\s*$`).exec(v); if (m) { st.currency ||= m[2]; st.said[tag[2]] = { n: Number(m[1]), sum: fix(m[3]) }; } }
    else if (tag[0] === '6' && tag[1] === '0') { if (st.open) st.problems.push('It has more than one opening balance.'); st.open = balance(st, v, 'opening'); }
    else if (tag[0] === '6' && tag[1] === '2') { if (st.close) st.problems.push('It has more than one closing balance.'); st.close = balance(st, v, 'closing'); }
    else if (tag === '61') { if (st.close) st.problems.push('A transaction comes after the closing balance.'); entry = { extra: [], lines: [], raw: v, at: i + 1 }; if (!LINE.test(v)) entry.bad = v; st.entries.push(entry); }
    else if (tag === '86') (entry && !st.close ? entry.lines : info).push(v);
    last = tag;
  });
  for (const s of out) {
    s.currency = s.open?.currency || s.close?.currency || s.currency;
    if (s.open?.currency && s.close?.currency && s.open.currency !== s.close.currency) s.problems.push('The opening and closing balances are in different currencies.');
    s.entries = s.entries.flatMap(e => {
      // Some files break the transaction line in two, so a joined version gets one try.
      const m = LINE.exec(e.bad ?? e.raw), n = m && fix(m[5]);
      if (!m || n === null) { s.problems.push(`Line ${e.at} of the file couldn’t be read as a transaction: ${e.raw.slice(0, 50)}`); return []; }
      const [y, mo, d] = mtDate(m[1]);
      if (!real(y, mo, d)) s.notes.push(`Line ${e.at} has a date that doesn’t exist (${iso(y, mo, d)}). It’s copied as it is.`);
      if (!/[.,]/.test(m[5])) s.notes.push(`Line ${e.at} gives its amount as ${m[5]} with no decimal comma. It’s read as a whole number.`);
      let booked = '';
      if (m[2]?.trim()) {
        const bm = Number(m[2].slice(0, 2)), bd = Number(m[2].slice(2));
        const by = bm > 12 ? y : bm - mo > 6 ? y - 1 : mo - bm > 6 ? y + 1 : y;
        booked = iso(by, bm, bd);
        if (!real(by, bm, bd)) s.notes.push(`Line ${e.at} has a booking date that doesn’t exist (${booked}). It’s copied as it is, so correct it in the CSV.`);
      }
      // RC takes back an earlier credit, so money goes out. RD takes back a debit, so money comes in.
      const sign = m[3] === 'C' || m[3] === 'RD' ? 1n : -1n;
      const type = m[6].slice(0, 4).trim(), [ref, ...bank] = m[6].slice(4).split('//');
      const x = mtDetails(e.lines.length ? e.lines : e.extra), extra = join(e.extra, 34);
      return [{ booked, value: iso(y, mo, d), amount: sign * n, currency: s.currency, name: x.name, iban: x.iban, text: x.text, full: e.lines.length && extra ? `${x.full} | ${extra}` : x.full,
        ref: ref.trim() === 'NONREF' ? '' : ref.trim(), bankRef: bank.join('//').trim(), type, reversal: m[3][0] === 'R' }];
    });
    for (const [k, word, plus] of [['C', 'in', true], ['D', 'out', false]]) {
      const said = s.said?.[k]; if (!said) continue;
      const es = s.entries.filter(e => e.amount >= 0n === plus), sum = es.reduce((a, e) => a + e.amount, 0n);
      if (said.n !== es.length || said.sum !== (plus ? sum : -sum)) s.problems.push(`The bank’s own summary doesn’t match the money ${word}: it says ${said.n} for ${show(said.sum, s.currency)}, and we read ${es.length} for ${show(plus ? sum : -sum, s.currency)}.`);
    }
    delete s.said;
  }
  return out.filter(s => s.entries.length || s.open || s.close || s.problems.length);
};

// ---------- CAMT ----------
const dayText = n => n ? n.text('Dt') || n.text('DtTm') || n.text() : '';
const day = n => /^(\d{4}-\d\d-\d\d)/.exec(dayText(n))?.[1] ?? '';
const camtAmt = (n, st, what) => {
  const a = n && /^\d+(\.\d*)?$|^\.\d+$/.test(n.text()) ? amount(n.text().replace(/^\./, '0.')) : null;
  if (a === null) st.problems.push(`The amount of ${what} couldn’t be read: ${n ? n.text().slice(0, 30) : 'missing'}`);
  return a;
};
const signOf = (n, st, what) => {
  const s = n.text('CdtDbtInd');
  if (s !== 'CRDT' && s !== 'DBIT') { st.problems.push(`It isn’t clear whether ${what} is money in or out.`); return null; }
  return s === 'CRDT' ? 1n : -1n;
};
const idOf = a => a?.text('Id/IBAN') || a?.text('Id/Othr/Id') || a?.text('Id/PrtryAcct/Id') || a?.text('Id/BBAN') || '';
const partyOf = p => p?.text('Nm') || p?.text('Pty/Nm') || p?.text('Agt/FinInstnId/Nm') || '';
const details = (tx, incoming) => {
  const p = tx.at('RltdPties'), r = tx.at('RmtInf'), rows = (r?.all('Ustrd') ?? []).map(u => u.text());
  for (const s of r?.all('Strd') ?? []) for (const t of [s.text('CdtrRefInf/Ref'), ...s.all('AddtlRmtInf').map(a => a.text())]) if (t) rows.push(t);
  const [who, acct, ult] = incoming ? ['Dbtr', 'DbtrAcct', 'UltmtDbtr'] : ['Cdtr', 'CdtrAcct', 'UltmtCdtr'];
  const e2e = tx.text('Refs/EndToEndId');
  return { name: partyOf(p?.at(who)) || partyOf(p?.at(ult)), iban: idOf(p?.at(acct)), text: tidy(rows.join(' ')), info: tidy(tx.text('AddtlTxInf')),
    ref: /^NOTPROVIDED$/i.test(e2e) ? '' : e2e || tx.text('Refs/InstrId'), bankRef: tx.text('Refs/AcctSvcrRef') || tx.text('Refs/TxId') };
};
const code = n => { const c = n?.at('BkTxCd'); return c ? [c.text('Domn/Cd'), c.text('Domn/Fmly/Cd'), c.text('Domn/Fmly/SubFmlyCd')].filter(Boolean).join('-') || c.text('Prtry/Cd') : ''; };

export const readCamt = (text, file = '') => {
  const root = tree(text), msg = root.name === 'Document' ? root.kids[0] : root;
  const kind = { BkToCstmrStmt: ['Stmt', 'CAMT.053'], BkToCstmrAcctRpt: ['Rpt', 'CAMT.052'], BkToCstmrDbtCdtNtfctn: ['Ntfctn', 'CAMT.054'] }[msg?.name];
  if (!kind) throw new Error(/^(CstmrCdtTrfInitn|CstmrDrctDbtInitn|CstmrPmtStsRpt)$/.test(msg?.name) ? 'This is a payment instruction or status file, not a bank statement.' : 'This XML file isn’t a CAMT bank statement.');
  return msg.all(kind[0]).map(n => {
    const st = blank(file, kind[1]), acct = n.at('Acct');
    st.account = idOf(acct); st.number = n.text('ElctrncSeqNb') || n.text('LglSeqNb') || n.text('Id'); st.id = n.text('Id');
    const bals = n.all('Bal').map(b => ({ code: b.text('Tp/CdOrPrtry/Cd') || b.text('Cd'), b }));
    const pick = (what, want) => {
      for (const [c, which] of want) {
        const found = bals.filter(x => x.code === c); if (!found.length) continue;
        if (found.length > 1 && !which) { st.problems.push(`It has more than one ${what} balance.`); return null; }
        const b = found.at(which === 'last' ? -1 : 0).b, a = camtAmt(b.at('Amt'), st, `the ${what} balance`), s = signOf(b, st, `the ${what} balance`);
        return a === null || s === null ? null : { amount: s * a, date: day(b.at('Dt')), currency: b.at('Amt').attrs.Ccy ?? '' };
      }
      return null;
    };
    // A statement split over several files uses interim balances at the joins.
    const interim = bals.filter(x => x.code === 'ITBD').length, split = !!n.at('StmtPgntn') || interim > 0;
    st.open = pick('opening', [['OPBD'], ['PRCD'], ...(split && interim ? [['ITBD', 'first']] : [])]);
    const usedFirst = st.open && !bals.some(x => x.code === 'OPBD' || x.code === 'PRCD');
    st.close = pick('closing', [['CLBD'], ...(split && interim > (usedFirst ? 1 : 0) ? [['ITBD', 'last']] : [])]);
    st.currency = acct?.text('Ccy') || st.open?.currency || st.close?.currency || n.at('Ntry/Amt')?.attrs.Ccy || '';
    let used = 0, undated = 0;
    n.all('Ntry').forEach((e, i) => {
      const what = `transaction ${i + 1}`, sts = (e.text('Sts/Cd') || e.text('Sts/Prtry') || e.text('Sts')).toUpperCase();
      // Only booked entries are part of the balance.
      if (sts && sts !== 'BOOK') { st.pending++; return; }
      used++;
      const a = camtAmt(e.at('Amt'), st, what), s = signOf(e, st, what);
      if (a === null || s === null) return;
      const ccy = e.at('Amt').attrs.Ccy || st.currency, reversal = /^(true|1)$/.test(e.text('RvslInd'));
      // The direction already allows for a reversal, but the two parties are still those of the first payment.
      const incoming = (s > 0n) !== reversal, txs = e.all('NtryDtls').flatMap(d => d.all('TxDtls')), info = tidy(e.text('AddtlNtryInf'));
      for (const [k, word] of [['BookgDt', 'booking'], ['ValDt', 'value']]) {
        const d = day(e.at(k)), raw = dayText(e.at(k));
        if (raw && !d) st.notes.push(`Transaction ${i + 1} has a ${word} date that can’t be read (${raw.slice(0, 20)}), so it’s left out. Add it to the CSV.`);
        if (d && !real(...d.split('-').map(Number))) st.notes.push(`Transaction ${i + 1} has a ${word} date that doesn’t exist (${d}). It’s copied as it is, so correct it in the CSV.`);
      }
      if (!day(e.at('BookgDt')) && !day(e.at('ValDt'))) undated++;
      const base = { booked: day(e.at('BookgDt')), value: day(e.at('ValDt')), currency: ccy, type: code(e), reversal };
      const one = txs.length === 1 ? details(txs[0], incoming) : null;
      const row = { ...base, amount: s * a, name: one?.name ?? '', iban: one?.iban ?? '', text: one?.text || info || one?.info || (txs.length > 1 ? `${txs.length} payments in one entry` : ''),
        full: [...new Set([one?.text, one?.info, info].filter(Boolean))].join(' | '), ref: one?.ref || (e.text('NtryRef') === 'NOTPROVIDED' ? '' : e.text('NtryRef')), bankRef: e.text('AcctSvcrRef') || one?.bankRef || '' };
      if (txs.length > 1) {
        const parts = txs.map(t => {
          const m = t.at('Amt') ?? t.at('AmtDtls/TxAmt/Amt'), v = m && (m.attrs.Ccy || ccy) === ccy && /^\d+(\.\d*)?$/.test(m.text()) ? amount(m.text()) : null;
          const c = t.text('CdtDbtInd'), d = details(t, incoming);
          return v === null ? null : { ...base, amount: (c === 'CRDT' ? 1n : c === 'DBIT' ? -1n : s) * v, name: d.name, iban: d.iban, text: d.text || d.info || info, full: [...new Set([d.text, d.info, info].filter(Boolean))].join(' | '), ref: d.ref, bankRef: d.bankRef || row.bankRef };
        });
        row.batch = txs.length;
        // The payments inside are only offered when they add up to the entry exactly.
        if (parts.every(Boolean) && parts.reduce((x, p) => x + p.amount, 0n) === row.amount) row.parts = parts;
      }
      st.entries.push(row);
    });
    if (new Set([st.currency, st.open?.currency, st.close?.currency, ...st.entries.map(e => e.currency)].filter(Boolean)).size > 1) st.problems.push('It mixes currencies, so its total can’t be checked.');
    for (const [k, word, plus] of [['TtlCdtNtries', 'in', true], ['TtlDbtNtries', 'out', false]]) {
      const t = n.at('TxsSummry/' + k), sum = t && amount(t.text('Sum') || 'x'); if (sum === null || sum === undefined) continue;
      const got = st.entries.filter(e => e.amount >= 0n === plus).reduce((x, e) => x + e.amount, 0n), g = plus ? got : -got;
      if (sum !== g) st.notes.push(`The file’s own summary says ${show(sum, st.currency)} of money ${word}, and its transactions add up to ${show(g, st.currency)}.`);
    }
    if (undated) st.notes.push(`${undated} ${undated === 1 ? 'transaction has' : 'transactions have'} no date we can read, so the Date column is empty there.`);
    st.used = used;
    return st;
  });
};

// ---------- Both ----------
let files = 0;
export const readFile = (name, bytes) => { const got = readAny(name, bytes), src = { id: ++files }; for (const s of got) s.src = src; return got; };
const readAny = (name, bytes) => {
  const start = decode(bytes.subarray(0, 4000)).text.replace(/^\ufeff/, '').trimStart();
  if (start.startsWith('<')) {
    if (/<OFX>/i.test(start)) throw new Error('This is an OFX file. Most accounts software can import it as it is.');
    if (/<!doctype html|<html/i.test(start)) throw new Error('This is a web page, not a bank file.');
    const got = readCamt(decodeXml(bytes), name);
    if (!got.length) throw new Error('There are no statements in this file.');
    return got;
  }
  if (start.startsWith('%PDF')) throw new Error('This is a PDF. Ask your bank for the MT940 or CAMT.053 version.');
  if (/^OFXHEADER/.test(start)) throw new Error('This is an OFX file. Most accounts software can import it as it is.');
  const { text, encoding } = decode(bytes);
  const got = /^\s?(\{.*)?:(20|25P?|28C?|60[FM]|61):/m.test(text) ? readMt(text, name) : [];
  if (!got.length) throw new Error('This isn’t an MT940 or CAMT bank file. Look for “MT940”, “SWIFT” or “CAMT.053” in your bank’s download options.');
  if (encoding === 'windows-1252') got[0].notes.push('The file doesn’t say how accented letters are stored, so check names with accents.');
  return got;
};
const flat = (k, v) => typeof v === 'bigint' ? String(v) : v;
const same = s => JSON.stringify([s.account, s.number, s.open, s.close, s.entries], flat);

// The same transactions can be added twice in ways that aren't exact copies: in two formats, or as daily files and a whole month.
// Returns a line for each likely pair. A person decides, because two accounts can look alike.
const DAY = 86400000;
const span = (es, date) => { const d = es.flatMap(date).map(x => Date.parse(x)).filter(x => !Number.isNaN(x)); return d.length ? [d.reduce((a, b) => Math.min(a, b)), d.reduce((a, b) => Math.max(a, b))] : null; };
// Two formats can give different dates for one payment, so those get some slack. Statements in one format must share a day,
// or an account that is emptied daily, or a fixed rent paid in and out each month, would look like a copy.
const near = (a, b) => { const both = e => [e.booked, e.value], x = span(a.entries, both), y = span(b.entries, both), slack = a.format === b.format ? 0 : 5 * DAY; return !x || !y || (x[0] - y[1] <= slack && y[0] - x[1] <= slack); };
const BY = [e => e.value || e.booked, e => e.booked || e.value];
// How many of the smaller side's transactions, on the days both cover, are also in the other. The same date and amount is a match.
const shared = (a, b) => {
  let best = 0;
  for (const date of BY) for (const split of [false, true]) {
    const all = [a, b].map(u => split ? u.entries.flatMap(e => e.parts ?? [e]) : u.entries), [x, y] = all.map(es => span(es, date));
    if (!x || !y) continue;
    const from = Math.max(x[0], y[0]), to = Math.min(x[1], y[1]);
    if (from > to) continue;
    const [p, q] = all.map(es => es.filter(e => { const t = Date.parse(date(e)); return t >= from && t <= to; })), left = new Map(); let hits = 0;
    for (const e of p) { const k = `${date(e)}|${e.amount}`; left.set(k, (left.get(k) ?? 0) + 1); }
    for (const e of q) { const k = `${date(e)}|${e.amount}`, n = left.get(k); if (n) { hits++; left.set(k, n - 1); } }
    if (hits > best && hits >= 0.8 * Math.min(p.length, q.length)) best = hits;
  }
  return best;
};
// A file without balances may not say its currency, so a blank one could be any.
const money = (a, b) => !a.currency || !b.currency || a.currency === b.currency;
const title = s => `statement ${s.number || '(no number)'}${s.account ? ` for ${s.account}` : ''} in ${s.file}`;
const twins = statements => {
  const out = [], told = new Set(), groups = new Map(), units = new Map();
  for (const s of statements) {
    const u = [s.src, s.account, s.currency].map(x => typeof x === 'object' ? x.id : x).join('|');
    if (!units.has(u)) units.set(u, { id: u, file: s.file, account: s.account, currency: s.currency, entries: [] });
    s.unit = units.get(u); for (const e of s.entries) s.unit.entries.push(e);
  }
  const pair = (a, b) => a.id < b.id ? `${a.id}\n${b.id}` : `${b.id}\n${a.id}`;
  for (const s of statements) if (s.open && s.close && s.entries.length) {
    const k = [s.open.amount, s.close.amount, s.in, s.out].join('|'), g = groups.get(k) ?? [], p = g.find(x => money(x, s) && near(x, s));
    if (p) { out.push(`${title(p)} and ${title(s)} have the same opening balance, closing balance and totals.`); told.add(pair(p.unit, s.unit)); }
    g.push(s); groups.set(k, g);
  }
  // Each file against all the others, biggest first. Many small daily files can together match one month.
  const list = [...units.values()].filter(u => u.entries.length).sort((a, b) => b.entries.length - a.entries.length);
  for (const u of list) {
    const others = []; let n = 0;
    for (const v of list) if (v !== u && money(u, v) && !told.has(pair(u, v))) { const hits = shared(u, v); if (hits) { others.push(v); n += hits; } }
    if (n < 3) continue;
    for (const v of others) told.add(pair(u, v));
    const name = x => x.file + (x.account ? ` (${x.account})` : '');
    out.push(`${n} transactions in ${name(u)} have the same date and amount as ones in ${name(others[0])}${others.length > 1 ? ` and ${others.length - 1} more` : ''}.`);
  }
  for (const s of statements) delete s.unit;
  return out.map(t => t[0].toUpperCase() + t.slice(1));
};

// Checks every statement: opening balance plus transactions must equal the closing balance.
export const check = all => {
  const seen = new Set(), statements = [], notes = [];
  for (const s of all) {
    const key = same(s);
    if (seen.has(key) && s.entries.length) { notes.push(`Statement ${s.number || '(no number)'} for ${s.account || 'the account'} was there twice. The second copy (in ${s.file}) is left out.`); continue; }
    seen.add(key);
    s.in = s.entries.reduce((a, e) => e.amount > 0n ? a + e.amount : a, 0n);
    s.out = s.entries.reduce((a, e) => e.amount < 0n ? a + e.amount : a, 0n);
    s.gap = s.open && s.close ? s.open.amount + s.in + s.out - s.close.amount : null;
    s.result = s.problems.length || (s.gap !== null && s.gap !== 0n) ? 'bad' : s.gap === null ? 'unchecked' : 'ok';
    statements.push(s);
  }
  const prev = {}, owner = new Map(); let doubles = 0;
  for (const s of statements) {
    const k = `${s.account}|${s.currency}`, p = prev[k];
    if (s.open && p?.close && p.close.amount !== s.open.amount) notes.push(`Statement ${s.number || '?'} for ${s.account} opens at ${show(s.open.amount, s.currency)}, but the one before it closed at ${show(p.close.amount, s.currency)}. One may be missing or out of order.`);
    prev[k] = s;
    for (const e of s.entries) if (e.bankRef) {
      const id = [k, e.bankRef, e.amount, e.value, e.full].join('|');
      if (owner.has(id) && owner.get(id) !== s) doubles++; else owner.set(id, s);
    }
  }
  const twice = twins(statements);
  if (doubles) twice.push(`${doubles} ${doubles === 1 ? 'transaction appears' : 'transactions appear'} in more than one statement. They’re all in the CSV.`);
  if (new Set(statements.map(s => /53|940/.test(s.format))).size > 1) notes.push('You added full statements and interim reports. The same transaction can be in both.');
  return { statements, notes, twice };
};

const dated = (d, f) => { const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(d); return !m || f === 'iso' ? d : f === 'uk' ? `${m[3]}/${m[2]}/${m[1]}` : `${m[2]}/${m[3]}/${m[1]}`; };
// The rows for the CSV. The header comes first.
export const rows = (statements, { dates = 'iso', split = false, comma = false, parts = false } = {}) => {
  const n = (v, c) => show(v, c, comma ? ',' : '.');
  return [['Date', 'Value date', ...(split ? ['Money in', 'Money out'] : ['Amount']), 'Currency', 'Name', 'Description', 'Reference', 'Their account', 'Bank reference', 'Type', 'Reversal', 'Full details', 'Your account', 'Statement'],
    ...statements.flatMap(s => s.entries.flatMap(e => parts && e.parts ? e.parts : [e]).map(e => [
      dated(e.booked || e.value, dates), dated(e.value, dates), ...(split ? [e.amount >= 0n ? n(e.amount, e.currency) : '', e.amount < 0n ? n(-e.amount, e.currency) : ''] : [n(e.amount, e.currency)]),
      e.currency, e.name, e.text, e.ref, e.iban, e.bankRef, e.type, e.reversal ? 'yes' : '', e.full, s.account, s.number]))];
};
export const csv = (statements, o = {}) => toCsv(rows(statements, o), o.comma ? ';' : ',');
