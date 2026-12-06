// SPDX-FileCopyrightText: 2026 Jorge Pérez Burgueño and Nodus contributors
// SPDX-License-Identifier: AGPL-3.0-only

// The plugin's side of the bridge to Nodus Research. Nodus tests its own side
// (electron/zotero-plugin/server.ts) in jorgepb96/nodus.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const sidebar = readFileSync(new URL('../zotero-plugin/content/sidebar.js', import.meta.url), 'utf8');

test('protocol 4: the sidebar announces it and keeps v4-only Library controls behind the capability', () => {
  assert.match(sidebar, /X-Nodus-Zotero-Protocol": "4"/);
  assert.match(sidebar, /serverInfo\.capabilities\.globalLibrary/, 'plugin v4 hides global-Library actions when a v3 desktop does not advertise them');
  assert.match(sidebar, /\/api\/z\/chat/, 'ordinary plugin chat remains available across protocol versions');
});

test('Library actions: import, status and opening the clean reader copy', () => {
  assert.match(sidebar, /renderLibraryActions/);
  assert.match(sidebar, /library\.open/);
});
