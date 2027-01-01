# ByteDay

ByteDay is a free, offline desktop planner for macOS and Windows. Open **Today** to see what’s due, check off a routine, or pick up the next step toward a goal. You can start without an account.

**[Download the latest release](https://github.com/Mal-Jovi/ByteDay/releases/latest)**

Under **Assets**, choose the installer for your computer.

| Computer | File ending | How to install |
| --- | --- | --- |
| Mac with Apple silicon (M-series) | `_aarch64.dmg` | Open the disk image and drag ByteDay into Applications. |
| Mac with an Intel processor | `_x64.dmg` | Open the disk image and drag ByteDay into Applications. |
| Windows (64-bit, Intel or AMD) | `_x64-setup.exe` | Open the installer and follow the prompts. |

On a Mac, **Apple menu → About This Mac** shows your chip or processor. Once ByteDay is installed, you can get new versions from **Settings → Check for updates**.

![ByteDay’s Today screen with a sample task list, daily routines, and goal progress](docs/screenshots/readme/today.png)

## Your first day

1. On the welcome screen, choose **Start on this device**. Your planner saves to this computer and works offline.
2. On **Today**, choose **New task** and give it a title. For something you want to repeat, add a routine in **Daily Plan**. Check it off on Today when you’re done.
3. For a longer project, create a goal in **Goals**. Select its miniature grid or name to open its **Goal Grid**. Use the pencil beside the preview to edit the goal, its date or its notes. Name an area around the center, then add a small action in its matching outer square. Below the grid, **Goal actions** groups actions by area in alphabetical order. Each area shows the earliest target dates first and undated actions last. Completed actions count toward the goal’s progress. Use **Other goals** for goals that don’t need a grid of their own.

At the end of the day, **Journal** gives you space for a reflection. **Progress** lets you look back at routines and completed work over a week, month, or quarter.

Open **Stats** and use the dropdown beside **Consistency** to select one or more routines. The chart icon in **Progress** opens just that routine. Stats starts with a line chart. Switch to bars with the chart icons. When comparing routines, colors identify routines and dashed lines show earlier years. **Week** and **Month** show daily check-ins, **Quarter** shows weekly consistency, and **Year** shows monthly consistency. Use the arrows to browse earlier periods. Select a date on the chart to inspect the counts. Toggle years to compare them side by side. Hide the current year to explore complete past years.

The averages at the top stay anchored to today. The daily average is the share of tracked days completed this year. The monthly average counts check-ins per tracked month, including partial months. The table follows the chart. Each routine has a row for each visible year of tracking, comparing the selected week, month, quarter or year with the preceding one. For a period in progress, it compares the same portion of both periods. A rise from 40% to 60% shows as +50%. When the previous rate is zero, the arrow shows the new completion rate, so a rise to 60% displays as +60%. After more than a year of tracking, Stats also compares this year through today with the same period last year.

![“Take it Day ByteDay” welcome screen with options to start on this device, create a synced workspace, or connect to one](docs/screenshots/readme/welcome.png)

## Use ByteDay on two computers

Choose **Create a synced workspace** on the first computer. Save the recovery key for the default encrypted workspace, then choose a dedicated empty folder in your file-sync service. Keep the folder available offline on both computers. Once the service finishes transferring it, choose **Connect to a workspace** on the second computer and use the same folder and key.

**Upgrading an existing folder** — Update ByteDay on every computer first. Choose **Upgrade sync** in the one-time prompt on just one computer. Let the folder transfer, then open ByteDay on your other computers. ByteDay keeps local backups and waits for the original writers to verify the snapshot before retiring the old files. Older releases cannot sync the upgraded folder. See [migration and recovery](SYNC.md#upgrading-a-folder).

Connecting a planner merges its history into that folder, including journal entries and deleted records. Use a private folder you trust. Workspace encryption protects the synced files. Local planner data and drafts remain readable on the device. For backups, restores, and conflict handling, see the [sync guide](SYNC.md).

## Run ByteDay from source

Install Node.js 22.12+ or 24, npm, and stable Rust. On macOS, install Xcode Command Line Tools (`xcode-select --install`). On Windows, use the MSVC Rust toolchain and install Visual Studio Build Tools with **Desktop development with C++**, the Windows SDK, and the WebView2 Runtime.

```sh
git clone https://github.com/Mal-Jovi/ByteDay.git
cd ByteDay
npm ci
npm run tauri dev
```

The dev app uses a separate local planner. Choose a disposable workspace if you’re testing sync. To build an installer for your platform, run `npm run tauri build`. Packages are written to `src-tauri/target/release/bundle/`. See the [release guide](RELEASE.md) for signing and validation.

### Use the Web Companion preview

For the built-in macOS and Windows preview, use Go 1.27.5 and run `npm run tauri dev -- --config src-tauri/tsnet.conf.json` after `npm ci`. Open a disposable planner and choose **Settings → Web Companion → Start hosting**. Sign in to Tailscale when prompted. Connect the phone to the same tailnet, scan the QR in Safari and compare the six digits before approving a role. Stop hosting to revoke all sessions and shut down the helper. Hosting stays off on relaunch.

The helper has an independent Tailscale identity. It leaves existing Serve routes alone. Its private device state stays in the desktop profile and HTTPS certificates publish the device hostname in public transparency logs. See the [sidecar handoff](docs/plans/desktop-web-companion-06-tsnet-handoff.md) for build, privacy and test details.

#### Manual preview without the bundled sidecar

Sharing is disabled in normal builds. With a disposable planner, run `npm run tauri dev -- --features web-companion`. Keep ByteDay open and the computer awake. Start in Settings → Web Companion. The host listens on this computer only.

1. Connect the phone and computer to the same private Tailscale network. Restrict access to the intended devices. Check `tailscale serve status` first and use a dedicated hostname with no other applications, even on other ports. Do not expose the planner publicly.
2. In a separate terminal, run `tailscale serve http://127.0.0.1:49381` in the foreground, substituting the port shown by ByteDay. Paste the printed HTTPS origin into Settings and select **Start pairing**. See the [private setup guide](docs/plans/desktop-web-companion-02-pairing-handoff.md) for port and address details.
3. Scan the QR code in Safari and request access. Compare all six digits on both devices before approving. The QR contains the address only. Deny unfamiliar requests. For a shortcut use Safari’s Share → Add to Home Screen. Pair again if the shortcut opens a separate browser session.
4. **View only** includes private journal entries and local photos, goals, Progress and Stats. **Full planner** also allows editing, completing and deleting records, changing photos, correcting historical check-ins, resolving conflicts, restoring deleted records and requesting sync. Backup and workspace actions require approval on the computer. Read the [photo and recovery guide](SYNC.md#web-companion-preview) before changing workspaces.
5. Open Today, Daily Plan, Goals or Journal from the phone navigation. Use More for Progress, Stats and Settings. A routine in Progress opens its own Stats. The role button opens Settings for appearance, connection, recovery and sign-out. A sleeping or disconnected host must reconnect before you can save. Check an uncertain save before retrying.
6. Sign out or revoke the browser in desktop Settings. Stop the foreground Serve process with Control+C and verify removal with `tailscale serve status`, then stop the ByteDay host. If that specific mapping remains, repeat its original command with `off` appended, preserving its flags. See the [Serve CLI reference](https://tailscale.com/docs/reference/tailscale-cli/serve). Avoid resetting other services. An abandoned mapping can forward private requests to another process that later uses the same port.

Access expires after 24 hours or when the host stops. Quitting, restarting, switching workspace or restoring history requires fresh pairing. Turning sharing off preserves committed planner data. See the [validation report](docs/plans/desktop-web-companion-05-validation-handoff.md) for tested configurations and open device checks.

ByteDay bundles [Fraunces](https://github.com/undercasetype/Fraunces) for its title and headings. Its [copyright notice and SIL Open Font License](src/assets/fraunces/OFL.txt) are included.
