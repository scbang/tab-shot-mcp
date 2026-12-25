# tab-shot-mcp

MCP server that captures a Chrome tab to a **local PNG file** and returns its absolute path — which `claude-in-chrome`'s `computer` screenshot does *not* do (it returns an inline image + ID, no filesystem path).

It rides your **real logged-in Chrome session** through a small extension, captures any open tab through `chrome.debugger` (CDP), and can capture the **whole scrollable page**. It never touches Anthropic's proprietary `claude-in-chrome` bridge.

## Architecture

```
Chrome extension SW ──connectNative──> native-host ──unix socket──> tab-shot-mcp (per Claude session)
   (chrome.debugger/CDP)                (Chrome spawns/kills)         └─ base64 → writeFile() → abs path
```

The transport is **Chrome native messaging** (like Anthropic's own claude-in-chrome), not a self-hosted WebSocket. Why: the bridge port is a single resource, but every Claude session spawns its own MCP server — with a self-hosted WS they all fought for one port (losers stuck "not connected") and ended-but-unkilled servers piled up as zombies. Native messaging avoids both:

- **No shared TCP port.** The extension's SW calls `chrome.runtime.connectNative()`; **Chrome spawns** the native host and pipes stdio between them. No port to bind, no contention.
- **Chrome manages the host lifecycle** — spawned when the SW connects, killed when the port closes (SW idle-death / Chrome quit). The host is on-demand and can't outlive Chrome → no zombies.
- The native host owns one **Unix domain socket** (`~/.tab-shot/host.sock`); per-session MCP servers connect to it as thin clients and exit with their session. The host multiplexes their requests onto the single extension and routes responses back by id.

A connected native port keeps the MV3 SW alive (Chrome 105+); the host also pings every 25s so the SW's idle timer never expires. Capture uses `chrome.debugger` → `Page.captureScreenshot`, with a brief "extension is debugging this browser" banner while attached. If the target tab is in the background, the extension activates it for the moment of capture and then restores the previous tab and window, because Chrome does not reliably render hidden tabs. Expect a short flicker.

## Setup

```bash
git clone https://github.com/scbang/tab-shot-mcp.git
cd tab-shot-mcp
npm install
claude mcp add -s user tab-shot -- node "$PWD/src/server.js"   # register the per-session MCP client
```

### 1. Load the extension (one-time, manual)

> ⚠️ Chrome 137+ **disables the `--load-extension` CLI flag**, so load it by hand — it persists in that Chrome profile. After changing the manifest you must **reload** it.

1. `chrome://extensions` → toggle **Developer mode** (top-right).
2. **Load unpacked** → select `tab-shot-mcp/extension/`.
3. Copy the extension's **ID** shown on its card.

### 2. Install the native messaging host (one-time)

```bash
bash bin/install-native-host.sh <EXTENSION_ID>        # chrome (default)
# bash bin/install-native-host.sh <EXTENSION_ID> brave # or chromium / edge
```

This writes `io.github.scbang.tab_shot.json` into the browser's `NativeMessagingHosts/` directory, pointing at a launcher that execs the host with an absolute `node` path (GUI-launched Chrome doesn't inherit your shell PATH). The manifest whitelists your extension ID as an allowed origin. **Reload the extension** after installing so the SW connects.

No debug port, no separate profile, no relaunch, no long-lived daemon to manage — Chrome runs the host on demand whenever the extension is active.

### 3. Multi-profile — per-profile endpoints (Architecture B)

If you run **multiple Chrome profiles** with the extension loaded in more than one, each profile's service worker spawns its own native host. Rather than fighting over one shared socket (old model — arbitrary winner), **each host binds its own endpoint** derived from the profile's name, and each MCP client picks which profile it talks to. So different sessions (e.g. two containers) can drive *different* profiles at the same time.

