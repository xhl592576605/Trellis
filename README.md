# trellis-wiki

**An AI coding workflow framework that keeps specs, tasks, and session memory out of your code repository — in a local wiki store you own.**

trellis-wiki is a fork of [Trellis](https://github.com/mindfold-ai/Trellis) (AGPL-3.0-only). It preserves the Trellis workflow — brainstorm-driven tasks, spec injection, journals — and moves all workflow data into an external local Git store, so any coding agent works to your engineering standards without cluttering your source tree.

[简体中文](./README_CN.md)

## Why trellis-wiki?

| Capability | What it changes |
| --- | --- |
| External wiki store | Tasks, specs, journals, scripts, and project memory live in `~/.trellis-wiki`, one local Git repository shared by all projects. |
| Locator config | The code repository keeps a single `.treills.conf.json` locator plus per-platform wiring; a `.trellis` link remains for browsing only. |
| Two Git repositories | Code commits stay in the checkout. The Wiki records task and journal commits during finish-work and memory commits after changes. |
| Multi-platform wiring | The same workflow installs into Claude Code, Codex, Cursor, Pi, OpenCode, and more — run `trellis-wiki init --help` for the current platform list. |
| Commands | The terminal commands `trellis` and `tl` remain available. Use `tl-*` for skills and commands in AI tools. |

## Prerequisites

- Node.js >= 18.17.0
- Python >= 3.9

## Install

```bash
npm install -g trellis-wiki
```

### Upgrade an existing project

```bash
npm install -g trellis-wiki@latest
trellis-wiki --version
trellis-wiki update --dry-run
trellis-wiki update
```

Run the last two commands from each project checkout, then restart its agent. Version 0.8.0 adds automatic project memory for Claude Code, Codex, Pi, and OpenCode. See the [0.8.0 release notes](./packages/cli/src/migrations/manifests/0.8.0.json).

## Initialize a project

```bash
# pick the AI platforms you actually use
trellis-wiki init --pi --codex

# external storage is the default mode (store root defaults to ~/.trellis-wiki)
trellis-wiki init --pi --storage ~/my-wiki --project my-project
```

For PI-Desktop, run `trellis-wiki init --pi-desktop`. Project skills live in `.pi-desktop/skills/` and refresh with `trellis update`. Install and authorize **Trellis Wiki (trellis-wiki)** to use `/tl-start`. Query Desktop history with `trellis mem list --platform pi-desktop`.

When available, verify the source of `trellis.project-loader` in the [PI-Desktop marketplace](https://plugins.aiuo.net/) and enable auto-update. CLI and GitHub packages are local installs. Open a newer package with the same ID to upgrade in place. Fully quit and reopen PI-Desktop after upgrading (`⌘Q` on macOS) to clear cached extensions. See the [plugin guide](plugins/pi-desktop/README.md).

No developer registration is required. Initialization creates:

```text
your-code-repo/
├── .treills.conf.json      # locator: { "storage": "~/.trellis-wiki", "project": "my-project" }
├── .trellis -> ~/.trellis-wiki/my-project/   # browse-only link (safe to delete)
├── .pi/  .codex/ …         # platform wiring (hooks, skills, commands)

~/.trellis-wiki/            # one local Git repository for all projects
└── my-project/
    ├── tasks/  spec/  workspace/   # PRDs, guidelines, journals
    ├── scripts/  config.yaml  project.json
```

Runtime resolution always reads `.treills.conf.json` first — the `.trellis` link is never required for execution.

## Daily workflow

1. Describe what you want in natural language; the AI plans the task with you (one question at a time) and writes a PRD into the store.
2. Implementation and quality checks run against your specs, lint, type-check, and tests.
3. Finish with `/tl-finish-work`: the task is archived and the journal is committed — in the **storage** repository, scoped to this task. Code changes are committed in your code repository as usual.

## Agent project memory

`trellis memory` maintains `MEMORY.md` and linked knowledge pages in the project wiki. At startup, Trellis previews the first ten indexed memories within 2048 UTF-8 bytes and tells the agent how to search the full index when it needs past work or decisions. Session recall through `trellis mem` can trace an observation back to the original conversation.

```bash
trellis memory configure --endpoint http://127.0.0.1:11434/v1 --model qwen2.5:7b
trellis memory status
trellis memory search --text "session ID"
```

Replace `qwen2.5:7b` with a model available at your OpenAI-compatible endpoint, or select `--provider anthropic`. A remote endpoint requires `--allow-remote`. Use `--api-key-env <name>` to supply a credential from the process environment. The observer uses the configured model independently of the main session. Install or update the project hooks and restart the host to enable automatic checkpoints in Claude Code, Codex, Pi, and OpenCode. Memory is enabled by default for every host attached to the Wiki. `trellis memory disable` stops extraction and startup context for the whole Wiki. `trellis memory enable` restores both. Existing notes can still be opened with `memory search` and `memory show`. Once enabled and a model is configured, eligible sessions are distilled automatically. Trellis saves reusable, source-linked observations and creates or refreshes `MEMORY.md` when it publishes a new note. Routine activity and checkpoints with zero useful observations leave the project memory untouched. Use `--no-auto-publish` on a model profile to require manual review. Memory writes make a scoped local commit when the Wiki is a Git repository. `trellis memory commit` records the current project’s existing memory files and retries after a failed commit. Use `trellis memory pause` to pause automatic distillation and `trellis memory remember --title <title> --body <markdown>` to save a note directly.

In Pi, `/tl-memory-model` opens a model picker with a follow-current-session option. The first save option writes `memory-models.yaml` at the wiki root. The project option writes an override in the current project's wiki directory. Pi uses the selected provider through its existing login. In Claude Code and OpenCode, run `/tl-memory-model` for guided API model configuration. In Codex, invoke `$tl-memory-model` or choose it from `/skills`. The CLI equivalent is `memory configure --host` with the host name and `--project` for an override. Use `memory status` to see the switch, project language, and effective model for each host. To fix the output language, set `memory.language` to `zh-CN` or `en` in the project Wiki’s `config.yaml`. The default is `auto`.

In Pi, use `/tl-memory session ID` to search or `/tl-memory show <id>` to read a result and its source. Without arguments, the command lists the five most recent published memories. It reads the local wiki without a model call. The bundled `tl-memory` skill gives agents on other hosts the same lookup workflow.

## Switch from @mindfoldhq/trellis

Switching the npm package and migrating project data are two separate steps.

**1. Swap the global CLI** (do not run project `uninstall` for this — it removes platform wiring):

```bash
npm uninstall -g @mindfoldhq/trellis
npm install -g trellis-wiki
trellis-wiki --version && trellis --version && tl --version
```

**2. Migrate a legacy in-repo `.trellis`:**

```bash
trellis-wiki update --migrate-storage --dry-run     # preview, no writes
trellis-wiki update --migrate-storage               # copy + verify + switch
```

- Options: `--storage <dir>`, `--project <name>`; add `--workspace <name>` only when the old workspace has multiple developer directories and no `.developer`.
- The original `.trellis` is preserved as `.trellis.pre-migration.<timestamp>/` — your recovery copy; delete it at your leisure.
- Interrupted runs resume from a persisted checkpoint by re-running the same command.
- The migration never commits your code repository; commit the resulting deletions yourself.

Projects already on the external store need no re-migration — just run `trellis-wiki update`; existing storage directories, bindings, and data are reused as-is.

## Compatibility notes

- Commands: `trellis-wiki` (primary), `trellis` and `tl` (aliases) run the same CLI.
- Starting with 0.11.0, use `tl-check` and `/tl-continue`. Update saved prompts and scripts that use the old names. Run `trellis update` to install the full skills and remove verified old copies. Resolve any custom file conflicts reported by the CLI. For PI-Desktop, install plugin 0.1.14 and restart the app.
- SDK consumers: the core package is now `trellis-wiki-core`. Update your dependency and imports:

```ts
import { createChannel } from "trellis-wiki-core/channel";
import { searchMemSessions } from "trellis-wiki-core/mem";
```

There is no redirect package under the old `@mindfoldhq` scope.

## Upgrade vs update

- `trellis-wiki upgrade` — upgrade the globally installed CLI (`npm install -g trellis-wiki@<tag>`).
- `trellis-wiki update` — refresh a project's templates, hooks, and platform wiring; applies file migrations. A legacy in-repo layout crossing 0.7.0 is refused until you run `--migrate-storage`.

## Uninstall and data retention

`trellis-wiki uninstall` removes this checkout's platform wiring, managed blocks, locator config, and browse link. It never deletes the external store — tasks, specs, and journals survive uninstalling and re-installing.

## Local development

```bash
pnpm install
pnpm build          # trellis-wiki-core then trellis-wiki
pnpm test           # core + cli suites
pnpm lint && pnpm typecheck
node packages/cli/scripts/release-preflight.js check-versions
node packages/cli/scripts/release-preflight.js verify-packed-cli
```

| Package | Role |
| --- | --- |
| `packages/cli` (`trellis-wiki`) | CLI commands, platform configurators, templates, migrations, release scripts. |
| `packages/core` (`trellis-wiki-core`) | Channel/task/mem domain SDK with `/channel`, `/mem`, `/task`, `/testing` subpath exports. |

Publishing is CI-only (core first, then CLI, one version per git tag); see `.trellis/spec/cli/backend/release-process.md`.

## Roadmap (TODO)

- [ ] **Detailed UI development**: a web UI on top of the local data — task board with status/owner views, channel thread list with event timelines, mem recall browsing, and update/migration status panels. Read-only local mode first; no cloud service.
- [ ] **Bug handling workflow**: a standard loop from report → reproduce → locate (mem / channel logs) → fix → regression test → spec capture (`tl-break-loop`), plus issue triage expectations for this fork.

## Source and license

trellis-wiki is maintained at [xhl592576605/Trellis](https://github.com/xhl592576605/Trellis). It is a fork of [Trellis](https://github.com/mindfold-ai/Trellis) by Mindfold — original concept, code, and AGPL-3.0-only license retained. See [LICENSE](./LICENSE).
