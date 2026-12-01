#!/usr/bin/env node
import { metadata } from './meta.js';
const args = process.argv.slice(2);
try {
  if (args.length === 1 && ['--version', '-v'].includes(args[0])) console.log(metadata.version);
  else if (args.length === 1 && ['--help', '-h'].includes(args[0])) console.log(`Usage: ${metadata.name} [mcp | --version | --help]\n\nMulti-instance Playwright MCP over stdio. Node.js 22+ and npm/npx are required.\nPLAYWRIGHT_MCP_EXTENSION_TOKEN is forwarded from the environment.\nSee README.md for browser modes and instance options.`);
  else if (!args.length || (args.length === 1 && args[0] === 'mcp')) await (await import('./mcp.js')).startMcp();
  else throw new Error('Unknown arguments. Use --help.');
} catch (error) { console.error(error.message); process.exitCode = 1; }
