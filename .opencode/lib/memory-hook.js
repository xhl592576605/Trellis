// In the Trellis source checkout, use the just-built CLI.
import { fileURLToPath } from "node:url"
import { memoryHook as runHook } from "../../packages/cli/src/templates/shared-hooks/memory-hook.js"

const cli = fileURLToPath(new URL("../../packages/cli/bin/trellis.js", import.meta.url))

export function memoryHook(platform, cwd, event, sessionId) {
  return runHook(platform, cwd, event, sessionId, cli)
}
