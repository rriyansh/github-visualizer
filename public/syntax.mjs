// A display-only lexer, not a parser. All returned text is verbatim source.
const MAX_SOURCE = 256 * 1024;
const MAX_TOKENS = 12000;
const grammar = (keywords, literals, options = {}) => ({
  keywords: new Set(keywords.split(' ')),
  literals: new Set(literals.split(' ')),
  quotes: '"\'',
  ...options,
});

const layouts = {
  python: grammar('and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield match case', 'None True False', { hash: true, triple: true }),
  js: grammar('as async await break case catch class const continue debugger default delete do else enum export extends finally for from function if implements import in instanceof interface keyof let new of package private protected public readonly return satisfies static super switch this throw try type typeof var void while with yield', 'false null true undefined NaN Infinity', { slash: true, quotes: "\"'\x60" }),
  json: grammar('', 'true false null', { quotes: '"' }),
  shell: grammar('case do done elif else esac export fi for function if in local readonly return select set then time trap unset until while', 'true false', { hash: true, quotes: "\"'\x60", shell: true }),
  c: grammar('auto break case char const continue default do double else enum extern float for goto if inline int long register return short signed sizeof static struct switch typedef union unsigned void volatile while bool constexpr using namespace class public private protected template virtual', 'true false NULL nullptr', { slash: true }),
  go: grammar('break case chan const continue default defer else fallthrough for func go goto if import interface map package range return select struct switch type var', 'true false nil iota', { slash: true, quotes: "\"'\x60" }),
  rust: grammar('as async await break const continue crate dyn else enum extern fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait type unsafe use where while', 'true false None Some Ok Err', { slash: true, rust: true }),
};

const names = new Map([
  ...['py', 'pyw', 'pyi'].map(ext => [ext, 'python']),
  ...['js', 'jsx', 'mjs', 'cjs', 'ts', 'tsx', 'mts', 'cts'].map(ext => [ext, 'js']),
  ...['sh', 'bash', 'zsh'].map(ext => [ext, 'shell']),
  ...['c', 'h', 'cpp', 'cc', 'hpp', 'cxx'].map(ext => [ext, 'c']),
  ['json', 'json'], ['go', 'go'], ['rs', 'rust'],
]);

const word = /[$_\p{ID_Start}][$_\p{ID_Continue}]*/uy;
const number = /(?:0[xX][0-9a-fA-F_]+|0[bB][01_]+|0[oO][0-7_]+|\d(?:[\d_]*)(?:\.[\d_]*)?(?:[eE][+-]?[\d_]+)?|\.\d[\d_]*(?:[eE][+-]?[\d_]+)?)/y;
const operators = '+-=!*/%<>|&^~?:';

function endOfLine(source, index) {
  while (index < source.length && source[index] !== '\r' && source[index] !== '\n') index++;
  return index;
}

function stringEnd(source, index, delimiter, multiline, escapes) {
  for (let i = index; i < source.length; i++) {
    if (source.startsWith(delimiter, i)) return i + delimiter.length;
    if (!multiline && (source[i] === '\r' || source[i] === '\n')) return i;
    if (escapes && source[i] === '\\' && i + 1 < source.length) {
      // Treat CRLF after a backslash as a single continued newline.
      i += source[i + 1] === '\r' && source[i + 2] === '\n' ? 2 : 1;
    }
  }
  return source.length;
}

/**
 * Return [verbatim text, fixed token kind] pairs for a repository file.
 * Render text with textContent/createTextNode, never as markup.
 */
export function tokenizeSyntax(source, filename = '') {
  if (source === '') return [];
  const base = filename.toLowerCase().split('/').pop();
  const extension = base.includes('.') ? base.slice(base.lastIndexOf('.') + 1) : '';
  const detected = ['.bashrc', '.zshrc', '.bash_profile'].includes(base) ? 'shell' : names.get(extension);
  const mode = layouts[detected];
  if (!mode || source.length > MAX_SOURCE) return [[source, 'plain']];

  const result = [];
  let plainStart = 0;
  let i = 0;
  while (i < source.length && result.length < MAX_TOKENS - 2) {
    const a = source[i];
    const b = source[i + 1];
    let end = i + 1;
    let kind;
    if ((mode.hash && a === '#' && (!mode.shell || i === 0 || /[\s;|&()]/.test(source[i - 1]))) || (mode.slash && a === '/' && b === '/')) {
      end = endOfLine(source, i + 1);
      kind = 'comment';
    } else if (mode.slash && a === '/' && b === '*') {
      end = i + 2;
      let depth = 1;
      while (end < source.length && depth > 0) {
        if (source.startsWith('*/', end)) { depth--; end += 2; }
        else if (mode.rust && source.startsWith('/*', end)) { depth++; end += 2; }
        else end++;
      }
      kind = 'comment';
    } else if (mode.quotes.includes(a) && !(mode.rust && a === "'" && /[A-Za-z_]/.test(b ?? '') && source[i + 2] !== "'")) {
      const delimiter = mode.triple && source.startsWith(a.repeat(3), i) ? a.repeat(3) : a;
      end = stringEnd(source, i + delimiter.length, delimiter, delimiter.length === 3 || a === '\x60' || mode.shell, !(mode.shell && a === "'") && !(detected === 'go' && a === '\x60'));
      kind = 'string';
    } else {
      word.lastIndex = number.lastIndex = i;
      const identifier = word.exec(source)?.[0];
      if (identifier) {
        end = i + identifier.length;
        if (mode.keywords.has(identifier)) kind = 'keyword';
        else if (mode.literals.has(identifier)) kind = 'literal';
      } else {
        const digits = number.exec(source)?.[0];
        if (digits) {
          end = i + digits.length;
          kind = 'number';
        } else if (operators.includes(a)) {
          kind = 'operator';
        }
      }
    }
    if (kind) {
      if (plainStart < i) result.push([source.slice(plainStart, i), 'plain']);
      result.push([source.slice(i, end), kind]);
      plainStart = end;
    }
    i = end;
  }
  if (plainStart < source.length) result.push([source.slice(plainStart), 'plain']);
  return result;
}
