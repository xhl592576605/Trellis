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

test('startup stays stable while changed task reminders replay at their original anchors', async t => {
  const cwd = mkdtempSync(join(tmpdir(), 'desktop-cache-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const previousDataDir = process.env.PI_DESKTOP_DATA_DIR;
  process.env.PI_DESKTOP_DATA_DIR = cwd;
  t.after(() => { if (previousDataDir === undefined) delete process.env.PI_DESKTOP_DATA_DIR; else process.env.PI_DESKTOP_DATA_DIR = previousDataDir; });
  const marker = join(cwd, '.pi-desktop'), project = join(cwd, 'wiki', 'sample');
  const skill = join(marker, 'skills', 'trellis-start'), git = join(cwd, '.git');
  const session = 'cache-session', scratch = join(cwd, 'scratch', session);
  for (const dir of [skill, project, git, scratch]) mkdirSync(dir, { recursive: true });
  writeFileSync(join(skill, 'SKILL.md'), 'Start');
  writeFileSync(join(marker, 'trellis.json'), '{"schemaVersion":1}');
  writeFileSync(join(cwd, '.treills.conf.json'), '{"storage":"wiki","project":"sample"}');
  writeFileSync(join(project, 'project.json'), JSON.stringify({name:'sample', codeRoot:cwd, gitCommonDir:git}));
  writeFileSync(join(project, 'workflow.md'), '[workflow-state:planning]\nPlan first.\n[/workflow-state:planning]\n[workflow-state:in_progress]\nImplement.\n[/workflow-state:in_progress]');
  let task = 'planning', gitState = 'clean', memory = 'remember initial', memoryCalls = 0, phaseCalls = 0, memoryFails = false;
  const base = 'Original\n\nYour scratch directory for this session is ' + String.fromCharCode(96) + scratch + String.fromCharCode(96) + ' (in Bash: $PI_SCRATCH_DIR).';
  const ctx = {cwd, sessionManager:{getSessionId:()=>session}};
  const register = () => {
    const handlers = new Map();
    extension({on:(name,fn)=>handlers.set(name,fn), exec:async (command,args)=>{
      if(command==='git')return {code:0,stdout:'.git'};
      if(command==='trellis'){memoryCalls++;return memoryFails ? {code:143,stdout:''} : {code:0,stdout:memory ? '<trellis-memory>'+memory+'</trellis-memory>' : ''};}
      if(args.includes('phase')){phaseCalls++;return {code:0,stdout:'Phase index'};}
      return {code:0,stdout:'Overview '+gitState+'\n## CURRENT TASK\nPath: tasks/example\nStatus: '+task+'\n\n## ACTIVE TASKS\nOther tasks'};
    }});
    return handlers;
  };
  let handlers=register();
  const start=()=>handlers.get('before_agent_start')({systemPrompt:base},ctx);
  const projectMessages=async messages=>(await handlers.get('context')({messages},ctx))?.messages ?? messages;
  const u1={role:'user',content:'start',timestamp:1}, a1={role:'assistant',content:[],timestamp:2};
  const u2={role:'user',content:'continue',timestamp:3}, u3={role:'user',content:'implement',timestamp:4};
  const first=(await start()).systemPrompt;
  const firstMessages=await projectMessages([u1]);
  assert.equal(firstMessages.length,2);
  assert.match(firstMessages[1].content,/Plan first/);
  assert.deepEqual(await projectMessages(firstMessages),firstMessages);
  gitState='modified';memory='new memory';
  assert.equal((await start()).systemPrompt,first);
  const second=await projectMessages([u1,a1,u2]);
  assert.deepEqual(second.slice(0,2),firstMessages);
  assert.equal(second.length,4);
  task='in_progress';
  assert.equal((await start()).systemPrompt,first);
  const third=await projectMessages([u1,a1,u2,u3]);
  assert.deepEqual(third.slice(0,4),second);
  assert.match(third.at(-1).content,/Implement/);
  assert.equal(memoryCalls,1);assert.equal(phaseCalls,1);
  handlers=register();
  assert.equal((await start()).systemPrompt,first);
  assert.deepEqual(await projectMessages([u1,a1,u2,u3]),third);
  assert.equal(memoryCalls,1);assert.equal(phaseCalls,1);
  // Retrying the same user turn may observe a changed task. Keep earlier
  // anchors intact while updating only the retried turn's reminder.
  task='planning';
  await start();
  const retry=await projectMessages([u1,a1,u2,u3]);
  assert.deepEqual(retry.slice(0,4),third.slice(0,4));
  assert.match(retry.at(-1).content,/Plan first/);
  task='in_progress';
  await start();
  assert.deepEqual(await projectMessages([u1,a1,u2,u3]),third);
  const u4={role:'user',content:'after compact',timestamp:5};
  await start();
  const compacted=await projectMessages([u4]);
  assert.equal(compacted.length,2);assert.match(compacted[1].content,/Implement/);
  writeFileSync(join(cwd,'wiki','memory-models.yaml'),'enabled: false');memory='';
  const disabled=(await start()).systemPrompt;
  assert.doesNotMatch(disabled,/<trellis-memory>/);
  assert.equal(memoryCalls,2);
  // Configuration changes invalidate the old preview. A failure stays outside
  // the prompt and is retried until the first successful snapshot.
  writeFileSync(join(cwd,'wiki','memory-models.yaml'),'enabled: true');
  memoryFails=true;
  assert.equal((await start()).systemPrompt,disabled);
  memoryFails=false;memory='fresh memory';
  const refreshed=(await start()).systemPrompt;
  assert.match(refreshed,/<trellis-memory>fresh memory<\/trellis-memory>/);
  assert.equal((await start()).systemPrompt,refreshed);
  assert.equal(memoryCalls,4);
  const summary={role:'compactionSummary',summary:'prior work',timestamp:6};
  const compactedSummary=await projectMessages([summary]);
  assert.equal(compactedSummary.length,2);assert.match(compactedSummary[1].content,/Implement/);
  assert.deepEqual(await projectMessages(compactedSummary),compactedSummary);
  const unrelated={...ctx,sessionManager:{getSessionId:()=> 'other-session'}};
  assert.deepEqual((await handlers.get('context')({messages:third},unrelated)).messages,[u1,a1,u2,u3]);
  writeFileSync(join(project,'project.json'),JSON.stringify({name:'sample',codeRoot:cwd,gitCommonDir:project}));
  assert.match((await start()).systemPrompt,/Project resolution failed/);
  assert.deepEqual(await projectMessages(third),[u1,a1,u2,u3]);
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
