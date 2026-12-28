import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parse, stringify } from "yaml";
import { z } from "zod";
import { findCodeRoot } from "../../templates/shared-hooks/external-store.js";
import { writeFileAtomic } from "../../utils/atomic-write.js";
import {
  readExternalStore,
  resolveWorkflowDir,
} from "../../utils/external-store.js";
import { withStorageMigrationLock } from "../../utils/storage-migration-lock.js";
import { commitStorageFiles } from "../../utils/storage-update.js";
import { withLock } from "../channel/store/lock.js";

const idPattern = /^[a-f0-9-]{16,64}$/;
const MAX_FILE_BYTES = 48_000;
const MAX_INDEX_BYTES = 1_000_000;
const MAX_CONTEXT_BYTES = 2048;
const MAX_CONTEXT_ENTRIES = 10;
const MAX_CONTEXT_INDEX_BYTES = 16_384;
const INDEX_FILE = "MEMORY.md";
const memoryPath = /^(?:MEMORY\.md|memory\/[a-f0-9-]{16,64}\.md)$/;
const pendingCommitSchema = z.record(
  z.string().regex(memoryPath),
  z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .nullable(),
);
const START = "<!-- trellis-memory:index -->";
const END = "<!-- /trellis-memory:index -->";
const INDEX_BLOCK =
  /<!-- trellis-memory:index -->\n<!-- sha256: ([a-f0-9]+) -->\n([\s\S]*?)<!-- \/trellis-memory:index -->/;

export const candidateSchema = z
  .object({
    kind: z.enum(["fix", "discovery", "decision"]).optional(),
    title: z.string().trim().min(1).max(120),
    summary: z.string().trim().min(1).max(240),
    body: z.string().trim().min(1).max(1800),
    evidence: z.array(z.number().int().nonnegative()).min(1).max(12),
  })
  .strict();
export type Candidate = z.infer<typeof candidateSchema>;

export const settingsSchema = z.object({
  provider: z.enum(["openai-compatible", "anthropic"]),
  endpoint: z.string().url(),
  model: z.string().trim().min(1).max(200),
  apiKeyEnv: z
    .string()
    .regex(/^[A-Z][A-Z0-9_]*$/)
    .optional(),
  auto: z.boolean(),
  autoPublish: z.boolean().optional(),
});
export type MemorySettings = z.infer<typeof settingsSchema>;
export const memoryHosts = [
  "claude",
  "codex",
  "opencode",
  "pi",
  "pi-desktop",
] as const;
export type MemoryHost = (typeof memoryHosts)[number];
const piProfileSchema = z
  .object({
    provider: z.literal("pi"),
    model: z.string().trim().min(1).max(200),
    auto: z.boolean(),
    autoPublish: z.boolean().optional(),
  })
  .strict();
const profileSchema = z.union([
  settingsSchema,
  piProfileSchema,
  piProfileSchema.extend({
    provider: z.literal("pi-desktop"),
    model: z
      .string()
      .max(250)
      .regex(/^[^/\s]+\/\S+$/),
  }),
]);
export type ModelProfile = z.infer<typeof profileSchema>;
export type ModelScope = "root" | "project";
const modelsSchema = z
  .object({
    enabled: z.boolean().optional(),
    paused: z.boolean().optional(),
    models: z
      .partialRecord(z.enum(["default", ...memoryHosts]), profileSchema)
      .default({}),
  })
  .strict();
const grantsSchema = z.object({ grants: z.record(z.string(), z.string()) });
const memoryLanguage = z.enum(["auto", "en", "zh-CN"]);
const projectConfig = z.object({
  memory: z.object({ language: memoryLanguage.optional() }).optional(),
});
export type MemoryLanguage = z.infer<typeof memoryLanguage>;

const entrySchema = z.object({
  id: z.string().regex(idPattern),
  status: z.enum(["published", "archived", "forgotten"]),
  title: z.string().max(120),
  summary: z.string().max(240),
  pinned: z.boolean(),
  source: z.string().optional(),
  digest: z.string(),
  updated: z.string(),
});
export type Entry = z.infer<typeof entrySchema> & { body: string };

