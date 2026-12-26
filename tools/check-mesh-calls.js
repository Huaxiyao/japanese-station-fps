/**
 * Static sanity check for the mesh() helper signature.
 *
 * mesh(geometry, material, options?)
 *
 * A whole class of bugs (passing raw dimensions instead of a geometry) is
 * invisible to node --check, so we parse each call site's top-level argument
 * list and flag any whose 2nd argument is a bare numeric expression or whose
 * argument count is wrong.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', 'src');

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (e.name.endsWith('.js')) out.push(p);
  }
  return out;
}

/** Split a call's argument list on top-level commas. */
function splitArgs(src, openIdx) {
  const args = [];
  let depth = 0, cur = '', inStr = null, tpl = 0;
  for (let i = openIdx; i < src.length; i++) {
    const c = src[i];
    const prev = src[i - 1];
    if (inStr) {
      cur += c;
      if (c === inStr && prev !== '\\') inStr = null;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') { inStr = c; cur += c; continue; }
    if (c === '(' || c === '[' || c === '{') depth++;
    if (c === ')' || c === ']' || c === '}') {
      depth--;
      if (depth === 0) { args.push(cur.trim()); return args; }
    }
    if (c === ',' && depth === 1) { args.push(cur.trim()); cur = ''; continue; }
    cur += c;
  }
  return args;
}

const GEOMETRY_FACTORIES = [
  /\bnew\s+THREE\.\w*Geometry\b/,
  /\b(roundedBox|tapered|lathe|groundPlane|planeGeo|boxGeo)\s*\(/,
];

const MATERIAL_FACTORIES =
  /\bnew\s+THREE\.\w*Material\b/;
const MATERIAL_GETTERS =
  /\bM\.[a-zA-Z0-9_]+\s*\(/;

const issues = [];

for (const file of walk(ROOT)) {
  const src = fs.readFileSync(file, 'utf8');
  const rel = path.relative(path.join(__dirname), file);

  const re = /\bmesh\(/g;
  let m;
  while ((m = re.exec(src)) !== null) {
    // Skip our own definition in Utils.js.
    if (/function\s+mesh\s*\(/.test(src.slice(Math.max(0, m.index - 30), m.index + 10))) continue;

    const openIdx = m.index + 'mesh'.length;
    const args = splitArgs(src, openIdx);
    if (args.length < 2 || args.length > 3) {
      issues.push({ file: rel, line: src.slice(0, m.index).split('\n').length, args, kind: 'arity' });
      continue;
    }

    const geo = args[0];
    const mat = args[1];

    const geoLooksRight = GEOMETRY_FACTORIES.some((r) => r.test(geo));    const matIsNumber = /^[\s\d.\-+*/()]+$/.test(mat) && /[\d]/.test(mat);

    if (matIsNumber) {
      issues.push({ file: rel, line: src.slice(0, m.index).split('\n').length, args, kind: 'number-as-material' });
    } else if (!geoLooksRight) {
      issues.push({ file: rel, line: src.slice(0, m.index).split('\n').length, args, kind: 'unknown-geometry' });
    }
  }
}

if (!issues.length) {
  console.log('mesh() call sites: all look well-formed');
} else {
  console.log(`${issues.length} suspicious mesh() call site(s):\n`);
  for (const i of issues) {
    const a = i.args.map((x) => x.replace(/\s+/g, ' ').slice(0, 70));
    console.log(`  [${i.kind}] ${i.file}:${i.line}`);
    a.forEach((x, n) => console.log(`      arg${n}: ${x}`));
  }
}
