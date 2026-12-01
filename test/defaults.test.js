import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { BrowserDefaults, defaultsSchema } from '../src/defaults.js';
import { Instances } from '../src/instances.js';

test('defaults persist across stores, reset per mode and validate complete commands', async t => {
  await mkdir('.tmp', { recursive: true });
  const directory = await mkdtemp(resolve('.tmp/browser-defaults-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const defaults = new BrowserDefaults(directory);
  const empty = { launch: { configured: false, executablePath: null, defaultBrowser: 'msedge' }, extension: { configured: false, executablePath: null, defaultBrowser: 'chrome' } };
  assert.deepEqual(await defaults.setup({}), empty);
  const path = resolve('.tmp/custom-browser');
  await Promise.all(['launch', 'extension'].map(mode => defaults.setup({ mode, executablePath: path })));
  assert.equal(await new BrowserDefaults(directory).get('extension'), path);
  const reset = await defaults.setup({ mode: 'launch', executablePath: null });
  assert.deepEqual(reset.launch, empty.launch);
  assert.equal(reset.extension.configured, true);
  assert.deepEqual(await defaults.setup({ mode: 'extension', executablePath: null }), empty);
  for (const input of [{ mode: 'launch' }, { executablePath: path }, { mode: 'headless', executablePath: path }, { mode: 'launch', executablePath: 'relative/path' }, { headless: true }]) assert.throws(() => defaultsSchema.parse(input));
  await writeFile(join(directory,'launch.json'), 'broken');
  await assert.rejects(defaults.setup({}), /Cannot read launch browser default/);
});

test('both launch styles use saved paths; explicit selection wins and changes affect new instances', async () => {
  let path = resolve('.tmp/browser-a');
  const calls = [];
  const manager = new Instances({ defaults: { get: async mode => mode === 'extension' ? resolve('.tmp/extension-browser') : path },
    resolve: async () => ({entry: 'fixture', version: '1'}),
    open: async args => { calls.push(args); return { close: async () => {} }; },
  });
  try {
    await manager.start({});
    await manager.start({headless: true});
    await manager.start({mode:'extension'});
    await manager.start({browser: 'chrome'});
    await manager.start({executablePath: resolve('.tmp/explicit-browser')});
    path = resolve('.tmp/browser-b');
    await manager.start({});
    const executable = args => args[args.indexOf('--executable-path')+1];
    assert.equal(executable(calls[0]), resolve('.tmp/browser-a'));
    assert.equal(executable(calls[1]), resolve('.tmp/browser-a'));
    assert.equal(executable(calls[2]), resolve('.tmp/extension-browser'));
    assert.ok(!calls[3].includes('--executable-path'));
    assert.equal(executable(calls[4]), resolve('.tmp/explicit-browser'));
    assert.equal(executable(calls[5]), resolve('.tmp/browser-b'));
  } finally { await manager.close(); }
});
