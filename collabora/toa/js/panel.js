// Persistent TOA panel: state, refresh cycle, wiring. Later tasks add command handlers here.
import { readState, jumpToMark, markSelection, removeMarkBookmark, writeData } from './uno-ops.js';
import { parseToaData, serializeToaData, newId, bookmarkName, newDef, editDef, addMark, allCategories } from './model.js';
import { openDialog } from './dialog-io.js';
import { classifyBookmarks, driftCount, panelGroups } from './drift.js';
import { debounce, parseErrorStatus, truncate, unwrapDialogResult, validateMarkResult } from './panel-util.js';
import { renderList, renderAttention, renderCursor } from './panel-view.js';

export const state = { data: null, parseError: null, classified: null, readState: null };
const ui = { filter: '', openCats: new Set(), openDefs: new Set(), catsInit: false };
const $ = (id) => document.getElementById(id);

export const canWrite = () => state.data !== null && !state.parseError;

export function setStatus(text, kind = 'info') {
  const s = $('status');
  s.textContent = text;
  s.className = kind === 'error' ? 'error' : '';
}

// Buttons whose handlers arrive in later tasks; all are mutating, so gate on canWrite().
const MUTATING = ['btn-mark', 'btn-build', 'btn-hl', 'btn-cats', 'btn-edit', 'btn-remove'];
const WIRED = ['btn-mark', 'btn-edit']; // handlers wired so far (later tasks add the rest)
function syncButtons() {
  for (const id of MUTATING) $(id).disabled = !(WIRED.includes(id) && canWrite());
}

function cursorText() {
  const name = state.readState && state.readState.cursorMarkName;
  if (!name || !state.classified) return '';
  const hit = state.classified.linked.find((l) => l.name === name);
  if (!hit) return '';
  const def = state.data.citation_defs[hit.defId];
  return def ? truncate(def.short_form, 40) : '';
}

function render() {
  if (state.parseError) {
    $('list').replaceChildren();
    renderAttention($('attention'), 0);
    renderCursor($('cursor-row'), $('cursor-label'), '');
    setStatus(parseErrorStatus(state.parseError), 'error');
    syncButtons();
    return;
  }
  const groups = panelGroups(state.data, state.classified.linked, ui.filter);
  if (!ui.catsInit && groups.length) { // first load: categories start expanded
    groups.forEach((g) => ui.openCats.add(g.category));
    ui.catsInit = true;
  }
  const filtering = ui.filter.trim() !== '';
  renderList($('list'), groups, filtering ? { openCats: new Set(groups.map((g) => g.category)), openDefs: new Set(groups.flatMap((g) => g.defs.map((d) => d.defId))) } : ui, handlers);
  renderAttention($('attention'), driftCount(state.classified));
  renderCursor($('cursor-row'), $('cursor-label'), cursorText());
  syncButtons();
}

// Pages are only computed on demand (it moves the view cursor); reuse the last known
// value for a bookmark when a cheap refresh returns none.
const pageCache = new Map();
function mergePages(rs, withPages) {
  for (const b of rs.bookmarks) {
    if (withPages) pageCache.set(b.name, b.page);
    else if ((b.page === null || b.page === undefined) && pageCache.has(b.name)) b.page = pageCache.get(b.name);
  }
}

let seq = 0;
export async function refresh({ withPages = false } = {}) {
  const mine = ++seq;
  let rs;
  try {
    rs = await readState({ withPages });
  } catch (e) {
    if (mine === seq) setStatus(`Could not read the document: ${e && e.message ? e.message : e}`, 'error');
    return;
  }
  if (mine !== seq) return; // a newer refresh superseded this one
  mergePages(rs, withPages);
  const { data, error } = parseToaData(rs.toaDataRaw);
  state.readState = rs;
  state.parseError = error;
  state.data = error ? null : data;
  state.classified = error ? null : classifyBookmarks(data, rs.bookmarks);
  if (!error && $('status').className === 'error') setStatus('');
  render();
}

const errText = (e) => (e && e.message ? e.message : String(e));

// Fresh, parsed state straight from the document (never the cached panel state).
async function freshData() {
  const rs = await readState({ withPages: false });
  const { data, error } = parseToaData(rs.toaDataRaw);
  return { rs, data, error };
}

let busy = false;
async function guarded(fn) {
  if (busy) return;
  if (!canWrite()) { setStatus('Citation data is damaged; fix TOA_DATA before editing.', 'error'); return; }
  busy = true;
  try { await fn(); } catch (e) { setStatus(`Failed: ${errText(e)}`, 'error'); } finally { busy = false; }
}

async function runDialog(input, size) {
  try {
    return unwrapDialogResult(await openDialog('mark', input, size));
  } catch (e) {
    setStatus(`Could not open the dialog: ${errText(e)}`, 'error');
    return null;
  }
}

