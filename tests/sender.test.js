import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { plan, checkFile } from "../web/plan.js";
import { Queue, SPACING } from "../web/queue.js";
import { Link } from "../companion/whatsapp.js";

const record = (row, fields = {}, hidden = false) => ({
  row,
  hidden,
  values: {
    name: "Lee",
    phone: "+44 (7700) 900-123",
    "opt in": "Yes",
    message: "Hello {{name}}",
    ...fields,
  },
});
const file = {
  name: "example.txt",
  mime: "text/plain",
  data: Buffer.from("example").toString("base64"),
};
const files = new Map([[file.name, file]]);
const batch = (...records) => ({ records, mode: "live" });
const signed = ({ id, mode, code }) => ({ id, mode, code, verified: true });
const self = { mode: "self", message: "Test message" };
function mock() {
  const calls = [];
  const link = {
    state: "ready",
    phone: "447700900100",
    id: "test",
    resolve: async (r) => r.phone,
    send: async (r, id, f) => {
      calls.push({ r, id, f });
      return "sent-id";
    },
  };
  return { link, calls, queue: new Queue(link) };
}

test("self test ignores injected recipients and uses only linked number", async () => {
  const { queue, calls, link } = mock();
  const preview = queue.preview({ ...self, records: [record(3)], defaultFile: file.name }, files);
  assert.equal(preview.rows.length, 1);
  assert.equal(preview.rows[0].phone, link.phone);
  assert.equal(calls.length, 0);
  queue.confirm(signed(preview));
  await queue.task;
  assert.equal(calls.length, 1);
  assert.equal(calls[0].id, link.phone);
  assert.deepEqual(calls[0].f, file);
  assert.equal(queue.status(preview.id).rows[0].status, "Sent");
});
test("No overrides Yes for a number, and hidden or duplicate rows are skipped", () => {
  const rows = plan(
    batch(
      record(2),
      record(3),
      record(4, { phone: "447700900555" }),
      record(5, { phone: "447700900555", "opt in": "no" }),
      record(6, {}, true),
      record(7, { "opt in": "" }),
    ),
    files,
  );
  assert.deepEqual(
    rows.map((r) => r.reason),
    [undefined, "Duplicate", "No opt-in", "No opt-in", "Hidden row", "No opt-in"],
  );
  assert.equal(rows[0].message, "Hello Lee");
});
test("template fields, missing values, bad numbers, fictional recipients and bad files fail validation", () => {
  for (const fields of [
    { template: "hello_world" },
    { message: "{{missing}}" },
    { phone: "00" },
    { phone: "+12025550141" },
    { message: "x".repeat(4097) },
    { attachment: "absent.pdf" },
  ]) {
    assert.throws(() => plan(batch(record(2, fields)), files));
  }
  assert.throws(() => checkFile("../tmp.txt", 1, [0]));
  assert.throws(() => checkFile("photo.png", 30, [1, 2, 3]));
  assert.equal(checkFile("leaf.jpg", 100, [255, 216, 255]), "image/jpeg");
});
test("defaults support captions and Unicode personalization", () => {
  const [r] = plan(
    {
      ...batch(record(2, { message: "", name: "أحمد" })),
      defaultFile: file.name,
      message: "مرحباً {{name}}",
    },
    files,
  );
  assert.equal(r.kind, "document");
  assert.equal(r.message, "مرحباً أحمد");
});
test("requires verification, correct mode, current preview and single use", async () => {
  const { queue, calls } = mock();
  const old = queue.preview(self, files);
  const request = signed(queue.preview(self, files));
  assert.throws(() => queue.confirm(signed(old)));
  for (const override of [{ verified: false }, { code: "wrong" }, { mode: "test" }]) {
    assert.throws(() => queue.confirm({ ...request, ...override }));
  }
  assert.equal(calls.length, 0);
  queue.confirm(request);
  assert.throws(() => queue.confirm(request));
  await queue.task;
  assert.equal(calls.length, 1);
  assert.equal(queue.status(request.id).code, undefined);
});
test("changing account invalidates approval", () => {
  const { queue, link } = mock();
  const p = queue.preview(self, files);
  link.id = "replacement";
  assert.throws(() => queue.confirm(signed(p)), /account changed/);
});
test("expired preview cannot send", () => {
  const { queue } = mock();
  const p = queue.preview(self, files);
  queue.expires = -1;
  assert.throws(() => queue.confirm(signed(p)), /expired/);
});
test("stop interrupts the ten second gap across consecutive batches", async () => {
  const { queue, calls } = mock();
  queue.clock = () => 0;
  queue.confirm(signed(queue.preview(self, files)));
  await queue.task;
  assert.equal(SPACING, 10000);
  const p = queue.preview(self, files);
  queue.confirm(signed(p));
  await Promise.resolve();
  assert.equal(queue.status(p.id).wait, 10000);
  assert.throws(() => queue.preview(self, files), /active/);
  queue.status(p.id, true);
  await queue.task;
  assert.equal(queue.status(p.id).state, "Stopped");
  assert.equal(calls.length, 1);
});
test("failure halts subsequent rows, without leaking transport errors", async () => {
  const { queue, link } = mock();
  link.send = async () => {
    throw Error("secret");
  };
  const p = queue.preview(batch(record(2), record(3, { message: "Two" })), files);
  queue.confirm(signed(p));
  await queue.task;
  const result = queue.status(p.id);
  assert.deepEqual(
    result.rows.map((r) => r.status),
    ["Failed", "Stopped"],
  );
  assert(!JSON.stringify(result).includes("secret"));
});
test("simulation works offline", async () => {
  const queue = new Queue();
  const p = queue.preview({ mode: "test", records: [record(2)] }, files);
  queue.confirm(signed(p));
  await queue.task;
  assert.equal(queue.status(p.id).rows[0].status, "Simulated");
});
test("WhatsApp Web uses the linked identity for self and sends photos and documents with captions", async () => {
  const sent = [];
  const app = new EventEmitter();
  app.info = { wid: { _serialized: "447700900100@c.us", user: "447700900100", server: "c.us" } };
  app.initialize = app.destroy = app.logout = async () => {};
  app.getNumberId = async (phone) => ({ _serialized: phone + "@c.us" });
  app.sendMessage = async (...args) => {
    sent.push(args);
    return { id: { _serialized: "fake-id" } };
  };
  const link = new Link(() => app);
  link.connect();
  app.emit("authenticated");
  app.emit("ready");
  assert.equal(link.state, "ready");
  const target = await link.resolve({ phone: link.phone }, link.id);
  assert.equal(target, app.info.wid._serialized);
  assert.equal(await link.resolve({ phone: "447700900123" }, link.id), "447700900123@c.us");
  await link.send({ message: "hi" }, target, null, link.id);
  await link.send({ kind: "document", message: "caption" }, target, file, link.id);
  await link.send(
    { kind: "image", message: "photo" },
    target,
    { ...file, name: "photo.jpg", mime: "image/jpeg" },
    link.id,
  );
  assert.equal(sent[0][1], "hi");
  assert.equal(sent[1][1].filename, "example.txt");
  assert.equal(sent[1][2].sendMediaAsDocument, true);
  assert.equal(sent[1][2].caption, "caption");
  assert.equal(sent[2][2].sendMediaAsDocument, false);
  assert.equal(sent[2][2].caption, "photo");
  await link.disconnect();
  assert.equal(link.info().state, "offline");
  assert.equal(link.info().phone, null);
});
