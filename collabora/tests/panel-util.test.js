import test from 'node:test';
import assert from 'node:assert/strict';
import { debounce, truncate, markLabel, groupCount, parseErrorStatus } from '../toa/js/panel-util.js';

test('truncate collapses whitespace and cuts at 40 with ellipsis', () => {
  assert.equal(truncate('a  b\n c'), 'a b c');
  assert.equal(truncate('x'.repeat(40)), 'x'.repeat(40));
  assert.equal(truncate('x'.repeat(41)), 'x'.repeat(40) + '…');
  assert.equal(truncate(null), '');
});

test('markLabel includes page when known', () => {
  assert.equal(markLabel({ text: 'Brown', page: 3 }), 'p. 3  “Brown”');
  assert.equal(markLabel({ text: 'Brown', page: null }), '“Brown”');
});

test('groupCount sums marks', () => {
  assert.equal(groupCount({ defs: [{ marks: [1, 2] }, { marks: [3] }] }), 3);
});

test('parseErrorStatus wording', () => {
  assert.equal(parseErrorStatus('bad'),
    "TOA data in this document can't be read — nothing will be changed. (bad)");
});

test('debounce coalesces calls', () => {
  const q = []; let id = 0;
  const timers = { set: (f) => { q.push([++id, f]); return id; }, clear: (i) => { const k = q.findIndex((x) => x[0] === i); if (k >= 0) q.splice(k, 1); } };
  let n = 0;
  const d = debounce(() => { n++; }, 100, timers);
  d(); d(); d();
  assert.equal(q.length, 1);
  q[0][1]();
  assert.equal(n, 1);
});

import { unwrapDialogResult, validateMarkResult } from '../toa/js/panel-util.js';

test('unwrapDialogResult', () => {
  assert.equal(unwrapDialogResult(null), null);
  assert.equal(unwrapDialogResult(undefined), null);
  assert.equal(unwrapDialogResult({ cancelled: true }), null);
  assert.equal(unwrapDialogResult({ cancelled: true, value: 1 }), null);
  assert.deepEqual(unwrapDialogResult({ cancelled: false, value: { a: 1 } }), { a: 1 });
  assert.equal(unwrapDialogResult({ cancelled: false }), null);
});

test('validateMarkResult', () => {
  const ok = { long_form: 'a', short_form: 'b', category: 'Cases', def_id: null };
  assert.equal(validateMarkResult(ok), true);
  assert.equal(validateMarkResult({ def_id: 'abc' }), true);
  assert.equal(validateMarkResult(null), false);
  assert.equal(validateMarkResult({ ...ok, long_form: '  ' }), false);
  assert.equal(validateMarkResult({ ...ok, short_form: undefined }), false);
  assert.equal(validateMarkResult({ ...ok, category: '' }), false);
  assert.equal(validateMarkResult({ ...ok, long_form: 5 }), false);
});

import { otherMarksCount, removeMessage, hintVisible, toggleLabel, WORD_SAVE_HINT } from '../toa/js/panel-util.js';

test('otherMarksCount counts linked marks of the def minus this one', () => {
  const linked = [{ name: 'TOA_a', defId: 'd1' }, { name: 'TOA_b', defId: 'd1' }, { name: 'TOA_c', defId: 'd2' }];
  assert.equal(otherMarksCount(linked, 'd1', 'TOA_a'), 1);
  assert.equal(otherMarksCount(linked, 'd2', 'TOA_c'), 0);
  assert.equal(otherMarksCount([], 'd1', 'TOA_a'), 0);
});

test('removeMessage wording and singular/plural', () => {
  const base = 'Remove the citation mark for:\n\nBrown v. Board\n\nThe text will remain in the document; only the mark will be removed.';
  assert.equal(removeMessage('Brown v. Board', 0), base);
  assert.equal(removeMessage('Brown v. Board', 1), base + '\n\n(1 other mark of this citation will remain.)');
  assert.equal(removeMessage('Brown v. Board', 3), base + '\n\n(3 other marks of this citation will remain.)');
});

test('hintVisible only when data says on but style is off', () => {
  assert.equal(hintVisible({ highlights_on: true }, false), true);
  assert.equal(hintVisible({ highlights_on: true }, true), false);
  assert.equal(hintVisible({ highlights_on: true }, null), false);
  assert.equal(hintVisible({ highlights_on: false }, false), false);
  assert.equal(hintVisible(null, false), false);
  assert.equal(WORD_SAVE_HINT, 'Highlights were cleared by a Word save. Tap to restore.');
});

test('toggleLabel', () => {
  assert.equal(toggleLabel(true), 'Highlights: On');
  assert.equal(toggleLabel(false), 'Highlights: Off');
  assert.equal(toggleLabel(null), 'Highlights');
});
