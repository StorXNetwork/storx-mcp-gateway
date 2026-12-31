#!/usr/bin/env node

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ErrorCode,
  ListToolsRequestSchema,
  McpError,
} from "@modelcontextprotocol/sdk/types.js";
import { S3Client, ListBucketsCommand, ListObjectsV2Command, PutObjectCommand, GetObjectCommand, HeadObjectCommand, DeleteObjectCommand, CreateBucketCommand, DeleteBucketCommand } from '@aws-sdk/client-s3';
import { Upload } from '@aws-sdk/lib-storage';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { readFileSync, existsSync, statSync, createReadStream, createWriteStream, readdirSync, mkdirSync } from 'fs';
import { join, dirname, basename, extname, relative, sep } from 'path';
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

// Recursively walks a local directory and returns every regular file in it,
// at any depth, as absolute paths.
function walkDirRecursive(dirPath) {
  const files = [];
  for (const entry of readdirSync(dirPath, { withFileTypes: true })) {
    const fullPath = join(dirPath, entry.name);
    if (entry.isDirectory()) {
      files.push(...walkDirRecursive(fullPath));
    } else if (entry.isFile()) {
      files.push(fullPath);
    }
  }
  return files;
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
          description: "List objects in a specific bucket or vault or remote storage or path. Object keys can contain '/' to organize them into nested folders (e.g. 'reports/2026/q1.pdf'); pass that folder path as prefix to list only what's inside it. Set folderView to true to list one level at a time like a file browser (immediate files and subfolders of prefix) instead of every object under it.",
          inputSchema: {
            type: "object",
            properties: {
              bucket: {
                type: "string",
                description: "Name of the bucket or vault or remote storage to list objects from",
              },
              prefix: {
                type: "string",
                description: "Optional prefix to filter objects, or a folder path (e.g. 'reports/2026/') to list only its contents",
              },
              folderView: {
                type: "boolean",
                description: "List one folder level at a time: subfolders directly under prefix are returned as folders, and only files directly in prefix are returned as objects. Defaults to false (lists every object under prefix, at any depth).",
                default: false,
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
          description: "Delete an object from Storx storage or vault or remote storage. This is permanent and cannot be undone. Calling this WITHOUT confirm: true does not delete anything — it only returns a description of what would be deleted. Always show that description to the user and get their explicit go-ahead before calling again with confirm: true.",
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
              confirm: {
                type: "boolean",
                description: "Must be true to actually perform the deletion. Omit or set to false to preview what would be deleted without doing it.",
                default: false,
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
        {
          name: "upload_folder",
          description: "Upload a whole local folder to Storx storage, recursively, preserving its nested subfolder structure. Any number of subfolders and nesting levels are supported (e.g. folderA/sub1/deep1/file.txt becomes an object key with that same path). Every file inside the folder is uploaded, at every depth. Use this instead of calling upload_file once per file.",
          inputSchema: {
            type: "object",
            properties: {
              bucket: {
                type: "string",
                description: "Name of the bucket or vault or remote storage to upload to",
              },
              path: {
                type: "string",
                description: "Absolute local folder path on this computer to upload",
              },
              prefix: {
                type: "string",
                description: "Optional key prefix to upload under in the bucket (e.g. 'backups/2026/'), so the folder's contents land inside that virtual folder instead of at the bucket root.",
              },
            },
            required: ["bucket", "path"],
          },
        },
        {
          name: "download_folder",
          description: "Download every object under a bucket prefix (a virtual folder, at any nesting depth) to a local folder on this computer's disk, recreating the same nested subfolder structure.",
          inputSchema: {
            type: "object",
            properties: {
              bucket: {
                type: "string",
                description: "Name of the bucket or vault or remote storage",
              },
              prefix: {
                type: "string",
                description: "Folder path (key prefix) in the bucket to download, e.g. 'backups/2026/'. Omit to download the whole bucket.",
              },
              path: {
                type: "string",
                description: "Absolute local folder path on this computer to download into. Created if it doesn't exist.",
              },
            },
            required: ["bucket", "path"],
          },
        },
        {
          name: "delete_bucket",
          description: "Delete a bucket or vault from Storx storage. The bucket must be empty (all objects deleted first) or this will fail. This is permanent and cannot be undone. Calling this WITHOUT confirm: true does not delete anything — it only returns a description of what would be deleted. Always show that description to the user and get their explicit go-ahead before calling again with confirm: true.",
          inputSchema: {
            type: "object",
            properties: {
              bucket: {
                type: "string",
                description: "Name of the bucket or vault to delete",
              },
              confirm: {
                type: "boolean",
                description: "Must be true to actually perform the deletion. Omit or set to false to preview what would be deleted without doing it.",
                default: false,
              },
            },
            required: ["bucket"],
          },
        },
        {
          name: "get_bucket_details",
          description: "View details of a bucket or vault: its creation date, total object count, and total size. Equivalent to the 'View Vault Details' action in the Storx web dashboard.",
          inputSchema: {
            type: "object",
            properties: {
              bucket: {
                type: "string",
                description: "Name of the bucket or vault to inspect",
              },
            },
            required: ["bucket"],
          },
        },
        {
          name: "share_object",
          description: "Generate a time-limited, pre-signed download link for an object, so it can be shared with someone who doesn't have Storx credentials. This is the closest equivalent to the 'Share' action in the Storx web dashboard for an individual object (not a whole vault/bucket, and not a permanent public link — it expires). Anyone with the link can download the object until it expires, so calling this WITHOUT confirm: true does not generate a link — it only previews what would be shared. Always show that preview to the user and get their explicit go-ahead before calling again with confirm: true.",
          inputSchema: {
            type: "object",
            properties: {
              bucket: {
                type: "string",
                description: "Name of the bucket or vault containing the object",
              },
              key: {
                type: "string",
                description: "Object key/filename or file path to share",
              },
              expiresInSeconds: {
                type: "number",
                description: "How long the link stays valid, in seconds. Defaults to 3600 (1 hour). Maximum 604800 (7 days, the signing scheme's own limit).",
                default: 3600,
              },
              confirm: {
                type: "boolean",
                description: "Must be true to actually generate the share link. Omit or set to false to preview what would be shared without creating the link.",
                default: false,
              },
            },
            required: ["bucket", "key"],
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

          case "upload_folder":
            return await this.uploadFolder(request.params.arguments);

          case "download_folder":
            return await this.downloadFolder(request.params.arguments);

          case "delete_bucket":
            return await this.deleteBucket(request.params.arguments);

          case "get_bucket_details":
            return await this.getBucketDetails(request.params.arguments);

          case "share_object":
            return await this.shareObject(request.params.arguments);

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
        Delimiter: args.folderView ? '/' : undefined,
      });

      const result = await s3Client.send(command);

      const folders = (result.CommonPrefixes || []).map(p => p.Prefix);
      const files = result.Contents || [];

      if (folders.length === 0 && files.length === 0) {
        return {
          content: [
            {
              type: "text",
              text: `No objects found in bucket '${args.bucket}'${args.prefix ? ` with prefix '${args.prefix}'` : ''}`,
            },
          ],
        };
      }

      const lines = [];
      if (folders.length > 0) {
        lines.push(`${folders.length} subfolder${folders.length === 1 ? '' : 's'}:`);
        lines.push(...folders.map(f => `- ${f} (folder)`));
      }
      if (files.length > 0) {
        if (lines.length > 0) lines.push('');
        lines.push(`${files.length} object${files.length === 1 ? '' : 's'}:`);
        lines.push(...files.map(obj => `- ${obj.Key} (${obj.Size} bytes, modified: ${obj.LastModified})`));
      }

      return {
        content: [
          {
            type: "text",
            text: `In '${args.bucket}'${args.prefix ? ` under '${args.prefix}'` : ''}:\n${lines.join('\n')}`,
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

  async uploadFolder(args) {
    try {
      if (!existsSync(args.path)) {
        throw new Error(`Local folder not found: ${args.path}`);
      }
      if (!statSync(args.path).isDirectory()) {
        throw new Error(`Not a folder: ${args.path}`);
      }

      const files = walkDirRecursive(args.path);
      if (files.length === 0) {
        return {
          content: [
            {
              type: "text",
              text: `Folder '${args.path}' contains no files to upload.`,
            },
          ],
        };
      }

      const prefix = args.prefix ? (args.prefix.endsWith('/') ? args.prefix : `${args.prefix}/`) : '';
      let totalBytes = 0;
      const uploaded = [];

      for (const filePath of files) {
        const relativeKey = relative(args.path, filePath).split(sep).join('/');
        const key = `${prefix}${relativeKey}`;
        const stat = statSync(filePath);
        const contentType = guessContentType(filePath);

        const upload = new Upload({
          client: s3Client,
          params: {
            Bucket: args.bucket,
            Key: key,
            Body: createReadStream(filePath),
            ContentType: contentType,
          },
        });
        await upload.done();

        totalBytes += stat.size;
        uploaded.push(`- ${key} (${stat.size} bytes)`);
      }

      return {
        content: [
          {
            type: "text",
            text: `Successfully uploaded ${files.length} files (${totalBytes} bytes total) from '${args.path}' to '${args.bucket}'${prefix ? `/${prefix}` : ''}:\n${uploaded.join('\n')}`,
          },
        ],
      };
    } catch (error) {
      throw new Error(`Failed to upload folder: ${error.message}`);
    }
  }

  async downloadFolder(args) {
    try {
      const prefix = args.prefix || '';
      let continuationToken;
      const keys = [];
      do {
        const page = await s3Client.send(new ListObjectsV2Command({
          Bucket: args.bucket,
          Prefix: prefix,
          ContinuationToken: continuationToken,
        }));
        for (const obj of page.Contents || []) {
          if (!obj.Key.endsWith('/')) keys.push(obj.Key);
        }
        continuationToken = page.IsTruncated ? page.NextContinuationToken : undefined;
      } while (continuationToken);

      if (keys.length === 0) {
        return {
          content: [
            {
              type: "text",
              text: `No objects found in '${args.bucket}'${prefix ? ` under '${prefix}'` : ''} to download.`,
            },
          ],
        };
      }

      let totalBytes = 0;
      const downloaded = [];
      for (const key of keys) {
        const relativeKey = key.startsWith(prefix) ? key.slice(prefix.length) : key;
        const localPath = join(args.path, ...relativeKey.split('/'));
        mkdirSync(dirname(localPath), { recursive: true });

        const result = await s3Client.send(new GetObjectCommand({ Bucket: args.bucket, Key: key }));
        await pipeline(result.Body, createWriteStream(localPath));
        const stat = statSync(localPath);

        totalBytes += stat.size;
        downloaded.push(`- ${key} -> ${localPath} (${stat.size} bytes)`);
      }

      return {
        content: [
          {
            type: "text",
            text: `Successfully downloaded ${keys.length} objects (${totalBytes} bytes total) from '${args.bucket}'${prefix ? `/${prefix}` : ''} to '${args.path}':\n${downloaded.join('\n')}`,
          },
        ],
      };
    } catch (error) {
      throw new Error(`Failed to download folder: ${error.message}`);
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
      if (!args.confirm) {
        let sizeNote = '';
        try {
          const head = await s3Client.send(new HeadObjectCommand({ Bucket: args.bucket, Key: args.key }));
          sizeNote = ` (${head.ContentLength} bytes, last modified ${head.LastModified})`;
        } catch {
          // Object may not exist, or HEAD isn't supported — still show the preview.
        }
        return {
          content: [
            {
              type: "text",
              text: `This would permanently delete '${args.key}' from bucket '${args.bucket}'${sizeNote}. This cannot be undone.\nNothing has been deleted. Confirm with the user, then call delete_object again with confirm: true to proceed.`,
            },
          ],
        };
      }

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

  async deleteBucket(args) {
    try {
      if (!args.confirm) {
        let countNote = '';
        try {
          const peek = await s3Client.send(new ListObjectsV2Command({ Bucket: args.bucket, MaxKeys: 1 }));
          countNote = peek.KeyCount > 0 ? ' This bucket is NOT empty — the delete will fail until it is.' : ' This bucket appears to be empty.';
        } catch {
          // Bucket may not exist — still show the preview.
        }
        return {
          content: [
            {
              type: "text",
              text: `This would permanently delete the bucket '${args.bucket}'.${countNote} This cannot be undone.\nNothing has been deleted. Confirm with the user, then call delete_bucket again with confirm: true to proceed.`,
            },
          ],
        };
      }

      const command = new DeleteBucketCommand({
        Bucket: args.bucket,
      });

      await s3Client.send(command);

      return {
        content: [
          {
            type: "text",
            text: `Successfully deleted bucket '${args.bucket}'`,
          },
        ],
      };
    } catch (error) {
      throw new Error(`Failed to delete bucket: ${error.message}`);
    }
  }

  async getBucketDetails(args) {
    try {
      const listBucketsResult = await s3Client.send(new ListBucketsCommand({}));
      const bucket = listBucketsResult.Buckets.find(b => b.Name === args.bucket);
      if (!bucket) {
        throw new Error(`Bucket '${args.bucket}' not found`);
      }

      let objectCount = 0;
      let totalBytes = 0;
      let continuationToken;
      do {
        const page = await s3Client.send(new ListObjectsV2Command({
          Bucket: args.bucket,
          ContinuationToken: continuationToken,
        }));
        objectCount += page.KeyCount || 0;
        for (const obj of page.Contents || []) totalBytes += obj.Size || 0;
        continuationToken = page.IsTruncated ? page.NextContinuationToken : undefined;
      } while (continuationToken);

      return {
        content: [
          {
            type: "text",
            text: `Bucket '${args.bucket}':\n- Created: ${bucket.CreationDate}\n- Objects: ${objectCount}\n- Total size: ${totalBytes} bytes`,
          },
        ],
      };
    } catch (error) {
      throw new Error(`Failed to get bucket details: ${error.message}`);
    }
  }

  async shareObject(args) {
    try {
      const expiresIn = Math.min(args.expiresInSeconds || 3600, 604800);

      if (!args.confirm) {
        return {
          content: [
            {
              type: "text",
              text: `This would generate a public download link for '${args.key}' in bucket '${args.bucket}', valid for ${expiresIn} seconds. Anyone with the link can download the object until it expires — no Storx credentials needed.\nNo link has been generated. Confirm with the user, then call share_object again with confirm: true to proceed.`,
            },
          ],
        };
      }

      const command = new GetObjectCommand({
        Bucket: args.bucket,
        Key: args.key,
      });

      const url = await getSignedUrl(s3Client, command, { expiresIn });

      return {
        content: [
          {
            type: "text",
            text: `Share link for '${args.bucket}/${args.key}' (expires in ${expiresIn}s):\n${url}`,
          },
        ],
      };
    } catch (error) {
      throw new Error(`Failed to create share link: ${error.message}`);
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