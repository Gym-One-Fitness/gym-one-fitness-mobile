import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { metadata, checkIssue, checkReview, checkWaiver, checkCommit, checkManifest, isDocumentationOnly, ownerNominations, run } from './check-pr.mjs';

const repo = 'Gym-One-Fitness/gym-one-fitness-mobile';
const audit = 'AI-2026-0037';
const head = 'a'.repeat(40);
const body = [
  'Issue: #7', 'Audit: ' + audit, 'Risk: low', 'Review: pending',
  '## Scope', 'Test the example', '## Acceptance evidence', 'AC1 passed locally',
  '## Verification', 'Unit tests passed', '## Risk and rollback', 'Revert the example',
  '## Independent review', 'Awaiting a fresh session'
].join('\n');
const pr = { head: { ref: 'feature/7-example', sha: head, repo: { full_name: repo } }, base: { ref: 'dev' }, body, number: 7, draft: false, state: 'open', html_url: 'https://github.com/' + repo + '/pull/7', issue_url: 'https://api.github.com/repos/' + repo + '/issues/7', changed_files: 1 };
const review = { user: { id: 55795965 }, author_association: 'CONTRIBUTOR', body: 'Reviewer: Independent OpenCode\nRevision: ' + head + '\nVerdict: Ready' };

