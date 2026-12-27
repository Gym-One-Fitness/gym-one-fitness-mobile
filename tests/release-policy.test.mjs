import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { scanDirectory, validateEasConfig } from '../scripts/check-release-policy.mjs';

const eas = JSON.parse(readFileSync('eas.json', 'utf8'));

test('release profiles are internal only and expose no production or secret settings', () => {
  assert.equal(validateEasConfig(eas), true);
  const clone = () => structuredClone(eas);
  const cases = [
    [value => { value.submit = {}; }, /store submission/],
    [value => { value.build.production = { distribution: 'store' }; }, /only development and test/],
    [value => { value.build.test.distribution = 'store'; }, /internal distribution/],
    [value => { value.build.test.environment = 'production'; }, /protected EAS test environment/],
    [value => { value.build.test.env.EXPO_TOKEN = 'unsafe'; }, /only APP_VARIANT|secret-like/],
    [value => { value.build.test.env.APP_VARIANT = 'development'; }, /APP_VARIANT=test/],
    [value => { value.build.development.developmentClient = false; }, /development client/],
    [value => { delete value.cli.appVersionSource; }, /local app version/],
  ];
  for (const [mutate, expected] of cases) {
    const value = clone();
    mutate(value);
    assert.throws(() => validateEasConfig(value), expected);
  }
});

test('secret scanner rejects credential files and content but allows .env.example', () => {
  const root = mkdtempSync(join(tmpdir(), 'gym-release-policy-'));
  try {
    writeFileSync(join(root, '.env.example'), '# EXPO_PUBLIC_API_ORIGIN=\n');
    writeFileSync(join(root, 'safe.txt'), 'public documentation only\n');
    assert.deepEqual(scanDirectory(root), []);
    writeFileSync(join(root, '.env.local'), 'public documentation only\n');
    writeFileSync(join(root, 'signing.p12'), 'binary placeholder');
    writeFileSync(join(root, 'notes.txt'), '-----BEGIN ' + 'PRIVATE KEY-----\nplaceholder\n');
    writeFileSync(join(root, 'token.txt'), 'ghp_' + 'a'.repeat(36));
    const names = scanDirectory(root).join('\n');
    assert.match(names, /\.env\.local: forbidden credential or environment filename/);
    assert.match(names, /signing\.p12: forbidden credential or environment filename/);
    assert.match(names, /notes\.txt: private key content found/);
    assert.match(names, /token\.txt: GitHub token content found/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('repository meets release policy', () => {
  const result = spawnSync(process.execPath, ['scripts/check-release-policy.mjs'], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Release policy passed/);
});

test('branch and pull-request quality runs required checks without secrets or EAS builds', () => {
  const workflow = readFileSync('.github/workflows/quality.yml', 'utf8');
  for (const command of [
    'npm ci', 'npm run check', 'npm test -- --preset jest-expo/android',
    'node --test .github/scripts/check-pr.test.mjs', 'npm run api:verify',
    'npm run release:check', 'npm run release:test',
  ]) assert.ok(workflow.includes(command), command);
  assert.match(workflow, /branches: \[dev, test\]/);
  assert.doesNotMatch(workflow, /secrets\.|eas build|write-all|contents: write/);
  assert.match(workflow, /persist-credentials: false/);
});

test('internal build is confined to reviewed push on test with protected environment and pinned tools', () => {
  const workflow = readFileSync('.github/workflows/internal-build.yml', 'utf8');
  assert.match(workflow, /^on:\n  push:\n    branches: \[test\]/m);
  assert.doesNotMatch(workflow, /\bpull_request\b|\bworkflow_dispatch\b|\bworkflow_run\b/);
  assert.match(workflow, /if: github\.ref == 'refs\/heads\/test'/);
  assert.match(workflow, /environment: test/);
  assert.match(workflow, /EXPO_TOKEN: \$\{\{ secrets\.EXPO_TOKEN \}\}/);
  assert.match(workflow, /EAS_CLI_VERSION: 28\.5\.0/);
  assert.match(workflow, /--profile test --non-interactive --wait --json/);
  assert.doesNotMatch(workflow, /--profile (?:production|preview)|submit|contents: write|write-all/);
  assert.ok(workflow.match(/uses: actions\/[a-z-]+@[0-9a-f]{40}/g)?.length >= 4);
  assert.match(workflow, /cancel-in-progress: false/);
});

test('metadata workflow stays read-only and uses no secrets', () => {
  const workflow = readFileSync('.github/workflows/engineering.yml', 'utf8');
  assert.match(workflow, /permissions:\n  contents: read\n  issues: read\n  pull-requests: read/);
  assert.doesNotMatch(workflow, /\$\{\{\s*secrets\.|contents: write|write-all/);
});
