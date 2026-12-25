# Privacy Policy for tab-shot bridge

Last updated: 2026-12-25

tab-shot bridge connects Chrome to the tab-shot MCP server running on your own computer. It has no server of its own and sends nothing to the developer.

## What data the extension handles

- **Titles and URLs of open tabs.** Read when a program on your computer asks the MCP server to list tabs or to find a tab to capture.
- **Images of a tab.** Taken only when a program on your computer requests a capture. The image shows whatever the page shows, which may include personal information.
- **The email address of your Chrome profile.** Used as the name of the profile, so that programs can choose which profile to capture from. You can replace it with another name in the extension settings.
- **The profile name you enter in the settings.**

## Where the data goes

The extension passes this data to the tab-shot native messaging host on the same computer, which passes it to the MCP client you connected, such as an AI assistant. Captures are saved to the file path that client chooses.

What the MCP client does with the data, including sending it to an AI service, is governed by that client's own privacy policy. Connect only clients you trust.

## Storage and deletion

The extension stores only the profile name you enter, in Chrome's local storage on your computer. Removing the extension deletes it. While Chrome is running, the native messaging host keeps a small file in `~/.tab-shot` that contains the profile name and connection details. Captured images stay where they were saved until you delete them.

## Sharing

The developer does not collect, sell or share any of this data. The extension uses no analytics, advertising or third-party services.

The use of information received from Google APIs adheres to the [Chrome Web Store User Data Policy](https://developer.chrome.com/docs/webstore/program-policies/), including the Limited Use requirements.

## Changes

Changes to this policy are published in this file, and its history is available in the repository.

## Contact

Open an issue at https://github.com/scbang/tab-shot-mcp/issues.
