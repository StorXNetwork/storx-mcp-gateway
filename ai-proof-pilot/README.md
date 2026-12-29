# AI Proof (pilot)

Implements issue #7: verifiable evidence for AI agent transactions. Records
signed agent authorizations and transaction evidence with SHA-256 hashes,
timestamps and metadata, supports authorized/revocable sharing with a
grantee, export, and optional external anchoring (recording a reference to
an independent, externally-verifiable anchor).

As the issue notes: a recorded hash proves the evidence has not been
altered since it was stored — it does not, by itself, establish the legal
validity of the underlying transaction. `proof_export` always carries that
disclaimer alongside the data.

## Status

Pilot / demo mode only, following the same pattern as `safesave-pilot/`:
evidence and share grants live in local JSON files
(`~/.storx-ai-proof-pilot/` by default, override with `AI_PROOF_ROOT`). Not
wired to a live StorX bucket, not integrated into the main gateway
(`index.js`), and external anchoring only records a reference string — it
does not itself submit anything to an external ledger.

## Layout

- `src/core.mjs` — `ProofStore` class.
- `src/mcp_server.mjs` — MCP server exposing `proof_record`, `proof_get`,
  `proof_list`, `proof_verify`, `proof_anchor`, `proof_share`,
  `proof_revoke_share`, `proof_resolve_share`, `proof_export` over stdio.
- `test/core.test.mjs` — unit tests (`node --test test/*.test.mjs`).

## Usage

```bash
npm install
npm test
node src/mcp_server.mjs
```
