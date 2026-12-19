import { readSheet } from "./xlsx.js";
import { Problem, checkFile, contacts, plan, digits } from "./plan.js";
import { Queue } from "./queue.js";
import { translate } from "./i18n.js";

const $ = (id) => document.getElementById(id);
const LOCAL = "http://127.0.0.1:8765";
// Browsers can copy sessionStorage when a tab is duplicated. A new tab must
// never inherit a linked account or a pending batch from its opener.
function freshSession() {
  sessionStorage.removeItem("linking");
  sessionStorage.removeItem("liveBatch");
  return (sessionStorage.senderSession = crypto.randomUUID());
}
async function tabSession() {
  const reload = performance.getEntriesByType("navigation")[0]?.type === "reload";
  let key = (reload && sessionStorage.senderSession) || freshSession();
  if (!navigator.locks) return key;
  return new Promise((resolve, reject) => {
    function claim() {
      navigator.locks
        .request("sender-" + key, { ifAvailable: true }, (lock) => {
          if (!lock) {
            key = freshSession();
            claim();
            return;
          }
          resolve(key);
          return new Promise((done) =>
            window.addEventListener("pagehide", () => done(), { once: true }),
          );
        })
        .catch(reject);
    }
    claim();
  });
}
const session = await tabSession();
let language =
  sessionStorage.language ||
  localStorage.language ||
  (navigator.language.startsWith("ar") ? "ar" : "en");
const t = (key, params) => translate(language, key, params);
const templateName = () => (language === "ar" ? "contacts-ar.xlsx" : "contacts.xlsx");
const simulation = new Queue();
const files = new Map();
let page = "self",
  mode = "test",
  own,
  source,
  example = false,
  parsed,
  validated,
  preview = [],
  sequence = 0;
let link = { state: "offline" },
  watch,
  watchVersion = 0;
let assignments = {},
  sheetError,
  loading = false,
  customOwn = false,
  customText = false;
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
function notice(problem = "", id = "alert") {
  $(id).hidden = !problem;
  $(id).textContent = !problem
    ? ""
    : typeof problem === "string"
      ? t(problem)
      : t(problem.message, problem.args);
}
const ready = () => link.state === "ready";
const activeMode = () => (page === "self" ? "self" : mode);
const hosted = location.origin !== LOCAL;
let username = null,
  signup = false,
  resumeLink = false,
  deadline = 0;
const channel =
  hosted && typeof BroadcastChannel === "function" ? new BroadcastChannel("sender-login") : null;
