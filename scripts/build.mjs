import { copyFile, cp, mkdir, readdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
export const dist = join(root, "dist");

export async function build() {
  await cp(join(root, "app"), dist, { recursive: true });
  const packages = join(root, "node_modules", "@ffmpeg");

  for (const [name, files] of [
    ["ffmpeg", null],
    ["core", ["ffmpeg-core.js", "ffmpeg-core.wasm"]],
  ]) {
    const source = join(packages, name, "dist", "esm");
    const target = join(dist, "vendor", name);
    const assets = files ?? (await readdir(source)).filter((file) => file.endsWith(".js"));
    for (const file of assets) {
      const output = join(target, file);
      await mkdir(dirname(output), { recursive: true });
      await copyFile(join(source, file), output);
    }
  }

  const mediabunny = join(root, "node_modules", "mediabunny");
  const browserVendor = join(dist, "vendor", "mediabunny");
  await mkdir(browserVendor, { recursive: true });
  await copyFile(join(mediabunny, "dist", "bundles", "mediabunny.min.mjs"), join(browserVendor, "index.js"));
  await copyFile(join(mediabunny, "LICENSE"), join(browserVendor, "LICENSE.txt"));
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await build();
  console.log(`Built ${dist}`);
}
