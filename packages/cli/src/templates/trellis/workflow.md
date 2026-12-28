# Development Workflow

---

## Core Principles

1. **Plan before code** — figure out what to do before you start
2. **Specs injected, not remembered** — guidelines are injected via hook/skill, not recalled from memory
3. **Respect scope** — persist only authorized artifacts and preserve user changes.
4. **Incremental development** — one task at a time
5. **Capture learnings** — review durable findings and document them when authorized.

---

## Trellis System

### Developer Identity

On first use, initialize your identity:

```bash
python3 ./.trellis/scripts/init_developer.py <your-name>
```

Creates `.trellis/.developer` (gitignored) + `.trellis/workspace/<your-name>/`.

### Spec System

`.trellis/spec/` holds coding guidelines organized by package and layer.

- `.trellis/spec/<package>/<layer>/index.md` — entry point with **Pre-Development Checklist** + **Quality Check**. Actual guidelines live in the `.md` files it points to.
- `.trellis/spec/guides/index.md` — cross-package thinking guides.

```bash
python3 ./.trellis/scripts/get_context.py --mode packages   # list packages / layers
```

**When to update spec**: new pattern/convention found · bug-fix prevention to codify · new technical decision.

### Task System

Every task has a directory under `.trellis/tasks/` containing `task.json`, `prd.md`, optional `design.md` / `implement.md`, and research materials.

```bash
# Task lifecycle
python3 ./.trellis/scripts/task.py create "<title>" [--slug <name>] [--parent <dir>]
python3 ./.trellis/scripts/task.py start <name>          # set active task (session-scoped when available)
python3 ./.trellis/scripts/task.py current --source      # show active task and source
python3 ./.trellis/scripts/task.py finish                # clear active task (triggers after_finish hooks)
python3 ./.trellis/scripts/task.py archive <name>        # move to archive/{year-month}/
python3 ./.trellis/scripts/task.py list [--mine] [--status <s>]
python3 ./.trellis/scripts/task.py list-archive

# Task metadata
python3 ./.trellis/scripts/task.py set-branch <name> <branch>
python3 ./.trellis/scripts/task.py set-base-branch <name> <branch>    # PR target
python3 ./.trellis/scripts/task.py set-scope <name> <scope>

# Hierarchy (parent/child)
python3 ./.trellis/scripts/task.py add-subtask <parent> <child>
python3 ./.trellis/scripts/task.py remove-subtask <parent> <child>

# PR creation
python3 ./.trellis/scripts/task.py create-pr [name] [--dry-run]
```

> Run `python3 ./.trellis/scripts/task.py --help` to see the authoritative, up-to-date list.

**Current-task mechanism**: `task.py create` creates the task directory and (when session identity is available) auto-sets the per-session active-task pointer so the planning breadcrumb fires immediately. `task.py start` writes the same pointer (idempotent if already set) and flips `task.json.status` from `planning` to `in_progress`. State is stored under `.trellis/.runtime/sessions/`. If no context key is available from hook input, `TRELLIS_CONTEXT_ID`, or a platform-native session environment variable, there is no active task and `task.py start` fails with a session identity hint. `task.py finish` deletes the current session file (status unchanged). `task.py archive <task>` writes `status=completed`, moves the directory to `archive/`, and deletes any runtime session files that still point at the archived task.

### Project Ledger

Open `tl-ledger` when the user asks to work with project bugs or requirements in the ledger. If they choose entries for a new task, enter Phase 1 with the selected scope. For an existing task, update its planning documents and review any change to approved scope. At wrap-up, the same skill can archive the entries the user selects, even after the task is archived. Task activation and archival preserve ledger states.

### Workspace System

Records every AI session for cross-session tracking under `.trellis/workspace/<developer>/`.

- `journal-N.md` — session log. **Max 2000 lines per file**; a new `journal-(N+1).md` is auto-created when exceeded.
- `index.md` — personal index (total sessions, last active).

```bash
python3 ./.trellis/scripts/add_session.py --title "Title" --commit "hash" --summary "Summary"
```

### Context Script

```bash
python3 ./.trellis/scripts/get_context.py                            # full session runtime
python3 ./.trellis/scripts/get_context.py --mode packages            # available packages + spec layers
python3 ./.trellis/scripts/get_context.py --mode phase --step <X.Y>  # detailed guide for a workflow step
```

