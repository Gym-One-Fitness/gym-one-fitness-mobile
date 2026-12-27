#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { basename, join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';

const FORBIDDEN_NAMES = /^(\.env(?:\..+)?|credentials\.json|google-services\.json|GoogleService-Info\.plist|.+\.(?:jks|p8|p12|key|mobileprovision|pem))$/i;
const ALLOWED_ENV_EXAMPLE = '.env.example';
const SECRET_PATTERNS = [
  ['private key', /-----BEGIN (?:RSA |EC |OPENSSH |ENCRYPTED )?PRIVATE KEY-----/],
  ['GitHub token', /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36,}\b/],
  ['GitHub fine-grained token', /\bgithub_pat_[A-Za-z0-9_]{30,}\b/],
  ['Expo token assignment', /\bEXPO_TOKEN\s*=\s*['"]?[A-Za-z0-9_-]{16,}['"]?/],
];
const SECRET_KEY = /(secret|token|password|private|credential|key)/i;

function fail(errors) {
  if (errors.length) throw new Error(errors.join('; '));
}

export function validateEasConfig(config) {
  const errors = [];
  if (!config || typeof config !== 'object' || Array.isArray(config)) return fail(['eas.json must be an object']);
  if ('submit' in config) errors.push('eas.json must not configure store submission');
  if (typeof config.cli?.version !== 'string' || !config.cli.version.trim()) errors.push('eas.json must pin a CLI version range');
  if (config.cli?.appVersionSource !== 'local') errors.push('eas.json must use local app version source');
  const build = config.build;
  if (!build || typeof build !== 'object' || Array.isArray(build)) return fail(['eas.json build profiles must be an object']);
  const names = Object.keys(build).sort();
  if (names.join(',') !== 'development,test') errors.push('eas.json must expose only development and test profiles');
  for (const [name, expectedVariant] of [['development', 'development'], ['test', 'test']]) {
    const profile = build[name];
    if (!profile || typeof profile !== 'object' || Array.isArray(profile)) { errors.push(`missing ${name} profile`); continue; }
    if (profile.distribution !== 'internal') errors.push(`${name} profile must use internal distribution`);
    if (name === 'development' && profile.developmentClient !== true) errors.push('development profile must use a development client');
    if (name === 'test' && profile.environment !== 'test') errors.push('test profile must select the protected EAS test environment');
    if (name === 'test' && profile.developmentClient === true) errors.push('test profile must not be a development client');
    if (profile.android?.buildType !== 'apk') errors.push(`${name} profile must build an Android APK for internal installation`);
    if (!profile.env || Object.keys(profile.env).length !== 1 || profile.env.APP_VARIANT !== expectedVariant) errors.push(`${name} profile must set only APP_VARIANT=${expectedVariant}`);
    for (const key of Object.keys(profile.env ?? {})) if (SECRET_KEY.test(key)) errors.push(`${name} profile contains a secret-like environment name: ${key}`);
  }
  fail(errors);
  return true;
}

export function findingsForFile(file, contents) {
  const findings = [];
  const name = basename(file);
  if (name !== ALLOWED_ENV_EXAMPLE && FORBIDDEN_NAMES.test(name)) findings.push(`${file}: forbidden credential or environment filename`);
  if (contents.includes('\0')) return findings;
  for (const [label, pattern] of SECRET_PATTERNS) {
    if (pattern.test(contents)) findings.push(`${file}: ${label} content found`);
  }
  return findings;
}

export function scanDirectory(root) {
  const findings = [];
  function walk(directory) {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      if (entry.name === '.git' || entry.name === 'node_modules') continue;
      const path = join(directory, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.isFile()) {
        const rel = relative(root, path);
        if (statSync(path).size > 5_000_000) {
          if (FORBIDDEN_NAMES.test(basename(rel)) && basename(rel) !== ALLOWED_ENV_EXAMPLE) findings.push(`${rel}: forbidden credential or environment filename`);
          continue;
        }
        findings.push(...findingsForFile(rel, readFileSync(path, 'utf8')));
      }
    }
  }
  walk(root);
  return findings;
}

export function scanTracked(root = process.cwd()) {
  const files = execFileSync('git', ['-C', root, 'ls-files', '-z'], { encoding: 'utf8' }).split('\0').filter(Boolean);
  const findings = [];
  for (const file of files) {
    const path = join(root, file);
    if (!existsSync(path)) continue;
    if (statSync(path).size > 5_000_000) {
      if (FORBIDDEN_NAMES.test(basename(file)) && basename(file) !== ALLOWED_ENV_EXAMPLE) findings.push(`${file}: forbidden credential or environment filename`);
      continue;
    }
    findings.push(...findingsForFile(file, readFileSync(path, 'utf8')));
  }
  return findings;
}

export function checkRepository(root = process.cwd()) {
  const config = JSON.parse(readFileSync(join(root, 'eas.json'), 'utf8'));
  validateEasConfig(config);
  const findings = scanTracked(root);
  fail(findings);
  return true;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv[2] === '--artifacts') {
      const root = process.argv[3];
      if (!root) throw new Error('Usage: node scripts/check-release-policy.mjs [--artifacts <directory>]');
      const findings = scanDirectory(root);
      fail(findings);
      console.log('Release artefact directory passed secret and credential filename checks.');
    } else {
      checkRepository();
      console.log('Release policy passed configuration, credential filename and source secret checks.');
    }
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
