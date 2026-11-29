import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";

import { resolveWorkflowDir } from "../../utils/external-store.js";
import { writeFileAtomic } from "../../utils/atomic-write.js";
import { findCodeRoot } from "../../templates/shared-hooks/external-store.js";
import { withLock } from "../channel/store/lock.js";

export const kind = z.enum(["bug", "requirement"]);
export const itemId = z
  .string()
  .regex(/^L-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
const day = z.iso.date();
const source = z.strictObject({
  name: z.string().trim().min(1),
  externalId: z.string().optional(),
  url: z.string().optional(),
});
export const candidate = z.strictObject({
  kind,
  title: z.string().trim().min(1),
  description: z.string().optional(),
  source: source.optional(),
  notes: z.string().optional(),
});
const record = candidate.extend({
  schemaVersion: z.literal(1),
  id: itemId,
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type Candidate = z.infer<typeof candidate>;
export type ItemPatch = Partial<Omit<Candidate, "source">> & {
  source?: Candidate["source"] | null;
};
type ItemRecord = z.infer<typeof record>;
const activeStates = ["pending", "in-progress"] as const;
export type Status = (typeof activeStates)[number] | "archived";
export type Item = ItemRecord & { status: Status; archivedOn: string | null };
type Registration = Item & { duplicate?: true };
interface ItemDirectory {
  directory: string;
  status: Status;
  archivedOn: string | null;
}
export interface ListOptions {
  status: Status | "active";
  kind?: Candidate["kind"];
  from?: string;
  to?: string;
  limit: number;
  offset: number;
}
interface Page {
  items: Item[];
  total: number;
  limit: number;
  offset: number;
}

export function directories(directory: string): string[] {
  if (!directoryExists(directory)) return [];
  return fs
    .readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);
}

export function directoryExists(directory: string): boolean {
  const stat = fs.lstatSync(directory, { throwIfNoEntry: false });
  if (stat && !stat.isDirectory())
    throw new Error(`Expected a directory: ${directory}`);
  return stat !== undefined;
}

export function regularFileExists(file: string): boolean {
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (stat && !stat.isFile())
    throw new Error(`Expected a regular file: ${file}`);
  return stat !== undefined;
}

export function readJson(text: string, label: string): unknown {
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error(
      `Invalid JSON in ${label}: ${error instanceof Error ? error.message : error}`,
    );
  }
}

export function writeJson(file: string, value: unknown): void {
  writeFileAtomic(file, `${JSON.stringify(value, null, 2)}\n`);
}

function registrationKey(input: Candidate): string {
  const externalId = input.source?.externalId?.trim();
  if (externalId && input.source) {
    return JSON.stringify(["source", input.source.name, externalId]);
  }
  const title = input.title.trim().replace(/\s+/g, " ").toLowerCase();
  return JSON.stringify(["title", input.kind, title]);
}

export class LedgerStore {
  readonly codeRoot: string;
  readonly projectDir: string;
  private readonly root: string;

  constructor(cwd: string) {
    const codeRoot = findCodeRoot(cwd);
    if (!codeRoot)
      throw new Error("No Trellis project found. Run trellis init first.");
    this.codeRoot = codeRoot;
    this.projectDir = fs.realpathSync(resolveWorkflowDir(codeRoot));
    this.root = path.join(this.projectDir, "ledger");
  }

  async locked<T>(action: () => T | Promise<T>): Promise<T> {
    const runtime = path.join(this.projectDir, ".runtime");
    directoryExists(runtime);
    return withLock(path.join(runtime, "ledger.lock"), () => {
      directoryExists(this.root);
      return action();
    });
  }

  list(options: ListOptions): Page {
    const { status, kind, from, to, limit, offset } = options;
    if ((from || to) && status !== "archived") {
      throw new Error("--from and --to require --status archived.");
    }
    if (from) day.parse(from);
    if (to) day.parse(to);
    if (from && to && from > to)
      throw new Error("--from must be on or before --to.");

    const locations =
      status === "archived"
        ? this.archives(from, to)
        : this.active().filter(
            (location) => status === "active" || location.status === status,
          );
    const items = this.readItems(locations).filter(
      (item) => !kind || item.kind === kind,
    );
    items.sort(
      (a, b) =>
        (b.archivedOn ?? "").localeCompare(a.archivedOn ?? "") ||
        b.createdAt.localeCompare(a.createdAt) ||
        a.id.localeCompare(b.id),
    );
    return {
      items: items.slice(offset, offset + limit),
      total: items.length,
      limit,
      offset,
    };
  }

  show(id: string): Item {
    return this.readItem(this.locate(id), id);
  }

  add(inputs: readonly Candidate[]): Registration[] {
    if (!inputs.length) return [];

    const existing = this.readItems([...this.active(), ...this.archives()]);
    // If older versions registered the same entry twice, prefer the first record.
    existing.sort(
      (a, b) =>
        a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id),
    );
    const byKey = new Map<string, Item>();
    for (const item of existing) {
      const key = registrationKey(item);
      if (!byKey.has(key)) byKey.set(key, item);
    }
    return inputs.map((input) => {
      const key = registrationKey(input);
      const duplicate = byKey.get(key);
      if (duplicate) return { ...duplicate, duplicate: true };
      const item = this.createItem(input);
      byKey.set(key, item);
      return item;
    });
  }

  private createItem(input: Candidate): Item {
    const { directory } = this.active()[0];
    if (!directoryExists(directory))
      fs.mkdirSync(directory, { recursive: true });
    const now = new Date().toISOString();
    const item: ItemRecord = {
      ...input,
      description: input.description ?? "",
      schemaVersion: 1,
      id: `L-${randomUUID()}`,
      createdAt: now,
      updatedAt: now,
    };
    writeJson(path.join(directory, `${item.id}.json`), item);
    return { ...item, status: "pending", archivedOn: null };
  }

  edit(id: string, patch: ItemPatch): Item {
    const location = this.locate(id, true);
    const { status, archivedOn, ...current } = this.readItem(location, id);
    const { source, ...fields } = patch;
    const item = record.parse({
      ...current,
      ...fields,
      updatedAt: new Date().toISOString(),
    });
    if (source === null) delete item.source;
    else if (source !== undefined)
      item.source = candidate.shape.source.parse(source);
    writeJson(path.join(location.directory, `${id}.json`), item);
    return { ...item, status, archivedOn };
  }

  move(id: string, to: Status): Item {
    const from = this.locate(id, true);
    const item = this.readItem(from, id);
    if (from.status === to) return item;
    if (from.status === "archived") throw new Error(`Item is archived: ${id}`);

    const archivedOn =
      to === "archived" ? new Date().toISOString().slice(0, 10) : null;
    const relative = archivedOn ? ["archive", archivedOn] : [to];
    let target = this.root;
    for (const part of relative) {
      target = path.join(target, part);
      if (!directoryExists(target)) fs.mkdirSync(target);
    }
    const targetFile = path.join(target, `${id}.json`);
    if (regularFileExists(targetFile))
      throw new Error(`Target already exists: ${targetFile}`);
    fs.renameSync(path.join(from.directory, `${id}.json`), targetFile);
    return { ...item, status: to, archivedOn };
  }

  remove(id: string): void {
    const location = this.locate(id, true);
    this.readItem(location, id);
    fs.unlinkSync(path.join(location.directory, `${id}.json`));
  }

  private active(): ItemDirectory[] {
    return activeStates.map((status) => ({
      status,
      archivedOn: null,
      directory: path.join(this.root, status),
    }));
  }

  private archives(from?: string, to?: string): ItemDirectory[] {
    const archive = path.join(this.root, "archive");
    return directories(archive)
      .filter(
        (date) =>
          day.safeParse(date).success &&
          (!from || date >= from) &&
          (!to || date <= to),
      )
      .map((date) => ({
        status: "archived",
        archivedOn: date,
        directory: path.join(archive, date),
      }));
  }

  private locate(id: string, checkArchive = false): ItemDirectory {
    itemId.parse(id);
    const matches = (location: ItemDirectory): boolean =>
      directoryExists(location.directory) &&
      regularFileExists(path.join(location.directory, `${id}.json`));
    const locations = this.active().filter(matches);
    if (locations.length === 0 || checkArchive)
      locations.push(...this.archives().filter(matches));
    if (locations.length > 1) throw new Error(`Duplicate ledger item: ${id}`);
    const location = locations[0];
    if (!location) throw new Error(`Ledger item not found: ${id}`);
    return location;
  }

  private readItems(locations: ItemDirectory[]): Item[] {
    const items: Item[] = [];
    const seen = new Set<string>();
    for (const location of locations) {
      if (!directoryExists(location.directory)) continue;
      for (const name of fs.readdirSync(location.directory)) {
        const id = name.slice(0, -5);
        if (!name.endsWith(".json") || !itemId.safeParse(id).success) continue;
        if (seen.has(id)) throw new Error(`Duplicate ledger item: ${id}`);
        seen.add(id);
        items.push(this.readItem(location, id));
      }
    }
    return items;
  }

  private readItem(location: ItemDirectory, id: string): Item {
    const file = path.join(location.directory, `${id}.json`);
    if (!regularFileExists(file))
      throw new Error(`Ledger item not found: ${id}`);
    const parsed = record.safeParse(
      readJson(fs.readFileSync(file, "utf8"), file),
    );
    if (!parsed.success || parsed.data.id !== id) {
      throw new Error(`Invalid ledger record: ${file}`, {
        cause: parsed.error,
      });
    }
    return {
      ...parsed.data,
      status: location.status,
      archivedOn: location.archivedOn,
    };
  }
}
