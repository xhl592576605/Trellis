---
name: trellis-finish-work
description: "Wrap up the current session: verify quality and authorization before archiving and recording a journal. Use when done coding and ready to end the session."
---

Before executing Trellis commands, read .treills.conf.json in the current code checkout. Resolve storage/project (expanding ~) and use that project's real scripts and data paths. Keep command cwd in this checkout. The .trellis browse link is optional. If the locator changed since installation, resolve the current paths before using the examples below.


# Finish Work

Check the current task's changes and the user's authorization before committing. Commit only explicitly authorized paths and work. An implementation request alone does not authorize a code commit or push. If the user wants to commit manually, leave their changes intact and do not ask again.

Treat code commits, Wiki changes, archive and journal operations, and pushes as separate effects. Respect the applicable configuration and explicit limits. Do not force automatic commits past a user opt-out. If required work remains uncommitted or a required data operation failed, report the exact pending step and preserve recovery state. Never claim that wrap-up succeeded until the required operations are verified.

## Step 1: Survey current state

```bash
python3 /Users/xuhuale/.trellis-wiki/Trellis/scripts/get_context.py --mode record
```

Verify the active task, acceptance results, and the code and data working trees. Preserve unrelated changes. If delivery is pending, report what remains and keep the task recoverable. Do not stage or commit code here.

## Step 2: Confirm scope

Only process the requested task. Check the project auto-commit configuration and authorization separately for the archive and journal. Use --no-commit when a data write is authorized without a commit. Do not infer permission for other tasks or for pushing.

## Step 3: Archive only when authorized

```bash
python3 /Users/xuhuale/.trellis-wiki/Trellis/scripts/task.py archive <task-name> --no-commit
```

Omit --no-commit only when the corresponding data commit is authorized and enabled.

If a task was moved into `archive/` but its commit failed, the script persists a recovery state under the project's `.runtime/` and exits non-zero. Do NOT re-archive the task and do NOT hand-copy the directory back — the next `add_session.py` run in the same checkout/session (Step 4) retries exactly that commit. Other sessions' pending archives stay untouched. After a session change, explicitly name the archive being resumed with `--require-commit --recover-archive <task-name>` (repeatable); do not adopt every pending task.

## Step 4: Record the authorized journal

```bash
python3 /Users/xuhuale/.trellis-wiki/Trellis/scripts/add_session.py \
  --title "Session Title" \
  --commit "hash1,hash2" \
  --summary "Brief summary" \
  --no-commit
```

Use verified work hashes only. Omit --commit when no work commit exists. Omit --no-commit only for an authorized data commit. Use --require-commit solely for an explicit one-time override or authorized recovery. Preserve pending state and report failures.

If this session edited Trellis data files outside the task directory (e.g. `/Users/xuhuale/.trellis-wiki/Trellis/spec/...`), include each explicitly:

```bash
  --include-path /Users/xuhuale/.trellis-wiki/Trellis/spec/cli/backend/<file>.md
```

Never list files you did not edit this session — attribution comes from this explicit list, not from scanning for dirty files. Files inside the task directory need no flag; they are covered automatically.

Two repositories, two reports. When a root config is present, report separately:

- Code commits (Phase 3.4): hashes + subjects from the CODE repository.
- Data commits (Step 3 + Step 4): archive/journal commits in the STORAGE repository.

Report committed, intentionally uncommitted and failed operations separately.
