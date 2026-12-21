<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/brand/logos/lockup-dark.svg">
    <img src="docs/brand/logos/lockup-light.svg" alt="ProductRPG" width="360">
  </picture>
</p>

<p align="center"><b>Levels are proven, not given.</b><br><a href="README.ru.md">Русский</a></p>

ProductRPG is a Mac app that shows each of your products as a hero, measures it with 100 checks, and names the one thing to fix first. It is made for apps built with Claude Code, Codex and other AI agents.

![A hero and its ten areas](docs/images/hero.png)

## How it works

- **Proof behind every “yes”.** A model reads the project and answers the checks. The program then opens the file itself and looks for the line the model pointed to. No proof means “not checked”, never “yes”.
- **The program sets the level.** The model only answers. The scoring rules are in [docs/checks-app.md](docs/checks-app.md) (in Russian).
- **Twelve strikes.** The app puts twelve deliberate bugs into a separate copy of your project and shows which ones your tests notice.
- **One task at a time.** The task opens in Claude Code, the fixing happens there, and a fresh run checks the result.

## Status

This is an early version, 0.1.0, and there is no ready-made download yet. The interface is in Russian only. The checks cover apps: you can add websites, extensions, bots and libraries, but there are no checks for them yet.

## Run from source

You need:

- a Mac with Apple silicon and macOS 12 or later;
- Node.js 24 or later;
- something to do the checking: [Claude Code](https://code.claude.com/docs) or Codex, installed and signed in, or a model with an OpenAI-compatible API and your own key;
- optionally `gh`, signed in, to read repositories from GitHub.

```bash
npm ci
npm start
```

To build `release/mac-arm64/ProductRPG.app`:

```bash
npm run app:mac
```

An assessment takes about half an hour and uses the limits of your own subscription or API key.

## Your code and data

- Your project is never changed. The app reads a snapshot, and the strikes land in a copy.
- The code is read only by the checker you choose, after you agree to it for each service separately.
- ProductRPG has no server. Heroes and answers stay on your Mac, and API keys are stored encrypted.
- If version checks are on, library names and versions go to osv.dev and npm, and addresses found in your project are opened to see whether they respond.
- Your tests run only with your consent. They may use the network and your home folder themselves.

## Development

| Command | What it does |
|---|---|
| `npm run check` | Types, linter, tests |
| `npm run e2e` | Builds the app and goes through the whole loop in a real window, with stand-in `claude`, `codex` and `gh` |
| `npm run site` | Builds the website into `site/dist` |

Electron is downloaded on the first `npm start`, so run it once before `npm run e2e`. Keep the folder outside `/tmp`: the app doesn't treat temporary folders as products, so one test fails there. The layers and project rules are described in [CLAUDE.md](CLAUDE.md) (in Russian). Before sending a change, read [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[FSL-1.1-MIT](LICENSE.md), © 2026 Ilya Bazhenov. You can read, change, build and use the code, including at work. You can't offer it to others as a commercial product or service that competes with ProductRPG. Each version becomes available under the MIT license two years after its release.

The ProductRPG name, the logo and the Proof character are not covered by the code license, now or after the change to MIT. If you publish your own version, give it a different name and artwork.
