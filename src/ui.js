// Shared page parts: the file box, downloads and messages.
export const $ = id => document.getElementById(id);
export const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
export const plural = (n, one, many = one + 's') => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`;
export const save = (name, data, type = 'text/csv;charset=utf-8') => {
  const a = el('a', { href: URL.createObjectURL(new Blob([data], { type })), download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
};
export const table = (caption, heads, rows, numeric = [], stack = false) => {
  const cell = (tag, v, i) => { const n = el(tag, numeric.includes(i) ? { className: 'num' } : {}); n.append(...[v].flat()); if (tag === 'th') n.scope = 'col'; else if (stack) n.dataset.head = heads[i]; return n; };
  return el('div', { className: stack ? 'scroll stack' : 'scroll', tabIndex: 0, role: 'region', ariaLabel: caption }, el('table', {}, el('caption', { className: 'skip', textContent: caption }),
    el('thead', {}, el('tr', {}, ...heads.map((h, i) => cell('th', h, i)))),
    el('tbody', {}, ...rows.map(r => el('tr', {}, ...r.map((v, i) => cell('td', v, i)))))));
};
// kind: good, warn or bad. The words carry the meaning, the colour only helps.
export const note = (kind, title, ...body) => el('div', { className: `note ${kind}` }, el('p', {}, el('strong', { textContent: title })), ...body.map(b => typeof b === 'string' ? el('p', { textContent: b }) : b));
export const list = (items, max = 8) => el('ul', {}, ...items.slice(0, max).map(t => el('li', { textContent: t })), ...(items.length > max ? [el('li', { textContent: `and ${items.length - max} more` })] : []));

// Sets up the file box. run(files, isSample) gets [{ name, bytes }].
export const picker = (run, samples) => {
  const box = $('drop'), input = $('file'), status = $('status');
  let turn = 0;
  const go = async (files, sample) => {
    const mine = ++turn;
    status.textContent = 'Reading…';
    // Lets the message appear before heavy work starts.
    await new Promise(r => setTimeout(r, 20));
    try {
      const read = await Promise.all(files.map(async f => ({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) })));
      if (mine !== turn) return;
      await run(read, sample);
      if (mine !== turn) return;
      if (status.textContent === 'Reading…') status.textContent = '';
    } catch (e) {
      if (mine === turn) { $('out').replaceChildren(note('bad', 'That didn’t work', e.message || 'The file couldn’t be read.')); status.textContent = ''; }
    }
  };
  $('tool').hidden = false;
  input.addEventListener('change', () => { if (input.files.length) go([...input.files]); input.value = ''; });
  box.addEventListener('dragover', e => { e.preventDefault(); box.classList.add('over'); });
  box.addEventListener('dragleave', () => box.classList.remove('over'));
  box.addEventListener('drop', e => { e.preventDefault(); box.classList.remove('over'); const f = [...e.dataTransfer.files].filter(x => x.size || x.type); if (f.length) go(f); });
  // A file dropped beside the box would otherwise replace the page.
  for (const t of ['dragover', 'drop']) window.addEventListener(t, e => e.preventDefault());
  $('sample')?.addEventListener('click', async () => {
    try {
      const files = await Promise.all(samples.map(async s => {
        const r = await fetch('samples/' + s); if (!r.ok) throw 0;
        return new File([await r.arrayBuffer()], s);
      }));
      go(files, true);
    } catch { status.textContent = 'The sample couldn’t be loaded. Check your connection and try again.'; }
  });
};
