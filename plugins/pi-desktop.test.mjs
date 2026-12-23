import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import extension, { projectSkills } from './pi-desktop/extension.mjs';
import { readFileSync } from 'node:fs';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import vm from 'node:vm';
import { createRequire } from 'node:module';

test('project skills and commands resolve against the invoking workspace', async () => {
  const root = mkdtempSync(join(tmpdir(), 'desktop-skills-'));
  try {
    const a = join(root, 'a');
    const b = join(root, 'b');
    for (const [cwd, description] of [[a, 'alpha'], [b, 'beta']]) {
      const dir = join(cwd, '.pi-desktop', 'skills', 'trellis-start');
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, 'SKILL.md'), '---\nname: trellis-start\ndescription: ' + description + '\n---\n');
    }
    assert.equal(projectSkills(a)[0].description, 'alpha');
    assert.equal(projectSkills(b)[0].description, 'beta');
    const handlers = new Map();
    const commands = new Map();
    const messages = [];
    extension({ on: (name, handler) => handlers.set(name, handler), registerCommand: (name, command) => commands.set(name, command), sendUserMessage: async message => messages.push(message) });
    handlers.get('session_start')({}, { cwd: a });
    const context = await handlers.get('before_agent_start')({ systemPrompt: 'original' }, { cwd: b });
    assert.match(context.systemPrompt, /beta/);
    assert.doesNotMatch(context.systemPrompt, /alpha/);
    assert.doesNotMatch(context.systemPrompt, /<session-overview>|<trellis-memory>/);
    await commands.get('desktop-trellis-start').handler('hello', { cwd: b });
    assert.match(messages[0], /SKILL.md/);
    assert.match(messages[0], /hello/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('only the bound workspace runs context hooks using the Desktop session ID', async () => {
  const cwd = mkdtempSync(join(tmpdir(), 'desktop-context-'));
  try {
    const marker = join(cwd, '.pi-desktop');
    const skill = join(marker, 'skills', 'trellis-start');
    const project = join(cwd, 'wiki', 'sample');
    const git = join(cwd, '.git');
    for (const dir of [skill, project, git]) mkdirSync(dir, { recursive: true });
    writeFileSync(join(skill, 'SKILL.md'), 'Start');
    writeFileSync(join(marker, 'trellis.json'), '{"schemaVersion":1}');
    writeFileSync(join(cwd, '.treills.conf.json'), '{"storage":"wiki","project":"sample"}');
    const binding = join(project, 'project.json');
    const bind = gitCommonDir => writeFileSync(binding, JSON.stringify({ name: 'sample', codeRoot: cwd, gitCommonDir }));
    const handlers = new Map();
    const calls = [];
    extension({
      on: (name, handler) => handlers.set(name, handler),
      exec: async (command, args, options) => {
        calls.push({ command, args, options });
        const stdout = command === 'git' ? '.git' : command === 'trellis' ? '<trellis-memory>ok</trellis-memory>' : 'sample';
        return { code: 0, stdout };
      },
    });
    const ctx = { cwd, sessionManager: { getSessionId: () => 'sample-session' } };
    const start = () => handlers.get('before_agent_start')({ systemPrompt: 'original' }, ctx);
    bind(project);
    assert.match((await start()).systemPrompt, /Project resolution failed/);
    assert.deepEqual(calls.map(c => c.command), ['git']);
    bind(git);
    const { systemPrompt } = await start();
    assert.match(systemPrompt, /^original.*<session-overview>.*<trellis-workflow>.*<trellis-memory>/s);
    assert.equal(calls[2].options.env.TRELLIS_CONTEXT_ID, 'pi_desktop_sample-session');
    assert.deepEqual(calls[4].args, ['memory', 'context']);
    assert.equal(handlers.has('agent_settled'), false);
    assert.equal(calls.length, 5);
  } finally { rmSync(cwd, { recursive: true, force: true }); }
});

test('main plugin processes completed event owners once using isolated model evidence', async () => {
  const handlers = new Map();
  const calls = [];
  const requests = [];
  const replies = [];
  const require = createRequire(import.meta.url);
  const fakeSpawn = (_command, args) => {
    calls.push(args);
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.stdin = new PassThrough();
    child.kill = () => child.emit('close', 1);
    const session = args.at(-1);
    if (session === 'session-a') {
      child.stdin.on('data', data => replies.push(JSON.parse(String(data))));
      child.stdin.on('end', () => {
        child.stdout.end(JSON.stringify({ result: { status: 'completed', candidates: 1 } }) + '\n');
        setImmediate(() => child.emit('close', 0));
      });
      setImmediate(() => child.stdout.write(JSON.stringify({ model: 'provider/model', system: 'observer', evidence: 'sanitized evidence' }) + '\n'));
    } else setImmediate(() => {
      child.stdout.end(JSON.stringify({ result: { status: 'skipped', reason: 'model not authorized' } }) + '\n');
      setImmediate(() => child.emit('close', 0));
    });
    return child;
  };
  const sandbox = { module: { exports: {} }, process, setTimeout, clearTimeout,
    require: name => name === 'node:child_process' ? {spawn: fakeSpawn} : require(name),
    pi: { events: {on: (name, handler) => handlers.set(name, handler), off: name => handlers.delete(name)},
      commands: {register: async () => {}, unregister: async () => {}},
      session: {getActive: () => { throw new Error('background event must not read foreground'); }},
      agent: {complete: async request => { requests.push(request); return {text: '{"candidates":[]}', modelKey: request.modelKey}; }}
    }
  };
  vm.runInNewContext(readFileSync(new URL('./pi-desktop/main.js', import.meta.url), 'utf8'), sandbox);
  const plugin = sandbox.module.exports;
  await plugin.onLoad();
  const handler = handlers.get('session:turnEnded');
  try {
    await handler({sessionId:'session-a', turnId:'1', reason:'aborted'});
    await handler({sessionId:'session-a', turnId:'1', reason:'error'});
    assert.equal(calls.length, 0);
    const event = {sessionId:'session-a', turnId:'2', reason:'completed'};
    await Promise.all([handler(event), handler(event)]);
    await handler(event);
    await handler({sessionId:'session-b', turnId:'3', reason:'completed'});
    assert.equal(calls.length, 2);
    assert.equal(calls[0].at(-1), 'session-a');
    assert.equal(calls[1].at(-1), 'session-b');
    assert.equal(requests.length, 1);
    assert.equal(requests[0].includeSessionContext, false);
    assert.equal(requests[0].messages[0].content, 'sanitized evidence');
    assert.equal(requests[0].modelKey, 'provider/model');
    assert.equal(replies[0].model, 'provider/model');
  } finally { await plugin.onUnload(); }
  assert.equal(handlers.size, 0);
});

test('memory panel loads explicit projects without an active chat or workspace', async () => {
  const project = mkdtempSync(join(tmpdir(), 'desktop-panel-'));
  mkdirSync(join(project, '.pi-desktop'));
  writeFileSync(join(project, '.pi-desktop', 'trellis.json'), '{"schemaVersion":1}');
  const require = createRequire(import.meta.url);
  const calls = [];
  const fakeSpawn = (_command, args) => {
    calls.push(args);
    const child = new EventEmitter();
    child.stdout = new PassThrough(); child.stderr = new PassThrough(); child.stdin = new PassThrough();
    child.kill = () => child.emit('close', 1);
    setImmediate(() => {
      child.stdout.end(JSON.stringify({wiki: '/wiki/sample', enabled: true, authorized: false}) + '\n');
      setImmediate(() => child.emit('close', 0));
    });
    return child;
  };
  let command;
  const sandbox = { module: {exports: {}}, process, setTimeout, clearTimeout,
    require: name => name === 'node:child_process' ? {spawn: fakeSpawn} : require(name),
    pi: { events: {on() {}, off() {}}, commands: {register: async def => {command = def;}, unregister: async () => {}},
      session: {getActive: async () => null}, workspace: {get: async () => null},
      projects: {list: async () => [{primaryPath: project, roots: []}]}, ui: {openPanel: async () => {}},
      models: {list: async () => [{key:'provider/model', providerName:'provider', modelId:'model'}]},
    }
  };
  vm.runInNewContext(readFileSync(new URL('./pi-desktop/main.js', import.meta.url), 'utf8'), sandbox);
  const plugin = sandbox.module.exports;
  try {
    await plugin.onLoad(); await command.run();
    const choices = await plugin.onPanelInvoke('memory.status');
    assert.equal(choices.projects[0], project); assert.equal(calls.length, 0);
    const settings = await plugin.onPanelInvoke('memory.status', {project});
    assert.equal(settings.project, project); assert.equal(settings.models[0].key, 'provider/model');
    assert.equal(calls[0].at(-1), project);
    await assert.rejects(plugin.onPanelInvoke('memory.save', {project:'/unlisted', wiki:'/wiki/sample', model:'provider/model'}));
    assert.equal(calls.length, 1);
    await plugin.onPanelInvoke('memory.save', {project, wiki:settings.wiki, model:'provider/model'});
    assert.ok(calls[1].includes(project)); assert.ok(calls[1].includes('--model'));
    const overview = await plugin.onPanelInvoke('memory.overview');
    assert.equal(overview.projects[0].project, project);
    assert.equal(overview.projects[0].enabled, true);
  } finally { await plugin.onUnload(); rmSync(project, {recursive:true, force:true}); }
});
