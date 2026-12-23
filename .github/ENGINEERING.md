# Engineering handoff

Use the [delivery workflow](https://github.com/Gym-One-Fitness/gym-one-fitness-docs/blob/main/docs/git-workflow.md) and the applicable repository instructions. One issue, one branch, one PR to dev. Never push directly to dev, test or main.

- Claim an open milestone issue, record its audit ID as a cross-reference in the body and post a start update. Keep prompts and register details out of public issues and PRs. Use a dedicated worktree if another agent is busy here.
- Start from origin/dev. Use feature, fix, refactor, docs, testing, chore or authorised hotfix followed by a slash, issue number, hyphen and short description.
- Use AI-Audit and AI-Agent trailers. Record progress, blockers, actual tests and PR links in the issue. Keep the issue open through release validation.
- Open a draft PR with the supplied template. Run `npm run check`, `npm test -- --preset jest-expo/android` and `node --test .github/scripts/check-pr.test.mjs`. Hand off the exact head to a fresh independent reviewer permitted by the [review authority](https://github.com/Gym-One-Fitness/gym-one-fitness-docs/blob/main/docs/review-authority.md): GPT-6.3 Astra, Kimi K3.1 Pro, an approved OpenCode model or an owner-nominated model. Record the actual provider and model. Self-review does not count.
- Documentation-only changes do not need independent review. Record `Review: Not required (documentation-only)` on the pull request; the check only accepts non-executable documentation files. For any other reviewer model, the owner records a `Reviewer nomination: <name>` comment on the pull request or linked issue before the review starts.
- Promotions to `test` need no manifest. Promotions from `test` to `main` require a `Release` and pinned `Manifest` from this repository's `release-manifests` branch; see [release manifests](https://github.com/Gym-One-Fitness/gym-one-fitness-docs/blob/main/docs/release-manifests.md). Do not promote production as an implementation agent.
- To enable the local pre-push guard, inspect .githooks/pre-push and install a copy in the active Git hooks directory. Preserve any existing hook. Local hooks and CI do not replace server protection.
