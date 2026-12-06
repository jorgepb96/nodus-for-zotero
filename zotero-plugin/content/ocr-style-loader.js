/* SPDX-FileCopyrightText: 2026 Jorge Pérez Burgueño and Nodus contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * Nodus for Zotero — loads the OCR Center's styles with the plugin version in their URL (see
 * translation-style-loader.js). The window shares the Translation Center's sheet, so both
 * centers look the same, and adds its own on top. */
/* eslint-disable no-undef */
(function () {
  "use strict";
  let version = "";
  try { version = new URLSearchParams(location.search).get("v") || ""; } catch (e) {}
  for (const name of ["translation-center.css", "ocr-center.css"]) {
    const base = "chrome://nodus/content/" + name;
    const link = document.createElement("link");
    link.rel = "stylesheet";
    if (version) link.addEventListener("error", () => { if (link.href !== base) link.href = base; }, { once: true });
    link.href = base + (version ? "?v=" + encodeURIComponent(version) : "");
    document.head.appendChild(link);
  }
})();