---

<!--
  WORKFLOW-STATE BREADCRUMB CONTRACT (read this before editing the tag blocks below)

  The [workflow-state:STATUS] blocks embedded in the ## Phase Index section
  below are the SINGLE source of truth for the per-turn `<workflow-state>`
  breadcrumb that every supported AI platform's UserPromptSubmit hook
  reads. inject-workflow-state.py (Python platforms) and
  inject-workflow-state.js (OpenCode plugin) only parse them — there is no
  fallback dict baked into the scripts after v0.5.0-rc.0.

  STATUS charset: [A-Za-z0-9_-]+. When the hook can't find a tag, it
  degrades to a generic "Refer to workflow.md for current step." line —
  intentionally visible so users notice and fix a broken workflow.md.

  INVARIANT (test/regression.test.ts):
    Every workflow-walkthrough step marked `[required · once]` must have a
    matching enforcement line in its phase's [workflow-state:*] block. The
    breadcrumb is the only per-turn channel; if a mandatory step isn't
    mentioned there, the AI silently skips it (Phase 1 planning gate
    skip and Phase 3.4 commit skip both manifested via this gap).

  TAG ↔ PHASE scoping:
    [workflow-state:no_task]      → no active task; before Phase 1
    [workflow-state:task_error]   → active task record is unreadable; repair it before continuing
    [workflow-state:planning]     → all of Phase 1 (status='planning')
    [workflow-state:in_progress]  → Phase 2 + Phase 3.2-3.4
                                    (status stays 'in_progress' from
                                    task.py start until task.py archive)
    [workflow-state:completed]    → currently DEAD: cmd_archive flips
                                    status and moves the dir in the same
                                    call, so the resolver loses the
                                    pointer (block kept for a future
                                    explicit in_progress→completed
                                    transition)

  Editing checklist:
    - When you change a [workflow-state:STATUS] block, also check the
      matching phase's `[required · once]` walkthrough steps for sync
    - Run `trellis update` after editing to push the new bodies to
      downstream user projects (block-level managed replacement)
    - Full runtime contract:
      .trellis/spec/cli/backend/workflow-state-contract.md
-->

## Phase Index

```
Phase 1: Plan    → classify, investigate, and review managed work
Phase 2: Execute → implement approved managed work after activation
Phase 3: Finish  → verify, assess documentation and delivery permissions
```

### Request Triage

Use `tl-` entries for Trellis. If an ID is occupied or unavailable, report the conflict and use the documented workflow directly. Never invoke an unrelated command or skill by matching its name alone.

Honor the user's current scope and explicit limits throughout the turn, including during an active task. A read-only request permits inspection and reporting only. A planning-only request permits only the requested planning artifacts and necessary task bookkeeping.

Investigate available evidence before asking the user. Answer questions and perform read-only reviews directly. For an explicitly requested, local, reversible, low-risk change with clear acceptance criteria and no unresolved product decision, implement and verify it directly unless the user requested a managed task.

Use a managed task for complex implementation or when the user requests one. Obtain consent before creating it. An explicit request to create it already supplies that consent. If consent is declined, continue authorized investigation and offer a safe smaller scope. Never split a risky change to bypass approval.

For a managed task, obtain explicit approval of the latest plan before starting implementation. Reuse approval for unchanged scope. Ask only for missing decisions or material changes. A task pointer, a status, a memory, and a model name confer no permissions.

Use capabilities actually available in this session. Check prerequisites before relying on a tool, identity, permission or prior result. If a capability is missing, use a safe equivalent or complete independent work and report the specific limitation. Never infer permission or capability from a model name.

### Planning Artifacts

- `prd.md` — requirements, constraints, and acceptance criteria. Do not put technical design or execution checklists here.
- `design.md` — technical design for complex tasks: boundaries, contracts, data flow, tradeoffs, compatibility, rollout / rollback shape.
- `implement.md` — execution plan for complex tasks: ordered checklist, validation commands, review gates, and rollback points.
- Lightweight tasks may be PRD-only. Complex tasks must have `prd.md`, `design.md`, and `implement.md` before `task.py start`.

### Parent / Child Task Trees

