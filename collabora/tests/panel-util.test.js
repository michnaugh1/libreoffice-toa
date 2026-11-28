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

import { parseThreshold, validThreshold, pagesByMarkId, driftWarning, builtMessage, DUPLICATE_TABLE_MESSAGE, NO_MARKS_STATUS, NO_PAGES_STATUS } from '../toa/js/panel-util.js';

test('parseThreshold accepts integers 1-99 only', () => {
  assert.equal(parseThreshold('5'), 5);
  assert.equal(parseThreshold(' 12 '), 12);
  assert.equal(parseThreshold('1'), 1);
  assert.equal(parseThreshold('99'), 99);
  for (const bad of ['0', '100', '-1', '2.5', '', 'abc', '5x', null, undefined, '1e1']) assert.equal(parseThreshold(bad), null, String(bad));
});

test('validThreshold', () => {
  assert.equal(validThreshold(5), true);
  assert.equal(validThreshold(0), false);
  assert.equal(validThreshold(100), false);
  assert.equal(validThreshold(2.5), false);
  assert.equal(validThreshold('5'), false);
});

test('pagesByMarkId maps linked marks to pages', () => {
  assert.deepEqual(pagesByMarkId([{ markId: 'a', page: 3 }, { markId: 'b', page: null }, { markId: 'c', page: 7 }]), { a: 3, b: null, c: 7 });
});

test('build messages', () => {
  assert.equal(driftWarning(1), "1 marked citation won't appear in the table. Fix them under ⚠ Needs attention first, or build anyway?");
  assert.equal(driftWarning(3), "3 marked citations won't appear in the table. Fix them under ⚠ Needs attention first, or build anyway?");
  assert.equal(builtMessage(1), 'Table inserted (1 entry)');
  assert.equal(builtMessage(12), 'Table inserted (12 entries)');
  assert.equal(builtMessage(12, 1), 'Table inserted (12 entries) — 1 citation skipped (no page number).');
  assert.equal(builtMessage(12, 2), 'Table inserted (12 entries) — 2 citations skipped (no page number).');
  assert.ok(DUPLICATE_TABLE_MESSAGE.startsWith('A Table of Authorities has already been inserted'));
  assert.ok(DUPLICATE_TABLE_MESSAGE.endsWith('insert a new table?'));
  assert.equal(NO_MARKS_STATUS, 'No citations are marked in this document yet.');
  assert.equal(NO_PAGES_STATUS, "Couldn't determine page numbers for any citations.");
});

import { createReadGate } from '../toa/js/panel-util.js';

test('read gate: out-of-order completion discards the older read', () => {
  const g = createReadGate();
  const r1 = g.start();
  const r2 = g.start();
  assert.equal(g.accept(r2), true);
  assert.equal(g.accept(r1), false);
});

test('read gate: in-order completions are both applied', () => {
  const g = createReadGate();
  const r1 = g.start();
  assert.equal(g.accept(r1), true);
  const r2 = g.start();
  assert.equal(g.accept(r2), true);
  assert.equal(g.accept(r2), false);
});

import { versionDir, dialogUrl } from '../toa/js/panel-util.js';

test('versionDir finds the v<ver> segment after /extensions/<id>/', () => {
  assert.equal(versionDir('/browser/201368fc8d/extensions/toa/va1b2c3-17000/panel.html'), 'va1b2c3-17000');
  assert.equal(versionDir('/browser/x/extensions/toa/v1/dialogs/mark.html'), 'v1');
  assert.equal(versionDir('/extensions/toa/index.html'), '');
  assert.equal(versionDir(undefined), '');
});

test('dialogUrl prefixes the version dir, or not when unversioned', () => {
  assert.equal(dialogUrl('/b/extensions/toa/vabc/panel.html', 'mark'), 'vabc/dialogs/mark.html');
  assert.equal(dialogUrl('/b/extensions/toa/panel.html', 'mark'), 'dialogs/mark.html');
});
