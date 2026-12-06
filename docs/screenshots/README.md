# README screenshots

Every capture comes from a real Zotero running the plugin, on a throwaway
profile with synthetic data: the article "Harbour lights and coastal trade
networks" and its references are made up. No library, note or document of a
real user appears here.

To take them again, build the XPI and run the live smoke with the README phase:

```bash
npm run build
node scripts/smoke-zotero-xpi.mjs --readme-shots --chat-model lmstudio:qwen/qwen3-4b-2507 --shots-dir /tmp/nodus-readme-shots
```

`--chat-model` pins a model served by LM Studio or Ollama on this computer, so
the Chat shows a real answer with its citations and the Translation Center a
chosen model. Without it the captures show the first-run prompts of a profile
that has no model yet. The Translation Center is shown as it looks with its
engine installed, and the Listen tab with its player open, since the throwaway
profile downloads neither the translation engine nor a voice.

The captures come out at twice the window size. The ones used here were scaled
to 1600 pixels wide (`sips -Z 1600 <file>` on macOS).

`readme-banner.jpg` is the project's banner artwork, 1774 × 887 pixels. It isn't
a capture and the smoke doesn't produce it.
