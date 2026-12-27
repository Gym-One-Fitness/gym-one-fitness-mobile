import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { findingsForFile, scanDirectory, scanTracked, validateEasConfig } from '../scripts/check-release-policy.mjs';

const eas = JSON.parse(readFileSync('eas.json', 'utf8'));
const read = path => readFileSync(path, 'utf8');
const occurrences = (text, pattern) => (text.match(new RegExp(pattern, 'g')) ?? []).length;

function assertPinnedActions(workflow) {
  const uses = [...workflow.matchAll(/uses: (\S+)/g)].map(match => match[1]);
  assert.ok(uses.length > 0, 'workflow should use actions');
  for (const action of uses) assert.match(action, /^actions\/[a-z-]+@[0-9a-f]{40}$/, action);
}

function assertReadOnly(workflow) {
  assert.match(workflow, /^permissions:\n  contents: read/m);
  assert.doesNotMatch(workflow, /\b(?:contents|issues|pull-requests|packages|actions|deployments|id-token):\s*write\b|write-all/);
}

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

test('secret scanner rejects every supported credential pattern and credential file', () => {
  assert.deepEqual(findingsForFile('.env.example', '# EXPO_PUBLIC_API_ORIGIN=\n'), []);
  assert.deepEqual(findingsForFile('safe.txt', 'public documentation only\n'), []);
  const fixtures = [
    ['private key content found', '-----BEGIN ' + 'PRIVATE KEY-----'],
    ['GitHub token content found', 'ghp_' + 'a'.repeat(36)],
    ['GitHub fine-grained token content found', 'github_pat_' + 'b'.repeat(30)],
    ['Expo token assignment content found', 'EXPO_TOKEN=' + 'c'.repeat(20)],
  ];
  for (const [expected, content] of fixtures) {
    assert.match(findingsForFile('sample.txt', content).join('\n'), new RegExp(expected));
  }
  for (const file of ['.env.local', 'signing.p12', 'auth.p8', 'key.key', 'credentials.json', 'GoogleService-Info.plist']) {
    assert.match(findingsForFile(file, 'safe').join('\n'), /forbidden credential or environment filename/, file);
  }
  assert.match(findingsForFile('signing.p8', 'anything').join('\n'), /forbidden credential or environment filename/);
});

test('directory and tracked scanners find forbidden files and content', () => {
  const root = mkdtempSync(join(tmpdir(), 'gym-release-policy-'));
  try {
    writeFileSync(join(root, '.env.example'), '# EXPO_PUBLIC_API_ORIGIN=\n');
    writeFileSync(join(root, 'safe.txt'), 'public documentation only\n');
    assert.deepEqual(scanDirectory(root), []);
    writeFileSync(join(root, '.env.local'), 'public documentation only\n');
    writeFileSync(join(root, 'signing.p12'), 'binary placeholder');
    writeFileSync(join(root, 'notes.txt'), '-----BEGIN ' + 'PRIVATE KEY-----\nplaceholder\n');
    writeFileSync(join(root, 'token.txt'), 'ghp_' + 'a'.repeat(36));
    const report = scanDirectory(root).join('\n');
    assert.match(report, /\.env\.local: forbidden credential or environment filename/);
    assert.match(report, /signing\.p12: forbidden credential or environment filename/);
    assert.match(report, /notes\.txt: private key content found/);
    assert.match(report, /token\.txt: GitHub token content found/);

    const tracked = mkdtempSync(join(tmpdir(), 'gym-release-tracked-'));
    try {
      execFileSync('git', ['-C', tracked, 'init', '-q']);
      writeFileSync(join(tracked, '.env.local'), 'tracked environment\n');
      writeFileSync(join(tracked, 'token.txt'), 'ghp_' + 'b'.repeat(36));
      execFileSync('git', ['-C', tracked, 'add', '-A']);
      const findings = scanTracked(tracked).join('\n');
      assert.match(findings, /\.env\.local: forbidden credential or environment filename/);
      assert.match(findings, /token\.txt: GitHub token content found/);
    } finally {
      rmSync(tracked, { recursive: true, force: true });
    }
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
  const workflow = read('.github/workflows/quality.yml');
  for (const command of [
    'npm ci', 'npm run check', 'npm test -- --preset jest-expo/android',
    'node --test .github/scripts/check-pr.test.mjs', 'npm run api:verify',
    'npm run release:check', 'npm run release:test',
    'npm audit --omit=dev --audit-level=critical',
  ]) assert.ok(workflow.includes(command), command);
  assert.match(workflow, /^on:\n  push:\n    branches: \[dev, test\]\n  pull_request:\npermissions:/m);
  assertReadOnly(workflow);
  assert.doesNotMatch(workflow, /\$\{\{\s*secrets\.|eas build|EXPO_TOKEN|EAS_PROJECT_ID/);
  assert.match(workflow, /persist-credentials: false/);
  assertPinnedActions(workflow);
});

test('internal build is confined to reviewed push on test with protected environment and pinned tools', () => {
  const workflow = read('.github/workflows/internal-build.yml');
  assert.equal(workflow.match(/^on:\n((?:  .*\n)+)/m)?.[1], '  push:\n    branches: [test]\n');
  assert.match(workflow, /if: github\.ref == 'refs\/heads\/test'/);
  assert.match(workflow, /environment: test/);
  assertReadOnly(workflow);
  assert.equal(occurrences(workflow, 'run: npm ci'), 2);
  assert.equal(occurrences(workflow, 'persist-credentials: false'), 2);
  assert.doesNotMatch(workflow, /persist-credentials: true/);
  assert.match(workflow, /EAS_CLI_VERSION: 28\.5\.0/);
  assert.match(workflow, /--profile test --non-interactive --wait --json/);
  assert.match(workflow, /--check build-evidence\/record\.json/);
  assert.doesNotMatch(workflow, /--profile (?:production|preview)|submit/);
  assert.equal(occurrences(workflow, 'uses: actions\/[a-z-]+@[0-9a-f]{40}'), 5);
  assertPinnedActions(workflow);

  const verifyJob = workflow.slice(workflow.indexOf('  verify:'), workflow.indexOf('\n  build:'));
  assert.doesNotMatch(verifyJob, /\$\{\{\s*secrets\.|EXPO_TOKEN|EAS_PROJECT_ID|EXPO_PUBLIC_/);
  const buildJob = workflow.slice(workflow.indexOf('\n  build:'));
  assert.match(buildJob, /EXPO_TOKEN: \$\{\{ secrets\.EXPO_TOKEN \}\}/);
  for (const name of [
    'EAS_PROJECT_ID', 'EAS_OWNER', 'EXPO_PUBLIC_API_ORIGIN', 'EXPO_PUBLIC_OIDC_ISSUER',
    'EXPO_PUBLIC_OIDC_CLIENT_ID', 'EXPO_PUBLIC_REDIRECT_URI', 'EXPO_PUBLIC_POST_LOGOUT_REDIRECT_URI',
  ]) {
    assert.ok(occurrences(buildJob, `\\$\\{\\{ vars\\.${name} \\}\\}`) >= 2, name);
  }
});

test('metadata workflow stays read-only and pinned', () => {
  const workflow = read('.github/workflows/engineering.yml');
  assert.match(workflow, /permissions:\n  contents: read\n  issues: read\n  pull-requests: read/);
  assertReadOnly(workflow);
  assert.doesNotMatch(workflow, /\$\{\{\s*secrets\.|EXPO_TOKEN|EAS_PROJECT_ID/);
  assertPinnedActions(workflow);
});
