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
import { KnowledgeVault } from './core.mjs';

const rootDir = process.env.KNOWLEDGEVAULT_ROOT || join(homedir(), '.storx-knowledgevault-pilot');
const vault = new KnowledgeVault(rootDir);

const TOOLS = [
  {
    name: 'kv_put_document',
    description: 'Create or update a document in a knowledge vault. First writer becomes owner.',
    inputSchema: {
      type: 'object',
      properties: {
        vaultId: { type: 'string' },
        docId: { type: 'string' },
        title: { type: 'string' },
        content: { type: 'string' },
        metadata: { type: 'object' },
        actor: { type: 'string' },
      },
      required: ['vaultId', 'docId', 'title', 'content', 'actor'],
    },
  },
  {
    name: 'kv_get_document',
    description: 'Fetch the latest version of a document (requires read access).',
    inputSchema: {
      type: 'object',
      properties: { vaultId: { type: 'string' }, docId: { type: 'string' }, actor: { type: 'string' } },
      required: ['vaultId', 'docId', 'actor'],
    },
  },
  {
    name: 'kv_list_versions',
    description: 'List version history (metadata only, no content) for a document.',
    inputSchema: {
      type: 'object',
      properties: { vaultId: { type: 'string' }, docId: { type: 'string' }, actor: { type: 'string' } },
      required: ['vaultId', 'docId', 'actor'],
    },
  },
  {
    name: 'kv_grant_access',
    description: 'Grant read or write access on a document to another actor (owner only).',
    inputSchema: {
      type: 'object',
      properties: {
        vaultId: { type: 'string' },
        docId: { type: 'string' },
        actor: { type: 'string' },
        role: { type: 'string', enum: ['read', 'write'] },
        granter: { type: 'string' },
      },
      required: ['vaultId', 'docId', 'actor', 'role', 'granter'],
    },
  },
  {
    name: 'kv_revoke_access',
    description: 'Revoke read or write access on a document from an actor (owner only).',
    inputSchema: {
      type: 'object',
      properties: {
        vaultId: { type: 'string' },
        docId: { type: 'string' },
        actor: { type: 'string' },
        role: { type: 'string', enum: ['read', 'write'] },
        granter: { type: 'string' },
      },
      required: ['vaultId', 'docId', 'actor', 'role', 'granter'],
    },
  },
  {
    name: 'kv_search',
    description: 'Search documents in a vault by title/content/metadata, scoped to what the actor can read.',
    inputSchema: {
      type: 'object',
      properties: { vaultId: { type: 'string' }, query: { type: 'string' }, actor: { type: 'string' } },
      required: ['vaultId', 'actor'],
    },
  },
  {
    name: 'kv_audit_log',
    description: 'Fetch the audit log for a vault, optionally filtered to one document.',
    inputSchema: {
      type: 'object',
      properties: { vaultId: { type: 'string' }, docId: { type: 'string' } },
      required: ['vaultId'],
    },
  },
];

const server = new Server(
  { name: 'ai-knowledgevault-pilot', version: '0.1.0' },
  { capabilities: { tools: {} } }
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args = {} } = request.params;
  try {
    switch (name) {
      case 'kv_put_document': {
        const result = await vault.putDocument(args.vaultId, args.docId, args);
        return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
      }
      case 'kv_get_document': {
        const result = await vault.getDocument(args.vaultId, args.docId, args);
        return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
      }
      case 'kv_list_versions': {
        const result = await vault.listVersions(args.vaultId, args.docId, args);
        return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
      }
      case 'kv_grant_access': {
        const result = await vault.grantAccess(args.vaultId, args.docId, args);
        return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
      }
      case 'kv_revoke_access': {
        const result = await vault.revokeAccess(args.vaultId, args.docId, args);
        return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
      }
      case 'kv_search': {
        const result = await vault.search(args.vaultId, args);
        return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
      }
      case 'kv_audit_log': {
        const result = await vault.auditLog(args.vaultId, args);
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
console.error(`ai-knowledgevault-pilot MCP server running (store: ${rootDir})`);