async function markCitation() {
  const { rs, data, error } = await freshData();
  if (error) { setStatus(parseErrorStatus(error), 'error'); return; }
  const selectedText = rs.selectionText || '';
  if (selectedText.trim() === '') { setStatus('Select the full citation text first.', 'error'); return; }
  const defs = Object.entries(data.citation_defs).map(([defId, d]) => ({ defId, ...d }));
  const res = await runDialog({ mode: 'mark', selectedText, categories: allCategories(data), defs },
    { title: 'Mark Citation', width: 420, height: 380 });
  if (!res) return; // cancelled: nothing was inserted
  if (!validateMarkResult(res)) { setStatus('Invalid citation fields; nothing was marked.', 'error'); return; }
  const cur = await readState({ withPages: false });
  if ((cur.selectionText || '') !== selectedText) {
    setStatus('Selection changed while the dialog was open — nothing was marked.', 'error');
    return;
  }
  const name = bookmarkName(newId());
  const m = await markSelection(name);
  if (!m.ok) {
    if (m.reason === 'no-selection') setStatus('Select the full citation text first.', 'error');
    else if (m.reason === 'insert-failed') setStatus("Couldn't mark here — citations can't be marked inside headers, footers or text boxes.", 'error');
    else setStatus(`Could not mark: ${m.reason || 'unknown'}${m.detail ? ` (${m.detail})` : ''}`, 'error');
    return;
  }
  const rollback = async () => { try { await removeMarkBookmark(name); } catch (e) { /* best effort */ } };
  let label;
  try {
    const f = await freshData();
    if (f.error) { await rollback(); setStatus(parseErrorStatus(f.error), 'error'); return; }
    let defId = res.def_id;
    if (defId) {
      if (!f.data.citation_defs[defId]) { await rollback(); setStatus('That citation no longer exists; nothing was marked.', 'error'); return; }
    } else {
      defId = newDef(f.data, res);
    }
    addMark(f.data, name.slice('TOA_'.length), defId);
    label = f.data.citation_defs[defId].short_form;
    await writeData(serializeToaData(f.data));
  } catch (e) {
    await rollback();
    setStatus(`Could not save the citation: ${errText(e)}`, 'error');
    return;
  }
  await refresh();
  setStatus(`Marked "${label}"`);
}

async function editCitation(defId) {
  const { data, error } = await freshData();
  if (error) { setStatus(parseErrorStatus(error), 'error'); return; }
  const def = data.citation_defs[defId];
  if (!def) { setStatus('That citation no longer exists.', 'error'); return; }
  const res = await runDialog({ mode: 'edit', selectedText: def.long_form, categories: allCategories(data),
    initial: { long_form: def.long_form, short_form: def.short_form, category: def.category } },
    { title: 'Edit Citation', width: 420, height: 380 });
  if (!res || res.def_id) return;
  if (!validateMarkResult(res)) { setStatus('Invalid citation fields; nothing was changed.', 'error'); return; }
  const f = await freshData();
  if (f.error) { setStatus(parseErrorStatus(f.error), 'error'); return; }
  if (!f.data.citation_defs[defId]) { setStatus('That citation no longer exists.', 'error'); return; }
  editDef(f.data, defId, res);
  await writeData(serializeToaData(f.data));
  await refresh();
  setStatus(`Updated "${res.short_form}"`);
}

function cursorDefId() {
  const name = state.readState && state.readState.cursorMarkName;
  const hit = name && state.classified && state.classified.linked.find((l) => l.name === name);
  return hit ? hit.defId : null;
}

const handlers = {
  editDef(defId) { return guarded(() => editCitation(defId)); },
  toggleCat(cat) {
    if (ui.openCats.has(cat)) ui.openCats.delete(cat); else ui.openCats.add(cat);
    render();
  },
  toggleDef(defId) {
    if (ui.openDefs.has(defId)) { ui.openDefs.delete(defId); render(); return; }
    ui.openDefs.add(defId);
    render();
    refresh({ withPages: true }); // re-fetch on every expand so pages are fresh
  },
  async jump(name) {
    try {
      const ok = await jumpToMark(name);
      if (!ok) setStatus('That mark is no longer in the document.', 'error');
    } catch (e) {
      setStatus(`Could not jump: ${e && e.message ? e.message : e}`, 'error');
    }
  },
};

function init() {
  $('btn-mark').onclick = () => guarded(markCitation);
  $('btn-edit').onclick = () => guarded(async () => {
    const id = cursorDefId();
    if (!id) { setStatus('Put the cursor inside a marked citation first.', 'error'); return; }
    await editCitation(id);
  });
  $('filter').addEventListener('input', (e) => { ui.filter = e.target.value; if (state.data) render(); });
  const quiet = debounce(() => refresh({ withPages: false }), 1500);
  try {
    window.cool.document.onModified = quiet;
  } catch (e) { /* listeners are best-effort */ }
  refresh();
}

init();
