import fs from "node:fs";
import chalk from "chalk";
import { Option, InvalidArgumentError, type Command } from "commander";

import { fetchCandidates } from "./fetch.js";
import {
  candidate,
  kind,
  LedgerStore,
  readJson,
  type Candidate,
  type ItemPatch,
  type ListOptions,
  type Status,
} from "./store.js";
import { findTaskLinks, linkTask, readTaskItems } from "./tasks.js";

interface OutputOptions {
  json?: boolean;
}
interface Fields extends ItemPatch, OutputOptions {
  file?: string;
}

function nonnegativeInteger(value: string): number {
  const number = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(number)) {
    throw new InvalidArgumentError("expected a non-negative integer");
  }
  return number;
}

function output(value: unknown): void {
  console.log(JSON.stringify(value, null, 2));
}

function reportError(error: unknown): void {
  console.error(
    chalk.red("Error:"),
    error instanceof Error ? error.message : error,
  );
  process.exitCode = 1;
}

function addFields(command: Command): Command {
  return command
    .addOption(
      new Option("--kind <kind>", "item kind").choices([...kind.options]),
    )
    .option("--title <title>", "item title")
    .option("--description <text>", "Markdown description")
    .option("--notes <text>", "Markdown notes")
    .option(
      "--source <json>",
      "source object as JSON, or null to clear it during edit",
      (value) => {
        try {
          return readJson(value, "--source");
        } catch (error) {
          throw new InvalidArgumentError(
            error instanceof Error ? error.message : String(error),
          );
        }
      },
    )
    .option("--json", "output machine-readable JSON");
}

function selectedItems(fields: Fields): Candidate[] {
  const { file, json: _json, ...input } = fields;
  if (file === undefined) return [candidate.parse(input)];
  if (Object.keys(input).length) {
    throw new Error("Use --file or individual fields for add.");
  }
  const raw = readJson(fs.readFileSync(file === "-" ? 0 : file, "utf8"), file);
  return candidate.array().parse(Array.isArray(raw) ? raw : [raw]);
}

