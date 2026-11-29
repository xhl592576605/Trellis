import fs from "node:fs";
import path from "node:path";
import { z } from "zod";

import {
  directories,
  directoryExists,
  itemId,
  readJson,
  regularFileExists,
  writeJson,
  type Item,
  type LedgerStore,
} from "./store.js";

const taskRecord = z.looseObject({
  id: z.string().optional(),
  name: z.string().optional(),
  title: z.string().optional(),
  status: z.string().optional(),
  meta: z.looseObject({ ledger_item_ids: itemId.array().optional() }).nullish(),
});

interface TaskLocation {
  directory: string;
  archived: boolean;
}
interface TaskLink {
  path: string;
  title: string;
  status: string;
}

function taskLocations(
  store: LedgerStore,
  includeArchive: boolean,
): TaskLocation[] {
  const root = path.join(store.projectDir, "tasks");
  const archive = path.join(root, "archive");
  const locations = directories(root)
    .filter((name) => name !== "archive")
    .map((name) => ({ directory: path.join(root, name), archived: false }));
  if (includeArchive) {
    for (const month of directories(archive).filter((name) =>
      /^\d{4}-(0[1-9]|1[0-2])$/.test(name),
    )) {
      const monthDir = path.join(archive, month);
      for (const name of directories(monthDir)) {
        locations.push({
          directory: path.join(monthDir, name),
          archived: true,
        });
      }
    }
  }
  return locations;
}

function readTask(
  location: TaskLocation,
): z.infer<typeof taskRecord> | undefined {
  const file = path.join(location.directory, "task.json");
  if (!directoryExists(location.directory) || !regularFileExists(file))
    return undefined;
  const result = taskRecord.safeParse(
    readJson(fs.readFileSync(file, "utf8"), file),
  );
  if (!result.success)
    throw new Error(`Invalid task metadata: ${file}`, { cause: result.error });
  return result.data;
}

function relativeTaskPath(store: LedgerStore, location: TaskLocation): string {
  return path
    .relative(store.projectDir, location.directory)
    .split(path.sep)
    .join("/");
}

function describeTask(
  store: LedgerStore,
  location: TaskLocation,
  task: z.infer<typeof taskRecord>,
): TaskLink {
  return {
    path: `.trellis/${relativeTaskPath(store, location)}`,
    title: task.title ?? path.basename(location.directory),
    status: task.status ?? (location.archived ? "completed" : "unknown"),
  };
}

function resolveTask(
  store: LedgerStore,
  ref: string,
  includeArchive: boolean,
): TaskLocation {
  const locations = taskLocations(store, includeArchive);
  const portableRef = ref
    .replaceAll("\\", "/")
    .replace(/^\.\//, "")
    .replace(/\/$/, "");
  const exact = locations.filter((location) => {
    const relative = relativeTaskPath(store, location);
    return (
      portableRef === relative ||
      portableRef === `.trellis/${relative}` ||
      (path.isAbsolute(ref) &&
        [
          location.directory,
          path.join(store.codeRoot, ".trellis", relative),
        ].includes(path.resolve(ref))) ||
      portableRef === path.basename(location.directory)
    );
  });
  const matches = exact.length
    ? exact
    : locations.filter((location) => {
        if (portableRef.includes("/")) return false;
        const name = path.basename(location.directory);
        return name.replace(/^\d{2}-\d{2}-/, "") === portableRef;
      });
  if (matches.length > 1)
    throw new Error(`Ambiguous task: ${ref}. Specify its full task path.`);
  if (!matches[0]) throw new Error(`Task not found: ${ref}`);
  return matches[0];
}

export function findTaskLinks(store: LedgerStore, id: string): TaskLink[] {
  const tasks: TaskLink[] = [];
  for (const location of taskLocations(store, true)) {
    const task = readTask(location);
    if (task?.meta?.ledger_item_ids?.includes(id))
      tasks.push(describeTask(store, location, task));
  }
  return tasks.sort((a, b) => a.path.localeCompare(b.path));
}

export function linkTask(
  store: LedgerStore,
  taskRef: string,
  itemIds: string[],
): TaskLink & { itemIds: string[] } {
  const location = resolveTask(store, taskRef, false);
  for (const id of new Set(itemIds)) store.show(id);
  const task = readTask(location);
  if (!task) throw new Error(`Task not found: ${taskRef}`);
  const prior = task.meta?.ledger_item_ids ?? [];
  const next = [...new Set([...prior, ...itemIds])];
  if (
    next.length !== prior.length ||
    next.some((id, index) => id !== prior[index])
  ) {
    task.meta = { ...task.meta, ledger_item_ids: next };
    writeJson(path.join(location.directory, "task.json"), task);
  }
  return { ...describeTask(store, location, task), itemIds: next };
}

export function readTaskItems(
  store: LedgerStore,
  taskRef: string,
): { task: TaskLink; items: Item[] } {
  const location = resolveTask(store, taskRef, true);
  const task = readTask(location);
  if (!task) throw new Error(`Task not found: ${taskRef}`);
  const items = (task.meta?.ledger_item_ids ?? []).map((id) => store.show(id));
  return { task: describeTask(store, location, task), items };
}
