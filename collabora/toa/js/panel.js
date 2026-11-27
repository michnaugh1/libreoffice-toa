// Persistent TOA panel: state, refresh cycle, wiring. Later tasks add command handlers here.
import { readState, jumpToMark } from './uno-ops.js';
import { parseToaData } from './model.js';
import { classifyBookmarks, driftCount, panelGroups } from './drift.js';
import { debounce, parseErrorStatus, truncate } from './panel-util.js';
import { renderList, renderAttention, renderCursor } from './panel-view.js';

export const state = { data: null, parseError: null, classified: null, readState: null };
const ui = { filter: '', openCats: new Set(), openDefs: new Set(), wantPages: false, catsInit: false };
const $ = (id) => document.getElementById(id);

export const canWrite = () => state.data !== null && !state.parseError;

export function setStatus(text, kind = 'info') {
  const s = $('status');
  s.textContent = text;
  s.className = kind === 'error' ? 'error' : '';
}

// Buttons whose handlers arrive in later tasks; all are mutating, so gate on canWrite().
const MUTATING = ['btn-mark', 'btn-build', 'btn-hl', 'btn-cats', 'btn-edit', 'btn-remove'];
function syncButtons() {
  // Handlers are not wired yet (Tasks 7-10): keep disabled until then.
  for (const id of MUTATING) $(id).disabled = true;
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
export async function refresh({ withPages = ui.wantPages } = {}) {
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

const handlers = {
  toggleCat(cat) {
    if (ui.openCats.has(cat)) ui.openCats.delete(cat); else ui.openCats.add(cat);
    render();
  },
  toggleDef(defId) {
    if (ui.openDefs.has(defId)) { ui.openDefs.delete(defId); render(); return; }
    ui.openDefs.add(defId);
    render();
    if (!ui.wantPages) { ui.wantPages = true; refresh({ withPages: true }); }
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
  $('filter').addEventListener('input', (e) => { ui.filter = e.target.value; if (state.data) render(); });
  const quiet = debounce(() => refresh(), 1500);
  try {
    window.cool.document.onModified = quiet;
  } catch (e) { /* listeners are best-effort */ }
  refresh();
}

init();
