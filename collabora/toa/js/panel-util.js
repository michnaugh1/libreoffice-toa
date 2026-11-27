// Pure helpers for the panel; no DOM, runnable under Node.

export function debounce(fn, ms, timers = { set: setTimeout, clear: clearTimeout }) {
  let t = null;
  const wrapped = (...args) => {
    if (t !== null) timers.clear(t);
    t = timers.set(() => { t = null; fn(...args); }, ms);
  };
  wrapped.cancel = () => { if (t !== null) { timers.clear(t); t = null; } };
  return wrapped;
}

// First `max` characters of text with whitespace collapsed; ellipsis when cut.
export function truncate(text, max = 40) {
  const s = String(text ?? '').replace(/\s+/g, ' ').trim();
  const chars = Array.from(s);
  return chars.length > max ? chars.slice(0, max).join('') + '…' : s;
}

export function markLabel(mark) {
  const page = mark.page === null || mark.page === undefined ? '' : `p. ${mark.page}  `;
  return `${page}“${truncate(mark.text, 40)}”`;
}

export function groupCount(group) {
  return group.defs.reduce((n, d) => n + d.marks.length, 0);
}

export function parseErrorStatus(detail) {
  return `TOA data in this document can't be read — nothing will be changed. (${detail})`;
}

// cool.dialog.open resolves {cancelled, value}; return the payload or null when cancelled.
export function unwrapDialogResult(r) {
  if (!r || r.cancelled) return null;
  return r.value === undefined ? null : r.value;
}

// A reuse result {def_id} or a new/edited citation with non-blank fields.
export function validateMarkResult(r) {
  if (!r || typeof r !== 'object') return false;
  if (typeof r.def_id === 'string' && r.def_id) return true;
  const nz = (v) => typeof v === 'string' && v.trim() !== '';
  return nz(r.long_form) && nz(r.short_form) && nz(r.category);
}

// Marks of the same citation that remain linked in the document, excluding this one.
export function otherMarksCount(linked, defId, markName) {
  return linked.filter((l) => l.defId === defId && l.name !== markName).length;
}

export function removeMessage(longForm, others) {
  const note = others > 0
    ? `\n\n(${others} other mark${others === 1 ? '' : 's'} of this citation will remain.)`
    : '';
  return `Remove the citation mark for:\n\n${longForm}\n\nThe text will remain in the document; only the mark will be removed.${note}`;
}

export const WORD_SAVE_HINT = 'Highlights were cleared by a Word save. Tap to restore.';

export function hintVisible(data, highlightOn) {
  return !!data && data.highlights_on === true && highlightOn === false;
}

export function toggleLabel(highlightOn) {
  if (highlightOn === true) return 'Highlights: On';
  if (highlightOn === false) return 'Highlights: Off';
  return 'Highlights';
}
