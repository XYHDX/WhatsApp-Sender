import test from "node:test";
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import { createServer, LOCAL } from "../companion/server.js";
import { Dispatcher } from "../web/queue.js";

// Exercise the same HTTP handlers in memory without opening a port or Chrome.
function session(server, key = crypto.randomUUID(), origin = LOCAL) {
  return (path, input = {}) =>
    new Promise((resolve) => {
      const data = Buffer.from(JSON.stringify({ version: 2, ...input }));
      const req = Object.assign(Readable.from([data]), {
        method: "POST",
        url: "/" + path,
        headers: {
          host: new URL(LOCAL).host,
          origin,
          "content-type": "application/json",
          "x-sender-session": key,
          "content-length": data.length,
        },
      });
      server.emit("request", req, {
        setHeader() {},
        writeHead(status) {
          this.status = status;
        },
        end(body) {
          resolve({ status: this.status, ...JSON.parse(body) });
        },
      });
    });
}

test("linked tabs isolate QR codes, numbers, batches and disconnects by origin and key", async (t) => {
  const links = [];
  const server = createServer(() => {
    const i = links.length;
    const link = {
      id: String(i),
      phone: "1202555014" + i,
      connect() {
        this.state = "ready";
      },
      info() {
        return { state: this.state, phone: this.phone, qr: "fake" + i };
      },
      async disconnect() {
        this.state = "offline";
      },
    };
    links.push(link);
    return link;
  }, new Dispatcher());
  t.after(async () => {
    await server.release();
    server.close();
  });
  const key = crypto.randomUUID();
  const a = session(server, key),
    b = session(server);
  assert.equal((await session(server, key, "https://other.invalid")("link")).status, 403);
  assert.equal((await a("link", { version: 1 })).error, "updateHelper");
  const [first, second] = await Promise.all([a("link"), b("link")]);
  assert.notEqual(first.phone, second.phone);
  assert.notEqual(first.qr, second.qr);
  assert.equal(
    (await session(server, key, "https://whatsapp-sender-eight-sand.vercel.app")("connection")).status,
    403,
  );
  const input = { mode: "self", message: "Private text" };
  const x = await a("preview", input),
    y = await b("preview", { ...input, message: "Different text" });
  assert.equal(x.rows[0].phone, first.phone);
  assert.equal(y.rows[0].phone, second.phone);
  for (const action of ["status", "stop", "confirm"]) {
    const result = await b(action, { id: x.id, code: x.code, mode: "self", verified: true });
    assert.equal(result.error, "expired");
    assert.equal(result.rows, undefined);
  }
  assert.equal((await a("status", { id: x.id })).state, "Preview");
  assert.equal((await b("unlink")).state, "offline");
  assert.equal((await b("connection")).error, "linkFirst");
  assert.equal((await a("connection")).phone, first.phone);
  assert.equal(
    (
      await a("preview", {
        mode: "live",
        message: "test",
        records: [{ row: 2, values: { name: "One", phone: "442079460123", extra: "text" } }],
      })
    ).error,
    "columns",
  );
  assert.equal((await a("preview", { mode: "test" })).error, "mode");
});
