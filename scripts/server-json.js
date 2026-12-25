// server-json.js <mcpb file>: MCP Registry 에 올릴 server.json 을 출력한다.
import crypto from "node:crypto";
import fs from "node:fs";

const { name, version } = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const repo = `https://github.com/scbang/${name}`;
const sha256 = crypto.createHash("sha256").update(fs.readFileSync(process.argv[2])).digest("hex");

console.log(JSON.stringify({
  $schema: "https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json",
  name: `io.github.scbang/${name}`,
  title: "tab-shot",
  description: "Save a tab of your signed-in Chrome to a local PNG file. Needs the tab-shot Chrome extension.",
  version,
  repository: { url: repo, source: "github" },
  websiteUrl: `${repo}#readme`,
  packages: [{
    registryType: "mcpb",
    identifier: `${repo}/releases/download/v${version}/${name}.mcpb`,
    fileSha256: sha256,
    transport: { type: "stdio" },
  }],
}, null, 2));
