import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { plan, checkFile, contacts, header, phoneNumber } from "../web/plan.js";
import { Dispatcher, Queue, SPACING } from "../web/queue.js";
import { Link } from "../companion/whatsapp.js";

const record = (row, fields = {}, hidden = false) => ({
  row,
  hidden,
  values: {
    name: "Lee",
    phone: "+44 (20) 7946-0123",
    ...fields,
  },
});
const file = {
  name: "example.txt",
  mime: "text/plain",
  data: Buffer.from("example").toString("base64"),
};
const files = new Map([[file.name, file]]);
const batch = (...records) => ({ records, mode: "live", message: "Hello {{name}}" });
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
test("English and Arabic column aliases map only to name and number", () => {
  for (const k of ["NAME", "Names", "الاسم", "الإسم"]) assert.equal(header(k), "name");
  for (const k of ["Numbers", "phone_number", "رقم الهاتف", "الجوال"]) assert.equal(header(k), "phone");
  for (const k of ["Message", "Opt in", "Attachment", "المدينة"])
    assert.throws(() => header(k), /columns/);
  for (const key of ["message", "attachment", "other", "opt in", "template"])
    assert.throws(() => plan(batch(record(2, { [key]: "x" })), files), /columns/);
});

test("duplicates disappear even with different names, scripts, prefixes and files", async () => {
  const { queue, calls } = mock();
  const records = [
    record(2, { name: "ليلى", phone: "+٩٦٣ ٩٥٦ ٠٠٠ ٠٠٠" }),
    record(3, { name: "Other", phone: "\u200f00963-956000000" }),
    record(4, { phone: "۰۹۵۶۰۰۰۰۰۰" }),
    record(5, { phone: "963956000000" }),
    record(6, { phone: "1234" }),
    record(7, { name: "" }),
    record(8, {}, true),
  ];
  const preview = queue.preview({ ...batch(...records), attachments: { 3: file.name } }, files);
  assert.deepEqual(preview.omitted, { duplicate: [3, 4, 5], invalid: [6, 7], hidden: [8] });
  assert.equal(preview.rows.length, 1);
  assert.equal(preview.rows[0].phone, "963956000000");
  assert.equal(preview.rows[0].message, "Hello ليلى");
  assert.equal(preview.rows[0].attachment, "");
  queue.confirm(signed(preview));
  await queue.task;
  assert.equal(calls.length, 1);
  assert.equal(calls[0].id, "963956000000");
});

test("first visible valid row wins, names may repeat for different phones", () => {
  const list = contacts([
    record(2, {}, true),
    record(3, { name: " " }),
    record(4),
    record(5, { phone: "00442079460124" }),
  ]);
  assert.deepEqual(
    list.recipients.map((r) => r.phone),
    ["442079460123", "442079460124"],
  );
  for (const raw of [
    "123",
    "00963",
    "00+442079460123",
    "not a phone",
    "-442079460123",
    "1.2025550141E+10",
    "0000000000",
    "555",
    "441234567890123456",
    "",
    null,
  ])
    assert.equal(phoneNumber(raw), null);
  assert.throws(() => mock().queue.preview(batch(record(2, { phone: "bad" })), files), /noneEligible/);
  assert.throws(() => contacts(Array(501).fill(record(2))), /rowLimit/);
});

