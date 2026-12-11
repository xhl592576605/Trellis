// In the Trellis source checkout, use the just-built CLI.
import { fileURLToPath } from "node:url";
import {
  memoryHook as runHook,
  memoryQuery as runQuery,
} from "../../../packages/cli/src/templates/shared-hooks/memory-hook.js";

export { memoryLauncher } from "../../../packages/cli/src/templates/shared-hooks/memory-launcher.js";

const cli = fileURLToPath(new URL("../../../packages/cli/bin/trellis.js", import.meta.url));

export function memoryHook(platform, cwd, event, sessionId) {
  return runHook(platform, cwd, event, sessionId, cli);
}

export function memoryQuery(cwd, input) {
  return runQuery(cwd, input, cli);
}
