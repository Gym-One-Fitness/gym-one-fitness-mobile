import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { buildRecord, incomplete, markdown, run, sanitiseBuild } from '../scripts/record-build-evidence.mjs';

const completed = platform => ({ id: `${platform}-8f3e6c2a-4a43-4d31-91f0-123456789abc`, status: 'FINISHED', accessToken: 'not-evidence' });

test('build records retain only sanitised provenance and both platform build IDs', () => {
  const root = mkdtempSync(join(tmpdir(), 'gym-build-evidence-'));
  try {
    const ios = join(root, 'ios.json');
    const android = join(root, 'android.json');
    writeFileSync(ios, JSON.stringify([completed('ios')]));
    writeFileSync(android, JSON.stringify({ builds: [completed('android')] }));
    assert.deepEqual(sanitiseBuild('ios', ios), { platform: 'ios', status: 'finished', buildId: `${'ios'}-8f3e6c2a-4a43-4d31-91f0-123456789abc` });
    const record = buildRecord({
      env: { GITHUB_SHA: 'a'.repeat(40), GITHUB_REPOSITORY: 'Gym-One-Fitness/gym-one-fitness-mobile', GITHUB_RUN_ID: '123', GITHUB_REF: 'refs/heads/test' },
      files: { ios, android },
      now: new Date('2026-12-27T00:00:00Z'),
    });
    assert.equal(incomplete(record), false);
    assert.equal(record.commit, 'a'.repeat(40));
    assert.equal(record.variant, 'test');
    assert.equal(record.distribution, 'internal');
    assert.equal(record.workflowRunUrl, 'https://github.com/Gym-One-Fitness/gym-one-fitness-mobile/actions/runs/123');
    assert.equal(record.contractRevision, readFileSync('openapi.rev', 'utf8').trim());
    assert.equal(record.nodeVersion, '22.21.0');
    assert.match(record.lockfileSha256, /^[0-9a-f]{64}$/);
    assert.deepEqual(record.builds.map(build => [build.platform, build.status, build.buildId]), [
      ['ios', 'finished', completed('ios').id], ['android', 'finished', completed('android').id],
    ]);
    assert.doesNotMatch(JSON.stringify(record), /not-evidence|accessToken/);
    const summary = markdown(record);
    assert.match(summary, /EAS build ID/);
    assert.match(summary, /docs\/release-runbook\.md#install-a-test-build/);
    assert.doesNotMatch(summary, /not-evidence/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('missing, invalid or failed builds remain explicit and fail complete evidence', () => {
  const root = mkdtempSync(join(tmpdir(), 'gym-build-evidence-'));
  try {
    const ios = join(root, 'ios.json');
    writeFileSync(ios, JSON.stringify([{ id: 'ios-build-id-123', status: 'ERRORED' }]));
    const record = buildRecord({
      env: { GITHUB_SHA: 'a'.repeat(40), GITHUB_REPOSITORY: 'Gym-One-Fitness/gym-one-fitness-mobile', GITHUB_RUN_ID: '123', GITHUB_REF: 'refs/heads/test' },
      files: { ios, android: join(root, 'missing.json') },
      now: new Date('2026-12-27T00:00:00Z'),
    });
    assert.equal(incomplete(record), true);
    assert.deepEqual(record.builds.map(build => [build.platform, build.status, build.buildId]), [
      ['ios', 'errored', 'ios-build-id-123'], ['android', 'unavailable', null],
    ]);
    const output = join(root, 'record.json');
    assert.equal(run(['--allow-incomplete', '--output', output, ios, join(root, 'missing.json')], { ...process.env, GITHUB_SHA: 'a'.repeat(40) }), 0);
    assert.match(readFileSync(output, 'utf8'), /"status": "unavailable"/);
    assert.equal(run(['--output', join(root, 'complete.json'), ios, join(root, 'missing.json')], process.env), 1);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
