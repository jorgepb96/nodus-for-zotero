# Security Policy

## Supported versions

Security fixes go into the latest published Nodus for Zotero release. Older
versions may not receive patches.

| Version | Supported |
| --- | --- |
| Latest release | Yes |
| Older releases | No |

Before reporting, check whether the problem still affects the latest release on
the [releases page](https://github.com/jorgepb96/nodus-for-zotero/releases/latest).
Zotero offers it through **Tools › Plugins › ⚙ › Check for Updates**.

## Reporting a vulnerability

Don't report security vulnerabilities through a public issue or pull request.

Use GitHub's
[private vulnerability reporting form](https://github.com/jorgepb96/nodus-for-zotero/security/advisories/new).
Include:

- A clear description of the vulnerability and its impact
- The plugin version, the Zotero version and the operating system
- Reproduction steps or a minimal proof of concept
- Any prerequisites, configuration or permissions required
- Suggested mitigations, if you know any

Don't include real credentials, private notes, personal data, unpublished
research or documents you aren't allowed to share. Use synthetic or public test
data and redact secrets from logs and screenshots.

You should get an acknowledgement within seven days and an initial assessment
within fourteen. Fix and disclosure timelines depend on severity and complexity.
Please give the maintainer a reasonable chance to investigate and publish a fix
before disclosing anything.

## Scope

Reports may cover the plugin's code inside Zotero, its handling of documents and
annotations, stored API keys, the authenticated local bridge to Nodus Research,
the downloads it makes (models, voices, Python runtimes), the update feed and
packaging, and the requests it sends to AI providers.

Vulnerabilities in the Nodus Research desktop app or Nodus Server go to the
[Nodus repository](https://github.com/jorgepb96/nodus/security/advisories/new).
