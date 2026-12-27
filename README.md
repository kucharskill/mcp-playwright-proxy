# Playwright MCP Proxy

Run several browser instances through one MCP connection. Choose Edge, Chrome, Firefox or WebKit, work with a visible window or headless, or connect to your browser through the Playwright extension.

Each instance has its own settings and an `instanceId`. Use that ID to choose which browser receives an action.

## Why use it?

- Configure one MCP server for all your browser workflows, with the browser and mode selected when you start an instance.
- Start new instances with the latest official Playwright MCP release, while ongoing work keeps its current browser session.
- Keep several instances open with different settings and route actions using their instance IDs.
- Close an instance when finished or keep it open for ongoing work.

## Setup

Requires Node.js 22+, npm and a browser supported by Playwright. Edge is the default. For extension mode, install the [Playwright MCP extension](https://github.com/microsoft/playwright-mcp).

Add this entry to your MCP client:

```json
{
  "mcpServers": {
    "playwright": {
      "command": "npx",
      "args": ["-y", "--prefer-online", "mcp-playwright-proxy@latest"]
    }
  }
}
```

> [!TIP]
> To reduce duplicate and orphaned MCP processes and avoid filling the AI model’s context with unused tool definitions in applications such as Codex and Claude Code, we recommend using [MCP Hub Launcher](https://github.com/kucharskill/MCPHubLauncher) on Windows x64.
>
> It combines lightweight, on-demand tool discovery with [MCPHub](https://github.com/samanhappy/mcphub) for centralized server management, shared connections, on-demand startup, and automatic shutdown of idle stdio servers.

## Start a browser

```js
browser_instance_start({
  mode: "launch",
  browser: "msedge",
  headless: false,
  isolated: true
})
```

Use the returned `instanceId` with browser tools:

```js
browser_navigate({ instanceId: "returned-id", url: "https://example.com" })
browser_tabs({ instanceId: "returned-id", action: "list" })
browser_instance_list({})
browser_instance_stop({ instanceId: "returned-id" })
```

The browser tools come from the official [Playwright MCP](https://github.com/microsoft/playwright-mcp), including navigation, clicks, screenshots, JavaScript evaluation and PDF export.

### Start options

| Option | Purpose |
| --- | --- |
| `mode` | `launch` starts a browser; `extension` connects to your browser |
| `browser` | `msedge`, `chrome`, `firefox` or `webkit` |
| `headless` | Run in the background; launch mode |
| `isolated` | Use a fresh, temporary browser profile; launch mode |
| `args` | Additional browser arguments, one string per argument; launch mode |
| `executablePath` | Path to a custom browser executable |
| `userDataDir` | Use a specific browser data directory; choose this or `isolated` |
| `profileDirName` | Select a browser profile in extension mode |
| `allowUnrestrictedFileAccess` | Allow access to files outside the workspace |

For example, pass a hostname mapping as a browser argument:

```js
browser_instance_start({
  mode: "launch",
  browser: "msedge",
  args: ["--host-resolver-rules=MAP example.test 127.0.0.1"]
})
```

Keep an argument containing spaces in a single array item. Available flags depend on the selected browser.

### Connect through the extension

```js
browser_instance_start({ mode: "extension" })
```

Starting an extension instance requests the connection immediately. After the extension connects, the start response includes the initial tab list in `tabs`.

Set `PLAYWRIGHT_MCP_EXTENSION_TOKEN` in your MCP client's environment if using token authentication. Stopping the instance disconnects automation and leaves your browser open.

## Default browsers

Choose a browser once for each mode and reuse it across projects:

```js
setup_default_browser({
  mode: "extension",
  executablePath: "D:/Browsers/ThoriumPortable/ThoriumPortable.exe",
  profileDirName: "Profile 6"
})
setup_default_browser({}) // Show both modes and their current defaults.
setup_default_browser({ mode: "extension", executablePath: null }) // Restore the built-in choice.
```

Use `mode: "launch"` for the browser used with a window or headless. Settings persist for your user account. New instances use the saved executable unless you supply `browser` or `executablePath` at startup. For extension mode, `profileDirName` is optional and names the browser profile directory. An explicit profile at startup overrides the saved profile; an explicit browser or executable uses its own settings. The built-in choices are Edge for launch and Chrome for extension.

## Working with instances

Reuse an instance while its settings suit the task. Actions within an instance run in order; separate instances can work concurrently. Coordinate tab selection when sharing an instance across tasks.

To interrupt a stuck instance, call `browser_instance_stop` with `force: true`.

Generated temporary files and browser output use the system temporary directory: `%TEMP%\playwright` on Windows.

## Updates

New instances use the latest official Playwright MCP. Existing instances keep their browser state and version until closed. A new server process loads an updated proxy.

MIT licensed.
