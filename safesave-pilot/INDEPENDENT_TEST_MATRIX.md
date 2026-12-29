# Independent testing request — before accepting PR

Please test this code separately in an isolated staging environment before accepting the pull request. The previous independent prototype's local report records 30 Python + 4 JavaScript tests passed, zero Bandit findings, and zero known vulnerabilities in 36 resolved dependencies after upgrading MCP to 1.30.0. These are prior local results, not independently verified staging/production results.

## Reproduce
From the checkout of the proposed revision. Use Python 3.12 or newer:
```sh
cd safesave-pilot
python3.12 -m venv .venv
# activate the environment appropriate to your OS
python -m pip install -r requirements.lock
python -m safesave demo
python -m unittest discover -s tests -v
node --test tests/js.test.mjs
python -m pip install bandit==1.9.4 pip-audit==2.10.1
python -m bandit -r safesave examples -q
python -m pip_audit -r requirements.lock --progress-spinner off
```

## Acceptance parameters
Use synthetic files and specifically authorized, disposable staging vault(s). Do not use production customer data or master credentials. Record OS, versions, test dates, results, error rates, latency, bytes accepted, and any failures.

| Area | Suggested parameters | Expected |
| --- | --- | --- |
| Local demo | No credentials; disconnected network | Local receipt and hash match; no remote traffic |
| OS/runtime | Linux, Windows, macOS; Python 3.12 and 3.13, current patched Node.js | Clean install; SDK/CLI/MCP workflows work |
| File sizes | 0 B, 1 B, 1 KiB, 1 MiB, 25 MiB, 25 MiB + 1 B | Empty and over-limit fail; valid sizes intact |
| File types | TXT, MD, JSON, CSV, PDF, PNG, JPEG, WebP, MP4, ZIP; disallowed filename/extensions | Allow only expected types; scan content separately |
| Filename validation | Duplicate names, Unicode, traversal, reserved names, malformed/long names | Unique keys; invalid input rejected |
| Vault isolation | Two disposable vaults, restricted credentials and revoked/expired credentials | Writes only to approved vault; no cross-vault/read/list/delete/share access through direct S3 or MCP |
| Atomic writes | Repeat an exact key and simultaneous conditional PUT in disposable staging | Duplicate write rejected by provider; no overwrite or unconditional fallback |
| Consent | CLI without --yes, SDK without approval, MCP per-use client prompt | No unapproved upload; disable auto-approval |
| Limits | 64-byte configured file limit; small cumulative budget; UTC day rollover; 1/10/100 concurrent attempts | Limits respected; ledger consistent; failures conservatively counted; enforce account-wide limits separately |
| Faults | Timeout, network drop, failed TLS, revoked access, unsupported conditional PUT, locked ledger | Fail closed; no credential exposure; no unsafe retries; unconfirmed status |
| Load | Gradually ramp staging-only 1, 10, 100 clients; agree limits with StorX before higher concurrency | Record p50/p95/p99 timings, errors, resource usage and cost; stop on anomaly; no production impact |
| Integrity | Compare receipt SHA-256 and owner-downloaded staging test data | Exact bytes match |
| Regression | Existing Node.js gateway's list/upload/download/delete/create tools on independent staging | Prior behavior unchanged; do not test destructive operations on existing customer vaults |
| Release | Security review, dependency rescan, billing quotas, data protection and incident response | Maintainer sign-off before live pilot; independent security and operational sign-off before mass customer use |

Do not enable live mode or approve the PR until findings are resolved and storage-side authorization and conditional-write support are demonstrated. Keep SafeSave separate from the original gateway's existing read/delete tools. Live MCP additionally requires explicit verification of client consent controls. Do not treat mock success as evidence of real provider security.
