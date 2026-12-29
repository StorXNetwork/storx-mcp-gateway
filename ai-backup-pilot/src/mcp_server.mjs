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
import { BackupManager } from './core.mjs';

const rootDir = process.env.AI_BACKUP_ROOT || join(homedir(), '.storx-ai-backup-pilot');
const backups = new BackupManager(rootDir);

const TOOLS = [
  {
    name: 'backup_create',
    description: 'Create a versioned snapshot of an approved AI workspace directory.',
    inputSchema: {
      type: 'object',
      properties: { workspaceDir: { type: 'string' }, label: { type: 'string' } },
      required: ['workspaceDir'],
    },
  },
  {
    name: 'backup_list',
    description: 'List backup snapshots, optionally filtered by workspace directory.',
    inputSchema: { type: 'object', properties: { workspaceDir: { type: 'string' } } },
  },
  {
    name: 'backup_diff',
    description: 'Show the incremental diff (added/modified/removed files) of a snapshot vs. its parent.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
  },
  {
    name: 'backup_verify',
    description: 'Verify integrity of a stored snapshot by recomputing file hashes.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
  },
  {
    name: 'backup_restore',
    description: 'Restore a snapshot to a target directory. Defaults to a dry run listing affected files.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        targetDir: { type: 'string' },
        dryRun: { type: 'boolean', default: true },
      },
      required: ['id', 'targetDir'],
    },
  },
  {
    name: 'backup_prune',
    description: 'Apply a retention policy: keep the N most recent snapshots for a workspace, delete the rest.',
    inputSchema: {
      type: 'object',
      properties: { workspaceDir: { type: 'string' }, keep: { type: 'number', default: 5 } },
      required: ['workspaceDir'],
    },
  },
];

const server = new Server(
  { name: 'ai-backup-pilot', version: '0.1.0' },
  { capabilities: { tools: {} } }
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args = {} } = request.params;
  try {
    switch (name) {
      case 'backup_create': {
        const record = await backups.createSnapshot(args.workspaceDir, { label: args.label });
        return { content: [{ type: 'text', text: JSON.stringify(record, null, 2) }] };
      }
      case 'backup_list': {
        const entries = await backups.list(args);
        return { content: [{ type: 'text', text: JSON.stringify(entries, null, 2) }] };
      }
      case 'backup_diff': {
        const diff = await backups.diff(args.id);
        return { content: [{ type: 'text', text: JSON.stringify(diff, null, 2) }] };
      }
      case 'backup_verify': {
        const result = await backups.verify(args.id);
        return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
      }
      case 'backup_restore': {
        const result = await backups.restore(args.id, args.targetDir, { dryRun: args.dryRun ?? true });
        return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
      }
      case 'backup_prune': {
        const result = await backups.prune(args);
        return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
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
console.error(`ai-backup-pilot MCP server running (store: ${rootDir})`);
