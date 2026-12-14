# Agent Gateway AI Release Guardrail

These instructions apply to every AI agent working in this repository. The goal is a reliable release with minimal duplicated local work: GitHub Actions is the authoritative full test environment, while local checks are risk-based.

## When this guardrail is mandatory

Use this procedure when a task includes any of the following:

- changing the application version;
- committing or pushing release-related changes to `main`;
- creating or publishing a Git tag or GitHub Release;
- changing CI/CD, packaging, update metadata, authentication, Electron startup, or platform connection behavior;
- fixing a CI/CD failure that will be followed by another push or release.

For read-only questions, documentation-only analysis, or ordinary unpublished source changes, run only relevant focused checks.

## Safety rules

1. Inspect `git status --short --branch`, branch, remotes, version, and existing release artifacts before release work.
2. Preserve unrelated user changes. Never reset, discard, or overwrite them.
3. Use `main` for releases unless the user explicitly requests another branch.
4. Do not disable, weaken, skip, or delete a test merely to make a failure disappear.
5. Never publish from a dirty or divergent tracked worktree. The tag, local `main`, and `origin/main` must reference the same commit.
6. Do not run `npm ci`, packaging, or cleanup while another build is using `node_modules` or `release` artifacts.
7. Before deleting release output, resolve and verify the target is this repository's `release` directory. Preserve application data and encrypted platform sessions.
8. Never commit or upload credentials, session files, `.env` secrets, API keys, or secret-bearing logs.
9. Diagnose a failed focused check or GitHub job and fix its cause. Rerun that focused check plus the standard preflight; do not repeat unrelated heavy local suites unless the change affects them.
10. Treat genuine runner or network failures as infrastructure failures, but do not label reproducible product failures as infrastructure problems.

## Standard local pre-push

Before pushing source changes to `main`, run the preflight from the repository root.

```powershell
npm run ci:prepush
```

This installs both locked JavaScript dependency trees and runs release configuration, syntax, desktop coverage, platform, visual, and isolated Fake Provider performance checks. Dependency installation retries only recognized transient network failures; functional failures remain blocking. Review any generated notice diff before committing.

Then run focused tests for the files changed. Examples:

- desktop/server behavior: `npm run test:coverage`;
- platform behavior: `npm run test:platform`;
- renderer/layout/localization: `npm run test:visual`;
- performance-sensitive data-path changes: `npm run performance:smoke`;
- packaging, updater, Electron startup, or bundled runtime changes: `npm run dist:all`, then `npm run test:packaged`, then `npm run checksums`.

Documentation-only changes may use focused checks. GitHub `CI`, `Security gates`, and the isolated `Performance tests` smoke remain authoritative gates on the pushed commit. Longer performance and security suites run on their scheduled or manually dispatched workflows.

## Publishing from main

1. Update the stable version in `package.json` and `package-lock.json` and refresh notices.
2. Review the staged diff, run `git diff --cached --check`, and commit the final source to `main`.
3. Close any local copy using executables under `release/`.
4. Run `npm run release:push` once.

The `release:push` command automatically:

- rejects a dirty, divergent, wrong-branch, or already-used-version release before pushing;
- runs the standard pre-push checks plus Windows build and packaged application smoke tests;
- retries only recognized dependency/network transport failures;
- pushes the validated main commit;
- verifies a clean tracked worktree and exact synchronization with `origin/main`;
- waits for `CI`, `Security gates`, and `Performance tests` to succeed for that commit;
- creates and pushes the matching `v<package version>` tag if it does not already exist;
- waits for `Release Windows app` to build and test the installer and Portable app;
- verifies the public, stable Latest Release and its five update assets.

Use `npm run release:publish -- --verify-only` to read back an existing release without creating or pushing anything. See `docs/RELEASING.md` for the concise operator guide.

If a required pre-tag GitHub workflow fails, fix the cause, run the focused failing check and `npm run ci:prepush`, commit the fix, then rerun `npm run release:push`. If the version tag was already created, bump the version for the corrected release. Never move an existing version tag to a different commit.

## Required release evidence

Before reporting success, verify:

- application version and release commit SHA;
- local `main`, `origin/main`, and tag commit are identical;
- standard preflight and relevant focused checks passed;
- GitHub `CI`, `Security gates`, and `Performance tests` succeeded;
- `Release Windows app` succeeded;
- Release is public, stable, and marked Latest;
- installer, Portable executable, blockmap, `latest.yml`, and `SHA256SUMS.txt` are uploaded and non-empty;
- tracked worktree is clean and synchronized with `origin/main`.

If any required item is missing, report the release as incomplete.
