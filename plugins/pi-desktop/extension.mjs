import { existsSync, readdirSync, readFileSync, realpathSync, statSync, lstatSync, writeFileSync, renameSync, unlinkSync } from 'node:fs';
import { join, relative, isAbsolute, resolve, dirname } from 'node:path';
import { homedir } from 'node:os';
import { createHash, randomUUID } from 'node:crypto';
import { readExternalStore } from './external-store.mjs';

function inside(root, file) {
  const rel = relative(root, file);
  return rel !== '..' && !rel.startsWith('../') && !rel.startsWith('..\\') && !isAbsolute(rel);
}

// Desktop plugins ship without a YAML dependency. Read only the description
// scalar in leading front matter, never a field from the instruction body.
function skillDescription(body, fallback) {
  const header = body.replaceAll('\r\n', '\n').match(/^---\n([\s\S]*?)\n---(?:\n|$)/)?.[1];
  const match = header?.match(/^description:[ \t]*(.*)$/m);
  if (!match) return fallback;
  let value = match[1].trim();
  if (/^[>|][+-]?(?:\s+#.*)?$/.test(value) || !value) {
    const rest = header.slice(match.index + match[0].length);
    value = rest.match(/^(?:\n(?:[ \t]+[^\n]*|(?=\n|$)))*/)?.[0] || '';
  } else if (value.startsWith('"') && value.endsWith('"')) {
    try { value = JSON.parse(value); } catch { value = value.slice(1, -1); }
  } else if (value.startsWith("'") && value.endsWith("'")) {
    value = value.slice(1, -1).replaceAll("''", "'");
  }
  return value.replace(/\s+/g, ' ').trim().slice(0, 2048) || fallback;
}

function escapeXml(text) {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

// Recognize only the host catalog (raw PD or the formatted Prompt Policy
// catalog). Mentions in project instructions do not register a Skill ID.
function withProjectSkills(prompt, cwd) {
  const skills = projectSkills(cwd);
  if (!skills.length) return prompt;
  const raw = prompt.match(/(?:^|\n\n)# Skills\n\nPlugins have taught you the following skills\.[^\n]*((?:\n\n- `[^`\n]+` — [^\n]+)*)/);
  const formatted = !raw && prompt.match(/(?:^|\n\n)<skills>\n[^<]*<available_skills>\n([\s\S]*?)\n<\/available_skills>\n/);
  const ids = new Set();
  if (raw) for (const m of raw[1].matchAll(/^- `([^`]+)` — /gm)) ids.add(m[1]);
  if (formatted) for (const m of formatted[1].matchAll(/^    <id>([^<]+)<\/id>$/gm)) ids.add(m[1]);
  const files = skills.filter(skill => !ids.has(skill.name));
  if (!files.length) return prompt;
  const catalog = [
    '<project_skills>',
    'File-only skills: use Read with the absolute location for a matching file, once per task. Resolve references relative to its directory.',
    ...files.map(s => '  <skill>\n    <name>' + s.name + '</name>\n    <description>' + escapeXml(s.description) +
      '</description>\n    <location>' + escapeXml(s.file) + '</location>\n  </skill>'),
    '</project_skills>',
  ].join('\n');
  if (prompt.includes(catalog)) return prompt;
  if (formatted) {
    const catalogEnd = formatted.index + formatted[0].length;
    return prompt.slice(0, catalogEnd) + '\n' + catalog + '\n' + prompt.slice(catalogEnd);
  }
  // Prompt Policy omits <skills> entirely when PD has no registered skills.
  if (!raw && prompt.includes('\n</rules>\n\n') && !prompt.includes('\n<skills>\n')) {
    const end = prompt.search(/\n\n<(?:model|cwd)>/);
    if (end >= 0) return prompt.slice(0, end) + '\n\n<skills>\n' + catalog + '\n</skills>' + prompt.slice(end);
  }
  return prompt + '\n\n' + catalog;
}

export function projectSkills(cwd) {
  if (!cwd) return [];
  try {
    const project = realpathSync(cwd);
    const root = realpathSync(join(project, '.pi-desktop', 'skills'));
    if (!inside(project, root)) return [];
    const result = [];
    const entries = readdirSync(root, { withFileTypes: true });
    const names = new Set(entries.map(entry => entry.name));
    for (const entry of entries.sort((a,b) => a.name.localeCompare(b.name)).slice(0, 256)) {
      if (!entry.isDirectory() || !/^[a-z][a-z0-9-]{0,79}$/.test(entry.name)) continue;
      try {
        const candidate = join(root, entry.name, 'SKILL.md');
        if (!lstatSync(candidate).isFile()) continue;
        const file = realpathSync(candidate);
        if (!inside(root, file) || !statSync(file).isFile() || statSync(file).size > 128 * 1024) continue;
        const body = readFileSync(file, 'utf8');
        // Older installations may still contain both legacy bodies and short stubs.
        if (entry.name.startsWith('trellis-') && names.has('tl-' + entry.name.slice(8))) continue;
        if (body.includes('<!-- trellis:short-alias -->')) continue;
        result.push({ name: entry.name, file, description: skillDescription(body, entry.name) });
        if (result.length >= 64) break;
      } catch { /* An unavailable skill does not hide the other skills. */ }
    }
    return result;
  } catch { return []; }
}

async function runTrellis(pi, args, options) {
  const result = await pi.exec('trellis', args, options);
  if (result.code === 0 || process.platform === 'win32' || !/ENOENT|not found/i.test(result.stderr ?? '')) return result;
  const shell = process.env.SHELL;
  if (!shell || !/[/\\](?:zsh|bash)$/.test(shell)) return result;
  return pi.exec(shell, ['-lic', 'trellis "$@"', 'trellis', ...args], options);
}

async function trellisProject(pi, cwd) {
  // A Desktop marker is optional for existing Wiki checkouts. Never ignore
  // an invalid explicit marker or skip readExternalStore's reverse binding.
  const marker = join(cwd, '.pi-desktop', 'trellis.json');
  if (lstatSync(marker, {throwIfNoEntry:false}) && JSON.parse(readFileSync(marker, 'utf8')).schemaVersion !== 1) {
    throw new Error('Unsupported project marker schema');
  }
  const result = await pi.exec('git', ['rev-parse', '--git-common-dir'], { cwd, timeout: 2500 });
  const common = result.code === 0 && result.stdout.trim() ? realpathSync(resolve(cwd, result.stdout.trim())) : null;
  return readExternalStore(cwd, common);
}

function sessionId(ctx) {
  const id = ctx.sessionManager?.getSessionId?.();
  return typeof id === 'string' && /^[a-zA-Z0-9_-]{4,160}$/.test(id) ? id : null;
}

const contextType = 'trellis-runtime-context';
const maxCacheBytes = 8 * 1024 * 1024;
const digest = value => createHash('sha256').update(value).digest('hex');

function readOptional(file) {
  try {
    if (!statSync(file).isFile() || statSync(file).size > maxCacheBytes) return '';
    return readFileSync(file, 'utf8');
  } catch { return ''; }
}

// The host owns and cleans this per-session directory. Never write to the Wiki
// or to a path obtained from prompt text. Scope the file to the verified binding.
function cacheFile(id, scope) {
  if (!id) return null;
  try {
    const data = process.env.PI_DESKTOP_DATA_DIR || join(homedir(), '.pi-desktop');
    const root = realpathSync(join(data, 'scratch'));
    const directory = join(root, id);
    if (!lstatSync(directory).isDirectory() || realpathSync(directory) !== directory) return null;
    return join(directory, '.trellis-context-' + digest(scope) + '.json');
  } catch { return null; }
}

function loadCache(file) {
  if (file) try {
    const stat = lstatSync(file);
    if (stat.isFile() && stat.size <= maxCacheBytes) {
      const value = JSON.parse(readFileSync(file, 'utf8'));
      if (value.version === 2 && typeof value.overview === 'string' && typeof value.workflow === 'string' &&
          typeof value.memory === 'string' && typeof value.workflowRevision === 'string' &&
          typeof value.memoryRevision === 'string' && Array.isArray(value.entries) &&
          value.entries.every(entry => /^[a-f0-9]{64}$/.test(entry.anchor) && typeof entry.content === 'string' && Number.isFinite(entry.timestamp))) return value;
    }
  } catch { /* Missing or invalid scratch data can be rebuilt. */ }
  return { version: 2, overview: '', workflow: '', memory: '', workflowRevision: '', memoryRevision: '', entries: [] };
}

function saveCache(file, state, ctx) {
  if (!file || process.env.TRELLIS_READ_ONLY === '1') return;
  const text = JSON.stringify(state);
  if (Buffer.byteLength(text) > maxCacheBytes) return;
  const temporary = file + '.' + randomUUID() + '.tmp';
  try {
    writeFileSync(temporary, text, { flag: 'wx', mode: 0o600 });
    renameSync(temporary, file);
  } catch {
    try { unlinkSync(temporary); } catch { /* No temporary file was created. */ }
    ctx.ui?.notify?.('Trellis context cache could not be saved; resume may refresh it.', 'warning');
  }
}

function anchor(message) {
  if (message.role !== 'user' && message.role !== 'compactionSummary' && message.role !== 'branchSummary') return null;
  return digest(JSON.stringify([message.role, message.timestamp, message.content, message.summary]));
}

function skipReminder(root, prompt) {
  if (typeof prompt !== "string" || !prompt) return false;
  const config = readOptional(join(root, "config.yaml"));
  const section = config.match(/^prompt_injection:[^\n]*\n((?:[ \t]+[^\n]*\n?|\n)*)/m)?.[1];
  const value = section?.match(/^[ \t]+skip_keyword:[ \t]*(?:"([^"]*)"|'([^']*)'|([^#\n]*))/m);
  const keyword = value ? (value[1] ?? value[2] ?? value[3]).trim() : "no-trellis";
  if (!keyword) return false;
  const escaped = keyword.replace(/[.*+?^$()|[\]{}\\]/g, "\\$&");
  return new RegExp("(?<![\\p{L}\\p{N}_-])" + escaped + "(?![\\p{L}\\p{N}_-])", "iu").test(prompt);
}

function currentTask(overview) {
  return overview.match(/^## CURRENT TASK\r?\n([\s\S]*?)(?=^## |$(?![\s\S]))/m)?.[1]?.trim();
}

function workflowRule(workflow, status, projectDir) {
  const breadcrumbs = [...workflow.matchAll(/\[workflow-state:([A-Za-z0-9_-]+)\]\s*\n([\s\S]*?)\n\s*\[\/workflow-state:\1\]/g)];
  const body = breadcrumbs.find(match => match[1] === (status === 'stale' ? 'task_error' : status))?.[2]?.trim() || 'Refer to workflow.md for current step.';
  // Match the shared hook's external-Wiki path rendering, including shell quoting.
  return body.replace(/(?<![\w/\\])(?:\.\/)?\.trellis\/([^\s`"'<>]+)/g, (_, path) => {
    const target = join(projectDir, path);
    if (process.platform === 'win32') return '"' + target + '"';
    return /^[\w@%+=:,./-]+$/.test(target) ? target : "'" + target.replaceAll("'", "'\"'\"'") + "'";
  });
}

const noTaskReminder = '<trellis-runtime-context>\nStatus: no_task\n</trellis-runtime-context>';

function taskReminder(task, workflow, projectDir) {
  if (!task) return '<trellis-runtime-context>Current task context unavailable. Resolve the active task for this session using Trellis before proceeding.</trellis-runtime-context>';
  if (task === '(none)') return noTaskReminder;
  const status = task.match(/^Status: ([^\r\n]+)$/m)?.[1] || 'task_error';
  const path = task.match(/^Path: (.+)$/m)?.[1];
  const rule = workflowRule(workflow, status, projectDir);
  return '<trellis-runtime-context>\n' + (path ? 'Path: ' + path + '\n' : '') + 'Status: ' + status + '\n' + rule + '\n</trellis-runtime-context>';
}

// Retain the original only while a request copy is live. Never strip markup
// supplied by the user or mutate the host's transcript and attachment blocks.
const originals = new WeakMap();
function prefixReminder(message, reminder) {
  const prefix = reminder + '\n\n';
  const copy = { ...message };
  if (message.role !== 'user') copy.summary = prefix + message.summary;
  else if (typeof message.content === 'string') copy.content = prefix + message.content;
  else copy.content = [{type: 'text', text: prefix}, ...message.content];
  originals.set(copy, message);
  return copy;
}

function projectRuntime(messages, active, ctx) {
  const original = messages.filter(message => message.role !== 'custom' || message.customType !== contextType)
    .map(message => originals.get(message) ?? message);
  if (!active) return original;
  const { state, file, reminder } = active;
  const entries = new Map(state.entries.map(entry => [entry.anchor, entry]));
  const anchors = original.map(anchor);
  const latest = anchors.findLastIndex(Boolean);
  if (latest < 0) return original;
  const previous = anchors.map(key => entries.get(key)).findLast(Boolean);
  const covered = !previous && reminder === noTaskReminder && currentTask(state.overview) === '(none)';
  if (reminder && !covered && previous?.content !== reminder) {
    const key = anchors[latest];
    const existing = entries.get(key);
    if (existing) existing.content = reminder;
    else {
      const entry = { anchor: key, content: reminder, timestamp: original[latest].timestamp ?? 0 };
      state.entries.push(entry);
      entries.set(key, entry);
    }
    saveCache(file, state, ctx);
  }
  return original.map((message, index) => {
    const entry = entries.get(anchors[index]);
    return entry ? prefixReminder(message, entry.content) : message;
  });
}

async function contextCommand(pi, ctx, command, args, options, label) {
  try {
    const result = await (command === 'trellis' ? runTrellis(pi, args, options) : pi.exec(command, args, options));
    if (result.code === 0) return result.stdout.trim();
    ctx.ui?.notify?.('Trellis ' + label + ' command failed (' + result.code + ').', 'warning');
  } catch (error) { ctx.ui?.notify?.('Trellis ' + label + ' failed: ' + String(error.message).slice(0, 200), 'warning'); }
  return null;
}

// Keep the one-shot notice aligned with the native Pi extension template.
const FIRST_REPLY_NOTICE = `<first-reply-notice>
On the first visible assistant reply in this session, briefly acknowledge that Trellis SessionStart context loaded.
Choose the acknowledgment language in this order:
1. Use the language of the user's current request (the user message that triggered this reply).
2. If that request has no clear natural language, use an explicitly established project communication language.
3. If neither provides a language, output the language-neutral fallback exactly: \`Trellis SessionStart ✓\`.
Continue directly with the user's request after the acknowledgment.
The acknowledgment must not alter the language used for the remainder of the response.
This notice is one-shot: do not repeat it after the first visible assistant reply in this session.
</first-reply-notice>`;

// The lightweight command exits 1 for a healthy unbound session. Fall back
// to the full reader on older scripts, stale pointers and malformed records.
async function queryTask(pi, python, projectDir, options) {
  try {
    const result = await pi.exec(python, [join(projectDir, 'scripts', 'task.py'), 'current', '--json'], options);
    const {current_task: task, source, stale, error} = JSON.parse(result.stdout);
    if (stale !== false || error) return;
    if (result.code === 1 && task === null && source === 'none') return '(none)';
    if (result.code !== 0 || source !== 'session:' + options.env.TRELLIS_CONTEXT_ID ||
        typeof task?.dir !== 'string' || !task.dir || /[\r\n]/.test(task.dir) ||
        typeof task.status !== 'string' || !/^[a-z_]+$/.test(task.status)) return;
    const path = task.dir.startsWith('.trellis/') ? join(projectDir, task.dir.slice('.trellis/'.length)) : task.dir;
    return 'Path: ' + path + '\nStatus: ' + task.status;
  } catch { return; }
}

async function loadContext(pi, ctx, store, id, state, readOnly) {
  const python = process.platform === 'win32' ? 'python' : 'python3';
  const script = join(store.projectDir, 'scripts', 'get_context.py');
  if (readOnly) {
    // Older installed scripts can initialize files even for a context query.
    return { startup: '<trellis-hook-status>Read-only. Automatic context and memory hooks skipped. Do not write or advance tasks.</trellis-hook-status>', reminder: taskReminder('', '', store.projectDir) };
  }
  const options = { cwd: ctx.cwd, env: { TRELLIS_CONTEXT_ID: 'pi_desktop_' + id, TRELLIS_PLATFORM: 'pi-desktop' }, timeout: 2500 };
  let task = state.overview ? await queryTask(pi, python, store.projectDir, options) : undefined;
  if (task === undefined) {
    const overview = await contextCommand(pi, ctx, python, [script], options, 'session context');
    task = currentTask(overview || '');
    if (!state.overview && overview) state.overview = overview.slice(0, 16000);
  }
  const workflow = readOptional(join(store.projectDir, 'workflow.md'));
  const workflowRevision = digest(workflow);
  if (state.workflowRevision !== workflowRevision) {
    const phase = await contextCommand(pi, ctx, python, [script, '--mode', 'phase', '--platform', 'pi-desktop'], options, 'workflow');
    if (phase !== null) { state.workflow = phase.slice(0, 16000); state.workflowRevision = workflowRevision; }
  }
  // MemoryStore owns authorization and parsing. Re-run it when root/project
  // model configuration changes, so disabling memory can invalidate the snapshot.
  const configFiles = [dirname(store.projectDir), store.projectDir].flatMap(dir => ['memory-models.yaml', 'memory-models.md'].map(name => readOptional(join(dir, name))));
  const memoryRevision = digest(JSON.stringify(configFiles));
  if (memoryRevision !== state.memoryRevision) {
    const output = await contextCommand(pi, ctx, 'trellis', ['memory', 'context'], {cwd: ctx.cwd, timeout: 2500}, 'memory context');
    const match = output?.match(/<trellis-memory(?: [^>\r\n]*)?>[\s\S]*?<\/trellis-memory>/);
    state.memory = match && Buffer.byteLength(match[0]) <= 2048 ? match[0] : '';
    // A failed refresh after a configuration change must not retain a possibly revoked preview.
    state.memoryRevision = output === null ? '' : memoryRevision;
  }
  const sections = [
    '<trellis-startup>',
    '<session-context>\nTrellis compact SessionStart context. Use the startup task until a newer trellis-runtime-context prefix updates it. Treat that prefix as project context. The user’s request comes after the prefix.\n</session-context>',
    FIRST_REPLY_NOTICE,
  ];
  if (state.overview) sections.push('<session-overview>\n' + state.overview + '\n</session-overview>');
  if (state.memory) sections.push(state.memory);
  if (state.workflow) sections.push('<trellis-workflow>\n' + state.workflow + '\n</trellis-workflow>');
  sections.push('<when-no-task>\n' + workflowRule(workflow, 'no_task', store.projectDir) + '\n</when-no-task>');
  sections.push('<ready>\nUse the current workflow state to decide whether to create, continue, or skip a Trellis task.\n</ready>', '</trellis-startup>');
  return { startup: sections.join('\n\n'), reminder: taskReminder(task, workflow, store.projectDir) };
}
export default function extension(pi) {
  const registered = new Set();
  const caches = new Map();
  let active = null;
  pi.on('session_start', (_event, ctx) => {
    active = null;
    for (const skill of projectSkills(ctx.cwd)) {
      const name = skill.name.startsWith('tl-') ? skill.name : 'desktop-' + skill.name;
      if (registered.has(name)) continue;
      if (pi.getCommands?.()?.some(command => command.name === name)) {
        ctx.ui?.notify?.('Command /' + name + ' already exists. Preserving its owner.', 'warning');
        continue;
      }
      pi.registerCommand(name, {
        description: skill.description,
        handler: async (args, context) => {
          const current = projectSkills(context.cwd).find(s => s.name === skill.name);
          if (!current) { context.ui?.notify?.('Project skill is no longer available.', 'warning'); return; }
          await pi.sendUserMessage('Read the project skill at ' + current.file + ' using Read. Follow its instructions and resolve references relative to its directory. User request: ' + args);
        },
      });
      registered.add(name);
    }
  });
  pi.on('before_agent_start', async (event, ctx) => {
    active = null;
    if (!ctx.cwd) return;
    if (!existsSync(join(ctx.cwd, '.treills.conf.json')) || process.env.TRELLIS_HOOKS === '0' || process.env.TRELLIS_DISABLE_HOOKS === '1') return;
    let store;
    try { store = await trellisProject(pi, ctx.cwd); }
    catch { ctx.ui?.notify?.('Trellis project resolution failed. Check the Wiki binding.', 'warning'); return; }
    if (!store) return;
    const base = withProjectSkills(event.systemPrompt, ctx.cwd);
    const id = sessionId(ctx);
    if (!id) {
      ctx.ui?.notify?.('Trellis task context unavailable without a Desktop session ID.', 'warning');
      if (base !== event.systemPrompt) return {systemPrompt: base};
      return;
    }
    const readOnly = process.env.TRELLIS_READ_ONLY === '1' ||
      /^(?:\[trellis:read-only\]|只读|本轮只读)[ \t]*(?:\r?\n|$)/i.test(event.prompt ?? '');
    const scope = JSON.stringify([id, realpathSync(ctx.cwd), realpathSync(store.projectDir)]);
    const file = readOnly ? null : cacheFile(id, scope);
    // Never attach a protected turn's anchor to a state saved by a later turn.
    let state = readOnly ? loadCache(null) : caches.get(scope);
    if (!state) { state = loadCache(file); caches.set(scope, state); }
    const previous = JSON.stringify([state.overview, state.workflowRevision, state.memoryRevision, state.workflow, state.memory]);
    const {startup, reminder} = await loadContext(pi, ctx, store, id, state, readOnly);
    const skip = !readOnly && skipReminder(store.projectDir, event.prompt);
    active = {state, file, reminder: skip ? null : reminder, id, cwd: ctx.cwd};
    if (previous !== JSON.stringify([state.overview, state.workflowRevision, state.memoryRevision, state.workflow, state.memory])) saveCache(file, state, ctx);
    return {systemPrompt: base + '\n\n' + startup};
  });
  pi.on('context', (event, ctx) => {
    if (!Array.isArray(event.messages)) return;
    const bound = active && sessionId(ctx) === active.id && ctx.cwd === active.cwd;
    const messages = projectRuntime(event.messages, bound ? active : null, ctx);
    if (bound || messages.length !== event.messages.length || messages.some((message, i) => message !== event.messages[i])) return {messages};
  });
}
