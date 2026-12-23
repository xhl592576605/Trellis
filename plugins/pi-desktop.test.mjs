import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import extension, { projectSkills } from './pi-desktop/extension.mjs';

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
    await handlers.get('agent_settled')({ reason: 'aborted' }, ctx);
    assert.equal(calls.length, 5);
    await handlers.get('agent_settled')({}, ctx);
    assert.deepEqual(calls.at(-1).args, ['memory', 'hook', 'pi-desktop', 'sample-session']);
  } finally { rmSync(cwd, { recursive: true, force: true }); }
});
