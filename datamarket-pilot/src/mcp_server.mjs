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
import { DataMarket } from './core.mjs';

const rootDir = process.env.DATAMARKET_ROOT || join(homedir(), '.storx-datamarket-pilot');
const market = new DataMarket(rootDir);

const TOOLS = [
  {
    name: 'dataset_publish_version',
    description: 'Publish a new dataset listing, or a new version of an existing one.',
    inputSchema: {
      type: 'object',
      properties: {
        publisherId: { type: 'string' },
        datasetId: { type: 'string' },
        title: { type: 'string' },
        description: { type: 'string' },
        license: { type: 'string' },
        content: { type: 'string' },
      },
      required: ['publisherId', 'datasetId', 'content'],
    },
  },
  {
    name: 'dataset_list_listings',
    description: 'List published dataset listings, optionally filtered by publisher.',
    inputSchema: { type: 'object', properties: { publisherId: { type: 'string' } } },
  },
  {
    name: 'dataset_get_listing',
    description: 'Fetch a dataset listing (metadata and version history, no content).',
    inputSchema: { type: 'object', properties: { datasetId: { type: 'string' } }, required: ['datasetId'] },
  },
  {
    name: 'dataset_verify_version',
    description: "Verify a published version's stored content still matches its recorded hash.",
    inputSchema: {
      type: 'object',
      properties: { datasetId: { type: 'string' }, version: { type: 'number' } },
      required: ['datasetId', 'version'],
    },
  },
  {
    name: 'dataset_grant_access',
    description: 'Grant a consumer temporary, scoped, licensed access to a dataset version.',
    inputSchema: {
      type: 'object',
      properties: {
        datasetId: { type: 'string' },
        grantee: { type: 'string' },
        version: { type: 'number' },
        license: { type: 'string' },
        expiresAt: { type: 'string' },
        maxDownloads: { type: 'number', default: 1 },
      },
      required: ['datasetId', 'grantee'],
    },
  },
  {
    name: 'dataset_revoke_access',
    description: 'Revoke a previously issued access grant.',
    inputSchema: { type: 'object', properties: { token: { type: 'string' } }, required: ['token'] },
  },
  {
    name: 'dataset_download',
    description: 'Fetch dataset content through a scoped access grant.',
    inputSchema: { type: 'object', properties: { token: { type: 'string' } }, required: ['token'] },
  },
  {
    name: 'dataset_download_history',
    description: 'Fetch download history, optionally filtered to one dataset.',
    inputSchema: { type: 'object', properties: { datasetId: { type: 'string' } } },
  },
  {
    name: 'dataset_analytics',
    description: 'Aggregate download analytics for a dataset (totals by version and by grantee).',
    inputSchema: { type: 'object', properties: { datasetId: { type: 'string' } }, required: ['datasetId'] },
  },
];

const server = new Server(
  { name: 'ai-datamarket-pilot', version: '0.1.0' },
  { capabilities: { tools: {} } }
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args = {} } = request.params;
  try {
    switch (name) {
      case 'dataset_publish_version': {
        const result = await market.publishVersion(args.publisherId, args.datasetId, args);
        return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
      }
      case 'dataset_list_listings': {
        const result = await market.listListings(args);
        return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
      }
      case 'dataset_get_listing': {
        const result = await market.getListing(args.datasetId);
        return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
      }
      case 'dataset_verify_version': {
        const result = await market.verifyVersion(args.datasetId, args.version);
        return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
      }
      case 'dataset_grant_access': {
        const result = await market.grantAccess(args.datasetId, args);
        return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
      }
      case 'dataset_revoke_access': {
        const revoked = await market.revokeAccess(args.token);
        return { content: [{ type: 'text', text: JSON.stringify({ revoked }, null, 2) }] };
      }
      case 'dataset_download': {
        const result = await market.download(args.token);
        return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
      }
      case 'dataset_download_history': {
        const result = await market.downloadHistory(args);
        return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
      }
      case 'dataset_analytics': {
        const result = await market.analytics(args.datasetId);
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
console.error(`ai-datamarket-pilot MCP server running (store: ${rootDir})`);
