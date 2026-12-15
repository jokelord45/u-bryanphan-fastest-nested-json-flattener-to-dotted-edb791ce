// Fastest nested JSON flattener to dotted CSV (Node, stdlib only).
// Reads the single /input/<id>.in (or $MAKEFUN_INPUT_DIR), writes /output/<id>.out.
//
// Native JSON.parse does the decoding. Flattening walks each row once,
// interning dotted column names in a key-path trie (a Map per trie node), so
// repeated key paths never rebuild or re-hash the full dotted string; the
// dotted name is materialised once, when a column is first seen. Each row is
// kept as flat [columnIndex, csvCell] pairs with the cell already CSV-escaped.
// At the end the column names are sorted with JavaScript's default string
// order, indices are remapped to header positions, and each row is assembled
// into a pre-sized array and joined once.
const fs = require('node:fs');
const path = require('node:path');

const inDir = process.env.MAKEFUN_INPUT_DIR || '/input';
const outDir = process.env.MAKEFUN_OUTPUT_DIR || '/output';
const name = fs.readdirSync(inDir).find((f) => f.endsWith('.in'));
const rows = JSON.parse(fs.readFileSync(path.join(inDir, name), 'utf8'));

const colNames = []; // column index -> dotted name
const colByName = new Map(); // dotted name -> column index
// Trie node: { kids: Map<key, node>, col: column index or -1, name: dotted prefix }
const root = { kids: new Map(), col: -1, name: '' };

function escapeCell(s) {
  // Quote exactly when the field holds a comma, quote, LF or CR.
  if (
    s.indexOf(',') === -1 &&
    s.indexOf('"') === -1 &&
    s.indexOf('\n') === -1 &&
    s.indexOf('\r') === -1
  ) {
    return s;
  }
  return '"' + s.replace(/"/g, '""') + '"';
}

const outRows = new Array(rows.length);

for (let r = 0; r < rows.length; r++) {
  const pairs = [];
  // Iterative walk: stack of [object, trieNode].
  const stack = [[rows[r], root]];
  while (stack.length !== 0) {
    const [obj, node] = stack.pop();
    for (const key in obj) {
      const v = obj[key];
      let child = node.kids.get(key);
      if (child === undefined) {
        child = {
          kids: new Map(),
          col: -1,
          name: node === root ? key : node.name + '.' + key,
        };
        node.kids.set(key, child);
      }
      if (v !== null && typeof v === 'object' && !Array.isArray(v)) {
        // Nested plain object: flatten into it. An empty object adds nothing.
        stack.push([v, child]);
      } else {
        if (child.col === -1) {
          // A dotted key ({"a.b":1}) and a nested path ({"a":{"b":2}}) name
          // the same column, so resolve through the name map on first sight.
          let idx = colByName.get(child.name);
          if (idx === undefined) {
            idx = colNames.length;
            colByName.set(child.name, idx);
            colNames.push(child.name);
          }
          child.col = idx;
        }
        let cell;
        if (v === null) cell = '';
        else if (typeof v === 'string') cell = escapeCell(v);
        else if (typeof v === 'object') cell = escapeCell(JSON.stringify(v));
        else cell = String(v); // number or boolean: never needs quoting
        pairs.push(child.col, cell);
      }
    }
  }
  outRows[r] = pairs;
}

const nCols = colNames.length;
const sorted = colNames.slice().sort(); // default UTF-16 code-unit order
const posOfCol = new Int32Array(nCols);
for (let i = 0; i < nCols; i++) posOfCol[colByName.get(sorted[i])] = i;

const lines = new Array(rows.length + 1);
lines[0] = sorted.map(escapeCell).join(',');
for (let r = 0; r < rows.length; r++) {
  const pairs = outRows[r];
  const cells = new Array(nCols).fill('');
  for (let i = 0; i < pairs.length; i += 2) {
    cells[posOfCol[pairs[i]]] = pairs[i + 1];
  }
  lines[r + 1] = cells.join(',');
}

fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(
  path.join(outDir, name.replace(/\.in$/, '.out')),
  lines.join('\n') + '\n'
);
