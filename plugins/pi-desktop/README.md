# Trellis Wiki (trellis-wiki) for PI-Desktop

Run `trellis init --pi-desktop` in each project. The plugin reads that project's `.pi-desktop/skills/` and registers commands such as `/desktop-trellis-start`. Use `trellis update` in the project to refresh its resources.

## Install and update

- For managed updates, select the [PI-Desktop marketplace](https://plugins.aiuo.net/) listing for `trellis.project-loader` when available. Confirm the source repository and enable automatic updates in Desktop. New permissions require approval.
- For a local install, open the .piplug printed by the CLI or attached to a [plugin release](https://github.com/xhl592576605/Trellis/releases). A newer package with the same ID upgrades the previous installation in place. Downloading a release does not subscribe Desktop to GitHub updates.
- Fully quit and reopen PI-Desktop after an upgrade to clear cached extensions. On macOS use Command-Q.

Grant `agent.extension` only in trusted projects. Before a turn, the extension checks the wiki binding and runs the existing context scripts and memory command. After a successful turn it calls the Trellis memory hook, which enforces project authorization and pause settings.

## Publish from this repository

1. Update the manifest version and the CLI bundled version. Run PluginCheck and PluginPack on `plugins/pi-desktop`. Replace the previous .piplug in `packages/cli/src/templates/pi-desktop/` with the generated artifact.
2. Run `node --test plugins/pi-desktop.test.mjs`. The plugin workflow verifies the package against the source. A matching `pi-desktop-v<version>` tag publishes the verified artifact to GitHub Releases.
3. Submit the version to the [plugin center](https://plugins.aiuo.net/) using repository `https://github.com/xhl592576605/Trellis`, path `plugins/pi-desktop` and the tagged commit. Desktop can discover the version after approval and catalog publication.
