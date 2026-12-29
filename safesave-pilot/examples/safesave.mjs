// JavaScript SDK: uses the same local Python policy engine and quota ledger.
// Call only after the user has approved the bytes and destination.
import { spawn } from "node:child_process";
export async function save(name, data, { approved = false, python = "python3" } = {}) {
  if (approved !== true) throw new Error("User approval required.");
  if (typeof name !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/.test(name))
    throw new Error("Invalid filename.");
  if (!Buffer.isBuffer(data) && typeof data !== "string") throw new Error("Use text or Buffer.");
  const length = typeof data === "string" ? Buffer.byteLength(data) : data.length;
  if (length < 1 || length > 25 * 1024 * 1024) throw new Error("Invalid file size.");
  const bytes = Buffer.from(data);
  return new Promise((resolve, reject) => {
    const child = spawn(python, ["-m", "safesave", "stdin", name, "--yes"], {shell: false, stdio: ["pipe","pipe","pipe"]});
    let out = "", err = "";
    child.stdin.on("error", () => {});
    child.stdout.on("data", chunk => {out += chunk; if (out.length > 16384) child.kill();});
    child.stderr.on("data", chunk => {err += chunk; if (err.length > 16384) child.kill();});
    child.on("error", () => reject(new Error("SafeSave unavailable.")));
    child.on("close", code => {
      if (code !== 0) return reject(new Error("Upload not confirmed. Check SafeSave locally."));
      try { resolve(JSON.parse(out)); } catch { reject(new Error("Invalid SafeSave response.")); }
    });
    child.stdin.end(bytes);
  });
}