test("sample recipients, unknown placeholders, unsafe files and empty messages fail closed", () => {
  for (const input of [
    batch(record(2, { phone: "+12025550141" })),
    ...["", "{{missing}}", "{{name", "x".repeat(4097)].map((message) => ({
      ...batch(record(2)),
      message,
    })),
    { ...batch(record(2)), defaultFile: "absent.pdf" },
    { ...batch(record(2)), defaultFile: file.name, message: "x".repeat(1025) },
  ])
    assert.throws(() => plan(input, files));
  assert.throws(() => checkFile("../tmp.txt", 1, [0]));
  assert.throws(() => checkFile("photo.png", 30, [1, 2, 3]));
  assert.equal(checkFile("leaf.jpg", 100, [255, 216, 255]), "image/jpeg");
});
test("captions and per-recipient attachments are set outside the sheet", () => {
  const { rows } = plan(
    {
      ...batch(record(2, { name: "أحمد" }), record(3, { phone: "442079460124" })),
      defaultFile: file.name,
      attachments: { 3: "" },
      message: "مرحباً {{الاسم}}",
    },
    files,
  );
  assert.equal(rows[0].kind, "document");
  assert.equal(rows[0].message, "مرحباً أحمد");
  assert.equal(rows[1].kind, "text");
  assert.equal(rows[1].message, "مرحباً Lee");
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
  assert.throws(() => queue.confirm(signed(p)), /accountChanged/);
});
test("expired preview cannot send", () => {
  const { queue } = mock();
  const p = queue.preview(self, files);
  queue.expires = -1;
  assert.throws(() => queue.confirm(signed(p)), /expired/);
});
test("stop interrupts the ten second gap across consecutive batches", async () => {
  const { queue, calls } = mock();
  queue.dispatcher.clock = () => 0;
  queue.dispatcher.next = 0;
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
  const p = queue.preview(batch(record(2), record(3, { phone: "+442079460124" })), files);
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
  const p = queue.preview(
    { mode: "test", records: [record(2, { phone: "+12025550141" })], message: "Example" },
    files,
  );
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

test(
  "two users share a single delay, even when the first attempt fails",
  { timeout: 20000 },
  async () => {
    const dispatch = new Dispatcher();
    const a = mock(),
      b = mock();
    b.link.phone = "442079460124";
    const left = new Queue(a.link, dispatch),
      right = new Queue(b.link, dispatch);
    const starts = [];
    a.link.send = async () => {
      starts.push(performance.now());
      throw new Error("network");
    };
    b.link.send = async () => {
      starts.push(performance.now());
      return "second";
    };
    left.confirm(signed(left.preview(self, files)));
    right.confirm(signed(right.preview(batch(record(2)), files)));
    await Promise.all([left.task, right.task]);
    assert.equal(left.batch.state, "Failed");
    assert.equal(right.batch.state, "Complete");
    assert.equal(starts.length, 2);
    assert.ok(starts[1] - starts[0] >= 10000);
  },
);

test("cancel a queued user without releasing someone else's in-flight send", async () => {
  const dispatch = new Dispatcher();
  const a = mock(),
    b = mock();
  b.link.phone = "442079460124";
  const left = new Queue(a.link, dispatch),
    right = new Queue(b.link, dispatch);
  let finish;
  a.link.send = () =>
    new Promise((resolve) => {
      finish = resolve;
    });
  left.confirm(signed(left.preview(self, files)));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(left.batch.rows[0].status, "Sending");
  const p = right.preview(self, files);
  right.confirm(signed(p));
  right.status(p.id, true);
  await right.task;
  assert.equal(right.batch.state, "Stopped");
  assert.equal(b.calls.length, 0);
  assert.equal(left.running, true);
  finish("ok");
  await left.task;
  assert.equal(left.batch.rows[0].status, "Sent");
  assert(dispatch.wait > 0);
});
test("two sessions of the same account cannot run overlapping batches", async () => {
  const dispatch = new Dispatcher();
  const left = new Queue(mock().link, dispatch),
    right = new Queue(mock().link, dispatch);
  left.confirm(signed(left.preview(self, files)));
  assert.throws(() => right.confirm(signed(right.preview(self, files))), /busyAccount/);
  await left.task;
  assert.equal(dispatch.accounts.size, 0);
});
test("unregistered numbers and a second number mapping to one chat never reach send", async () => {
  const { link, calls } = mock();
  let now = 0;
  const dispatcher = new Dispatcher(() => {
    now += 10001;
    return now;
  });
  const queue = new Queue(link, dispatcher);
  link.resolve = async ({ row }) => (row === 2 ? null : "same-chat");
  const p = queue.preview(
    batch(record(2), record(3, { phone: "442079460124" }), record(4, { phone: "442079460125" })),
    files,
  );
  queue.confirm(signed(p));
  await queue.task;
  assert.deepEqual(
    queue.batch.rows.map((r) => r.reason),
    ["unregistered", undefined, "sameChat"],
  );
  assert.equal(calls.length, 1);
  assert.equal(calls[0].r.row, 3);
});
test("verification also accepts Arabic digits and cancellation during lookup", async () => {
  const { queue, link, calls } = mock();
  let finish;
  link.resolve = () =>
    new Promise((resolve) => {
      finish = resolve;
    });
  const p = queue.preview(self, files);
  queue.confirm({
    ...signed(p),
    code: p.code.replace(/\d/g, (d) => String.fromCharCode(1632 + Number(d))),
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(queue.batch.rows[0].status, "Checking");
  queue.status(p.id, true);
  finish("destination");
  await queue.task;
  assert.equal(queue.batch.state, "Stopped");
  assert.equal(calls.length, 0);
});
