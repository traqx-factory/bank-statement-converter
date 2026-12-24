// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as bank from '../src/bank.js';
import { toCsv, decode } from '../src/files.js';
import { tree } from '../src/xml.js';

const enc = s => new TextEncoder().encode(s);
const sample = n => new Uint8Array(readFileSync(new URL('../samples/' + n, import.meta.url)));
const mt = (...l) => bank.check(bank.readFile('t.sta', enc(l.join('\r\n'))));
const HEAD = [':20:X', ':25:ACC1', ':28C:1/1', ':60F:C261201EUR100,00'];
const bal = (c, a, x = 'CRDT', ccy = 'EUR') => `<Bal><Tp><CdOrPrtry><Cd>${c}</Cd></CdOrPrtry></Tp><Amt Ccy="${ccy}">${a}</Amt><CdtDbtInd>${x}</CdtDbtInd><Dt><Dt>2026-12-01</Dt></Dt></Bal>`;
const nt = (a, x, rest = '<Sts>BOOK</Sts>', ccy = 'EUR') => `<Ntry><Amt Ccy="${ccy}">${a}</Amt><CdtDbtInd>${x}</CdtDbtInd>${rest}</Ntry>`;
const camt = (...b) => bank.check(bank.readFile('t.xml', enc(`<?xml version="1.0"?><n:Document xmlns:n="x"><n:BkToCstmrStmt><n:Stmt><n:Id>1</n:Id>${b.join('').replace(/<(\/?)/g, '<$1n:')}</n:Stmt></n:BkToCstmrStmt></n:Document>`))).statements[0];
test('samples add up', () => {
  for (const n of ['sample-mt940.sta', 'sample-camt053.xml']) assert.ok(bank.check(bank.readFile(n, sample(n))).statements.every(s => s.result === 'ok'), n);
});
test('MT940: signs, reversals, funds letter, missing comma and blank booking date', () => {
  const { statements: [s] } = mt(...HEAD, ':61:2612010102C10,NTRFA', ':61:261201D5,5NTRFB', ':61:2612011201RC2,NTRFC', ':61:2612011201RDR1,NTRFD', ':61:261201    CN,25NTRFE', ':61:2612011201C500NTRFF', ':62F:C261201EUR603,75');
  assert.deepEqual(s.entries.map(e => bank.show(e.amount, 'EUR')), ['10.00', '-5.50', '-2.00', '1.00', '0.25', '500.00']);
  assert.equal(s.result, 'ok');
  assert.equal(s.entries[0].booked, '2027-01-02', 'the booking date crosses the year end');
  assert.equal(s.notes.length, 1, 'the missing comma is mentioned');
});
test('MT940: one penny out is caught, with the difference', () => {
  const { statements: [s] } = mt(...HEAD, ':61:2612011201C10,NTRFA', ':62F:C261201EUR110,01');
  assert.equal(s.result, 'bad'); assert.equal(bank.show(s.gap, 'EUR'), '-0.01');
});
test('MT940: an unreadable line or balance is never dropped quietly', () => {
  // 1.234,56 must not be read as 1.234 or 1234.
  for (const l of [':61:2612011201C1.234,56NTRFA', ':61:2612011201X10,NTRFA', ':61:garbage', ':61:2612011201C10,0,0NTRF']) { const { statements: [s] } = mt(...HEAD, l, ':62F:C261201EUR100,00'); assert.equal(s.result, 'bad', l); }
  assert.equal(mt(...HEAD, ':62F:C261201EURabc').statements[0].result, 'bad');
  assert.equal(mt(...HEAD, ':61:2612011201C10,NTRFA').statements[0].result, 'unchecked', 'a cut-off file has no closing balance');
  assert.equal(mt(...HEAD, ':62F:C261201USD100,00').statements[0].result, 'bad', 'different currencies');
});
test('MT940: wrapped text that looks like a tag stays text', () => {
  const { statements } = mt(...HEAD, ':61:2612011201C10,NTRFA', ':86:Paid at 2026-12-01T16', ':20:37 by phone', 'and', ':25:11 again', ':62F:C261201EUR110,00');
  assert.equal(statements.length, 1); assert.equal(statements[0].account, 'ACC1'); assert.match(statements[0].entries[0].text, /T16 :20:37 by phone and :25:11 again/);
});
test('MT940: text after the closing balance is not part of the last transaction', () => {
  const { statements: [s] } = mt(...HEAD, ':61:2612011201C10,NTRFA', ':86:Real', ':62F:C261201EUR110,00', ':86:Bank message');
  assert.equal(s.entries[0].text, 'Real');
});
test('MT940: envelopes, several statements, pages, gaps and second copies', () => {
  const one = ['{1:F01X}{2:O940X}{4:', ...HEAD, ':61:2612011201C10,NTRFA', ':62M:C261201EUR110,00', '-}{5:}'], two = ['{1:F01X}{4:', ':20:X', ':25:ACC1', ':28C:1/2', ':60M:C261201EUR110,00', ':62F:C261201EUR110,00', '-}'];
  let r = mt(...one, ...two, ...one); assert.deepEqual(r.statements.map(s => s.result), ['ok', 'ok']); assert.match(r.notes[0], /there twice/);
  r = mt(...one, ':20:X', ':25:ACC1', ':28C:3', ':60F:C261203EUR99,00', ':62F:C261203EUR99,00'); assert.match(r.notes[0], /missing or out of order/);
});
test('MT940 and CAMT: an impossible booking or value date is always mentioned', () => {
  const n = l => mt(...HEAD, l, ':62F:C261201EUR110,00').statements[0].notes;
  assert.match(n(':61:2601051332C10,00NTRFA')[0], /booking date that doesn’t exist \(2026-13-32\)/); assert.match(n(':61:2603010230C10,00NTRFA')[0], /2026-02-30/);
  assert.match(n(':61:2602300228C10,00NTRFA')[0], /2026-02-30/); assert.deepEqual(n(':61:2601021231C10,00NTRFA'), []);
  const c = (b, v) => camt(bal('OPBD', '1'), nt('1', 'CRDT', `<BookgDt><Dt>${b}</Dt></BookgDt><ValDt><Dt>${v}</Dt></ValDt>`), bal('CLBD', '2')).notes;
  assert.match(c('2026-13-32', '2026-12-01')[0], /booking date/); assert.match(c('2026-12-01', '2026-02-29')[0], /value date/); assert.deepEqual(c('2028-02-29', '2026-12-01'), []);
});
test('bank: one period in two formats is caught, whatever the account is called', () => {
  const m = (l, no = 1, open = '100,00', close = '103,00') => bank.readFile('a.sta', enc([':20:X', ':25:12345678', `:28C:${no}`, `:60F:C261201EUR${open}`, ...l, `:62F:C261231EUR${close}`].join('\r\n')));
  const e = (a, x, d) => nt(a, x, `<Sts>BOOK</Sts><BookgDt><Dt>${d}</Dt></BookgDt><ValDt><Dt>${d}</Dt></ValDt>`);
  const c = (...b) => bank.readFile('b.xml', enc(`<Document><BkToCstmrStmt><Stmt><Id>77</Id><Acct><Id><IBAN>GB00TEST12345678</IBAN></Id></Acct>${b.join('')}</Stmt></BkToCstmrStmt></Document>`));
  const L = [':61:2612011201C10,00NTRFA', ':61:2612021202D5,00NTRFB', ':61:2612031203D2,00NTRFC'], C = [e('10', 'CRDT', '2026-12-01'), e('5', 'DBIT', '2026-12-02'), e('2', 'DBIT', '2026-12-03')];
  let r = bank.check([...m(L), ...c(bal('OPBD', '100'), ...C, bal('CLBD', '103'))]); assert.equal(r.statements.length, 2); assert.equal(r.twice.length, 1); assert.match(r.twice[0], /a\.sta and .*b\.xml/);
  // Daily MT940 statements and one CAMT month.
  r = bank.check([...m([L[0]], 1, '100,00', '110,00'), ...m(L.slice(1), 2, '110,00', '103,00'), ...c(bal('OPBD', '100'), ...C, bal('CLBD', '103'))]); assert.equal(r.twice.length, 1); assert.match(r.twice[0], /^3 transactions/);
  // An extra transaction in one file doesn't hide the rest.
  assert.equal(bank.check([...m(L), ...c(bal('OPBD', '100'), ...C, e('1', 'CRDT', '2026-12-04'), bal('CLBD', '104'))]).twice.length, 1, 'the MT940 is still inside the CAMT file');
  // Different transactions, or another month with the same totals: no warning. The page's own samples have none either.
  assert.deepEqual(bank.check(['sample-mt940.sta', 'sample-camt053.xml'].flatMap(n => bank.readFile(n, sample(n)))).twice, []);
  assert.equal(bank.check([...m(L), ...c(bal('OPBD', '100'), C[0], C[1], e('3', 'DBIT', '2026-12-03'), bal('CLBD', '102'))]).twice.length, 0);
  assert.equal(bank.check([...m([':61:2612011201C5,00NTRFA', ':61:2612011201D5,00NTRFB'], 1, '100,00', '100,00'), ...m([':61:2701010101C5,00NTRFA', ':61:2701010101D5,00NTRFB'], 2, '100,00', '100,00')]).twice.length, 0);
});
test('bank: files that partly overlap are caught, in one format or two', () => {
  const d = n => `2026-12-${String(n).padStart(2, '0')}`, mtd = s => s.slice(2).replace(/-/g, '');
  const all = Array.from({ length: 20 }, (_, i) => [{ d: d(i + 1), a: 100 + i }, { d: d(i + 1), a: 300 + i }]).flat();
  const m = (es, file, o = {}) => bank.readFile(file, enc([':20:X', `:25:${o.acct ?? 1}`, ':28C:1', ...es.flatMap(e => [`:61:${mtd(e.d)}${mtd(e.b ?? e.d).slice(2)}C${e.a},00NTRF${o.ref ? `NONREF//R${e.a}` : ''}`])].join('\n')));
  const c = (es, file) => bank.readFile(file, enc(`<Document><BkToCstmrStmt><Stmt><Id>7</Id>${es.map(e => nt(e.a, 'CRDT', `<Sts>BOOK</Sts><BookgDt><Dt>${e.d}</Dt></BookgDt>${e.x ?? ''}`)).join('')}</Stmt></BkToCstmrStmt></Document>`));
  const days = (n, f, make = m) => all.filter((_, i) => i % 2 === 0).slice(0, n).flatMap((_, i) => make(all.slice(2 * i, 2 * i + 2), `${i}.${f}`));
  const twice = (...x) => bank.check(x.flat()).twice;
  assert.match(twice(days(19, 'sta'), c(all, 'm.xml'))[0], /^38 transactions in m\.xml .* and 18 more/, 'one day is missing');
  assert.equal(twice(days(7, 'sta'), c(all, 'm.xml')).length, 1, 'one quiet week and a month');
  assert.equal(twice(m(all.slice(0, 28), 'a.sta'), c(all.slice(14), 'b.xml')).length, 1, 'only days 8 to 14 are in both');
  assert.equal(twice(days(20, 'sta'), m(all, 'm.sta')).length, 1); assert.equal(twice(days(20, 'xml', c), c(all, 'm.xml')).length, 1);
  assert.equal(twice(m(all.map(e => ({ ...e, b: e.d, d: e.d.replace(/^2026-12-(..)$/, (_, x) => d(Number(x) + 1)) })), 'a.sta'), c(all, 'b.xml')).length, 1, 'only the booking dates agree');
  const parts = [{ d: d(1), a: 400, x: `<NtryDtls>${[100, 300].map(a => `<TxDtls><Amt Ccy="EUR">${a}</Amt></TxDtls>`).join('')}</NtryDtls>` }, { d: d(2), a: 101 }];
  assert.equal(twice(m(all.slice(0, 3), 'a.sta'), c(parts, 'b.xml')).length, 1, 'a batch in one file is listed singly in the other');
  assert.ok(twice(m(all.slice(0, 2), 'a.sta', { ref: 1 }), m(all.slice(0, 1), 'b.sta', { ref: 1 })).some(t => /more than one statement/.test(t)));
  assert.deepEqual(twice(m(all, 'a.sta'), m(all.map(e => ({ ...e, a: e.a + 1000 })), 'b.sta', { acct: 2 })), [], 'another account');
  const empty = () => bank.readFile('s.sta', enc(['1', '2', '3'].flatMap(i => [':20:X', ':25:1', `:28C:${i}`, `:60F:C26120${i}EUR0,`, `:61:26120${i}120${i}C5,00NTRF`, `:61:26120${i}120${i}D5,00NTRF`, `:62F:C26120${i}EUR0,`]).join('\n')));
  assert.deepEqual(twice(empty()), [], 'an account emptied every day');
});
test('CAMT: a date that can’t be read, or no date, is mentioned', () => {
  const n = x => camt(bal('OPBD', '1'), nt('1', 'CRDT', x), bal('CLBD', '2')).notes.join(' ');
  assert.match(n('<BookgDt><Dt>32.13.2026</Dt></BookgDt><ValDt><Dt>2026-12-01</Dt></ValDt>'), /booking date that can’t be read \(32\.13\.2026\)/);
  assert.match(n(''), /1 transaction has no date/); assert.equal(n('<ValDt><DtTm>2026-12-01T10:00:00</DtTm></ValDt>'), '');
});
test('MT942: the bank’s own totals are used', () => {
  const l = [':20:X', ':25:A', ':28C:1', ':34F:EUR0,', ':61:2612011201C10,NTRFA'];
  assert.equal(mt(...l, ':90C:1EUR10,').statements[0].result, 'unchecked'); assert.equal(mt(...l, ':90C:2EUR20,').statements[0].result, 'bad');
});
test('MT940: details from German and Dutch files', () => {
  const g = bank.mtDetails(['166?00CREDIT?20SVWZ+Invoice 1?21 and 2?30BANKBIC?31DE001?32Jo ', 'Example?33 Ltd']);
  assert.deepEqual([g.name, g.iban, g.text], ['Jo Example Ltd', 'DE001', 'SVWZ+Invoice 1 and 2']);
  const d = bank.mtDetails(['/TRTP/SEPA/IBAN/NL001/BIC/X/NAME/Jo/REMI/Bill 7/EREF/9']); assert.deepEqual([d.name, d.iban, d.text], ['Jo', 'NL001', 'Bill 7']);
});
test('CAMT: overdrawn balances, reversals, pending entries and new status style', () => {
  const s = camt(bal('OPBD', '10.00', 'DBIT'), nt('30', 'CRDT', '<RvslInd>true</RvslInd><Sts><Cd>BOOK</Cd></Sts>'), nt('5.50', 'DBIT'), nt('999', 'CRDT', '<Sts>PDNG</Sts>'), nt('999', 'CRDT', '<Sts><Cd>INFO</Cd></Sts>'), bal('CLBD', '14.5'));
  assert.equal(s.result, 'ok'); assert.equal(s.pending, 2); assert.equal(s.entries.length, 2);
});
test('CAMT: wrong totals, mixed currencies, bad amounts and missing direction are caught', () => {
  assert.equal(camt(bal('OPBD', '1'), nt('1', 'CRDT'), bal('CLBD', '2.01')).result, 'bad');
  assert.equal(camt(bal('OPBD', '1'), nt('1', 'CRDT', '', 'USD'), bal('CLBD', '2')).result, 'bad');
  for (const a of ['1,000.00', '-1', '', '1.123456']) assert.equal(camt(bal('OPBD', '1'), nt(a, 'CRDT'), bal('CLBD', '1')).result, 'bad', a);
  assert.equal(camt(bal('OPBD', '1'), nt('1', 'XXXX'), bal('CLBD', '1')).result, 'bad');
  assert.equal(camt(bal('OPBD', '1'), nt('1', 'CRDT')).result, 'unchecked');
});
test('CAMT: opening balance can come from the previous close, or an interim one', () => {
  assert.equal(camt(bal('PRCD', '1'), nt('1', 'CRDT'), bal('CLBD', '2')).result, 'ok');
  assert.equal(camt(bal('OPBD', '1'), nt('1', 'CRDT'), bal('ITBD', '2')).result, 'ok');
  assert.equal(camt(bal('ITBD', '2'), nt('1', 'CRDT'), bal('CLBD', '3')).result, 'ok');
  assert.equal(camt(bal('ITBD', '2'), nt('1', 'CRDT'), bal('ITBD', '3')).result, 'ok');
  assert.equal(camt(bal('ITBD', '2'), nt('1', 'CRDT')).result, 'unchecked');
});
test('CAMT: a batch is only split when its payments add up', () => {
  const tx = a => `<TxDtls><Amt Ccy="EUR">${a}</Amt></TxDtls>`, b = (...a) => camt(bal('OPBD', '10'), nt('3', 'DBIT', `<Sts>BOOK</Sts><NtryDtls>${a.map(tx).join('')}</NtryDtls>`), bal('CLBD', '7'));
  assert.equal(bank.rows([b('1', '2')], { parts: true }).length, 3); assert.equal(bank.rows([b('1', '1')], { parts: true }).length, 2);
});
test('money is exact: three decimals, five decimals, none, and very large', () => {
  assert.equal(bank.show(bank.amount('1,234'), 'KWD'), '1.234'); assert.equal(bank.show(bank.amount('0.00001'), 'EUR'), '0.00001'); assert.equal(bank.show(bank.amount('1000,'), 'JPY'), '1000');
  assert.equal(bank.show(bank.amount('99999999999999999,99'), 'EUR'), '99999999999999999.99'); assert.equal(bank.show(-5000n, 'EUR'), '-0.05'); assert.equal(bank.show(bank.amount('2,5'), 'EUR', ','), '2,50');
});
test('files that aren’t bank statements are refused with a reason', () => {
  for (const [t, m] of [['%PDF-1.4', /PDF/], ['OFXHEADER:100', /OFX/], ['<html></html>', /web page/], ['Date,Amount\n1,2', /isn’t an MT940/], ['<a/>', /isn’t a CAMT/], ['<Document><BkToCstmrStmt>', /damaged/]]) assert.throws(() => bank.readFile('x', enc(t)), m);
});
test('CSV text can’t run as a formula, and amounts stay numbers', () => {
  assert.equal(toCsv([['=1+1', '-5.00', '+++090/1+++', 'a,"b"\nc', '@x']]), '\ufeff\'=1+1,-5.00,\'+++090/1+++,"a,""b""\nc",\'@x\r\n');
});
test('XML: cut-off, mismatched and entity-defining files are refused', () => {
  for (const s of ['<a><b></a>', '<a>', '<a', '', 'x', '<a/><b/>', '<!DOCTYPE a [<!ENTITY x "y">]><a>&x;</a>']) assert.throws(() => tree(s), Error, s);
  assert.equal(tree('<a x="1>2"><![CDATA[<&]]>&amp;&#65;</a>').text(), '<&&A');
});
test('text encodings', () => { assert.equal(decode(Uint8Array.of(0x43, 0x61, 0x66, 0xe9)).text, 'Café'); assert.equal(decode(Uint8Array.of(0xff, 0xfe, 0x41, 0)).text, 'A'); });
