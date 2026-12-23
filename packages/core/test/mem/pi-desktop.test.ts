import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  desktopExtractDialogue,
  desktopListSessions,
} from "../../src/mem/adapters/pi-desktop.js";
import type { MemWarning } from "../../src/mem/types.js";

describe("PI-Desktop local memory", () => {
  it("filters projects and extracts only visible text from matching sessions", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "trellis-desktop-"));
    try {
      vi.stubEnv("PI_DESKTOP_DATA_DIR", root);
      fs.mkdirSync(path.join(root, "sessions"));
      const a = path.join(root, "a");
      const b = path.join(root, "b");
      const python = process.platform === "win32" ? "python" : "python3";
      execFileSync(python, [
        "-c",
        `import sqlite3, sys
with sqlite3.connect(sys.argv[1]) as db:
    db.execute("create table projects (id integer, path text)")
    db.execute("create table sessions (id text, project_id integer, title text, deleted_at text, created_at integer, updated_at integer)")
    db.executemany("insert into projects values (?, ?)", [(1, sys.argv[2]), (2, sys.argv[3])])
    db.executemany("insert into sessions values (?, ?, ?, ?, ?, ?)", [("sess-a", 1, "A", None, 1700000000000, 1700000001000), ("sess-b", 2, "B", None, 1700000000000, 1700000001000), ("sess-deleted", 1, "Deleted", "yes", 1700000000000, 1700000001000)])
`,
        path.join(root, "pi.sqlite"),
        a,
        b,
      ]);
      for (const id of ["sess-a", "sess-b", "sess-deleted"]) {
        fs.writeFileSync(
          path.join(root, "sessions", id + ".jsonl"),
          [
            { type: "session", schema: 2, sessionId: id },
            {
              type: "message",
              role: "user",
              blocks: [{ type: "text", text: "visible " + id }],
            },
            {
              type: "message",
              role: "tool",
              blocks: [{ type: "text", text: "ignored tool output" }],
            },
          ]
            .map((record) => JSON.stringify(record))
            .join("\n") + "\n",
        );
      }
      const warnings: MemWarning[] = [];
      const sessions = desktopListSessions({ cwd: a }, warnings);
      expect(sessions.map((session) => session.id)).toEqual(["sess-a"]);
      expect(desktopExtractDialogue(sessions[0], warnings)).toEqual([
        { role: "user", text: "visible sess-a" },
      ]);
      expect(warnings).toEqual([]);
      fs.appendFileSync(
        sessions[0].filePath,
        JSON.stringify({
          type: "message",
          role: "assistant",
          binaryStorage: { version: 99 },
        }) + "\n",
      );
      expect(desktopExtractDialogue(sessions[0], warnings)).toEqual([]);
      expect(warnings[0]?.code).toBe("PI_DESKTOP_ENCODING_UNSUPPORTED");
    } finally {
      vi.unstubAllEnvs();
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
