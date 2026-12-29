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
import { ProductCatalog } from './core.mjs';

const rootDir = process.env.MERCHANTHUB_ROOT || join(homedir(), '.storx-merchanthub-pilot');
const catalog = new ProductCatalog(rootDir);

const TOOLS = [
  {
    name: 'catalog_upsert_product',
    description: "Create or update a merchant's product listing in the AI-discoverable catalog.",
    inputSchema: {
      type: 'object',
      properties: {
        merchantId: { type: 'string' },
        product: {
          type: 'object',
          properties: {
            sku: { type: 'string' },
            name: { type: 'string' },
            description: { type: 'string' },
            price: { type: 'number' },
            currency: { type: 'string' },
            availability: { type: 'string', enum: ['in_stock', 'out_of_stock', 'preorder', 'discontinued'] },
            media: { type: 'array', items: { type: 'string' } },
            specs: { type: 'object' },
            warranty: { type: 'string' },
            returns: { type: 'string' },
          },
          required: ['sku', 'name'],
        },
      },
      required: ['merchantId', 'product'],
    },
  },
  {
    name: 'catalog_get_product',
    description: 'Fetch a single product listing by merchant and SKU.',
    inputSchema: {
      type: 'object',
      properties: { merchantId: { type: 'string' }, sku: { type: 'string' } },
      required: ['merchantId', 'sku'],
    },
  },
  {
    name: 'catalog_list_products',
    description: 'List/search product listings, optionally filtered by merchant, availability, or text query.',
    inputSchema: {
      type: 'object',
      properties: {
        merchantId: { type: 'string' },
        availability: { type: 'string' },
        query: { type: 'string' },
      },
    },
  },
  {
    name: 'catalog_delete_product',
    description: 'Remove a product listing by merchant and SKU.',
    inputSchema: {
      type: 'object',
      properties: { merchantId: { type: 'string' }, sku: { type: 'string' } },
      required: ['merchantId', 'sku'],
    },
  },
  {
    name: 'catalog_export',
    description: "Export a merchant's full catalog in UCP-compatible listing form.",
    inputSchema: {
      type: 'object',
      properties: { merchantId: { type: 'string' } },
      required: ['merchantId'],
    },
  },
];

const server = new Server(
  { name: 'ai-merchanthub-pilot', version: '0.1.0' },
  { capabilities: { tools: {} } }
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args = {} } = request.params;
  try {
    switch (name) {
      case 'catalog_upsert_product': {
        const record = await catalog.upsertProduct(args.merchantId, args.product);
        return { content: [{ type: 'text', text: JSON.stringify(record, null, 2) }] };
      }
      case 'catalog_get_product': {
        const record = await catalog.getProduct(args.merchantId, args.sku);
        return { content: [{ type: 'text', text: JSON.stringify(record, null, 2) }] };
      }
      case 'catalog_list_products': {
        const entries = await catalog.listProducts(args);
        return { content: [{ type: 'text', text: JSON.stringify(entries, null, 2) }] };
      }
      case 'catalog_delete_product': {
        const deleted = await catalog.deleteProduct(args.merchantId, args.sku);
        return { content: [{ type: 'text', text: JSON.stringify({ deleted }, null, 2) }] };
      }
      case 'catalog_export': {
        const listings = await catalog.exportCatalog(args.merchantId);
        return { content: [{ type: 'text', text: JSON.stringify(listings, null, 2) }] };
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
console.error(`ai-merchanthub-pilot MCP server running (store: ${rootDir})`);
