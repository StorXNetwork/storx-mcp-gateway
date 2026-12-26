"""Fail-closed upload service. Configuration is operator-controlled, never AI-controlled."""
import hashlib
import os
import re
import sqlite3
import time
import uuid
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import urlsplit

ENDPOINT = "https://gateway.storx.io"
MAX_BYTES = 25 * 1024 * 1024
FILE_RE = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{0,119}\Z", re.ASCII)
BUCKET_RE = re.compile(r"[a-z0-9][a-z0-9-]{1,61}[a-z0-9]\Z", re.ASCII)
RESERVED = {"con", "prn", "aux", "nul", *(f"com{i}" for i in range(1,10)), *(f"lpt{i}" for i in range(1,10))}
MIME = {".txt": "text/plain", ".md": "text/markdown", ".json": "application/json",
        ".csv": "text/csv", ".pdf": "application/pdf", ".png": "image/png",
        ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp",
        ".mp4": "video/mp4", ".zip": "application/zip"}

class SafeSaveError(Exception):
    """A public, sanitized error (no raw SDK errors, secrets, or content)."""

def number(env, key, default, maximum):
    try:
        val = int(env.get(key, default))
        if not 1 <= val <= maximum:
            raise ValueError()
        return val
    except (TypeError, ValueError):
        raise SafeSaveError(f"Invalid operator setting: {key}") from None

@dataclass(frozen=True)
class Settings:
    mode: str
    bucket: str
    state: Path
    max_bytes: int
    budget_bytes: int
    daily_uploads: int

    @classmethod
    def from_env(cls, env=None):
        e = os.environ if env is None else env
        mode = e.get("SAFESAVE_MODE", "demo")
        if mode not in ("demo", "live"):
            raise SafeSaveError("Choose demo or live mode.")
        bucket = e.get("SAFESAVE_BUCKET", "safesave-demo" if mode == "demo" else "")
        if not BUCKET_RE.fullmatch(bucket):
            raise SafeSaveError("Set a dedicated vault name (3–63 lowercase letters, digits or hyphens).")
        if mode == "live" and e.get("SAFESAVE_LIVE_VERIFIED") != "YES":
            raise SafeSaveError("Live mode locked. Complete the vault permission checklist first.")
        base = Path(e.get("SAFESAVE_STATE_DIR", str(Path.home() / ".storx-safesave")))
        # Separate demo data from the live ledger and pin the live scope to its configured vault.
        state = base / mode / bucket
        return cls(mode, bucket, state, number(e, "SAFESAVE_MAX_BYTES", MAX_BYTES, MAX_BYTES),
                   number(e, "SAFESAVE_BUDGET_BYTES", 1024**3, 10**12),
                   number(e, "SAFESAVE_DAILY_UPLOADS", 100, 10000))

def validate_filename(name):
    if (not isinstance(name, str) or not FILE_RE.fullmatch(name) or ".." in name
            or name.endswith(".") or name.split(".")[0].lower() in RESERVED
            or Path(name).suffix.lower() not in MIME):
        raise SafeSaveError("Use a simple supported filename, no directories or executable extensions.")
    return MIME[Path(name).suffix.lower()]

def private_dir(path):
    path.mkdir(parents=True, exist_ok=True, mode=0o700)
    if path.is_symlink() or not path.is_dir() or (os.name == "posix" and path.stat().st_mode & 0o077):
        raise SafeSaveError("State directory must be private and not a symlink.")

class Ledger:
    def __init__(self, settings):
        self.settings = settings
        private_dir(settings.state)
        self.path = settings.state / "ledger.sqlite3"
        if self.path.is_symlink():
            raise SafeSaveError("Ledger must not be a symlink.")
        # Atomic file creation; never truncate an existing ledger.
        fd = os.open(self.path, os.O_CREAT | os.O_WRONLY | getattr(os, "O_NOFOLLOW", 0), 0o600)
        os.close(fd)
        if os.name == "posix" and self.path.stat().st_mode & 0o077:
            raise SafeSaveError("Ledger permissions must be private.")
        with self.connect() as db:
            db.execute("CREATE TABLE IF NOT EXISTS uploads (id TEXT PRIMARY KEY, day INTEGER NOT NULL, bytes INTEGER NOT NULL, status TEXT NOT NULL)")
    def connect(self):
        return sqlite3.connect(self.path, timeout=5)
    def reserve(self, event_id, size):
        day = int(time.time()) // 86400
        with self.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            used, = db.execute("SELECT COALESCE(SUM(bytes),0) FROM uploads").fetchone()
            count, = db.execute("SELECT COUNT(*) FROM uploads WHERE day=?", (day,)).fetchone()
            if used + size > self.settings.budget_bytes or count >= self.settings.daily_uploads:
                raise SafeSaveError("Upload limit reached. Ask the vault owner to review your budget.")
            db.execute("INSERT INTO uploads VALUES (?, ?, ?, 'reserved')", (event_id, day, size))
    def finish(self, event_id, status):
        with self.connect() as db:
            db.execute("UPDATE uploads SET status=? WHERE id=?", (status, event_id))
    def status(self):
        with self.connect() as db:
            rows = db.execute("SELECT status,COUNT(*),COALESCE(SUM(bytes),0) FROM uploads GROUP BY status").fetchall()
        return {"mode": self.settings.mode, "vault": self.settings.bucket,
                "budget_bytes": self.settings.budget_bytes,
                "reserved_bytes": sum(r[2] for r in rows),
                "daily_upload_limit": self.settings.daily_uploads,
                "uploads": {status: {"count": n, "bytes": size} for status,n,size in rows}}

