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
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { ReceiptVault } from '../../receiptvault-pilot/src/core.mjs';
import { AgentMemory } from '../../ai-memory-pilot/src/core.mjs';
import { BackupManager } from '../../ai-backup-pilot/src/core.mjs';
import { ProductCatalog } from '../../merchanthub-pilot/src/core.mjs';
import { ProofStore } from '../../ai-proof-pilot/src/core.mjs';
import { FileDrop } from '../../filedrop-pilot/src/core.mjs';
import { KnowledgeVault } from '../../knowledgevault-pilot/src/core.mjs';
import { DataMarket } from '../../datamarket-pilot/src/core.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));

/**
 * Single unified MCP server combining every pilot module (issues #3-#10)
 * into one process, so a single MCP connection can exercise all of them
 * instead of launching eight separate servers.
 *
 * Each pilot keeps its own independent on-disk store (same env var names
 * as its standalone server, so nothing changes for anyone already using
 * one directly), and its own tool name prefix, so there is no overlap
 * between them:
 *   receipt_*   -> AI ReceiptVault   (#3)
 *   memory_*    -> AI Memory         (#4)
 *   backup_*    -> AI Backup         (#5)
 *   catalog_*   -> AI MerchantHub    (#6)
 *   proof_*     -> AI Proof          (#7)
 *   filedrop_*  -> AI FileDrop       (#8)
 *   kv_*        -> AI Knowledge Vault(#9)
 *   dataset_*   -> AI DataMarket     (#10)
 *
 * Demo-mode only, same as every pilot it wraps: local disk, no network,
 * not wired into the main gateway (index.js).
 */

const stores = {
  receiptvault: new ReceiptVault(process.env.RECEIPTVAULT_ROOT || join(homedir(), '.storx-receiptvault-pilot')),
  memory: new AgentMemory(process.env.AI_MEMORY_ROOT || join(homedir(), '.storx-ai-memory-pilot')),
  backup: new BackupManager(process.env.AI_BACKUP_ROOT || join(homedir(), '.storx-ai-backup-pilot')),
  catalog: new ProductCatalog(process.env.MERCHANTHUB_ROOT || join(homedir(), '.storx-merchanthub-pilot')),
  proof: new ProofStore(process.env.AI_PROOF_ROOT || join(homedir(), '.storx-ai-proof-pilot')),
  filedrop: new FileDrop(process.env.FILEDROP_ROOT || join(homedir(), '.storx-filedrop-pilot')),
  kv: new KnowledgeVault(process.env.KNOWLEDGEVAULT_ROOT || join(homedir(), '.storx-knowledgevault-pilot')),
  dataset: new DataMarket(process.env.DATAMARKET_ROOT || join(homedir(), '.storx-datamarket-pilot')),
};

