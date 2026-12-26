/**
 * ESM syntax check.
 *
 * src/ is loaded by the browser as native ES modules, but package.json has no
 * "type": "module" (serve.js is CommonJS), so `node --check` would parse these
 * files as CJS and report spurious "import outside a module" errors.
 *
 * This copies each file to a .mjs scratch copy and checks that instead.
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..', 'src');
const SCRATCH = path.join(os.tmpdir(), 'jsstation-esmcheck-' + process.pid);
fs.mkdirSync(SCRATCH, { recursive: true });

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (e.name.endsWith('.js')) out.push(p);
  }
  return out;
}

const files = walk(ROOT);
let bad = 0;

for (const f of files) {
  const dst = path.join(SCRATCH, path.basename(f, '.js') + '.mjs');
  fs.copyFileSync(f, dst);
  try {
    execFileSync(process.execPath, ['--check', dst], { stdio: 'pipe' });
  } catch (err) {
    bad++;
    console.log(`FAIL ${path.relative(path.join(__dirname, '..'), f)}`);
    console.log('     ' + String(err.stderr).split('\n').slice(0, 6).join('\n     '));
  }
  fs.unlinkSync(dst);
}

fs.rmdirSync(SCRATCH);

if (bad === 0) console.log(`ALL SYNTAX OK — ${files.length} modules checked as ESM`);
else { console.log(`\n${bad}/${files.length} module(s) failed to parse`); process.exit(1); }