Use a parent task when one user request contains several independently verifiable deliverables. The parent task owns the source requirement set, the task map, cross-child acceptance criteria, and final integration review; it normally should not be the implementation target unless it also has direct work.

Use child tasks for deliverables that can be planned, implemented, checked, and archived independently. Parent/child structure is not a dependency system: if one child must wait for another, write that ordering in the child `prd.md` / `implement.md` and keep each child's acceptance criteria testable.

Create new children with `task.py create "<title>" --slug <name> --parent <parent-dir>`. Link existing tasks with `task.py add-subtask <parent> <child>`, and unlink mistakes with `task.py remove-subtask <parent> <child>`.

<!-- Per-turn breadcrumb: shown when there is no active task (before Phase 1) -->

[workflow-state:no_task]
For a ledger request, use tl-ledger within the requested scope. Investigate and answer directly. Complete clearly authorized low-risk changes under Request Triage. Create a managed task only when requested or approved. For complex implementation with no prior decision about task creation, investigate first and ask once for the missing authorization. Respect a refusal without asking again.
[/workflow-state:no_task]

<!-- Per-turn breadcrumb: shown when the active task record cannot be read. -->

[workflow-state:task_error]
The active task record is missing, unreadable or invalid. Preserve the pointer and existing artifacts. Diagnose the problem without modifying them. Do not create, switch, start or repair a task without explicit recovery instructions and trustworthy evidence.
A valid task.json must be a valid JSON object with a non-empty status.
[/workflow-state:task_error]

### Phase 1: Plan
- 1.0 Create or reuse the authorized task `[required · once]`
- 1.1 Resolve material requirements and record acceptance criteria `[required · repeatable]`
- 1.2 Investigate as needed, including before task creation `[optional · repeatable]`
- 1.3 Review current artifacts, applicable specs and evidence `[required · once]`
- 1.4 Verify explicit approval of the latest plan before task.py start `[required · once]`
- 1.5 Confirm scope, acceptance criteria and active task identity

<!-- Per-turn breadcrumb: shown throughout Phase 1 (status='planning') -->

[workflow-state:planning]
Stay in planning for this task. Use tl-brainstorm to resolve material decisions. Prepare prd.md and, for complex work, design.md and implement.md. Read the relevant artifacts, research and specs. Present the current plan for review. Run task.py start only after the user explicitly approves implementation of that plan. Stop after the requested documents when the user asked for planning only.
Multi-deliverable scope: consider a parent task plus independently verifiable child tasks. Record dependencies explicitly, not implied by tree position.
[/workflow-state:planning]

### Phase 2: Execute
- 2.1 Implement within the approved scope `[required · repeatable]`
- 2.2 Verify affected behavior and complete final scope checks `[required · repeatable]`
- 2.3 Recover safely or revisit a decision when evidence changes `[on demand]`

<!-- Per-turn breadcrumb: shown while status='in_progress'.
     Scope: all of Phase 2 + Phase 3.2-3.4 (status stays 'in_progress' from
     task.py start until task.py archive; only archive flips it). The body
     therefore must cover every required step from implementation through
     commit, including Phase 3.3 spec update and Phase 3.4 commit. -->

[workflow-state:in_progress]
The current agent performs research, implementation, and verification directly. For work within the approved scope, use tl-before-dev, implement and verify with tl-check. Reassess material scope changes before proceeding. Review reusable knowledge at 3.3 and commit authorization at 3.4 before any requested finish-work. Respect read-only and planning-only requests even while this task is active.
[/workflow-state:in_progress]

### Phase 3: Finish
- 3.2 Investigate recurring failures `[on demand]`
- 3.3 Assess whether durable guidance changed `[required · once]`
- 3.4 Check delivery and commit authorization before any commit `[required · once]`
- 3.5 Report verified results and pending steps. Run authorized wrap-up only.

> Note: step 3.1 was folded into 2.2 (last-iteration full-scope check) and 3.4 (commit preamble). Numbering kept stable to avoid breaking external references.

<!-- Per-turn breadcrumb: shown while status='completed'.
     Currently DEAD in normal flow: cmd_archive writes status='completed' in
     the same call that moves the task dir to archive/, so the active-task
     resolver loses the pointer and the hook never fires on archived tasks.
     Block preserved for a future status-transition redesign (e.g. an
     explicit in_progress→completed command). Edit through the same spec
     channel as the live blocks. -->

