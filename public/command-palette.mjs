const VISIBLE = 30;
let nextInstance = 0;

const normalize = value => String(value ?? '')
  .normalize('NFKD').replace(/\p{Diacritic}/gu, '').toLowerCase();
const segmentStarts = /[\s/\\_.:#-]/;

function fields(action) {
  const label = normalize(action.label);
  const description = normalize(action.description);
  const group = normalize(action.group);
  const keywords = normalize(Array.isArray(action.keywords) ? action.keywords.join(' ') : action.keywords);
  return { action, label, description, group, keywords };
}

function scoreField(field, needle, weights) {
  const pos = field.indexOf(needle);
  if (pos === -1) return 0;
  if (field === needle) return weights[0];
  if (pos === 0) return weights[1];
  return segmentStarts.test(field[pos - 1]) ? weights[2] : weights[3];
}

function indexActions(actions) {
  if (!Array.isArray(actions)) return [];
  return actions.filter(action => action && typeof action.label === 'string' &&
    action.label.trim() && typeof action.run === 'function').map(fields);
}

function search(index, query, limit) {
  const normalized = normalize(query).trim();
  const cap = Math.max(0, Math.min(VISIBLE, Number.isFinite(limit) ? Math.floor(limit) : VISIBLE));
  if (!normalized) return { results: index.slice(0, cap).map(item => item.action), count: index.length };
  const needles = normalized.split(/\s+/);
  const best = [];
  let count = 0;
  for (const item of index) {
    let points = item.label === normalized ? 250 : 0;
    let matches = true;
    for (const needle of needles) {
      const strength = Math.max(
        scoreField(item.label, needle, [95, 65, 48, 32]),
        scoreField(item.description, needle, [30, 26, 24, 18]),
        scoreField(item.keywords, needle, [26, 24, 21, 15]),
        scoreField(item.group, needle, [21, 19, 16, 12])
      );
      if (!strength) { matches = false; break; }
      points += strength;
    }
    if (!matches) continue;
    count++;
    if (!cap || (best.length === cap && points <= best.at(-1).points)) continue;
    let at = best.length;
    while (at > 0 && best[at - 1].points < points) at--;
    best.splice(at, 0, { action: item.action, points });
    if (best.length > cap) best.pop();
  }
  return { results: best.map(item => item.action), count };
}

export function rankCommandActions(actions, query = '', limit = VISIBLE) {
  return search(indexActions(actions), query, limit).results;
}

function element(doc, tag, className, text = '') {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

export function createCommandPalette({
  document: doc = globalThis.document,
  getActions,
  isEnabled = () => true,
  onError = () => {}
} = {}) {
  if (!doc?.body || typeof getActions !== 'function') throw new TypeError('Command palette requires a document and actions.');
  const uid = 'command-palette-' + (++nextInstance);
  const dialog = element(doc, 'dialog', 'command-palette');
  dialog.setAttribute('aria-labelledby', uid + '-heading');
  const header = element(doc, 'div', 'command-palette-header');
  const title = element(doc, 'h2', 'command-palette-heading', 'Command palette');
  title.id = uid + '-heading';
  const dismiss = element(doc, 'button', 'glass command-palette-close', 'Close');
  dismiss.type = 'button';
  header.append(title, dismiss);
  const input = element(doc, 'input', 'search command-palette-input');
  input.type = 'text';
  input.placeholder = 'Find a file, module, commit, branch or view';
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-label', 'Search commands');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-expanded', 'false');
  input.setAttribute('aria-controls', uid + '-list');
  input.setAttribute('aria-keyshortcuts', 'Control+k Meta+k');
  const status = element(doc, 'p', 'quiet command-palette-status');
  status.setAttribute('role', 'status');
  status.setAttribute('aria-atomic', 'true');
  const list = element(doc, 'ul', 'rows command-palette-list');
  list.id = uid + '-list';
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-label', 'Available commands');
  dialog.append(header, input, status, list);
  doc.body.append(dialog);

  let indexed = [], shown = [], active = -1, returnFocus, controller;
  let loading = false, failed = false, destroyed = false;

  function select(index, scroll = false) {
    const previous = list.children[active];
    previous?.setAttribute('aria-selected', 'false');
    active = shown.length ? Math.max(0, Math.min(shown.length - 1, index)) : -1;
    const current = list.children[active];
    if (current) {
      current.setAttribute('aria-selected', 'true');
      input.setAttribute('aria-activedescendant', current.id);
      if (scroll) current.scrollIntoView?.({ block: 'nearest' });
    } else input.removeAttribute('aria-activedescendant');
  }

  function draw(preserve) {
    const prior = preserve ? shown[active] : null;
    const match = search(indexed, input.value, VISIBLE);
    shown = match.results;
    list.replaceChildren(...shown.map((action, i) => {
      const item = element(doc, 'li', 'row command-palette-option');
      item.id = uid + '-option-' + i;
      item.setAttribute('role', 'option');
      item.setAttribute('aria-selected', 'false');
      const body = element(doc, 'span', 'command-palette-body');
      body.append(element(doc, 'strong', 'command-palette-label', action.label));
      if (action.description) body.append(element(doc, 'small', 'command-palette-description', action.description));
      item.append(body);
      if (action.group) item.append(element(doc, 'small', 'command-palette-group', action.group));
      item.addEventListener('mousedown', event => event.preventDefault());
      item.addEventListener('click', () => run(i));
      return item;
    }));
    list.hidden = shown.length === 0;
    const retained = prior ? shown.findIndex(action =>
      action === prior || (prior.id != null && action.id === prior.id)) : -1;
    active = -1;
    select(retained >= 0 ? retained : 0);
    if (failed) status.textContent = 'Commands could not be loaded. Close and reopen to try again.';
    else if (loading) status.textContent = shown.length ? 'Loading more commands…' : 'Loading commands…';
    else if (!match.count) status.textContent = 'No commands found.';
    else if (match.count > shown.length) status.textContent =
      'Showing ' + shown.length + ' of ' + match.count + ' commands. Type to narrow the list.';
    else status.textContent = match.count === 1 ? '1 command' : match.count + ' commands';
  }

  function refresh() {
    if (!dialog.open || destroyed) return;
    controller?.abort();
    const current = new AbortController();
    controller = current;
    const isCurrent = () => dialog.open && !destroyed && !current.signal.aborted;
    let pushed = false;
    const update = actions => {
      if (!isCurrent()) return;
      pushed = true;
      indexed = indexActions(actions);
      failed = false;
      draw(true);
    };
    const fail = () => {
      if (!isCurrent()) return;
      loading = false;
      failed = true;
      draw(true);
    };
    const done = actions => {
      if (!isCurrent()) return;
      loading = false;
      if (!pushed && Array.isArray(actions)) update(actions);
      else draw(true);
    };
    loading = true;
    failed = false;
    draw(true);
    try {
      const result = getActions({ update, signal: current.signal });
      if (result && typeof result.then === 'function') Promise.resolve(result).then(done, fail);
      else done(result);
    } catch { fail(); }
  }

  function open() {
    if (destroyed || dialog.open || !isEnabled()) return false;
    returnFocus = doc.activeElement;
    indexed = []; shown = []; active = -1;
    input.value = '';
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
    input.setAttribute('aria-expanded', 'true');
    input.focus({ preventScroll: true });
    refresh();
    return true;
  }

  function close() {
    if (!dialog.open) return false;
    controller?.abort();
    controller = undefined;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
    if (typeof dialog.close === 'function') dialog.close();
    else dialog.removeAttribute('open');
    const previous = returnFocus;
    returnFocus = undefined;
    if (previous?.isConnected && typeof previous.focus === 'function') previous.focus({ preventScroll: true });
    return true;
  }

  function run(index) {
    const action = shown[index];
    if (!action) return;
    close();
    // Restore focus before navigation so an action can deliberately focus its destination afterward.
    try { Promise.resolve(action.run()).catch(onError); }
    catch (error) { onError(error); }
  }

  function shortcut(event) {
    if (event.defaultPrevented || event.isComposing || event.repeat ||
      event.altKey || event.shiftKey || (!event.ctrlKey && !event.metaKey) ||
      event.key?.toLowerCase() !== 'k' || (!dialog.open && !isEnabled())) return;
    event.preventDefault();
    if (dialog.open) input.focus({ preventScroll: true });
    else open();
  }
  function keys(event) {
    if (event.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
      return;
    }
    if (event.target !== input) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (shown.length) select((active + (event.key === 'ArrowDown' ? 1 : shown.length - 1)) % shown.length, true);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      run(active);
    }
  }

  dismiss.addEventListener('click', close);
  dialog.addEventListener('cancel', event => { event.preventDefault(); close(); });
  dialog.addEventListener('keydown', keys);
  input.addEventListener('input', () => draw(false));
  doc.addEventListener('keydown', shortcut);

  function destroy() {
    if (destroyed) return;
    close();
    destroyed = true;
    doc.removeEventListener('keydown', shortcut);
    dialog.remove();
  }

  return { open, close, destroy, refresh, get isOpen() { return dialog.open; } };
}
