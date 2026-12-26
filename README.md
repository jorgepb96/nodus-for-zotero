<p align="center">
  <img src="docs/screenshots/readme-banner.jpg" alt="Nodus for Zotero, the research toolkit for Zotero: a pocket knife with a highlighter, a voice, linked notes and translation, next to the Nodus N. Annotate, listen, translate, cite.">
</p>

<p align="center">
  <a href="https://github.com/jorgepb96/nodus-for-zotero/releases/latest/download/nodus-zotero.xpi"><img alt="Download Nodus for Zotero" src="https://img.shields.io/badge/Download_the_XPI-cc2936?style=for-the-badge&amp;logo=zotero&amp;logoColor=white"></a>
  <a href="https://github.com/jorgepb96/nodus"><img alt="Part of the Nodus family" src="https://img.shields.io/badge/Part_of_the_Nodus_family-6d28d9?style=for-the-badge&amp;logo=github&amp;logoColor=white"></a>
  <a href="https://github.com/jorgepb96/nodus-for-zotero/releases"><img alt="Total Nodus for Zotero downloads" src="https://raw.githubusercontent.com/jorgepb96/nodus-for-zotero/download-stats/badges/downloads.svg"></a>
</p>
<p align="center">
  <a href="https://github.com/jorgepb96/nodus-for-zotero/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/jorgepb96/nodus-for-zotero?label=release&amp;color=cc2936"></a>
  <img alt="Zotero 9, 10 and 11" src="https://img.shields.io/badge/Zotero-9_%7C_10_%7C_11-cc2936">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0--only-6d28d9" alt="License: AGPL-3.0-only"></a>
</p>

# Nodus for Zotero

Nodus for Zotero is a free, open-source plugin that turns Zotero into a full research desk. Chat with your sources and get answers that cite the exact passage. Listen to papers and books with voices that run on your computer, as long as you like. Translate PDFs and EPUBs, see at a glance which works you already have, and keep your readings, notes and highlights in one place.

It works on its own: bring your own API key or a model on your computer, and you're set. If you also use [Nodus Research](https://github.com/jorgepb96/nodus), the plugin can link to it and share its models, voices and library. The interface is available in English and Spanish.

## Install

