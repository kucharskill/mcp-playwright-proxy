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
  assert.equal((await new BrowserDefaults(directory).get('extension')).executablePath, path);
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
  const manager = new Instances({ defaults: { get: async mode => ({ executablePath: mode === 'extension' ? resolve('.tmp/extension-browser') : path }) },
    resolve: async () => ({entry: 'fixture', version: '1'}),
    open: async args => { calls.push(args); return { close: async () => {}, call: async () => ({ content: [] }) }; },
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

test('saved extension profile persists, resets and is overridden only by explicit startup settings', async t => {
  await mkdir('.tmp', { recursive: true });
  const directory = await mkdtemp(resolve('.tmp/browser-profile-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const defaults = new BrowserDefaults(directory);
  const path = resolve('.tmp/portable-launcher');
  const saved = await defaults.setup({ mode: 'extension', executablePath: path, profileDirName: 'Profile 6' });
  assert.equal(saved.extension.profileDirName, 'Profile 6');
  assert.deepEqual(await new BrowserDefaults(directory).get('extension'), { executablePath: path, profileDirName: 'Profile 6' });
  for (const input of [{mode:'launch',executablePath:path,profileDirName:'Profile 6'}, {mode:'extension',executablePath:null,profileDirName:'Profile 6'}, {profileDirName:'Profile 6'}]) assert.throws(() => defaultsSchema.parse(input));
  const calls = [];
  const manager = new Instances({ defaults, resolve: async () => ({ entry:'fixture',version:'1' }), open:async args => { calls.push(args); return {close:async()=>{},call:async()=>({content:[]})}; } });
  try {
    await manager.start({mode:'extension'});
    await manager.start({mode:'extension',profileDirName:'Profile 2'});
    await manager.start({mode:'extension',browser:'chrome'});
    await manager.start({mode:'extension',executablePath:resolve('.tmp/another-browser')});
    assert.equal(calls[0][calls[0].indexOf('--profile-dir-name')+1],'Profile 6');
    assert.equal(calls[1][calls[1].indexOf('--profile-dir-name')+1],'Profile 2');
    assert.ok(!calls[2].includes('--profile-dir-name'));
    assert.ok(!calls[3].includes('--profile-dir-name'));
    assert.equal((await defaults.setup({mode:'extension',executablePath:null})).extension.configured,false);
    assert.equal(await defaults.get('extension'),null);
  } finally {await manager.close();}
});
