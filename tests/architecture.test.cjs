const assert = require('node:assert/strict');
const { test } = require('node:test');
const path = require('node:path');
const ts = require('typescript');

// Resolve aliases and relative imports to the same boundary before checking them.
const root = process.cwd();
const config = ts.readConfigFile(path.join(root, 'tsconfig.json'), ts.sys.readFile);
const { options } = ts.parseJsonConfigFileContent(config.config, ts.sys, root);
const ui = path.join(root, 'src', 'ui');
function forbidden(source, specifier) {
  const target = ts.resolveModuleName(specifier, source, options, ts.sys).resolvedModule;
  if (!target) return false; // The type checker reports unresolved imports.
  const relative = path.relative(path.join(root, 'src'), target.resolvedFileName);
  return ['features', 'app', 'database', 'api'].includes(relative.split(path.sep)[0]);
}

test('UI boundary recognises application imports but permits shared controls', () => {
  const source = path.join(ui, 'Button.tsx');
  assert.equal(forbidden(source, './theme'), false);
  assert.equal(forbidden(source, '@/app/index'), true);
  assert.equal(forbidden(source, '@/features/foundation/ShellScreen'), true);
  assert.equal(forbidden(source, '../app/index'), true);
});

test('shared UI does not import routes, features, storage or API code', () => {
  const files = ts.sys.readDirectory(ui, ['.ts', '.tsx']);
  assert.ok(files.length > 0);
  const violations = [];
  for (const source of files) {
    const imports = ts.preProcessFile(ts.sys.readFile(source), true, true).importedFiles;
    for (const { fileName } of imports) {
      if (forbidden(source, fileName)) violations.push(path.relative(root, source) + ' -> ' + fileName);
    }
  }
  assert.deepEqual(violations, []);
});

test('route files stay focused on navigation and feature entry points', () => {
  const routes = path.join(root, 'src', 'app');
  const files = ts.sys.readDirectory(routes, ['.tsx']).filter(file => path.basename(file) !== '_layout.tsx');
  assert.ok(files.length > 0);
  const violations = [];
  for (const source of files) {
    const imports = ts.preProcessFile(ts.sys.readFile(source), true, true).importedFiles;
    for (const { fileName } of imports) {
      if (!fileName.startsWith('@/features/') && !fileName.startsWith('expo-router')) {
        violations.push(path.relative(root, source) + ' -> ' + fileName);
      }
    }
  }
  assert.deepEqual(violations, []);
});
