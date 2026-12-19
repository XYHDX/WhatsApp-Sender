import http from "node:http";
import { timingSafeEqual, randomBytes } from "node:crypto";
import { writeFileSync, renameSync } from "node:fs";

import { createSessions } from "../companion/sessions.js";
import { Problem } from "../web/plan.js";
import { Accounts, setCookie, sessionToken } from "./accounts.js";

export function createWorker({ accounts, secret, createLink, deadline, dispatcher }) {
  const sessions = createSessions(createLink, dispatcher, deadline);
  const server = http.createServer(async (req, res) => {
    const reply = (status, body) => {
      res.writeHead(status, {
        "Content-Type": "application/json",
        "Cache-Control": "private, no-store",
      });
      res.end(JSON.stringify({ version: 2, deadline, ...body }));
    };
    const supplied = Buffer.from(req.headers["x-sender-bridge"] || "");
    if (
      req.method !== "POST" ||
      supplied.length !== secret.length ||
      !timingSafeEqual(supplied, Buffer.from(secret))
    )
      return reply(403, { error: "unsupported" });
    const action = req.url.slice(1);
    if (action === "worker-info")
      return reply(200, { idle: sessions.idle, release: process.env.SENDER_RELEASE });
    try {
      const limit = action === "chunk" || action === "preview" ? 3800000 : 4096;
      let bytes = 0;
      const chunks = [];
      for await (const chunk of req) {
        if ((bytes += chunk.length) > limit) throw new Problem("requestSize");
        chunks.push(chunk);
      }
      const body = JSON.parse(Buffer.concat(chunks).toString());
      if (body.version !== 2) throw new Problem("updateHelper");
      const token = sessionToken(req.headers.cookie);
      const user = accounts.session(token);
      if (action === "signin" || action === "signup") {
        if (user) throw new Problem("alreadySignedIn");
        const { name, token: newToken } = await accounts.authenticate(
          action,
          body,
          req.headers["x-sender-ip"],
        );
        res.setHeader("Set-Cookie", setCookie(newToken));
        return reply(200, { username: name });
      }
      if (action === "me") return reply(200, { username: user?.name || null });
      if (action === "logout") {
        if (user) {
          accounts.revoke(token);
          await sessions.drop(user.key);
        }
        res.setHeader("Set-Cookie", setCookie(""));
        return reply(200, { username: null });
      }
      if (!user) return reply(401, { error: "loginNeeded" });
      if (user.name !== body.account) return reply(409, { error: "accountChanged" });
      if (action === "deleteAccount") {
        if (body.confirm !== true) throw new Problem("badLogin");
        const keys = await accounts.remove(user, body.password);
        await Promise.all(keys.map((key) => sessions.drop(key)));
        res.setHeader("Set-Cookie", setCookie(""));
        return reply(200, { username: null });
      }
      const result = await sessions.handle(user.key, req.headers["x-sender-session"], action, body);
      return reply(200, result);
    } catch (error) {
      return reply(error.message === "rateLimited" ? 429 : 400, {
        error: error instanceof Problem ? error.message : "requestError",
        args: error instanceof Problem ? error.args : undefined,
      });
    }
  });
  server.shutdown = async () => {
    await sessions.close();
    accounts.close();
    server.close();
  };
  return server;
}

export async function start() {
  // Only account data and the pinned dependency cache live on the mounted drive.
  const accounts = new Accounts("/data/accounts.sqlite");
  const deadline = Number(process.env.SENDER_DEADLINE);
  const secret = randomBytes(32).toString("hex");
  const { Link } = await import("../companion/whatsapp.js");
  const server = createWorker({ accounts, secret, deadline, createLink: () => new Link() });
  server.listen(8080, "0.0.0.0", () => {
    writeFileSync("/tmp/sender-key.tmp", secret, { mode: 0o600 });
    renameSync("/tmp/sender-key.tmp", "/tmp/sender-key");
  });
  async function shutdown() {
    await server.shutdown();
    process.exit(0);
  }
  setTimeout(shutdown, Math.max(1, deadline - Date.now())).unref();
  process.once("SIGTERM", shutdown);
  process.once("SIGINT", shutdown);
}
