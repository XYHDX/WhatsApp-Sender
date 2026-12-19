import { existsSync } from "node:fs";
import { randomUUID } from "node:crypto";
import WA from "whatsapp-web.js";
import QRCode from "qrcode";
import { Problem } from "../web/plan.js";

async function bounded(action, ms, detail) {
  let timer;
  try {
    return await Promise.race([
      action,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Problem(detail)), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

class BrowserAuth extends WA.NoAuth {
  async afterBrowserInitialized() {
    const browser = this.client.pupBrowser;
    const child = browser.process();
    const events = (this.client.health = new Set());
    this.client.pupPage.once("error", () => events.add("pageError"));
    browser.once("disconnected", () => events.add("disconnected"));
    child?.once("exit", (code, signal) => events.add("exit-" + (signal || code)));
    child?.stderr?.on("data", (buffer) => {
      const msg = buffer.toString();
      for (const code of [
        "FATAL",
        "SIGSEGV",
        "SIGILL",
        "SIGTRAP",
        "signal 11",
        "Check failed",
        "fontconfig",
        "zygote",
        "gpu_process",
        "ssl_client",
        "nss_util",
        "Permission denied",
        "loading shared libraries",
        "out of memory",
        "Failed to move to new namespace",
        "unsupported",
        "Received signal",
        "crashpad",
        "cannot open",
        "not found",
        "failed to start",
        "thread_create",
        "symbol lookup",
        "bus error",
      ]) {
        if (msg.toLowerCase().includes(code.toLowerCase())) events.add(code);
      }
      const fatal = msg.match(/FATAL:[^\]\n]*?([\w-]+\.cc)[:(](\d+)/);
      if (fatal) events.add(fatal[1] + ":" + fatal[2]);
    });
  }
}

function createClient() {
  const executablePath = [
    process.env.CHROME_PATH,
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    (process.env.PROGRAMFILES || "C:\\Program Files") + "\\Google\\Chrome\\Application\\chrome.exe",
  ].find((path) => path && existsSync(path));
  if (!executablePath) throw new Problem("needChrome");
  return new WA.Client({
    authStrategy: new BrowserAuth(),
    webVersionCache: { type: "none" },
    puppeteer: {
      executablePath,
      headless: true,
      handleSIGINT: false,
      handleSIGTERM: false,
      ...(process.env.SENDER_CLOUD === "1"
        ? {
            headless: "shell",
            args: [
              "--no-sandbox",
              "--no-zygote",
              "--disable-dev-shm-usage",
              "--in-process-gpu",
              "--disable-gpu",
              "--disable-webgl",
              "--disable-software-rasterizer",
              "--disable-features=AudioServiceOutOfProcess",
            ],
          }
        : {}),
    },
    qrMaxRetries: 6,
    authTimeoutMs: 90000,
  });
}

async function close(client, logout) {
  if (!client) return;
  if (logout) {
    let timeout;
    try {
      await Promise.race([
        client.logout(),
        new Promise((resolve) => {
          timeout = setTimeout(resolve, 8000);
        }),
      ]);
    } catch {
    } finally {
      clearTimeout(timeout);
    }
  }
  await client.destroy().catch(() => {});
}

// Return a fixed diagnostic code only. Browser exceptions can include private content.
export function startupCode(error) {
  const text = String(error?.message || error);
  const network = text.match(/net::(ERR_[A-Z_]+)/)?.[1];
  if (network) return network;
  if (/loading shared libraries/.test(text)) return "library";
  if (/sandbox|zygote/i.test(text)) return "browserPermissions";
  if (/spawn.*ENOENT|executable.*not found/i.test(text)) return "executable";
  if (/launch|browser process/i.test(text)) return "browserLaunch";
  if (/auth timeout|timed out|timeout/i.test(text)) return "timeout";
  if (/protocol|target closed|session closed/i.test(text)) return "browserClosed";
  if (/require|module|not a function/i.test(text)) return "module";
  if (/EACCES|EPERM/.test(text)) return "permissions";
  return "initialization";
}
export class Link {
  constructor(create = createClient) {
    this.create = create;
    this.state = "offline";
  }

  info() {
    return { state: this.state, phone: this.phone, qr: this.qr, error: this.error, reason: this.reason };
  }
  async disconnect() {
    clearTimeout(this.openTimer);
    const client = this.client;
    const logout = ["ready", "sync"].includes(this.state);
    this.client = this.phone = this.qr = this.id = this.error = null;
    this.state = "offline";
    await close(client, logout);
  }
  connect() {
    if (this.client) return;
    const client = (this.client = this.create());
    this.id = randomUUID();
    this.error = this.qr = this.reason = null;
    this.state = "opening";
    let revision = 0;
    const fail = (detail) => {
      if (this.client !== client) return;
      this.client = this.phone = this.qr = this.id = null;
      clearTimeout(this.openTimer);
      this.error = detail;
      this.state = "error";
      void close(client, false);
    };
    // WhatsApp Web can hang during its initial navigation. Release the
    // temporary browser and let the user retry without affecting other tabs.
    this.openTimer = setTimeout(() => fail("startError"), 120000);
    this.openTimer.unref();
    client.on("qr", async (code) => {
      if (this.client !== client || !["opening", "scan"].includes(this.state)) return;
      const version = ++revision;
      try {
        const qr = await QRCode.toDataURL(code, { width: 320, margin: 4, errorCorrectionLevel: "M" });
        if (this.client === client && revision === version) {
          clearTimeout(this.openTimer);
          this.qr = qr;
          this.state = "scan";
        }
      } catch {
        fail("qrError");
      }
    });
    client.on("authenticated", () => {
      if (this.client !== client) return;
      revision++;
      this.qr = null;
      clearTimeout(this.openTimer);
      this.openTimer = setTimeout(() => fail("pairError"), 120000);
      this.openTimer.unref();
      this.state = "sync";
    });
    client.on("ready", async () => {
      if (this.client !== client) return;
      revision++;
      this.qr = null;
      const wid = client.info?.wid;
      let phone = wid?.user;
      if (wid?.server === "lid") {
        try {
          const [entry] = await client.getContactLidAndPhone([wid._serialized]);
          phone = entry?.pn?.split("@")[0];
        } catch {
          phone = null;
        }
      }
      if (this.client !== client) return;
      if (!wid?._serialized || !/^[1-9][0-9]{6,14}$/.test(phone)) return fail("identityError");
      clearTimeout(this.openTimer);
      this.phone = phone;
      this.state = "ready";
    });
    client.on("auth_failure", () => fail("pairError"));
    client.on("disconnected", () => fail("disconnected"));
    client
      .initialize()
      .then(() => {
        if (this.client !== client) void close(client, false);
      })
      .catch((error) => {
        if (this.client === client) {
          this.reason = [startupCode(error), ...(client.health || [])].join(" ");
          fail("startError");
        }
      });
  }
  async resolve(row, linkId) {
    const current = this.client;
    if (this.state !== "ready" || this.id !== linkId) throw new Problem("accountChanged");
    const dest =
      row.phone === this.phone
        ? current.info.wid
        : await bounded(current.getNumberId(row.phone), 30000, "checkTimeout");
    return dest?._serialized || null;
  }
  async send(row, destination, file, linkId) {
    if (this.state !== "ready" || this.id !== linkId) throw new Problem("disconnected");
    const options = { sendSeen: false, linkPreview: false, waitUntilMsgSent: true };
    let content = row.message;
    if (file) {
      content = new WA.MessageMedia(file.mime, file.data, file.name);
      options.sendMediaAsDocument = row.kind === "document";
      if (row.message) options.caption = row.message;
    }
    const result = await bounded(
      this.client.sendMessage(destination, content, options),
      90000,
      "sendTimeout",
    );
    if (!result?.id?._serialized) throw new Problem("unconfirmed");
    return result.id._serialized;
  }
}
