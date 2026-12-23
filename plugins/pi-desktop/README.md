# Trellis Wiki (trellis-wiki) for PI-Desktop

Run `trellis init --pi-desktop` in each project. The plugin reads that project's `.pi-desktop/skills/` and registers commands such as `/desktop-trellis-start`. Use `trellis update` in the project to refresh its resources.

## Install and update

- For managed updates, select the [PI-Desktop marketplace](https://plugins.aiuo.net/) listing for `trellis.project-loader` when available. Confirm the source repository and enable automatic updates in Desktop. New permissions require approval.
- For a local install, open the .piplug printed by the CLI or attached to a [plugin release](https://github.com/xhl592576605/Trellis/releases). A newer package with the same ID upgrades the previous installation in place. Downloading a release does not subscribe Desktop to GitHub updates.
- Fully quit and reopen PI-Desktop after an upgrade to clear cached extensions. On macOS use Command-Q.

Grant `agent.extension` only in trusted projects. Before a turn, the extension checks the Wiki binding and runs the existing context scripts and memory command.

## Native memory extraction

Plugin 0.1.8 requires the matching CLI build. Grant `models.list`, `agent.complete` and `ui.panel`. Initialized projects automatically use an authorized Pi model preference when exactly one Desktop provider/model matches. Explicit Desktop profiles take precedence. Open **Trellis Wiki: Memory / 记忆设置** to inspect all projects or optionally set a model override.

The plugin listens for completed turns. Trellis verifies the event session owner, authorization, pause, evidence thresholds, cooldown and daily budget. The panel displays effective automatic settings, recent hook outcomes and persisted project checkpoints. Pausing affects all hosts in the project.

## Publish from this repository

1. Update the manifest version and the CLI bundled version. Run PluginCheck and PluginPack on `plugins/pi-desktop`. Replace the previous .piplug in `packages/cli/src/templates/pi-desktop/` with the generated artifact.
2. Run `node --test plugins/pi-desktop.test.mjs`. The plugin workflow verifies the package against the source. A matching `pi-desktop-v<version>` tag publishes the verified artifact to GitHub Releases.
3. Submit the version to the [plugin center](https://plugins.aiuo.net/) using repository `https://github.com/xhl592576605/Trellis`, path `plugins/pi-desktop` and the tagged commit. Desktop can discover the version after approval and catalog publication.