test('branch, destination and issue must agree', () => {
  assert.equal(metadata(pr, repo).issue, '7');
  for (const ref of ['dev', 'feature/8-example', 'test/7-example', 'feature/7-']) {
    assert.throws(() => metadata({ ...pr, head: { ...pr.head, ref } }, repo));
  }
  assert.throws(() => metadata({ ...pr, body: body.replace('AC1 passed locally', '') }, repo));
  assert.throws(() => metadata({ ...pr, body: body + '\nAudit: ' + audit }, repo));
  assert.throws(() => metadata({ ...pr, base: { ref: 'other' } }, repo));
});
test('require an open milestone issue with matching audit evidence', () => {
  const issue = { state: 'open', milestone: {}, body: audit + '\n- [ ] AC1 — first\n- [ ] AC2 — second' };
  const evidence = 'AC1 passed on the fixture\nAC2 blocked by a missing fixture';
  checkIssue(issue, audit, evidence);
  for (const change of [{ state: 'closed' }, { pull_request: {} }, { milestone: null }, { body: '' }]) {
    assert.throws(() => checkIssue({ ...issue, ...change }, audit, evidence));
  }
});
test('reject issues without criteria, longer audit IDs and missing or weak results', () => {
  const issue = { state: 'open', milestone: {}, body: audit + '\n- [ ] AC1 — first\n- [ ] AC2 — second' };
  assert.throws(() => checkIssue({ ...issue, body: audit }, audit, 'AC1 passed on the fixture'));
  assert.throws(() => checkIssue({ ...issue, body: 'AI-2026-00370\n- [ ] AC1 — first' }, audit, 'AC1 passed on the fixture'));
  assert.throws(() => checkIssue(issue, audit, 'AC1 passed on the fixture'));
  assert.throws(() => checkIssue(issue, audit, 'AC1\nAC2 passed on the fixture'));
  assert.throws(() => checkIssue(issue, audit, 'AC1 passed\nAC2 passed on the fixture'));
  assert.throws(() => checkIssue(issue, audit, 'AC1 passed on the fixture\nAC1 failed on the fixture\nAC2 passed on the fixture'));
  assert.throws(() => checkIssue(issue, audit, 'AC1 AC2 passed on the fixture'));
  assert.throws(() => checkIssue(issue, audit, 'AC1 pending on the fixture\nAC2 passed on the fixture'));
  checkIssue(issue, audit, 'AC1 blocked by a missing fixture\nAC2 unverified until review');
  assert.throws(() => checkIssue({ ...issue, body: audit + '-extra\n- [ ] AC1 — first\n- [ ] AC2 — second' }, audit, 'AC1 passed on the fixture\nAC2 passed on the fixture'));
});
test('a ready PR accepts only passed evidence', () => {
  const issue = { state: 'open', milestone: {}, body: audit + '\n- [ ] AC1 — first\n- [ ] AC2 — second' };
  checkIssue(issue, audit, 'AC1 passed on the fixture\nAC2 passed on the fixture', true);
  for (const weak of ['AC1 failed on the fixture', 'AC1 blocked by a missing fixture', 'AC1 unverified until review']) {
    assert.throws(() => checkIssue(issue, audit, weak + '\nAC2 passed on the fixture', true));
    checkIssue(issue, audit, weak + '\nAC2 passed on the fixture', false);
  }
});
test('the status must follow the criterion, not appear anywhere in the narrative', () => {
  const issue = { state: 'open', milestone: {}, body: audit + '\n- [ ] AC1 — first' };
  for (const negated of ['AC1 not passed on the fixture', 'AC1 was passed by mistake on the fixture']) {
    assert.throws(() => checkIssue(issue, audit, negated, true));
    assert.throws(() => checkIssue(issue, audit, negated, false));
  }
  checkIssue(issue, audit, 'AC1 passed: blocked push was refused', true);
  checkIssue(issue, audit, 'AC1 passed: blocked push was refused', false);
});
test('commit audit and agent trailers must be exact and in the trailer block', () => {
  checkCommit('Reserve checks\n\nAI-Audit: ' + audit + '\nAI-Agent: OpenCode', audit);
  assert.throws(() => checkCommit('Reserve checks\n\nAI-Audit: ' + audit + ' prose\nAI-Agent: OpenCode', audit));
  assert.throws(() => checkCommit('Reserve checks\n\nAI-Audit: ' + audit, audit));
  assert.throws(() => checkCommit('AI-Audit: ' + audit + '\n\nReserve checks', audit));
  assert.throws(() => checkCommit('Reserve checks\n\nAI-Audit: AI-2026-0038\nAI-Agent: OpenCode', audit));
  assert.throws(() => checkCommit('Reserve checks\n\nAI-Audit: ' + audit + '\nAI-Audit: AI-2026-0038\nAI-Agent: OpenCode', audit));
});
test('review poster identity is independent of viewer author association', () => {
  for (const author_association of ['OWNER', 'MEMBER', 'COLLABORATOR', 'CONTRIBUTOR', 'NONE', undefined]) {
    checkReview({ ...review, author_association }, pr);
  }
});
test('review requires a trusted poster, current revision and ready verdict', () => {
  checkReview(review, pr);
  for (const author_association of ['OWNER', 'MEMBER', 'COLLABORATOR', 'CONTRIBUTOR', 'NONE']) {
    assert.throws(() => checkReview({ ...review, user: { id: 1 }, author_association }, pr), /trusted repository maintainer/);
  }
  assert.throws(() => checkReview({ ...review, user: null }, pr), /trusted repository maintainer/);
  assert.throws(() => checkReview({ ...review, user: {} }, pr), /trusted repository maintainer/);
  assert.throws(() => checkReview({ ...review, body: review.body.replace(head, 'stale') }, pr));
  assert.throws(() => checkReview({ ...review, body: review.body.replace('Verdict: Ready', 'Verdict: Changes needed') }, pr));
});
test('eligible reviewers work at every risk and unknown names need an owner nomination', () => {
  const named = name => ({ ...review, body: review.body.replace('Independent OpenCode', name) });
  for (const risk of ['low', 'medium', 'high', 'critical']) {
    const current = { ...pr, body: body.replace('Risk: low', 'Risk: ' + risk) };
    for (const name of ['GPT-6.3 Astra', 'Kimi K3.1 Pro', 'Independent OpenAI', 'Independent OpenCode', 'Independent OpenCode (Kimi K3.1 Pro)']) {
      checkReview(named(name), current);
    }
    for (const name of ['Gemini 4 Argon', 'Independent OpenCode (Gemini 4 Argon)', 'Owner']) {
      assert.throws(() => checkReview(named(name), current), name + ' at ' + risk);
    }
  }
  checkReview(named('Gemini 4 Argon'), pr, ['Gemini 4 Argon']);
  checkReview(named('Independent OpenCode (Gemini 4 Argon)'), pr, ['Independent OpenCode (Gemini 4 Argon)']);
});
test('owner nominations apply only to the named reviewer and only before review', () => {
  const comments = [
    { user: { id: 55795965 }, created_at: '2026-12-23T10:00:00Z', body: 'Reviewer nomination: Independent OpenCode (Gemini 4 Argon)\nContext' },
    { user: { id: 1 }, created_at: '2026-12-23T09:00:00Z', body: 'Reviewer nomination: Other Model' },
    { user: { id: 55795965 }, created_at: '2026-12-23T12:00:00Z', body: 'Reviewer nomination: Late Model' },
  ];
  assert.deepEqual(ownerNominations(comments, '2026-12-23T11:00:00Z'), ['Independent OpenCode (Gemini 4 Argon)']);
});
test('owner review waivers require a trusted poster and complete evidence', () => {
  const waiver = {
    ...review,
    body: [
      'Outcome: Owner review waiver',
      'Reviewer: Owner',
      'Revision: ' + head,
      'Target: dev',
      'Audit: ' + audit,
      'Recorded: 2026-12-23T12:00:00Z',
      'Instruction: Owner asked to finish the named pull request.',
      'Outstanding findings: Original review findings resolved and checks recorded.',
      'Checks: verify passed on this head.',
    ].join('\n')
  };
  checkWaiver(waiver, pr, audit);
  assert.throws(() => checkWaiver({ ...waiver, user: { id: 1 } }, pr, audit), /trusted repository maintainer/);
  assert.throws(() => checkWaiver({ ...waiver, body: waiver.body.replace(head, 'b'.repeat(40)) }, pr, audit));
  assert.throws(() => checkWaiver(waiver, { ...pr, base: { ref: 'test' } }, audit));
  assert.throws(() => checkWaiver(waiver, pr, 'AI-2026-0038'));
  for (const field of ['Target', 'Audit', 'Recorded', 'Instruction', 'Outstanding findings', 'Checks']) {
    assert.throws(() => checkWaiver({ ...waiver, body: waiver.body.replace(new RegExp('^' + field + ':.*$', 'm'), field + ': ') }, pr, audit));
  }
});
test('promotions to test need no manifest, while production needs a pinned mobile manifest', () => {
  const testRelease = { ...pr, head: { ...pr.head, ref: 'dev' }, base: { ref: 'test' } };
  metadata(testRelease, repo);
  assert.throws(() => metadata({ ...pr, base: { ref: 'test' } }, repo));
  const manifestUrl = 'https://github.com/Gym-One-Fitness/gym-one-fitness-mobile/blob/' + head + '/releases/v0.1.0.json';
  const prodBody = body + '\nRelease: v0.1.0\nManifest: ' + manifestUrl;
  const prodRelease = { ...pr, head: { ...pr.head, ref: 'test' }, base: { ref: 'main' }, body: prodBody };
  metadata(prodRelease, repo);
  const docsUrl = manifestUrl.replace('gym-one-fitness-mobile', 'gym-one-fitness-docs');
  assert.throws(() => metadata({ ...prodRelease, body: body + '\nRelease: v0.1.0\nManifest: ' + docsUrl }, repo));
  assert.throws(() => metadata({ ...prodRelease, body: body + '\nRelease: v0.1.1\nManifest: ' + manifestUrl }, repo));
  assert.throws(() => metadata({ ...prodRelease, body: body + '\nRelease: v0.1.0\nManifest: ' + manifestUrl.replace(head, 'short') }, repo));
  assert.throws(() => metadata({ ...prodRelease, head: { ...prodRelease.head, ref: 'dev' } }, repo));
});
test('production review is owner approval bound to the release, manifest and candidate', () => {
  const manifestUrl = 'https://github.com/Gym-One-Fitness/gym-one-fitness-mobile/blob/' + head + '/releases/v0.1.0.json';
  const prodRelease = { ...pr, head: { ...pr.head, ref: 'test' }, base: { ref: 'main' }, body: body + '\nRelease: v0.1.0\nManifest: ' + manifestUrl };
  const ownerReview = {
    ...review,
    body: 'Reviewer: Owner\nRevision: ' + head + '\nVerdict: Ready\nRelease: v0.1.0\nManifest: ' + manifestUrl + '\nCandidate: ' + head
  };
  checkReview(ownerReview, prodRelease);
  assert.throws(() => checkReview(review, prodRelease));
  assert.throws(() => checkReview({ ...ownerReview, body: ownerReview.body.replace('Release: v0.1.0', 'Release: v0.1.1') }, prodRelease));
  assert.throws(() => checkReview({ ...ownerReview, body: ownerReview.body.replace(manifestUrl, manifestUrl.replace(head, 'c'.repeat(40))) }, prodRelease));
  assert.throws(() => checkReview({ ...ownerReview, body: ownerReview.body.replace('Candidate: ' + head, 'Candidate: ' + 'd'.repeat(40)) }, prodRelease));
});
test('manifests are production-only, mobile-only and freeze the candidate', () => {
  const manifest = value => JSON.stringify(value);
  checkManifest(manifest({ release: 'v0.1.0', frozen: { mobile: head } }), pr, 'v0.1.0');
  checkManifest(manifest({ release: 'v0.1.0', frozen: { mobile: head }, base_release: 'v0.0.9' }), pr, 'v0.1.0');
  assert.throws(() => checkManifest(manifest({ release: 'v0.1.0', destination: 'test', frozen: { mobile: head } }), pr, 'v0.1.0'));
  assert.throws(() => checkManifest(manifest({ release: 'v0.1.0', frozen: { api: head } }), pr, 'v0.1.0'));
  assert.throws(() => checkManifest(manifest({ release: 'v0.1.0', frozen: { mobile: head, api: 'b'.repeat(40) } }), pr, 'v0.1.0'));
  assert.throws(() => checkManifest(manifest({ release: 'v0.1.0', frozen: { mobile: 'short' } }), pr, 'v0.1.0'));
  assert.throws(() => checkManifest(manifest({ release: 'v0.1.0', frozen: { mobile: 'b'.repeat(40) } }), pr, 'v0.1.0'));
  assert.throws(() => checkManifest(manifest({ release: 'v0.1.1', frozen: { mobile: head } }), pr, 'v0.1.0'));
  assert.throws(() => checkManifest(manifest({ release: 'v0.1.0', frozen: { mobile: head }, base_release: 'latest' }), pr, 'v0.1.0'));
  assert.throws(() => checkManifest(manifest({ release: 'v0.1.0', frozen: { mobile: head }, extra: true }), pr, 'v0.1.0'));
  assert.throws(() => checkManifest('{ not json', pr, 'v0.1.0'));
});
test('documentation-only exemption covers prose and assets but no executable changes', () => {
  assert.ok(isDocumentationOnly(['README.md', 'LICENSE', '.github/ISSUE_TEMPLATE/engineering.md', 'docs/guide.mdx', 'docs/flow.svg']));
  for (const path of ['src/app/index.tsx', 'tests/shell.test.tsx', '.github/scripts/check-pr.mjs', '.github/workflows/engineering.yml', 'package.json', 'docs/../src/index.ts', 'app.config.ts', 'opencode.jsonc', '.githooks/pre-push']) {
    assert.equal(isDocumentationOnly([path]), false, path);
  }
  assert.throws(() => isDocumentationOnly([]));
});

