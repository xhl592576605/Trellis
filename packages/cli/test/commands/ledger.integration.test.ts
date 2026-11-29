import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { Command } from "commander";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { registerLedgerCommand } from "../../src/commands/ledger/index.js";

interface Item {
  id: string;
  title: string;
  kind: string;
  status: string;
  createdAt: string;
  updatedAt: string;
  archivedOn: string | null;
}

function externalProject(
  root: string,
  name: string,
): { code: string; wiki: string } {
  const code = path.join(root, `code-${name}`);
  const storage = path.join(root, "wiki");
  const wiki = path.join(storage, name);
  fs.mkdirSync(code, { recursive: true });
  fs.mkdirSync(wiki, { recursive: true });
  fs.writeFileSync(
    path.join(code, ".treills.conf.json"),
    JSON.stringify({ storage, project: name }),
  );
  fs.writeFileSync(
    path.join(wiki, "project.json"),
    JSON.stringify({ name, codeRoot: code }),
  );
  return { code, wiki };
}

function jsonFrom<T>(value: string): T {
  return JSON.parse(value) as T;
}

describe("trellis ledger", () => {
  let root: string;
  let code: string;
  let wiki: string;
  let exitCode: typeof process.exitCode;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "trellis-ledger-"));
    ({ code, wiki } = externalProject(root, "test"));
    exitCode = process.exitCode;
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });

  afterEach(() => {
    process.exitCode = exitCode;
    vi.restoreAllMocks();
    fs.rmSync(root, { recursive: true, force: true });
  });

  async function run(
    args: string[],
    cwd = code,
  ): Promise<{ out: string; error: string; status: typeof process.exitCode }> {
    const log = vi.mocked(console.log);
    const error = vi.mocked(console.error);
    log.mockClear();
    error.mockClear();
    process.exitCode = undefined;
    const program = new Command().exitOverride();
    registerLedgerCommand(program, cwd);
    await program.parseAsync(["ledger", ...args], { from: "user" });
    return {
      out: log.mock.calls.map((call) => call.join(" ")).join("\n"),
      error: error.mock.calls.map((call) => call.join(" ")).join("\n"),
      status: process.exitCode,
    };
  }

  async function add(title: string, kind = "bug"): Promise<Item> {
    const result = await run([
      "add",
      "--kind",
      kind,
      "--title",
      title,
      "--json",
    ]);
    expect(result.error).toBe("");
    return jsonFrom<Item[]>(result.out)[0];
  }

  async function list(
    args: string[] = [],
    cwd = code,
  ): Promise<{ items: Item[]; total: number }> {
    return jsonFrom((await run(["list", "--json", ...args], cwd)).out);
  }

  it("separates states, preserves item bytes on moves, and isolates external projects without a browse link", async () => {
    const bug = await add("Fix filtering");
    const requirement = await add("Export results", "requirement");
    const inProgress = path.join(
      wiki,
      "ledger",
      "in-progress",
      `${bug.id}.json`,
    );
    const pending = path.join(wiki, "ledger", "pending", `${bug.id}.json`);
    const edited = jsonFrom<Item>(
      (await run(["edit", bug.id, "--notes", "Reproduced", "--json"])).out,
    );
    const raw = fs.readFileSync(pending, "utf8");
    expect(raw).not.toContain('"status"');
    expect(raw).toContain('"notes": "Reproduced"');

    expect((await run(["start", bug.id])).status).toBeUndefined();
    expect(fs.existsSync(pending)).toBe(false);
    expect(fs.readFileSync(inProgress, "utf8")).toBe(raw);
    expect((await list(["--status", "in-progress"])).items).toMatchObject([
      { id: bug.id, updatedAt: edited.updatedAt },
    ]);
    await run(["requeue", bug.id]);
    expect(
      await list(["--status", "pending", "--limit", "1", "--offset", "1"]),
    ).toMatchObject({
      total: 2,
      items: [expect.objectContaining({ status: "pending" })],
    });

    const today = new Date().toISOString().slice(0, 10);
    const moved = await run(["archive", bug.id, "missing", "--json"]);
    expect(moved.status).toBe(1);
    expect(jsonFrom(moved.out)).toMatchObject([
      { id: bug.id, status: "archived", archivedOn: today },
      { id: "missing", error: expect.any(String) },
    ]);
    expect(
      fs.readFileSync(
        path.join(wiki, "ledger", "archive", today, `${bug.id}.json`),
        "utf8",
      ),
    ).toBe(raw);
    expect((await list()).items.map((item) => item.id)).toEqual([
      requirement.id,
    ]);
    expect(
      (
        await list([
          "--status",
          "archived",
          "--from",
          today,
          "--to",
          today,
          "--kind",
          "bug",
        ])
      ).items,
    ).toMatchObject([{ id: bug.id, status: "archived" }]);
    expect((await list([], externalProject(root, "other").code)).total).toBe(0);
    await run(["delete", requirement.id]);
    expect((await list()).total).toBe(0);
  });

  it("previews script output, passes arguments literally, and adds only selected candidates", async () => {
    const file = path.join(code, "fetch.mjs");
    fs.writeFileSync(
      file,
      `
      const [fixed, ...args] = process.argv.slice(2);
      if (args.includes("fail")) process.exit(7);
      if (args.includes("invalid")) process.stdout.write("bad JSON");
      else console.log(JSON.stringify([
        {kind: "bug", title: fixed + " " + args.join(" ")},
        {kind: "bug", title: "skip this item"}
      ]));
    `,
    );
    fs.writeFileSync(
      path.join(wiki, "config.yaml"),
      JSON.stringify({
        ledger: {
          fetch: { script: process.execPath, args: ["./fetch.mjs", "fixed"] },
        },
      }),
    );
    const nested = path.join(code, "subdir");
    fs.mkdirSync(nested);
    const result = await run(
      ["fetch", "--json", "--", "--assignee", "name with spaces", "$literal"],
      nested,
    );
    expect(result.error).toBe("");
    const candidates = jsonFrom<{ title: string }[]>(result.out);
    expect(candidates[0].title).toBe(
      "fixed --assignee name with spaces $literal",
    );
    expect(fs.existsSync(path.join(wiki, "ledger"))).toBe(false);

    const selected = path.join(root, "selected.json");
    fs.writeFileSync(selected, JSON.stringify(candidates[0]));
    expect((await run(["add", "--file", selected])).status).toBeUndefined();
    expect((await run(["fetch", "--", "fail"])).error).toContain(
      "exited with 7",
    );
    expect((await run(["fetch", "--", "invalid"])).error).toContain(
      "Invalid JSON",
    );
    fs.writeFileSync(
      selected,
      JSON.stringify([candidates[1], { kind: "bad", title: "invalid" }]),
    );
    expect((await run(["add", "--file", selected])).status).toBe(1);
    expect((await list()).items.map((item) => item.title)).toEqual([
      candidates[0].title,
    ]);
  });

  it("reuses source identities across states and within a registration batch", async () => {
    const selected = path.join(root, "selected.json");
    const input = {
      kind: "bug",
      title: "Stale results",
      source: { name: "Tracker", externalId: "WEB-123" },
    };
    async function register(candidates: object[]) {
      fs.writeFileSync(selected, JSON.stringify(candidates));
      const result = await run(["add", "--file", selected, "--json"]);
      expect(result.status).toBeUndefined();
      return jsonFrom<(Item & { duplicate?: true })[]>(result.out);
    }

    const [first, repeated] = await register([input, input]);
    expect(repeated).toEqual({ ...first, duplicate: true });
    await run(["start", first.id]);
    const renamed = { ...input, title: "New title from tracker" };
    expect(await register([renamed])).toEqual([
      { ...first, status: "in-progress", duplicate: true },
    ]);
    await run(["archive", first.id]);
    const differentId = {
      ...input,
      source: { ...input.source, externalId: "WEB-124" },
    };
    const [archived, second] = await register([renamed, differentId]);
    expect(archived).toMatchObject({
      id: first.id,
      status: "archived",
      title: first.title,
      updatedAt: first.updatedAt,
      duplicate: true,
    });
    expect(second).toMatchObject({ title: first.title, status: "pending" });
    expect(second.id).not.toBe(first.id);
    expect((await list()).items.map((item) => item.id)).toEqual([second.id]);
    expect((await list(["--status", "archived"])).total).toBe(1);
  });

  it("matches manual registrations by kind and normalized title", async () => {
    const first = await add("Stale  results");
    const repeated = await add("stale results");
    expect(repeated).toEqual({ ...first, duplicate: true });
    const distinct = await add("Stale results", "requirement");
    expect(distinct.id).not.toBe(first.id);
    expect((await list()).total).toBe(2);
  });

  it("rejects duplicate files and keeps links after task rename and archive", async () => {
    const first = await add("First");
    const second = await add("Second");
    const scripts = path.join(wiki, "scripts");
    fs.cpSync(
      fileURLToPath(
        new URL("../../src/templates/trellis/scripts/", import.meta.url),
      ),
      scripts,
      { recursive: true },
    );
    const python = process.platform === "win32" ? "python" : "python3";
    const task = (...args: string[]): string =>
      execFileSync(python, [path.join(scripts, "task.py"), ...args], {
        cwd: code,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      }).trim();
    const created = task(
      "create",
      "Improve filtering",
      "--description",
      "Handle related defects",
      "--slug",
      "filtering",
      "--no-start",
      "--meta",
      "keep=data",
    );
    expect(
      (
        await run([
          "link",
          "--task",
          created,
          first.id,
          second.id,
          first.id,
          "--json",
        ])
      ).error,
    ).toBe("");
    const linked = jsonFrom<{ items: Item[] }>(
      (await run(["task-items", "filtering", "--json"])).out,
    );
    expect(linked.items).toMatchObject([
      { id: first.id, status: "pending" },
      { id: second.id, status: "pending" },
    ]);
    expect((await run(["delete", first.id])).error).toContain(
      "linked to a task",
    );

    const pending = path.join(wiki, "ledger", "pending", `${first.id}.json`);
    const misplaced = path.join(
      wiki,
      "ledger",
      "in-progress",
      `${first.id}.json`,
    );
    fs.mkdirSync(path.dirname(misplaced), { recursive: true });
    fs.copyFileSync(pending, misplaced);
    expect((await run(["list"])).error).toContain("Duplicate ledger item");
    expect(fs.existsSync(pending)).toBe(true);
    fs.unlinkSync(misplaced);

    task("rename", "filtering", "filter-correction");
    const archived = task(
      "archive",
      "filter-correction",
      "--no-commit",
      "--skip-branch-validation",
    );
    expect(
      jsonFrom((await run(["task-items", archived, "--json"])).out),
    ).toMatchObject({
      task: { path: archived, status: "completed" },
      items: [{ status: "pending" }, { status: "pending" }],
    });
    await run(["archive", first.id]);
    expect((await list()).items.map((item) => item.id)).toEqual([second.id]);
    expect(
      jsonFrom((await run(["show", first.id, "--json"])).out),
    ).toMatchObject({
      status: "archived",
      tasks: [{ path: archived, status: "completed" }],
    });
    const data = jsonFrom<{ meta: Record<string, unknown> }>(
      fs.readFileSync(
        path.join(wiki, archived.replace(/^\.trellis\//, ""), "task.json"),
        "utf8",
      ),
    );
    expect(data.meta).toEqual({
      keep: "data",
      ledger_item_ids: [first.id, second.id],
    });
  });
});
