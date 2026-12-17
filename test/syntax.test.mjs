import test from 'node:test';
import assert from 'node:assert/strict';
import { tokenizeSyntax } from '../public/syntax.mjs';

test('highlights Python imports, multiline strings, numbers, and comments', () => {
  const source = "from α import beta\r\nmessage = '''first\nsecond'''\r\nn = 3.5 # note\nok = True\n";
  const tokens = tokenizeSyntax(source, 'src/Example.PY');
  assert.equal(tokens.map(([text]) => text).join(''), source);
  assert.deepEqual(tokens.filter(([, kind]) => kind !== 'plain'), [
    ['from', 'keyword'], ['import', 'keyword'], ['=', 'operator'],
    ["'''first\nsecond'''", 'string'], ['=', 'operator'], ['3.5', 'number'],
    ['# note', 'comment'], ['=', 'operator'], ['True', 'literal'],
  ]);
});

test('recognizes common filename extensions and language-specific syntax', () => {
  for (const [filename, source, expected] of [
    ['api.ts', 'interface Item {} /* note */', [['interface', 'keyword'], ['/* note */', 'comment']]],
    ['settings.json', '{"x":true}', [['"x"', 'string'], ['true', 'literal']]],
    ['.bashrc', 'echo $# # note', [['# note', 'comment']]],
    ['main.c', 'int x = 0xF;', [['int', 'keyword'], ['0xF', 'number']]],
    ['main.go', 'package main', [['package', 'keyword']]],
    ['lib.rs', '/* x /* y */ x */ fn main()', [['/* x /* y */ x */', 'comment'], ['fn', 'keyword']]],
  ]) {
    const tokens = tokenizeSyntax(source, filename);
    assert.equal(tokens.map(([text]) => text).join(''), source);
    for (const item of expected) assert(tokens.some(token => token[0] === item[0] && token[1] === item[1]));
  }
});

test('preserves Unicode, markup-like text, escaped strings, and malformed code exactly', () => {
  const value = 'const 𝓧 = "q\\"<img src=x>";\r\n😃// note\r\n"unfinished\n/* still open';
  for (const file of ['x.js', 'x.py', 'x.json', 'x.sh', 'x.rs']) {
    const tokens = tokenizeSyntax(value, file);
    assert.equal(tokens.map(([text]) => text).join(''), value);
    assert(tokens.every(([t]) => t.length > 0));
  }
  assert.deepEqual(tokenizeSyntax(value, 'constructor'), [[value, 'plain']]);
  assert.deepEqual(tokenizeSyntax('', 'x.js'), []);
});

test('caps token output and leaves large input and the remaining tail verbatim', () => {
  const dense = '+ '.repeat(100000);
  const tokens = tokenizeSyntax(dense, 'x.js');
  assert(tokens.length <= 12000);
  assert.equal(tokens.map(([text]) => text).join(''), dense);
  const large = 'x'.repeat(256 * 1024 + 1);
  assert.deepEqual(tokenizeSyntax(large, 'x.js'), [[large, 'plain']]);
});
