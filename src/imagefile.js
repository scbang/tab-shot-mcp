import { writeFile, mkdir } from "node:fs/promises";
import { dirname, isAbsolute, join, extname } from "node:path";

// outPath가 디렉토리(확장자 없음)면 timestamp 파일명 자동 생성. now 주입으로 테스트 결정화.
export function resolveOutPath(outPath, now = new Date()) {
  const abs = isAbsolute(outPath) ? outPath : join(process.cwd(), outPath);
  if (extname(abs)) return abs;
  const ts = now
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\..+/, "")
    .replace("T", "-");
  return join(abs, `tab-${ts}.png`);
}

// "data:image/png;base64,...." dataURL → mime + 바이트 분리
export function decodeDataUrl(dataUrl) {
  const m = /^data:(image\/\w+);base64,(.+)$/s.exec(dataUrl || "");
  if (!m) throw new Error("not a base64 image data URL");
  return { mime: m[1], buffer: Buffer.from(m[2], "base64") };
}

export async function writeImage(dataUrl, finalPath) {
  const { buffer } = decodeDataUrl(dataUrl);
  await mkdir(dirname(finalPath), { recursive: true });
  await writeFile(finalPath, buffer);
  return finalPath;
}
