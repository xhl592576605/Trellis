import { Buffer } from "node:buffer";
import { spawn, spawnSync } from "node:child_process";
import process from "node:process";
import { memoryLauncher } from "./memory-launcher.js";

export { memoryLauncher };

export function memoryHook(platform, cwd, event, sessionId, cliFile) {
  if (process.env.TRELLIS_READ_ONLY === "1" || process.env.TRELLIS_HOOKS === "0" || process.env.TRELLIS_DISABLE_HOOKS === "1") return "";
  const [command, ...prefix] = memoryLauncher(cliFile);
  if (!command) return "";
  if (event !== "SessionStart") {
    if (typeof sessionId !== "string" || !/^[A-Za-z0-9._-]{4,160}$/.test(sessionId)) return "";
    const args = [...prefix, "memory", "hook", platform, sessionId];
    if (event === "SessionEnd") args.push("--closed");
    const child = spawn(command, args, { cwd, detached: true, stdio: "ignore", windowsHide: true });
    child.on("error", () => undefined);
    child.unref();
    return "";
  }
  const result = spawnSync(command, [...prefix, "memory", "context"], {
    cwd, encoding: "utf8", timeout: 650, windowsHide: true,
  });
  if (result.status !== 0) return "";
  const text = result.stdout.trim();
  return Buffer.byteLength(text) <= 2048 && /^<trellis-memory(?: path="[^"<>\r\n]+")?>\n/.test(text) && text.endsWith("\n</trellis-memory>") ? text : "";
}

export function memoryQuery(cwd, input, cliFile) {
  const [command, ...prefix] = memoryLauncher(cliFile);
  const request = input.trim();
  const detail = /^show(?:\s+(\S+))?$/.exec(request);
  if (detail && !/^[a-f0-9-]{16,64}$/.test(detail[1] ?? "")) {
    return { text: "Usage: /trellis-memory show <id>", type: "warning" };
  }
  const args = detail ? ["show", detail[1]] : ["search", "--text", "--", request];
  const result = command && spawnSync(command, [...prefix, "memory", ...args], {
    cwd, encoding: "utf8", timeout: 2500, windowsHide: true,
  });
  if (!result || result.status !== 0) {
    const text = detail && result?.stderr?.includes("Memory entry not found")
      ? "No project memory with that ID."
      : "Unable to read project memory. Check that the Trellis CLI is built or installed.";
    return { text, type: "warning" };
  }
  const text = result.stdout.trim().split("\n").map((line) => line.replace(/\p{Cc}/gu, "")).join("\n");
  return {
    text: text.length > 3600 ? `${text.slice(0, 3600)}…\nOpen the full page with trellis memory show ${detail?.[1]}.` : text,
    type: "info",
  };
}