[workflow-state:completed]
Verify the recorded outcome and outstanding work before any requested wrap-up. This status alone does not establish that code was committed or authorize another commit.
[/workflow-state:completed]

### Rules

Required gates apply to managed work. Reuse current artifacts and verified evidence only while their inputs remain valid. Revisit affected decisions when scope changes.

Choose the order of independent research and implementation steps. Preserve dependencies, scope, safety checks and final verification. If a material assumption changes, pause the affected work, explain the impact and revisit the decision. Continue independent work within existing authorization.

### Active Task Routing

When a user request matches one of these intents inside an active task, route first, then load the detailed phase step if needed.

- Planning or unclear requirements -> `tl-brainstorm`.
- Before editing -> `tl-before-dev`; after editing -> `tl-check`.
- Repeated debugging -> `tl-break-loop`; spec updates -> `tl-update-spec`.

### Guardrails

- Task creation approval is not implementation approval; implementation waits for `task.py start` after artifact review.
- Persist approved planning artifacts. Verify before reporting completion.
- Treat code commits, Wiki writes, archive, journal and push as separate effects. Honor manual delivery and do not ask again.

### Loading Step Detail

At each step, run this to fetch detailed guidance:

```bash
python3 ./.trellis/scripts/get_context.py --mode phase --step <step>
# e.g. python3 ./.trellis/scripts/get_context.py --mode phase --step 1.1
```

---

## Phase 1: Plan

Goal: classify the request, get task-creation consent when a task is needed, and produce the planning artifacts required before implementation.

#### 1.0 Create task `[required · once]`

Create the task directory only after task-creation consent. The command sets status to `planning`, writes `task.json`, creates a default `prd.md`, and auto-targets the new task when session identity is available:

```bash
python3 ./.trellis/scripts/task.py create "<task title>" --description "<outcome>" --slug <name>
```

`--slug` is the human-readable name only. Do **not** include the `MM-DD-` date prefix; `task.py create` adds that prefix automatically.

For task trees, create the parent task first and then create each child with `--parent <parent-dir>`. Do not start the parent just because children exist; start the child that owns the next independently verifiable deliverable.

After this command succeeds, the per-turn breadcrumb auto-switches to `[workflow-state:planning]`, telling the AI to stay in planning.

Run only `create` here — do not also run `start`. `start` flips status to `in_progress`, which switches the breadcrumb to the implementation phase before planning artifacts are reviewed. Save `start` for step 1.4.

Skip when `python3 ./.trellis/scripts/task.py current --source` already points to a task.

#### 1.1 Requirement exploration `[required · repeatable]`

Use `tl-brainstorm` for managed planning.

Research may precede task creation. Persist findings only within an authorized task or another explicitly requested destination. Keep requirements and acceptance criteria in prd.md, technical contracts and trade-offs in design.md, and ordered checks and rollback points in implement.md. Independent deliverables may use child tasks. Record dependencies explicitly. Start only the task that owns the approved work.

Resolve factual questions from the repository, tests, configuration, available research and current instructions. Ask the user only about a material decision they own. Group independent decisions when useful. Ask a dependent question after its prerequisite is resolved. Explain the consequence and the recommended option. A recommendation is not consent.

Keep the planning artifacts accurate as decisions change. Preserve evidence, requirements, constraints and acceptance mappings. Consolidate when needed. Do not manufacture questions, mandatory rewrites or extra turns.

Present the goal, scope, exclusions, acceptance criteria, key decisions, risks and artifact status together. Consent to create a task or write documents does not approve implementation. Wait for explicit approval of the latest presented plan. If that approval already exists and still applies, proceed without asking again. A material change requires approval of the changed scope.

When considering a parent/child split:
- Use a parent task when one request contains several independently verifiable deliverables.
- Parent tasks own source requirements, child-task mapping, cross-child acceptance criteria, and final integration review.
- Child tasks own actual deliverables that can be planned, implemented, checked, and archived independently.
- Parent/child structure is not a dependency system. If child B depends on child A, write that ordering in child B's `prd.md` / `implement.md`.
- Start the child task that owns the next deliverable. Do not start the parent unless the parent itself has direct implementation work.

