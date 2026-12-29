#!/usr/bin/env node
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ErrorCode,
  ListToolsRequestSchema,
  McpError,
} from '@modelcontextprotocol/sdk/types.js';
import { ReceiptVault } from './core.mjs';

const bucket = process.env.STORX_BUCKET || 'ai-storage-pilots';
const prefix = process.env.RECEIPTVAULT_PREFIX || 'receiptvault';
const vault = new ReceiptVault(bucket, { prefix });

const TOOLS = [
  {
    name: 'receipt_store',
    description: 'Archive a receipt, invoice, or purchase confirmation for an AI-driven purchase.',
    inputSchema: {
      type: 'object',
      properties: {
        vendor: { type: 'string' },
        amount: { type: 'number' },
        currency: { type: 'string' },
        items: { type: 'array', items: { type: 'object' } },
        purchaseDate: { type: 'string', description: 'ISO 8601 date' },
        agentId: { type: 'string' },
        authorization: { type: 'object', description: 'Signed AP2 authorization record, if any' },
      },
      required: ['vendor', 'amount', 'currency', 'purchaseDate'],
    },
  },
  {
    name: 'receipt_get',
    description: 'Fetch a single archived receipt by id.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
  },
  {
    name: 'receipt_list',
    description: 'List archived receipts, optionally filtered by vendor and date range.',
    inputSchema: {
      type: 'object',
      properties: {
        vendor: { type: 'string' },
        from: { type: 'string' },
        to: { type: 'string' },
      },
    },
  },
  {
    name: 'receipt_verify',
    description: 'Verify the integrity of an archived receipt against its recorded hash.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
  },
  {
    name: 'receipt_export_csv',
    description: 'Export matching receipts as CSV for accounting tools.',
    inputSchema: {
      type: 'object',
      properties: {
        vendor: { type: 'string' },
        from: { type: 'string' },
        to: { type: 'string' },
      },
    },
  },
];

const server = new Server(
  { name: 'ai-receiptvault-pilot', version: '0.1.0' },
  { capabilities: { tools: {} } }
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args = {} } = request.params;
  try {
    switch (name) {
      case 'receipt_store': {
        const entry = await vault.store(args);
        return { content: [{ type: 'text', text: JSON.stringify(entry, null, 2) }] };
      }
      case 'receipt_get': {
        const entry = await vault.get(args.id);
        return { content: [{ type: 'text', text: JSON.stringify(entry, null, 2) }] };
      }
      case 'receipt_list': {
        const entries = await vault.list(args);
        return { content: [{ type: 'text', text: JSON.stringify(entries, null, 2) }] };
      }
      case 'receipt_verify': {
        const result = await vault.verify(args.id);
        return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
      }
      case 'receipt_export_csv': {
        const csv = await vault.exportCsv(args);
        return { content: [{ type: 'text', text: csv }] };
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
console.error(`ai-receiptvault-pilot MCP server running (bucket: ${bucket}, prefix: ${prefix})`);