class DemoStorage:
    def __init__(self, settings):
        self.directory = settings.state / "demo-files"
        private_dir(self.directory)
    def put(self, key, data, content_type):
        # Keys are generated by SafeSave; exclusive create additionally prevents overwrite.
        with (self.directory / key).open("xb") as file:
            file.write(data)

class StorXStorage:
    def __init__(self, settings, env=None):
        import boto3
        from botocore.config import Config
        e = os.environ if env is None else env
        access, secret = e.get("STORX_ACCESS_KEY"), e.get("STORX_SECRET_KEY")
        if not access or not secret:
            raise SafeSaveError("Set restricted StorX access credentials locally.")
        self.bucket = settings.bucket
        self.client = boto3.client("s3", endpoint_url=ENDPOINT, region_name="us-east-1",
            aws_access_key_id=access, aws_secret_access_key=secret, verify=True,
            config=Config(signature_version="s3v4", s3={"addressing_style":"path"},
                retries={"total_max_attempts":1}, connect_timeout=10, read_timeout=60,
                proxies={}, request_checksum_calculation="when_required",
                response_checksum_validation="when_required"))
        self.client.meta.events.register("before-send.s3", self._guard)
    def _guard(self, request, **kwargs):
        parts = urlsplit(request.url)
        if (parts.scheme != "https" or parts.netloc != "gateway.storx.io"
                or request.method != "PUT" or not parts.path.startswith("/" + self.bucket + "/")
                or parts.query or parts.fragment):
            raise SafeSaveError("Unexpected storage destination or operation blocked.")
    def put(self, key, data, content_type):
        # Never fall back to unconditional PUT if the storage does not support this.
        result = self.client.put_object(Bucket=self.bucket, Key=key, Body=data,
                                        ContentType=content_type, IfNoneMatch="*")
        if result.get("ResponseMetadata", {}).get("HTTPStatusCode") != 200:
            raise SafeSaveError("Storage did not confirm upload.")

class SafeSave:
    def __init__(self, settings=None, *, storage=None):
        self.settings = settings or Settings.from_env()
        self.ledger = Ledger(self.settings)
        self.storage = storage if storage is not None else (
            DemoStorage(self.settings) if self.settings.mode == "demo" else StorXStorage(self.settings))
    def save(self, name, data):
        mime = validate_filename(name)
        if type(data) is not bytes or not 1 <= len(data) <= self.settings.max_bytes:
            raise SafeSaveError("File is empty, not bytes, or exceeds the upload limit.")
        event = uuid.uuid4().hex
        key = f"{event}-{name}"
        try:
            self.ledger.reserve(event, len(data))
        except sqlite3.Error:
            raise SafeSaveError("Usage ledger unavailable; no upload attempted.") from None
        try:
            self.storage.put(key, data, mime)
        except Exception:
            # Unknown outcome is counted against quota; never retry automatically.
            try:
                self.ledger.finish(event, "unconfirmed")
            except sqlite3.Error:
                pass
            raise SafeSaveError("Upload not confirmed. Check the vault before trying again.") from None
        try:
            self.ledger.finish(event, "saved")
        except sqlite3.Error:
            raise SafeSaveError("Upload may have succeeded; audit status unavailable. Check your vault.") from None
        return {"status": "saved", "mode": self.settings.mode, "vault": self.settings.bucket,
                "key": key, "bytes": len(data), "sha256": hashlib.sha256(data).hexdigest()}
    def save_text(self, name, content):
        if not isinstance(content, str) or len(content) > self.settings.max_bytes:
            raise SafeSaveError("Invalid or oversized text.")
        try:
            data = content.encode("utf-8")
        except UnicodeError:
            raise SafeSaveError("Text must be valid UTF-8.") from None
        return self.save(name, data)
    def status(self):
        return self.ledger.status()
