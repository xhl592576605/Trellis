import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readdirSync, realpathSync, writeFileSync, rmSync } from 'node:fs';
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
      const dir = join(cwd, '.pi-desktop', 'skills', 'tl-start');
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, 'SKILL.md'), '---\nname: tl-start\ndescription: ' + description + '\n---\n');
    }
    assert.equal(projectSkills(a)[0].description, 'alpha');
    assert.equal(projectSkills(b)[0].description, 'beta');
    const handlers = new Map();
    const commands = new Map();
    const messages = [];
    extension({ on: (name, handler) => handlers.set(name, handler), registerCommand: (name, command) => commands.set(name, command), sendUserMessage: async message => messages.push(message) });
    handlers.get('session_start')({}, { cwd: a });
    const context = await handlers.get('before_agent_start')({ systemPrompt: 'original' }, { cwd: b });
    assert.equal(context, undefined, 'leftover Desktop skills alone do not enable Trellis');
    assert.deepEqual([...commands.keys()], ['tl-start']);
    await commands.get('tl-start').handler('hello', { cwd: b });
    assert.match(messages[0], /SKILL.md/);
    assert.match(messages[0], /hello/);
    handlers.get('session_start')({}, { cwd: b });
    await commands.get('tl-start').handler('中文 项目 --check', { cwd: b });
    assert.equal(messages.length, 2);
    assert.ok(messages[1].includes(join(b, '.pi-desktop')));
    assert.ok(messages[1].endsWith('中文 项目 --check'));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('short commands preserve user files and existing host commands', async t => {
  const cwd = mkdtempSync(join(tmpdir(), 'desktop-collision-'));
  t.after(() => rmSync(cwd, {recursive:true, force:true}));
  const commands = new Map(), handlers = new Map();
  for (const id of ['tl-check', 'trellis-check', 'tl-start', 'tl-ledger', 'personal']) {
    const root = join(cwd, '.pi-desktop', 'skills', id);
    mkdirSync(root, {recursive:true});
    const body = id === 'tl-check' ? '<!-- trellis:short-alias -->\nRead ../trellis-check/SKILL.md' : id;
    writeFileSync(join(root, 'SKILL.md'), body);
  }
  extension({on:(name,fn)=>handlers.set(name,fn), getCommands:()=>[{name:'tl-start'}],
    registerCommand:(name,command)=>commands.set(name,command)});
  handlers.get('session_start')({}, {cwd});
  assert.deepEqual([...commands.keys()].sort(), ['desktop-personal', 'tl-ledger']);
  assert.deepEqual(projectSkills(cwd).map(s => s.name).sort(), ['personal', 'tl-ledger', 'tl-start']);
});

test('only unregistered Desktop files use Read in both raw and formatted prompts', async t => {
  const cwd = mkdtempSync(join(tmpdir(), 'desktop-catalog-'));
  t.after(() => rmSync(cwd, {recursive:true, force:true}));
  const add = (name, description) => {
    const dir = join(cwd, '.pi-desktop', 'skills', name);
    mkdirSync(dir, {recursive:true});
    writeFileSync(join(dir, 'SKILL.md'), '---\ndescription: ' + description + '\n---\nprivate body');
  };
  add('tl-check', 'registered duplicate');
  add('tl-start', '>-\n  Load <session> &\n  review tasks.\nother: value');
  add('trellis-doc', '"Quoted: text"');
  const handlers = new Map();
  writeFileSync(join(cwd, '.treills.conf.json'), '{"storage":"wiki","project":"sample"}');
  mkdirSync(join(cwd, 'wiki', 'sample'), {recursive:true});
  writeFileSync(join(cwd, 'wiki', 'sample', 'project.json'), JSON.stringify({name:'sample',codeRoot:cwd}));
  extension({on:(name, fn) => handlers.set(name, fn), exec:async () => ({code:0,stdout:''})});
  const start = async systemPrompt => (await handlers.get('before_agent_start')({systemPrompt}, {cwd}))?.systemPrompt ?? systemPrompt;
  const raw = '# Skills\n\nPlugins have taught you the following skills.\n\n- `tl-check` — Check\n\n# Project instructions\n\n- `tl-start` — example';
  const xml = '<skills>\nGuide\n\n<available_skills>\n  <skill>\n    <id>tl-check</id>\n  </skill>\n</available_skills>\n</skills>\n\n<cwd>here</cwd>';
  for (const prompt of [raw, xml]) {
    const output = await start(prompt);
    assert.equal(await start(output), output);
    assert.doesNotMatch(output, /registered duplicate|private body|other: value|prefer these exact/);
    assert.match(output, /<project_skills>\n.*Read/);
    assert.match(output, /<description>Load &lt;session&gt; &amp; review tasks\.<\/description>/);
    assert.match(output, /<description>Quoted: text<\/description>/);
    assert.ok(output.includes('<location>' + projectSkills(cwd).find(s => s.name === 'tl-start').file + '</location>'));
    assert.ok(projectSkills(cwd).every(s => s.file.startsWith('/') || /^[A-Za-z]:/.test(s.file)));
    if (prompt === xml) assert.match(output, /<\/available_skills>\n\n<project_skills>[\s\S]*<\/project_skills>\n<\/skills>/);
  }
  const empty = await start('Identity\n\n<rules>\n- keep\n</rules>\n\n<cwd>here</cwd>');
  assert.match(empty, /<skills>\n<project_skills>[\s\S]*<\/project_skills>\n<\/skills>\n\n<cwd>/);
});

