import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { homedir, platform } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';

const executablePath = z.string().min(1).refine(isAbsolute, 'Use an absolute browser executable path');
export const defaultsSchema = z.object({
  mode: z.enum(['launch', 'extension']).optional(),
  executablePath: executablePath.nullable().optional(),
}).strict().superRefine((value, ctx) => {
  if ((value.mode === undefined) !== (value.executablePath === undefined)) ctx.addIssue({ code: 'custom', message: 'Supply both mode and executablePath, or neither to list defaults' });
});
export function defaultsDirectory(env = process.env) {
  const base = platform() === 'win32' ? env.APPDATA ?? join(homedir(), 'AppData', 'Roaming')
    : platform() === 'darwin' ? join(homedir(), 'Library', 'Application Support') : env.XDG_CONFIG_HOME ?? join(homedir(), '.config');
  return env.PW_PROXY_CONFIG_DIR ?? join(base, 'mcp-playwright-proxy');
}
export class BrowserDefaults {
  constructor(directory = defaultsDirectory()) { this.directory = directory; }
  async get(mode) {
    try {
      const value = JSON.parse(await readFile(join(this.directory, `${mode}.json`), 'utf8'));
      return executablePath.parse(value.executablePath);
    } catch (error) { if (error.code === 'ENOENT') return null; throw new Error(`Cannot read ${mode} browser default: ${error.message}`); }
  }
  async setup(input = {}) {
    const options = defaultsSchema.parse(input);
    if (options.mode) {
      const path = join(this.directory, `${options.mode}.json`);
      if (options.executablePath === null) await unlink(path).catch(error => { if (error.code !== 'ENOENT') throw error; });
      else {
        await mkdir(this.directory, { recursive: true, mode: 0o700 });
        const temporary = `${path}.${randomUUID()}.tmp`;
        try {
          await writeFile(temporary, JSON.stringify({ executablePath: options.executablePath }), { mode: 0o600, flag: 'wx' });
          await rename(temporary, path);
        } finally { await unlink(temporary).catch(() => {}); }
      }
    }
    const result = {};
    for (const mode of ['launch', 'extension']) {
      const path = await this.get(mode);
      result[mode] = { configured: path !== null, executablePath: path, defaultBrowser: path === null ? (mode === 'launch' ? 'msedge' : 'chrome') : null };
    }
    return result;
  }
}
