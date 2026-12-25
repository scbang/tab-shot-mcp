# Chrome Web Store Listing: tab-shot bridge

> Last Updated: 2026-12-25

The extension has not been submitted to the store. This file is a prepared draft.

## Store Listing

**Extension Name:** tab-shot bridge

**Short Description:** Lets your local tab-shot MCP server list open tabs and save a tab as a PNG file on your computer.

**Detailed Description:**

```
Save any open Chrome tab as a PNG file on your computer, on request from an AI assistant or other MCP client that you run locally.

This extension works together with the free, open source tab-shot MCP server. It does nothing until you install that server.

FEATURES
• Capture the visible part of a tab, the whole page, or a selected region
• Capture pages you are already signed in to, without a separate browser
• Choose which Chrome profile to capture from

HOW TO USE
1. Install the tab-shot MCP server: https://github.com/scbang/tab-shot-mcp#setup
2. Register the native host with this extension's ID, as described there
3. Ask your MCP client to capture a tab

Chrome shows a "started debugging this browser" bar during a capture. A tab in the background is brought to the front for a moment and then your previous tab is restored.

PRIVACY
Tab titles, addresses and images go only to the MCP server on your own computer. Nothing is sent to the developer. Your MCP client may pass a capture on to an AI service, so connect only clients you trust.

SUPPORT
https://github.com/scbang/tab-shot-mcp/issues
```

**Category:** Developer Tools

**Single Purpose:** Saves open Chrome tabs as image files on the user's computer when a local MCP client requests it.

**Primary Language:** English

## Graphics & Assets

| Asset | Dimensions | Status | Filename |
|---|---|---|---|
| Store icon | 128×128 PNG | Ready | `extension/icons/icon-128.png` |
| Screenshot 1 | 1280×800 | Ready | `store-assets/screenshot-1-capture.png` |
| Screenshot 2 | 1280×800 | Ready | `store-assets/screenshot-2-settings.png` |

## Permissions Justification

| Permission | Justification |
|---|---|
| `debugger` | Takes the screenshot. It is the only API that can capture a full scrolling page or a region at a fixed scale. The extension attaches to the requested tab, captures it and detaches. |
| `tabs` | Finds the tab the user asked for by its title or address, and returns the list of open tabs. |
| `nativeMessaging` | Exchanges capture requests and results with the tab-shot program on the user's computer. This is the extension's only connection. |
| `storage` | Remembers the profile name entered in the settings. |
| `identity`, `identity.email` | Uses the profile's email address as its default name, so that users with several Chrome profiles can choose one. The address stays on the computer. |
| `alarms` | Reconnects to the local program after Chrome suspends the extension. |

**Remote code:** No. All code is in the package.

## Privacy & Data Use

| Data type | Handled? | Leaves the device? | Purpose |
|---|---|---|---|
| Personally identifiable information | Yes (profile email) | Not by the extension | Naming the profile |
| Web history | Yes (titles and addresses of open tabs) | Not by the extension | Finding the tab to capture |
| Website content | Yes (captured image) | Not by the extension | The capture itself |

- Data is not sold to third parties.
- Data is not used for purposes unrelated to the single purpose.
- Data is not used for creditworthiness or lending.

**Privacy Policy URL:** https://github.com/scbang/tab-shot-mcp/blob/main/PRIVACY.md

## Distribution

**Visibility:** Public. **Regions:** All regions. **Homepage and support:** https://github.com/scbang/tab-shot-mcp

## Notes for reviewers

The extension needs the companion program to do anything visible. Setup takes a few minutes on macOS or Linux with Node.js 22 or later: https://github.com/scbang/tab-shot-mcp#setup

During a capture the extension hides the on-page indicator that the Claude in Chrome extension draws, so that it does not cover the captured page, and restores it immediately afterwards. It does not affect how that extension works.

## Submission

Upload `tab-shot-extension.zip` from the [latest release](https://github.com/scbang/tab-shot-mcp/releases/latest). The store assigns its own extension ID, so users must run `bin/install-native-host.sh` with that ID.

## Version History

| Version | Status |
|---|---|
| 0.3.0 | Draft |
