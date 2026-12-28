---
name: trellis-continue
description: "Resume work on the current task. Loads the workflow Phase Index, figures out which phase/step to pick up at, then pulls the step-level detail via get_context.py --mode phase. Use when coming back to an in-progress task and you need to know what to do next."
---

Before executing Trellis commands, read .treills.conf.json in the current code checkout. Resolve storage/project (expanding ~) and use that project's real scripts and data paths. Keep command cwd in this checkout. The .trellis browse link is optional. If the locator changed since installation, resolve the current paths before using the examples below.


# Continue Current Task

Use the current session context if it is available and current. Load missing or stale project state on demand. Resolve the active checkout and platform before loading step details. Resume only the verified task for this session. If no task is active, follow Request Triage.

Skipping the workflow reminder affects that reminder for this turn only. It does not change authorization, disable safety checks, grant write access or configure memory.

---

## Step 1: Load Current Context

```bash
python3 /Users/xuhuale/.trellis-wiki/Trellis/scripts/get_context.py
```

Confirms: current task, git state, recent commits.

## Step 2: Load the Phase Index

```bash
python3 /Users/xuhuale/.trellis-wiki/Trellis/scripts/get_context.py --mode phase
```

Shows the Phase Index (Plan / Execute / Finish) with routing + skill mapping.

## Step 3: Decide Where You Are

`get_context.py` shows the active task's `status` field. Route by `status` + artifact presence. This command replaces the user needing to remember the Trellis flow; it does not itself approve implementation.

- `status=planning` + no `prd.md` → **1.1** (load `tl-brainstorm`)
- `status=planning` + `prd.md` only → decide whether the task is lightweight or complex. Lightweight can move to **1.4** review; complex returns to **1.1** to add `design.md` + `implement.md`.
- `status=planning` + required artifacts complete → verify explicit approval of the current plan and session binding before `task.py start`.
- `status=in_progress` + implementation not started → **2.1**
- `status=in_progress` + implementation done, not yet checked → **2.2**
- Checks passed → review durable guidance and delivery permissions. Only perform authorized wrap-up.
- Missing identity, stale pointer or unreadable record → diagnose without changing the task.

Phase rules (full detail in `/Users/xuhuale/.trellis-wiki/Trellis/workflow.md`):

1. Respect required gates and reuse only valid evidence. Artifacts alone confer no permission.
2. Recheck affected decisions when scope changes.
3. You may go back to an earlier phase if discoveries require it

## Step 4: Load the Specific Step

Once you know which step to resume at:

```bash
python3 /Users/xuhuale/.trellis-wiki/Trellis/scripts/get_context.py --mode phase --step <X.X>
```

The current agent follows the loaded instructions directly. After each `[required]` step completes, move to the next.

---

## Reference

Full workflow and detailed phase steps live in `/Users/xuhuale/.trellis-wiki/Trellis/workflow.md`. This command is only an entry point — the canonical guidance is there.
