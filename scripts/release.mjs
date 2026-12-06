// SPDX-FileCopyrightText: 2026 Jorge Pérez Burgueño and Nodus contributors
// SPDX-License-Identifier: AGPL-3.0-only

// Version rules for Nodus for Zotero releases (.github/workflows/release.yml).
//
// - zotero-plugin/manifest.json holds the version. Versions are dotted numbers
//   (5.21.0.17, 5.21.0.18, 5.22.0, …) and every release is greater than the one
//   before it, because Zotero installs the highest version it is offered.
//   Up to 5.21.0.17 the plugin was released from jorgepb96/nodus with
//   zotero-vX.Y.Z.N tags; from here on this repository tags vX.Y.Z[.N].
// - Each release has English notes in docs/releases/<version>.md, published
//   as written.
// - The release is Latest, so /releases/latest/download/updates.json (the
//   update_url in the manifest) always offers the newest plugin.
//
//   node scripts/release.mjs --tag v5.21.0.18 [--previous 5.21.0.17]
//     → checks tag, manifest and notes; prints version=… and notes=… lines
//       for $GITHUB_OUTPUT.
//   node scripts/release.mjs --merge-updates <previous.json> <new.json> <out.json>
//     → the previous release's updates.json with the new entry added, newest
//       first, so the feed keeps every version.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const TAG_PREFIX = 'v';
export const PLUGIN_ID = 'nodus-zotero@nodus.app';
export const notesPathFor = (version) => path.join('docs', 'releases', `${version}.md`);

/** Dotted numeric versions with three or four parts and no leading zeros. */
export function validVersion(version) {
  return /^(0|[1-9]\d*)(\.(0|[1-9]\d*)){2,3}$/.test(String(version || ''));
}

// Compare dotted numeric versions (5.19.1 < 5.19.1.1 < 5.20.0), as Zotero does.
export function compareVersions(a, b) {
  const pa = String(a).split('.').map(Number), pb = String(b).split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d < 0 ? -1 : 1;
  }
  return 0;
}

// Release notes are published as-is on GitHub: English, nothing about the
// tools used to write them.
export function notesProblems(text) {
  const problems = [];
  const body = String(text || '').trim();
  if (body.length < 40) problems.push('the notes are empty or too short');
  if (/claude|anthropic|co-authored-by/i.test(body)) problems.push('the notes mention Claude/Anthropic or a co-author trailer');
  if (/[áéíóúñ¿¡]/i.test(body.replace(/`[^`]*`/g, ''))) problems.push('the notes look Spanish; release notes are written in English');
  return problems;
}

// Add the new release's entries to the previous updates.json. Entries are
// keyed by version (the newer file wins on a repeat) and sorted newest first;
// Zotero installs the highest compatible one. Throws on a malformed feed.
export function mergeUpdates(previousFeed, newFeed, id = PLUGIN_ID) {
  const entries = (feed, label) => {
    const list = feed && feed.addons && feed.addons[id] && feed.addons[id].updates;
    if (!Array.isArray(list) || !list.length) throw new Error(`${label} updates.json has no entries for ${id}`);
    for (const e of list) {
      if (!e || !e.version || !/^https:\/\//.test(e.update_link || '') || !/^sha256:[0-9a-f]{64}$/.test(e.update_hash || '')) {
        throw new Error(`${label} updates.json has an incomplete entry (${e && e.version})`);
      }
    }
    return list;
  };
  const byVersion = new Map();
  for (const e of entries(previousFeed, 'Previous')) byVersion.set(e.version, e);
  for (const e of entries(newFeed, 'New')) byVersion.set(e.version, e);
  const updates = [...byVersion.values()].sort((a, b) => compareVersions(b.version, a.version));
  return { ...previousFeed, addons: { ...previousFeed.addons, [id]: { ...previousFeed.addons[id], updates } } };
}

export function checkReleaseTag(tag, { manifestVersion, previousVersion = null, root = repoRoot }) {
  const errors = [];
  if (!String(tag).startsWith(TAG_PREFIX)) errors.push(`tag ${tag} does not start with ${TAG_PREFIX}`);
  const version = String(tag).slice(TAG_PREFIX.length);
  if (version !== manifestVersion) errors.push(`tag ${tag} does not match zotero-plugin/manifest.json version ${manifestVersion}`);
  if (!validVersion(manifestVersion)) errors.push(`${manifestVersion} is not a dotted version with three or four numbers`);
  if (previousVersion && compareVersions(manifestVersion, previousVersion) <= 0) {
    errors.push(`${manifestVersion} is not greater than the published ${previousVersion}; Zotero would not offer it as an update`);
  }
  const notes = notesPathFor(manifestVersion);
  const notesAbs = path.join(root, notes);
  if (!existsSync(notesAbs)) errors.push(`missing release notes ${notes}`);
  else errors.push(...notesProblems(readFileSync(notesAbs, 'utf8')).map((p) => `${notes}: ${p}`));
  return { ok: !errors.length, errors, version: manifestVersion, notes };
}

export function manifestVersion(root = repoRoot) {
  return JSON.parse(readFileSync(path.join(root, 'zotero-plugin', 'manifest.json'), 'utf8')).version;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const arg = (name) => { const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i + 1] : null; };
  const mergeAt = process.argv.indexOf('--merge-updates');
  if (mergeAt >= 0) {
    const [previousPath, newPath, outPath] = process.argv.slice(mergeAt + 1, mergeAt + 4);
    if (!previousPath || !newPath || !outPath) { console.error('usage: --merge-updates <previous.json> <new.json> <out.json>'); process.exit(2); }
    const merged = mergeUpdates(JSON.parse(readFileSync(previousPath, 'utf8')), JSON.parse(readFileSync(newPath, 'utf8')));
    writeFileSync(outPath, JSON.stringify(merged, null, 2) + '\n');
    console.log(`✔ ${outPath}: ${merged.addons[PLUGIN_ID].updates.map((e) => e.version).join(', ')}`);
    process.exit(0);
  }
  const tag = arg('--tag');
  if (!tag) { console.error('usage: release.mjs --tag vX.Y.Z[.N] [--previous X.Y.Z[.N]]'); process.exit(2); }
  const result = checkReleaseTag(tag, { manifestVersion: manifestVersion(), previousVersion: arg('--previous') });
  if (!result.ok) { for (const e of result.errors) console.error(`✖ ${e}`); process.exit(1); }
  console.log(`version=${result.version}`);
  console.log(`notes=${result.notes}`);
}
