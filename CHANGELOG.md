# Changelog

## 0.3.0

- Drop the extension's access to all sites. Capturing never needed it.
- Add icons and an English settings page.
- Publish an MCP bundle (`tab-shot-mcp.mcpb`) and the extension ZIP with each release, and list the server in the MCP Registry.
- Add a privacy policy.

## 0.2.0

- Name each profile by its signed-in account. The extension now requests `identity.email`, so profiles no longer collide on one default name.
- Add `bin/tab-shot-profiles`, which registers the extension in every Chrome profile on macOS.
- Report the package version from the MCP server.

## 0.1.0

- Initial public version.
