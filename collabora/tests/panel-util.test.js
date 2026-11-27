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
