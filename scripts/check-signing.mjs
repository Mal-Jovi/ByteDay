import test from "node:test";
import assert from "node:assert/strict";
import { signingPlan } from "./signing.mjs";

test("signed builds fail closed with missing credentials or unsupported platforms", () => {
  for (const platform of ["darwin", "win32", "linux"])
    assert.throws(() => signingPlan(platform, {}));
});
test("macOS requires a distribution identity and notarization settings", () => {
  const env = {
    APPLE_SIGNING_IDENTITY: "Developer ID Application: Test",
    APPLE_ID: "test",
    APPLE_PASSWORD: "secret-test-value",
    APPLE_TEAM_ID: "test",
  };
  for (const name of Object.keys(env))
    assert.throws(() => signingPlan("darwin", { ...env, [name]: "" }));
  assert.throws(() =>
    signingPlan("darwin", { ...env, APPLE_SIGNING_IDENTITY: "-" }),
  );
  const plan = signingPlan("darwin", env);
  assert.deepEqual(
    plan.checks.map(([cmd]) => cmd),
    ["codesign", "xcrun", "spctl"],
  );
  assert.ok(!JSON.stringify(plan).includes(env.APPLE_PASSWORD));
});
test("Windows validates the signing certificate, timestamp endpoint and output", () => {
  const env = {
    WINDOWS_CERTIFICATE_THUMBPRINT: "A".repeat(40),
    WINDOWS_TIMESTAMP_URL: "https://example.com/time",
  };
  const plan = signingPlan("win32", env);
  assert.equal(
    JSON.parse(plan.args.at(-1)).bundle.windows.digestAlgorithm,
    "sha256",
  );
  assert.match(plan.checks[0].at(-1), /TimeStamperCertificate/);
  assert.throws(() =>
    signingPlan("win32", { ...env, WINDOWS_CERTIFICATE_THUMBPRINT: "invalid" }),
  );
  assert.throws(() =>
    signingPlan("win32", {
      ...env,
      WINDOWS_TIMESTAMP_URL: "http://example.com/",
    }),
  );
});
