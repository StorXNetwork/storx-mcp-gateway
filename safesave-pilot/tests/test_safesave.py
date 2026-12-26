import asyncio
import hashlib
import json
import os
import subprocess
import sys
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

from botocore.stub import Stubber
from safesave.core import SafeSave, SafeSaveError, Settings, StorXStorage, validate_filename
from safesave.mcp_server import create_server

class SafeSaveTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.env = {"SAFESAVE_STATE_DIR": self.tmp.name, "SAFESAVE_MAX_BYTES":"64",
                    "SAFESAVE_BUDGET_BYTES":"100", "SAFESAVE_DAILY_UPLOADS":"3"}
        self.settings = Settings.from_env(self.env)
        self.s = SafeSave(self.settings)

    def test_demo_roundtrip(self):
        data = b"hello"
        result = self.s.save("report.txt", data)
        self.assertEqual(result["mode"], "demo")
        self.assertEqual(result["sha256"], hashlib.sha256(data).hexdigest())
        self.assertEqual((self.settings.state/"demo-files"/result["key"]).read_bytes(), data)
    def test_duplicate_filenames_distinct(self):
        self.assertNotEqual(self.s.save("same.txt", b"a")["key"], self.s.save("same.txt", b"b")["key"])
    def test_invalid_paths(self):
        for name in ["../x.pdf", "/x.txt", "C:\\a.txt", "a/b.txt", "a..txt", "a\n.txt", "a.exe", "a.html", "CON.txt", ".hidden.txt", "", "é.txt", "x"*130+".txt"]:
            with self.subTest(name=name), self.assertRaises(SafeSaveError):
                validate_filename(name)
    def test_empty(self):
        with self.assertRaises(SafeSaveError): self.s.save("a.txt", b"")
    def test_wrong_type(self):
        with self.assertRaises(SafeSaveError): self.s.save("a.txt", "x")
    def test_oversize(self):
        with self.assertRaises(SafeSaveError): self.s.save("a.txt", b"x"*65)
        self.assertEqual(self.s.status()["reserved_bytes"], 0)
    def test_utf8_byte_limit(self):
        with self.assertRaises(SafeSaveError): self.s.save_text("a.txt", "🙂"*17)
    def test_surrogate(self):
        with self.assertRaises(SafeSaveError): self.s.save_text("a.txt", "\ud800")
    def test_quota(self):
        self.s.save("a.txt", b"x"*60)
        with self.assertRaises(SafeSaveError): self.s.save("b.txt", b"x"*41)
        self.assertEqual(self.s.status()["reserved_bytes"], 60)
    def test_count_limit(self):
        for _ in range(3): self.s.save("a.txt", b"x")
        with self.assertRaises(SafeSaveError): self.s.save("a.txt", b"x")
    def test_concurrent_quota(self):
        def attempt(_):
            try: self.s.save("a.txt", b"x"*40); return 1
            except SafeSaveError: return 0
        with ThreadPoolExecutor(max_workers=12) as pool:
            self.assertEqual(sum(pool.map(attempt, range(24))), 2)
        self.assertEqual(self.s.status()["reserved_bytes"], 80)
    def test_persistent_ledger(self):
        self.s.save("a.txt", b"x"*60)
        with self.assertRaises(SafeSaveError): SafeSave(self.settings).save("b.txt", b"x"*41)
    def test_failed_upload_counts_and_redacts(self):
        storage = Mock()
        storage.put.side_effect = RuntimeError("SECRET credential and content")
        service = SafeSave(self.settings, storage=storage)
        with self.assertRaisesRegex(SafeSaveError, "Upload not confirmed") as ctx:
            service.save("a.txt", b"x"*60)
        self.assertNotIn("SECRET", str(ctx.exception))
        self.assertEqual(service.status()["uploads"]["unconfirmed"]["bytes"], 60)
        self.assertEqual(storage.put.call_count, 1)
    def test_ledger_failure_no_upload(self):
        storage = Mock()
        service = SafeSave(self.settings, storage=storage)
        import sqlite3
        with patch.object(service.ledger, "reserve", side_effect=sqlite3.OperationalError("broken")):
            with self.assertRaises(SafeSaveError): service.save("a.txt", b"x")
        storage.put.assert_not_called()
    def test_no_overwrite_demo(self):
        self.s.storage.put("same.txt", b"a", "text/plain")
        with self.assertRaises(FileExistsError): self.s.storage.put("same.txt", b"b", "text/plain")
        self.assertEqual((self.settings.state/"demo-files"/"same.txt").read_bytes(), b"a")
    def test_live_locked(self):
        with self.assertRaisesRegex(SafeSaveError, "locked"):
            Settings.from_env({**self.env,"SAFESAVE_MODE":"live","SAFESAVE_BUCKET":"ai-vault"})
    def test_bad_settings(self):
        for key, val in [("SAFESAVE_MAX_BYTES","-1"),("SAFESAVE_BUCKET","bad/path"),("SAFESAVE_MODE","test"),("SAFESAVE_BUDGET_BYTES","n/a")]:
            with self.subTest(key=key), self.assertRaises(SafeSaveError):
                Settings.from_env({**self.env,key:val})
    def live(self):
        settings = Settings.from_env({**self.env,"SAFESAVE_MODE":"live","SAFESAVE_BUCKET":"ai-vault","SAFESAVE_LIVE_VERIFIED":"YES"})
        return settings, StorXStorage(settings, {"STORX_ACCESS_KEY":"testing","STORX_SECRET_KEY":"testing"})
    def test_missing_live_credentials(self):
        settings,_ = self.live()
        with self.assertRaises(SafeSaveError): StorXStorage(settings,{})
    def test_s3_conditional_put(self):
        settings,storage = self.live()
        with Stubber(storage.client) as stub:
            stub.add_response("put_object", {"ResponseMetadata":{"HTTPStatusCode":200}},
                              {"Bucket":"ai-vault","Key":"file.txt","Body":b"x","ContentType":"text/plain","IfNoneMatch":"*"})
            storage.put("file.txt", b"x","text/plain")
            stub.assert_no_pending_responses()
    def test_s3_no_unsafe_fallback(self):
        settings,storage = self.live()
        service = SafeSave(settings, storage=storage)
        with Stubber(storage.client) as stub:
            stub.add_client_error("put_object", service_error_code="NotImplemented", http_status_code=501)
            with self.assertRaises(SafeSaveError): service.save("a.txt", b"x")
            stub.assert_no_pending_responses()
        self.assertEqual(service.status()["uploads"]["unconfirmed"]["count"], 1)
    def test_s3_route_guard(self):
        _,storage = self.live()
        storage._guard(SimpleNamespace(url="https://gateway.storx.io/ai-vault/a.txt", method="PUT"))
        for url,method in [("http://gateway.storx.io/ai-vault/a","PUT"),("https://evil.test/ai-vault/a","PUT"),
                           ("https://gateway.storx.io/other/a","PUT"),("https://gateway.storx.io/ai-vault/a","GET"),
                           ("https://gateway.storx.io/ai-vault/a?acl","PUT")]:
            with self.subTest(url=url,method=method), self.assertRaises(SafeSaveError):
                storage._guard(SimpleNamespace(url=url, method=method))
    def test_mcp_only_save(self):
        server=create_server(self.s)
        tools=asyncio.run(server.list_tools())
        self.assertEqual([t.name for t in tools], ["save_generated_text"])
        self.assertEqual(set(tools[0].inputSchema["properties"]), {"filename","text"})
    def test_mcp_save(self):
        server=create_server(self.s)
        result=asyncio.run(server.call_tool("save_generated_text", {"filename":"mcp.txt","text":"hello"}))
        self.assertIn("saved", str(result))
    def test_mcp_rejects_traversal(self):
        server=create_server(self.s)
        result=asyncio.run(server.call_tool("save_generated_text", {"filename":"../x.txt","text":"hello"}))
        self.assertIn("error", str(result))
        self.assertEqual(self.s.status()["reserved_bytes"], 0)
    def test_mcp_stdio_end_to_end(self):
        from mcp import ClientSession, StdioServerParameters
        from mcp.client.stdio import stdio_client
        async def scenario():
            params = StdioServerParameters(command=sys.executable, args=["-m","safesave","mcp"], env={**self.env,"SAFESAVE_MODE":"demo"})
            async with stdio_client(params) as (reader,writer):
                async with ClientSession(reader,writer) as client:
                    await client.initialize()
                    tools=await client.list_tools()
                    self.assertEqual([t.name for t in tools.tools],["save_generated_text"])
                    result=await client.call_tool("save_generated_text",{"filename":"test.md","text":"demo"})
                    self.assertFalse(result.isError)
                    self.assertIn("saved",str(result))
        asyncio.run(asyncio.wait_for(scenario(), timeout=15))
    def test_live_mcp_separate_gate(self):
        from safesave.mcp_server import run
        settings,storage = self.live()
        service = SafeSave(settings, storage=storage)
        with patch.dict(os.environ, {"SAFESAVE_MCP_LIVE":"NO"}):
            with self.assertRaisesRegex(SafeSaveError, "locked"): run(service)
    def test_cli_requires_approval(self):
        p=subprocess.run([sys.executable,"-m","safesave","stdin","a.txt"], input=b"hi", capture_output=True,env={**os.environ,**self.env})
        self.assertEqual(p.returncode,1)
        self.assertIn(b"authorize",p.stderr)
    def test_cli_demo_and_status(self):
        p=subprocess.run([sys.executable,"-m","safesave","demo"],capture_output=True,env={**os.environ,**self.env})
        self.assertEqual(p.returncode,0,p.stderr)
        self.assertEqual(json.loads(p.stdout)["mode"],"demo")
    @unittest.skipUnless(os.name=="posix","POSIX symlinks")
    def test_cli_symlink_denied(self):
        target=Path(self.tmp.name)/"secret.txt"
        target.write_text("test")
        link=Path(self.tmp.name)/"link.txt"
        link.symlink_to(target)
        p=subprocess.run([sys.executable,"-m","safesave","save",str(link),"--yes"],capture_output=True,env={**os.environ,**self.env})
        self.assertEqual(p.returncode,1)
    @unittest.skipUnless(os.name=="posix","POSIX permissions")
    def test_private_state(self):
        self.assertEqual(self.s.ledger.path.stat().st_mode & 0o077,0)
        self.assertEqual(self.settings.state.stat().st_mode & 0o077,0)

if __name__=="__main__": unittest.main()
