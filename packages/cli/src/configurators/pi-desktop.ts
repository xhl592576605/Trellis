import { AI_TOOLS } from "../types/ai-tools.js";
import {
  collectSkillTemplates,
  resolveAllAsSkills,
  resolveBundledSkills,
} from "./shared.js";

export function collectPiDesktopTemplates(): Map<string, string> {
  const ctx = AI_TOOLS["pi-desktop"].templateContext;
  const files = collectSkillTemplates(
    ".pi-desktop/skills",
    resolveAllAsSkills(ctx),
    resolveBundledSkills(ctx),
  );
  files.set(
    ".pi-desktop/trellis.json",
    JSON.stringify({ schemaVersion: 1 }, null, 2) + "\n",
  );
  return files;
}
