import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

const [manifestFile, releaseFile, tag] = process.argv.slice(2);
const read = (file) => JSON.parse(readFileSync(file, "utf8"));
const manifest = read(manifestFile);
const release = read(releaseFile);
assert.equal(release.isDraft, true, "Expected an unpublished release");
assert.equal("v" + manifest.version, tag);
const assets = new Map(release.assets.map((asset) => [asset.name, asset]));
for (const target of ["darwin-aarch64", "darwin-x86_64", "windows-x86_64"]) {
  const platform = manifest.platforms[target];
  assert.ok(platform?.signature, `Missing signed update for ${target}`);
  const url = new URL(platform.url);
  const prefix = `/Mal-Jovi/ByteDay/releases/download/${tag}/`;
  assert.equal(url.origin, "https://github.com");
  assert.ok(url.pathname.startsWith(prefix));
  const asset = assets.get(
    decodeURIComponent(url.pathname.slice(prefix.length)),
  );
  assert.ok(asset?.size > 0, `Missing release asset for ${target}`);
}
