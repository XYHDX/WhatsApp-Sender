import http from "node:http";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { spawn } from "node:child_process";
import { Link } from "./whatsapp.js";
import { Problem, checkFile } from "../web/plan.js";
import { Dispatcher, Queue, SPACING } from "../web/queue.js";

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
  if (!Array.isArray(entries) || entries.length > 50) throw new Problem("fileLimit");
  const files = new Map();
  let bytes = 0;
  for (const { name, data } of entries) {
    if (typeof name !== "string" || typeof data !== "string" || files.has(name))
      throw new Problem("fileNames");
    const buf = Buffer.from(data, "base64");
    bytes += buf.length;
    if (bytes > 25000000) throw new Problem("fileLimit");
    const mime = checkFile(name, buf.length, buf);
    files.set(name, { mime, name, data: buf.toString("base64") });
  }
  return files;
}

export function createServer(
  createLink = () => new Link(),
  dispatcher = new Dispatcher(undefined, SPACING),
) {
  // A new process waits a full interval before its first live send, even
  // when a user restarts the helper immediately after a previous attempt.
  const sessions = new Map();
  const assets = new Map(
    readdirSync(publicRoot).map((name) => ["/" + name, readFileSync(publicRoot + name)]),
  );
  const origins = new Set([LOCAL, PRODUCTION]);
  async function release(key) {
    const session = sessions.get(key);
    if (!session) return;
    sessions.delete(key);
    const { link, queue } = session;
    if (queue.running) queue.status(queue.batch.id, true);
    await link.disconnect();
    queue.files = queue.batch = null;
  }
  const server = http.createServer(async (req, res) => {
    const reply = (status, body) => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ version: 2, ...body }));
    };
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'self'; img-src 'self' data: blob:; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'none'",
    );
    if (req.headers.host !== new URL(LOCAL).host) return reply(403, { error: "unsupported" });
    const path = req.url === "/" ? "/index.html" : req.url;
    if (req.method === "GET" && assets.has(path)) {
      res.writeHead(200, { "Content-Type": mime[path.split(".").pop()] });
      return res.end(assets.get(path));
    }
    const origin = req.headers.origin;
    if (!origins.has(origin)) return reply(403, { error: "unsupported" });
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
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(key || "")
    )
      return reply(403, { error: "unsupported" });
    try {
      const limit = path === "/preview" ? 41500000 : 4096;
      if (!(Number(req.headers["content-length"]) > 0 && Number(req.headers["content-length"]) <= limit))
        throw new Problem("requestSize");
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks).toString());
      if (body.version !== 2) throw new Problem("updateHelper");
      const sessionKey = origin + "#" + key;
      if (path === "/link" && !sessions.has(sessionKey)) {
        if (sessions.size >= 8) throw new Problem("sessionLimit");
        const link = createLink();
        sessions.set(sessionKey, { link, queue: new Queue(link, dispatcher) });
      }
      const session = sessions.get(sessionKey);
      if (!session) throw new Problem("linkFirst");
      session.lastSeen = Date.now();
      const { link, queue } = session;
      if (path === "/link") {
        if (queue.running && link.state !== "ready") throw new Problem("activeBatch");
        link.connect();
        return reply(200, link.info());
      }
      if (path === "/connection") return reply(200, link.info());
      if (path === "/unlink") {
        if (queue.running) throw new Problem("activeBatch");
        await release(sessionKey);
        return reply(200, { state: "offline" });
      }
      if (path === "/preview") {
        if (!["live", "self"].includes(body.mode)) throw new Problem("mode");
        return reply(200, queue.preview(body, readFiles(body.files)));
      }
      if (path === "/confirm") return reply(200, queue.confirm(body));
      if (path === "/status" || path === "/stop")
        return reply(200, queue.status(body.id, path === "/stop"));
      return reply(404, { error: "unsupported" });
    } catch (e) {
      return reply(400, {
        error: e instanceof Problem ? e.message : "requestError",
        args: e instanceof Problem ? e.args : undefined,
      });
    }
  });
  const timer = setInterval(() => {
    for (const [key, { link, queue, lastSeen }] of sessions) {
      queue.expire();
      const ttl = link.state === "ready" ? 15 * 60 * 1000 : 180000;
      if (!queue.running && Date.now() - lastSeen > ttl) void release(key);
    }
  }, 30000);
  timer.unref();
  server.once("close", () => clearInterval(timer));
  server.release = () => Promise.all([...sessions.keys()].map(release));
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const server = createServer();
  server.on("error", (err) => {
    console.error(
      err.code === "EADDRINUSE"
        ? "The helper is already running. Open " + LOCAL + "\nالبرنامج يعمل بالفعل. افتح الرابط أعلاه."
        : "Could not start on " + LOCAL + " (" + err.code + ").\nتعذّر تشغيل البرنامج المحلي.",
    );
    process.exitCode = 1;
  });
  server.listen(PORT, HOST, () => {
    console.log(
      "WhatsApp Sender is ready at " +
        LOCAL +
        "\nLeave this window open. Press Ctrl+C to close the helper.\nمرسل واتساب جاهز. اترك هذه النافذة مفتوحة واضغط Ctrl+C لإغلاق البرنامج.",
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
