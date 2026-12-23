import { readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { join, relative, isAbsolute, resolve } from 'node:path';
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

async function trellisContext(pi, ctx) {
  if (process.env.TRELLIS_HOOKS === '0' || process.env.TRELLIS_DISABLE_HOOKS === '1') return '\n<trellis-hook-status>Hooks disabled by environment.</trellis-hook-status>';
  let store;
  try { store = await trellisProject(pi, ctx.cwd); } catch (error) { return '\n<trellis-hook-status>Project resolution failed: ' + String(error.message).slice(0, 400) + '</trellis-hook-status>'; }
  if (!store) return '\n<trellis-hook-status>Project marker unavailable.</trellis-hook-status>';
  const id = sessionId(ctx);
  if (!id) return '\nRead the project trellis-start skill to load context using the session-bound Bash tool.';
  const python = process.platform === 'win32' ? 'python' : 'python3';
  const script = join(store.projectDir, 'scripts', 'get_context.py');
  const options = { cwd: ctx.cwd, env: { TRELLIS_CONTEXT_ID: 'pi_desktop_' + id, TRELLIS_PLATFORM: 'pi-desktop' }, timeout: 2500 };
  const sections = [];
  for (const [tag, args] of [['session-overview', []], ['trellis-workflow', ['--mode', 'phase', '--platform', 'pi-desktop']]]) {
    try {
      const result = await pi.exec(python, [script, ...args], options);
      if (result.code === 0 && result.stdout.trim()) sections.push('<' + tag + '>\n' + result.stdout.trim().slice(0, 16000) + '\n</' + tag + '>');
      else sections.push('<trellis-hook-status>' + tag + ' command failed (' + result.code + '): ' + String(result.stderr ?? '').slice(0, 300) + '</trellis-hook-status>');
    } catch (error) { sections.push('<trellis-hook-status>' + tag + ' failed: ' + String(error.message).slice(0, 200) + '</trellis-hook-status>'); }
  }
  try {
    const result = await runTrellis(pi, ['memory', 'context'], { cwd: ctx.cwd, timeout: 2500 });
    const match = result.stdout.match(/<trellis-memory(?: [^>\r\n]*)?>[\s\S]*?<\/trellis-memory>/);
    if (result.code === 0 && match && Buffer.byteLength(match[0]) <= 2048) sections.push(match[0]);
    else if (result.code !== 0) sections.push('<trellis-hook-status>Memory context command failed (' + result.code + ').</trellis-hook-status>');
  } catch (error) { sections.push('<trellis-hook-status>Memory context failed: ' + String(error.message).slice(0, 200) + '</trellis-hook-status>'); }
  sections.push('Use the current workflow state to decide the next action. Load detailed project specs and task artifacts on demand.');
  return '\n\n' + sections.join('\n\n');
}
export default function extension(pi) {
  const registered = new Set();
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
    const skills = projectSkills(ctx.cwd);
    if (!skills.length) return;
    const catalog = skills.map(s => '- ' + s.name + ': ' + s.description + ' (' + s.file + ')').join('\n');
    const context = await trellisContext(pi, ctx);
    return { systemPrompt: event.systemPrompt + '\n\nProject-local Desktop skills: prefer these exact project files for matching requests, including when shared skills have the same name. Use Read on demand; resolve references relative to the skill directory.\n' + catalog + context };
  });
  pi.on('agent_settled', async (event, ctx) => {
    if (event?.aborted || event?.reason === 'aborted' || event?.reason === 'error') return;
    if (process.env.TRELLIS_HOOKS === '0' || process.env.TRELLIS_DISABLE_HOOKS === '1') return;
    try { if (!await trellisProject(pi, ctx.cwd)) return; } catch { return; }
    const id = sessionId(ctx);
    if (!id) return;
    try { await runTrellis(pi, ['memory', 'hook', 'pi-desktop', id], { cwd: ctx.cwd, timeout: 20000 }); } catch { /* The next successful checkpoint can retry. */ }
  });
}
