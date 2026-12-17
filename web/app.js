import { readSheet } from "./xlsx.js";
import { checkFile, plan } from "./plan.js";
import { Queue } from "./queue.js";

const $ = (id) => document.getElementById(id);
const LOCAL = "http://127.0.0.1:8765";
const session = sessionStorage.senderSession || crypto.randomUUID();
sessionStorage.senderSession = session;
const simulation = new Queue();
const files = new Map();
let page = "self",
  mode = "test",
  own,
  source,
  example = false,
  parsed,
  preview = [],
  sequence = 0;
let link = { state: "offline" },
  watch,
  watchVersion = 0;
let pending,
  run,
  tracking = 0,
  refresh;

function element(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = text;
  return node;
}
function icon(id) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  const use = document.createElementNS(svg.namespaceURI, "use");
  use.setAttribute("href", "#" + id);
  svg.append(use);
  return svg;
}
function notice(text = "", id = "alert") {
  $(id).hidden = !text;
  $(id).textContent = text;
}
const ready = () => link.state === "ready";
const activeMode = () => (page === "self" ? "self" : mode);
async function local(path, body = {}) {
  let response;
  try {
    response = await fetch(LOCAL + "/" + path, {
      method: "POST",
      targetAddressSpace: "loopback",
      headers: { "Content-Type": "application/json", "X-Sender-Session": session },
      credentials: "omit",
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(path === "preview" ? 45000 : 12000),
      body: JSON.stringify(body),
    });
  } catch {
    throw Error(
      "This tab couldn’t reach the desktop helper. Check that it is running and that your browser allows local network access.",
    );
  }
  const data = await response.json();
  if (!response.ok) throw Error(data.error || "The helper could not complete that request.");
  return data;
}

function connectionUI() {
  const { state, phone, qr, error } = link;
  const busy = ["opening", "scan", "sync"].includes(state);
  $("account").classList.toggle("linked", ready());
  $("state").textContent = ready() ? "+" + phone : busy ? "Linking…" : "Not linked";
  $("recipient").textContent = ready() ? "+" + phone : "You";
  $("ownGo").replaceChildren(
    icon(ready() ? "send" : "qr"),
    ready() ? "Review message" : "Link WhatsApp",
  );
  $("ownHint").textContent = ready()
    ? "Only your own linked number will receive this message."
    : "Scan a QR code, then review before sending.";
  $("review").textContent =
    mode === "test" ? "Review simulation" : ready() ? "Review batch" : "Link WhatsApp";
  const [title, help] = {
    opening: [
      "Opening WhatsApp Web",
      "Keep the desktop helper open while WhatsApp generates a QR code.",
    ],
    scan: [
      "Scan to link",
      "Open WhatsApp on your phone. Under Settings or the three-dot menu, choose Linked devices, then Link a device.",
    ],
    sync: ["Syncing your account", "Keep this window open while WhatsApp connects."],
    ready: [
      "WhatsApp linked",
      "Connected to +" + phone + ". Check that this is your own number before sending.",
    ],
    error: ["Couldn’t link WhatsApp", error],
    offline: [
      "Start the desktop helper",
      error || "WhatsApp Web needs a running browser on your computer.",
    ],
  }[state];
  $("linkTitle").textContent = title;
  $("linkHelp").textContent = help;
  $("setup").hidden = state !== "offline";
  $("qrCode").hidden = !qr;
  if (qr && $("qrCode").getAttribute("src") !== qr) $("qrCode").src = qr;
  if (!qr) $("qrCode").removeAttribute("src");
  $("linkAction").hidden = busy;
  $("linkAction").textContent = ready() ? "Continue" : "Try again";
  $("unlink").hidden = !ready() && !busy;
  $("unlink").textContent = ready() ? "Disconnect this device" : "Cancel linking";
}
async function connect(start = false) {
  clearTimeout(watch);
  const version = ++watchVersion;
  if (start) {
    link = { state: "opening" };
    connectionUI();
  }
  try {
    const next = await local(start ? "link" : "connection");
    if (watchVersion !== version) return;
    link = next;
    sessionStorage.linking = "yes";
    if (["opening", "sync", "scan", "ready"].includes(link.state)) {
      watch = setTimeout(() => connect(), ready() ? 12000 : 1300);
    }
  } catch (e) {
    if (watchVersion !== version) return;
    link = { state: "offline", error: e.message };
    sessionStorage.removeItem("linking");
  }
  connectionUI();
}
function openLink() {
  if (!$("linkDialog").open) $("linkDialog").showModal();
  if (["offline", "error"].includes(link.state)) connect(true);
  else connectionUI();
}
$("account").onclick = openLink;
$("linkAction").onclick = () => (ready() ? $("linkDialog").close() : connect(true));
$("unlink").onclick = async () => {
  ++watchVersion;
  clearTimeout(watch);
  $("unlink").disabled = true;
  try {
    await local("unlink");
    sessionStorage.removeItem("linking");
    link = { state: "offline" };
    connectionUI();
    $("linkDialog").close();
  } catch (e) {
    $("linkHelp").textContent = e.message;
    connect();
  } finally {
    $("unlink").disabled = false;
  }
};
$("guideButton").onclick = () => $("guide").showModal();
document
  .querySelectorAll("[data-close]")
  .forEach((btn) => (btn.onclick = () => btn.closest("dialog").close()));