function resetSession() {
  sessionStorage.removeItem("linking");
  sessionStorage.removeItem("liveBatch");
  sessionStorage.removeItem("senderSession");
  location.reload();
}
if (channel) channel.onmessage = resetSession;
function profileUI() {
  $("profile").hidden = !hosted;
  $("profile").textContent = username || t("signin");
  $("profile").title = username ? t("profile") : t("signin");
  $("profile").disabled = !!run && run.state === "Running";
  $("remaining").hidden = !hosted || !username || !deadline;
  if (!$("remaining").hidden)
    $("remaining").textContent = t("remaining", {
      n: Math.max(0, Math.ceil((deadline - Date.now()) / 60000)),
    });
}
async function request(action, body = {}) {
  const headers = { "Content-Type": "application/json", "X-Sender-Session": session };
  if (hosted) headers["X-Sender-Action"] = action;
  let response, data;
  try {
    response = await fetch(hosted ? "/api/sender" : "/" + action, {
      method: "POST",
      headers,
      credentials: "same-origin",
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(hosted ? 235000 : 45000),
      body: JSON.stringify({ ...body, account: username, version: 2 }),
    });
    data = await response.json();
  } catch {
    throw new Problem(action === "confirm" ? "unconfirmed" : "unreachable");
  }
  if (data.version !== 2) throw new Problem("updateHelper");
  if (!response.ok) {
    if (hosted && response.status === 401 && username) resetSession();
    throw new Problem(
      hosted && data.error === "needChrome" ? "cloudUnavailable" : data.error || "requestError",
      data.args,
    );
  }
  if (hosted && data.deadline) {
    deadline = data.deadline;
    profileUI();
  }
  return data;
}
// Vercel Functions limit individual payloads. Send large previews in
// ordered pieces held only in the authenticated tab's worker memory.
async function sendRequest(action, body = {}) {
  if (hosted && action === "preview") {
    const payload = JSON.stringify(body);
    if (new Blob([payload]).size > 2800000) {
      const upload = crypto.randomUUID();
      let parts = 0;
      for (let i = 0; i < payload.length;) {
        let end = Math.min(i + 1450000, payload.length);
        while (new Blob([JSON.stringify(payload.slice(i, end))]).size > 2900000)
          end = i + Math.floor((end - i) / 2);
        await request("chunk", { upload, index: parts, data: payload.slice(i, end) });
        parts++;
        i = end;
      }
      return request("preview", { upload, parts });
    }
  }
  return request(action, body);
}
function authUI() {
  $("authTitle").textContent = username || t(signup ? "signup" : "signin");
  $("authIntro").textContent = t(username ? "signoutHint" : signup ? "signupIntro" : "authIntro");
  $("authForm").hidden = !!username;
  $("signedIn").hidden = !username;
  $("repeat").hidden = $("passwordHint").hidden = !signup;
  $("passwordRepeat").required = signup;
  $("password").autocomplete = signup ? "new-password" : "current-password";
  $("authSubmit").textContent = t(signup ? "signup" : "signin");
  $("switchAuth").textContent = t(signup ? "alreadyMember" : "newHere");
  notice("", "authNotice");
}
function openAuth(after = false) {
  resumeLink = after;
  signup = false;
  $("deleteForm").hidden = true;
  $("deletePrompt").hidden = false;
  authUI();
  $("authDialog").showModal();
  if (!username) $("username").focus();
}
$("profile").onclick = () => openAuth();
$("switchAuth").onclick = () => {
  signup = !signup;
  $("password").value = $("passwordRepeat").value = "";
  authUI();
};
$("authDialog").onclose = () => {
  $("authForm").reset();
  $("deleteForm").reset();
};
function busyAuth(busy) {
  for (const item of $("authDialog").querySelectorAll("button,input")) item.disabled = busy;
  $("authNotice").classList.toggle("working", busy);
  $("authDialog").oncancel = busy ? (e) => e.preventDefault() : null;
}
$("authForm").onsubmit = async (e) => {
  e.preventDefault();
  const password = $("password").value;
  if (signup && password !== $("passwordRepeat").value) return notice("mismatch", "authNotice");
  busyAuth(true);
  notice("working", "authNotice");
  try {
    const data = await request(signup ? "signup" : "signin", {
      username: $("username").value,
      password,
    });
    username = data.username;
    channel?.postMessage("changed");
    $("authDialog").close();
    profileUI();
    if (resumeLink) openLink();
  } catch (err) {
    notice(err, "authNotice");
  } finally {
    busyAuth(false);
  }
};
async function endLogin(remove = false) {
  const details = remove
    ? { password: $("deletePassword").value, confirm: $("deleteConfirmed").checked }
    : {};
  busyAuth(true);
  try {
    await request(remove ? "deleteAccount" : "logout", details);
    channel?.postMessage("changed");
    resetSession();
  } catch (err) {
    notice(err, "authNotice");
    busyAuth(false);
  }
}
$("logout").onclick = () => endLogin();
$("deletePrompt").onclick = () => {
  $("deleteForm").hidden = false;
  $("deletePrompt").hidden = true;
  $("deletePassword").focus();
};
$("deleteForm").onsubmit = (e) => {
  e.preventDefault();
  endLogin(true);
};

