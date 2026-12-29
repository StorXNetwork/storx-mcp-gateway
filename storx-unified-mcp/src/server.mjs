#!/usr/bin/env node
// Single MCP connection that fronts every StorX pilot in this repo, so a
// client config only needs ONE mcpServers entry instead of several.
//
// It does not reimplement anything:
//   - The 8 AI storage pilots (issues #3-#10) run IN-PROCESS: their tools
//     and handlers come straight from ./pilots.mjs, which imports each
//     pilot's existing `core.mjs` class directly. No subprocess, no extra
//     wrapper server for them.
//   - The main gateway (index.js) and the AI SafeSave pilot (issue #1,
//     Python) each run as a child process, connected to as an MCP client
//     over stdio, because they are separate products/runtimes that cannot
//     be imported into this one the way the 8 pilots' plain JS classes can.
//
// Tool names are already namespaced by each source (receipt_*, memory_*,
// backup_*, catalog_*, proof_*, filedrop_*, kv_*, dataset_* from the 8
// pilots; the gateway's own list_buckets/upload_object/etc.; SafeSave's
// single save_generated_text), so there is no collision when merged here.

import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import {
  CallToolRequestSchema,
  ErrorCode,
  ListToolsRequestSchema,
  McpError,
} from '@modelcontextprotocol/sdk/types.js';
import { TOOLS as PILOT_TOOLS, HANDLERS as PILOT_HANDLERS } from './pilots.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, '..', '..');
dotenv.config({ path: join(REPO_ROOT, '.env') });

const safesavePython =
  process.env.SAFESAVE_PYTHON || join(REPO_ROOT, 'safesave-pilot', '.venv', 'bin', 'python');

const CHILDREN = [
  {
    label: 'gateway',
    command: 'node',
    args: [join(REPO_ROOT, 'index.js')],
    env: {
      STORX_ACCESS_KEY: process.env.STORX_ACCESS_KEY,
      STORX_SECRET_KEY: process.env.STORX_SECRET_KEY,
      STORX_ENDPOINT: process.env.STORX_ENDPOINT,
      STORX_REGION: process.env.STORX_REGION,
    },
  },
  {
    label: 'safesave',
    command: safesavePython,
    args: ['-m', 'safesave', 'mcp'],
    env: {
      SAFESAVE_MODE: process.env.SAFESAVE_MODE || 'demo',
    },
  },
];

async function connectChild(spec) {
  const transport = new StdioClientTransport({
    command: spec.command,
    args: spec.args,
    // Inherit the parent's environment (PATH, HOME, etc.) and layer the
    // child-specific overrides on top; the SDK uses exactly what's given
    // here instead of inheriting automatically.
    env: { ...process.env, ...spec.env },
  });
  const client = new Client({ name: `storx-unified-mcp/${spec.label}`, version: '0.1.0' }, { capabilities: {} });
  await client.connect(transport);
  const { tools } = await client.listTools();
  return { ...spec, client, tools };
}

async function main() {
  const children = await Promise.all(CHILDREN.map(connectChild));

  const allTools = [...PILOT_TOOLS];
  const ownerByToolName = new Map();
  for (const tool of PILOT_TOOLS) ownerByToolName.set(tool.name, { label: 'pilots', local: true });
  for (const child of children) {
    for (const tool of child.tools) {
      if (ownerByToolName.has(tool.name)) {
        throw new Error(
          `Tool name collision: "${tool.name}" is exposed by both ${ownerByToolName.get(tool.name).label} and ${child.label}`
        );
      }
      ownerByToolName.set(tool.name, child);
      allTools.push(tool);
    }
  }

  const server = new Server(
    { name: 'storx-unified-mcp', version: '0.1.0' },
    { capabilities: { tools: {} } }
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: allTools }));

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: args = {} } = request.params;
    const owner = ownerByToolName.get(name);
    if (!owner) throw new McpError(ErrorCode.MethodNotFound, `Unknown tool: ${name}`);

    if (owner.local) {
      const handler = PILOT_HANDLERS[name];
      try {
        const result = await handler(args);
        return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
      } catch (err) {
        throw new McpError(ErrorCode.InternalError, err.message);
      }
    }
    return owner.client.callTool({ name, arguments: args });
  });

  async function shutdown() {
    await Promise.allSettled(children.map((c) => c.client.close()));
    process.exit(0);
  }
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error(
    `storx-unified-mcp running with ${allTools.length} tools ` +
      `(pilots:${PILOT_TOOLS.length} in-process, ${children.map((c) => `${c.label}:${c.tools.length}`).join(', ')})`
  );
}

main().catch((err) => {
  console.error('storx-unified-mcp failed to start:', err);
  process.exit(1);
});