function jsonResponse(value) {
  return {
    ok: true,
    status: 200,
    async json() { return value; },
    async text() { return typeof value === 'string' ? value : JSON.stringify(value); },
  };
}

function errorResponse(status) {
  return {
    ok: false,
    status,
    async json() { throw Error('Unexpected JSON read'); },
    async text() { throw Error('Unexpected text read'); },
  };
}

function fullBody(reviewValue, extra = '') {
  return [
    'Issue: #7', 'Audit: ' + audit, 'Risk: low', 'Review: ' + reviewValue,
    '## Scope', 'Check fixture metadata', '## Acceptance evidence',
    'AC1 passed on the fixture', 'AC2 passed on the fixture',
    '## Verification', 'Node tests passed', '## Risk and rollback', 'Revert the fixture',
    '## Independent review', 'Recorded in a review comment'
  ].join('\n') + extra;
}

function api(path) {
  return 'https://api.github.com/repos/' + repo + '/' + path;
}

function fixtureEnv(pullRequest) {
  const dir = mkdtempSync(join(tmpdir(), 'mobile-pr-event-'));
  const file = join(dir, 'event.json');
  writeFileSync(file, JSON.stringify({ pull_request: pullRequest }));
  return { dir, env: { GITHUB_EVENT_PATH: file, GITHUB_REPOSITORY: repo, GITHUB_TOKEN: 'fixture-token' } };
}

