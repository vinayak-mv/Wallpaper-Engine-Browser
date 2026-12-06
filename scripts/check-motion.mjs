import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';

// Test the production CSS, where Vite can normalize 300ms to .3s.
const stylesheet = fs.readdirSync('dist/assets').find(file => file.endsWith('.css'));
assert.ok(stylesheet, 'Run npm run build before checking motion');
const css = fs.readFileSync(`dist/assets/${stylesheet}`, 'utf8');
const durations = new Map();
for (const token of ['panel', 'dialog', 'exit', 'results']) {
  const value = css.match(new RegExp(`--duration-${token}:([^;}]+)`))?.[1];
  assert.ok(value, `Missing duration token for ${token}`);
  durations.set(`--duration-${token}`, value);
}

const root = { dataset: {} };
globalThis.document = { documentElement: root, addEventListener() {} };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {} });
globalThis.innerHeight = 900;
globalThis.getComputedStyle = () => ({
  opacity: '1',
  transform: 'none',
  getPropertyValue: token => durations.get(token) ?? ({
    '--ease-out': 'cubic-bezier(0.23, 1, 0.32, 1)',
    '--closed-transform': 'translateX(100%)',
  }[token] || ''),
});

const source = fs.readFileSync('src/motion.ts', 'utf8');
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
});
const { animateSurface, revealResults } = await import(
  `data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`
);

let actualDuration;
const element = {
  animate(_frames, options) {
    actualDuration = options.duration;
    return { cancel() {} };
  },
  getBoundingClientRect: () => ({ top: 100, bottom: 300 }),
};
for (const [token, expected] of [['panel', 240], ['dialog', 300], ['exit', 200]]) {
  animateSurface(element, true, false, `--duration-${token}`, () => {});
  assert.equal(actualDuration, expected, `${token} duration from production CSS`);
}
revealResults({ querySelectorAll: () => [element] });
assert.equal(actualDuration, 280, 'Results duration from production CSS');

for (const value of ['300ms', '.3s', '0.3s']) {
  durations.set('--duration-dialog', value);
  animateSurface(element, true, false, '--duration-dialog', () => {});
  assert.equal(actualDuration, 300, `CSS time ${value} converts to milliseconds`);
}
console.log('Motion checks passed for production CSS and ms/s time units.');
