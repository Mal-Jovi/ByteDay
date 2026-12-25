// Keep credentials out of command-line arguments and pull request builds.
export function signingPlan(platform, env) {
  function required(name) {
    const value = env[name]?.trim();
    if (!value) throw Error("Missing signing setting " + name);
    return value;
  }
  if (platform === "darwin") {
    if (
      !required("APPLE_SIGNING_IDENTITY").startsWith(
        "Developer ID Application: ",
      )
    )
      throw Error("Choose a Developer ID Application identity");
    for (const name of ["APPLE_ID", "APPLE_TEAM_ID", "APPLE_PASSWORD"])
      required(name);
    const app = "src-tauri/target/release/bundle/macos/ByteDay.app";
    return {
      args: ["--bundles", "app"],
      checks: [
        ["codesign", "--verify", "--deep", "--strict", app],
        ["xcrun", "stapler", "validate", app],
        ["spctl", "--assess", "--type", "execute", app],
      ],
    };
  }
  if (platform === "win32") {
    const certificateThumbprint = required(
      "WINDOWS_CERTIFICATE_THUMBPRINT",
    ).replaceAll(" ", "");
    if (!/^[a-f\d]{40}$/i.test(certificateThumbprint))
      throw Error("Invalid signing certificate thumbprint");
    const timestampUrl = new URL(required("WINDOWS_TIMESTAMP_URL"));
    if (
      timestampUrl.protocol !== "https:" ||
      timestampUrl.username ||
      timestampUrl.password
    )
      throw Error("Use an HTTPS timestamp service without credentials");
    const windows = {
      certificateThumbprint,
      digestAlgorithm: "sha256",
      timestampUrl: timestampUrl.href,
    };
    const verify = `
      $ErrorActionPreference = 'Stop'
      $installers = @(Get-ChildItem -Path src-tauri/target/release/bundle/nsis -Filter '*.exe')
      if (!$installers.Count) { throw 'Missing NSIS installer' }
      $files = $installers + @(Get-Item src-tauri/target/release/ByteDay.exe)
      foreach ($file in $files) {
        $signature = Get-AuthenticodeSignature -FilePath $file.FullName
        if ($signature.Status -ne 'Valid' -or !$signature.TimeStamperCertificate -or
            $signature.SignerCertificate.Thumbprint -ne '${certificateThumbprint}') {
          throw 'Invalid, unexpected, or missing timestamped signature'
        }
      }`;
    return {
      args: [
        "--bundles",
        "nsis",
        "--config",
        JSON.stringify({ bundle: { windows } }),
      ],
      checks: [
        ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", verify],
      ],
    };
  }
  throw Error("Signed builds require macOS or Windows");
}
