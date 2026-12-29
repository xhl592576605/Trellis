import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { reportPiDesktopPlugin } from "../../src/utils/pi-desktop-plugin.js";
import { collectPiDesktopTemplates } from "../../src/configurators/pi-desktop.js";

describe("PI-Desktop platform templates", () => {
  it("owns project-only skills, including manual entry points", () => {
    const files = collectPiDesktopTemplates();
    expect(
      [...files.keys()].every((file) => file.startsWith(".pi-desktop/")),
    ).toBe(true);
    for (const name of ["start", "continue", "finish-work", "check", "meta"]) {
      expect(files.has(`.pi-desktop/skills/tl-${name}/SKILL.md`)).toBe(
        true,
      );
    }
    expect(files.get(".pi-desktop/skills/tl-start/SKILL.md")).toContain(
      "pi-desktop",
    );
  });
});

describe("Trellis Wiki plugin updates", () => {
  it.each([
    ["installed", "0.1.3", "upgrade in place", true],
    ["installed", "0.1.14", "0.1.15.piplug", true],
    ["marketplace", "0.1.3", "Check for updates", false],
    ["marketplace", "0.1.4", "auto-update", false],
    ["installed", "1.0.0", "1.0.0", false],
  ] as const)("reports %s %s", (source, version, message, localPackage) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "desktop-plugin-"));
    const id = "trellis.project-loader";
    const dir = path.join(root, "plugins", "installed", id);
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    vi.stubEnv("PI_DESKTOP_DATA_DIR", root);
    try {
      fs.mkdirSync(dir, { recursive: true });
      const entry = {
        id,
        source,
        version,
        enabled: true,
        permissions: ["agent.extension"],
        scope: { mode: "global" },
      };
      fs.writeFileSync(
        path.join(root, "plugins", "registry.json"),
        JSON.stringify([entry]),
      );
      fs.writeFileSync(
        path.join(dir, "manifest.json"),
        JSON.stringify({
          id,
          version,
          contributes: { agentExtensions: ["extension.mjs"] },
        }),
      );
      reportPiDesktopPlugin();
      const output = log.mock.calls.flat().join("\n");
      expect(output).toContain("Trellis Wiki");
      expect(output).toContain(message);
      expect(output.includes(".piplug")).toBe(localPackage);
    } finally {
      log.mockRestore();
      vi.unstubAllEnvs();
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
