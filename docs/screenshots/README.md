# README screenshots

Every capture comes from a real Zotero running the plugin, on a throwaway
profile with synthetic data: the article "Harbour lights and coastal trade
networks" and its references are made up. No library, note or document of a
real user appears here.

To take them again, build the XPI and run the live smoke with the README phase:

```bash
npm run build
node scripts/smoke-zotero-xpi.mjs --readme-shots --shots-dir /tmp/nodus-readme-shots
```

The captures come out at twice the window size. The ones used here were scaled
to 1600 pixels wide (`sips -Z 1600 <file>` on macOS).

`readme-banner.png` is a layout of two of these captures with the plugin's name
and features, rendered as an HTML page at 1774 × 887 pixels.
