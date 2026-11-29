/**
 * File-based advisory lock primitive.
 *
 * Publishes an initialized owner record using an exclusive hard link.
 * The lock and temporary record live on the same local filesystem.
 *
 * Each lockfile stores the holder's pid for forensic + stale-lock recovery.
 * If a lock file exists but the owning pid is no longer alive, the next
 * `acquireLock` will steal it (log a warning).
 *
 * Usage:
 *   await withLock(lockPath, async () => { ... critical section ... });
 */

import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const DEFAULT_RETRY_INTERVAL_MS = 25;
const DEFAULT_MAX_WAIT_MS = 5000;

interface AcquireOptions {
  retryIntervalMs?: number;
  maxWaitMs?: number;
}

export async function acquireLock(
  lockFile: string,
  opts: AcquireOptions = {},
): Promise<void> {
  const interval = opts.retryIntervalMs ?? DEFAULT_RETRY_INTERVAL_MS;
  const deadline = Date.now() + (opts.maxWaitMs ?? DEFAULT_MAX_WAIT_MS);

  fs.mkdirSync(path.dirname(lockFile), { recursive: true });
  const ownerFile = `${lockFile}.${randomUUID()}.tmp`;
  try {
    // Publish the PID and lock together so a contender sees a live owner.
    fs.writeFileSync(ownerFile, String(process.pid), { flag: "wx" });
    while (true) {
      try {
        fs.linkSync(ownerFile, lockFile);
        return;
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
      }

      if (checkAndStealStale(lockFile)) continue;
      if (Date.now() >= deadline) {
        throw new Error(
          `Failed to acquire lock ${lockFile} within ${opts.maxWaitMs ?? DEFAULT_MAX_WAIT_MS}ms`,
        );
      }
      await sleep(interval);
    }
  } finally {
    try {
      fs.rmSync(ownerFile, { force: true });
    } catch {
      // Cleanup must not mask the acquisition result.
    }
  }
}

export function releaseLock(lockFile: string): void {
  try {
    // Defense in depth: only unlink if the file still belongs to us. A
    // concurrent steal would have re-created the file with another pid.
    const content = fs.readFileSync(lockFile, "utf-8").trim();
    if (content === String(process.pid)) {
      fs.unlinkSync(lockFile);
    }
  } catch {
    // already gone, fine
  }
}

export async function withLock<T>(
  lockFile: string,
  fn: () => Promise<T> | T,
  opts?: AcquireOptions,
): Promise<T> {
  await acquireLock(lockFile, opts);
  try {
    return await fn();
  } finally {
    releaseLock(lockFile);
  }
}

function checkAndStealStale(lockFile: string): boolean {
  let holderPid = 0;
  let previous: fs.Stats;
  try {
    previous = fs.lstatSync(lockFile);
    holderPid = Number(fs.readFileSync(lockFile, "utf-8").trim());
  } catch {
    // Lock vanished while we checked — let outer loop retry openSync.
    return false;
  }
  if (
    !Number.isSafeInteger(holderPid) ||
    holderPid <= 0 ||
    !pidAlive(holderPid)
  ) {
    try {
      const current = fs.lstatSync(lockFile);
      if (current.dev !== previous.dev || current.ino !== previous.ino)
        return false;
      fs.unlinkSync(lockFile);
      process.stderr.write(
        `[trellis lock] stale lock from dead pid ${holderPid} stolen at ${lockFile}\n`,
      );
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
