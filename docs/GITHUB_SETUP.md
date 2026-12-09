# GitHub repository setup

Use these values in [`34rns/Dottery` → About → Edit](https://github.com/34rns/Dottery) when the branch is approved to land. This file records settings for a maintainer to apply.

**Description**

```text
Pixel art editor and sprite sheet maker for manual drawing or AI editing through MCP. Open source and local-first, with animation, tilemaps, reference images, and headless exports.
```

**Website**: `https://34rns.github.io/Dottery/` (set after the Pages URL serves the site).

When site publication is approved, select **Settings → Pages → Build and deployment → Source → GitHub Actions**. Run **Docs and browser demo** manually from `main` and confirm the site and `/app/` open before setting the Website field. [Local preview commands](../site/README.md) let you review the same build beforehand.

**Topics** (20):

```text
pixel-art pixel-art-editor pixelart sprite-editor sprite-sheet spritesheet animation gamedev game-development indie-game mcp mcp-server model-context-protocol ai-agents claude local-first open-source typescript tilemap aseprite-alternative
```

**Social preview**: Go to **Settings → General → Social preview → Edit → Upload an image** and select [`branding/social-preview.png`](../branding/social-preview.png) (1280×640). Check the preview crop after upload. [GitHub's instructions](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/customizing-your-repositorys-social-media-preview).

## Labels

In **Issues → Labels**, keep existing labels of the same name and add any missing ones. Apply `good first issue` when a change is bounded and the steps are documented. The [draft issues](good-first-issues.md) are ready for selection and deduplication.

| Label | Color | Description |
| --- | --- | --- |
| `bug` | `d73a4a` | Something is not working as documented |
| `enhancement` | `a2eeef` | New behavior or an improvement |
| `good first issue` | `7057ff` | A bounded first contribution with clear checks |
| `help wanted` | `008672` | Maintainers welcome help on this issue |
| `mcp` | `1d76db` | MCP tools, clients, and shared editing |
| `ui` | `f9d0c4` | Browser editor and interaction |
| `core` | `5319e7` | Document, pixels, commands, and formats |
| `docs` | `0075ca` | Guides, examples, and reference |
| `question` | `d876e3` | Help using Dottery |
| `dependencies` | `0366d6` | Dependency or workflow-action updates |

## Discussions, security, and releases

1. In **Settings → General → Features**, enable Discussions. Under **Discussions → Categories**, set up **Announcements** (announcement), **Q&A** (question and answer), **Ideas** (open-ended), and **Show your art** (open-ended). See [category setup](https://docs.github.com/en/discussions/managing-discussions-for-your-community/managing-categories-for-discussions).
2. In **Show your art**, open and pin a discussion titled **Show your art** with the text below. The repo [code of conduct](../CODE_OF_CONDUCT.md) applies.

   > What did you make with Dottery? Share an image or GIF you have permission to post, describe how you made it, and tell us which tool helped most. Add a short image description so everyone can follow along. An editable project link is optional. State the license if you want others to reuse the artwork.

3. In **Settings → Advanced Security**, enable private vulnerability reporting and verify that **Security → Advisories → Report a vulnerability** opens the private form. See [GitHub's official setup](https://docs.github.com/en/code-security/security-advisories/working-with-repository-security-advisories/configuring-private-vulnerability-reporting-for-a-repository).
4. Use the [release template](RELEASE_TEMPLATE.md) and [`CHANGELOG.md`](../CHANGELOG.md) when preparing release notes. Leave a draft until the tagged build, hashes, and install steps have been checked.
5. Confirm Dependabot opens dependency update PRs against `main` from the [committed config](../.github/dependabot.yml). Review the test results and lockfile diff before merging.

## Protect `main`

Open **Settings → Branches** (or **Rules → Rulesets**) and target `main`. Require a pull request and the successful **verify** job from [CI](../.github/workflows/ci.yml). The check appears after its first run; choose the actual GitHub Actions check. Require up-to-date branches and resolved review conversations. Enable one approval and code-owner review once there is a second eligible reviewer so the only maintainer is not blocked by a self-review requirement. Disallow force-push and deletion; review any bypass roles before enabling the rule. Verify with a test pull request when the owner is ready. See [protected branches](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches).

The README links the status badge to the main-branch [CI workflow](https://github.com/34rns/Dottery/actions/workflows/ci.yml). The [published baseline run](https://github.com/34rns/Dottery/actions/runs/48044193153) passed. Extension CI still needs its hosted run after landing.