test('a verified Wiki without Desktop skills or marker gets startup and no-task routing', async t => {
  const cwd = mkdtempSync(join(tmpdir(), 'desktop-wiki-'));
  t.after(() => rmSync(cwd, {recursive:true, force:true}));
  const wiki = join(cwd, 'wiki', 'sample');
  mkdirSync(wiki, {recursive:true});
  const handlers = new Map(), commands = [];
  extension({on:(name, fn) => handlers.set(name, fn), exec:async command => {
    commands.push(command);
    return {code:0, stdout:command === 'python3' || command === 'python' ? '## CURRENT TASK\n(none)' : ''};
  }});
  const ctx = {cwd, sessionManager:{getSessionId:()=> 'plain-session'}};
  const start = () => handlers.get('before_agent_start')({systemPrompt:'original'}, ctx);
  assert.equal(await start(), undefined);
  assert.deepEqual(commands, []);
  writeFileSync(join(cwd, '.treills.conf.json'), '{"storage":"wiki","project":"sample"}');
  writeFileSync(join(wiki, 'project.json'), JSON.stringify({name:'sample', codeRoot:wiki}));
  assert.equal(await start(), undefined);
  assert.deepEqual(commands, ['git']);
  writeFileSync(join(wiki, 'project.json'), JSON.stringify({name:'sample', codeRoot:cwd}));
  writeFileSync(join(wiki, 'workflow.md'), '[workflow-state:no_task]\nAsk before creating.\n[/workflow-state:no_task]');
  const previous = process.env.TRELLIS_DISABLE_HOOKS;
  const before = commands.length;
  try {
    process.env.TRELLIS_DISABLE_HOOKS='1';
    assert.equal(await start(), undefined);
    assert.equal(commands.length, before);
  } finally {
    if (previous === undefined) delete process.env.TRELLIS_DISABLE_HOOKS;
    else process.env.TRELLIS_DISABLE_HOOKS=previous;
  }
  const output = (await start()).systemPrompt;
  assert.match(output, /<trellis-startup>/);
  assert.doesNotMatch(output, /project_skills|<trellis-memory/);
  const projected = await handlers.get('context')({messages:[{role:'user', content:'Hello'}]},ctx);
  assert.match(output, /Ask before creating/);
  assert.deepEqual(projected.messages, [{role:'user',content:'Hello'}]);
  mkdirSync(join(cwd, '.pi-desktop'));
  writeFileSync(join(cwd, '.pi-desktop', 'trellis.json'), '{bad');
  commands.length = 0;
  assert.equal(await start(), undefined);
  assert.deepEqual(commands, []);
});

