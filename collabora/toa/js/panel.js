// Persistent TOA panel: state, refresh cycle, wiring. Later tasks add command handlers here.
import { readState, jumpToMark, markSelection, removeMarkBookmark, writeData, setHighlight, insertTable } from './uno-ops.js';
import { buildTableParagraphs } from './toa-layout.js';
import { parseToaData, serializeToaData, DEFAULT_PASSIM_THRESHOLD, newId, bookmarkName, newDef, editDef, addMark, removeMark, allCategories } from './model.js';
import { openDialog } from './dialog-io.js';
import { classifyBookmarks, driftCount, panelGroups } from './drift.js';
import { debounce, parseErrorStatus, truncate, unwrapDialogResult, validateMarkResult, otherMarksCount, removeMessage, hintVisible, toggleLabel, WORD_SAVE_HINT, parseThreshold, pagesByMarkId, driftWarning, builtMessage, DUPLICATE_TABLE_MESSAGE, NO_MARKS_STATUS, NO_PAGES_STATUS } from './panel-util.js';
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
const WIRED = ['btn-mark', 'btn-build', 'btn-edit', 'btn-hl', 'btn-remove']; // handlers wired so far (later tasks add the rest)
function syncButtons() {
  for (const id of MUTATING) $(id).disabled = !(WIRED.includes(id) && canWrite());
  $('hint').disabled = !canWrite();
}