function routeFetch(routes) {
  return async url => {
    if (!(url in routes)) throw Error('Unexpected GitHub fixture request: ' + url);
    return routes[url];
  };
}

function commitRoute(message = 'Change fixture\n\nAI-Audit: ' + audit + '\nAI-Agent: OpenCode') {
  return jsonResponse({ commit: { message } });
}

function openIssue() {
  return jsonResponse({ state: 'open', milestone: {}, url: api('issues/7'), body: audit + '\n- [ ] AC1 — first\n- [ ] AC2 — second' });
}

const issueUrlMobile = api('issues/7');
const prUrlMobile = 'https://github.com/' + repo + '/pull/7';
const reviewMobile = {
  user: { id: 55795965 },
  author_association: 'CONTRIBUTOR',
  issue_url: issueUrlMobile,
  created_at: '2026-12-24T09:00:00Z',
  body: 'Reviewer: Independent OpenCode\nRevision: ' + head + '\nVerdict: Ready',
};

test('engineering evidence workflow keeps draft metadata distinct and runs untrusted code read-only', () => {
  const workflow = readFileSync('.github/workflows/engineering.yml', 'utf8');
  assert.match(workflow, /on:\n  pull_request:\n/);
  assert.doesNotMatch(workflow, /pull_request_target/);
  assert.match(workflow, /name: \$\{\{ github\.event\.pull_request\.draft && 'Draft metadata \(not review evidence\)' \|\| 'Engineering evidence' \}\}/);
  assert.match(workflow, /permissions:\n  contents: read\n  issues: read\n  pull-requests: read\n/);
  assert.doesNotMatch(workflow, /^\s*[a-z-]+:\s*write\s*$/m);
  assert.doesNotMatch(workflow, /write-all/);
  assert.match(workflow, /persist-credentials: false/);
  assert.doesNotMatch(workflow, /\$\{\{\s*secrets\./);
  assert.match(workflow, /GITHUB_TOKEN: \$\{\{ github\.token \}\}/);
});

test('entry point validates a ready issue branch with a current trusted review', async () => {
  const eventPr = { ...pr, body: fullBody(prUrlMobile + '#issuecomment-1234') };
  const { dir, env } = fixtureEnv(eventPr);
  const logs = [];
  try {
    await run({
      env,
      fetchImpl: routeFetch({
        [api('pulls/7')]: jsonResponse(eventPr),
        [api('issues/7')]: openIssue(),
        [api('commits/' + head)]: commitRoute(),
        [api('pulls/7/files?per_page=100')]: jsonResponse([{ filename: 'README.md' }]),
        [api('issues/comments/1234')]: jsonResponse(reviewMobile),
        [api('issues/7/comments?per_page=100')]: jsonResponse([]),
      }),
      log: line => logs.push(line),
    });
    assert.match(logs.join('\n'), /Review reference checked/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('draft metadata feedback is separate from current review evidence', async () => {
  const draftPr = { ...pr, draft: true, body: fullBody('pending') };
  const { dir, env } = fixtureEnv(draftPr);
  const logs = [];
  try {
    await run({
      env,
      fetchImpl: routeFetch({
        [api('pulls/7')]: jsonResponse(draftPr),
        [api('issues/7')]: openIssue(),
        [api('commits/' + head)]: commitRoute('Draft fixture\n\nAI-Audit: ' + audit + '\nAI-Agent: OpenCode'),
      }),
      log: line => logs.push(line),
    });
    assert.match(logs.join('\n'), /Draft metadata checked\. Not review evidence\./);
    assert.doesNotMatch(logs.join('\n'), /Review reference checked/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('old draft events and changed revisions are rejected on an unchanged SHA', async () => {
  const draftEvent = { ...pr, draft: true, body: fullBody('pending') };
  const liveReady = { ...pr, draft: false, body: fullBody(prUrlMobile + '#issuecomment-1234') };
  const oldDraft = fixtureEnv(draftEvent);
  try {
    await assert.rejects(
      () => run({ env: oldDraft.env, fetchImpl: routeFetch({ [api('pulls/7')]: jsonResponse(liveReady) }), log: () => {} }),
      /draft state changed since this event/
    );
  } finally {
    rmSync(oldDraft.dir, { recursive: true, force: true });
  }

  const readyEvent = { ...pr, body: fullBody(prUrlMobile + '#issuecomment-1234') };
  const liveDraft = { ...readyEvent, draft: true, body: fullBody('pending') };
  const newDraft = fixtureEnv(readyEvent);
  try {
    await assert.rejects(
      () => run({ env: newDraft.env, fetchImpl: routeFetch({ [api('pulls/7')]: jsonResponse(liveDraft) }), log: () => {} }),
      /draft state changed since this event/
    );
  } finally {
    rmSync(newDraft.dir, { recursive: true, force: true });
  }

  const movedHead = { ...readyEvent, head: { ...readyEvent.head, sha: 'c'.repeat(40) } };
  const changed = fixtureEnv(readyEvent);
  try {
    await assert.rejects(
      () => run({ env: changed.env, fetchImpl: routeFetch({ [api('pulls/7')]: jsonResponse(movedHead) }), log: () => {} }),
      /head changed since this event/
    );
  } finally {
    rmSync(changed.dir, { recursive: true, force: true });
  }

  const movedBase = { ...readyEvent, base: { ref: 'test' } };
  const baseChanged = fixtureEnv(readyEvent);
  try {
    await assert.rejects(
      () => run({ env: baseChanged.env, fetchImpl: routeFetch({ [api('pulls/7')]: jsonResponse(movedBase) }), log: () => {} }),
      /base changed since this event/
    );
  } finally {
    rmSync(baseChanged.dir, { recursive: true, force: true });
  }
});

test('withdrawn or deleted review evidence is refused on an unchanged SHA', async () => {
  const eventPr = { ...pr, body: fullBody(prUrlMobile + '#issuecomment-1234') };
  const { dir, env } = fixtureEnv(eventPr);
  const withdrawn = { ...reviewMobile, body: reviewMobile.body.replace('Verdict: Ready', 'Verdict: Changes needed') };
  const base = {
    [api('pulls/7')]: jsonResponse(eventPr),
    [api('issues/7')]: openIssue(),
    [api('commits/' + head)]: commitRoute(),
    [api('pulls/7/files?per_page=100')]: jsonResponse([{ filename: 'README.md' }]),
    [api('issues/7/comments?per_page=100')]: jsonResponse([]),
  };
  try {
    await assert.rejects(
      () => run({ env, fetchImpl: routeFetch({ ...base, [api('issues/comments/1234')]: jsonResponse(withdrawn) }), log: () => {} }),
      /Expected values|Verdict|Ready/i
    );
    await assert.rejects(
      () => run({ env, fetchImpl: routeFetch({ ...base, [api('issues/comments/1234')]: errorResponse(404) }), log: () => {} }),
      /GitHub read failed: 404/
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('superseded review evidence uses the current pull request body on an unchanged SHA', async () => {
  const staleEvent = { ...pr, body: fullBody(prUrlMobile + '#issuecomment-1234') };
  const current = { ...pr, body: fullBody(prUrlMobile + '#issuecomment-5678') };
  const { dir, env } = fixtureEnv(staleEvent);
  const superseded = { ...reviewMobile, body: reviewMobile.body.replace('Verdict: Ready', 'Verdict: Changes needed') };
  const routes = {
    [api('pulls/7')]: jsonResponse(current),
    [api('issues/7')]: openIssue(),
    [api('commits/' + head)]: commitRoute(),
    [api('pulls/7/files?per_page=100')]: jsonResponse([{ filename: 'README.md' }]),
    [api('issues/comments/1234')]: jsonResponse(reviewMobile),
    [api('issues/comments/5678')]: jsonResponse({ ...superseded, id: 5678 }),
    [api('issues/7/comments?per_page=100')]: jsonResponse([]),
  };
  try {
    await assert.rejects(
      () => run({ env, fetchImpl: routeFetch(routes), log: () => {} }),
      /Expected values|Verdict|Ready/i
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('an untrusted account claiming Owner is refused on production', () => {
  const manifestUrl = 'https://github.com/' + repo + '/blob/' + head + '/releases/v0.1.0.json';
  const prodPr = { ...pr, head: { ...pr.head, ref: 'test' }, base: { ref: 'main' }, body: body + '\nRelease: v0.1.0\nManifest: ' + manifestUrl };
  const claim = {
    ...reviewMobile,
    user: { id: 1 },
    author_association: 'COLLABORATOR',
    body: 'Reviewer: Owner\nRevision: ' + head + '\nVerdict: Ready\nRelease: v0.1.0\nManifest: ' + manifestUrl + '\nCandidate: ' + head,
  };
  assert.throws(() => checkReview(claim, prodPr), /trusted repository maintainer/);
});
