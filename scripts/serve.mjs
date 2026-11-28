import { spawn } from "node:child_process";
import { once } from "node:events";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, relative, resolve, sep } from "node:path";
import { build, dist } from "./build.mjs";

const host = "127.0.0.1";
const types = new Map([
  [".html", "text/html; charset=utf-8"],
  [".css", "text/css; charset=utf-8"],
  [".js", "text/javascript; charset=utf-8"],
  [".wasm", "application/wasm"],
]);
const policy = [
  "default-src 'self'", "script-src 'self' 'wasm-unsafe-eval'", "img-src 'self' data:", "media-src blob:",
  "object-src 'none'", "base-uri 'none'", "form-action 'none'",
].join("; ");

await build();

const server = createServer(async (request, response) => {
  if (request.method !== "GET" && request.method !== "HEAD") {
    response.writeHead(405, { Allow: "GET, HEAD" }).end();
    return;
  }

  let urlPath;
  try {
    urlPath = decodeURIComponent(new URL(request.url, `http://${host}`).pathname);
  } catch {
    response.writeHead(400).end();
    return;
  }
  const file = resolve(dist, `.${urlPath === "/" ? "/index.html" : urlPath}`);
  const pathFromDist = relative(dist, file);
  if (!pathFromDist || pathFromDist === ".." || pathFromDist.startsWith(`..${sep}`)) {
    response.writeHead(404).end();
    return;
  }
  const type = types.get(extname(file));
  const info = type && await stat(file).catch(() => null);
  if (!info || !info.isFile()) {
    response.writeHead(404).end();
    return;
  }

  response.writeHead(200, {
    "Content-Type": type,
    "Content-Length": info.size,
    "Cache-Control": "no-cache",
    "Content-Security-Policy": policy,
    "X-Content-Type-Options": "nosniff",
  });
  if (request.method === "HEAD") {
    response.end();
    return;
  }

  const stream = createReadStream(file);
  stream.on("error", () => response.destroy());
  response.on("close", () => stream.destroy());
  stream.pipe(response);
});

try {
  server.listen(4173, host);
  await once(server, "listening");
} catch (error) {
  if (error.code !== "EADDRINUSE") throw error;
  server.listen(0, host);
  await once(server, "listening");
}

const url = `http://${host}:${server.address().port}/`;
console.log(`Local: ${url}`);
if (process.argv.includes("--open") && process.platform === "win32") {
  const opener = spawn("cmd.exe", ["/d", "/c", "start", "", url], {
    stdio: "ignore", windowsHide: true,
  });
  opener.on("error", () => console.log(`Open ${url} in your browser.`));
  opener.unref();
}
