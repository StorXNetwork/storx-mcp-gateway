# SafeSave v0.1.0 – local test report

Date: 26 December 2026. Scope: Linux, Python 3.12.16, Node.js 24.24.0. An isolated Python virtual environment was installed using the resolved dependency lock, then tests were executed.

| Check | Result |
| --- | --- |
| Python tests (including SDK, CLI, concurrent quota, MCP stdio client/server, S3 SDK Stubber) | 30 passed, 0 failed |
| JavaScript SDK tests | 4 passed, 0 failed |
| Fresh dependency installation | Passed |
| Bandit 1.9.4 static Python scan (safesave and examples) | 0 findings |
| pip-audit 2.10.1 dependency scan | 36 resolved packages, 0 known vulnerabilities after remediation |
| Real StorX gateway / permission enforcement | Not tested; live mode gated |
| Independent pentest, multi-tenant load tests, macOS/Windows execution | Not performed |

Initial audit identified five known advisories in MCP SDK 1.29.0; upgraded to 1.30.0 and repeated audit/tests. The final scan reported none. This is a point-in-time scan, not a guarantee of security.

Verified rejection of malformed and traversal filenames, empty/oversized inputs, UTF-8 byte overflow, symlinks (POSIX), unauthorized CLI uploads, absent credentials, live mode without the verification flag, live MCP without its separate flag, and unexpected S3 routes. Confirmed that concurrent reservations respect the local cumulative cap; failed writes remain charged without exposing raw SDK errors. Confirmed conditional PUT parameters and no fallback with a mocked unsupported response. Verified end-to-end MCP stdio protocol exposes one upload tool, and demo receipt/hash and local content match.

No real credentials, production customer data or live StorX uploads were used. Provider support for conditional writes and scoped permissions is not established by SDK stubs. Mass production use is blocked pending the checklist in SECURITY.md, per-account controls and independent security review.

Reproduce:
```sh
python -m pip install -r requirements.lock
python -m unittest discover -s tests -v
node --test tests/js.test.mjs
python -m pip install bandit==1.9.4 pip-audit==2.10.1
python -m bandit -r safesave examples -q
python -m pip_audit -r requirements.lock --progress-spinner off
```
