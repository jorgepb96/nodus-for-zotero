// Download counters for the README badges.
import test from 'node:test';
import assert from 'node:assert/strict';
import { latestRelease, sumDownloads } from './release-downloads.mjs';

const asset = (name, download_count) => ({ name, download_count });

test('totals add the XPI of every release in both repositories; feeds and app installers do not count', () => {
  const here = [
    { tag_name: 'v5.21.0.18', published_at: '2026-12-10T00:00:00Z', assets: [asset('nodus-zotero.xpi', 7), asset('updates.json', 400)] },
    { tag_name: 'v5.21.0.17', published_at: '2026-12-06T00:00:00Z', assets: [asset('nodus-zotero.xpi', 3)] },
    { tag_name: 'v5.22.0', draft: true, assets: [asset('nodus-zotero.xpi', 50)] },
  ];
  const nodus = [
    { tag_name: 'zotero-v5.21.0.16', published_at: '2026-12-05T00:00:00Z', assets: [asset('nodus-zotero.xpi', 20)] },
    { tag_name: 'v5.21.0', published_at: '2026-12-01T00:00:00Z', assets: [asset('nodus-zotero.xpi', 30), asset('Nodus-mac-arm64.dmg', 900)] },
  ];
  assert.equal(latestRelease(here).tag_name, 'v5.21.0.18');
  const counts = sumDownloads(here, nodus);
  assert.equal(counts.total, 60);
  assert.deepEqual(counts.repositories, { 'jorgepb96/nodus-for-zotero': 10, 'jorgepb96/nodus': 50 });
  assert.deepEqual(counts.latest, { version: 'v5.21.0.18', total: 7 });
});

test('before the first release here the latest column is empty, not a Nodus release', () => {
  const counts = sumDownloads([], [{ tag_name: 'v5.21.0', assets: [asset('nodus-zotero.xpi', 4)] }]);
  assert.deepEqual(counts.latest, { version: null, total: 0 });
  assert.equal(counts.total, 4);
});
