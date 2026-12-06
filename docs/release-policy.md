# Release policy

Nodus for Zotero is released from this repository. Every release is a GitHub
release with two files:

- `nodus-zotero.xpi`, the plugin;
- `updates.json`, the feed Zotero reads to offer updates. It lists every
  version, newest first, each with its immutable download link and SHA-256.

The plugin's `update_url` is
`https://github.com/jorgepb96/nodus-for-zotero/releases/latest/download/updates.json`,
so the Latest release is what every installed copy sees.

## Where the plugin came from

Up to 5.21.0.17 the plugin was built and released from
[jorgepb96/nodus](https://github.com/jorgepb96/nodus):

- with each Nodus release, at the Nodus version (`v5.21.0`);
- or on its own as a plugin-only release (`zotero-v5.21.0.16`), never Latest
  there, added to the update feed of the Latest Nodus release.

5.21.0.17 was the last one published there and the first one that reads its
updates from this repository. Copies older than 5.21.0.17 still read the Nodus
feed. That feed already offers 5.21.0.17, so they update to it first and then
follow this repository. Nodus Research keeps shipping the XPI with its desktop
app: its release build downloads the Latest release from here and checks its
hash.

## Versions

- `zotero-plugin/manifest.json` holds the version. Nothing else has to change.
- Versions are dotted numbers with three or four parts (`5.21.0.18`,
  `5.22.0`). Each release must be greater than the one before it: Zotero only
  installs a higher version.
- The four-part numbers continue from the ones used in Nodus. Moving to a new
  three-part line (for example `5.22.0` or `6.0.0`) is fine whenever a release
  deserves it. The plugin's number doesn't have to match a Nodus version.
- Check `strict_min_version` and `strict_max_version` before each release. The
  plugin supports Zotero 9, 10 and 11 today.

## Release notes

Write `docs/releases/<version>.md` in English. It's published as the release
description, word for word.

- Start with one line on what the release is, then `## New features` and
  `## Fixes` (or `## Improvements`) with short, bold-labelled bullets.
- Describe what the user notices, not the implementation.
- No mention of the tools used to write the code or the notes.

`scripts/release.mjs` rejects notes that are missing, too short, in Spanish or
that mention those tools.

## Publishing

1. Open an issue and a pull request in English that raise the version and add
   the notes. Merge when the required checks are green.
2. Push the annotated tag on the merge commit:

   ```bash
   git tag -a v5.21.0.18 -m "Nodus for Zotero 5.21.0.18" <merge-commit>
   git push origin v5.21.0.18
   ```

3. The **Release** workflow:
   - checks the tag against the manifest, the notes, and that the version is
     newer than the Latest release;
   - runs the lint, the typecheck and the tests, and builds the XPI;
   - merges the new entry into the published `updates.json`;
   - publishes the release as Latest;
   - downloads the feed and the XPI the way Zotero will, and checks the link and
     the hash.

   It can also be started by hand from **Actions › Release** for an existing
   tag.
4. In Zotero, **Tools › Plugins › ⚙ › Check for Updates** offers the new
   version.

If a run fails before publishing, nothing is published: fix the cause, move the
tag to the fixed commit and run it again. If it fails after publishing, delete
the release (not the tag) and rerun the workflow by hand.

## Nodus Research

Nodus Research bundles the Latest XPI from here in each desktop release and
attaches the same `updates.json` to that release. That keeps copies older than
5.21.0.17 able to update. A plugin release doesn't need a Nodus release.
