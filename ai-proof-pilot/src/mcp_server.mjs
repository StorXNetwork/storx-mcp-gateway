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
import { ProofStore } from './core.mjs';

const rootDir = process.env.AI_PROOF_ROOT || join(homedir(), '.storx-ai-proof-pilot');
const proofs = new ProofStore(rootDir);

const TOOLS = [
  {
    name: 'proof_record',
    description: 'Record signed evidence of an AI agent transaction or authorization.',
    inputSchema: {
      type: 'object',
      properties: {
        agentId: { type: 'string' },
        transactionType: { type: 'string' },
        payload: {},
        metadata: { type: 'object' },
      },
      required: ['agentId', 'transactionType', 'payload'],
    },
  },
  {
    name: 'proof_get',
    description: 'Fetch a single evidence record by id.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
  },
  {
    name: 'proof_list',
    description: 'List evidence records, optionally filtered by agent and/or transaction type.',
    inputSchema: {
      type: 'object',
      properties: { agentId: { type: 'string' }, transactionType: { type: 'string' } },
    },
  },
  {
    name: 'proof_verify',
    description: 'Verify an evidence record has not been altered since it was recorded.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
  },
  {
    name: 'proof_anchor',
    description: 'Attach an optional external anchor reference (e.g. a public ledger entry) to evidence.',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string' }, anchorRef: { type: 'string' } },
      required: ['id', 'anchorRef'],
    },
  },
  {
    name: 'proof_share',
    description: 'Grant a third party authorized, revocable access to one evidence record.',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string' }, grantee: { type: 'string' }, expiresAt: { type: 'string' } },
      required: ['id', 'grantee'],
    },
  },
  {
    name: 'proof_revoke_share',
    description: 'Revoke a previously issued share token.',
    inputSchema: { type: 'object', properties: { token: { type: 'string' } }, required: ['token'] },
  },
  {
    name: 'proof_resolve_share',
    description: 'Resolve a share token to its evidence record, honoring revocation and expiry.',
    inputSchema: { type: 'object', properties: { token: { type: 'string' } }, required: ['token'] },
  },
  {
    name: 'proof_export',
    description: 'Export an evidence record with its integrity status and legal-validity disclaimer.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
  },
];

const server = new Server(
  { name: 'ai-proof-pilot', version: '0.1.0' },
  { capabilities: { tools: {} } }
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args = {} } = request.params;
  try {
    switch (name) {
      case 'proof_record': {
        const entry = await proofs.record(args);
        return { content: [{ type: 'text', text: JSON.stringify(entry, null, 2) }] };
      }
      case 'proof_get': {
        const entry = await proofs.get(args.id);
        return { content: [{ type: 'text', text: JSON.stringify(entry, null, 2) }] };
      }
      case 'proof_list': {
        const entries = await proofs.list(args);
        return { content: [{ type: 'text', text: JSON.stringify(entries, null, 2) }] };
      }
      case 'proof_verify': {
        const result = await proofs.verify(args.id);
        return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
      }
      case 'proof_anchor': {
        const entry = await proofs.anchor(args.id, args.anchorRef);
        return { content: [{ type: 'text', text: JSON.stringify(entry, null, 2) }] };
      }
      case 'proof_share': {
        const grant = await proofs.share(args.id, args);
        return { content: [{ type: 'text', text: JSON.stringify(grant, null, 2) }] };
      }
      case 'proof_revoke_share': {
        const revoked = await proofs.revokeShare(args.token);
        return { content: [{ type: 'text', text: JSON.stringify({ revoked }, null, 2) }] };
      }
      case 'proof_resolve_share': {
        const result = await proofs.resolveShare(args.token);
        return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
      }
      case 'proof_export': {
        const result = await proofs.export(args.id);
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
console.error(`ai-proof-pilot MCP server running (store: ${rootDir})`);