function setPage(next) {
  page = next;
  $("compose").hidden = page !== "self";
  $("excel").hidden = page !== "batch";
  for (const id of ["self", "batch"]) $(id).setAttribute("aria-pressed", page === id);
  notice();
  if (page === "batch" && !source && !run) loadExample();
  else if (page === "batch" && !run) update();
}
$("self").onclick = () => setPage("self");
$("batch").onclick = () => setPage("batch");
function chooseMode(next) {
  mode = next;
  for (const id of ["test", "live"]) $(id).setAttribute("aria-pressed", mode === id);
  connectionUI();
  update();
}
$("test").onclick = () => chooseMode("test");
$("live").onclick = () => chooseMode("live");

async function describe(file) {
  const name = file.name.normalize("NFC");
  const mime = checkFile(name, file.size, new Uint8Array(await file.slice(0, 8).arrayBuffer()));
  if (file.size > 25000000) throw Error("Keep attachments under 25 MB.");
  return { name, mime, file };
}
function encode({ file, name }) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve({ name, data: reader.result.split(",")[1] });
    reader.onerror = () => reject(Error("Could not read " + name + ". Select it again."));
    reader.readAsDataURL(file);
  });
}
let viewed, bubbleUrl;
async function view(entry) {
  const { name, file, mime } = entry;
  $("fileTitle").textContent = name;
  $("fileBody").replaceChildren();
  if (mime.startsWith("image/")) {
    const img = element("img");
    viewed = URL.createObjectURL(file);
    img.src = viewed;
    img.alt = name;
    $("fileBody").append(img);
  } else if (mime === "text/plain") {
    $("fileBody").append(element("pre", "", await file.slice(0, 10000).text()));
  } else
    $("fileBody").append(
      element("p", "", Math.ceil(file.size / 1000) + " KB. Check the original before you send."),
    );
  $("viewer").showModal();
}
$("viewer").onclose = () => {
  if (viewed) URL.revokeObjectURL(viewed);
};
function fileRow(entry, remove) {
  const div = element("div", "file"),
    open = element("button"),
    del = element("button", "remove");
  open.append(icon("paper"), element("span", "", entry.name));
  open.onclick = () => view(entry);
  del.append(icon("cross"));
  del.setAttribute("aria-label", "Remove " + entry.name);
  del.onclick = remove;
  div.append(open, del);
  return div;
}
function compose() {
  const text = $("ownText").value;
  $("length").textContent = text.length + " / " + (own ? 1024 : 4096);
  $("bubbleText").textContent = text.trim() || (!own ? "Your message will appear here." : "");
  $("previewTime").textContent = new Date().toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });
  $("ownFiles").replaceChildren();
  $("attachSelf").hidden = !!own;
  $("bubbleFile").hidden = $("bubblePic").hidden = true;
  if (bubbleUrl) URL.revokeObjectURL(bubbleUrl);
  if (own) {
    $("ownFiles").append(
      fileRow(own, () => {
        own = null;
        compose();
      }),
    );
    if (own.mime.startsWith("image/")) {
      bubbleUrl = URL.createObjectURL(own.file);
      $("bubblePic").src = bubbleUrl;
      $("bubblePic").hidden = false;
    } else {
      $("bubbleFile").textContent = own.name;
      $("bubbleFile").hidden = false;
    }
  }
  $("ownGo").disabled = !text.trim() && !own;
}
$("ownText").oninput = compose;
$("attachSelf").onclick = () => $("ownFile").click();
$("ownFile").onchange = async (e) => {
  const file = e.target.files[0];
  e.target.value = "";
  if (!file) return;
  try {
    own = await describe(file);
    notice();
    compose();
  } catch (err) {
    notice(err.message);
  }
};
function drawFiles() {
  $("sheetName").textContent = source?.name || "Choose an Excel file";
  $("fileList").replaceChildren();
  const prev = $("defaultFile").value;
  $("defaultFile").replaceChildren(new Option("None", ""));
  for (const [name, file] of files) {
    $("defaultFile").add(new Option(name, name));
    $("fileList").append(
      fileRow(file, () => {
        files.delete(name);
        drawFiles();
        update();
      }),
    );
  }
  if (!files.size) $("fileList").append(element("small", "", "No files added"));
  if (files.has(prev)) $("defaultFile").value = prev;
}
function drawRows(rows) {
  const frag = document.createDocumentFragment();
  for (const r of rows) {
    const tr = element("tr", r.status);
    const who = element("td"),
      content = element("td");
    who.append(
      element("b", "", r.name || "Row " + r.row),
      element("small", "", r.phone ? "+" + r.phone : ""),
    );
    const body = element("div", "body", r.status === "Skipped" ? r.reason : r.message);
    body.dir = "auto";
    content.append(body);
    if (r.status === "Failed") content.append(element("small", "", r.reason));
    if (r.attachment) {
      const entry = files.get(r.attachment);
      const tag = element(entry ? "button" : "span", "tag");
      tag.append(icon("paper"), element("span", "", r.attachment));
      if (entry) tag.onclick = () => view(entry);
      content.append(tag);
    }
    tr.append(who, content, element("td", "", r.status));
    frag.append(tr);
  }
  $("rows").replaceChildren(frag);
  const skipped = rows.filter((r) => r.status === "Skipped").length;
  $("summary").textContent =
    rows.length - skipped + (run ? " total" : " ready") + (skipped ? ", " + skipped + " skipped" : "");
}
function settings() {
  if (page === "self")
    return { mode: "self", message: $("ownText").value, defaultFile: own?.name || "" };
  return { mode, records: parsed, message: $("message").value, defaultFile: $("defaultFile").value };
}
function update() {
  if (page !== "batch" || run) return;
  preview = [];
  notice();
  try {
    if (parsed) preview = plan(settings(), files);
  } catch (e) {
    notice(e.message);
  }
  drawRows(preview);
  $("review").disabled = !preview.some((r) => r.status === "Ready");
}
async function upload(workbook, media, exampleSheet = false) {
  const current = ++sequence;
  $("review").disabled = true;
  notice();
  try {
    const next = workbook && (exampleSheet || example) ? new Map() : new Map(files);
    for (const file of media) {
      const entry = await describe(file);
      next.set(entry.name, entry);
    }
    if (next.size > 50 || [...next.values()].reduce((n, x) => n + x.file.size, 0) > 25000000)
      throw Error("Select up to 50 files and 25 MB combined.");
    const rows = workbook ? await readSheet(workbook) : parsed;
    if (current !== sequence) return;
    if (workbook) {
      source = workbook;
      parsed = rows;
      example = exampleSheet;
      $("message").value = $("defaultFile").value = "";
    }
    files.clear();
    for (const [key, x] of next) files.set(key, x);
    drawFiles();
    update();
  } catch (e) {
    if (current !== sequence) return;
    if (workbook) {
      source = workbook;
      parsed = null;
      drawFiles();
      drawRows([]);
    }
    notice(e.message);
  }
}
async function loadExample() {
  const current = ++sequence;
  try {
    const [book, ...media] = await Promise.all(
      ["contacts.xlsx", "poster.png", "schedule.txt"].map(async (name) => {
        const response = await fetch("/" + name);
        if (!response.ok) throw Error("Could not load the example.");
        return new File([await response.blob()], name);
      }),
    );
    if (sequence !== current || run) return;
    mode = "test";
    $("test").setAttribute("aria-pressed", "true");
    $("live").setAttribute("aria-pressed", "false");
    connectionUI();
    await upload(book, media, true);
  } catch (e) {
    notice(e.message);
  }
}
$("example").onclick = loadExample;
for (const [button, input] of [
  ["sheetBtn", "sheet"],
  ["fileBtn", "files"],
]) {
  const select = (list) => {
    if (!list.length || run) return;
    if (input === "sheet") upload(list[0], []);
    else upload(null, [...list]);
  };
  $(button).onclick = () => $(input).click();
  $(input).onchange = (e) => {
    select(e.target.files);
    e.target.value = "";
  };
  $(button).ondragover = (e) => e.preventDefault();
  $(button).ondrop = (e) => {
    e.preventDefault();
    select(e.dataTransfer.files);
  };
}
$("message").oninput = update;
$("defaultFile").onchange = update;