Return to this step whenever requirements change and revise the relevant artifact.

#### 1.2 Research `[optional · repeatable]`

Research can happen at any time during requirement exploration. It isn't limited to local code — you can use any available tool (MCP servers, skills, web search, etc.) to look up external information, including third-party library docs, industry practices, API references, etc.

Investigate directly. Write findings into `{TASK_DIR}/research/` only when persistent research is authorized.

**Research artifact conventions**:
- One file per research topic (e.g. `research/auth-library-comparison.md`)
- Record third-party library usage examples, API references, version constraints in files
- Note relevant spec file paths you discovered for later reference

Brainstorm and research can interleave freely — pause to research a technical question, then return to talk with the user.

**Key principle**: Research output must be written to files, not left only in the chat. Conversations get compacted; files don't.

#### 1.3 Prepare context `[required · once]`

The current agent prepares its own execution context:

1. Read `prd.md`, then `design.md` if present, then `implement.md` if present.
2. Run `python3 ./.trellis/scripts/get_context.py --mode packages`.
3. Identify applicable spec indexes and research materials; record essential references in the task artifacts.
4. Before implementation, load `tl-before-dev` and read the relevant guidelines directly.

After resuming or compacting a session, reload these materials as needed.

#### 1.4 Activate task `[required · once]`

Verify approval of the current plan and the binding for this session. Reuse existing approval for unchanged scope. Without it, stay in planning.

For lightweight tasks, `prd.md` can be enough. For complex tasks, `prd.md`, `design.md`, and `implement.md` must exist and be reviewed before start.

```bash
python3 ./.trellis/scripts/task.py start <task-dir>
```

Confirm the returned session identity, task and `in_progress` state before implementation.

If `task.py start` errors with a session-identity message (no context key from hook input, `TRELLIS_CONTEXT_ID`, or platform-native session env), follow the hint in the error to set up session identity, then retry.

#### 1.5 Completion criteria

| Condition | Required |
|------|:---:|
| `prd.md` exists | ✅ |
| User confirms task should enter implementation | ✅ |
| `task.py start` has been run (status = in_progress) | ✅ |
| `research/` has artifacts (complex tasks) | recommended |
| `design.md` exists (complex tasks) | ✅ |
| `implement.md` exists (complex tasks) | ✅ |

---

## Phase 2: Execute

Goal: turn reviewed planning artifacts into code that passes quality checks.

#### 2.1 Implement `[required · repeatable]`

1. Load the `tl-before-dev` skill to read project guidelines
2. Read `{TASK_DIR}/prd.md`, then `design.md` if present, then `implement.md` if present
3. Consult materials under `{TASK_DIR}/research/`
4. Implement the code per reviewed artifacts
5. Run project lint and type-check

#### 2.2 Quality check `[required · repeatable]`

Load the `tl-check` skill and verify the code per its guidance:
- Spec compliance
- lint / type-check / tests
- Cross-layer consistency (when changes span layers)

Resolve the active project and affected packages. For managed work, review the current task artifacts. Read the applicable spec checklists and the guidance they reference. Reuse context only while it remains current. State the change boundary for non-trivial work.

Verify the smallest relevant behavior during iteration. Before delivery, cover the full affected scope, including cross-package contracts. Reuse a passing result only for unchanged inputs, dependencies, configuration and scope. Run required project gates regardless of earlier checks when the project requires a fresh run.

Report what passed, failed or was not run. Fix in-scope regressions and recheck. Explain unrelated failures separately. Never claim success for a skipped or failing check.

**Final pass (before Phase 3.4 commit)**: the last 2.2 of a task must run full-scope, not just on the latest implement chunk. List all affected packages with `python3 ./.trellis/scripts/get_context.py --mode packages`, then load each package's spec index Quality Check section. This catches cross-layer / multi-package issues a mid-iteration local 2.2 cannot.

#### 2.3 Rollback `[on demand]`

- `check` reveals a prd defect → return to Phase 1, fix `prd.md`, then redo 2.1
- Implementation went wrong → isolate the failing change and correct only your own work. Preserve other edits.
- Need more research → research (same as Phase 1.2), write findings into `research/`

---

## Phase 3: Finish

Goal: ensure code quality, capture lessons, record the work.

