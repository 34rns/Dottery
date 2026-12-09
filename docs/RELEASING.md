# Releasing Dottery

The first release is [**0.1.0 on GitHub**](https://github.com/34rns/Dottery/releases/tag/v0.1.0). It includes the CLI tarball, web ZIP, complete media kit and SHA-256 checksums. GitHub's asset digests were verified against the uploaded files. The npm package has not been published. See the [release notes](releases/0.1.0.md) and [changelog](../CHANGELOG.md). Local build output in `dist/release-assets/v0.1.0/` is excluded from Git.

## Version and prepare

The root `package.json` is the source version for the single public npm tarball. The checked-in workspaces remain private. Use stable `MAJOR.MINOR.PATCH` versions: patch for compatible fixes, minor for compatible features, and major for deliberate incompatible public-contract changes. Before a release, move notable entries from **Unreleased** to a dated `[version]` section, add `docs/releases/<version>.md`, and set both versions in `server.json` to the root package version. `release:prepare` rejects a version or tag mismatch.

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm release:prepare v0.1.0
npm publish ./dist/release-assets/v0.1.0/dottery-0.1.0.tgz --dry-run --offline --access public --ignore-scripts
```

The first command needs the pinned Node/pnpm versions in CI. The second builds all workspaces and assembles `dottery-0.1.0.tgz`, `dottery-web-0.1.0.zip`, `SHA256SUMS`, and `NOTES.md` (the draft plus the versioned changelog). The npm command above uses dry-run mode only. Verify the release archives with `sha256sum --strict -c SHA256SUMS` from that version's output directory, or compare both files with PowerShell `Get-FileHash -Algorithm SHA256`.

Use an empty install prefix for the two installed package checks: run `npm install --prefix /path/to/empty-folder --ignore-scripts --no-audit --no-fund /absolute/path/to/dottery-0.1.0.tgz`, then run `node scripts/check-doctor.mjs /path/to/empty-folder/node_modules/dottery/dist/bin/dottery.mjs` and the same invocation with `scripts/check-headless.mjs`. Serve the extracted web ZIP at the root of a static HTTP origin to check editor startup. For container verification, follow [the Docker guide](DOCKER.md).

## Publish only after approval

1. Review the dry-run output and the exact commit on `main`. Set up the `npm-release` GitHub environment with reviewer approval and protection for version tags. Use the repository Actions variable `DOTTERY_ENABLE_RELEASES=true` only when publication is authorized. Tags on forks or commits outside `main` will not pass the release gate.
2. Set up [npm trusted publishing](https://docs.npmjs.com/trusted-publishers/) for owner `34rns`, repository `Dottery`, workflow `release.yml`, environment `npm-release`, with direct `npm publish` permission. The GitHub-hosted job requests an OIDC token and publishes with [provenance](https://docs.npmjs.com/generating-provenance-statements/). For a new package without a trusted-publisher settings page, use npm's approved owner bootstrap path. If using an eligible short-lived granular automation token, set it as the environment secret `NPM_BOOTSTRAP_TOKEN` for the initial run only, then revoke and remove it after OIDC is configured. Confirm npm ownership and account policy before creating a public tag.
3. Create and push `v0.1.0` only after approval. The [release workflow](../.github/workflows/release.yml) verifies the tag, tests/builds, checks the installed package, smokes the Linux daemon container, and uploads versioned assets. The approval-gated job publishes the exact tarball. The subsequent GitHub Release attaches both archives and hashes with the assembled notes. On retry, an existing npm version is accepted only when its integrity matches. Existing GitHub assets are compared before any missing draft assets are uploaded.
4. Verify the npm version and signed provenance, the GitHub Release asset hashes, and a fresh install. Registry submission, Pages publication, and launch posts have separate instructions in [distribution](DISTRIBUTION.md) and [GitHub setup](GITHUB_SETUP.md).

## Local dry run

2026-12-09 on Windows, Node 26.12.1, npm 12.2.3, and pnpm 12.26.0:

| Check | Result |
| --- | --- |
| `pnpm release:prepare v0.1.0` | Built the 678,720-byte tarball, 430,058-byte web ZIP, notes with two screenshots and versioned changelog, and matching SHA-256 checksums. Rejected `v0.1.1` against the 0.1.0 manifest. |
| `npm publish … --dry-run --offline --access public --ignore-scripts` | Passed for `dottery@0.1.0` with 30 packaged files; npm reported its expected dry-run login warning. |
| Fresh offline install and `scripts/check-doctor.mjs` | Verified built CLI help, startup readiness, occupied-port reporting, invalid configuration, and no token disclosure. |
| `scripts/check-headless.mjs` on the same install | Watch/headless export bytes matched; the installed launcher exercised live MCP, art resources, references and Inbox. |
| Extracted production web ZIP | Matched the original build byte-for-byte (plus `LICENSE`) and opened as a standalone project in Chromium. |
| `pnpm site:build` / `pnpm site:check` | Passed the 18-route documentation and browser demo check. |
| Workspace | `pnpm lint`, `pnpm typecheck`, 140 live MCP contracts, `pnpm test:coverage --maxWorkers=2` (2,955 tests, 97.83% core lines), and `pnpm --filter @dottery/web test:e2e` (156 Chromium cases) passed. |
| Workflow and Compose | `actionlint` and official Compose 5.8.1 `config --quiet` passed. The Dockerfile's source set also passed a fresh frozen install and built the same npm tarball on Windows. |

This machine has no Docker engine or WSL. The hosted workflow includes the Linux image build and runtime smoke. Live npm authentication, provenance generation, and GitHub Release creation require the approved hosted run.

The repo does not produce separate desktop installers. For local troubleshooting, run `dottery doctor [--daemon-port PORT] [--config PATH]`. It checks Node, loopback port availability, config and Inbox paths without creating configuration or printing the token. Exit 1 means a readiness check needs attention; a running daemon may already own the checked port. Exit 2 means invalid arguments.
