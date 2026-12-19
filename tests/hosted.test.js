import { test } from "node:test";
import { strict as assert } from "node:assert";
import { Readable } from "node:stream";
import { randomUUID, randomBytes } from "node:crypto";
import { Accounts, sessionToken } from "../cloud/accounts.js";
import { createWorker } from "../cloud/worker.js";
import { createSessions } from "../companion/sessions.js";
import { Dispatcher } from "../web/queue.js";

test("private account lifecycle and isolated, verified cloud requests", async (t) => {
  const accounts = new Accounts(":memory:");
  const secret = randomBytes(32).toString("hex");
  let sends = 0,
    phones = 0;
  const worker = createWorker({
    accounts,
    secret,
    deadline: Date.now() + 40 * 60000,
    dispatcher: new Dispatcher(),
    createLink: () => {
      const phone = "1202555014" + ++phones;
      return {
        id: randomUUID(),
        state: "offline",
        phone,
        connect() {
          this.state = "ready";
        },
        info() {
          return { state: this.state, phone, qr: "fake-" + phone };
        },
        async disconnect() {
          this.state = "offline";
        },
        async resolve(r) {
          return r.phone;
        },
        async send() {
          sends++;
          return "fake";
        },
      };
    },
  });
  t.after(() => worker.shutdown());
  const tab = randomUUID();
  const req = (action, body = {}, cookie = "", bridge = secret) =>
    new Promise((resolve) => {
      const input = Object.assign(
        Readable.from([Buffer.from(JSON.stringify({ version: 2, ...body }))]),
        {
          url: "/" + action,
          method: "POST",
          headers: { cookie, "x-sender-session": tab, "x-sender-bridge": bridge, "x-sender-ip": "test" },
        },
      );
      worker.emit("request", input, {
        setHeader(k, v) {
          if (k === "Set-Cookie") this.cookie = v;
        },
        writeHead(status) {
          this.status = status;
        },
        end(value) {
          resolve({ ...JSON.parse(value), status: this.status, cookie: this.cookie });
        },
      });
    });
  assert.equal((await req("me", {}, "", "wrong")).status, 403);
  assert.equal((await req("link")).status, 401);
  const one = { username: "userone", password: randomBytes(20).toString("hex") };
  const two = { username: "ثاني", password: randomBytes(20).toString("hex") };
  assert.equal((await req("signup", { ...one, password: "short" })).error, "passwordFormat");
  const a = await req("signup", one);
  const b = await req("signup", two);
  assert.equal(a.username, one.username);
  assert.equal(b.username, two.username);
  assert.match(a.cookie, /Secure; HttpOnly; SameSite=Strict/);
  assert.notEqual(sessionToken(a.cookie), sessionToken(b.cookie));
  assert.equal((await req("signup", { ...one, username: "USERONE" })).error, "nameTaken");
  assert.equal((await req("signin", { ...one, password: two.password })).error, "badLogin");
  assert.equal((await req("me", {}, a.cookie)).username, one.username);
  const userA = { account: one.username },
    userB = { account: two.username };
  const link = await req("link", userA, a.cookie);
  assert.equal((await req("connection", userA, b.cookie)).error, "accountChanged");
  assert.equal((await req("connection", userB, b.cookie)).error, "linkFirst");
  const other = await req("link", userB, b.cookie);
  assert.notEqual(link.phone, other.phone);
  const upload = randomUUID();
  const body = JSON.stringify({ mode: "self", message: "الاختبار" });
  await req("chunk", { ...userA, upload, index: 0, data: body }, a.cookie);
  assert.equal((await req("preview", { ...userB, upload, parts: 1 }, b.cookie)).error, "requestSize");
  const preview = await req("preview", { ...userA, upload, parts: 1 }, a.cookie);
  const confirm = { id: preview.id, mode: "self", code: preview.code, verified: true };
  assert.equal((await req("confirm", { ...userB, ...confirm }, b.cookie)).error, "expired");
  assert.equal(sends, 0);
  assert.equal((await req("confirm", { ...userA, ...confirm }, a.cookie)).status, 200);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(sends, 1);
  await req("logout", userA, a.cookie);
  assert.equal((await req("connection", userA, a.cookie)).status, 401);
  assert.equal((await req("connection", userB, b.cookie)).phone, other.phone);
  const back = await req("signin", one);
  assert.equal(back.username, one.username);
  assert.equal((await req("connection", userA, back.cookie)).error, "linkFirst");
  assert.equal(
    (await req("deleteAccount", { ...userA, password: two.password, confirm: true }, back.cookie)).error,
    "badLogin",
  );
  assert.equal(
    (await req("deleteAccount", { ...userA, password: one.password, confirm: true }, back.cookie))
      .status,
    200,
  );
  assert.equal((await req("signin", one)).error, "badLogin");
  assert.equal((await req("me", {}, back.cookie)).username, null);
});

test("concurrent live batches share the time left on a hosted worker", async (t) => {
  const dispatcher = new Dispatcher(undefined, 10000);
  const tabs = [randomUUID(), randomUUID()];
  let nextPhone = 0;
  const sessions = createSessions(
    () => ({
      state: "ready",
      phone: "1202555014" + nextPhone++,
      id: randomUUID(),
      connect() {},
      info() {
        return { state: this.state };
      },
      async disconnect() {},
    }),
    dispatcher,
    Date.now() + 113000,
  );
  t.after(() => sessions.close());
  const input = {
    mode: "live",
    message: "Sample",
    records: Array.from({ length: 5 }, (_, i) => ({
      row: i + 2,
      values: { name: "Example", phone: "44791112345" + i },
    })),
  };
  const request = (i, action, data = {}) => sessions.handle("owner" + i, tabs[i], action, data);
  const previews = [];
  for (const i of [0, 1]) {
    await request(i, "link");
    const { id, code } = await request(i, "preview", input);
    previews.push({ id, code, verified: true, mode: "live" });
  }
  await request(0, "confirm", previews[0]);
  await assert.rejects(request(1, "confirm", previews[1]), /batchTime/);
  await request(0, "stop", { id: previews[0].id });
});
