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