function lock(value) {
  for (const id of [
    "ownControls",
    "inputs",
    "self",
    "batch",
    "live",
    "test",
    "account",
    "ownGo",
    "review",
  ])
    $(id).disabled = value;
}
async function review() {
  if (activeMode() !== "test" && !ready()) return openLink();
  notice();
  lock(true);
  try {
    const data = settings();
    if (data.mode === "test") pending = simulation.preview(data, files);
    else {
      const selected =
        page === "self"
          ? own
            ? [own]
            : []
          : [...files.values()].filter((f) => preview.some((r) => r.attachment === f.name));
      pending = await local("preview", { ...data, files: await Promise.all(selected.map(encode)) });
    }
    const test = pending.mode === "test";
    const rows = pending.rows.filter((r) => r.status === "Ready");
    if (!rows.length) throw Error("No messages are ready.");
    $("confirm").reset();
    notice("", "confirmError");
    $("verifyTitle").textContent = test
      ? "Verify simulation"
      : page === "self"
        ? "Send to yourself?"
        : "Verify live batch";
    $("description").textContent = test
      ? "No messages will be sent."
      : rows.length +
        " message" +
        (rows.length === 1 ? "" : "s") +
        " from +" +
        link.phone +
        ". Check the destination before sending.";
    $("recap").textContent = rows
      .map((r) => "+" + r.phone + "\n" + [r.message, r.attachment].filter(Boolean).join("\n"))
      .join("\n\n");
    $("attestation").textContent = test
      ? "I reviewed the messages and want to run this simulation."
      : page === "self"
        ? "I checked my own number and message."
        : "I verified the recipients, their permission and all attachments.";
    $("digits").textContent = pending.code;
    $("start").textContent = test
      ? "Start simulation"
      : page === "self"
        ? "Send to myself"
        : "Send batch";
    $("verify").showModal();
  } catch (e) {
    notice(e.message);
  } finally {
    lock(false);
  }
}
$("review").onclick = $("ownGo").onclick = review;
function showRun(data) {
  const changed = !run || run.rows.some((r, i) => r.status !== data.rows[i]?.status);
  run = data;
  lock(true);
  $("result").hidden = false;
  document.querySelector(".sendActions").hidden = $("batchActions").hidden = true;
  const running = data.state === "Running",
    test = data.mode === "test";
  const count = data.rows.filter((r) => ["Sent", "Simulated"].includes(r.status)).length;
  const total = data.rows.filter((r) => r.status !== "Skipped").length;
  $("stop").hidden = !running;
  $("stop").disabled = !!data.stopping;
  $("report").hidden = $("again").hidden = running;
  $("runTitle").textContent =
    (test ? "Simulation" : page === "self" ? "Message" : "Batch") + " " + data.state.toLowerCase();
  $("runDetail").textContent =
    data.state === "Failed"
      ? data.rows.find((r) => r.status === "Failed").reason
      : count +
        " of " +
        total +
        (test ? " simulated" : " sent") +
        (running && data.wait > 0 && count < total
          ? ". Next in " + Math.ceil(data.wait / 1000) + "s."
          : test
            ? ". No WhatsApp messages sent."
            : ". Check WhatsApp for delivery.");
  if (page === "batch" && changed) drawRows(data.rows);
  if (data.state === "Failed") notice($("runDetail").textContent);
}
async function track(id, test, cancel = false) {
  const active = ++tracking;
  clearTimeout(refresh);
  try {
    const data = test ? simulation.status(id, cancel) : await local(cancel ? "stop" : "status", { id });
    if (active !== tracking) return;
    showRun(data);
    if (data.state === "Running") refresh = setTimeout(() => track(id, test), 800);
  } catch {
    if (active !== tracking) return;
    notice("Lost the batch status. Check your WhatsApp chat before retrying.");
    $("result").hidden = $("again").hidden = false;
    $("report").hidden = $("stop").hidden = true;
    $("runTitle").textContent = "Status unavailable";
  }
}
$("confirm").onsubmit = async (e) => {
  e.preventDefault();
  $("start").disabled = true;
  const { id, mode: kind } = pending;
  try {
    const request = { id, mode: kind, verified: $("verified").checked, code: $("code").value };
    const test = kind === "test";
    const result = test ? simulation.confirm(request) : await local("confirm", request);
    if (!test) sessionStorage.liveBatch = JSON.stringify({ id, kind });
    $("verify").close();
    showRun(result);
    track(id, test);
  } catch (e) {
    notice(e.message, "confirmError");
  } finally {
    $("start").disabled = false;
  }
};
$("stop").onclick = () => track(run.id, run.mode === "test", true);
$("again").onclick = () => {
  ++tracking;
  clearTimeout(refresh);
  sessionStorage.removeItem("liveBatch");
  run = null;
  pending = null;
  lock(false);
  $("result").hidden = true;
  $("batchActions").hidden = document.querySelector(".sendActions").hidden = false;
  notice();
  compose();
  update();
  if (page === "batch" && !parsed) loadExample();
};
$("report").onclick = () => {
  const data = {
    mode: run.mode,
    state: run.state,
    rows: run.rows.map(({ row, phone, started, messageId, status, reason }) => ({
      row,
      phone,
      started,
      messageId,
      status,
      reason,
    })),
  };
  const a = element("a");
  a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
  a.download = "whatsapp-" + Date.now() + ".json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
};
compose();
connectionUI();
if (sessionStorage.linking) connect();
if (sessionStorage.liveBatch) {
  const { id, kind } = JSON.parse(sessionStorage.liveBatch);
  lock(true);
  if (kind === "live") {
    page = "batch";
    $("batch").setAttribute("aria-pressed", true);
    $("self").setAttribute("aria-pressed", false);
    $("excel").hidden = false;
    $("compose").hidden = true;
    mode = "live";
    $("live").setAttribute("aria-pressed", true);
    $("test").setAttribute("aria-pressed", false);
  }
  track(id, false);
}
