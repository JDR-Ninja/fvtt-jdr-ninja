// Synthetic version 2 ZIPs for a native run, standing for no real export: the reference manifest of the tests as it is
// (map-v2-sample.zip), and the same with one more wall within reach of a light on each floor (map-v2-sight.zip), so that
// what a wall hides can be checked. The level images are a grey of their own per floor, with the grid drawn on them.
// Usage: node tools/maps-v2-sample.mjs [folder]
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { deflateSync } from "node:zlib";
import { crc32, siteZip, utf8 } from "../tests/maps-fixture.mjs";

const manifest = await readFile(new URL("../tests/fixtures/map-v2-example.json", import.meta.url), "utf8");

function png(width, height, shade) {
  const chunk = (type, data) => {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0); out.write(type, 4); data.copy(out, 8);
    out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4); header[8] = 8;
  // One filter byte, then a grey per pixel: a dark line every 100 pixels.
  const pixels = Buffer.alloc((width + 1) * height, shade);
  for (let y = 0; y < height; y++) {
    pixels[y * (width + 1)] = 0;
    for (let x = 0; x < width; x++) if (x % 100 < 3 || y % 100 < 3) pixels[y * (width + 1) + 1 + x] = 0x20;
  }
  return new Uint8Array(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", header),
    chunk("IDAT", deflateSync(pixels)), chunk("IEND", Buffer.alloc(0))]));
}

const sight = JSON.parse(manifest);
const rules = sight.levels[0].walls[0].rules;
const wall = (x1, y1, x2, y2) => ({ type: "wall", x1, y1, x2, y2, rules });
sight.levels[0].walls.push(wall(6, 7, 6, 8));
// The second floor is built from its drawn walls.
sight.levels[1].drawnWalls.push(wall(9, 6, 9, 7));

const folder = resolve(process.argv[2] ?? "dist");
await mkdir(folder, { recursive: true });
for (const [name, text] of [["map-v2-sample.zip", manifest], ["map-v2-sight.zip", JSON.stringify(sight)]]) {
  const carte = JSON.parse(text), output = join(folder, name);
  await writeFile(output, siteZip([["carte.json", utf8(text)],
    ...carte.levels.map((level, i) => [level.image.file, png(level.image.width, level.image.height, i ? 0x60 : 0xc0)]),
    ["LISEZMOI.txt", utf8("Lisez-moi")]]));
  console.log(output);
}
