import { readdirSync, readFileSync, realpathSync, statSync, lstatSync, writeFileSync, renameSync, unlinkSync } from 'node:fs';
import { join, relative, isAbsolute, resolve, dirname } from 'node:path';
import { homedir } from 'node:os';
import { createHash, randomUUID } from 'node:crypto';
import { readExternalStore } from './external-store.mjs';

function inside(root, file) {
  const rel = relative(root, file);
  return rel !== '..' && !rel.startsWith('../') && !rel.startsWith('..\\') && !isAbsolute(rel);
}

export function projectSkills(cwd) {
  if (!cwd) return [];
  try {
    const project = realpathSync(cwd);
    const root = realpathSync(join(project, '.pi-desktop', 'skills'));
    if (!inside(project, root)) return [];
    const result = [];
    for (const entry of readdirSync(root, { withFileTypes: true }).sort((a,b) => a.name.localeCompare(b.name)).slice(0, 256)) {
      if (!entry.isDirectory() || !/^[a-z][a-z0-9-]{0,79}$/.test(entry.name)) continue;
      try {
        const file = realpathSync(join(root, entry.name, 'SKILL.md'));
        if (!inside(root, file) || !statSync(file).isFile() || statSync(file).size > 128 * 1024) continue;
        const body = readFileSync(file, 'utf8');
        const description = body.match(/^---\r?\n[\s\S]*?^description:\s*([^\r\n]+)/m)?.[1]?.trim().slice(0, 240) || entry.name;
        result.push({ name: entry.name, file: join('.pi-desktop','skills',entry.name,'SKILL.md'), description });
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
  let marker;
  try { marker = JSON.parse(readFileSync(join(cwd, '.pi-desktop', 'trellis.json'), 'utf8')); } catch { return null; }
  if (marker.schemaVersion !== 1) throw new Error('Unsupported project marker schema');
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
      if (value.version === 1 && typeof value.overview === 'string' && typeof value.workflow === 'string' &&
          typeof value.memory === 'string' && typeof value.workflowRevision === 'string' &&
          typeof value.memoryRevision === 'string' && Array.isArray(value.entries) &&
          value.entries.every(entry => /^[a-f0-9]{64}$/.test(entry.anchor) && typeof entry.content === 'string' && Number.isFinite(entry.timestamp))) return value;
    }
  } catch { /* Missing or invalid scratch data can be rebuilt. */ }
  return { version: 1, overview: '', workflow: '', memory: '', workflowRevision: '', memoryRevision: '', entries: [] };
}

function saveCache(file, state, ctx) {
  if (!file) return;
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

function taskReminder(overview, workflow, projectDir) {
  const task = overview.match(/^## CURRENT TASK\r?\n([\s\S]*?)(?=^## |$(?![\s\S]))/m)?.[1]?.trim();
  if (!task) return '<trellis-runtime-context>Current task context unavailable. Resolve the active task for this session using Trellis before proceeding.</trellis-runtime-context>';
  const status = task === '(none)' ? 'no_task' : task.match(/^Status: ([^\r\n]+)$/m)?.[1] || 'task_error';
  const breadcrumbs = [...workflow.matchAll(/\[workflow-state:([A-Za-z0-9_-]+)\]\s*\n([\s\S]*?)\n\s*\[\/workflow-state:\1\]/g)];
  const body = breadcrumbs.find(match => match[1] === status)?.[2]?.trim() || 'Refer to workflow.md for current step.';
  // Match the shared hook's external-Wiki path rendering, including shell quoting.
  const rendered = body.replace(/(?<![\w/\\])(?:\.\/)?\.trellis\/([^\s`"'<>]+)/g, (_, path) => {
    const target = join(projectDir, path);
    if (process.platform === 'win32') return '"' + target + '"';
    return /^[\w@%+=:,./-]+$/.test(target) ? target : "'" + target.replaceAll("'", "'\"'\"'") + "'";
  });
  return '<trellis-runtime-context>\n<current-task>\n' + task + '\n</current-task>\n<workflow-state>\nStatus: ' + status + '\n' + rendered + '\n</workflow-state>\nUse this latest task state; read live project details on demand.\n</trellis-runtime-context>';
}

function projectRuntime(messages, active, ctx) {
  // Projection is request-local. Rebuild from original anchors on every call,
  // including tool continuations, rather than accumulating copies in messages.
  const original = messages.filter(message => message.role !== 'custom' || message.customType !== contextType);
  const { state, file, reminder } = active;
  const entries = new Map(state.entries.map(entry => [entry.anchor, entry]));
  const anchors = original.map(anchor);
  const latest = anchors.findLastIndex(Boolean);
  if (latest < 0) return original;
  const retained = anchors.slice(0, latest + 1).map(key => entries.get(key)).filter(Boolean);
  const previous = retained.at(-1);
  if (previous?.content !== reminder) {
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
  return original.flatMap((message, index) => {
    const entry = entries.get(anchors[index]);
    return entry ? [message, { role: 'custom', customType: contextType, content: entry.content, display: false, timestamp: entry.timestamp }] : [message];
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

async function loadContext(pi, ctx, store, id, state) {
  const python = process.platform === 'win32' ? 'python' : 'python3';
  const script = join(store.projectDir, 'scripts', 'get_context.py');
  const options = { cwd: ctx.cwd, env: { TRELLIS_CONTEXT_ID: 'pi_desktop_' + id, TRELLIS_PLATFORM: 'pi-desktop' }, timeout: 2500 };
  const overview = await contextCommand(pi, ctx, python, [script], options, 'session context');
  // Freeze the full overview on the first successful read. Only the small task
  // reminder is refreshed each turn, and later snapshots override the initial one.
  if (!state.overview && overview) state.overview = overview.slice(0, 16000);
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
  const sections = ['<trellis-startup>', 'This is the session-start snapshot. Use the latest trellis-runtime-context message for the current task and workflow state; query live project details and memory on demand.'];
  if (state.overview) sections.push('<session-overview>\n' + state.overview + '\n</session-overview>');
  if (state.workflow) sections.push('<trellis-workflow>\n' + state.workflow + '\n</trellis-workflow>');
  if (state.memory) sections.push(state.memory);
  sections.push('</trellis-startup>');
  return { startup: sections.join('\n\n'), reminder: taskReminder(overview || '', workflow, store.projectDir) };
}
export default function extension(pi) {
  const registered = new Set();
  const caches = new Map();
  let active = null;
  pi.on('session_start', (_event, ctx) => {
    for (const skill of projectSkills(ctx.cwd)) {
      if (registered.has(skill.name)) continue;
      pi.registerCommand('desktop-' + skill.name, {
        description: skill.description,
        handler: async (args, context) => {
          const current = projectSkills(context.cwd).find(s => s.name === skill.name);
          if (!current) { context.ui?.notify?.('Project skill is no longer available.', 'warning'); return; }
          await pi.sendUserMessage('Read the project skill at ' + current.file + ' using Read. Follow its instructions and resolve references relative to its directory. User request: ' + args);
        },
      });
      registered.add(skill.name);
    }
  });
  pi.on('before_agent_start', async (event, ctx) => {
    active = null;
    const skills = projectSkills(ctx.cwd);
    if (!skills.length) return;
    const catalog = skills.map(s => '- ' + s.name + ': ' + s.description + ' (' + s.file + ')').join('\n');
    const base = event.systemPrompt + '\n\nProject-local Desktop skills: prefer these exact project files for matching requests, including when shared skills have the same name. Use Read on demand; resolve references relative to the skill directory.\n' + catalog;
    if (process.env.TRELLIS_HOOKS === '0' || process.env.TRELLIS_DISABLE_HOOKS === '1') return {systemPrompt: base + '\n<trellis-hook-status>Hooks disabled by environment.</trellis-hook-status>'};
    let store;
    try { store = await trellisProject(pi, ctx.cwd); }
    catch { return {systemPrompt: base + '\n<trellis-hook-status>Project resolution failed. Check the Trellis project binding.</trellis-hook-status>'}; }
    if (!store) return {systemPrompt: base + '\n<trellis-hook-status>Project marker unavailable.</trellis-hook-status>'};
    const id = sessionId(ctx);
    if (!id) return {systemPrompt: base + '\nRead the project trellis-start skill to load context using the session-bound Bash tool.'};
    const scope = JSON.stringify([id, realpathSync(ctx.cwd), realpathSync(store.projectDir)]);
    const file = cacheFile(id, scope);
    let state = caches.get(scope);
    if (!state) { state = loadCache(file); caches.set(scope, state); }
    const previous = JSON.stringify([state.overview, state.workflowRevision, state.memoryRevision, state.workflow, state.memory]);
    const {startup, reminder} = await loadContext(pi, ctx, store, id, state);
    active = {state, file, reminder, id, cwd: ctx.cwd};
    if (previous !== JSON.stringify([state.overview, state.workflowRevision, state.memoryRevision, state.workflow, state.memory])) saveCache(file, state, ctx);
    return {systemPrompt: base + '\n\n' + startup};
  });
  pi.on('context', (event, ctx) => {
    if (!Array.isArray(event.messages)) return;
    if (!active || sessionId(ctx) !== active.id || ctx.cwd !== active.cwd) {
      const messages = event.messages.filter(message => message.role !== "custom" || message.customType !== contextType);
      if (messages.length !== event.messages.length) return {messages};
      return;
    }
    return {messages: projectRuntime(event.messages, active, ctx)};
  });
}
