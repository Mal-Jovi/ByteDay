import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { checkRelease } from "./check-release.mjs";

const arm = "darwin-aarch64";
const intel = "darwin-x86_64";
const windows = "windows-x86_64";
const macFile = "ByteDay_aarch64.app.tar.gz";
const exeFile = "ByteDay_1.2.3_x64-setup.exe";

function fixture(
  t,
  { cpu = 0x0100000c, machine = 0x8664, signed = "1.2.3" } = {},
) {
  const dir = mkdtempSync(join(tmpdir(), "byteday-release-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = (name) => join(dir, name);
  const run = (cmd, args, input) =>
    execFileSync(cmd, args, { cwd: dir, input });
  run("minisign", ["-GW", "-p", "test.pub", "-s", "test.key"]);
  const config = {
    version: "1.2.3",
    plugins: { updater: { pubkey: readFileSync(file("test.pub"), "base64") } },
  };
  const manifest = { version: config.version, platforms: {} };
  const release = { isDraft: true, tagName: "v1.2.3", assets: [] };
  const record = (name) => ({ name, size: statSync(file(name)).size });
  // Minimal non-runnable headers inside actual tar and NSIS containers.
  mkdirSync(file("ByteDay.app/Contents/MacOS"), { recursive: true });
  for (const [key, name] of [
    [arm, macFile],
    [intel, "ByteDay_x64.app.tar.gz"],
    [windows, exeFile],
  ]) {
    const header = Buffer.alloc(128);
    if (key === windows) {
      header.write("MZ");
      header.writeUInt32LE(64, 0x3c);
      header.write("PE", 64);
      header.writeUInt16LE(machine, 68);
      writeFileSync(file("ByteDay.exe"), header);
      run(
        "makensis",
        ["-V1", "-"],
        `OutFile "${name}"\nSection\nFile ByteDay.exe\nSectionEnd\n`,
      );
    } else {
      header.writeUInt32LE(0xfeedfacf);
      header.writeUInt32LE(key === arm ? cpu : 0x01000007, 4);
      writeFileSync(file("ByteDay.app/Contents/MacOS/ByteDay"), header);
      run("tar", ["-czf", name, "ByteDay.app"]);
    }
    run("minisign", [
      "-S",
      "-s",
      "test.key",
      "-m",
      name,
      "-t",
      "timestamp:1\tversion:" + signed,
    ]);
    const signature = readFileSync(file(name + ".minisig"), "base64");
    writeFileSync(file(name + ".sig"), signature);
    release.assets.push(record(name), record(name + ".sig"));
    const entry = {
      signature,
      url:
        "https://github.com/Mal-Jovi/ByteDay/releases/download/v1.2.3/" + name,
    };
    manifest.platforms[key] = entry;
    manifest.platforms[key + (key === windows ? "-nsis" : "-app")] = {
      ...entry,
    };
  }
  function verify(tag = "v1.2.3") {
    writeFileSync(file("latest.json"), JSON.stringify(manifest));
    checkRelease(
      dir,
      { ...release, assets: [...release.assets, record("latest.json")] },
      tag,
      config,
    );
  }
  return { verify, manifest, release, file };
}

test("requires a matching draft, manifest, tag and all expected assets", (t) => {
  const { verify, manifest, release } = fixture(t);
  verify();
  assert.throws(() => verify("v1.2.4"));
  manifest.version = "1.2.4";
  assert.throws(() => verify());
  manifest.version = "1.2.3";
  release.isDraft = false;
  assert.throws(() => verify());
  release.isDraft = true;
  release.assets.pop();
  assert.throws(() => verify(), /Missing release asset/);
});

test("rejects redirected, swapped or incomplete entries including installer overrides", (t) => {
  const { verify, manifest } = fixture(t);
  const p = manifest.platforms;
  const entry = p[arm + "-app"];
  for (const url of [
    p[intel].url,
    p[arm].url.replace("ByteDay/", "Other/"),
    p[arm].url.replace("v1.2.3", "v1.2.4"),
    p[arm].url.replace("github.com", "example.org"),
  ]) {
    entry.url = url;
    assert.throws(() => verify(), /darwin-aarch64-app/);
  }
  entry.url = p[arm].url;
  for (const signature of [undefined, "", "!", p[intel].signature]) {
    entry.signature = signature;
    assert.throws(() => verify(), /Signature mismatch/);
  }
  delete p[arm];
  assert.throws(() => verify());
});

test("rejects a corrupt payload even when size and metadata agree", (t) => {
  const { verify, file } = fixture(t);
  const data = readFileSync(file(exeFile));
  data[0] ^= 1;
  writeFileSync(file(exeFile), data);
  assert.throws(() => verify(), /minisign/);
});

test("rejects a mismatched signature even if the sidecar agrees", (t) => {
  const {
    verify,
    file,
    manifest: { platforms: p },
  } = fixture(t);
  p[arm].signature = p[arm + "-app"].signature = p[intel].signature;
  writeFileSync(file(macFile + ".sig"), p[intel].signature);
  assert.throws(() => verify(), /minisign/);
});

test("rejects signed packages with the wrong embedded architecture or version", (t) => {
  assert.throws(fixture(t, { cpu: 0x01000007 }).verify, /darwin-aarch64/);
  assert.throws(fixture(t, { machine: 0x14c }).verify, /AMD64/);
  assert.throws(fixture(t, { signed: "1.2.2" }).verify, /1.2.2/);
});
