#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const PLATFORMS = ['ios', 'android'];

function readJSON(file) {
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'));
    if (Array.isArray(parsed)) return parsed[0];
    if (parsed && Array.isArray(parsed.builds)) return parsed.builds[0];
    return parsed;
  } catch {
    return null;
  }
}

function expiry(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z)?$/.test(value) ? value : null;
}

export function sanitiseBuild(platform, file) {
  const build = readJSON(file);
  if (!build || typeof build !== 'object') return { platform, status: 'unavailable', buildId: null, expiresAt: null };
  const status = typeof build.status === 'string' ? build.status.toLowerCase() : 'unknown';
  const buildId = typeof build.id === 'string' && /^[A-Za-z0-9-]{8,}$/.test(build.id) ? build.id : null;
  return {
    platform,
    status,
    buildId,
    expiresAt: expiry(build.expirationDate ?? build.expiresAt ?? build.expirationTime),
  };
}

export function buildRecord({ env = process.env, files = {}, now = new Date() } = {}) {
  const lock = readFileSync('package-lock.json');
  const commit = env.GITHUB_SHA || null;
  const repository = env.GITHUB_REPOSITORY || null;
  const server = env.GITHUB_SERVER_URL || 'https://github.com';
  const runUrl = repository && env.GITHUB_RUN_ID ? `${server}/${repository}/actions/runs/${env.GITHUB_RUN_ID}` : null;
  const installUrl = repository && commit
    ? `${server}/${repository}/blob/${commit}/docs/release-runbook.md#install-a-test-build`
    : 'docs/release-runbook.md#install-a-test-build';
  return {
    generatedAt: now.toISOString(),
    repository,
    commit,
    ref: env.GITHUB_REF || null,
    workflowRunUrl: runUrl,
    variant: 'test',
    distribution: 'internal',
    contractRevision: readFileSync('openapi.rev', 'utf8').trim(),
    nodeVersion: readFileSync('.nvmrc', 'utf8').trim(),
    lockfileSha256: createHash('sha256').update(lock).digest('hex'),
    installationInstructions: installUrl,
    builds: PLATFORMS.map(platform => sanitiseBuild(platform, files[platform])),
  };
}

export function incomplete(record) {
  return record.builds.some(build => build.status !== 'finished' || !build.buildId);
}

export function markdown(record) {
  const lines = [
    '## Mobile internal Test build',
    '',
    `- Revision: \`${record.commit ?? 'unknown'}\``,
    `- Workflow run: ${record.workflowRunUrl ?? 'unavailable'}`,
    `- Variant/channel: \`${record.variant}\` / \`${record.distribution}\``,
    `- Contract revision: \`${record.contractRevision}\``,
    `- Node: \`${record.nodeVersion}\`; lockfile SHA256 \`${record.lockfileSha256}\``,
    '',
    '| Platform | EAS build ID | Status | Expires |',
    '| --- | --- | --- | --- |',
    ...record.builds.map(build => `| ${build.platform} | ${build.buildId ?? 'unavailable'} | ${build.status} | ${build.expiresAt ?? 'not supplied'} |`),
    '',
    `Installation and rollback instructions: ${record.installationInstructions}. EAS distribution links are restricted to authorised testers; do not paste them into public issues or tickets.`,
    '',
  ];
  return lines.join('\n');
}

export function run(argv = process.argv.slice(2), env = process.env) {
  if (argv.includes('--check')) {
    const file = argv[argv.indexOf('--check') + 1];
    if (!file) {
      console.error('Usage: node scripts/record-build-evidence.mjs --check <record.json>');
      return 2;
    }
    try {
      const record = JSON.parse(readFileSync(file, 'utf8'));
      if (incomplete(record)) throw new Error('both platforms must be finished with build IDs');
      console.log('Build evidence is complete for both platforms.');
      return 0;
    } catch (error) {
      console.error(`Build evidence check failed: ${error.message}`);
      return 1;
    }
  }
  const allowIncomplete = argv.includes('--allow-incomplete');
  const outputIndex = argv.indexOf('--output');
  const output = outputIndex >= 0 ? argv[outputIndex + 1] : null;
  const extra = new Set();
  if (outputIndex >= 0) extra.add(outputIndex).add(outputIndex + 1).add('--output');
  const inputs = argv.filter((arg, index) => !extra.has(index) && arg !== '--allow-incomplete');
  const files = {};
  for (const platform of PLATFORMS) {
    const file = inputs.find(input => input.toLowerCase().includes(platform));
    if (file) files[platform] = file;
  }
  const record = buildRecord({ env, files });
  const json = JSON.stringify(record, null, 2) + '\n';
  if (output) {
    mkdirSync(dirname(resolve(output)), { recursive: true });
    writeFileSync(output, json);
  } else {
    process.stdout.write(json);
  }
  const summary = markdown(record);
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, summary);
  else if (output) process.stdout.write(summary);
  if (incomplete(record)) {
    if (allowIncomplete) {
      console.error('Build evidence recorded with incomplete or failed platforms.');
      return 0;
    }
    console.error('Build evidence is incomplete: both platforms must finish successfully with a build ID.');
    return 1;
  }
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = run();
