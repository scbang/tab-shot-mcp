// npm version 이 부른다. Chrome 은 package.json 을 읽지 않아 manifest 의 버전을 따로 맞춰야 한다.
import fs from "node:fs";

const { version } = JSON.parse(fs.readFileSync("package.json", "utf8"));
const file = "extension/manifest.json";
const text = fs.readFileSync(file, "utf8");
fs.writeFileSync(file, text.replace(/"version": "[^"]*"/, `"version": "${version}"`));
