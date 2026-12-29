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
import { FileDrop } from './core.mjs';

const rootDir = process.env.FILEDROP_ROOT || join(homedir(), '.storx-filedrop-pilot');
const filedrop = new FileDrop(rootDir);

const TOOLS = [
  {
    name: 'filedrop_create_upload_link',
    description: 'Create a scoped, single-use link that a sender can upload exactly one file to.',
    inputSchema: {
      type: 'object',
      properties: {
        expiresAt: { type: 'string', description: 'ISO 8601 expiry' },
        maxSizeBytes: { type: 'number' },
        maxDownloads: { type: 'number', default: 1 },
        createdBy: { type: 'string' },
      },
    },
  },
  {
    name: 'filedrop_submit_upload',
    description: 'Submit a file to a pending upload link; mints a scoped download link on success.',
    inputSchema: {
      type: 'object',
      properties: {
        token: { type: 'string' },
        filename: { type: 'string' },
        content: { type: 'string', description: 'File content (text)' },
        contentType: { type: 'string' },
      },
      required: ['token', 'filename', 'content'],
    },
  },
  {
    name: 'filedrop_download',
    description: 'Fetch a file through a scoped download link.',
    inputSchema: { type: 'object', properties: { token: { type: 'string' } }, required: ['token'] },
  },
  {
    name: 'filedrop_revoke_link',
    description: 'Revoke an upload or download link.',
    inputSchema: { type: 'object', properties: { token: { type: 'string' } }, required: ['token'] },
  },
  {
    name: 'filedrop_list_links',
    description: 'List upload/download links, optionally filtered by creator.',
    inputSchema: { type: 'object', properties: { createdBy: { type: 'string' } } },
  },
];

const server = new Server(
  { name: 'ai-filedrop-pilot', version: '0.1.0' },
  { capabilities: { tools: {} } }
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args = {} } = request.params;
  try {
    switch (name) {
      case 'filedrop_create_upload_link': {
        const link = await filedrop.createUploadLink(args);
        return { content: [{ type: 'text', text: JSON.stringify(link, null, 2) }] };
      }
      case 'filedrop_submit_upload': {
        const result = await filedrop.submitUpload(args.token, args);
        return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
      }
      case 'filedrop_download': {
        const result = await filedrop.download(args.token);
        return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
      }
      case 'filedrop_revoke_link': {
        const revoked = await filedrop.revoke(args.token);
        return { content: [{ type: 'text', text: JSON.stringify({ revoked }, null, 2) }] };
      }
      case 'filedrop_list_links': {
        const links = await filedrop.list(args);
        return { content: [{ type: 'text', text: JSON.stringify(links, null, 2) }] };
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
console.error(`ai-filedrop-pilot MCP server running (store: ${rootDir})`);
