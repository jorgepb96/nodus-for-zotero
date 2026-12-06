# Contributing to Nodus for Zotero

Thanks for helping improve Nodus for Zotero. Bug reports, feature proposals,
documentation, translations, tests and code are all welcome.

Nodus for Zotero belongs to the [Nodus](https://github.com/jorgepb96/nodus)
family and follows the same contribution rules, Contributor License Agreement
and pull-request checks as Nodus Research. Until version 5.21.0.17 it was
developed inside the Nodus repository, where its earlier history lives.

By participating, you agree to follow the [Code of Conduct](CODE_OF_CONDUCT.md).

## Language

All issues and pull requests are written in English, including titles,
descriptions, comments and review discussion.

## Before opening an issue

Search the existing issues first. If one matches, add your context there instead
of opening a duplicate.

- **Bug report** for reproducible failures or incorrect behavior.
- **Feature request** for a new capability or an improvement.
- Problems with the Nodus desktop app itself go to the
  [Nodus repository](https://github.com/jorgepb96/nodus/issues/new/choose).

Include the plugin version (Zotero › Tools › Plugins), your Zotero version, your
operating system and whether the plugin runs standalone or connected to Nodus.

Never include API keys, passwords, personal data, private notes, unpublished
research or documents you aren't allowed to share in a public issue. Security
vulnerabilities are reported privately, as [SECURITY.md](SECURITY.md) explains.

## Development setup

You need Node.js 22.12 or later and npm. Zotero 9, 10 or 11 is needed only to
try the plugin by hand or run the live smoke.

```bash
npm ci                 # locked dependencies
npm run build          # dist-zotero/nodus-zotero.xpi and updates.json
```

Install the XPI in Zotero from **Tools › Plugins › ⚙ › Install Plugin From
File**. Use a separate Zotero profile and public or made-up documents while you
develop.

## Repository layout

| Path | What it holds |
| --- | --- |
| `zotero-plugin/` | The plugin: `bootstrap.js`, `manifest.json`, `content/` (sidebar, reader, services and windows), `locale/` and `icons/`. |
| `zotero-plugin/notepad/` | Notepad's React sources, build and tests. Only the bundle ships. |
| `scripts/` | XPI build, release checks, live smoke, tests and repository automation. |
| `runtime/` | The Python pieces the plugin installs on demand: BabelDOC driver, voice sidecar, pinned CPython. |
| `vendor/nodus/` | Files reused from Nodus Research (voice catalogues, editor components). Change them there first, then copy them here. |
| `docs/` | Feature notes, release notes (`docs/releases/`) and maintainer guides. |

## Quality checks

```bash
npm run verify         # lint, typecheck, tests and XPI build
```

Changes to startup, the reader, the sidebar or packaging should also run the live
smoke. It starts a real Zotero with a throwaway profile, installs the freshly
built XPI and checks that the plugin starts:

```bash
npm run smoke
```

The **CI** workflow runs on every pull request. Its `test` job is the required
check: it runs the lint, the typecheck, every test (plugin and repository
automation) and the XPI build, and uploads the XPI so reviewers can install it.

## Publishing releases

[docs/release-policy.md](docs/release-policy.md) has the full procedure. In short:

1. In a pull request, raise `version` in `zotero-plugin/manifest.json` and add
   English notes in `docs/releases/<version>.md`.
2. After it merges, push the tag `v<version>` on the merge commit.
3. **Release** checks the tag, the notes and that the version is newer than the
   published one, runs the tests, builds the XPI and publishes it as the Latest
   release with an `updates.json` that keeps every earlier version. Installed
   plugins find it through **Check for Updates**.

## Project conventions

- Keep the plugin local-first. New network access must be explicit, documented
  and started by the user.
- Never change a Zotero item, attachment or annotation unless the user asked for
  that action.
- Document text goes to an AI provider only when the user chose that provider.
  Standalone mode must keep working without Nodus.
- Keep answers tied to real sources. Don't fabricate citations, pages or links.
- Add focused tests for behavior changes and regression fixes.
- Reuse the plugin's existing components and styles before adding new ones.
- Don't commit build outputs, `node_modules`, Zotero profiles, credentials or
  documents you aren't allowed to share. Test fixtures are synthetic.

### User-interface text

Every new string needs its English and Spanish text (`locale/*/nodus.ftl` for
Zotero's own UI, the string tables in `content/` for the sidebar and windows).
Write plain, explanatory text without metaphors.

## Pull requests

Every change reaches `main` through a pull request; nobody pushes to `main`
directly, maintainers included.

Every pull request must address an existing issue. Open or find the issue first
and link it from **Development**, or write `Closes #123` / `Fixes #123` in the
description. A plain `#123` mention doesn't create the link. The required
**Issue linked** check blocks merging until the link exists. After changing a
sidebar link, maintainers can run **PR checks** by hand or comment `retry` on
the PR to refresh the result.

Keep each pull request focused on one coherent change. In it:

- Explain the problem and the chosen solution.
- Reference the issue with `Closes #123` when the PR should close it.
- List the checks you ran.
- Attach screenshots whenever possible: before-and-after images for visible UI
  changes and reproduction evidence for bug fixes.
- Call out privacy effects, network access or compatibility risks.
- Update documentation, translations and release notes when behavior changes.

All required checks, **test**, **Issue linked** and **CLA / signature**, must
pass. Every human author and coauthor must accept the
[Contributor License Agreement](CLA.md) before a pull request can be merged.

When the checks for the current revision finish, the bot mentions the author
with the failing checks, links and short log excerpts. When every check passes,
it mentions the repository owner and the author once each. That means the PR is
ready for review; it doesn't promise a merge. Maintainer setup and operation:
[PR checks automation](docs/pr-checks.md).

## Licensing

The project uses the [GNU Affero General Public License v3.0](LICENSE), SPDX
`AGPL-3.0-only`. Contributions also require explicit acceptance of the
[Nodus for Zotero Contributor License Agreement](CLA.md). You keep ownership and
grant the maintainer permission to sublicense and relicense your Contribution,
including under different open-source, source-available or commercial terms.
You must have the authority to grant these rights and keep all applicable
third-party notices.

### Accepting the CLA

1. Read [CLA.md](CLA.md).
2. Open **CLA / signature → Details** in your pull request's checks.
3. Copy the exact acceptance statement, including the document digest, from the
   workflow summary and post it as a **new comment from your own GitHub account**
   on the pull request. Don't edit an existing comment to sign.
4. The workflow records the acceptance and rechecks open pull requests. You only
   accept once for this exact agreement. Every other author and coauthor must do
   the same; a maintainer can't accept on another person's behalf.

The check covers the pull request author and all commit authors and coauthors.
Use commit email addresses associated with the right GitHub accounts. AI-assisted
contributions are welcome: the person submitting them must review them, accept
the CLA and have the authority to grant the required rights. Recognized tool
attributions don't need a separate signature; see
[the maintenance guide](docs/cla-maintenance.md#ai-attributions).

Acceptance records are public on the `cla-signatures` branch. Maintainer setup
and recovery are in [docs/cla-maintenance.md](docs/cla-maintenance.md).