#### 3.2 Debug retrospective `[on demand]`

If this task involved repeated debugging (the same issue was fixed multiple times), load the `tl-break-loop` skill to:
- Classify the root cause
- Explain why earlier fixes failed
- Propose prevention

The goal is to capture debugging lessons so the same class of issue doesn't recur.

#### 3.3 Spec update `[required · once]`

For recurring failures or uncertain causes, separate observation, hypothesis and verification. Review whether a durable project contract, decision or non-obvious pitfall changed. Update only the relevant authorized documentation when the evidence supports it. If documentation writes are outside scope, report the finding without writing. A review may conclude that no update is needed.

#### 3.4 Commit changes `[required · once]`

Check the current task's changes and the user's authorization before committing. Commit only explicitly authorized paths and work. An implementation request alone does not authorize a code commit or push. If the user wants to commit manually, leave their changes intact and do not ask again.

Treat code commits, Wiki changes, archive and journal operations, and pushes as separate effects. Respect the applicable configuration and explicit limits. Do not force automatic commits past a user opt-out. If required work remains uncommitted or a required data operation failed, report the exact pending step and preserve recovery state. Never claim that wrap-up succeeded until the required operations are verified.

Inspect `git status --short` and staged changes. Keep unrelated files out of each commit. Verify the resulting hashes and paths.

#### 3.5 Wrap-up reminder

Report checks, limitations and pending work. Use `tl-finish-work` only for authorized wrap-up.

---

## Customizing Trellis (for forks)

This section is for developers who want to modify the Trellis workflow itself. All customization is done by editing this file; the scripts are parsers only.

### Changing what a step means

Edit the corresponding step's walkthrough body in the Phase 1 / 2 / 3 sections above. Critical invariants:
- No active task must triage first and ask for task-creation consent before creating a Trellis task.
- Planning must distinguish lightweight PRD-only tasks from complex tasks that require `prd.md`, `design.md`, and `implement.md` before start.
- Every required execution path must keep the Phase 3.4 authorization check reachable before `/tl-finish-work`.

All tag blocks live in the `## Phase Index` section above, immediately after each phase summary:

| Scope | Corresponding tag |
|---|---|
| No active task (before Phase 1) | `[workflow-state:no_task]` (after the Phase Index ASCII art) |
| Active task record unreadable | `[workflow-state:task_error]` (repair the existing task before continuing) |
| All of Phase 1 (task created → ready for implementation) | `[workflow-state:planning]` (after Phase 1 summary) |
| Phase 2 + Phase 3.2–3.4 (implementation + check + wrap-up) | `[workflow-state:in_progress]` (after Phase 2 summary) |
| After Phase 3.5 (archived) | `[workflow-state:completed]` (after Phase 3 summary; **currently DEAD**) |

### Changing the per-turn prompt text

Directly edit the body of the corresponding `[workflow-state:STATUS]` block. After editing, run `trellis update` (if you're a template maintainer) or restart your AI session (if you're customizing your own project) — no script changes required.

### Adding a custom status

Add a new block:

```
[workflow-state:my-status]
your per-turn prompt text
[/workflow-state:my-status]
```

Constraints:
- STATUS charset: `[A-Za-z0-9_-]+` (underscores and hyphens allowed, e.g. `in-review`, `blocked-by-team`)
- A lifecycle hook must write `task.json.status` to your custom value, otherwise the tag is never read
- Lifecycle hooks live in `task.json.hooks.after_*` and bind to one of `after_create / after_start / after_finish / after_archive`

### Adding a lifecycle hook

Add a `hooks` field to your `task.json`:

```json
{
  "hooks": {
    "after_finish": [
      "your-script-or-command-here"
    ]
  }
}
```

Supported events: `after_create / after_start / after_finish / after_archive`. Note that `after_finish` ≠ a status change (it only clears the active-task pointer); use `after_archive` for "task is done" notifications.

### Full contract

For the workflow state machine's runtime contract, the locations of all status writers, pseudo-statuses (`no_task` / `stale_<source_type>`), the hook reachability matrix, and other deep details, see:

- `.trellis/spec/cli/backend/workflow-state-contract.md` — runtime contract + writer table + test invariants
- The installed workflow-state hook reads the active workflow at runtime.
