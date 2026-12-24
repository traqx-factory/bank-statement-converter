import { readFile, check, csv, rows, show } from './bank.js';
import { unpack } from './files.js';
import { $, el, plural, save, table, note, list, picker } from './ui.js';

const RESULT = { ok: 'Adds up', bad: 'Doesn’t add up', unchecked: 'Can’t be checked' };
picker(async (files, sample) => {
  const all = [], failed = [];
  for (const f of files) for (const x of await unpack(f.name, f.bytes)) {
    try { if (x.error) throw new Error(x.error); all.push(...readFile(x.name, x.bytes)); } catch (e) { failed.push(`${x.name}: ${e.message}`); }
  }
  const out = $('out');
  if (!all.length) { out.replaceChildren(note('bad', 'We couldn’t read that', list(failed))); return false; }
  const { statements, notes, twice } = check(all), n = statements.reduce((s, x) => s + x.entries.length, 0);
  const bad = statements.filter(s => s.result === 'bad'), un = statements.filter(s => s.result === 'unchecked'), pending = statements.reduce((s, x) => s + x.pending, 0);
  const name = s => `Statement ${s.number || '(no number)'}${s.account ? ` for ${s.account}` : ''}`;
  const kids = [];
  if (failed.length) kids.push(note('bad', `${plural(failed.length, 'file')} couldn’t be read, so nothing from ${failed.length === 1 ? 'it' : 'them'} is in the CSV`, list(failed)));
  if (bad.length) kids.push(note('bad', `${bad.length === 1 ? 'One statement doesn’t' : `${bad.length} statements don’t`} add up. Don’t rely on the CSV until you know why.`,
    list(bad.flatMap(s => [...(s.gap ? [`${name(s)}: opening balance plus transactions comes to ${show(s.close.amount + s.gap, s.currency)}, but the bank’s closing balance is ${show(s.close.amount, s.currency)}. The difference is ${show(s.gap, s.currency)}.`] : []), ...s.problems.map(p => `${name(s)}: ${p}`)]), 20)));
  if (un.length) kids.push(note('warn', `${plural(un.length, 'statement')} can’t be checked`, `The file has no ${un.every(s => s.open) ? 'closing' : un.every(s => s.close) ? 'opening' : 'opening and closing'} balance to compare with. This is normal for interim reports and payment notices. Compare the totals below with your bank.`));
  if (twice.length) kids.push(note('bad', 'Some transactions may be in the CSV twice', list(twice, 20), 'If these files cover the same account and days, add only one of them and make the CSV again.'));
  if (!bad.length && !un.length && !failed.length && !twice.length) kids.push(note('good', statements.length === 1 ? 'The total matches the bank’s closing balance' : `All ${statements.length} statements match the bank’s closing balances`, `${plural(n, 'transaction')} read.${sample ? ' This is made-up sample data.' : ''}`));
  const more = [...notes, ...(pending ? [`${plural(pending, 'transaction')} not yet booked by the bank ${pending === 1 ? 'is' : 'are'} left out.`] : []), ...statements.flatMap(s => s.notes.map(x => `${name(s)}: ${x}`))];
  if (more.length) kids.push(note('warn', 'Worth knowing', list(more, 12)));
  kids.push(el('h2', { textContent: 'Your statements' }), table('Statements', ['Account', 'Statement', 'Opening', 'In', 'Out', 'Closing', 'Check'], statements.map(s => {
    const f = b => b ? show(b.amount, s.currency) : 'not given';
    return [`${s.account || 'not given'} ${s.currency}`, s.number || '–', f(s.open), show(s.in, s.currency), show(s.out, s.currency), f(s.close), el('strong', { className: s.result, textContent: RESULT[s.result] })];
  }), [2, 3, 4, 5]));
  if (n) {
    const batch = statements.some(s => s.entries.some(e => e.parts)), closed = statements.reduce((k, s) => k + s.entries.filter(e => e.batch && !e.parts).length, 0);
    const pick = (label, id, opts) => el('label', {}, label, el('select', { id }, ...opts.map(([value, textContent]) => el('option', { value, textContent }))));
    const form = el('form', { className: 'plan' }, el('div', { className: 'fields' },
      pick('Dates', 'o-dates', [['uk', '31/12/2026'], ['iso', '2026-12-31'], ['us', '12/31/2026']]),
      pick('Amounts', 'o-split', [['', 'One column'], ['1', 'Money in, money out']]),
      pick('Number style', 'o-comma', [['', '1234.56'], ['1', '1234,56 (Europe)']]),
      ...(batch ? [pick('Payments sent as a batch', 'o-parts', [['', 'One row per batch'], ['1', 'One row per payment']])] : [])));
    const opts = () => ({ dates: $('o-dates').value, split: !!$('o-split').value, comma: !!$('o-comma').value, parts: !!$('o-parts')?.value });
    const view = el('div', { id: 'view' });
    const draw = () => { const r = rows(statements, opts()), head = r[0].slice(0, 8), num = head.map((h, i) => /Amount|Money/.test(h) ? i : -1); view.replaceChildren(table('First transactions', head, r.slice(1, 11).map(x => x.slice(0, 8)), num), el('p', { className: 'small-print', textContent: `Showing ${Math.min(10, r.length - 1)} of ${plural(r.length - 1, 'row')}. The CSV has more columns.` })); };
    const go = el('button', { type: 'button', textContent: bad.length || failed.length || twice.length ? 'Download the CSV anyway' : 'Download the CSV' });
    go.addEventListener('click', () => save(`${sample ? 'sample-' : ''}transactions${bad.length || failed.length ? '-CHECK-FAILED' : twice.length ? '-MAY-HAVE-DOUBLES' : un.length ? '-not-checked' : ''}.csv`, csv(statements, opts())));
    form.addEventListener('change', draw); form.addEventListener('submit', e => e.preventDefault());
    kids.push(el('h2', { textContent: 'Choose the layout and download' }), form, el('p', {}, go), ...(closed ? [el('p', { className: 'small-print', textContent: `${plural(closed, 'batch', 'batches')} can’t be separated, because the payments inside don’t add up to the total or have no amounts.` })] : []), view);
    out.replaceChildren(...kids); draw();
  } else out.replaceChildren(...kids, note('warn', 'There are no transactions in this period'));
}, ['sample-mt940.sta', 'sample-camt053.xml']);