const TOOLS = [
  // --- AI ReceiptVault (#3) ---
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
        purchaseDate: { type: 'string' },
        agentId: { type: 'string' },
        authorization: { type: 'object' },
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
      properties: { vendor: { type: 'string' }, from: { type: 'string' }, to: { type: 'string' } },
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
      properties: { vendor: { type: 'string' }, from: { type: 'string' }, to: { type: 'string' } },
    },
  },

  // --- AI Memory (#4) ---
  {
    name: 'memory_set',
    description: 'Store or update an approved memory entry (preference/summary) scoped to an agent.',
    inputSchema: {
      type: 'object',
      properties: {
        scope: { type: 'string' },
        key: { type: 'string' },
        value: {},
        tags: { type: 'array', items: { type: 'string' } },
        approved: { type: 'boolean' },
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
    inputSchema: { type: 'object', properties: { scope: { type: 'string' }, tag: { type: 'string' } } },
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
    description: 'Export memory entries (optionally scoped) as portable JSON.',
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

  // --- AI Backup (#5) ---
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
    description: 'Show the incremental diff of a snapshot vs. its parent.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
  },
  {
    name: 'backup_verify',
    description: 'Verify integrity of a stored snapshot by recomputing file hashes.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
  },
  {
    name: 'backup_restore',
    description: 'Restore a snapshot to a target directory (dry run by default).',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string' }, targetDir: { type: 'string' }, dryRun: { type: 'boolean' } },
      required: ['id', 'targetDir'],
    },
  },
  {
    name: 'backup_prune',
    description: 'Apply a retention policy: keep the N most recent snapshots, delete the rest.',
    inputSchema: {
      type: 'object',
      properties: { workspaceDir: { type: 'string' }, keep: { type: 'number' } },
      required: ['workspaceDir'],
    },
  },

  // --- AI MerchantHub (#6) ---
  {
    name: 'catalog_upsert_product',
    description: "Create or update a merchant's product listing.",
    inputSchema: {
      type: 'object',
      properties: { merchantId: { type: 'string' }, product: { type: 'object' } },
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
    description: 'List/search product listings.',
    inputSchema: {
      type: 'object',
      properties: { merchantId: { type: 'string' }, availability: { type: 'string' }, query: { type: 'string' } },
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
    inputSchema: { type: 'object', properties: { merchantId: { type: 'string' } }, required: ['merchantId'] },
  },

  // --- AI Proof (#7) ---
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
    description: 'Attach an optional external anchor reference to evidence.',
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
    description: 'Resolve a share token to its evidence record.',
    inputSchema: { type: 'object', properties: { token: { type: 'string' } }, required: ['token'] },
  },
  {
    name: 'proof_export',
    description: 'Export an evidence record with its integrity status and legal-validity disclaimer.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
  },

  // --- AI FileDrop (#8) ---
  {
    name: 'filedrop_create_upload_link',
    description: 'Create a scoped, single-use link that a sender can upload exactly one file to.',
    inputSchema: {
      type: 'object',
      properties: {
        expiresAt: { type: 'string' },
        maxSizeBytes: { type: 'number' },
        maxDownloads: { type: 'number' },
        createdBy: { type: 'string' },
      },
    },
  },
  {
    name: 'filedrop_submit_upload',
    description: 'Submit a file to a pending upload link.',
    inputSchema: {
      type: 'object',
      properties: {
        token: { type: 'string' },
        filename: { type: 'string' },
        content: { type: 'string' },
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

  // --- AI Knowledge Vault (#9) ---
  {
    name: 'kv_put_document',
    description: 'Create or update a document in a knowledge vault.',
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
    description: 'List version history for a document.',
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
    description: 'Search documents in a vault, scoped to what the actor can read.',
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

  // --- AI DataMarket (#10) ---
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
        maxDownloads: { type: 'number' },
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
    description: 'Aggregate download analytics for a dataset.',
    inputSchema: { type: 'object', properties: { datasetId: { type: 'string' } }, required: ['datasetId'] },
  },
];

const HANDLERS = {
  receipt_store: (a) => stores.receiptvault.store(a),
  receipt_get: (a) => stores.receiptvault.get(a.id),
  receipt_list: (a) => stores.receiptvault.list(a),
  receipt_verify: (a) => stores.receiptvault.verify(a.id),
  receipt_export_csv: (a) => stores.receiptvault.exportCsv(a),

  memory_set: (a) => stores.memory.set(a.scope, a.key, a.value, { tags: a.tags, approved: a.approved }),
  memory_get: (a) => stores.memory.get(a.scope, a.key),
  memory_list: (a) => stores.memory.list(a),
  memory_delete: (a) => stores.memory.delete(a.scope, a.key),
  memory_export: (a) => stores.memory.export(a),
  memory_import: (a) => stores.memory.import(a.entries),

  backup_create: (a) => stores.backup.createSnapshot(a.workspaceDir, { label: a.label }),
  backup_list: (a) => stores.backup.list(a),
  backup_diff: (a) => stores.backup.diff(a.id),
  backup_verify: (a) => stores.backup.verify(a.id),
  backup_restore: (a) => stores.backup.restore(a.id, a.targetDir, { dryRun: a.dryRun ?? true }),
  backup_prune: (a) => stores.backup.prune(a),

  catalog_upsert_product: (a) => stores.catalog.upsertProduct(a.merchantId, a.product),
  catalog_get_product: (a) => stores.catalog.getProduct(a.merchantId, a.sku),
  catalog_list_products: (a) => stores.catalog.listProducts(a),
  catalog_delete_product: (a) => stores.catalog.deleteProduct(a.merchantId, a.sku),
  catalog_export: (a) => stores.catalog.exportCatalog(a.merchantId),

  proof_record: (a) => stores.proof.record(a),
  proof_get: (a) => stores.proof.get(a.id),
  proof_list: (a) => stores.proof.list(a),
  proof_verify: (a) => stores.proof.verify(a.id),
  proof_anchor: (a) => stores.proof.anchor(a.id, a.anchorRef),
  proof_share: (a) => stores.proof.share(a.id, a),
  proof_revoke_share: (a) => stores.proof.revokeShare(a.token),
  proof_resolve_share: (a) => stores.proof.resolveShare(a.token),
  proof_export: (a) => stores.proof.export(a.id),

  filedrop_create_upload_link: (a) => stores.filedrop.createUploadLink(a),
  filedrop_submit_upload: (a) => stores.filedrop.submitUpload(a.token, a),
  filedrop_download: (a) => stores.filedrop.download(a.token),
  filedrop_revoke_link: (a) => stores.filedrop.revoke(a.token),
  filedrop_list_links: (a) => stores.filedrop.list(a),

  kv_put_document: (a) => stores.kv.putDocument(a.vaultId, a.docId, a),
  kv_get_document: (a) => stores.kv.getDocument(a.vaultId, a.docId, a),
  kv_list_versions: (a) => stores.kv.listVersions(a.vaultId, a.docId, a),
  kv_grant_access: (a) => stores.kv.grantAccess(a.vaultId, a.docId, a),
  kv_revoke_access: (a) => stores.kv.revokeAccess(a.vaultId, a.docId, a),
  kv_search: (a) => stores.kv.search(a.vaultId, a),
  kv_audit_log: (a) => stores.kv.auditLog(a.vaultId, a),

  dataset_publish_version: (a) => stores.dataset.publishVersion(a.publisherId, a.datasetId, a),
  dataset_list_listings: (a) => stores.dataset.listListings(a),
  dataset_get_listing: (a) => stores.dataset.getListing(a.datasetId),
  dataset_verify_version: (a) => stores.dataset.verifyVersion(a.datasetId, a.version),
  dataset_grant_access: (a) => stores.dataset.grantAccess(a.datasetId, a),
  dataset_revoke_access: (a) => stores.dataset.revokeAccess(a.token),
  dataset_download: (a) => stores.dataset.download(a.token),
  dataset_download_history: (a) => stores.dataset.downloadHistory(a),
  dataset_analytics: (a) => stores.dataset.analytics(a.datasetId),
};

export function createServer() {
  const server = new Server(
    { name: 'ai-storage-pilots-mcp', version: '0.1.0' },
    { capabilities: { tools: {} } }
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }));

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: args = {} } = request.params;
    const handler = HANDLERS[name];
    if (!handler) throw new McpError(ErrorCode.MethodNotFound, `Unknown tool: ${name}`);
    try {
      const result = await handler(args);
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
    } catch (err) {
      if (err instanceof McpError) throw err;
      throw new McpError(ErrorCode.InternalError, err.message);
    }
  });

  return server;
}

export { TOOLS, HANDLERS, stores };

if (import.meta.url === `file://${process.argv[1]}`) {
  const server = createServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error(`ai-storage-pilots-mcp running with ${TOOLS.length} tools from 8 pilots`);
}
