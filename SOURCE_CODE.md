<!--
SPDX-FileCopyrightText: 2026 Jorge Pérez Burgueño and Nodus contributors
SPDX-License-Identifier: AGPL-3.0-only
-->

# Corresponding source for Nodus for Zotero

Nodus for Zotero is licensed exclusively under the GNU Affero General Public
License v3.0 (`AGPL-3.0-only`). The complete, unmodified license text is in
[`LICENSE`](LICENSE).

Every release has an immutable tag in this repository, `vX.Y.Z[.N]`, with the
complete source of the XPI it publishes:

- Releases: https://github.com/jorgepb96/nodus-for-zotero/releases
- Source tree of a release: `https://github.com/jorgepb96/nodus-for-zotero/tree/v<version>`
- Tar archive: `https://github.com/jorgepb96/nodus-for-zotero/archive/refs/tags/v<version>.tar.gz`

Versions up to 5.21.0.17 were developed in the Nodus Research repository and
tagged there as `zotero-v<version>` (plugin-only releases) or `v<version>`
(releases shipped with Nodus): https://github.com/jorgepb96/nodus/releases.

The source includes the plugin, the build and release scripts, the lockfile
and the files reused from Nodus Research (`vendor/nodus/`, `runtime/`). Install
the locked dependencies with `npm ci`, then run `npm run build` to produce
`dist-zotero/nodus-zotero.xpi`. [`CONTRIBUTING.md`](CONTRIBUTING.md) describes
the checks.
