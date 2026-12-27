<p align="center">
  <a href="https://ilyabazhenov.github.io/product-rpg/en/">
    <picture>
      <source media="(max-width: 1165px) and (prefers-reduced-motion: reduce)" srcset="docs/images/en/lens-phone.png 3x">
      <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/en/lens.png 2x">
      <source media="(max-width: 1165px)" srcset="docs/images/en/lens-phone.svg">
      <img src="docs/images/en/lens.svg" alt="ProductRPG. AI says it’s done. Let’s check. A fox in armor looks flawless, but a lens moving over it finds four cracks: a database key in the code, data lost on closing, a path from the author’s Mac, and AI that takes orders from someone else’s text.">
    </picture>
  </a>
</p>

<p align="center">
  <a href="https://ilyabazhenov.github.io/product-rpg/en/">Website</a> ·
  <a href="https://ilyabazhenov.github.io/product-rpg/en/#hero-builder">Build your hero in twelve questions</a> ·
  <a href="https://ilyabazhenov.github.io/product-rpg/en/checks/">All 81 checks</a> ·
  <a href="docs/README.ru.md">Русский</a>
</p>

ProductRPG is a Mac app that shows each of your products as a hero, measures it with 81 checks, and names the one thing to fix first. It works with any project and helps most when AI wrote the code.

