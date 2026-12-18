import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rankCommandActions } from '../public/command-palette.mjs';

const action = (label, group, description, keywords) => ({ label, group, description, keywords, run() {} });

test('ranks exact names, filename segments, and incidental mentions as distinct signals', () => {
  const incidental = action('Documentation', 'Mode', 'Reference to HTTP');
  const basename = action('src/controllers/http', 'Files');
  const exact = action('HTTP', 'Modes');
  assert.deepEqual(rankCommandActions([incidental, basename, exact], 'http'), [exact, basename, incidental]);
});

test('finds all query terms across action kinds without dropping original display text', () => {
  const a = action('Résumé.mjs', 'Files', 'src/models/Résumé.mjs', ['server', 'entry']);
  const b = action('Résumé', 'Modules', 'packages/client');
  assert.deepEqual(rankCommandActions([b, a], 'files resume server'), [a]);
  assert.deepEqual(rankCommandActions([b, a], 'files client resume'), []);
});

test('honors action ordering, validates entries, and caps blank and ranked queries', () => {
  const commands = Array.from({ length: 75 }, (_, i) => action('File ' + (i + 1), 'Repository'));
  assert.deepEqual(rankCommandActions([null, { label: 'Bad' }, ...commands], ''), commands.slice(0, 30));
  assert.deepEqual(rankCommandActions(commands, 'repository', 100), commands.slice(0, 30));
  assert.deepEqual(rankCommandActions(commands, 'repository', 3), commands.slice(0, 3));
  assert.deepEqual(rankCommandActions(commands, 'repository', 0), []);
});
