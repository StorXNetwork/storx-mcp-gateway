#!/usr/bin/env node

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ErrorCode,
  ListToolsRequestSchema,
  McpError,
} from "@modelcontextprotocol/sdk/types.js";
import { S3Client, ListBucketsCommand, ListObjectsV2Command, PutObjectCommand, GetObjectCommand, DeleteObjectCommand, CreateBucketCommand } from '@aws-sdk/client-s3';
import { Upload } from '@aws-sdk/lib-storage';
import { readFileSync, existsSync, statSync, createReadStream, createWriteStream } from 'fs';
import { join, dirname, basename, extname } from 'path';
import { pipeline } from 'stream/promises';
import { fileURLToPath } from 'url';
import { homedir } from 'os';
import dotenv from 'dotenv';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// Minimal extension -> MIME type map, used when contentType isn't given explicitly.
const MIME_TYPES = {
  '.txt': 'text/plain', '.md': 'text/markdown', '.csv': 'text/csv', '.html': 'text/html',
  '.json': 'application/json', '.xml': 'application/xml', '.pdf': 'application/pdf',
  '.zip': 'application/zip', '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.ppt': 'application/vnd.ms-powerpoint',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.svg': 'image/svg+xml',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav',
  '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.avi': 'video/x-msvideo', '.webm': 'video/webm',
};

function guessContentType(filePath) {
  return MIME_TYPES[extname(filePath).toLowerCase()] || 'application/octet-stream';
}

dotenv.config({ path: join(__dirname, '.env') });

