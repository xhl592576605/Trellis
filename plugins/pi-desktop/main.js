const { spawn } = require('node:child_process');
const { createInterface } = require('node:readline');
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');

const commandId = 'trellis.project-loader.memory';
const children = new Set();
const running = new Set();
const seen = new Set();
const latest = new Map();
let loaded = false;
let openedProject;

async function projectChoices() {
  const projects = await pi.projects.list();
  return projects.flatMap(project => [project.primaryPath, ...(project.roots || []).map(root => root.path)])
    .filter((project, index, all) => typeof project === 'string' && all.indexOf(project) === index && fs.existsSync(path.join(project, '.pi-desktop', 'trellis.json')));
}

async function activeProject() {
  const session = await pi.session.getActive();
  const workspace = session?.projectPath ? null : await pi.workspace.get();
  return { project: session?.projectPath || (workspace?.remote ? null : workspace?.path), session };
}

async function availableModels() {
  try { return await pi.models.list(); } catch { return []; }
}
function modelArgs(models) {
  return ['--models', JSON.stringify(models.map(({key, providerName, modelId}) => ({key, providerName, modelId})))];
}

// The CLI owns authorization, source attribution, evidence and checkpoint writes.
function cli(args, onRequest) {
  return new Promise((resolve, reject) => {
    // GUI-launched plugin processes can omit SHELL and the user's Node PATH.
    const shell = process.env.SHELL || (process.platform !== 'win32' ? os.userInfo().shell : undefined);
    const login = process.platform !== 'win32' && /[/\\](zsh|bash)$/.test(shell || '');
    const child = spawn(login ? shell : 'trellis', login ? ['-lic', 'exec trellis "$@"', 'trellis', ...args] : args, {
      cwd: os.homedir(), stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true,
    });
    children.add(child);
    child.stderr.resume();
    child.stdin.on('error', () => {});
    const reader = createInterface({ input: child.stdout, crlfDelay: Infinity });
    let result;
    let requested = false;
    let modelError;
    const timer = setTimeout(() => child.kill(), onRequest ? 120000 : 20000);
    reader.on('line', async line => {
      let value;
      try { value = JSON.parse(line); } catch { return; }
      if (onRequest && typeof value.evidence === 'string' && typeof value.system === 'string' && typeof value.model === 'string') {
        if (requested || !loaded) { child.stdin.end(); return; }
        requested = true;
        try {
          const reply = await onRequest(value);
          if (loaded && children.has(child)) child.stdin.end(JSON.stringify(reply) + '\n');
        } catch (error) {
          modelError = typeof error?.code === 'string' && /^[A-Z_]{1,64}$/.test(error.code) ? error.code : 'MODEL_FAILED';
          child.stdin.end();
        }
      } else result = onRequest ? value.result ?? result : value;
    });
    child.once('error', error => reject(new Error(error.code === 'ENOENT' ? '找不到 Trellis CLI，请检查全局安装及登录 Shell 的 PATH。' : 'Trellis CLI 启动失败。')));
    child.once('close', code => {
      clearTimeout(timer);
      children.delete(child);
      reader.close();
      if (code !== 0 || !result) reject(new Error('Trellis CLI failed; check the installed CLI version and project binding.'));
      else resolve(modelError ? { ...result, reason: modelError } : result);
    });
  });
}

async function onTurnEnded(event) {
  const { sessionId, turnId, reason } = event;
  if (process.env.TRELLIS_READ_ONLY === '1') return;
  if (!loaded || reason !== 'completed' || !/^[a-zA-Z0-9_-]{4,160}$/.test(sessionId || '') || !turnId) return;
  const key = JSON.stringify([sessionId, turnId]);
  if (seen.has(key) || running.has(sessionId)) return;
  seen.add(key);
  if (seen.size > 512) seen.delete(seen.values().next().value);
  running.add(sessionId);
  const state = { status: 'checking', requested: false, time: new Date().toISOString() };
  latest.set(sessionId, state);
  if (latest.size > 512) latest.delete(latest.keys().next().value);
  try {
    const models = await availableModels();
    const result = await cli(['memory', 'desktop-hook', ...modelArgs(models), sessionId], async request => {
      if (!loaded) throw new Error('Plugin unloaded');
      state.status = 'extracting';
      state.requested = true;
      const reply = await pi.agent.complete({
        modelKey: request.model, system: request.system,
        messages: [{ role: 'user', content: request.evidence }],
        includeSessionContext: false,
      });
      return { text: reply.text, model: reply.modelKey, usage: {} };
    });
    Object.assign(state, result);
  } catch { state.status = 'failed'; state.reason = 'CLI or project binding failed'; }
  finally { running.delete(sessionId); }
}

async function onPanelInvoke(channel, payload) {
  if (!loaded) throw new Error('Plugin unloaded');
  const projects = await projectChoices();
  if (channel === 'memory.overview') {
    const models = await availableModels();
    return { projects: await Promise.all(projects.map(async project => {
      try {
        const settings = await cli(['memory', 'desktop-settings', ...modelArgs(models), project]);
        const last = [...latest.values()].filter(state => state.project === project).sort((a,b) => b.time.localeCompare(a.time))[0];
        return {project, ...settings, last};
      } catch { return {project, error: '配置读取失败'}; }
    })) };
  }
  if (channel === 'memory.projects') return { projects };
  const active = await activeProject();
  const project = payload?.project ?? openedProject ?? active.project;
  if (!projects.includes(project)) {
    if (channel === 'memory.status') return { projects };
    throw new Error('Select an initialized Trellis project first.');
  }
  const models = await availableModels();
  const args = ['memory', 'desktop-settings', ...modelArgs(models), project];
  if (channel === 'memory.save' || channel === 'memory.pause' || channel === 'memory.resume') {
    if (payload?.project !== project || typeof payload.wiki !== 'string') throw new Error('Project changed; refresh the panel.');
    args.push('--wiki', payload.wiki);
    if (channel === 'memory.save') {
      if (!models.some(model => model.key === payload.model)) throw new Error('Select an available model.');
      args.push('--model', payload.model);
      if (payload.root === true) args.push('--root');
      if (payload.autoPublish === false) args.push('--no-auto-publish');
    } else args.push(channel === 'memory.pause' ? '--pause' : '--resume');
    if (!(await projectChoices()).includes(project)) throw new Error('Project changed; refresh the panel.');
  } else if (channel !== 'memory.status') throw new Error('Unknown panel action');
  const settings = await cli(args);
  const sessionId = active.session?.projectPath === project ? active.session.sessionId : undefined;
  return { ...settings, projects, project, sessionId,
    last: [...latest.values()].filter(state => state.project === project).sort((a,b) => b.time.localeCompare(a.time))[0], models: models.map(({key, providerName, modelId, label}) => ({key, providerName, modelId, label})) };
}

async function onLoad() {
  loaded = true;
  pi.events.on('session:turnEnded', onTurnEnded);
  await pi.commands.register({ id: commandId, title: 'Trellis Wiki: Memory / 记忆设置', keywords: ['trellis', 'memory', '记忆'], run: async () => {
    openedProject = (await activeProject()).project;
    await pi.ui.openPanel();
  } });
}

async function onUnload() {
  loaded = false;
  pi.events.off('session:turnEnded', onTurnEnded);
  for (const child of children) child.kill();
  await pi.commands.unregister(commandId);
}

module.exports = { onLoad, onUnload, onPanelInvoke };
