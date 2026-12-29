"""Local CLI; no network listener, no credential output."""
import argparse
import json
import os
import stat
import sys
from pathlib import Path
from .core import SafeSave, SafeSaveError

def main():
    args = argparse.ArgumentParser(description="SafeSave: save files to a dedicated AI vault.")
    commands = args.add_subparsers(dest="command", required=True)
    save = commands.add_parser("save", help="Save a local file (operator-selected).")
    save.add_argument("file")
    save.add_argument("--yes", action="store_true", help="Authorize upload to the configured vault.")
    stream = commands.add_parser("stdin", help="Save bytes from standard input.")
    stream.add_argument("name")
    stream.add_argument("--yes", action="store_true")
    commands.add_parser("status", help="Show local usage and audit totals.")
    commands.add_parser("demo", help="Save a sample locally; never contacts StorX.")
    commands.add_parser("mcp", help="Run upload-only MCP server over stdio.")
    a = args.parse_args()
    try:
        if a.command == "demo":
            # Demo is explicitly local even with live environment settings.
            os.environ["SAFESAVE_MODE"] = "demo"
            os.environ["SAFESAVE_BUCKET"] = "safesave-demo"
        service = SafeSave()
        if a.command == "mcp":
            from .mcp_server import run
            run(service)
            return 0
        if a.command == "status":
            result = service.status()
        elif a.command == "demo":
            result = service.save_text("welcome.txt", "Hello from StorX AI SafeSave!")
        else:
            if not a.yes:
                raise SafeSaveError("Review your file and destination, then repeat with --yes to authorize.")
            if a.command == "stdin":
                result = service.save(a.name, sys.stdin.buffer.read(service.settings.max_bytes + 1))
            else:
                path = Path(a.file)
                # Only an explicitly selected regular file; never follow a symlink on POSIX.
                fd = os.open(path, os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0))
                with os.fdopen(fd, "rb") as f:
                    if not stat.S_ISREG(os.fstat(f.fileno()).st_mode) or path.is_symlink():
                        raise SafeSaveError("Select a regular file, not a device or symlink.")
                    result = service.save(path.name, f.read(service.settings.max_bytes + 1))
        print(json.dumps(result, indent=2))
        return 0
    except SafeSaveError as error:
        print(str(error), file=sys.stderr)
        return 1
    except Exception:
        print("SafeSave could not complete the operation. Check local configuration and permissions.", file=sys.stderr)
        return 1

if __name__ == "__main__":
    sys.exit(main())
