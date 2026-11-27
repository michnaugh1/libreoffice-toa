import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  emptyData, parseToaData, serializeToaData, newId, markIdFromBookmark,
  allCategories, newIdWith, newDef, addMark, removeMark,
} from '../toa/js/model.js';

const readFixture = (n) => readFileSync(new URL('./fixtures/' + n, import.meta.url), 'utf8');

test('parse null gives empty data, no error', () => {
  const { data, error } = parseToaData(null);
  assert.equal(error, null);
  assert.deepEqual(data, emptyData());
});
test('parse reports error and keeps raw', () => {
  const { data, error } = parseToaData('{"citation_defs": {');
  assert.ok(error);
  assert.deepEqual(data, emptyData());
});
test('v1 migration groups identical citations into one def', () => {
  const { data } = parseToaData(readFixture('v1.json'));
  assert.equal(Object.keys(data.citation_defs).length, 2);
  assert.equal(Object.keys(data.citation_marks).length, 3);
  assert.equal('citations' in data, false);
});
test('v2 desktop JSON round-trips unchanged', () => {
  const raw = readFixture('v2.json').trim();
  assert.equal(serializeToaData(parseToaData(raw).data), raw);
});
test('serialize keeps non-ASCII literal', () => {
  const d = emptyData();
  newDef(d, { long_form: 'Mich. Comp. Laws § 600.2912a — “notice”', short_form: '§ 600.2912a', category: 'Statutes' });
  assert.match(serializeToaData(d), /§ 600\.2912a — “notice”/);
});
test('missing keys are defaulted', () => {
  const { data } = parseToaData('{"citation_defs":{},"citation_marks":{}}');
  assert.equal(data.passim_threshold, 5);
  assert.deepEqual(data.custom_categories, []);
  assert.equal(data.highlights_on, true);
});
test('removeMark drops orphaned def but keeps shared one', () => {
  const d = emptyData();
  const def = newDef(d, { long_form: 'L', short_form: 'S', category: 'Cases' });
  addMark(d, 'a'.repeat(32), def); addMark(d, 'b'.repeat(32), def);
  removeMark(d, 'a'.repeat(32));
  assert.ok(d.citation_defs[def]);
  removeMark(d, 'b'.repeat(32));
  assert.equal(d.citation_defs[def], undefined);
});
test('markIdFromBookmark accepts only exact TOA_<32hex>', () => {
  const id = '0123456789abcdef0123456789abcdef';
  assert.equal(markIdFromBookmark('TOA_' + id), id);
  assert.equal(markIdFromBookmark('TOA_' + id + ' Copy 1'), null);
  assert.equal(markIdFromBookmark('TOA_TABLE'), null);
});
test('newId is 32 lowercase hex', () => assert.match(newId(), /^[0-9a-f]{32}$/));
test('allCategories appends custom after defaults', () => {
  const d = emptyData(); d.custom_categories = ['Treatises'];
  assert.deepEqual(allCategories(d).slice(-2), ['Other Authorities', 'Treatises']);
});
test('newId falls back to getRandomValues when randomUUID is unavailable', () => {
  const fake = { getRandomValues: (a) => globalThis.crypto.getRandomValues(a) };
  assert.match(newIdWith(fake), /^[0-9a-f]{32}$/);
});
