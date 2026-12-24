import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

// GitHub computes author_association for the API viewer, so the Actions token
// can report a private organization member as CONTRIBUTOR. Trust stable account
// IDs and update this set only in a reviewed gate change.
const REVIEW_POSTER_IDS = new Set([55795965]); // FahmidulHaque97, repository owner/admin

const MOBILE_REPO = 'Gym-One-Fitness/gym-one-fitness-mobile';
const STANDARD_REVIEWERS = new Set([
  'GPT-6.3 Astra',
  'Kimi K3.1 Pro',
  'Independent OpenAI',
  'Independent OpenCode',
  'Independent OpenCode (Kimi K3.1 Pro)',
]);
const DOCUMENTATION_EXTENSION = /\.(md|mdx|txt|rst|adoc|png|jpe?g|gif|svg|webp|pdf)$/i;

function field(text, name) {
  const lines = text.split(/\r?\n/).filter(line => line.startsWith(name + ':'));
  assert.equal(lines.length, 1, 'Expected one ' + name + ' field');
  return lines[0].slice(name.length + 1).trim();
}

export function metadata(pr, repo) {
  const body = pr.body || '';
  const issue = field(body, 'Issue');
  const audit = field(body, 'Audit');
  const risk = field(body, 'Risk');
  assert.equal(pr.head.repo?.full_name, repo, 'Use an issue branch in this repository');
  assert.match(issue, /^#[1-9]\d*$/);
  assert.match(audit, /^AI-\d{4}-\d{4}$/);
  assert.match(risk, /^(low|medium|high|critical)$/);
  for (const heading of ['Scope', 'Acceptance evidence', 'Verification', 'Risk and rollback', 'Independent review']) {
    const section = body.split('## ' + heading + '\n')[1]?.split('\n## ')[0]?.trim();
    assert.ok(section && !/^(Describe the outcome|AC1 — Expected behaviour|Commands, results|Describe security|Keep this PR)/.test(section), 'Complete ' + heading);
  }
  assert.match(body, /\bAC\d+\b/);
  const base = pr.base.ref;
  let release, manifest;
  if (base === 'dev') {
    const match = /^(feature|fix|refactor|docs|testing|chore|hotfix)\/([1-9]\d*)-[a-z0-9]+(?:-[a-z0-9]+)*$/.exec(pr.head.ref);
    assert.equal(match?.[2], issue.slice(1), 'Branch must match the issue');
  } else if (base === 'test') {
    assert.equal(pr.head.ref, 'dev', 'Promote dev to test');
  } else if (base === 'main') {
    assert.equal(pr.head.ref, 'test', 'Promote test to main');
    release = field(body, 'Release');
    manifest = field(body, 'Manifest');
    assert.match(release, /^v\d+\.\d+\.\d+(?:-[\w.-]+)?$/);
    assert.match(manifest, new RegExp('^https://github\\.com/' + MOBILE_REPO + '/blob/[0-9a-f]{40}/releases/' + release.replaceAll('.', '\\.') + '\\.json$'), 'Pin the manifest in the owning repository');
  } else {
    assert.fail('Unexpected destination');
  }
  const review = field(body, 'Review');
  assert.ok(review, 'Record Review as pending, a review link or the documentation-only exemption');
  return { issue: issue.slice(1), audit, risk, review, release, manifest };
}

export function checkIssue(issue, audit, evidence, final = false) {
  assert.equal(issue.state, 'open', 'Issue must remain open through validation');
  assert.ok(!issue.pull_request && issue.milestone, 'Expected a milestone issue');
  assert.ok((issue.body || '').match(/(?<![\w-])AI-\d{4}-\d{4}(?![\w-])/g)?.includes(audit), 'Record the audit ID on the issue');
  const criteria = [...issue.body.matchAll(/^\s*[-*] \[[ xX]\] (AC\d+)\b/gm)].map(([, id]) => id);
  assert.ok(criteria.length > 0, 'Issue must list acceptance criteria');
  const results = evidenceResults(evidence);
  for (const id of criteria) {
    assert.ok(results.has(id), 'Missing evidence for ' + id);
    if (final) assert.equal(results.get(id), 'passed', 'Only passed evidence supports a ready PR: ' + id);
  }
}

function evidenceResults(evidence) {
  const results = new Map();
  for (const line of (evidence || '').split(/\r?\n/).map(text => text.trim()).filter(Boolean)) {
    const ids = line.match(/\bAC\d+\b/g);
    if (!ids) continue;
    const id = ids[0];
    assert.ok(new Set(ids).size === 1, 'Map each result to one criterion: ' + line);
    const status = new RegExp('^(?:[-*|]\\s*)?' + id + '\\s*(?:[—:|-]\\s*)?(passed|failed|blocked|unverified)\\b', 'i').exec(line);
    assert.ok(status, 'Give the status straight after ' + id + ': ' + line);
    assert.ok(line.split(/\s+/).length >= 4, 'Give substantive evidence for ' + id);
    assert.ok(!results.has(id), 'Duplicate evidence for ' + id);
    results.set(id, status[1].toLowerCase());
  }
  return results;
}

export function checkCommit(message, audit) {
  const blocks = (message || '').replaceAll('\r\n', '\n').trimEnd().split(/\n\s*\n/);
  assert.ok(blocks.length >= 2, 'Commit needs a final trailer block after the message');
  const trailers = blocks.pop().split('\n');
  assert.ok(trailers.every(line => /^[A-Za-z0-9-]+: .+$/.test(line)), 'Final block must contain only trailers');
  const entries = trailers.map(line => {
    const [, key, value] = /^([A-Za-z0-9-]+): (.+)$/.exec(line);
    return { key, value: value.trim() };
  });
  const values = name => entries.filter(entry => entry.key.toLowerCase() === name.toLowerCase());
  const audits = values('AI-Audit');
  assert.ok(audits.length === 1 && audits[0].key === 'AI-Audit' && audits[0].value === audit, 'Commit needs one exact-case AI-Audit trailer matching the branch');
  const agents = values('AI-Agent');
  assert.ok(agents.length === 1 && agents[0].key === 'AI-Agent' && agents[0].value, 'Commit needs one exact-case non-empty AI-Agent trailer');
}

export function isDocumentationOnly(paths) {
  assert.ok(Array.isArray(paths) && paths.length > 0, 'Expected changed files');
  return paths.every(path => /(^|\/)(LICENSE|LICENCE)$/.test(path) || DOCUMENTATION_EXTENSION.test(path));
}

export function ownerNominations(comments, before) {
  const cutoff = Date.parse(before);
  return (comments || [])
    .filter(comment => REVIEW_POSTER_IDS.has(comment.user?.id) && Date.parse(comment.created_at) <= cutoff)
    .flatMap(comment => [...(comment.body || '').matchAll(/^Reviewer nomination:\s*(.+?)\s*$/gm)].map(match => match[1]))
    .filter((value, index, all) => all.indexOf(value) === index);
}

export function checkReview(comment, pr, nominations = []) {
  assert.ok(REVIEW_POSTER_IDS.has(comment.user?.id), 'Review must be posted by a trusted repository maintainer');
  assert.equal(field(comment.body, 'Revision'), pr.head.sha, 'Review is stale');
  assert.equal(field(comment.body, 'Verdict'), 'Ready');
  const reviewer = field(comment.body, 'Reviewer');
  if (pr.base.ref === 'main') {
    assert.equal(reviewer, 'Owner', 'Production promotion requires owner approval');
    assert.equal(field(comment.body, 'Release'), field(pr.body, 'Release'), 'Review must name this release');
    assert.equal(field(comment.body, 'Manifest'), field(pr.body, 'Manifest'), 'Review must name this manifest');
    assert.equal(field(comment.body, 'Candidate'), pr.head.sha, 'Review must name this candidate revision');
  } else {
    assert.ok(STANDARD_REVIEWERS.has(reviewer) || nominations.includes(reviewer), 'Reviewer must be eligible or owner-nominated');
  }
}

export function checkWaiver(comment, pr, audit) {
  assert.ok(REVIEW_POSTER_IDS.has(comment.user?.id), 'Waiver must be posted by a trusted repository maintainer');
  assert.equal(field(comment.body, 'Outcome'), 'Owner review waiver');
  assert.equal(field(comment.body, 'Revision'), pr.head.sha, 'Waiver is stale');
  assert.equal(field(comment.body, 'Target'), pr.base.ref, 'Waiver must name the target branch');
  assert.equal(field(comment.body, 'Audit'), audit, 'Waiver must name the issue audit ID');
  assert.match(field(comment.body, 'Recorded'), /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/, 'Record waiver time in UTC');
  for (const name of ['Instruction', 'Outstanding findings', 'Checks']) {
    const value = field(comment.body, name);
    assert.ok(value.length >= 4, 'Record ' + name + ' for the waiver');
  }
}

export function checkManifest(text, pr, release) {
  const manifest = JSON.parse(text);
  assert.equal(manifest.release, release, 'Manifest release must match the PR');
  assert.ok(!('destination' in manifest), 'Manifests must not include a destination');
  assert.ok(Object.keys(manifest).every(key => ['release', 'frozen', 'base_release'].includes(key)), 'Unexpected manifest field');
  assert.deepEqual(Object.keys(manifest.frozen || {}), ['mobile'], 'Manifest must freeze only the mobile candidate');
  const sha = manifest.frozen?.mobile;
  assert.match(sha || '', /^[0-9a-f]{40}$/, 'Manifest must freeze a full revision');
  assert.equal(sha, pr.head.sha, 'Manifest must freeze the candidate revision');
  if ('base_release' in manifest) {
    assert.equal(typeof manifest.base_release, 'string', 'base_release must be a release identifier');
    assert.match(manifest.base_release, /^v\d+\.\d+\.\d+(?:-[\w.-]+)?$/, 'base_release must be a release identifier');
  }
}

export async function run({ env = process.env, fetchImpl = fetch, log = console.log } = {}) {
  const event = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, 'utf8')).pull_request;
  const repo = env.GITHUB_REPOSITORY;
  async function get(path) {
    const response = await fetchImpl('https://api.github.com/repos/' + repo + '/' + path, {
      headers: { Authorization: 'Bearer ' + env.GITHUB_TOKEN }, redirect: 'error'
    });
    if (!response.ok) throw Error('GitHub read failed: ' + response.status);
    return response.json();
  }
  async function getAll(path) {
    const items = [];
    for (let page = 1; ; page++) {
      const batch = await get(path + '?per_page=100&page=' + page);
      items.push(...batch);
      if (batch.length < 100) return items;
    }
  }
  const pr = await get('pulls/' + event.number);
  pr.body = (pr.body || '').replaceAll('\r\n', '\n');
  assert.equal(pr.state, 'open', 'Pull request must remain open');
  assert.equal(pr.number, event.number, 'Pull request number changed');
  assert.equal(pr.head.sha, event.head.sha, 'Pull request head changed since this event; rerun');
  assert.equal(pr.base.ref, event.base.ref, 'Pull request base changed since this event; rerun');
  assert.equal(Boolean(pr.draft), Boolean(event.draft), 'Pull request draft state changed since this event; rerun');
  const { issue, audit, review, release, manifest } = metadata(pr, repo);
  const issueData = await get('issues/' + issue);
  checkIssue(issueData, audit, pr.body.split('## Acceptance evidence\n')[1].split('\n## ')[0], !pr.draft);
  if (pr.base.ref === 'dev') {
    const commits = await getAll('pulls/' + pr.number + '/commits');
    assert.ok(commits.length > 0, 'Pull request needs at least one commit');
    for (const { commit } of commits) checkCommit(commit.message, audit);
  }
  if (pr.draft) {
    log('Draft metadata checked. Not review evidence. Independent review remains outstanding.');
    return;
  }
  const files = await get('pulls/' + pr.number + '/files?per_page=100');
  const changedPaths = files.flatMap(file => [file.filename, file.previous_filename].filter(Boolean));
  if (review === 'Not required (documentation-only)') {
    assert.equal(files.length, pr.changed_files, 'Refresh the changed file list');
    assert.ok(isDocumentationOnly(changedPaths), 'Documentation-only exemption applies only to non-executable documentation');
    log('Documentation-only exemption checked. Confirm the changes contain no executable behaviour before merging.');
    return;
  }
  const prefix = pr.html_url + '#issuecomment-';
  assert.ok(review.startsWith(prefix) && /^\d+$/.test(review.slice(prefix.length)), 'Link the review comment on this PR');
  const comment = await get('issues/comments/' + review.slice(prefix.length));
  assert.equal(comment.issue_url, pr.issue_url);
  if (/^Outcome: Owner review waiver$/m.test(comment.body || '')) {
    checkWaiver(comment, pr, audit);
    if (pr.base.ref === 'main') await checkPinnedManifest(manifest, pr, release, fetchImpl, env.GITHUB_TOKEN);
    log('Owner review waiver checked. Verify outstanding findings, checks and protection before merging.');
    return;
  }
  let nominations = [];
  if (pr.base.ref !== 'main') {
    const [issueComments, prComments] = await Promise.all([
      getAll('issues/' + issue + '/comments'),
      getAll('issues/' + pr.number + '/comments'),
    ]);
    nominations = ownerNominations([issueData, ...issueComments, ...prComments], comment.created_at);
  }
  checkReview(comment, pr, nominations);
  if (pr.base.ref === 'main') await checkPinnedManifest(manifest, pr, release, fetchImpl, env.GITHUB_TOKEN);
  log('Review reference checked. Metadata only: verify the current review comment, independent review and branch protection before merging.');
}

async function checkPinnedManifest(manifest, pr, release, fetchImpl, token) {
  const [, sha, path] = /\/blob\/([0-9a-f]{40})\/(.+)$/.exec(manifest);
  const response = await fetchImpl('https://api.github.com/repos/' + MOBILE_REPO + '/contents/' + path + '?ref=' + sha, {
    headers: {
      Accept: 'application/vnd.github.raw',
      Authorization: 'Bearer ' + token,
    },
    redirect: 'error'
  });
  if (!response.ok) throw Error('Manifest read failed: ' + response.status);
  checkManifest(await response.text(), pr, release);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await run();