const checkpointSchema = z.object({
  id: z.string().regex(idPattern),
  source: z.string(),
  start: z.number().int().nonnegative(),
  end: z.number().int().nonnegative(),
  prefix: z.string(),
  status: z.enum(["claimed", "completed", "failed"]),
  created: z.string(),
  model: z.string(),
  servedModel: z.string().optional(),
  failure: z.enum(["provider-error", "invalid-response"]).optional(),
  failureDetail: z
    .enum([
      "empty-output",
      "output-limit",
      "invalid-json",
      "invalid-schema",
      "invalid-language",
    ])
    .optional(),
  usage: z
    .object({ input: z.number().optional(), output: z.number().optional() })
    .optional(),
  candidates: z.array(candidateSchema).max(3),
  publishAutomatically: z.boolean().optional(),
  review: z.enum(["published", "rejected"]).optional(),
});
export type Checkpoint = z.infer<typeof checkpointSchema>;

export function digest(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

export function truncateBytes(value: string, max: number): string {
  const buffer = Buffer.from(value);
  if (buffer.length <= max) return value;
  let end = max;
  while (((buffer[end] ?? 0) & 0xc0) === 0x80) end--;
  return buffer.subarray(0, end).toString("utf8");
}

export function redact(value: string): string {
  return value
    .replace(/<private\b[^>]*>[\s\S]*?(?:<\/private\s*>|$)/gi, "[redacted]")
    .replace(/<trellis-memory\b[^>]*>[\s\S]*?(?:<\/trellis-memory\s*>|$)/g, "")
    .replace(
      /-----BEGIN [^-\n]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-\n]*PRIVATE KEY-----|$)/g,
      "[redacted]",
    )
    .replace(
      /\b(?:sk-[\w-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[\w_]{24,})\b/g,
      "[redacted]",
    )
    .replace(
      /\b((?:[\w-]*api[_-]?key|authorization|password|[\w-]*secret|access[_-]?token)["']?\s*[:=]\s*)(?:Bearer\s+)?(?:"[^"\n]*"|'[^'\n]*'|[^\s,;]+)/gi,
      "$1[redacted]",
    );
}

function inline(value: string): string {
  return value
    .replace(/[\r\n\t]+/g, " ")
    .replaceAll("<", "‹")
    .replaceAll(">", "›")
    .trim();
}

function readFile(
  file: string,
  max = MAX_FILE_BYTES,
  prefix = false,
): string | undefined {
  let stat: fs.Stats;
  try {
    stat = fs.lstatSync(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
  if (!stat.isFile() || (!prefix && stat.size > max))
    throw new Error("Unsupported memory file");
  if (!prefix) return fs.readFileSync(file, "utf8");
  const fd = fs.openSync(file, "r");
  try {
    const bytes = Buffer.alloc(Math.min(stat.size, max));
    return bytes
      .subarray(0, fs.readSync(fd, bytes, 0, bytes.length, 0))
      .toString("utf8");
  } finally {
    fs.closeSync(fd);
  }
}

function readDocument<T>(
  file: string,
  schema: z.ZodType<T>,
): (T & { body: string }) | undefined {
  const text = readFile(file);
  if (text === undefined) return undefined;
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/.exec(text);
  if (!match) throw new Error("Invalid memory Markdown front matter");
  const data = schema.parse(parse(match[1] ?? "", { maxAliasCount: 0 }));
  return { ...data, body: (match[2] ?? "").trim() };
}

function writeDocument(file: string, data: object, body: string): void {
  const text = `---\n${stringify(data)}---\n\n${body.trim()}\n`;
  if (Buffer.byteLength(text) > MAX_FILE_BYTES)
    throw new Error("Memory document exceeds its size limit");
  writeFileAtomic(file, text);
}

function directory(parent: string, name: string, create: boolean): string {
  const dir = path.join(parent, name);
  if (create) {
    try {
      fs.mkdirSync(dir, { mode: 0o700 });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
  }
  try {
    if (!fs.lstatSync(dir).isDirectory())
      throw new Error("Memory path must be a real directory");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  return dir;
}

function documentPath(dir: string, id: string): string {
  if (!idPattern.test(id)) throw new Error("Invalid memory ID");
  return path.join(dir, `${id}.md`);
}

function documentIds(dir: string): string[] {
  try {
    return fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith(".md"))
      .map((entry) => entry.name.slice(0, -3))
      .filter((id) => idPattern.test(id));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

export class MemoryStore {
  readonly codeRoot: string;
  readonly root: string;
  readonly wikiRoot?: string;

  constructor(cwd: string) {
    const root = findCodeRoot(cwd);
    if (!root) throw new Error("Run this command in a Trellis project");
    // Session-reader layouts (notably Pi) encode the checkout spelling.
    this.codeRoot = root;
    const external = readExternalStore(root);
    this.wikiRoot = external?.storageRoot;
    const workflow = external?.projectDir ?? resolveWorkflowDir(root);
    if (!fs.lstatSync(workflow).isDirectory())
      throw new Error("Memory requires a verified project wiki directory");
    this.root = fs.realpathSync(workflow);
  }

  language(): MemoryLanguage {
    const text = readFile(path.join(this.root, "config.yaml"), MAX_INDEX_BYTES);
    if (text === undefined) return "auto";
    const settings = projectConfig.parse(
      parse(text, { maxAliasCount: 0 }) ?? {},
    );
    return settings.memory?.language ?? "auto";
  }

  private entriesDir(create = false): string {
    return directory(this.root, "memory", create);
  }

  private runtimeDir(create = false): string {
    return directory(
      directory(this.root, ".runtime", create),
      "memory",
      create,
    );
  }

  private checkpointsDir(create = false): string {
    return directory(this.runtimeDir(create), "checkpoints", create);
  }

  private settingsFile(create = false): string {
    const dir = directory(os.homedir(), ".trellis-memory", create);
    return path.join(dir, `${digest(this.root)}.md`);
  }

  settings(): MemorySettings | undefined {
    const document = readDocument(this.settingsFile(), settingsSchema);
    if (!document) return undefined;
    const { body: _body, ...settings } = document;
    return settings;
  }

  async configure(value: MemorySettings): Promise<void> {
    const settings = settingsSchema.parse(value);
    await this.transaction(() => {
      writeDocument(
        this.settingsFile(true),
        settings,
        "# Trellis memory model settings",
      );
    });
  }

  modelFile(scope: ModelScope): string {
    return path.join(
      scope === "root" ? (this.wikiRoot ?? this.root) : this.root,
      "memory-models.yaml",
    );
  }

  private modelDocument(scope: ModelScope): z.infer<typeof modelsSchema> {
    const file = this.modelFile(scope);
    const text = readFile(file);
    if (text !== undefined)
      return modelsSchema.parse(parse(text, { maxAliasCount: 0 }));
    const legacy = readDocument(
      path.join(path.dirname(file), "memory-models.md"),
      modelsSchema,
    );
    if (!legacy) return { models: {} };
    const { body: _body, ...settings } = legacy;
    return settings;
  }

  private writeModelDocument(
    scope: ModelScope,
    value: z.infer<typeof modelsSchema>,
  ): void {
    const text = stringify(modelsSchema.parse(value));
    if (Buffer.byteLength(text) > MAX_FILE_BYTES)
      throw new Error("Memory model configuration exceeds its size limit");
    writeFileAtomic(this.modelFile(scope), text);
  }

  private grantFile(create = false): string {
    const dir = directory(os.homedir(), ".trellis-memory", create);
    return path.join(dir, `${digest(this.wikiRoot ?? this.root)}-grants.md`);
  }

  private grantKey(scope: ModelScope, host: MemoryHost | "default"): string {
    // Keep existing grants bound to the same Wiki directory and host across the format change.
    return `${path.join(path.dirname(this.modelFile(scope)), "memory-models.md")}:${host}`;
  }

  desktopModel(
    models: readonly { key: string; providerName: string; modelId: string }[],
  ): ReturnType<MemoryStore["model"]> {
    const own = this.model("pi-desktop");
    if (own.profile) return own;
    const pi = this.model("pi");
    if (!pi.authorized || pi.profile?.provider !== "pi") return own;
    const matches = models.filter(
      (model) => model.providerName + "/" + model.modelId === pi.profile?.model,
    );
    if (matches.length !== 1) return own;
    return {
      ...pi,
      profile: {
        ...pi.profile,
        provider: "pi-desktop" as const,
        model: matches[0].key,
      },
    };
  }

  model(host?: MemoryHost): {
    profile?: ModelProfile;
    scope?: ModelScope | "legacy";
    authorized: boolean;
    paused: boolean;
  } {
    const project = this.modelDocument("project");
    const paused = Boolean(project.paused);
    const scopes: ModelScope[] = this.wikiRoot
      ? ["project", "root"]
      : ["project"];
    for (const scope of scopes) {
      const models =
        scope === "project" ? project.models : this.modelDocument(scope).models;
      const key = host && models[host] ? host : "default";
      const profile = models[key];
      if (!profile) continue;
      const grants = readDocument(this.grantFile(), grantsSchema)?.grants;
      return {
        profile,
        scope,
        paused,
        authorized:
          grants?.[this.grantKey(scope, key)] === profileFingerprint(profile),
      };
    }
    const profile = this.settings();
    return {
      profile,
      scope: profile ? "legacy" : undefined,
      paused,
      authorized: Boolean(profile),
    };
  }

  async saveModel(
    scope: ModelScope,
    host: MemoryHost | "default",
    value: ModelProfile,
  ): Promise<void> {
    scope = this.wikiRoot ? scope : "project";
    const profile = profileSchema.parse(value);
    if (!("endpoint" in profile) && host !== profile.provider)
      throw new Error("Hosted models require the matching host profile");
    const dir = directory(
      directory(this.wikiRoot ?? this.root, ".runtime", true),
      "memory",
      true,
    );
    await withLock(path.join(dir, "models.lock"), () => {
      const document = this.modelDocument(scope);
      document.models[host] = profile;
      const file = this.grantFile(true);
      const grants = readDocument(file, grantsSchema)?.grants ?? {};
      grants[this.grantKey(scope, host)] = profileFingerprint(profile);
      // Publish authorization first. A partial update can only leave the previous profile disabled.
      writeDocument(
        file,
        { grants },
        "# Local authorizations for Trellis memory models",
      );
      this.writeModelDocument(scope, document);
    });
  }

  enabled(): boolean {
    return this.modelDocument("root").enabled !== false;
  }

  async setEnabled(enabled: boolean): Promise<void> {
    await this.setModelFlags("root", { enabled });
  }

  async setPaused(paused: boolean): Promise<void> {
    await this.setModelFlags("project", { paused });
  }

  private async setModelFlags(
    scope: ModelScope,
    flags: { enabled?: boolean; paused?: boolean },
  ): Promise<void> {
    const dir = directory(
      directory(this.wikiRoot ?? this.root, ".runtime", true),
      "memory",
      true,
    );
    await withLock(path.join(dir, "models.lock"), () => {
      const document = this.modelDocument(scope);
      this.writeModelDocument(scope, { ...document, ...flags });
    });
  }

  async transaction<T>(fn: () => T | Promise<T>): Promise<T> {
    return withLock(path.join(this.runtimeDir(true), "write.lock"), fn);
  }

  private commitReceipt(): string {
    return path.join(this.runtimeDir(), "pending-commit.json");
  }

  pendingCommit(): boolean {
    return fs.existsSync(this.commitReceipt());
  }

  private gitSnapshot(name: string): string | null {
    if (name !== INDEX_FILE) directory(this.root, "memory", false);
    const text = readFile(
      path.join(this.root, name),
      name === INDEX_FILE ? MAX_INDEX_BYTES : MAX_FILE_BYTES,
    );
    if (text === undefined) return null;
    if (redact(text) !== text)
      throw new Error(
        `Review private or sensitive content in ${name} before committing`,
      );
    return digest(text);
  }

  private async commitChanges(
    names: string[],
    explicit = false,
  ): Promise<boolean> {
    const storage = this.wikiRoot;
    if (!storage || !fs.existsSync(path.join(storage, ".git"))) {
      if (explicit)
        throw new Error(
          "Memory commit requires an external Wiki Git repository",
        );
      return false;
    }
    const receipt = this.commitReceipt();
    try {
      const prior = readFile(receipt, MAX_INDEX_BYTES);
      const pending = pendingCommitSchema.parse(
        prior === undefined ? {} : JSON.parse(prior),
      );
      for (const name of names) pending[name] = this.gitSnapshot(name);
      const files = Object.entries(pending);
      if (!files.length) return false;
      if (names.length)
        writeFileAtomic(
          receipt,
          JSON.stringify(pendingCommitSchema.parse(pending)),
        );
      return await withStorageMigrationLock(
        this.codeRoot,
        storage,
        this.root,
        async () => {
          const actual = execFileSync("git", ["rev-parse", "--show-toplevel"], {
            cwd: storage,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 5000,
          }).trim();
          if (fs.realpathSync(actual) !== fs.realpathSync(storage))
            throw new Error("The Git repository does not match the bound Wiki");
          for (const [name, expected] of files) {
            if (this.gitSnapshot(name) !== expected)
              throw new Error(
                `Memory changed after publication: ${name}. Review it and run trellis memory commit`,
              );
          }
          const prefix = path.basename(this.root);
          const paths = files.map(([name]) => `${prefix}/${name}`);
          const specs = paths.map((name) => `:(literal)${name}`);
          const gitDiff = (...args: string[]): string[] =>
            execFileSync(
              "git",
              ["diff", ...args, "--name-only", "-z", "--", ...specs],
              {
                cwd: storage,
                encoding: "utf8",
                stdio: "pipe",
                timeout: 5000,
              },
            )
              .split("\0")
              .filter(Boolean);
          const staged = new Set(gitDiff("--cached"));
          if (staged.size && gitDiff().some((name) => staged.has(name)))
            throw new Error(
              "A memory file has separate staged and working-tree changes. Reconcile those changes before committing",
            );
          const committed = commitStorageFiles(
            storage,
            paths,
            `chore(${prefix}): update project memory`,
            "run trellis memory commit",
          );
          fs.unlinkSync(receipt);
          return committed;
        },
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (explicit)
        throw new Error(`Memory commit failed: ${message}`, { cause: error });
      process.stderr.write(
        `Trellis memory could not commit Wiki changes: ${message}\n`,
      );
      return false;
    }
  }

  async retryCommit(): Promise<void> {
    if (process.env.TRELLIS_READ_ONLY === "1") return;
    if (this.pendingCommit())
      await this.transaction(() => this.commitChanges([]));
  }

  async commit(): Promise<boolean> {
    return this.transaction(async () => {
      const entries = this.entries();
      const names = entries.map(({ id }) => `memory/${id}.md`);
      if (
        entries.length ||
        readFile(path.join(this.root, INDEX_FILE), MAX_INDEX_BYTES) !==
          undefined
      ) {
        this.refreshIndex();
        names.push(INDEX_FILE);
      }
      return this.commitChanges(names, true);
    });
  }

  entry(id: string): Entry | undefined {
    const entry = readDocument(
      documentPath(this.entriesDir(), id),
      entrySchema,
    );
    if (entry && entry.id !== id)
      throw new Error("Memory ID does not match its file");
    return entry;
  }

  entries(): Entry[] {
    return documentIds(this.entriesDir()).flatMap((id) => {
      const entry = this.entry(id);
      return entry ? [entry] : [];
    });
  }

  search(query: string): Entry[] {
    const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
    return this.entries()
      .filter((entry) => {
        if (entry.status !== "published") return false;
        const content =
          `${entry.title}\n${entry.summary}\n${entry.body}`.toLowerCase();
        return terms.every((term) => content.includes(term));
      })
      .sort((a, b) => b.updated.localeCompare(a.updated));
  }

  context(): string {
    if (!this.enabled()) return "";
    const index = path.join(this.root, "MEMORY.md");
    const prefix = readFile(index, MAX_CONTEXT_INDEX_BYTES, true);
    if (prefix === undefined) return "";
    const indexPath = index
      .replaceAll("&", "&amp;")
      .replaceAll('"', "&quot;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll("\t", "&#9;")
      .replaceAll("\n", "&#10;")
      .replaceAll("\r", "&#13;");
    const end = "\n</trellis-memory>";
    let context = `<trellis-memory path="${indexPath}">\nThis preview contains up to ${MAX_CONTEXT_ENTRIES} entries. Before answering about prior work or investigating a recurring project issue, search the full project memory with \`trellis memory search --text -- "keywords"\` or read the index at \`path\`. Open relevant notes with \`trellis memory show ID\` or follow their links to verify the evidence. Follow the current project spec.`;
    let remaining = MAX_CONTEXT_BYTES - Buffer.byteLength(context + end);
    if (remaining < 0) return "";
    const managed = prefix.split(START)[1]?.split(END)[0] ?? "";
    const ids = [...managed.matchAll(/\]\(memory\/([a-f0-9-]+)\.md\)/g)].slice(
      0,
      MAX_CONTEXT_ENTRIES,
    );
    const previews: { label: string; summary: string }[] = [];
    for (const [, id] of ids) {
      if (!id || !idPattern.test(id)) continue;
      const entry = this.entry(id);
      if (entry?.status !== "published") continue;
      const label = `\n- ${entry.id}: `;
      const size = Buffer.byteLength(label);
      if (size > remaining) break;
      remaining -= size;
      previews.push({ label, summary: inline(entry.summary || entry.title) });
    }
    // Reserve every preview's ID before distributing the remaining summary bytes.
    for (const [i, { label, summary }] of previews.entries()) {
      const budget = Math.floor(remaining / (previews.length - i));
      const preview =
        Buffer.byteLength(summary) > budget && budget >= 4
          ? `${truncateBytes(summary, budget - 3).trimEnd()}…`
          : truncateBytes(summary, budget);
      context += label + preview;
      remaining -= Buffer.byteLength(preview);
    }
    return context + end;
  }

  checkpoint(id: string): Checkpoint | undefined {
    const entry = readDocument(
      documentPath(this.checkpointsDir(), id),
      checkpointSchema,
    );
    if (!entry) return undefined;
    const { body: _body, ...checkpoint } = entry;
    if (checkpoint.id !== id)
      throw new Error("Checkpoint ID does not match its file");
    return checkpoint;
  }

  checkpoints(): Checkpoint[] {
    return documentIds(this.checkpointsDir()).flatMap((id) => {
      const checkpoint = this.checkpoint(id);
      return checkpoint ? [checkpoint] : [];
    });
  }

  saveCheckpoint(value: Checkpoint): void {
    writeDocument(
      documentPath(this.checkpointsDir(true), value.id),
      value,
      "# Trellis memory checkpoint",
    );
  }

  private saveEntry(entry: Entry): void {
    const { body, ...metadata } = entry;
    writeDocument(
      documentPath(this.entriesDir(true), entry.id),
      metadata,
      body,
    );
  }

  async remember(title: string, body: string): Promise<Entry> {
    return this.transaction(async () => {
      title = inline(redact(title));
      body = redact(body).trim();
      if (!title || title.length > 120 || !body)
        throw new Error(
          "Provide a title up to 120 characters and nonempty content",
        );
      const fingerprint = digest(body.toLowerCase().replace(/\s+/g, " "));
      const previous = this.entries().find(
        (entry) => entry.digest === fingerprint && entry.status === "published",
      );
      if (previous) {
        await this.commitChanges([]);
        return previous;
      }
      const entry: Entry = {
        id: randomUUID(),
        status: "published",
        title,
        summary: inline(body).slice(0, 120),
        body,
        digest: fingerprint,
        pinned: false,
        updated: new Date().toISOString(),
      };
      this.saveEntry(entry);
      this.refreshIndex();
      await this.commitChanges([INDEX_FILE, `memory/${entry.id}.md`]);
      return entry;
    });
  }

  async change(
    id: string,
    change: { body?: string; pinned?: boolean; status?: "archived" },
  ): Promise<void> {
    await this.transaction(async () => {
      const entry = this.entry(id);
      if (!entry || entry.status === "forgotten")
        throw new Error("Memory entry not found");
      if (change.body !== undefined) {
        change.body = redact(change.body).trim();
        if (!change.body) throw new Error("Provide nonempty content");
      }
      if (
        Object.entries(change).every(
          ([field, value]) => entry[field as keyof typeof change] === value,
        )
      ) {
        await this.commitChanges([]);
        return;
      }
      if (change.body !== undefined)
        entry.summary = inline(change.body).slice(0, 120);
      Object.assign(entry, change, { updated: new Date().toISOString() });
      this.saveEntry(entry);
      this.refreshIndex();
      await this.commitChanges([INDEX_FILE, `memory/${id}.md`]);
    });
  }

  async forget(id: string): Promise<void> {
    await this.transaction(async () => {
      const entry = this.entry(id);
      if (!entry) throw new Error("Memory entry not found");
      if (entry.status === "forgotten") {
        await this.commitChanges([]);
        return;
      }
      this.saveEntry({
        ...entry,
        status: "forgotten",
        title: "",
        summary: "",
        pinned: false,
        body: "",
      });
      for (const checkpoint of this.checkpoints()) {
        if (!checkpoint.candidates.length) continue;
        const retained = checkpoint.candidates.filter(
          (candidate, i) =>
            candidateId(checkpoint.id, i) !== id &&
            digest(candidate.body.toLowerCase().replace(/\s+/g, " ")) !==
              entry.digest,
        );
        // Keep slots stable for candidates from the same checkpoint.
        if (retained.length !== checkpoint.candidates.length) {
          this.saveCheckpoint({
            ...checkpoint,
            candidates: [],
            review: checkpoint.review ?? "rejected",
          });
        }
      }
      this.refreshIndex();
      await this.commitChanges([INDEX_FILE, `memory/${id}.md`]);
    });
  }

  async review(id: string, approve: boolean): Promise<string[]> {
    return this.transaction(async () => {
      const item = this.checkpoint(id);
      if (item?.status !== "completed")
        throw new Error("Completed checkpoint not found");
      if (item.review) {
        await this.commitChanges([]);
        return [];
      }
      const published: string[] = [];
      const changed: string[] = [];
      if (approve) {
        const entries = this.entries();
        const byId = new Map(entries.map((entry) => [entry.id, entry.status]));
        const fingerprints = new Set(entries.map((entry) => entry.digest));
        const source = `${item.source}#${item.start}-${item.end}`;
        const forgotten = entries.some(
          (entry) => entry.status === "forgotten" && entry.source === source,
        );
        for (const [i, candidate] of item.candidates.entries()) {
          const articleId = candidateId(id, i);
          if (byId.get(articleId) === "published") changed.push(articleId);
          const fingerprint = digest(
            candidate.body.toLowerCase().replace(/\s+/g, " "),
          );
          if (byId.has(articleId) || fingerprints.has(fingerprint) || forgotten)
            continue;
          this.saveEntry({
            id: articleId,
            status: "published",
            pinned: false,
            title: inline(candidate.title),
            summary: inline(candidate.summary),
            body: candidate.body,
            source,
            digest: fingerprint,
            updated: new Date().toISOString(),
          });
          fingerprints.add(fingerprint);
          published.push(articleId);
          changed.push(articleId);
        }
        // Keep the checkpoint retryable until its index is also durable.
        if (changed.length) this.refreshIndex();
      }
      this.saveCheckpoint({
        ...item,
        review: approve ? "published" : "rejected",
        candidates: approve ? item.candidates : [],
      });
      await this.commitChanges(
        changed.length
          ? [INDEX_FILE, ...changed.map((id) => `memory/${id}.md`)]
          : [],
      );
      return published;
    });
  }

  async reindex(): Promise<void> {
    await this.transaction(async () => {
      this.refreshIndex();
      await this.commitChanges([INDEX_FILE]);
    });
  }

  private refreshIndex(): void {
    const file = path.join(this.root, "MEMORY.md");
    const heading = this.language() === "zh-CN" ? "项目记忆" : "Project memory";
    const current = readFile(file, MAX_INDEX_BYTES) ?? `# ${heading}\n`;
    const match = INDEX_BLOCK.exec(current);
    if (
      current.includes(START) &&
      (!match?.[1] || digest(match[2] ?? "") !== match[1])
    ) {
      throw new Error(
        "MEMORY.md managed index has manual changes; move those notes outside the managed section",
      );
    }
    const listed = this.search("").sort(
      (a, b) => Number(b.pinned) - Number(a.pinned),
    );
    const rows = listed
      .map((entry) => {
        const label = entry.title.replace(/[\]\\[]/g, "");
        const summary = inline(entry.summary).replace(/[\\`*_[\]]/g, "\\$&");
        return `- [${label}](memory/${entry.id}.md)${summary ? ` · ${summary}` : ""}\n`;
      })
      .join("");
    const block = `${START}\n<!-- sha256: ${digest(rows)} -->\n${rows}${END}`;
    const output = match
      ? current.replace(INDEX_BLOCK, () => block)
      : `${current.trimEnd()}\n\n${block}\n`;
    if (Buffer.byteLength(output) > MAX_INDEX_BYTES)
      throw new Error("MEMORY.md exceeds its size limit; use memory search");
    if (output !== current) writeFileAtomic(file, output);
  }
}

function profileFingerprint(profile: ModelProfile): string {
  // Harmless changes to model choice or auto flags do not change the authorized data route.
  return digest(
    !("endpoint" in profile)
      ? `${profile.provider}:${profile.model}`
      : JSON.stringify([
          profile.provider,
          profile.endpoint,
          profile.apiKeyEnv ?? null,
        ]),
  );
}

function candidateId(checkpointId: string, index: number): string {
  return digest(`${checkpointId}:${index}`).slice(0, 32);
}
