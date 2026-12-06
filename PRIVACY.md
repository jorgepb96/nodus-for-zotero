# Privacy

Nodus for Zotero has no account, advertising, analytics or telemetry. It doesn't
upload your library anywhere.

- **What stays in Zotero.** The search index, extracted text, conversations,
  reading progress, notes, dictionaries and settings are stored in your Zotero
  profile. Settings › Backup writes a zip only where you choose.
- **API keys.** Provider keys are kept in Zotero's own password store and are
  left out of backups.
- **AI providers you choose.** Nothing is sent to an AI provider until you pick
  one. Then each request carries only what that action needs (the question, the
  passages or pages it relies on, the text to translate or summarise, or the
  page image when you use a vision model), under that provider's terms. Local
  options such as Ollama, LM Studio and the bundled embedding model keep the
  work on your computer.
- **Downloads you start.** Voices, models and the Python runtimes for the
  Translation Center and standalone voices are downloaded only when you turn
  those features on, from pinned upstream sources (GitHub, PyPI, Hugging Face)
  and checked by hash. Gated Hugging Face models use the token you provide.
- **Nodus Research (optional).** When the Nodus desktop app is running, the
  plugin talks to it over an authenticated connection on your own computer
  (`127.0.0.1`). Nothing goes over the network.
- **Updates.** Zotero checks this repository's `updates.json` on GitHub to offer
  new versions. GitHub receives your IP address, as with any download.
- **Smart Citations.** References are read and matched against your library on
  your computer. A DOI opens in your browser only when you click it.
- **Research Canvas.** A YouTube video you add to a canvas is played from
  YouTube's privacy-enhanced domain (`youtube-nocookie.com`) when you open it.

Report privacy problems the same way as security problems: [SECURITY.md](SECURITY.md).