export function registerLedgerCommand(
  program: Command,
  cwd = process.cwd(),
): void {
  const ledger = program
    .command("ledger")
    .description("Manage the project's requirements and bugs");
  const run = async (
    action: (store: LedgerStore) => unknown,
    lock = true,
  ): Promise<void> => {
    try {
      const store = new LedgerStore(cwd);
      if (lock) await store.locked(() => action(store));
      else action(store);
    } catch (error) {
      reportError(error);
    }
  };

  addFields(
    ledger.command("add").description("Add confirmed items to the backlog"),
  )
    .option("--file <path>", "JSON object or array; use - for stdin")
    .action((fields: Fields) =>
      run((store) => {
        const items = store.add(selectedItems(fields));
        if (fields.json) output(items);
        else {
          for (const item of items) {
            const suffix = item.duplicate
              ? `\tAlready registered (${item.status})`
              : "";
            console.log(`${item.id}\t${item.title}${suffix}`);
          }
        }
      }),
    );

  ledger
    .command("list")
    .description("List items in this project")
    .addOption(
      new Option("--status <state>", "item status")
        .choices(["active", "pending", "in-progress", "archived"])
        .default("active"),
    )
    .addOption(
      new Option("--kind <kind>", "item kind").choices([...kind.options]),
    )
    .option("--from <date>", "first UTC archive date (YYYY-MM-DD)")
    .option("--to <date>", "last UTC archive date (YYYY-MM-DD)")
    .option("--limit <count>", "page size", nonnegativeInteger, 50)
    .option(
      "--offset <count>",
      "number of matching items to skip",
      nonnegativeInteger,
      0,
    )
    .option("--json", "output machine-readable JSON")
    .action((options: ListOptions & OutputOptions) =>
      run((store) => {
        if (!options.limit)
          throw new Error("--limit must be greater than zero.");
        const page = store.list(options);
        if (options.json) output(page);
        else {
          for (const item of page.items)
            console.log(
              `${item.id}\t${item.status}\t${item.kind}\t${item.title}`,
            );
          console.log(
            `Showing ${page.items.length} of ${page.total} matching items.`,
          );
        }
      }),
    );

  ledger
    .command("show <id>")
    .description("Show an item and its linked tasks")
    .option("--json", "output machine-readable JSON")
    .action((id: string, options: OutputOptions) =>
      run((store) => {
        const item = store.show(id);
        const tasks = findTaskLinks(store, id);
        if (options.json) output({ ...item, tasks });
        else {
          console.log(
            `${item.id}\t${item.status}\t${item.kind}\t${item.title}`,
          );
          if (item.archivedOn) console.log(`Archived on: ${item.archivedOn}`);
          if (item.description) console.log(item.description);
          if (item.source)
            console.log("Source:", Object.values(item.source).join(" · "));
          if (item.notes) console.log(`Notes: ${item.notes}`);
          for (const task of tasks)
            console.log(`Task: ${task.path} (${task.status})`);
        }
      }),
    );

  addFields(
    ledger.command("edit <id>").description("Edit an item's content"),
  ).action((id: string, fields: Fields) =>
    run((store) => {
      const { json, ...patch } = fields;
      if (!Object.keys(patch).length)
        throw new Error("Specify at least one field to edit.");
      const item = store.edit(id, patch);
      if (json) output(item);
      else console.log(`Updated ${item.id}`);
    }),
  );

  ledger
    .command("delete <id>")
    .description("Delete an unlinked item entered by mistake")
    .action((id: string) =>
      run((store) => {
        store.show(id);
        if (findTaskLinks(store, id).length) {
          throw new Error(
            `Item is linked to a task. Use ledger archive to preserve its history: ${id}`,
          );
        }
        store.remove(id);
        console.log(`Deleted ${id}`);
      }),
    );

  const moves: [string, string, Status][] = [
    ["start", "Move items to in progress", "in-progress"],
    ["requeue", "Return items to the backlog", "pending"],
    ["archive", "Archive selected items", "archived"],
  ];
  for (const [name, description, status] of moves) {
    ledger
      .command(`${name} <ids...>`)
      .description(description)
      .option("--json", "output machine-readable JSON")
      .action((ids: string[], options: OutputOptions) =>
        run((store) => {
          const results = [...new Set(ids)].map((id) => {
            try {
              const item = store.move(id, status);
              return { id, status: item.status, archivedOn: item.archivedOn };
            } catch (error) {
              process.exitCode = 1;
              return {
                id,
                error: error instanceof Error ? error.message : String(error),
              };
            }
          });
          if (options.json) output(results);
          else
            for (const result of results) {
              if (result.error) console.error(`${result.id}\t${result.error}`);
              else
                console.log(
                  [result.id, result.status, result.archivedOn]
                    .filter(Boolean)
                    .join("\t"),
                );
            }
        }),
      );
  }

  ledger
    .command("fetch [scriptArgs...]")
    .description("Preview candidates from the configured project script")
    .option("--json", "output machine-readable JSON")
    .addHelpText(
      "after",
      "\nConfigure ledger.fetch.script and optional ledger.fetch.args in the project config.yaml.\n" +
        "Pass extra arguments after --. The script must print a UTF-8 JSON array of items\n" +
        "with kind (bug or requirement), title, and optional description, source, or notes.\n" +
        "Use ledger add --file <path> to register selected candidates.\n",
    )
    .action((args: string[], options: OutputOptions) =>
      run((store) => {
        const items = fetchCandidates(store, args);
        if (options.json) output(items);
        else if (!items.length) console.log("No candidates.");
        else
          for (const [index, item] of items.entries())
            console.log(`${index + 1}\t${item.kind}\t${item.title}`);
      }, false),
    );

  ledger
    .command("link <ids...>")
    .description("Link items to an active Trellis task")
    .requiredOption("--task <ref>", "task path, directory name, or slug")
    .option("--json", "output machine-readable JSON")
    .action((ids: string[], options: OutputOptions & { task: string }) =>
      run((store) => {
        const result = linkTask(store, options.task, ids);
        if (options.json) output(result);
        else console.log(`${result.path}\t${result.itemIds.join(", ")}`);
      }),
    );

  ledger
    .command("task-items <ref>")
    .description("List items linked to an active or archived task")
    .option("--json", "output machine-readable JSON")
    .action((ref: string, options: OutputOptions) =>
      run((store) => {
        const result = readTaskItems(store, ref);
        if (options.json) output(result);
        else
          for (const item of result.items)
            console.log(`${item.id}\t${item.status}\t${item.title}`);
      }),
    );
}
