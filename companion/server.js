import http from "node:http";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { spawn } from "node:child_process";
import { Link } from "./whatsapp.js";
import { Problem } from "../web/plan.js";
import { createSessions, validTab } from "./sessions.js";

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

export function createServer(createLink = () => new Link(), dispatcher) {
  const sessions = createSessions(createLink, dispatcher);
  const assets = new Map(
    readdirSync(publicRoot).map((name) => ["/" + name, readFileSync(publicRoot + name)]),
  );
  const origins = new Set([LOCAL, PRODUCTION]);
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
    if (req.method !== "POST" || req.headers["content-type"] !== "application/json" || !validTab(key))
      return reply(403, { error: "unsupported" });
    try {
      const limit = path === "/preview" ? 41500000 : 4096;
      if (!(Number(req.headers["content-length"]) > 0 && Number(req.headers["content-length"]) <= limit))
        throw new Problem("requestSize");
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks).toString());
      if (body.version !== 2) throw new Problem("updateHelper");
      return reply(200, await sessions.handle(origin, key, path.slice(1), body));
    } catch (e) {
      return reply(400, {
        error: e instanceof Problem ? e.message : "requestError",
        args: e instanceof Problem ? e.args : undefined,
      });
    }
  });
  server.once("close", () => void sessions.close());
  server.release = sessions.close;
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
