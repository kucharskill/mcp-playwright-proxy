import { BrowserDefaults } from './defaults.js';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { optionsSchema, upstreamArgs, withInstance, controls } from './options.js';
import { connect } from './connection.js';
import { resolveLatest } from './resolve.js';

export class Instances {
  constructor({ defaults = new BrowserDefaults(), resolve = () => resolveLatest(), open = connect, cwd = process.cwd(), roots, changed } = {}) {
    Object.assign(this, { defaults, resolve, open, cwd, roots, changed });
    this.items = new Map();
    this.closed = false;
  }
  async connection(options, disconnected) {
    const resolved = await this.resolve();
    if (this.closed) throw new Error('Server is closing');
    const args = [resolved.entry, ...upstreamArgs(options, this.cwd)];
    let directory;
    const cleanup = async () => { if (directory) await rm(directory, { recursive: true, force: true }); };
    try {
      if (options.args?.length) {
        const parent = join(tmpdir(), 'playwright');
        await mkdir(parent, { recursive: true });
        directory = await mkdtemp(join(parent, 'launch-'));
        const configPath = join(directory, 'config.json');
        await writeFile(configPath, JSON.stringify({ browser: { launchOptions: { args: options.args } } }), { mode: 0o600 });
        args.push('--config', configPath);
      }
      const connection = await this.open(args, { cwd: this.cwd, protect: options.mode !== 'extension', roots: this.roots, changed: this.changed, disconnected });
      const close = connection.close.bind(connection);
      connection.close = async () => { try { await close(); } finally { await cleanup(); } };
      return { connection, version: resolved.version };
    } catch (error) { await cleanup(); throw error; }
  }
  async manifest() {
    const { connection, version } = await this.connection({ mode: 'launch', headless: true, isolated: true });
    try {
      const result = await connection.list();
      this.catalogVersion = version;
      return { ...result, tools: [...controls, ...result.tools.map(withInstance)] };
    } finally { await connection.close(); }
  }
  async start(input) {
    if (this.closed) throw new Error('Worker is closing');
    const options = optionsSchema.parse(input);
    if (!options.browser && !options.executablePath) {
      const saved = await this.defaults.get(options.mode);
      if (saved) {
        options.executablePath = saved.executablePath;
        if (options.mode === 'extension' && options.profileDirName === undefined) options.profileDirName = saved.profileDirName;
      }
    }
    const item = { instanceId: randomUUID(), state: 'starting', options, queue: Promise.resolve(), pending: 0 };
    this.items.set(item.instanceId, item);
    try {
      const { connection, version } = await this.connection(options, () => { if (item.state === 'open') void this.stop(item.instanceId, 'disconnected'); });
      item.connection = connection;
      item.version = version;
      if (this.catalogVersion && this.catalogVersion !== version) this.changed?.();
      if (this.closed || item.state !== 'starting') throw new Error('Instance closed during startup');
      let tabs;
      if (options.mode === 'extension') {
        tabs = await connection.call({ name: 'browser_tabs', arguments: { action: 'list' } });
        if (tabs.isError) throw new Error(tabs.content?.filter(x => x.type === 'text').map(x => x.text).join('\n') || 'Extension connection failed');
        if (this.closed || item.state !== 'starting') throw new Error('Instance closed during startup');
      }
      item.state = 'open';
      return { ...this.describe(item), ...(tabs ? { tabs } : {}) };
    } catch (error) {
      await item.connection?.close().catch(() => {});
      item.state = 'closed'; item.reason = 'startup-failed'; throw error;
    }
  }
  describe(item) {
    return { instanceId: item.instanceId, state: item.state, mode: item.options.mode, browser: item.options.browser ?? (item.options.executablePath ? 'custom' : item.options.mode === 'launch' ? 'msedge' : 'chrome'), version: item.version, pending: item.pending, reason: item.reason };
  }
  list() { return [...this.items.values()].map(item => this.describe(item)); }
  call(name, args) {
    const { instanceId, ...arguments_ } = args;
    const item = this.items.get(instanceId);
    if (!item || item.state !== 'open') throw new Error(`Instance is unavailable (${item?.reason ?? item?.state ?? 'unknown'}). Start a new instance.`);
    item.pending++;
    if (name === 'browser_close') item.state = 'closing';
    const execution = item.queue.then(async () => {
      // browser_close is interpreted as executor shutdown, including safe extension detach.
      if (name === 'browser_close') return { content: [{ type: 'text', text: 'Instance closed.' }] };
      return item.connection.call({ name, arguments: arguments_ });
    });
    item.queue = execution.catch(() => {});
    return execution.finally(() => {
      item.pending--;
      if (name === 'browser_close') queueMicrotask(() => { void this.stop(instanceId, 'browser-close'); });
    });
  }
  stop(id, reason = 'explicit-stop', force = false) {
    const item = this.items.get(id);
    if (!item) throw new Error('Unknown instanceId');
    if (item.stopPromise) {
      if (force) void item.connection?.close();
      return item.stopPromise;
    }
    if (item.state === 'closed') return Promise.resolve(this.describe(item));
    item.state = 'closing';
    item.stopPromise = (async () => {
      if (!force) await item.queue;
      try { await item.connection?.close(); }
      finally {
        item.state = 'closed'; item.reason = reason;
        // Bound tombstones. IDs are never reused.
        const dead = [...this.items.values()].filter(x => x.state === 'closed');
        for (const old of dead.slice(0, Math.max(0, dead.length - 100))) this.items.delete(old.instanceId);
      }
      return this.describe(item);
    })();
    return item.stopPromise;
  }
  async close() {
    this.closed = true;
    // On transport loss do not wait indefinitely for queued browser work.
    await Promise.allSettled([...this.items.values()].map(async item => {
      item.state = 'closing';
      await item.connection?.close(); item.state = 'closed';
    }));
  }
}