function renderHighlights() {
  $('btn-hl').textContent = toggleLabel(state.readState ? state.readState.highlightOn : null);
  const show = !state.parseError && hintVisible(state.data, state.readState && state.readState.highlightOn);
  $('hint').hidden = !show;
  $('hint').textContent = show ? WORD_SAVE_HINT : '';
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
    renderHighlights();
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
  renderHighlights();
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
  renderCursor($('cursor-row'), $('cursor-label'), ''); // never show a stale label while reading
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

async function runDialog(input, size, name = 'mark') {
  try {
    return unwrapDialogResult(await openDialog(name, input, size));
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

async function removeCitation(markName) {
  const f = await freshData();
  if (f.error) { setStatus(parseErrorStatus(f.error), 'error'); return; }
  const linked = classifyBookmarks(f.data, f.rs.bookmarks).linked;
  const hit = linked.find((l) => l.name === markName);
  if (!hit) { setStatus('That mark is no longer a linked citation mark.', 'error'); return; }
  const longForm = f.data.citation_defs[hit.defId].long_form;
  const ok = await runDialog({ title: 'Remove Citation', okLabel: 'Remove',
    message: removeMessage(longForm, otherMarksCount(linked, hit.defId, markName)) },
    { title: 'Remove Citation', width: 380, height: 300 }, 'confirm');
  if (ok !== true) return;
  const g = await freshData(); // the document may have changed while the dialog was open
  if (g.error) { setStatus(parseErrorStatus(g.error), 'error'); return; }
  const markId = hit.markId;
  if (!Object.prototype.hasOwnProperty.call(g.data.citation_marks, markId)) {
    setStatus('That mark no longer exists.', 'error'); await refresh(); return;
  }
  const removed = await removeMarkBookmark(markName);
  if (!removed) { setStatus('That mark is no longer in the document.', 'error'); await refresh(); return; }
  try {
    removeMark(g.data, markId);
    await writeData(serializeToaData(g.data));
  } catch (e) {
    await refresh();
    setStatus(`The citation mark was removed, but the citation data couldn't be updated (${errText(e)}). Check "Needs attention".`, 'error');
    return;
  }
  await refresh();
  setStatus('Removed the citation mark.');
}

async function toggleHighlights() {
  const f = await freshData();
  if (f.error) { setStatus(parseErrorStatus(f.error), 'error'); return; }
  const target = f.rs.highlightOn !== true;
  const r = await setHighlight(target);
  if (r === null || r === undefined) { setStatus('No citation marks in this document yet.'); return; }
  const g = await freshData();
  if (g.error) { setStatus(parseErrorStatus(g.error), 'error'); return; }
  g.data.highlights_on = target;
  await writeData(serializeToaData(g.data));
  await refresh();
  setStatus(target ? 'Highlights on.' : 'Highlights off.');
}

async function buildTable() {
  const f = await freshData();
  if (f.error) { setStatus(parseErrorStatus(f.error), 'error'); return; }
  const c = classifyBookmarks(f.data, f.rs.bookmarks);
  if (c.linked.length === 0) { setStatus(NO_MARKS_STATUS, 'error'); return; }
  const confirmDlg = (title, message, okLabel) => runDialog({ title, message, okLabel },
    { title, width: 380, height: 340 }, 'confirm');
  const drift = driftCount(c);
  if (drift > 0 && (await confirmDlg('Build Table', driftWarning(drift), 'Build anyway')) !== true) return;
  if (f.rs.hasTableBookmark && (await confirmDlg('Table Already Exists', DUPLICATE_TABLE_MESSAGE, 'Insert anyway')) !== true) return;
  const stored = parseThreshold(String(f.data.passim_threshold));
  const opt = await runDialog({ passimThreshold: stored ?? DEFAULT_PASSIM_THRESHOLD },
    { title: 'Build Table of Authorities', width: 380, height: 240 }, 'build');
  if (!opt) return;
  const threshold = parseThreshold(String(opt.passimThreshold));
  if (threshold === null) { setStatus('Invalid passim threshold; nothing was inserted.', 'error'); return; }

  // Re-read everything (with pages) right before writing; this restores the cursor,
  // which is the insertion point.
  const rs = await readState({ withPages: true });
  const { data, error } = parseToaData(rs.toaDataRaw);
  if (error) { setStatus(parseErrorStatus(error), 'error'); return; }
  const linked = classifyBookmarks(data, rs.bookmarks).linked;
  const { paragraphs, unresolved } = buildTableParagraphs(data, pagesByMarkId(linked), threshold);
  if (paragraphs.length === 0) {
    setStatus(unresolved.length ? NO_PAGES_STATUS : NO_MARKS_STATUS, 'error');
    return;
  }
  data.passim_threshold = threshold;
  await writeData(serializeToaData(data));
  const r = await insertTable(paragraphs);
  if (!r || !r.ok) {
    await refresh();
    setStatus(`Could not insert the table: ${(r && r.error) || 'unknown error'}`, 'error');
    return;
  }
  const entries = paragraphs.filter((p) => p.kind === 'entry').length;
  await refresh({ withPages: true });
  setStatus(builtMessage(entries, unresolved.length), unresolved.length ? 'error' : 'info');
}

function cursorMarkNameNow() {
  const name = state.readState && state.readState.cursorMarkName;
  return name && cursorDefId() ? name : null;
}

function cursorDefId() {
  const name = state.readState && state.readState.cursorMarkName;
  const hit = name && state.classified && state.classified.linked.find((l) => l.name === name);
  return hit ? hit.defId : null;
}

const handlers = {
  editDef(defId) { return guarded(() => editCitation(defId)); },
  removeMark(name) { return guarded(() => removeCitation(name)); },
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
  $('btn-remove').onclick = () => guarded(async () => {
    const name = cursorMarkNameNow();
    if (!name) { setStatus('Put the cursor inside a marked citation first.', 'error'); return; }
    await removeCitation(name);
  });
  $('btn-build').onclick = () => guarded(buildTable);
  $('btn-hl').onclick = () => guarded(toggleHighlights);
  $('hint').onclick = () => guarded(toggleHighlights);
  $('filter').addEventListener('input', (e) => { ui.filter = e.target.value; if (state.data) render(); });
  const quiet = debounce(() => refresh({ withPages: false }), 1500);
  try {
    window.cool.document.onModified = quiet;
  } catch (e) { /* listeners are best-effort */ }
  const onCursor = debounce(async () => {
    const at = seq;
    let rs;
    try { rs = await readState({ withPages: false }); } catch (e) { return; }
    if (at !== seq || !state.readState) return; // a full refresh owns the state now
    state.readState.cursorMarkName = rs.cursorMarkName;
    renderCursor($('cursor-row'), $('cursor-label'), cursorText());
  }, 400);
  try {
    window.cool.document.onSelectionChanged = onCursor;
  } catch (e) { /* best-effort */ }
  refresh();
}

init();
