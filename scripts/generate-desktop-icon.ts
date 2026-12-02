/**
 * Builds desktop/icons/icon.ico from the PWA 512px PNG: a single PNG-compressed
 * ICO entry is valid and is what Windows Explorer and NSIS expect.
 */
import { readFileSync, writeFileSync } from "node:fs";

const png = readFileSync(new URL("../packages/web/public/icons/icon-512.png", import.meta.url));
const header = Buffer.alloc(6);
header.writeUInt16LE(0, 0); // reserved
header.writeUInt16LE(1, 2); // type: icon
header.writeUInt16LE(1, 4); // one image

const entry = Buffer.alloc(16);
entry.writeUInt8(0, 0); // 256px is encoded as 0
entry.writeUInt8(0, 1);
entry.writeUInt8(0, 2); // palette size
entry.writeUInt8(0, 3); // reserved
entry.writeUInt16LE(1, 4); // color planes
entry.writeUInt16LE(32, 6); // bits per pixel
entry.writeUInt32LE(png.length, 8);
entry.writeUInt32LE(6 + 16, 12);

writeFileSync(new URL("../desktop/icons/icon.ico", import.meta.url), Buffer.concat([header, entry, png]));
console.log(`[icons] desktop/icons/icon.ico (${png.length} bytes PNG payload)`);
