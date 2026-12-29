# Trellis Wiki (trellis-wiki) for PI-Desktop

A trusted checkout with a valid `.treills.conf.json` and matching Wiki binding can load session context even without Desktop skills or a Desktop marker. The extension checks the configured project and its Git or checkout identity before running Wiki scripts. An invalid explicit Desktop marker blocks context loading.

Run `trellis init --pi-desktop` to add Desktop files and commands such as `/tl-start` and `/tl-check`. Use `trellis update` to refresh those resources. PD-registered IDs take precedence for automatic matching. Only additional files from `.pi-desktop/skills/` are listed under `<project_skills>` with absolute paths for Read. Explicit Desktop commands still load their project files. Prompt Policy 0.3.1 groups both catalogs under `<skills>` in either extension order.

## Install and update

- For managed updates, select the [PI-Desktop marketplace](https://plugins.aiuo.net/) listing for `trellis.project-loader` when available. Confirm the source repository and enable automatic updates in Desktop. New permissions require approval.
- For a local install, open the .piplug printed by the CLI or attached to a [plugin release](https://github.com/xhl592576605/Trellis/releases). A newer package with the same ID upgrades the previous installation in place. Downloading a release does not subscribe Desktop to GitHub updates.
- Fully quit and reopen PI-Desktop after an upgrade to clear cached extensions. On macOS use Command-Q.

Grant `agent.extension` only in trusted projects. The extension checks the Wiki binding before each user turn.

## Skill discovery

Run `trellis update` with CLI 0.11.0 or later before upgrading the plugin. Restart Desktop and open a new session. Use `tl-check` or `/tl-check` directly. Each managed short ID points to its own instructions and resources. Update saved prompts that use the former long IDs or Desktop commands. Check update warnings for customized files that need manual migration.

## Session context

Automatic prompt injection requires a verified Trellis checkout. A directory containing only leftover Desktop skills receives no project catalog or workflow context from this plugin. An invalid binding produces a Desktop warning. Explicit commands remain available separately.

The startup snapshot includes the current task, optional authorized memory, workflow index and routing rules for sessions with no task. A session that starts without a task keeps its first user message unchanged. Later turns use the session-bound `task.py current --json` query, with a full context refresh if the result cannot be verified.

When an active task changes or ends, the extension prefixes the relevant user message in the model request. The user's words and attachments follow that prefix in their original order. Repeated calls replay the same history without adding a separate user message.

Small session snapshots and reminder anchors are stored atomically in the host-owned session scratch directory, scoped to the verified checkout and Wiki binding. On resume they can be replayed without editing the transcript. After compaction the latest necessary reminder is restored. When scratch storage is unavailable the extension uses in-process state for the current runtime. Refresh failures appear as plugin notifications, and a failed memory refresh after a configuration change clears the previous preview until a successful retry. No additional permissions are required.

This design keeps the system prompt stable across ordinary task changes with OpenAI-compatible providers. Actual cache hit rates depend on provider behavior and other context changes.

## Read-only sessions

Start Desktop with `TRELLIS_READ_ONLY=1` to skip Trellis context scripts, scratch writes and automatic extraction. This does not control Desktop's own transcript storage. For protection across restarts, use an independent first line `[trellis:read-only]`, `只读` or `本轮只读` with the matching CLI. Automatic extraction skips the session when the marker is present in its readable user history. A process flag alone cannot mark a stored transcript after the process exits.

## Native memory extraction

Plugin 0.1.8 requires the matching CLI build. Grant `models.list`, `agent.complete` and `ui.panel`. Initialized projects automatically use an authorized Pi model preference when exactly one Desktop provider/model matches. Explicit Desktop profiles take precedence. Open **Trellis Wiki: Memory / 记忆设置** to inspect all projects or optionally set a model override.

The plugin listens for completed turns. Trellis verifies the event session owner, authorization, pause, evidence thresholds, cooldown and daily budget. The panel displays effective automatic settings, recent hook outcomes and persisted project checkpoints. Pausing affects all hosts in the project.

## Publish from this repository

1. Update the manifest version and the CLI bundled version. Run PluginCheck and PluginPack on `plugins/pi-desktop`. Replace the previous .piplug in `packages/cli/src/templates/pi-desktop/` with the generated artifact.
2. Run `node --test plugins/pi-desktop.test.mjs`. The plugin workflow verifies the package against the source. A matching `pi-desktop-v<version>` tag publishes the verified artifact to GitHub Releases.
3. Submit the version to the [plugin center](https://plugins.aiuo.net/) using repository `https://github.com/xhl592576605/Trellis`, path `plugins/pi-desktop` and the tagged commit. Desktop can discover the version after approval and catalog publication.