function connectionUI() {
  const { state, phone, qr, error } = link;
  const busy = ["opening", "scan", "sync"].includes(state);
  $("account").classList.toggle("linked", ready());
  $("state").dir = $("recipient").dir = ready() ? "ltr" : "auto";
  $("state").textContent = ready() ? "+" + phone : t(busy ? "linking" : "notLinked");
  $("recipient").textContent = ready() ? "+" + phone : t("you");
  $("ownGo").replaceChildren(icon(ready() ? "send" : "qr"), t(ready() ? "reviewSelf" : "link"));
  $("ownHint").textContent = t(ready() ? "ownReady" : "ownHint");
  $("review").textContent = t(mode === "test" ? "reviewTest" : ready() ? "reviewBatch" : "link");
  $("linkTitle").textContent = t(state);
  $("linkHelp").textContent = t(error || state + "Help", { phone });

  $("qrCode").hidden = !qr;
  if (qr && $("qrCode").getAttribute("src") !== qr) $("qrCode").src = qr;
  if (!qr) $("qrCode").removeAttribute("src");
  $("linkAction").hidden = busy;
  $("linkAction").textContent = t(ready() ? "continue" : "retry");
  $("unlink").hidden = !ready() && !busy;
  $("unlink").textContent = t(ready() ? "disconnect" : "cancelLink");
}
async function connect(start = false) {
  clearTimeout(watch);
  const version = ++watchVersion;
  if (start) {
    link = { state: "opening" };
    connectionUI();
  }
  try {
    const next = await sendRequest(start ? "link" : "connection");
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
  if (hosted && !username) return openAuth(true);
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
    await sendRequest("unlink");
    sessionStorage.removeItem("linking");
    link = { state: "offline" };
    connectionUI();
    $("linkDialog").close();
  } catch (e) {
    $("linkHelp").textContent = t(e.message);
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
  if (file.size > 25000000) throw new Problem("fileLimit");
  return { name, mime, file };
}
function encode({ file, name }) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve({ name, data: reader.result.split(",")[1] });
    reader.onerror = () => reject(new Problem("readFile", { name }));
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
  } else $("fileBody").append(element("p", "", t("size", { size: Math.ceil(file.size / 1000) })));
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
  del.setAttribute("aria-label", t("remove", { name: entry.name }));
  del.onclick = remove;
  div.append(open, del);
  return div;
}
function compose() {
  const text = $("ownText").value;
  $("length").textContent = text.length + " / " + (own ? 1024 : 4096);
  $("bubbleText").textContent = text.trim() || (!own ? t("placeholderText") : "");
  $("previewTime").textContent = new Date().toLocaleTimeString(language, {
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
$("ownText").oninput = () => {
  customOwn = true;
  compose();
};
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
    notice(err);
  }
};
function drawFiles() {
  $("sheetName").textContent = source?.name || t("chooseSheet");
  $("fileList").replaceChildren();
  const prev = $("defaultFile").value;
  $("defaultFile").replaceChildren(new Option(t("none"), ""));
  for (const [name, file] of files) {
    $("defaultFile").add(new Option(name, name));
    $("fileList").append(
      fileRow(file, () => {
        files.delete(name);
        for (const [key, value] of Object.entries(assignments))
          if (value === name) assignments[key] = "";
        drawFiles();
        update();
      }),
    );
  }
  $("fileOptions").hidden = !files.size;
  if (!files.size) $("fileList").append(element("small", "", t("noFiles")));
  if (files.has(prev)) $("defaultFile").value = prev;
}

function validation(omitted = {}) {
  const panel = $("validation");
  const notes = [];
  for (const [key, list] of Object.entries(omitted)) {
    if (!list.length) continue;
    const rows = list.join(language === "ar" ? "، " : ", ");
    notes.push(element("div", "", t("rowNumbers", { reason: t(key), count: list.length, rows })));
  }
  panel.replaceChildren(...notes);
  panel.hidden = !notes.length;
}

function drawRows(rows, omitted) {
  validation(omitted);
  const frag = document.createDocumentFragment();
  for (const r of rows) {
    const tr = element("tr", r.status);
    const who = element("td"),
      content = element("td");
    const name = element("b", "", r.name),
      phone = element("small", "phone", "+" + r.phone);
    phone.dir = "ltr";
    name.dir = "auto";
    who.append(name, phone);
    const body = element("div", "body", r.message || "");
    body.dir = "auto";
    content.append(body);
    if (r.reason) content.append(element("small", "", t(r.reason)));
    if (r.attachment && run) {
      const entry = files.get(r.attachment);
      const tag = element(entry ? "button" : "span", "tag");
      tag.append(icon("paper"), element("span", "", r.attachment));
      if (entry) tag.onclick = () => view(entry);
      content.append(tag);
    }
    if (!run && files.size) {
      const select = element("select", "fileChoice");
      select.setAttribute("aria-label", t("fileFor", { name: r.name }));
      select.add(new Option(t("none"), ""));
      for (const name of files.keys()) select.add(new Option(name, name));
      select.value = assignments[r.row] ?? $("defaultFile").value;
      select.onchange = () => {
        assignments[r.row] = select.value;
        update();
      };
      content.append(select);
    }
    tr.append(who, content, element("td", "", t(r.status)));
    frag.append(tr);
  }
  $("rows").replaceChildren(frag);
  $("summary").textContent = t("unique", { n: rows.length });
}
function settings() {
  if (page === "self")
    return { mode: "self", message: $("ownText").value, defaultFile: own?.name || "" };
  return {
    mode,
    records: parsed,
    message: $("message").value,
    defaultFile: $("defaultFile").value,
    attachments: { ...assignments },
  };
}
function update() {
  if (page !== "batch" || run) return;
  preview = [];
  notice(sheetError);
  if (!parsed) drawRows([]);
  else {
    const { recipients, omitted } = validated;
    try {
      if (!recipients.length) throw new Problem("noneEligible");
      const result = plan(settings(), files, undefined, validated);
      preview = result.rows;
      drawRows(preview, omitted);
    } catch (error) {
      // Keep the validated contacts visible while the message is still blank.
      drawRows(
        recipients.map((r) => ({ ...r, status: "Valid" })),
        omitted,
      );
      if (error.message !== "emptyMessage" || files.size || $("message").value.trim()) notice(error);
    }
  }
  $("review").disabled = loading || !preview.length;
}

async function upload(workbook, media, exampleSheet = false) {
  const current = ++sequence;
  loading = true;
  $("review").disabled = true;
  notice();
  try {
    const next = workbook ? new Map() : new Map(files);
    for (const file of media) {
      const entry = await describe(file);
      if (next.has(entry.name)) throw new Problem("fileNames");
      next.set(entry.name, entry);
    }
    if (next.size > 50 || [...next.values()].reduce((n, x) => n + x.file.size, 0) > 25000000)
      throw new Problem("fileLimit");
    const rows = workbook ? await readSheet(workbook) : parsed;
    const checked = workbook ? contacts(rows) : validated;
    if (current !== sequence) return;
    if (workbook) {
      source = workbook;
      parsed = rows;
      validated = checked;
      sheetError = null;
      example = exampleSheet;
      customText = false;
      $("message").value = example ? t("sample") : "";
      $("defaultFile").value = "";
      assignments = example ? { 3: "poster.png", 4: "schedule.txt" } : {};
    }
    files.clear();
    for (const [key, x] of next) files.set(key, x);
    drawFiles();
    if (!workbook && files.size === 1) $("defaultFile").value = files.keys().next().value;
    loading = false;
    update();
  } catch (error) {
    if (current !== sequence) return;
    loading = false;
    if (workbook) {
      parsed = null;
      validated = null;
      example = false;
      source = workbook;
      sheetError = error;
      files.clear();
      assignments = {};
      $("message").value = "";
      drawFiles();
    }
    update();
    notice(error);
  }
}
async function loadExample() {
  const current = ++sequence;
  loading = true;
  $("review").disabled = true;
  try {
    const [book, ...media] = await Promise.all(
      [templateName(), "poster.png", "schedule.txt"].map(async (name) => {
        const response = await fetch("/" + name);
        if (!response.ok) throw new Problem("exampleError");
        return new File([await response.blob()], name);
      }),
    );
    if (sequence !== current || run) return;
    chooseMode("test");
    await upload(book, media, true);
  } catch {
    if (sequence !== current) return;
    loading = false;
    update();
    notice("exampleError");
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

$("message").oninput = () => {
  customText = true;
  update();
};
$("defaultFile").onchange = () => {
  assignments = {};
  update();
};
$("insert").onclick = () => {
  const box = $("message");
  box.setRangeText(
    language === "ar" ? "{{الاسم}}" : "{{name}}",
    box.selectionStart,
    box.selectionEnd,
    "end",
  );
  box.focus();
  customText = true;
  update();
};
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
    "language",
  ])
    $(id).disabled = value;
  document.querySelectorAll(".fileChoice").forEach((el) => (el.disabled = value));
  if (!value) {
    $("review").disabled = loading || !preview.length;
    $("ownGo").disabled = !$("ownText").value.trim() && !own;
  }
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
      pending = await sendRequest("preview", {
        ...data,
        files: await Promise.all(selected.map(encode)),
      });
    }
    const test = pending.mode === "test";

    const rows = pending.rows;
    $("confirm").reset();
    notice("", "confirmError");
    $("verifyTitle").textContent = t(
      test ? "verifyTest" : page === "self" ? "verifySelf" : "verifyBatch",
    );
    $("description").textContent = test
      ? t("noSends")
      : t("reviewCount", { phone: link.phone, count: rows.length });
    $("recap").replaceChildren();
    for (const r of rows) {
      const block = element("div", "recapItem");
      const number = element("bdi", "phone", "+" + r.phone);
      number.dir = "ltr";
      if (r.name) block.append(element("bdi", "", r.name), " · ");
      block.append(number);
      for (const text of [r.message, r.attachment].filter(Boolean)) {
        const line = element("div", "", text);
        line.dir = "auto";
        block.append(line);
      }
      $("recap").append(block);
    }
    $("attestation").textContent = t(test ? "testCheck" : page === "self" ? "selfCheck" : "liveCheck");
    $("digits").textContent = pending.code;
    $("start").textContent = t(test ? "startTest" : page === "self" ? "startSelf" : "startLive");
    $("verify").showModal();
    $("recap").scrollTop = 0;
  } catch (error) {
    notice(error);
  } finally {
    lock(false);
  }
}
$("review").onclick = $("ownGo").onclick = review;
function showRun(data, force = false) {
  const changed = force || !run || run.rows.some((r, i) => r.status !== data.rows[i]?.status);
  run = data;
  profileUI();
  lock(true);
  $("language").disabled = false;
  $("result").hidden = false;
  document.querySelector(".sendActions").hidden = $("batchActions").hidden = true;
  const running = data.state === "Running",
    test = data.mode === "test";
  const count = data.rows.filter((r) => ["Sent", "Simulated"].includes(r.status)).length;
  const skipped = data.rows.filter((r) => r.status === "Skipped").length;
  const total = data.rows.length;
  $("stop").hidden = !running;
  $("stop").disabled = !!data.stopping;
  $("report").hidden = $("again").hidden = running;
  $("runTitle").textContent =
    t(test ? "test" : page === "self" ? "runMessage" : "runBatch") + " · " + t(data.state);
  const detail = [t(test ? "simCount" : "sentCount", { count, total })];
  if (skipped) detail.push(t("skippedCount", { n: skipped }));
  if (running && data.wait > 0 && count + skipped < total)
    detail.push(t("next", { n: Math.ceil(data.wait / 1000) }));
  else detail.push(t(test ? "noSent" : "checkDelivery"));
  $("runDetail").textContent = detail.join(" ");
  if (page === "batch" && changed) drawRows(data.rows, data.omitted);
  if (data.state === "Failed") notice(data.rows.find((r) => r.status === "Failed").reason);
}
async function track(id, test, cancel = false) {
  const active = ++tracking;
  clearTimeout(refresh);
  try {
    const data = test
      ? simulation.status(id, cancel)
      : await sendRequest(cancel ? "stop" : "status", { id });
    if (active !== tracking) return;
    showRun(data);
    if (data.state === "Running") refresh = setTimeout(() => track(id, test), 800);
  } catch {
    if (active !== tracking) return;
    notice("lost");
    $("result").hidden = $("again").hidden = false;
    $("report").hidden = $("stop").hidden = true;
    $("runTitle").textContent = t("unknown");
  }
}
$("confirm").onsubmit = async (e) => {
  e.preventDefault();
  $("start").disabled = true;
  const { id, mode: kind } = pending;
  try {
    const request = {
      id,
      mode: kind,
      verified: $("verified").checked,
      code: digits($("code").value.trim()),
    };
    const test = kind === "test";
    const result = test ? simulation.confirm(request) : await sendRequest("confirm", request);
    if (!test) sessionStorage.liveBatch = JSON.stringify({ id, kind });
    $("verify").close();
    showRun(result);
    track(id, test);
  } catch (e) {
    notice(e, "confirmError");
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
  profileUI();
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
    omitted: run.omitted,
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

function languageUI() {
  profileUI();
  document.documentElement.lang = language;
  document.documentElement.dir = language === "ar" ? "rtl" : "ltr";
  document.title = t("brand");
  $("language").lang = language === "ar" ? "en" : "ar";
  document.querySelectorAll("[data-i18n]").forEach((el) => (el.textContent = t(el.dataset.i18n)));
  for (const [field, attribute] of [
    ["label", "aria-label"],
    ["alt", "alt"],
    ["placeholder", "placeholder"],
  ]) {
    document
      .querySelectorAll("[data-" + field + "]")
      .forEach((el) => el.setAttribute(attribute, t(el.dataset[field])));
  }
  $("download").href = "/" + templateName();
  if (!customOwn) $("ownText").value = t("ownExample");
  if (example && !customText && !run) $("message").value = t("sample");
  connectionUI();
  compose();
  drawFiles();
  if (run) showRun(run, true);
  else update();
}
$("language").onclick = () => {
  language = language === "ar" ? "en" : "ar";
  sessionStorage.language = localStorage.language = language;
  languageUI();
};
languageUI();
if (hosted) {
  try {
    const info = await request("me");
    username = info.username;
    if (!username) {
      sessionStorage.removeItem("linking");
      sessionStorage.removeItem("liveBatch");
    }
    profileUI();
    setInterval(profileUI, 30000);
  } catch (err) {
    notice(err);
  }
}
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
