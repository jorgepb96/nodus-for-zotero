// SVG download badges for the README header and table.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { badgeFiles, writeBadges } from './download-badges.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const counts = {
  total: 1234,
  repositories: { 'jorgepb96/nodus-for-zotero': 1000, 'jorgepb96/nodus': 234 },
  latest: { version: 'v5.26.4', total: 56 },
};

test('the README reads the badges the workflow writes', () => {
  const readme = readFileSync(path.join(repoRoot, 'README.md'), 'utf8');
  const referenced = [...readme.matchAll(/raw\.githubusercontent\.com\/jorgepb96\/nodus-for-zotero\/download-stats\/badges\/([a-z-]+\.svg)/g)]
    .map((match) => `badges/${match[1]}`);
  assert.deepEqual([...new Set(referenced)].sort(), [...badgeFiles(counts).keys()].sort(),
    'README.md points at every generated badge and nothing else');
  assert.ok(readme.includes('| | Platform | Latest installer | Total downloads | Latest version downloads |'),
    'the Install section opens with the download table');
  assert.ok(readme.includes('<img alt="Zotero" src="docs/badges/platform-zotero.png"'),
    'the download table shows the Zotero icon');
  assert.ok(!readme.includes('badge/dynamic/json'), 'no counter depends on Shields.io');
});

test('badges show their counter with the table style', () => {
  const files = badgeFiles(counts);
  assert.match(files.get('badges/total.svg'), /<title>1234<\/title>/);
  assert.match(files.get('badges/total-latest.svg'), /<title>56<\/title>/);
  for (const name of ['total.svg', 'total-latest.svg']) {
    const svg = files.get(`badges/${name}`);
    assert.match(svg, /height="20"/);
    assert.match(svg, /fill="#374151"/);
  }
  const header = files.get('badges/downloads.svg');
  assert.match(header, /<title>DOWNLOADS: 1234<\/title>/);
  assert.match(header, /height="28"/);
  assert.match(header, /fill="#555"/);
  assert.match(header, /font-weight="bold"/);
});

test('missing counters render as zero instead of breaking the badge', () => {
  const files = badgeFiles({});
  assert.match(files.get('badges/total.svg'), /<title>0<\/title>/);
  assert.match(files.get('badges/total-latest.svg'), /<title>0<\/title>/);
  assert.match(files.get('badges/downloads.svg'), /<title>DOWNLOADS: 0<\/title>/);
});

test('writeBadges writes every file below the stats folder', async () => {
  const folder = await mkdtemp(path.join(tmpdir(), 'download-badges-'));
  try {
    const names = await writeBadges(folder, counts);
    assert.deepEqual(names.sort(), [...badgeFiles(counts).keys()].sort());
    for (const name of names) assert.match(await readFile(path.join(folder, name), 'utf8'), /^<svg /);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});
