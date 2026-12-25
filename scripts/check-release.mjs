import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const read = (file) => JSON.parse(readFileSync(file, "utf8"));

function decode(value) {
  const bytes = Buffer.from(value, "base64");
  assert.ok(value && bytes.toString("base64") === value, "Invalid base64");
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}

function verifyPackage(path, signature, pubkey, version, target) {
  // Tauri wraps both Minisign text files in base64. Only trust the version
  // printed by Minisign after it verifies the package and the global signature.
  const sig = path + ".minisig";
  writeFileSync(sig, decode(signature));
  const comment = execFileSync(
    "minisign",
    ["-VQ", "-p", pubkey, "-x", sig, "-m", path],
    {
      encoding: "utf8",
    },
  );
  assert.deepEqual(
    comment
      .trimEnd()
      .split("\t")
      .filter((s) => s.startsWith("version:")),
    [`version:${version}`],
  );

  // Read only the packaged executable. The NSIS launcher itself is 32-bit.
  const options = { maxBuffer: 128 * 1024 * 1024 };
  if (target === "windows-x86_64") {
    const exe = execFileSync(
      "7z",
      ["x", "-tNsis", "-so", path, "ByteDay.exe"],
      options,
    );
    assert.equal(exe.toString("latin1", 0, 2), "MZ");
    const pe = exe.readUInt32LE(0x3c);
    assert.equal(exe.readUInt32LE(pe), 0x4550, "Expected PE executable");
    assert.equal(exe.readUInt16LE(pe + 4), 0x8664, "Expected AMD64");
  } else {
    const app = execFileSync(
      "tar",
      ["-xOzf", path, "ByteDay.app/Contents/MacOS/ByteDay"],
      options,
    );
    assert.equal(app.readUInt32LE(0), 0xfeedfacf, "Expected 64-bit Mach-O");
    assert.equal(
      app.readUInt32LE(4),
      target === "darwin-aarch64" ? 0x0100000c : 0x01000007,
      target,
    );
  }
}

export function checkRelease(dir, release, tag, config) {
  const { version } = config;
  assert.equal(release.isDraft, true, "Expected an unpublished release");
  assert.equal(tag, "v" + version);
  assert.equal(release.tagName, tag);
  const assets = new Map(release.assets.map((a) => [a.name, a.size]));
  function asset(name) {
    const file = join(dir, name);
    assert.ok(assets.get(name) > 0, `Missing release asset: ${name}`);
    assert.equal(statSync(file).size, assets.get(name), name);
    return file;
  }

  const manifest = read(asset("latest.json"));
  assert.equal(manifest.version, version);
  const pubkey = join(dir, "updater.pub");
  writeFileSync(pubkey, decode(config.plugins.updater.pubkey));
  for (const [target, installer, name] of [
    ["darwin-aarch64", "app", "ByteDay_aarch64.app.tar.gz"],
    ["darwin-x86_64", "app", "ByteDay_x64.app.tar.gz"],
    ["windows-x86_64", "nsis", `ByteDay_${version}_x64-setup.exe`],
  ]) {
    const path = asset(name);
    const signature = readFileSync(asset(name + ".sig"), "utf8").trim();
    // The updater prefers installer-specific entries over generic fallbacks.
    for (const key of [target, target + "-" + installer]) {
      const entry = manifest.platforms[key];
      assert.equal(
        entry?.url,
        `https://github.com/Mal-Jovi/ByteDay/releases/download/${tag}/${name}`,
        key,
      );
      assert.equal(entry.signature, signature, `Signature mismatch: ${key}`);
    }
    verifyPackage(path, signature, pubkey, version, target);
  }
}

assert.equal(typeof import.meta.main, "boolean", "Run with current Node 24");
if (import.meta.main) {
  const [dir, releaseFile, tag] = process.argv.slice(2);
  checkRelease(
    dir,
    read(releaseFile),
    tag,
    read(new URL("../src-tauri/tauri.conf.json", import.meta.url)),
  );
}