- **Profile name**: each profile reports a name via `hello`. It defaults to the profile's **signed-in email** (auto), or you can override it in the extension options (`chrome://extensions` → tab-shot bridge → *Details* → *Extension options*). Leave blank to use the email.
- **Host side**: on the first hello, the host binds a Unix socket `~/.tab-shot/host-<slug>.sock` and a TCP port (`basePortFor(name)`, probing upward on conflict), then advertises the actual `{sock, tcpPort}` in `~/.tab-shot/endpoint-<slug>.json`.
- **Client side** (`src/server.js`): picks its target profile from `TAB_SHOT_PROFILE` (env) → else `~/.tab-shot/target-profile` (file) → else legacy fixed socket. It reads that profile's `endpoint-<slug>.json` to find the socket/port. Missing file = profile not running → stays quietly not-connected and retries.

Select the target when registering the client:

```bash
claude mcp add -s user -e TAB_SHOT_PROFILE=dev@example.com tab-shot -- node "$PWD/src/server.js"
```

`list_tabs` tags each tab with its `profile` name.

#### Register the extension in every profile (macOS)

`bin/tab-shot-profiles` drives the Chrome UI through the Accessibility API to load the extension into each profile, and installs the native host if needed. It requires the Swift toolchain (Xcode Command Line Tools), Accessibility permission for your terminal, and Chrome in Korean or English (only Korean has been tested).

```bash
bin/tab-shot-profiles --check       # show status only
bin/tab-shot-profiles               # register where missing, remove copies loaded from another path
bin/tab-shot-profiles --reload      # reload after editing the extension
bin/tab-shot-profiles --reinstall   # remove and register again
bin/tab-shot-profiles --reload dev@ # only profiles whose name or email matches
```

Do not touch the keyboard or mouse while it runs. It turns on Developer mode in each profile, which unpacked extensions require.

**Single-profile / no config**: you don't need any of the above. With no `TAB_SHOT_PROFILE`/`target-profile`, the client first tries the fixed legacy socket (`TAB_SHOT_SOCK`, default `~/.tab-shot/host.sock`), then — if exactly one `endpoint-*.json` exists — auto-connects to that sole profile. So a single loaded profile just works (its host binds a name-derived endpoint, the client finds the only one). With two or more profiles running, it's ambiguous, so you must set a target. The fixed-path legacy mode only activates when the host itself is started with `TAB_SHOT_SOCK` set (not the default Chrome-spawn path).

## Tools

- `list_tabs()` — list open tabs (id / title / url / active / windowId / profile).
- `capture_tab(out_path, selector?, full_page?, region?, scale?)` — capture to file, return absolute path.
  - `selector`: tab id, url substring, or title substring. Default = active tab.
  - `out_path`: `.png` file, or a directory (auto-names `tab-<timestamp>.png`).
  - `full_page: true`: whole scrollable page. Default = current viewport.
  - `region`: `{x, y, width, height}` in CSS page pixels; overrides `full_page`.
  - `scale`: pixel density, default 2.
  - A background tab is activated briefly, then the previous focus is restored.

## Test

```bash
npm test     # node --test; codecs + relay are pure units; native-host has a spawn+socket integration test (no real Chrome)
```

## Limits / security

- The Unix domain socket (`~/.tab-shot/host.sock`) has filesystem permissions only, no auth — any local process of the same user can drive it (incl. choosing the file write path). Threat model = single-user dev machine; re-evaluate on shared/multi-user hosts.
- `chrome.debugger` attach fails if DevTools is already open on the target tab.
- If the captured tab shows PII/sensitive data, handle the saved file accordingly and delete temp PNGs after use.
- The extension uses the `debugger` permission and can read the URL and title of every open tab. Load it only in profiles where that is acceptable.

## Releasing

Add an entry for the new version to `CHANGELOG.md`, then run `npm version <patch|minor|major> --no-git-tag-version`, which also updates the extension manifest. Once the change is on `main` and CI passes, the tag and GitHub Release are created and the [MCP Registry](https://registry.modelcontextprotocol.io) entry is updated automatically. The Chrome Web Store listing is kept in [CHROMEWEBSTORE.md](CHROMEWEBSTORE.md) and submitted by hand.

## Privacy

Captures and tab lists stay on your computer. See [PRIVACY.md](PRIVACY.md).

## License

[MIT](LICENSE)