**[Download for Mac](https://github.com/ilyabazhenov/product-rpg/releases/latest/download/ProductRPG.dmg)** · Apple silicon, macOS 13 or later

This is an early version. The interface is in English and Russian; version 0.1.0 has only Russian.

## Twelve areas, twelve pieces of gear

Each area has its own checks. The gear grows with the level, and a dangerous gap shows up as a crack.

<p align="center">
  <picture>
    <source media="(max-width: 1165px)" srcset="docs/images/en/gear-phone.png 3x">
    <source srcset="docs/images/en/gear.png 2x">
    <img src="docs/images/en/gear.png" alt="An owl in armor. Banner: release. Lantern: AI. Gauntlets: tests. Cape: interface. Satchel: portability. Boots: speed. Companion: agents. Pauldrons: stack. Armor: reliability. Shield: security, cracked. Belt: architecture. Sword: value.">
  </picture>
</p>

## Evidence behind every “yes”

A model reads the project and answers the checks, but the program sets the level. It opens the file itself and looks for the line the model quoted. It also checks that commits exist and links respond. Two kinds of evidence can’t be checked this way, measurements and searches, so the app marks them as the model’s word. If the model gives no evidence at all, its “yes” doesn’t count.

<p align="center">
  <picture>
    <source media="(max-width: 1165px)" srcset="docs/images/en/proof-phone.png 3x">
    <source srcset="docs/images/en/proof.png 2x">
    <img src="docs/images/en/proof.png" alt="Three made-up answers. The quoted line is in the file: counted. The line is not there: rejected. Nothing was measured: not checked.">
  </picture>
</p>

## Twelve strikes

Passing tests don’t prove that they would notice a bug. So the app puts twelve deliberate bugs into a separate copy of your project and shows which ones your tests catch.

<p align="center">
  <picture>
    <source media="(max-width: 1165px)" srcset="docs/images/en/strikes-phone.png 3x">
    <source srcset="docs/images/en/strikes.png 2x">
    <img src="docs/images/en/strikes.png" alt="A practice fight with a made-up product: the tests are green, but they block only 7 of 12 strikes.">
  </picture>
</p>

## Where to start

Out of 81 answers the app picks the task to start with: first whatever could hurt your users. The task opens in Claude Code, or you copy its text into another agent. The fixing happens there, and a fresh run checks the result.

An agent can also ask by itself. Turn on access in Settings → Агенты (Agents) and copy the ready MCP config for Claude Code, Codex, VS Code or any other agent. It sees the hero of the folder it works in and gets the tasks. A separate switch shows agents all your heroes. Another one lets them submit work: the agent takes a task, fixes the code and asks ProductRPG to check it. The code is captured at that moment, so the agent can go on to the next task while the check runs. If the agent thinks a finding is wrong or intended, it can object, and you decide. The same model judges as before, each check spends your subscription, and there are at most 20 a day unless you choose 50, 100 or no limit. Checks that run tests or need a live look stay with you. Everything is off until you turn it on.

<p align="center">
  <picture>
    <source media="(max-width: 1165px)" srcset="docs/images/en/task-phone.png 3x">
    <source srcset="docs/images/en/task.png 2x">
    <img src="docs/images/en/task.png" alt="A sample card: a grid of cells, one of them red. Next task: remove secrets from the code and history, security 6 to 7.">
  </picture>
</p>

## Try it

[Download ProductRPG.dmg](https://github.com/ilyabazhenov/product-rpg/releases/latest/download/ProductRPG.dmg), open it and drag the app to Applications. It is signed and notarized by Apple, and it updates itself.

Apps, websites, extensions, bots and libraries each have their own set of checks. An assessment takes about half an hour and uses the limits of your own subscription or API key.

You need:

- a Mac with Apple silicon and macOS 13 or later;
- something to do the checking: [Claude Code](https://code.claude.com/docs) or Codex, installed and signed in, or a model with an OpenAI-compatible API and your own key;
- optionally `gh`, signed in, to read repositories from GitHub.

To run it from source, you also need Node.js 24 or later:

```bash
git clone https://github.com/ilyabazhenov/product-rpg.git
cd product-rpg
npm ci
npm start
```

To build `release/mac-arm64/ProductRPG.app`, run `npm run app:mac`.

The hero screen in the app, with a sample product:

![The hero screen: an owl in armor on the left, areas with their levels on the right](docs/images/hero.png)

## Your code and data

- Your project is never changed. The app reads a snapshot, and the strikes land in a copy.
- The code goes only to the checker you choose, after you agree to it for each service separately. If the model runs on your Mac, the code stays there.
- ProductRPG has no server. Heroes and answers stay on your Mac, and API keys are stored encrypted.
- If a hero’s file gets damaged, the app opens its previous copy and tells you. Old history records are never deleted, they move to a separate file.

<details>
<summary>What goes over the network</summary>

- The checker gets your code and commit history: Anthropic for Claude Code, OpenAI for Codex, or the service whose API you connected.
- If the project is linked to GitHub, the checker also gets data from there: releases with their notes and drafts, results of automated runs, issue titles, labels and milestones, and vulnerability alerts. This includes private repositories, and the consent itself mentions GitHub. If it is not linked but its files point to a public repository, only the releases of that repository are taken. Turn off version checks in the settings and this data is not requested.
- The checker sees your Claude Code chats only if you allowed it.
- Version checks are on by default and can be turned off in the settings. Library names and versions go to osv.dev and npm. The app also opens endoflife.date, GitHub, and addresses found in your project.
- A released build asks GitHub for a new version every few hours. You can turn this off in the settings, and the app run from source doesn’t do it.
- In its own requests the app trusts the same certificates as your Mac. On a work Mac with a company certificate, the company network may be able to read them, just like browser traffic.
- If you add a repository from GitHub, the app reads it through `gh`.
- If you turn on access for agents, an agent on this Mac gets the hero’s level, answers and tasks with short quotes from your code, plus a retelling of your chats if you allowed reading them, and so does the service it runs on. ProductRPG opens no network port for this.
- Your tests run only with your consent. They may use the network and your home folder themselves.

</details>

<details>
<summary>Development</summary>

| Command | What it does |
|---|---|
| `npm run check` | Types, linter, tests |
| `npm run e2e` | Builds the app and goes through the whole loop in a real window, with stand-in `claude`, `codex` and `gh` |
| `npm run site` | Builds the website into `site/dist` |
| `npm run readme:art` | Redraws the pictures on this page; needs Google Chrome and ImageMagick |

Electron is downloaded on the first `npm start`, so run it once before `npm run e2e`. Keep the folder outside `/tmp`: the app doesn’t treat temporary folders as products, so one test fails there. The layers and project rules are described in [CLAUDE.md](CLAUDE.md), and the scoring rules in [docs/checks-app.md](docs/checks-app.md) (both in Russian). Before sending a change, read [CONTRIBUTING.md](docs/CONTRIBUTING.md).

</details>

## License

[FSL-1.1-MIT](LICENSE.md), © 2026 Ilya Bazhenov. You can read, change, build and use the code, including at work. You can’t offer it to others as a commercial product or service that competes with ProductRPG. Each version becomes available under the MIT license two years after its release.

The ProductRPG name, the logo and the Proof character are not covered by the code license, now or after the change to MIT. If you publish your own version, give it a different name and artwork.
