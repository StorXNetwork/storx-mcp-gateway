# StorX AI SafeSave

**Pilot v0.1.0 — try locally without an account.** Save AI-generated reports, datasets and media to a dedicated StorX vault without exposing read, delete or share tools to AI applications.

This isolated companion pilot (separate from the existing Node.js gateway) implements [StorX feature request #1](https://github.com/StorXNetwork/storx-mcp-gateway/issues/1). It is not an official StorX release and has not been certified for production. No existing StorX service or customer data is modified.

## Get started in 3 steps

Requires Python 3.12 or newer; use a current patched Python 3.12 or 3.13 release for the pilot. The pinned dependency lock cannot install on Python 3.11. Node.js is optional for the JavaScript example. On Windows use PowerShell and `py -3.12 -m venv .venv` in place of the Unix venv command.

1. Open a terminal and download the project:
   ```sh
   git clone https://github.com/StorXNetwork/storx-mcp-gateway.git
   cd storx-mcp-gateway/safesave-pilot
   python3.12 -m venv .venv
   source .venv/bin/activate
   python -m pip install -r requirements.lock
   ```
   Windows activation: `.venv\Scripts\Activate.ps1`.
2. Try the built-in **local demo** (no account, no network upload):
   ```sh
   python -m safesave demo
   ```
   A JSON receipt with `"status": "saved", "mode": "demo"` means the sample was saved **on your computer**, not on StorX.
3. Save your own generated file (review the content first):
   ```sh
   python -m safesave save report.pdf --yes
   python -m safesave status
   ```
   Replace report.pdf with a file you choose. The default mode is local demo. View files inside ~/.storx-safesave/demo/safesave-demo/demo-files.

## Connect to StorX (isolated pilot only)

**Do not use a master key or an existing customer vault.** Live mode is intentionally locked until the checklist in [SECURITY.md](SECURITY.md) is completed.

1. Create a dedicated empty AI vault in the StorX dashboard.
2. Ask the StorX team to confirm and independently test **vault-scoped upload-only credentials**, no existing object overwrite, no reads, no lists, no deletes, no public sharing, expiry and revocation. In particular confirm atomic support for conditional PUT `If-None-Match: *` at the documented S3 endpoint. If this is unavailable, stay in demo mode.
3. In a private terminal set environment variables using your own secure credential manager or run these Bash commands (no secrets in command history):
   ```sh
   export SAFESAVE_MODE=live
   export SAFESAVE_BUCKET=your-dedicated-ai-vault
   read -rsp "StorX scoped access key: " STORX_ACCESS_KEY; echo
   read -rsp "StorX scoped secret key: " STORX_SECRET_KEY; echo
   export STORX_ACCESS_KEY STORX_SECRET_KEY
   # Only after the checklist is independently verified:
   export SAFESAVE_LIVE_VERIFIED=YES
   python -m safesave save report.pdf --yes
   python -m safesave status
   ```
4. Check your private StorX dashboard for the matching unique key. Receipt with mode live only means the gateway returned success, not independent verification of durability. Revoke access in the dashboard when finished; clear secrets from the environment.

## AI app integrations

### Python / DiCompute / LangChain / n8n
Use an operator-controlled Python process; the same policy engine handles all uploads.
```python
from safesave import SafeSave
service = SafeSave()
# Call only after explicit user approval for this content and destination.
receipt = service.save_text("report.md", "# AI research report")
print(receipt)
```
Binary data: `service.save("report.pdf", pdf_bytes)`. See [DiCompute example](examples/dicompute.py). DiCompute and n8n adapters can invoke the CLI with bytes over stdin. No direct production integration has been deployed.

### JavaScript
```js
import { save } from "./examples/safesave.mjs";
const receipt = await save("report.md", "# AI research report", {approved:true});
console.log(receipt);
```
Run from the repository with the Python environment activated. Set the optional python parameter to the trusted absolute virtual-environment interpreter path if needed. Only set approved after the user has approved the specific content and destination.

### Claude Desktop and other local MCP clients
Configure the client's MCP server using the **absolute** virtual-environment Python path; installing the project makes it importable regardless of working directory:
```sh
python -m pip install --no-deps .
```
Example MCP configuration (replace the path with yours):
```json
{"mcpServers":{"storx-safesave":{"command":"/absolute/path/.venv/bin/python","args":["-m","safesave","mcp"],"env":{"SAFESAVE_MODE":"demo"}}}}
```
Restart the client, find the single tool `save_generated_text`, and ask it to save a sample report. Require per-call human confirmation in the client; the tool description alone is not an approval enforcement mechanism. Do not enable automatic approval. Local stdio only; never expose this process via HTTP or internet-facing relays. Live MCP additionally requires `SAFESAVE_MCP_LIVE=YES` and the checklist. Use a trusted secret injection mechanism, never paste StorX keys into chat. ChatGPT and other hosted AI tools require a separately reviewed integration; they cannot connect directly to this local stdio server.

## Limits & receipts
- Per file: 25 MiB maximum; MVP accepts TXT, MD, JSON, CSV, PDF, PNG/JPEG/WebP, MP4, ZIP. Content is not inspected; treat uploaded files as untrusted and scan separately before opening.
- Default local cumulative attempted-upload budget: 1 GiB; UTC daily attempt limit: 100. Operators may configure SAFESAVE_MAX_BYTES, SAFESAVE_BUDGET_BYTES and SAFESAVE_DAILY_UPLOADS (see source for max limits).
- SQLite reservations are atomic and failures count toward the budget. Do not delete/edit the ledger to reset the cap. This is a local limit, not an account-wide quota; administrators must enforce account-wide quotas and billing controls.
- Every attempt records an opaque ID, UTC day, byte count and outcome. Content and credentials are never written to the ledger. Each success receipt includes the unique key, SHA-256 of the input, vault and bytes.
- Unconfirmed upload means it may have succeeded; inspect the private vault before retrying. No automatic retry or unconditional write fallback.

## Tests
```sh
python -m unittest discover -s tests -v
node --test tests/js.test.mjs
```
See [test results](TEST_REPORT.md) and [security/release checklist](SECURITY.md).

## Why it matters
10,000 active users saving 100 MB per day could generate 365 TB of new logical storage annually with full retention. This is illustrative, not a forecast; actual adoption, bytes stored and retention should be measured.

MIT license. No endorsement or affiliation is implied.
