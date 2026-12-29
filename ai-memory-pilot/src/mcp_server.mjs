#!/usr/bin/env node
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ErrorCode,
  ListToolsRequestSchema,
  McpError,
} from '@modelcontextprotocol/sdk/types.js';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { AgentMemory } from './core.mjs';

const rootDir = process.env.AI_MEMORY_ROOT || join(homedir(), '.storx-ai-memory-pilot');
const memory = new AgentMemory(rootDir);

const TOOLS = [
  {
    name: 'memory_set',
    description: 'Store or update an approved memory entry (preference/summary) scoped to an agent.',
    inputSchema: {
      type: 'object',
      properties: {
        scope: { type: 'string', description: 'Agent or namespace this memory belongs to' },
        key: { type: 'string' },
        value: {},
        tags: { type: 'array', items: { type: 'string' } },
        approved: { type: 'boolean', description: 'Must be true; unapproved content is rejected' },
      },
      required: ['scope', 'key', 'value', 'approved'],
    },
  },
  {
    name: 'memory_get',
    description: 'Fetch a single memory entry by scope and key.',
    inputSchema: {
      type: 'object',
      properties: { scope: { type: 'string' }, key: { type: 'string' } },
      required: ['scope', 'key'],
    },
  },
  {
    name: 'memory_list',
    description: 'List memory entries, optionally filtered by scope and/or tag.',
    inputSchema: {
      type: 'object',
      properties: { scope: { type: 'string' }, tag: { type: 'string' } },
    },
  },
  {
    name: 'memory_delete',
    description: 'Delete a memory entry by scope and key.',
    inputSchema: {
      type: 'object',
      properties: { scope: { type: 'string' }, key: { type: 'string' } },
      required: ['scope', 'key'],
    },
  },
  {
    name: 'memory_export',
    description: 'Export memory entries (optionally scoped) as portable JSON for use on another platform.',
    inputSchema: { type: 'object', properties: { scope: { type: 'string' } } },
  },
  {
    name: 'memory_import',
    description: 'Import previously-exported, approved memory entries.',
    inputSchema: {
      type: 'object',
      properties: { entries: { type: 'array', items: { type: 'object' } } },
      required: ['entries'],
    },
  },
];

const server = new Server(
  { name: 'ai-memory-pilot', version: '0.1.0' },
  { capabilities: { tools: {} } }
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args = {} } = request.params;
  try {
    switch (name) {
      case 'memory_set': {
        const entry = await memory.set(args.scope, args.key, args.value, {
          tags: args.tags,
          approved: args.approved,
        });
        return { content: [{ type: 'text', text: JSON.stringify(entry, null, 2) }] };
      }
      case 'memory_get': {
        const entry = await memory.get(args.scope, args.key);
        return { content: [{ type: 'text', text: JSON.stringify(entry, null, 2) }] };
      }
      case 'memory_list': {
        const entries = await memory.list(args);
        return { content: [{ type: 'text', text: JSON.stringify(entries, null, 2) }] };
      }
      case 'memory_delete': {
        const deleted = await memory.delete(args.scope, args.key);
        return { content: [{ type: 'text', text: JSON.stringify({ deleted }, null, 2) }] };
      }
      case 'memory_export': {
        const entries = await memory.export(args);
        return { content: [{ type: 'text', text: JSON.stringify(entries, null, 2) }] };
      }
      case 'memory_import': {
        const entries = await memory.import(args.entries);
        return { content: [{ type: 'text', text: JSON.stringify(entries, null, 2) }] };
      }
      default:
        throw new McpError(ErrorCode.MethodNotFound, `Unknown tool: ${name}`);
    }
  } catch (err) {
    if (err instanceof McpError) throw err;
    throw new McpError(ErrorCode.InternalError, err.message);
  }
});

const transport = new StdioServerTransport();
await server.connect(transport);
console.error(`ai-memory-pilot MCP server running (store: ${rootDir})`);