test('only verified projects prefix changed state, keeping the user message and images intact', async t => {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'desktop-state-')));
  t.after(() => rmSync(cwd, {recursive:true, force:true}));
  const wiki = join(cwd, 'wiki', 'sample');
  mkdirSync(wiki, {recursive:true});
  writeFileSync(join(cwd, '.treills.conf.json'), '{"storage":"wiki","project":"sample"}');
  writeFileSync(join(wiki, 'project.json'), JSON.stringify({name:'sample', codeRoot:cwd}));
  writeFileSync(join(wiki, 'workflow.md'), '[workflow-state:no_task]\nUse tl-ledger.\n[/workflow-state:no_task]\n[workflow-state:planning]\nPlan first.\n[/workflow-state:planning]');
  const handlers = new Map(), ctx = {cwd, sessionManager:{getSessionId:()=> 'project-session'}};
  let task = null, full = 0, quick = 0, override;
  extension({on:(name,fn)=>handlers.set(name,fn),exec:async (command,args,options)=>{
    if (command === 'git' || command === 'trellis' || args.includes('phase')) return {code:0,stdout:''};
    assert.equal(options.env.TRELLIS_CONTEXT_ID,'pi_desktop_project-session');
    if (args.includes('current')) {
      assert.deepEqual(args,[join(wiki,'scripts','task.py'),'current','--json']);
      quick++;
      return {code:task ? 0 : 1,stdout:override ?? JSON.stringify({current_task:task,source:task ? 'session:pi_desktop_project-session' : 'none',stale:false})};
    }
    full++;
    return {code:0,stdout:'## CURRENT TASK\n'+(task ? 'Path: '+join(wiki,'tasks','a')+'\nStatus: planning' : '(none)')};
  }});
  const start = async () => (await handlers.get('before_agent_start')({systemPrompt:'base'},ctx)).systemPrompt;
  const project = async (messages, context=ctx) => (await handlers.get('context')({messages},context))?.messages ?? messages;
  const first = await start();
  assert.match(first,/Use tl-ledger/);
  const u1={role:'user',content:'Hello',timestamp:1};
  assert.deepEqual(await project([u1]),[u1]);
  task={dir:'.trellis/tasks/a',status:'planning'};
  assert.equal(await start(),first);
  const image={type:'image',data:'aW1n',mimeType:'image/png'};
  const u2={role:'user',content:[image,{type:'text',text:'讨论方案'}],timestamp:2};
  const projected=await project([u1,u2]);
  assert.deepEqual(projected.map(m=>m.role),['user','user']);
  assert.match(projected[1].content[0].text,/Plan first/);
  assert.deepEqual(projected[1].content.slice(1),u2.content);
  assert.equal(u2.content.length,2);
  assert.deepEqual(await project(projected),projected);
  const u3={role:'user',content:'继续',timestamp:3};
  assert.equal(await start(),first);
  assert.deepEqual(await project([u1,u2,u3]),[...projected,u3]);
  task=null;
  assert.equal(await start(),first);
  const u4={role:'user',content:'新问题',timestamp:4};
  const done=await project([u1,u2,u3,u4]);
  assert.match(done.at(-1).content,/Status: no_task[\s\S]*\n\n新问题$/);
  assert.doesNotMatch(done.at(-1).content,/Use tl-ledger/);
  assert.equal(full,1);assert.equal(quick,3);
  task={dir:'.trellis/tasks/a',status:'planning'};
  for (override of ['bad JSON', JSON.stringify({current_task:null,source:'none',stale:true}),
      JSON.stringify({current_task:{dir:'.trellis/tasks/b',status:'planning'},source:'session:other',stale:false})]) {
    await start();
    const observed=await project([u1,u2,u3,u4,{role:'user',content:'verify',timestamp:5}]);
    assert.match(observed.at(-1).content,/tasks[/\\]a[\s\S]*Plan first/);
  }
  assert.equal(full,4);
  override=undefined;
  await start();
  const retry={role:'user',content:'verify',timestamp:5};
  const next={role:'user',content:'next',timestamp:6};
  const afterFallback=await project([u1,u2,u3,u4,retry,next]);
  assert.deepEqual(afterFallback.at(-1),next);
  assert.match(afterFallback.at(-2).content,/Plan first/);
  task=null;
  await start();
  const literal={role:'user',content:'<trellis-runtime-context>my example</trellis-runtime-context>',timestamp:5};
  assert.deepEqual(await project([literal]),[literal]);
  const plain={...ctx,cwd:wiki};
  assert.equal(await handlers.get('before_agent_start')({systemPrompt:'base'},plain),undefined);
  assert.deepEqual(await project(done,plain),[u1,u2,u3,u4]);
});

