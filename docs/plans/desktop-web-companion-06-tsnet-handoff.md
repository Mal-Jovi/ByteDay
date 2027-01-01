# Web Companion · built-in private hosting for v0.1.11

The opt-in build uses the same Go sidecar on macOS and Windows. A Mac with a manually managed proxy can still use the earlier preview. The built-in flow removes the need to configure Serve, enter a URL or run a terminal on either platform.

## Build

Use npm ci, the desktop Rust prerequisites and Go 1.27.5. The Tauri config selects the tsnet feature, which includes web-companion. The hook builds a target-suffixed external binary in src-tauri/binaries. Tauri stages it beside the main executable. Apple silicon, Intel Mac and Windows x64 are the release targets. Build Mac architectures separately. Go is a build dependency only.

```sh
npm run tauri dev -- --config src-tauri/tsnet.conf.json
npm run tauri build -- --config src-tauri/tsnet.conf.json --debug
```

The ordinary desktop and published release configuration remain unchanged. The version bump, release workflow enablement, updater and signing changes need separate release approval. Before distribution, check third-party license notices, dependency advisories, the nested Mac signature and notarization, the installed Windows helper, upgrades and uninstall. Only use disposable profiles for this pass.

## Hosting and identity

1. Keep hosting off on launch. Open Settings → Web Companion and choose Start hosting. If prompted, sign in to the intended tailnet in your system browser. Approve the device if required. Enable MagicDNS and HTTPS in the tailnet. Restrict access to intended devices.
2. The sidecar registers its own device. The default name is byteday. Tailscale can assign a suffix. The QR uses the actual assigned name after HTTPS provisioning. Certificate transparency makes the hostname public. There is no Funnel, LAN bind or system Serve configuration change.
3. Connect the phone to that tailnet, scan the QR, request access and match all six digits before approving. View only is selected initially. Full planner enables edits. Browser sessions are never restored on restart.
4. Stop hosting, quit the app or change workspaces. ByteDay closes the pairing session and loopback listener, signals the child over stdin, and reaps that child with a bounded fallback. The helper also watches for parent EOF during sign-in and certificate setup. A failed helper ends the host without an automatic restart.
5. Device enrollment persists separately in the profile's tsnet folder. Treat that directory as sensitive. Keep it out of sync and backups shared with others. Stopping the process leaves an offline device for reuse. To retire the identity, stop hosting and remove that specific device from the Tailscale admin console.

The native app alone locates the adjacent executable and opens validated Tailscale sign-in URLs. Renderer status exposes a sign-in flag. The local HTTP bridge uses an OS-assigned loopback port and two fresh per-launch values delivered through the child pipe. Both endpoints verify the other before transmitting HTTP. The sidecar preserves Host, Origin and browser cookies. The Rust companion remains responsible for approval, role checks, writes and revocation.

## Evidence and acceptance

The earlier standalone Windows prototype paired with Safari, closed its HTTPS listener on Stop host and exited a second later. The Mac test used external Serve. Neither run validates this bundled implementation.

Windows development checks for this PR covered the desktop frontend build, nine Settings tests, Rust companion tests and Clippy. The Rust lifecycle fixture uses a real child process and disposable storage without signing in. Go tests exercise cancellation on parent EOF, loopback validation and HTTP forwarding. PR validation builds the unsigned Mac and Windows packages.

- [ ] On each packaged platform, confirm no child, listener or sign-in prompt before explicit start. Cancel during first login and verify immediate retry.
- [ ] Complete device login and iPhone approval. Check both roles, photos, Stats and a saved edit. Revoke the browser and retry. Check a second computer with a colliding device name.
- [ ] Stop hosting with an open browser. Check the child exits, Safari loses access, other private services still work and the next start uses the stored identity with new browser approval.
- [ ] Repeat during quit, workspace change, restore, a helper crash and forced desktop exit. Verify no orphan process or automatic restart.
- [ ] Test offline startup, sleep and wake, revoked device credentials, disabled HTTPS, sign-in expiry, upgrade and a missing helper. Inspect logs for credentials.

