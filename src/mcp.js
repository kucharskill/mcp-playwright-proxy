import { Instances } from './instances.js';
import { serve, textResult } from './server.js';
import { pathToFileURL } from 'node:url';

export async function startMcp({ createInstances = options => new Instances(options) } = {}) {
  let handle;
  const roots = async () => {
    if (!handle.server.getClientCapabilities()?.roots) return { roots: [{ uri: pathToFileURL(process.cwd()).href, name: 'workspace' }] };
    return handle.server.listRoots();
  };
  const instances = createInstances({ roots,
    changed: () => { void handle?.server.sendToolListChanged().catch(() => {}); },
  });
  handle = await serve({
    list: () => instances.manifest(),
    call: async params => {
      const args = params.arguments ?? {};
      switch (params.name) {
        case 'setup_default_browser': return textResult(await instances.defaults.setup(args));
        case 'browser_instance_start': return textResult(await instances.start(args));
        case 'browser_instance_list': return textResult(instances.list());
        case 'browser_instance_stop': return textResult(await instances.stop(args.instanceId, args.force ? 'forced-stop' : 'explicit-stop', args.force === true));
        default: return instances.call(params.name, args);
      }
    },
    close: () => instances.close(),
    rootsChanged: () => {
      for (const item of instances.items.values()) void item.connection?.client.sendRootsListChanged().catch(() => {});
    },
  });
}