test('only the bound workspace runs context hooks using the Desktop session ID', async () => {
  const cwd = mkdtempSync(join(tmpdir(), 'desktop-context-'));
  try {
    const marker = join(cwd, '.pi-desktop');
    const skill = join(marker, 'skills', 'tl-start');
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
    assert.equal(await start(), undefined);
    assert.deepEqual(calls.map(c => c.command), ['git']);
    bind(git);
    const { systemPrompt } = await start();
    assert.match(systemPrompt, /^original.*<session-context>.*<first-reply-notice>.*one-shot.*<session-overview>.*<trellis-memory>.*<trellis-workflow>.*<ready>.*<\/trellis-startup>$/s);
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
  const skill = join(marker, 'skills', 'tl-start'), git = join(cwd, '.git');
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
  const protectedTurn = {role:'user',content:'本轮只读\ninspect',timestamp:0};
  await handlers.get('before_agent_start')({systemPrompt:base, prompt:protectedTurn.content},ctx);
  assert.match((await projectMessages([protectedTurn]))[0].content, /unavailable/);
  assert.equal(memoryCalls, 0);
  assert.deepEqual(readdirSync(scratch), []);
  const originalMode = process.env.TRELLIS_READ_ONLY;
  try {
    process.env.TRELLIS_READ_ONLY = '1';
    task = 'task_error';
    await start();
    assert.match((await projectMessages([protectedTurn]))[0].content, /unavailable/);
    assert.equal(memoryCalls, 0);
    assert.deepEqual(readdirSync(scratch), []);
  } finally {
    if (originalMode === undefined) delete process.env.TRELLIS_READ_ONLY;
    else process.env.TRELLIS_READ_ONLY = originalMode;
  }
  // The same live plugin must not write the protected anchor on a later turn.
  await start();
  const resumed = await projectMessages([protectedTurn,{...a1,timestamp:0},u1]);
  assert.equal(resumed.length, 3);
  assert.match(resumed.at(-1).content, /Status: task_error/);
  const disk = JSON.parse(readFileSync(join(scratch,readdirSync(scratch)[0]),'utf8'));
  assert.equal(disk.entries.length, 1);
  assert.equal(disk.entries[0].timestamp, u1.timestamp);
  assert.match((await projectMessages([u1]))[0].content, /Status: task_error/);
  task='planning';
  const first=(await start()).systemPrompt;
  const firstMessages=await projectMessages([u1]);
  assert.equal(firstMessages.length,1);
  assert.match(firstMessages[0].content,/Plan first[\s\S]*\n\nstart$/);
  assert.equal(u1.content,'start');
  assert.deepEqual(await projectMessages(firstMessages),firstMessages);
  gitState='modified';memory='new memory';
  assert.equal((await start()).systemPrompt,first);
  const second=await projectMessages([u1,a1,u2]);
  assert.deepEqual(second.slice(0,1),firstMessages);
  assert.deepEqual(second.slice(1),[a1,u2]);
  task='in_progress';
  await handlers.get('before_agent_start')({systemPrompt:base, prompt:'NO-TRELLIS'},ctx);
  assert.deepEqual(await projectMessages([u1,a1,u2]),second);
  assert.equal((await start()).systemPrompt,first);
  const third=await projectMessages([u1,a1,u2,u3]);
  assert.deepEqual(third.slice(0,3),second);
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
  assert.deepEqual(retry.slice(0,3),third.slice(0,3));
  assert.match(retry.at(-1).content,/Plan first/);
  task='in_progress';
  await start();
  assert.deepEqual(await projectMessages([u1,a1,u2,u3]),third);
  const u4={role:'user',content:'after compact',timestamp:5};
  await start();
  const compacted=await projectMessages([u4]);
  assert.equal(compacted.length,1);assert.match(compacted[0].content,/Implement/);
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
  assert.equal(compactedSummary.length,1);assert.match(compactedSummary[0].summary,/Implement/);
  assert.deepEqual(await projectMessages(compactedSummary),compactedSummary);
  const unrelated={...ctx,sessionManager:{getSessionId:()=> 'other-session'}};
  assert.deepEqual((await handlers.get('context')({messages:third},unrelated)).messages,[u1,a1,u2,u3]);
  writeFileSync(join(project,'project.json'),JSON.stringify({name:'sample',codeRoot:cwd,gitCommonDir:project}));
  assert.equal(await start(),undefined);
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
    const mode = process.env.TRELLIS_READ_ONLY;
    try {
      process.env.TRELLIS_READ_ONLY = '1';
      await handler({sessionId:'session-a', turnId:'protected', reason:'completed'});
      assert.equal(calls.length, 0);
    } finally {
      if (mode === undefined) delete process.env.TRELLIS_READ_ONLY;
      else process.env.TRELLIS_READ_ONLY = mode;
    }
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
