import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import {
  findTable,
  requireColumns,
  scanAndDiscard,
  withSqliteDb,
} from "../internal/sqlite-adapter.js";
import { readJsonl, readJsonlFirst } from "../internal/jsonl.js";
import { inRangeOverlap, sameProject } from "../filter.js";
import { stripInjectionTags, isBootstrapTurn } from "../dialogue.js";
import type {
  DialogueTurn,
  MemFilter,
  MemSessionInfo,
  MemWarning,
} from "../types.js";

interface DesktopRecord {
  type?: string;
  schema?: number;
  sessionId?: string;
  role?: string;
  blocks?: { type?: string; text?: string }[];
  binaryStorage?: unknown;
}

const warningCopy = {
  unreadableCode: "PI_DESKTOP_DB_UNREADABLE",
  snapshotUnstableCode: "PI_DESKTOP_DB_BUSY",
  writingMessage: () => "PI-Desktop database is changing; try again.",
  unreadableMessage: () => "PI-Desktop database could not be read.",
};

function timestamp(value: unknown): string | undefined {
  if (typeof value !== "string" && typeof value !== "number") return undefined;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : undefined;
}

export function desktopListSessions(
  filter: MemFilter,
  warnings: MemWarning[],
): MemSessionInfo[] {
  const root =
    process.env.PI_DESKTOP_DATA_DIR ?? path.join(os.homedir(), ".pi-desktop");
  return withSqliteDb(
    path.join(root, "pi.sqlite"),
    warnings,
    warningCopy,
    [],
    (db) => {
      requireColumns(findTable(db, "projects"), ["id", "path"]);
      requireColumns(findTable(db, "sessions"), [
        "id",
        "project_id",
        "deleted_at",
        "title",
        "created_at",
        "updated_at",
      ]);
      const projects = new Map<unknown, string>();
      scanAndDiscard(db, "projects", (row) => {
        if (typeof row.path === "string") projects.set(row.id, row.path);
      });
      const sessions: MemSessionInfo[] = [];
      scanAndDiscard(db, "sessions", (row) => {
        if (
          row.deleted_at != null ||
          typeof row.id !== "string" ||
          !/^[a-zA-Z0-9_-]{4,160}$/.test(row.id)
        )
          return;
        const cwd = projects.get(row.project_id);
        if (filter.cwd && !sameProject(cwd, filter.cwd)) return;
        const created = timestamp(row.created_at);
        const updated = timestamp(row.updated_at);
        if (!inRangeOverlap(created, updated, filter)) return;
        const filePath = path.join(root, "sessions", row.id + ".jsonl");
        try {
          if (!fs.lstatSync(filePath).isFile()) return;
        } catch {
          return;
        }
        const header = readJsonlFirst<DesktopRecord>(filePath);
        if (header?.type !== "session" || header.sessionId !== row.id) return;
        sessions.push({
          platform: "pi-desktop",
          id: row.id,
          title: typeof row.title === "string" ? row.title : undefined,
          cwd,
          created,
          updated,
          filePath,
        });
      });
      return sessions;
    },
  );
}

export function desktopExtractDialogue(
  session: MemSessionInfo,
  warnings: MemWarning[],
): DialogueTurn[] {
  const header = readJsonlFirst<DesktopRecord>(session.filePath);
  if (header?.schema !== 1 && header?.schema !== 2) {
    warnings.push({
      code: "PI_DESKTOP_SCHEMA_UNSUPPORTED",
      message: "Unsupported PI-Desktop transcript schema.",
    });
    return [];
  }
  const turns: DialogueTurn[] = [];
  let unsupported = false;
  readJsonl<DesktopRecord>(session.filePath, (record) => {
    if (
      record.type !== "message" ||
      (record.role !== "user" && record.role !== "assistant")
    )
      return;
    if (record.binaryStorage) {
      unsupported = true;
      return;
    }
    if (!Array.isArray(record.blocks)) return;
    const raw = record.blocks
      .filter(
        (block) => block?.type === "text" && typeof block.text === "string",
      )
      .map((block) => block.text)
      .join("\n\n");
    const cleaned = stripInjectionTags(raw).trim();
    if (cleaned && !isBootstrapTurn(cleaned, raw.length))
      turns.push({ role: record.role, text: cleaned });
  });
  if (unsupported) {
    warnings.push({
      code: "PI_DESKTOP_ENCODING_UNSUPPORTED",
      message: "PI-Desktop transcript contains an unsupported encoded message.",
    });
    return [];
  }
  return turns;
}
