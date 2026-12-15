import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeBooks, parseBackup, importBook, serialize } from '../storage.js';

const note = { id: 'n', title: '夏天', body: '拾光 🌸', source: '一段聊天', created: '2026-12-15', paper: 1 };
const paper = { id: 'p-a', name: '信纸', src: 'data:image/png;base64,iVBORw0KGgo=' };
const custom = { ...note, paper: paper.id };
const book = (notes = [], papers = []) => ({ notes, papers });
const base = book([note]);

test('old backups get fresh IDs, and invalid built-in page numbers fall back to page 1', () => {
    const old = { format: 'tasty-notebook', version: 1, notes: [{ ...note, paper: 12 }] };
    const parsed = parseBackup(JSON.stringify(old));
    assert.equal(parsed.notes[0].paper, 1);
    assert.notEqual(parsed.notes[0].id, note.id);
    assert.deepEqual(parsed.papers, []);
});

test('server loads preserve identity, imports remap references and deduplicate repeated backups', () => {
    const backup = serialize(book([custom], [paper]));
    assert.equal(parseBackup(backup, true).notes[0].id, note.id);
    const restored = importBook(book(), parseBackup(backup));
    assert.notEqual(restored.papers[0].id, paper.id);
    assert.equal(restored.notes[0].paper, restored.papers[0].id);
    assert.equal(restored.notes[0].body, note.body);
    assert.deepEqual(importBook(restored, parseBackup(backup)), restored);
});

test('reject missing images, non-image data, duplicate ids and malformed notes', () => {
    for (const invalid of [
        book([custom]), book([custom], [{ ...paper, src: 'data:text/html;base64,SGVsbG8=' }]),
        book([note, note]), book([{ ...note, body: 3 }]),
    ]) assert.throws(() => parseBackup(serialize(invalid), true));
});

test('apply independent edits and preserve old browser entries during first sync', () => {
    const extra = { ...note, id: 'b' };
    const edit = { ...note, title: '新标题' };
    assert.deepEqual(mergeBooks(book(), base, book([extra])), book([note, extra]));
    assert.deepEqual(mergeBooks(base, book([edit]), book([extra, note])), book([extra, edit]));
    assert.deepEqual(mergeBooks(base, base, book()), book());
    assert.deepEqual(mergeBooks(base, book(), base), book());
    assert.deepEqual(mergeBooks(base, book(), book([edit])), book([edit]));
});

test('two edits to the same note keep both bodies, and field order alone is not a conflict', () => {
    const local = book([{ ...note, body: 'A' }]);
    const remote = book([{ ...note, body: 'B' }]);
    const merged = mergeBooks(base, local, remote);
    assert.deepEqual(merged.notes.map(n => n.body), ['A', 'B']);
    assert.notEqual(merged.notes[0].id, note.id);
    const reordered = book([{ paper: 1, ...note }]);
    assert.deepEqual(mergeBooks(base, local, reordered), local);
});

test('a paper removed elsewhere remains available to pending edits that use it', () => {
    assert.deepEqual(mergeBooks(book([note], [paper]), book([custom], [paper]), base), book([custom], [paper]));
    assert.deepEqual(mergeBooks(book([], [paper]), book(), book([], [paper])), book());
});
