"use strict";

const $ = (id) => document.getElementById(id);
const paths = {
  book: "M12 6c-3-2-6-2-10-1v14c4-1 7-1 10 1 3-2 6-2 10-1V5c-4-1-7-1-10 1v14",
  flask: "M9 3h6M10 3v7l-6 9q-1 2 2 2h12q3 0 2-2l-6-9V3M8 14h8",
  send: "M21 3 3 10l8 3 3 8 7-18ZM11 13 21 3",
  refresh: "M3 5v6h6M3 11a9 9 0 1 1 2 7",
  down: "M12 3v12M7 10l5 5 5-5M4 16v4h16v-4",
  upload: "M12 16V4M7 9l5-5 5 5M4 16v4h16v-4",
  sheet: "M5 3h10l5 5v13H5ZM14 3v6h6M8 12h9M8 16h9M11 12v6",
  file: "M5 3h10l5 5v13H5ZM14 3v6h6M9 13h7M9 17h5",
  image: "M3 3h18v18H3ZM3 17l5-5 4 4 5-6 4 5M8 7h.1v.1H8Z",
  plus: "M5 12h14M12 5v14",
  x: "m6 6 12 12M6 18 18 6",
  settings: "M3 7h9m4 0h5M3 17h4m4 0h10M12 5h4v4h-4ZM7 15h4v4H7Z",
  chevron: "m6 9 6 6 6-6",
  arrow: "M4 12h16m-6-6 6 6-6 6",
  clock: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l3 2",
  shield: "M12 2 4 5v6q0 7 8 11 8-4 8-11V5ZM9 12l2 2 4-5",
};
function icon(name) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  for (const [k, v] of Object.entries({
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    "stroke-width": 1.8,
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
    "aria-hidden": true,
  }))
    svg.setAttribute(k, v);
  const path = document.createElementNS(svg.namespaceURI, "path");
  path.setAttribute("d", paths[name]);
  svg.append(path);
  return svg;
}
document.querySelectorAll("[data-icon]").forEach((el) => el.append(icon(el.dataset.icon)));
function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = text;
  return node;
}
function alertText(message = "", target = "alert") {
  $(target).textContent = message;
  $(target).hidden = !message;
}
async function post(path, data) {
  const response = await fetch("/" + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  const result = await response.json();
  if (!response.ok) throw Error(result.error);
  return result;
}
function encoded(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(",")[1]);
    reader.onerror = () => reject(Error("Could not read " + file.name));
    reader.readAsDataURL(file);
  });
}

let mode = "test",
  sheet,
  example = false,
  batch,
  version = 0,
  timer,
  poll;
let previewRequest = Promise.resolve();
let tracking = 0;
const files = new Map();
let urls = [];
const size = (file) =>
  file.size < 1000 ? file.size + " B" : Math.ceil(file.size / 1000).toLocaleString() + " KB";
