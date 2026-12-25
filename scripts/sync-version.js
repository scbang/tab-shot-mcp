// npm version 이 부른다. package.json 을 읽지 않는 두 manifest 의 버전을 맞춘다.
import fs from "node:fs";

const { version } = JSON.parse(fs.readFileSync("package.json", "utf8"));
for (const file of ["extension/manifest.json", "mcpb/manifest.json"]) {
  const text = fs.readFileSync(file, "utf8");
  fs.writeFileSync(file, text.replace(/"version": "[^"]*"/, `"version": "${version}"`));
}
