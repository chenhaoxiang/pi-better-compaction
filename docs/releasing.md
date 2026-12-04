---
doc_type: runbook
project: workspace
status: active
truth_mode: maintained
created: 2026-10-06
verified: 2026-11-10
verified_by: manual
---

# Release maintenance

Applies only to chenhaoxiang/pi-better-compaction. The community project remains [lll9p/pi-better-compaction](https://github.com/lll9p/pi-better-compaction).

## Branch and version contract

- `main` integrates our fixes and is the GitHub default/release branch. Topic branches use pull requests and regular merges.
- `upstream-main` mirrors only the community `main` exactly; never add documentation, version bumps, merge commits, or fork fixes to that mirror. Existing historical branches are retained.
- The `upstream` remote fetches only `refs/heads/main` and has push URL `DISABLED`. Refresh the mirror with a normal fast-forward push; if it has diverged, stop and preserve both tips rather than force-pushing.
- Package version: `<community-base-version>-fork.<N>`; release tag: `v<package-version>`. N starts at 1 and increments for each fork release on the same community base. Never reuse tags or replace published assets.
- `-fork.N` identifies a maintained fork; GitHub Releases are marked stable/latest, not experimental prereleases. This does not change SemVer ordering in npm.

## Retained community baseline

This source targets **0.7.4-fork.9**, adding narrow Pi 1.7 completed and grammar custom tool-call replay compatibility while retaining native-entry verified prefix reuse and cooperative linear portable planning. Partial progress never replaces complete history; new-call usage excludes reused work, and cancellation does not prove remote closure/refund. Prefixes absent from older runtimes cannot be reconstructed after the fact. Previous fork.6 and its V2 diagnostics remain retained; see the bilingual README and the existing owner Change for this candidate contract. A source version does not certify publication, installed selection or live-session activation. The previous verified published and installed maintained version is **0.7.4-fork.5**; **0.7.4-fork.4** remains the previous immutable rollback release. Exact review/CI, package checksums and installed acceptance are recorded in [the maintenance report](maintenance/2026-10-30-replay-parity-fork5.md). Its bounded feature contract is in [the feature guide](compaction-diagnostics.md). The previous release facts below describe the retained community base, not the new candidate's installed acceptance.

Version **0.7.4-fork.1** integrates community main `724f91cd10795d005f0f00e0c399f94f9d03ad93`, retaining Anthropic on-demand signed-block compaction and the fork's opaque-checkpoint, lazy portability, fallback and serializer fixes. It adds the exact gateway conflict retry and fork-correct checkpoint-switch advice; see [upgrade evidence](maintenance/2026-10-10-community-0.7.4.md). The merge’s API-specific early return was corrected so Anthropic cannot bypass the OpenAI opaque-history guard. Provider-reported Anthropic usage is mapped without fabricating missing counts. The previous installed cache and its untracked lockfile are preserved; fixed release installation uses a separate permanent directory.

## Publish every version

1. Fetch origin/main and create an isolated worktree from the latest remote integration branch. Keep all pre-existing dirty work untouched.
2. Merge only reviewed community changes when needed; resolve conflicts without discarding fork fixes. Update package version, lockfile metadata (when present), and both README files.
3. Run `npm test`, `npm run test:coverage` and `npm run test:pi` with synthetic/provider-free fixtures. Strict tsc has pre-existing errors and is not a passing gate. Review the exact diff and required CI.
4. Merge the PR normally, then verify the remote main contains the validated head.
5. At that exact main commit, run `npm pack --ignore-scripts --pack-destination tmp/release`. Inspect/extract the tarball and smoke-load it in an isolated Pi agent directory without model requests.
6. Write `release-manifest.json` with repository, version, exact source commit, community base, mirror tip, package filename and SHA-256. Generate `SHA256SUMS` for both the tarball and manifest. Required fields and canonical forms are specified below in Manifest consumer contract: schemaVersion: 1, canonical repository URL, version, tag, sourceCommit, package and packageSha256.
7. Create a GitHub Release with `gh release create v<version> --target <exact-main-sha> --latest`, attaching the tarball, manifest and checksums. Never run `npm publish` against the upstream author's package.
8. Download the published assets afresh, verify `shasum -a 256 -c SHA256SUMS`, and smoke-load the downloaded package. Record the PR, tests and installation limitations in release notes.

## Installation

Prefer the pinned git command in README. For offline/artifact installs, download the three release assets into a temporary directory, verify the checksums, then extract the package into a permanent user-owned package directory and run `pi install /absolute/path/to/package`. Do not leave an active install under a temporary release directory. Restart Pi or use `/reload` after installation; disk changes do not hot-reload existing sessions.

Keep the previous release/source available for rollback. Do not unload/downgrade this extension while a session still relies on opaque checkpoints.

## 中文摘要

`main` 是保留我们修复的维护主线，`upstream-main` 只镜像社区主分支。版本使用社区基线加 `-fork.N`，每次通过测试的版本都发布固定 tag、GitHub Release、可安装包、来源清单和 SHA-256 校验文件。社区镜像领先不代表该新功能已进入本次发布；不能用纯社区树覆盖我们的修复。安装后需重启或 reload，已有会话不会自动切换。

## Manifest consumer contract

For new releases, release-manifest.json must include schemaVersion: 1, repository as the canonical https://github.com/owner/repo URL, version, tag, exact sourceCommit and 64-hex packageSha256. The package filename is recorded as package. Do not replace published assets to repair metadata: preserve the original and use a separately named, checksum-bound projection only when the source/package identity is unchanged; label that projection as supplementary, not original. The 2026-10-14 installation closeout records the bounded repair. A maintenance monitor resolving tag association provides neither byte verification nor process hot-load proof.