function imageFile(file) {
  return /\.(jpe?g|png)$/i.test(file.name);
}
function objectURL(file) {
  const url = URL.createObjectURL(file);
  urls.push(url);
  return url;
}
async function view(file) {
  $("fileTitle").textContent = file.name;
  $("fileBody").replaceChildren();
  if (imageFile(file)) {
    const img = el("img");
    img.src = objectURL(file);
    img.alt = file.name;
    $("fileBody").append(img);
  } else if (/\.txt$/i.test(file.name)) {
    $("fileBody").append(el("pre", "", await file.slice(0, 10000).text()));
    if (file.size > 10000) $("fileBody").append(el("p", "", "Showing the first 10 KB."));
  } else {
    $("fileBody").append(
      el("p", "", size(file) + ". Review the original document on your computer before sending."),
    );
  }
  $("viewer").showModal();
}
function renderFiles() {
  urls.forEach((url) => URL.revokeObjectURL(url));
  urls = [];
  $("sheetName").textContent = sheet?.name || "Choose an Excel file";
  $("sheetInfo").textContent = !sheet
    ? "Drop an .xlsx file here"
    : (example ? "Example workbook" : size(sheet)) + " · Replace";
  $("fileCount").textContent = files.size ? files.size + " added" : "Optional";
  $("fileList").replaceChildren();
  const prev = $("defaultFile").value;
  $("defaultFile").replaceChildren(new Option("No attachment", ""));
  for (const [name, file] of files) {
    $("defaultFile").add(new Option(name, name));
    const row = el("div", "file"),
      open = el("button"),
      remove = el("button", "icon");
    const thumb = el(imageFile(file) ? "img" : "span", "square");
    if (imageFile(file)) {
      thumb.src = objectURL(file);
      thumb.alt = "";
    } else thumb.append(icon("file"));
    const label = el("span", "file-text", name);
    label.append(el("small", "", size(file)));
    open.append(thumb, label);
    open.onclick = () => view(file);
    remove.append(icon("x"));
    remove.setAttribute("aria-label", "Remove " + name);
    remove.onclick = () => {
      files.delete(name);
      renderFiles();
      update();
    };
    row.append(open, remove);
    $("fileList").append(row);
  }
  if (files.has(prev)) $("defaultFile").value = prev;
}
function renderRows(rows) {
  const fragment = document.createDocumentFragment();
  for (const r of rows) {
    const tr = el("tr", r.status.toLowerCase());
    const first = el("td"),
      second = el("td"),
      last = el("td");
    const person = el("div", "person"),
      label = el("div");
    const initials = r.name
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((w) => w[0])
      .join("")
      .toUpperCase();
    label.append(
      el("strong", "", r.name || "Row " + r.row),
      el("small", "", r.phone ? "+" + r.phone : "No phone"),
    );
    person.append(el("span", "avatar", initials || "#"), label);
    first.append(person);
    first.title = "Excel row " + r.row;
    const text = el("div", "text", r.status === "Skipped" ? r.reason : r.message);
    text.dir = "auto";
    second.append(text);
    if (r.status === "Failed") second.append(el("strong", "", r.reason));
    if (r.attachment && r.status !== "Skipped") {
      const file = files.get(r.attachment);
      const tag = el(file ? "button" : "span", "tag");
      tag.append(icon(file && imageFile(file) ? "image" : "file"), el("span", "", r.attachment));
      if (file) tag.onclick = () => view(file);
      second.append(tag);
    }
    last.append(el("span", "pill", r.status));
    tr.append(first, second, last);
    fragment.append(tr);
  }
  $("rows").replaceChildren(fragment);
}
function modeDisplay() {
  const test = mode === "test";
  $("test").setAttribute("aria-pressed", test);
  $("live").setAttribute("aria-pressed", !test);
  $("example").hidden = !test;
  $("subtitle").textContent = test
    ? "Test your messages locally. Nothing will be sent to WhatsApp."
    : "Live messages go to real recipients through the WhatsApp Cloud API.";
  $("privacy").textContent = test
    ? "Your workbook and attachments stay on this computer during a test."
    : "Only send to contacts who opted in. A 10-second interval cannot prevent account restrictions.";
}
function display(data) {
  const sameRows =
    batch && batch.id === data?.id && batch.rows.every((r, i) => r.status === data.rows[i].status);
  batch = data;
  const rows = data?.rows || [];
  const total = rows.filter((r) => r.status !== "Skipped").length;
  const done = rows.filter((r) => ["Simulated", "Accepted"].includes(r.status)).length;
  const running = data?.state === "Running",
    locked = data && data.state !== "Preview";
  document.querySelector(".sources").hidden = Boolean(locked && !sheet);
  if (data) $("preview").hidden = true;
  for (const id of ["test", "live", "example", "inputs"]) $(id).disabled = Boolean(locked);
  $("list").hidden = !data;
  $("empty").hidden = !!data;
  $("review").hidden = Boolean(locked);
  $("review").disabled = !total;
  $("stop").hidden = !running;
  $("stop").disabled = !!data?.stopping;
  $("report").hidden = $("reset").hidden = !locked || running;
  $("progress").hidden = !locked;
  $("meter").max = total || 1;
  $("meter").value = done;
  $("queueTitle").textContent = !locked
    ? "Message preview"
    : (mode === "test" ? "Test" : "Live batch") + " " + data.state.toLowerCase();
  $("summary").textContent = !data
    ? ""
    : (locked
        ? done + " of " + total + (mode === "test" ? " simulated" : " accepted")
        : total + " ready") + (rows.length > total ? " · " + (rows.length - total) + " skipped" : "");
  $("pace").textContent =
    running && data.wait > 0 ? "Next in " + Math.ceil(data.wait) + "s" : "10 seconds apart";
  $("timing").textContent = locked
    ? running
      ? "Keep the server running"
      : mode === "test"
        ? "No messages sent"
        : "Check delivery in Meta"
    : "Between message requests";
  if (!sameRows) renderRows(rows);
  if (data?.state === "Failed")
    alertText("Batch stopped. " + rows.find((r) => r.status === "Failed").reason);
}
function clearInputs() {
  sheet = undefined;
  example = false;
  files.clear();
  $("message").value = $("defaultFile").value = "";
  $("defaults").open = false;
}
function invalidate() {
  version++;
  clearTimeout(timer);
  display(null);
  alertText();
  $("preview").hidden = true;
  $("empty").textContent = "Choose a workbook to preview the messages.";
}
async function update() {
  invalidate();
  if (!sheet) return;
  const current = version;
  $("empty").textContent = "Checking your workbook…";
  try {
    if (!/\.xlsx$/i.test(sheet.name) || sheet.size > 5e6)
      throw Error("Choose an .xlsx workbook up to 5 MB.");
    if (files.size > 50 || [...files.values()].reduce((n, f) => n + f.size, 0) > 25e6)
      throw Error("Choose up to 50 files totaling 25 MB or less.");
    const payload = {
      mode,
      defaultMessage: $("message").value,
      defaultFile: $("defaultFile").value,
      sheet: await encoded(sheet),
      files: await Promise.all(
        [...files.values()].map(async (f) => ({ name: f.name, data: await encoded(f) })),
      ),
    };
    if (current !== version) return;
    // Process previews in order so a slow upload cannot replace a newer preview.
    previewRequest = previewRequest
      .catch(() => {})
      .then(() => {
        if (current === version) return post("preview", payload);
      });
    const data = await previewRequest;
    if (current === version && data) display(data);
  } catch (err) {
    if (current !== version) return;
    alertText(err.message);
    $("empty").textContent = "Check your inputs to continue.";
    $("preview").hidden = false;
  }
}
async function loadExample() {
  invalidate();
  const current = version;
  try {
    const [excel, ...media] = await Promise.all(
      ["contacts.xlsx", "poster.png", "schedule.txt"].map(async (name) => {
        const response = await fetch("/" + name);
        if (!response.ok) throw Error("Could not load example files.");
        return new File([await response.blob()], name);
      }),
    );
    if (current !== version) return;
    clearInputs();
    example = true;
    sheet = excel;
    for (const f of media) files.set(f.name, f);
    renderFiles();
    update();
  } catch (err) {
    alertText(err.message);
  }
}
function selectMode(next) {
  if (next === mode) return;
  mode = next;
  if (example) clearInputs();
  modeDisplay();
  renderFiles();
  if (mode === "test" && !sheet) loadExample();
  else update();
}
function selectFiles(list, isSheet) {
  if (!list.length || $("inputs").disabled) return;
  if (isSheet) {
    if (list.length !== 1) return alertText("Choose one workbook.");
    if (example) clearInputs();
    sheet = list[0];
    example = false;
  } else {
    for (const file of list) files.set(file.name.normalize("NFC"), file);
  }
  renderFiles();
  update();
}
for (const [btn, input] of [
  ["sheetBtn", "sheet"],
  ["fileBtn", "files"],
]) {
  $(btn).onclick = () => $(input).click();
  $(input).onchange = (e) => {
    selectFiles(e.target.files, input === "sheet");
    e.target.value = "";
  };
  $(btn).ondragover = (e) => {
    e.preventDefault();
    $(btn).classList.add("over");
  };
  $(btn).ondragleave = () => $(btn).classList.remove("over");
  $(btn).ondrop = (e) => {
    e.preventDefault();
    $(btn).classList.remove("over");
    selectFiles(e.dataTransfer.files, input === "sheet");
  };
}
$("test").onclick = () => selectMode("test");
$("live").onclick = () => selectMode("live");
$("preview").onclick = update;
$("example").onclick = loadExample;
$("message").oninput = () => {
  invalidate();
  timer = setTimeout(update, 450);
};
$("defaultFile").onchange = update;
$("guideBtn").onclick = () => $("guide").showModal();
document
  .querySelectorAll("[data-close]")
  .forEach((btn) => (btn.onclick = () => btn.closest("dialog").close()));
