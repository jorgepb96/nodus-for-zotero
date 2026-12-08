// Used by the download-stats workflow: writes the counters and the README
// badges to a folder.
import { LEGACY_REPOSITORY, REPOSITORY, fetchReleases, writeSnapshot } from './release-downloads.mjs';
import { writeBadges } from './download-badges.mjs';
const folder = process.argv[2];
if (!folder) throw Error('Usage: write-download-stats.mjs <output folder>');
const counts = await writeSnapshot(folder, await fetchReleases(REPOSITORY), await fetchReleases(LEGACY_REPOSITORY));
const badges = await writeBadges(folder, counts);
console.log(JSON.stringify({ ...counts, badges }, null, 2));
