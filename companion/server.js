import http from "node:http";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { spawn } from "node:child_process";
import { Link } from "./whatsapp.js";
import { Problem, checkFile } from "../web/plan.js";
import { Queue } from "../web/queue.js";

const HOST = "127.0.0.1",
  PORT = 8765;
export const LOCAL = "http://" + HOST + ":" + PORT;
export const PRODUCTION = "https://whatsapp-sender-eight-sand.vercel.app";
const publicRoot = fileURLToPath(new URL("../dist/", import.meta.url));
const mime = {
  html: "text/html; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  css: "text/css; charset=utf-8",
  svg: "image/svg+xml",
  png: "image/png",
  woff2: "font/woff2",
  txt: "text/plain; charset=utf-8",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};

function readFiles(entries = []) {
  if (!Array.isArray(entries) || entries.length > 50) throw new Problem("Choose up to 50 attachments.");
  const files = new Map();
  let bytes = 0;
  for (const { name, data } of entries) {
    if (typeof name !== "string" || typeof data !== "string" || files.has(name))
      throw new Problem("Check your attachment filenames.");
    const buf = Buffer.from(data, "base64");
    bytes += buf.length;
    if (bytes > 25000000) throw new Problem("Use at most 25 MB of attachments.");
    const mime = checkFile(name, buf.length, buf);
    files.set(name, { mime, name, data: buf.toString("base64") });
  }
  return files;
}

export function createServer(link = new Link()) {
  const queue = new Queue(link);
  const assets = new Map(
    readdirSync(publicRoot).map((name) => ["/" + name, readFileSync(publicRoot + name)]),
  );
  const origins = new Set([LOCAL, PRODUCTION]);
  let owner = null,
    lastSeen = 0;
  const release = async () => {
    if (queue.running) queue.status(queue.batch.id, true);
    queue.batch = queue.files = null;
    owner = null;
    await link.disconnect();
  };
  const server = http.createServer(async (req, res) => {
    const reply = (status, body) => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(body));
    };
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'self'; img-src 'self' data: blob:; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'none'",
    );
    if (req.headers.host !== new URL(LOCAL).host) return reply(403, { error: "Unsupported host." });
    const path = req.url === "/" ? "/index.html" : req.url;
    if (req.method === "GET" && assets.has(path)) {
      res.writeHead(200, { "Content-Type": mime[path.split(".").pop()] });
      return res.end(assets.get(path));
    }
    const origin = req.headers.origin;
    if (!origins.has(origin)) return reply(403, { error: "Unsupported site." });
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-Sender-Session");
    if (req.method === "OPTIONS") {
      res.writeHead(204);
      return res.end();
    }
    const key = req.headers["x-sender-session"];
    if (
      req.method !== "POST" ||
      req.headers["content-type"] !== "application/json" ||
      !/^[0-9a-f-]{36}$/.test(key || "")
    )
      return reply(403, { error: "Use the sender in a browser tab." });
    try {
      const limit = path === "/preview" ? 41500000 : 4096;
      if (!(Number(req.headers["content-length"]) > 0 && Number(req.headers["content-length"]) <= limit))
        throw new Problem("Request too large. Check attachment sizes.");
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks).toString());
      const session = origin + "#" + key;
      if (owner && owner !== session)
        throw new Problem(
          "Another tab has the WhatsApp session. Use that tab or restart the local helper.",
        );
      if (path === "/link") {
        if (!owner) owner = session;
        lastSeen = Date.now();
        link.connect();
        return reply(200, link.info());
      }
      if (!owner || owner !== session) throw new Problem("Link WhatsApp again from this tab.");
      lastSeen = Date.now();
      if (path === "/connection") return reply(200, link.info());
      if (path === "/unlink") {
        if (queue.running) throw new Problem("Stop the batch before disconnecting.");
        await release();
        return reply(200, { state: "offline" });
      }
      if (path === "/preview") {
        if (!["live", "self"].includes(body.mode)) throw new Problem("Invalid mode.");
        return reply(200, queue.preview(body, readFiles(body.files)));
      }
      if (path === "/confirm") return reply(200, queue.confirm(body));
      if (path === "/status" || path === "/stop")
        return reply(200, queue.status(body.id, path === "/stop"));
      return reply(404, { error: "Unknown action." });
    } catch (e) {
      return reply(400, {
        error:
          e instanceof Problem
            ? e.message
            : "The request could not be processed. Please check the sheet and files.",
      });
    }
  });
  const timer = setInterval(() => {
    queue.expire();
    if (
      owner &&
      !queue.running &&
      Date.now() - lastSeen > (link.state === "ready" ? 15 * 60 * 1000 : 180000)
    )
      void release();
  }, 30000);
  timer.unref();
  server.once("close", () => clearInterval(timer));
  server.release = release;
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const server = createServer();
  server.on("error", (err) => {
    console.error(
      err.code === "EADDRINUSE"
        ? "The helper is already running. Open " + LOCAL
        : "Could not start on " + LOCAL + " (" + err.code + ").",
    );
    process.exitCode = 1;
  });
  server.listen(PORT, HOST, () => {
    console.log(
      "WhatsApp Sender is ready at " +
        LOCAL +
        "\nLeave this window open. Press Ctrl+C to close the helper.",
    );
    if (!process.argv.includes("--no-browser") && process.platform === "darwin")
      spawn("open", [LOCAL], { stdio: "ignore" });
  });
  async function shutdown() {
    server.close();
    await server.release();
    process.exit(0);
  }
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}