$("verify").onclose = () => {
  $("token").value = "";
  $("code").value = "";
};
$("review").onclick = () => {
  const live = mode === "live";
  const ready = batch.rows.filter((r) => r.status === "Ready");
  $("confirm").reset();
  alertText("", "confirmError");
  $("verifyTitle").textContent = live ? "Verify live batch" : "Verify test batch";
  const recipients = new Set(ready.map((r) => r.phone)).size;
  const summary =
    ready.length +
    " message" +
    (ready.length === 1 ? "" : "s") +
    " to " +
    recipients +
    " recipient" +
    (recipients === 1 ? "" : "s");
  $("description").textContent = live
    ? "Send " + summary + " through Meta. Messaging charges may apply."
    : "Simulate " + summary + " on this computer. No requests will go to WhatsApp.";
  $("creds").hidden = !live;
  $("phoneId").required = $("token").required = live;
  $("attestation").textContent = live
    ? "I verified the recipients, opt-ins, messages, approved templates and attachments. I authorize this batch."
    : "I reviewed these messages and want to run a local test.";
  $("windowCheck").hidden = !(live && ready.some((r) => r.kind !== "template"));
  $("reply").required = !$("windowCheck").hidden;
  $("digits").textContent = batch.code;
  $("start").textContent = live ? "Send live" : "Start test";
  $("verify").showModal();
};
async function track(id, cancel = false) {
  const current = ++tracking;
  clearTimeout(poll);
  try {
    const state = await post(cancel ? "stop" : "status", { id });
    if (current !== tracking) return;
    mode = state.mode;
    modeDisplay();
    alertText();
    display(state);
    if (state.state === "Running") poll = setTimeout(() => track(id), 700);
  } catch (err) {
    if (current !== tracking) return;
    alertText("Could not retrieve batch status. Check the server before retrying. " + err.message);
    $("reset").hidden = false;
  }
}
$("confirm").onsubmit = async (e) => {
  e.preventDefault();
  $("start").disabled = true;
  const id = batch.id;
  try {
    const result = await post("confirm", {
      id,
      mode,
      verified: $("verified").checked,
      window: $("reply").checked,
      code: $("code").value,
      phoneId: $("phoneId").value.trim(),
      token: $("token").value.trim(),
    });
    $("verify").close();
    sessionStorage.setItem("activeBatch", id);
    display(result);
    track(id);
  } catch (err) {
    alertText(err.message, "confirmError");
    $("preview").hidden = false;
  } finally {
    $("start").disabled = false;
  }
};
$("stop").onclick = () => {
  $("stop").disabled = true;
  track(batch.id, true);
};
$("reset").onclick = () => {
  tracking++;
  sessionStorage.removeItem("activeBatch");
  clearTimeout(poll);
  clearInputs();
  mode = "test";
  modeDisplay();
  renderFiles();
  invalidate();
};
$("report").onclick = () => {
  const report = {
    mode,
    state: batch.state,
    rows: batch.rows.map(({ row, phone, status, started, messageId, reason }) => ({
      row,
      phone,
      status,
      started,
      messageId,
      reason,
    })),
  };
  const link = el("a");
  link.href = objectURL(new Blob([JSON.stringify(report, null, 2)], { type: "application/json" }));
  link.download = "whatsapp-" + mode + "-" + Date.now() + ".json";
  link.click();
};
const active = sessionStorage.getItem("activeBatch");
if (active) {
  $("inputs").disabled = true;
  track(active);
} else loadExample();
