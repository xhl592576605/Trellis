import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { compareVersions } from "./compare-versions.js";

const pluginId = "trellis.project-loader";
const bundledVersion = "0.1.10";
const minimumVersion = "0.1.3";

export function reportPiDesktopPlugin(): void {
  const root =
    process.env.PI_DESKTOP_DATA_DIR ?? path.join(os.homedir(), ".pi-desktop");
  const plugins = path.join(root, "plugins");
  const name = "Trellis Wiki (trellis-wiki)";
  try {
    const registry: unknown = JSON.parse(
      fs.readFileSync(path.join(plugins, "registry.json"), "utf8"),
    );
    if (!Array.isArray(registry)) throw new Error("Unexpected registry format");
    const entry = registry.find((item) => item?.id === pluginId);
    if (entry) {
      if (!entry.enabled) {
        console.log(`  ${name} is disabled in PI-Desktop.`);
        return;
      }
      if (
        !Array.isArray(entry.permissions) ||
        !entry.permissions.includes("agent.extension")
      ) {
        console.log(`  Authorize agent.extension for ${name} in PI-Desktop.`);
        return;
      }
      if (entry.scope?.mode !== "global") {
        console.log(
          `  Check that ${name} is enabled for this project in PI-Desktop.`,
        );
        return;
      }
      if (entry.source === "dev") {
        console.log(`  ${name} is registered in development mode.`);
        return;
      }
      const installed = JSON.parse(
        fs.readFileSync(
          path.join(plugins, "installed", pluginId, "manifest.json"),
          "utf8",
        ),
      );
      const version = entry.version;
      if (
        typeof version !== "string" ||
        !/^[0-9]+[.][0-9]+[.][0-9]+$/.test(version) ||
        installed.id !== pluginId ||
        installed.version !== version ||
        !Array.isArray(installed.contributes?.agentExtensions) ||
        installed.contributes.agentExtensions.length === 0
      ) {
        throw new Error("Invalid installed plugin manifest");
      }
      const update = compareVersions(version, bundledVersion) < 0;
      const required = compareVersions(version, minimumVersion) < 0;
      console.log(
        `  ${name} ${version} (${entry.source === "marketplace" ? "marketplace" : "local"}).`,
      );
      if (required)
        console.log(`  Version ${minimumVersion} or newer is required.`);
      if (entry.source === "marketplace") {
        if (update)
          console.log("  In PI-Desktop, open Plugins → Check for updates.");
        if (!entry.autoUpdate)
          console.log(
            "  You can enable auto-update for this plugin in PI-Desktop.",
          );
        return;
      }
      if (
        !update &&
        !["models.list", "agent.complete", "ui.panel"].every((permission) =>
          entry.permissions.includes(permission),
        )
      )
        console.log(
          "  Grant models.list, agent.complete and ui.panel for native memory extraction.",
        );
      if (!update) return;
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      console.log(`  Could not verify the ${name} installation.`);
      return;
    }
  }
  const artifact = fileURLToPath(
    new URL(
      `../templates/pi-desktop/${pluginId}-${bundledVersion}.piplug`,
      import.meta.url,
    ),
  );
  console.log(
    `  Look for ${name} (${pluginId}) in the PI-Desktop marketplace for managed updates.`,
  );
  console.log(
    `  To install locally or upgrade in place, open this package in Plugins: ${artifact}`,
  );
  console.log(
    "  Grant the requested permissions and fully quit and reopen PI-Desktop after upgrading.",
  );
}
