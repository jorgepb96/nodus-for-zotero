// SPDX-License-Identifier: AGPL-3.0-only
// Download counters for the README badges, by the method of Nodus Research
// (scripts/github-release-downloads.mjs there). The plugin was published from
// jorgepb96/nodus up to 5.21.0.17, so the totals add the nodus-zotero.xpi of
// both repositories; "latest" is this repository's Latest release. The
// download-stats workflow writes the result to the download-stats branch,
// where the README reads it; main is never written.
import fs from 'node:fs/promises';
import path from 'node:path';

export const REPOSITORY = 'jorgepb96/nodus-for-zotero';
export const LEGACY_REPOSITORY = 'jorgepb96/nodus';
export const XPI = 'nodus-zotero.xpi';

const xpiDownloads = (release) => (Array.isArray(release?.assets) ? release.assets : [])
  .filter((asset) => asset?.name === XPI)
  .reduce((sum, asset) => sum + (Number.isFinite(Number(asset.download_count)) && Number(asset.download_count) >= 0 ? Number(asset.download_count) : 0), 0);

/** The release that "releases/latest/download/…" resolves to: newest published, not a prerelease. */
export function latestRelease(releases) {
  let latest = null, time = -Infinity;
  for (const r of Array.isArray(releases) ? releases : []) {
    if (!r || r.draft || r.prerelease) continue;
    const t = Date.parse(r.published_at ?? r.created_at ?? '');
    if (latest === null || (Number.isFinite(t) ? t : -Infinity) > time) [latest, time] = [r, Number.isFinite(t) ? t : -Infinity];
  }
  return latest;
}

export function sumDownloads(releases, legacyReleases = []) {
  const published = (list) => (Array.isArray(list) ? list : []).filter((r) => r && !r.draft);
  const here = published(releases).reduce((sum, r) => sum + xpiDownloads(r), 0);
  const before = published(legacyReleases).reduce((sum, r) => sum + xpiDownloads(r), 0);
  const newest = latestRelease(releases);
  return {
    total: here + before,
    repositories: { [REPOSITORY]: here, [LEGACY_REPOSITORY]: before },
    latest: { version: typeof newest?.tag_name === 'string' ? newest.tag_name : null, total: newest ? xpiDownloads(newest) : 0 },
  };
}

export async function fetchReleases(repository = REPOSITORY, { fetchImpl = fetch, token: auth = process.env.GITHUB_TOKEN } = {}) {
  const releases = [];
  for (let page = 1; page <= 100; page++) {
    const response = await fetchImpl(`https://api.github.com/repos/${repository}/releases?per_page=100&page=${page}`, {
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'nodus-for-zotero-download-counter',
        ...(auth ? { Authorization: `Bearer ${auth}` } : {}),
      },
    });
    if (!response.ok) throw Error(`GitHub releases of ${repository}: HTTP ${response.status}`);
    const batch = await response.json();
    releases.push(...batch);
    if (!/rel="next"/.test(response.headers.get('link') ?? '')) break;
  }
  return releases;
}

/** Writes the counters and appends a dated line to the history. */
export async function writeSnapshot(folder, releases, legacyReleases, now = new Date()) {
  const counts = { updatedAt: now.toISOString(), ...sumDownloads(releases, legacyReleases) };
  await fs.mkdir(folder, { recursive: true });
  const file = path.join(folder, 'github-release-downloads.json');
  await fs.writeFile(file + '.tmp', JSON.stringify(counts, null, 2) + '\n');
  await fs.rename(file + '.tmp', file);
  // GitHub keeps only running totals: the history shows when a counter moved.
  const assets = [[REPOSITORY, releases], [LEGACY_REPOSITORY, legacyReleases]].flatMap(([repo, list]) => list
    .filter((r) => r && !r.draft && xpiDownloads(r) > 0)
    .map((r) => [repo, r.tag_name, xpiDownloads(r)]));
  await fs.appendFile(path.join(folder, 'history.jsonl'), JSON.stringify({ at: counts.updatedAt, total: counts.total, assets }) + '\n');
  return counts;
}
