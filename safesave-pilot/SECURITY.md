# Security and launch checklist

## Trust model
This is a single-owner local process, not multi-tenant SaaS. The local OS account and operator are trusted. AI inputs are untrusted. The fixed HTTPS StorX endpoint comes from the upstream MCP gateway. Credentials are explicitly provided locally via environment variables (not stored by this project); use your OS vault or secret manager to inject them. Protect environment/process access. Demo data is local plaintext in private directories; this is not client-side encryption. StorX encryption and data residency are not independently verified here.

## Controls and limits
- No exposed read/list/delete/share/create-vault operations; MCP tool accepts only text and a simple filename.
- CLI requires explicit --yes; SDK callers and MCP clients are responsible for actual user consent. Prompt injection can still induce uploads if the client auto-approves. Keep auto-approval off; do not submit sensitive data to AI unless permitted.
- Fixed endpoint, TLS verification, S3 signed requests, restricted PUT destination guard, no redirects to another destination and no unconditional write fallback. Random key plus conditional PUT; actual atomic enforcement depends on the provider. No retries on unknown outcomes.
- Local private ledger, atomic reservations and quota enforcement across concurrent callers using the same state directory. Attempts are conservatively charged even on failure. State directory cannot be shared among tenants. Host process memory/CPU, billing, retention, global quotas and DLP/malware scanning remain deployment responsibilities.
- No executable or HTML extensions; extension checks are not malware scanning. Do not open untrusted output. No remote URL or arbitrary filesystem paths in agent tools. CLI reads only manually selected regular files.
- No content or credentials in normal logs. Local audit stores opaque event ID, UTC day, bytes, status; not a tamper-proof audit trail.
- Local stdio MCP process trusts the host AI client; the SDK parses incoming JSON before the upload-size check. Restrict input/process memory at host level. No public HTTP service.

## Required before a live pilot
On a dedicated, expendable vault with the owner's explicit authorization:
- [ ] Verify storage-side access key scope and expiry/revocation. A leaked key must not read/list/delete/share or access any other vault, including via direct S3 API.
- [ ] Confirm conditional PUT is atomic: first write succeeds and a collision with the exact same key is rejected, including concurrent writes. If not supported, do not enable live mode.
- [ ] Confirm existing data remains unchanged; confirm authorized owner can view expected content and hash; verify retention, encryption, restore and data deletion workflows separately.
- [ ] Confirm account-wide quotas, spend limits, rate limits, incident response, key rotation and data protection controls with StorX.
- [ ] Check SDK interoperability on supported OS, real gateway response, TLS, failures (network drop, timeout, revocation), expected receipts and operational logs.
- [ ] For MCP, verify client prompts before each upload and disable automatic approval. No remote MCP deployment.
- [ ] Run latest dependency vulnerability audit, independent code/architecture review, and authorized load testing on a staging environment. Set usage cohort and monitor failures, retention, cost and abuse before expanding.

The local operator's verification flag is a deliberate consent gate, not cryptographic proof or a self-test of StorX permissions. If any prerequisite is missing, stay in demo mode. Do not claim this is certified or safe for unrestricted mass deployment.

## Reporting
Report potential security issues privately to the repository owner using GitHub's private vulnerability reporting if enabled, rather than publishing secrets, credentials or exploitable details in public issues. Revoke any exposed keys immediately.
