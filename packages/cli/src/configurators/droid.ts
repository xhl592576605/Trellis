import { AI_TOOLS } from "../types/ai-tools.js";
import {
  resolvePlaceholders,
  collectBothTemplates,
  collectSharedHooks,
} from "./shared.js";
import { getSettingsTemplate } from "../templates/droid/index.js";

/**
 * The Factory Droid file set — written at init and diffed by `trellis update`.
 * - commands/tl- — start + finish-work as slash commands
 * - skills/tl-{name}/SKILL.md — auto-triggered skills from `common/skills/`
 * - hooks/*.py — shared hook scripts
 * - settings.json — hook configuration
 */
export function collectDroidTemplates(): Map<string, string> {
  const files = collectBothTemplates(
    AI_TOOLS.droid.templateContext,
    (n) => `.factory/commands/tl-${n}.md`,
    ".factory/skills",
  );
  for (const [k, v] of collectSharedHooks(".factory/hooks", "droid")) {
    files.set(k, v);
  }
  const settings = getSettingsTemplate();
  files.set(
    `.factory/${settings.targetPath}`,
    resolvePlaceholders(settings.content),
  );
  return files;
}