| Platform | Latest installer | Total downloads | Latest version downloads |
| --- | --- | ---: | ---: |
| <img alt="" src="https://cdn.jsdelivr.net/gh/jorgepb96/nodus@b99d23dcb612043f516b2b8fd9c8bfac4ac3b3d9/docs/badges/platform-zotero.png" width="36" height="28" align="absmiddle">&nbsp; Zotero 9, 10 and 11 | [Download XPI](https://github.com/jorgepb96/nodus-for-zotero/releases/latest/download/nodus-zotero.xpi) | <img alt="Total downloads of Nodus for Zotero" src="https://raw.githubusercontent.com/jorgepb96/nodus-for-zotero/download-stats/badges/total.svg"> | <img alt="Downloads of Nodus for Zotero in the latest version" src="https://raw.githubusercontent.com/jorgepb96/nodus-for-zotero/download-stats/badges/total-latest.svg"> |

1. Download [`nodus-zotero.xpi`](https://github.com/jorgepb96/nodus-for-zotero/releases/latest/download/nodus-zotero.xpi).
2. In Zotero 9, 10 or 11, open **Tools › Plugins**.
3. Choose **⚙ › Install Plugin From File** and pick the file.

The Nodus button appears in the library toolbar and in the reader. Updates arrive through **Tools › Plugins › ⚙ › Check for Updates**, like any other plugin. Every version, with its notes, is on the [releases page](https://github.com/jorgepb96/nodus-for-zotero/releases).

## Features

### Ask your library

- **Chat with citations.** Ask about the open document, the selected items, a collection or the whole indexed library. Every claim links to the passage it comes from; click it and the reader jumps there and highlights it.
- **Answer modes and templates.** Research assistant, critical reviewer and more, plus your own prompt templates. Send the whole document or only the outline sections you pick.
- **Evidence check.** A small ring under each answer shows how well its claims are backed by the sources. Click it to see every claim and its passages.
- **Semantic search** across languages, with the index kept in your Zotero profile. Visual OCR reads scanned pages, figures and tables when you need it.

### Read and annotate

- **Smart Citations.** Turn them on in the PDF or EPUB reader and every reference gets a mark: green if the work is in your library with its file, orange if it's there without one, red if it isn't in your library, grey if the match is uncertain. Hover a citation for a card with the work, its PDF and quick actions. It runs locally.
- **Auto-highlight.** Pick the whole document, the current page or a few outline sections, and the model highlights what matters in your colours. Undo and redo included.
- **Reading Notes** shows the annotations of the open document as cards you can search, filter, group and export to PDF.
- **Annotation Center** brings every annotation of the library, a collection or a selection together, with filters, colour meanings and a printable PDF report.
- **Smart Outline** builds a navigable index of the PDF, from its own headings or with AI.

### Listen

- **Read aloud, offline.** Papers, EPUB books, web snapshots and chat answers, with the sentence highlighted as it's read. Kokoro, Phonon and Pocket TTS run on your computer, with no usage limits and nothing sent anywhere.
- **Pronunciation dictionary.** Teach the voice how to say a name or a term, for one document or for the whole library.
- **Podcasts.** Turn an item into a conversation, a debate, a lesson or a narrated essay for one or two presenters.

### Write, organise and study

- **Notepad.** Edit Zotero notes and your own documents in the sidebar or in a window, in Editor, Markdown or Reading view, and drop quotes in from the reader.
- **Research Canvas.** An infinite board in its own window for references, annotations, notes, images, links and videos. Connect cards with labelled relations and export to PNG, SVG, PDF or JSON Canvas.
- **Reading Manager.** Reading status and queues as native Zotero columns, bookmarks in the reader, and custom properties you can sort and filter by.
- **Concepts.** A personal dictionary of the ideas in your library, with definitions by author and flashcards to learn them.
- **Study.** Multiple-choice questions on the document you're reading, with your progress and a review of your mistakes.
- **Visuals.** Posters and infographics of a document with the image model you choose.

### Make scans searchable

- **OCR Center.** Add an invisible text layer to scanned PDFs, on this computer, with Tesseract (fast or best models, per language) or the optional RapidOCR PP-OCRv6 engines, both through OCRmyPDF. It finds the pages without text, recognises only those by default, and keeps the pages' images as they were. The result is attached next to the original, replaces it after a verified backup, or is exported as PDF, TXT or Markdown, and Zotero indexes it. Work from a window that browses whole collections, with a queue and a list of results, or from the OCR tab of the sidebar. Tools that need text offer OCR when a document has none.

### Translate

- **Translation Center.** Translate a whole PDF or EPUB, or only some pages or chapters, keeping the layout. Get the translation alone, side by side with the original or interleaved, and attach it to the Zotero item.

### Keep it safe

- **Backup.** Export the plugin's data (settings, conversations, concepts, canvases, reading data, translations, posters, podcasts and the search index) to a zip and restore it on another computer. API keys and downloaded models stay out of it.

## Screenshots

All screenshots use a synthetic article and made-up references. The answers, the evidence check and the outline come from a model running on the same computer.

<table>
  <tr>
    <td width="33%"><img src="docs/screenshots/readme-chat.png" alt="The Zotero reader with four highlights and Smart Citations marks, next to a Chat answer that cites page 1"><br><sub>Reader, highlights and Chat</sub></td>
    <td width="33%"><img src="docs/screenshots/readme-evidence.png" alt="The citation audit of a Chat answer: every claim with the passage that backs it"><br><sub>Evidence check</sub></td>
    <td width="33%"><img src="docs/screenshots/readme-citations.png" alt="A Smart Citations card over the bibliography: the work is in the library with its PDF"><br><sub>Smart Citations</sub></td>
  </tr>
  <tr>
    <td width="33%"><img src="docs/screenshots/readme-listen.png" alt="The Listen tab with the Kokoro voice, playback controls, highlight colours and speed"><br><sub>Listen offline</sub></td>
    <td width="33%"><img src="docs/screenshots/readme-dictionary.png" alt="The pronunciation dictionary with entries for the document and for the library"><br><sub>Pronunciation dictionary</sub></td>
    <td width="33%"><img src="docs/screenshots/readme-notes.png" alt="Reading Notes: the document's annotations as cards with their comments"><br><sub>Reading Notes</sub></td>
  </tr>
  <tr>
    <td width="33%"><img src="docs/screenshots/readme-outline.png" alt="A thematic outline of the article generated by a local model"><br><sub>Smart Outline</sub></td>
    <td width="33%"><img src="docs/screenshots/readme-readings.png" alt="The Reading tab with reading statistics and the queue of a collection"><br><sub>Reading Manager</sub></td>
    <td width="33%"><img src="docs/screenshots/readme-notepad.png" alt="A Zotero note open in the Notepad editor, with headings, a quote and a list"><br><sub>Notepad</sub></td>
  </tr>
  <tr>
    <td width="33%"><img src="docs/screenshots/readme-annotation-center.png" alt="The Annotation Center listing highlights with their comments and filters"><br><sub>Annotation Center</sub></td>
    <td width="33%"><img src="docs/screenshots/readme-canvas.png" alt="Research Canvas with references, annotations and connected cards"><br><sub>Research Canvas</sub></td>
    <td width="33%"><img src="docs/screenshots/readme-translation.png" alt="The Translation Center set to translate an English paper into Spanish with a local model, bilingual output"><br><sub>Translation Center</sub></td>
  </tr>
</table>

## Standalone or linked with Nodus

| | Standalone | Linked with Nodus |
| --- | --- | --- |
| Needs | Nothing else installed | [Nodus Research](https://github.com/jorgepb96/nodus) on the same computer |
| AI models | Your own key (OpenAI, Anthropic, Google Gemini, OpenRouter and others) or a local model (Ollama, LM Studio) | The models already set up in Nodus |
| Voices | Local voice models downloaded by the plugin | The voices of Nodus |
| Extra | | Open a document in Nodus, refresh the Nodus copy of your library |

Switch between them in the plugin's Settings at any time.

## Privacy

- Your library stays in Zotero. The plugin keeps its index, notes, canvases and settings in your Zotero profile.
- Document text goes only to the AI provider you picked, and only when you ask for something. With a local model, nothing leaves your computer.
- API keys are stored encrypted in Zotero's password manager and never go into backups.
- Smart Citations, the reading tools and the offline voices work without the network.
- The OCR Center recognises text on this computer. It goes online only to install its engine and language data, when you ask.
- There's no account, no analytics and no Nodus server.

Details are in [PRIVACY.md](PRIVACY.md). Security problems are reported privately, as [SECURITY.md](SECURITY.md) explains.

## Development

You need Node.js 22.12 or later.

```bash
npm ci
npm run build     # dist-zotero/nodus-zotero.xpi and updates.json
npm run verify    # lint, typecheck, tests and build
npm run smoke     # starts a real Zotero with a throwaway profile
```

[CONTRIBUTING.md](CONTRIBUTING.md) explains the layout of the repository, the checks and how pull requests work. [docs/release-policy.md](docs/release-policy.md) covers versions and releases.

Up to 5.21.0.17 the plugin lived in the [Nodus repository](https://github.com/jorgepb96/nodus), where its earlier history and releases remain.

## Contributing

Bug reports, ideas, translations and code are welcome. Open an [issue](https://github.com/jorgepb96/nodus-for-zotero/issues/new/choose) first; every pull request links one and needs the [Contributor License Agreement](CLA.md).

## License

Nodus for Zotero is released under the [GNU Affero General Public License v3.0](LICENSE) (`AGPL-3.0-only`). Third-party components and their licences are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

Made by Jorge Pérez Burgueño. If the plugin saves you time, you can [support the project](https://github.com/sponsors/jorgepb96).