// Load configuration: claude_desktop_config.json first, falling back to
// process.env (populated from .env for local development)
function loadConfig() {
  // Try multiple possible paths for claude_desktop_config.json
  const possiblePaths = [
    join(homedir(), 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json'), // macOS
    join(homedir(), 'AppData', 'Roaming', 'Claude', 'claude_desktop_config.json'), // Windows
    join(homedir(), '.config', 'Claude', 'claude_desktop_config.json'), // Linux
    join(__dirname, 'claude_desktop_config.json'), // Current directory
    join(process.cwd(), 'claude_desktop_config.json'), // Working directory
  ];

  let configPath = null;
  for (const path of possiblePaths) {
    if (existsSync(path)) {
      configPath = path;
      break;
    }
  }

  if (!configPath) {
    // No claude_desktop_config.json - fall back to plain environment
    // variables (e.g. loaded from a local .env file).
    const config = {
      accessKey: process.env.STORX_ACCESS_KEY || process.env.AWS_ACCESS_KEY_ID,
      secretKey: process.env.STORX_SECRET_KEY || process.env.AWS_SECRET_ACCESS_KEY,
      endpoint: process.env.STORX_ENDPOINT || process.env.AWS_ENDPOINT_URL || 'https://gateway.storx.io',
      region: process.env.STORX_REGION || process.env.AWS_REGION || 'us-east-1',
    };

    const missing = ['accessKey', 'secretKey'].filter(field => !config[field]);
    if (missing.length > 0) {
      console.error('ERROR: claude_desktop_config.json file not found, and required environment variables are not set.');
      console.error('Searched for claude_desktop_config.json in the following locations:');
      possiblePaths.forEach(path => console.error(`  - ${path}`));
      console.error('\nEither create that file with your Storx MCP server configuration under the mcpServers section,');
      console.error('or set STORX_ACCESS_KEY and STORX_SECRET_KEY (in this project\'s .env file, for local development).');
      process.exit(1);
    }

    console.error('Loaded configuration from environment variables (.env)');
    return config;
  }

  try {
    const configData = readFileSync(configPath, 'utf8');
    const fullConfig = JSON.parse(configData);
    
    // Extract Storx MCP server config from claude_desktop_config.json
    // Expected structure: { "mcpServers": { "storx": { "env": { ... } } } }
    const mcpServers = fullConfig.mcpServers || {};
    const storxConfig = mcpServers.storx || mcpServers['storx-mcp-server'] || {};
    const envConfig = storxConfig.env || {};
    
    // Map environment variables to our expected format
    const config = {
      accessKey: envConfig.STORX_ACCESS_KEY || envConfig.AWS_ACCESS_KEY_ID || process.env.STORX_ACCESS_KEY,
      secretKey: envConfig.STORX_SECRET_KEY || envConfig.AWS_SECRET_ACCESS_KEY || process.env.STORX_SECRET_KEY,
      endpoint: envConfig.STORX_ENDPOINT || envConfig.AWS_ENDPOINT_URL || process.env.STORX_ENDPOINT || 'https://gateway.storx.io',
      region: envConfig.STORX_REGION || envConfig.AWS_REGION || process.env.STORX_REGION || 'us-east-1'
    };
    
    // Validate required fields
    const requiredFields = ['accessKey', 'secretKey'];
    const missing = requiredFields.filter(field => !config[field]);
    
    if (missing.length > 0) {
      console.error('env is not set');
      console.error('Missing environment variables for Storx MCP server:');
      missing.forEach(field => {
        const envVarName = field === 'accessKey' ? 'STORX_ACCESS_KEY or AWS_ACCESS_KEY_ID' : 'STORX_SECRET_KEY or AWS_SECRET_ACCESS_KEY';
        console.error(`  - ${envVarName}`);
      });
      console.error('\nExample configuration in claude_desktop_config.json:');
      console.error(`{
  "mcpServers": {
    "storx": {
      "command": "npx",
      "args": ["-y", "@storxnetwork/storx-mcp-gateway@latest"],
      "env": {
        "STORX_ACCESS_KEY": "your_access_key_here",
        "STORX_SECRET_KEY": "your_secret_key_here"
      }
    }
  }
}`);
      process.exit(1);
    }
    
    console.error(`Loaded configuration from: ${configPath}`);
    return config;
  } catch (error) {
    console.error('ERROR: Failed to parse claude_desktop_config.json');
    console.error('Please ensure it contains valid JSON format.');
    console.error(`Error: ${error.message}`);
    process.exit(1);
  }
}

// Load and validate configuration
const config = loadConfig();

// Configure Storx client
const STORX_CONFIG = {
  credentials: {
    accessKeyId: config.accessKey,
    secretAccessKey: config.secretKey,
  },
  endpoint: config.endpoint,
  region: config.region,
  forcePathStyle: true,
};

// Initialize S3 client for Storx
const s3Client = new S3Client(STORX_CONFIG);

class StorxMCPServer {
  constructor() {
    this.server = new Server(
      {
        name: "storx-mcp-server",
        version: "0.1.0",
      },
      {
        capabilities: {
          tools: {},
        },
      }
    );

    this.setupToolHandlers();
    
    // Error handling
    this.server.onerror = (error) => console.error("[MCP Error]", error);
    process.on("SIGINT", async () => {
      await this.server.close();
      process.exit(0);
    });
  }

  setupToolHandlers() {
    // List available tools
    this.server.setRequestHandler(ListToolsRequestSchema, async () => ({
      tools: [
        {
          name: "list_buckets",
          description: "List all buckets or vaults or remote storage or paths in Storx storage",
          inputSchema: {
            type: "object",
            properties: {},
          },
        },
        {
          name: "list_objects",
          description: "List objects in a specific bucket or vault or remote storage or path",
          inputSchema: {
            type: "object",
            properties: {
              bucket: {
                type: "string",
                description: "Name of the bucket or vault or remote storage to list objects from",
              },
              prefix: {
                type: "string",
                description: "Optional prefix to filter objects or file path",
              },
            },
            required: ["bucket"],
          },
        },
        {
          name: "upload_object",
          description: "Upload small TEXT content, typed directly in the chat, to Storx storage. Only for text you are generating or editing inline (notes, snippets, JSON, config). It cannot send an existing file from disk and is not safe for binary data — use upload_file for an existing file (images, video, audio, documents, zip, or any large file).",
          inputSchema: {
            type: "object",
            properties: {
              bucket: {
                type: "string",
                description: "Name of the bucket or vault or remote storage",
              },
              key: {
                type: "string",
                description: "Object key/filename or file path",
              },
              content: {
                type: "string",
                description: "Text content to upload",
              },
              contentType: {
                type: "string",
                description: "MIME type of the content or file type of the file",
                default: "text/plain",
              },
            },
            required: ["bucket", "key", "content"],
          },
        },
        {
          name: "download_object",
          description: "Download a TEXT object from Storx storage and return its content inline in the chat. Only use this for small text files (notes, JSON, config, etc) — it reads the whole object into memory and into the conversation. For binary files (images, video, audio, zip, documents) or large files, use download_file instead.",
          inputSchema: {
            type: "object",
            properties: {
              bucket: {
                type: "string",
                description: "Name of the bucket or vault or remote storage",
              },
              key: {
                type: "string",
                description: "Object key/filename or file path",
              },
            },
            required: ["bucket", "key"],
          },
        },
        {
          name: "upload_file",
          description: "Upload a file from a local path on this computer's disk to Storx storage, supporting any file type (images, video, audio, PDFs, documents, zip archives, etc) and any file size, via a streamed multipart upload. Use this instead of upload_object whenever the user refers to an existing file on disk rather than text content to type out.",
          inputSchema: {
            type: "object",
            properties: {
              bucket: {
                type: "string",
                description: "Name of the bucket or vault or remote storage to upload to",
              },
              path: {
                type: "string",
                description: "Absolute local file path on this computer to upload",
              },
              key: {
                type: "string",
                description: "Object key/filename to store it as. Defaults to the local file's own name if omitted.",
              },
              contentType: {
                type: "string",
                description: "Optional MIME type override. Guessed from the file extension if omitted.",
              },
            },
            required: ["bucket", "path"],
          },
        },
        {
          name: "download_file",
          description: "Download an object of any type or size from Storx storage directly to a local file path on this computer's disk, without passing its content through the chat. Use this instead of download_object for binary files (images, video, audio, documents, zip) or large files.",
          inputSchema: {
            type: "object",
            properties: {
              bucket: {
                type: "string",
                description: "Name of the bucket or vault or remote storage",
              },
              key: {
                type: "string",
                description: "Object key/filename or file path to download",
              },
              path: {
                type: "string",
                description: "Absolute local file path on this computer to save the downloaded content to",
              },
            },
            required: ["bucket", "key", "path"],
          },
        },
        {
          name: "delete_object",
          description: "Delete an object from Storx storage or vault or remote storage",
          inputSchema: {
            type: "object",
            properties: {
              bucket: {
                type: "string",
                description: "Name of the bucket or vault or remote storage",
              },
              key: {
                type: "string",
                description: "Object key/filename or file path to delete",
              },
            },
            required: ["bucket", "key"],
          },
        },
        {
          name: "create_bucket",
          description: "Create a new bucket or vault or remote storage in Storx storage",
          inputSchema: {
            type: "object",
            properties: {
              bucket: {
                type: "string",
                description: "Name of the bucket or vault or remote storage to create",
              },
            },
            required: ["bucket"],
          },
        },
      ],
    }));

    // Handle tool calls
    this.server.setRequestHandler(CallToolRequestSchema, async (request) => {
      try {
        switch (request.params.name) {
          case "list_buckets":
            return await this.listBuckets();
          
          case "list_objects":
            return await this.listObjects(request.params.arguments);
          
          case "upload_object":
            return await this.uploadObject(request.params.arguments);
          
          case "download_object":
            return await this.downloadObject(request.params.arguments);

          case "upload_file":
            return await this.uploadFile(request.params.arguments);

          case "download_file":
            return await this.downloadFile(request.params.arguments);

          case "delete_object":
            return await this.deleteObject(request.params.arguments);
          
          case "create_bucket":
            return await this.createBucket(request.params.arguments);
          
          default:
            throw new McpError(
              ErrorCode.MethodNotFound,
              `Unknown tool: ${request.params.name}`
            );
        }
      } catch (error) {
        throw new McpError(
          ErrorCode.InternalError,
          `Tool execution failed: ${error.message}`
        );
      }
    });
  }

  async listBuckets() {
    try {
      const command = new ListBucketsCommand({});
      const result = await s3Client.send(command);
      
      return {
        content: [
          {
            type: "text",
            text: `Found ${result.Buckets.length} buckets:\n${result.Buckets
              .map(bucket => `- ${bucket.Name} (created: ${bucket.CreationDate})`)
              .join('\n')}`,
          },
        ],
      };
    } catch (error) {
      throw new Error(`Failed to list buckets: ${error.message}`);
    }
  }

  async listObjects(args) {
    try {
      const command = new ListObjectsV2Command({
        Bucket: args.bucket,
        Prefix: args.prefix || '',
      });
      
      const result = await s3Client.send(command);
      
      if (!result.Contents || result.Contents.length === 0) {
        return {
          content: [
            {
              type: "text",
              text: `No objects found in bucket '${args.bucket}'${args.prefix ? ` with prefix '${args.prefix}'` : ''}`,
            },
          ],
        };
      }

      return {
        content: [
          {
            type: "text",
            text: `Found ${result.Contents.length} objects in '${args.bucket}':\n${result.Contents
              .map(obj => `- ${obj.Key} (${obj.Size} bytes, modified: ${obj.LastModified})`)
              .join('\n')}`,
          },
        ],
      };
    } catch (error) {
      throw new Error(`Failed to list objects: ${error.message}`);
    }
  }

  async uploadObject(args) {
    try {
      const command = new PutObjectCommand({
        Bucket: args.bucket,
        Key: args.key,
        Body: args.content,
        ContentType: args.contentType || 'text/plain',
      });

      await s3Client.send(command);
      
      return {
        content: [
          {
            type: "text",
            text: `Successfully uploaded '${args.key}' to bucket '${args.bucket}'`,
          },
        ],
      };
    } catch (error) {
      throw new Error(`Failed to upload object: ${error.message}`);
    }
  }

  async downloadObject(args) {
    try {
      const command = new GetObjectCommand({
        Bucket: args.bucket,
        Key: args.key,
      });

      const result = await s3Client.send(command);
      const content = await result.Body.transformToString();
      
      return {
        content: [
          {
            type: "text",
            text: `Content of '${args.key}' from bucket '${args.bucket}':\n\n${content}`,
          },
        ],
      };
    } catch (error) {
      throw new Error(`Failed to download object: ${error.message}`);
    }
  }

  async uploadFile(args) {
    try {
      if (!existsSync(args.path)) {
        throw new Error(`Local file not found: ${args.path}`);
      }
      const stat = statSync(args.path);
      if (!stat.isFile()) {
        throw new Error(`Not a file: ${args.path}`);
      }

      const key = args.key || basename(args.path);
      const contentType = args.contentType || guessContentType(args.path);

      const upload = new Upload({
        client: s3Client,
        params: {
          Bucket: args.bucket,
          Key: key,
          Body: createReadStream(args.path),
          ContentType: contentType,
        },
      });

      await upload.done();

      return {
        content: [
          {
            type: "text",
            text: `Successfully uploaded '${args.path}' (${stat.size} bytes, ${contentType}) to '${args.bucket}/${key}'`,
          },
        ],
      };
    } catch (error) {
      throw new Error(`Failed to upload file: ${error.message}`);
    }
  }

  async downloadFile(args) {
    try {
      const command = new GetObjectCommand({
        Bucket: args.bucket,
        Key: args.key,
      });

      const result = await s3Client.send(command);
      await pipeline(result.Body, createWriteStream(args.path));
      const stat = statSync(args.path);

      return {
        content: [
          {
            type: "text",
            text: `Successfully downloaded '${args.bucket}/${args.key}' (${stat.size} bytes) to '${args.path}'`,
          },
        ],
      };
    } catch (error) {
      throw new Error(`Failed to download file: ${error.message}`);
    }
  }

  async deleteObject(args) {
    try {
      const command = new DeleteObjectCommand({
        Bucket: args.bucket,
        Key: args.key,
      });

      await s3Client.send(command);
      
      return {
        content: [
          {
            type: "text",
            text: `Successfully deleted '${args.key}' from bucket '${args.bucket}'`,
          },
        ],
      };
    } catch (error) {
      throw new Error(`Failed to delete object: ${error.message}`);
    }
  }

  async createBucket(args) {
    try {
      const command = new CreateBucketCommand({
        Bucket: args.bucket,
      });

      await s3Client.send(command);
      
      return {
        content: [
          {
            type: "text",
            text: `Successfully created bucket '${args.bucket}'`,
          },
        ],
      };
    } catch (error) {
      throw new Error(`Failed to create bucket: ${error.message}`);
    }
  }

  async run() {
    const transport = new StdioServerTransport();
    await this.server.connect(transport);
    console.error("Storx MCP server running on stdio");
  }
}

const server = new StorxMCPServer();
server.run().catch(console.error);