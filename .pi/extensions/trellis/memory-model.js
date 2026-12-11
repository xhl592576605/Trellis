// Use the newly built Trellis CLI from this source checkout.
import { fileURLToPath } from "node:url";
import {
  runMemoryCheckpoint as checkpoint,
  selectMemoryModel as select,
} from "../../../packages/cli/src/templates/pi/extensions/trellis/memory-model.js";

const cli = fileURLToPath(new URL("../../../packages/cli/bin/trellis.js", import.meta.url));

export function selectMemoryModel(cwd, ctx) {
  return select(cwd, ctx, cli);
}

export function runMemoryCheckpoint(cwd, sessionId, ctx, closed) {
  return checkpoint(cwd, sessionId, ctx, closed, cli);
}
