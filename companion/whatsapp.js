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

function createClient() {
  const executablePath = [
    process.env.CHROME_PATH,
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    (process.env.PROGRAMFILES || "C:\\Program Files") + "\\Google\\Chrome\\Application\\chrome.exe",
  ].find((path) => path && existsSync(path));
  if (!executablePath)
    throw new Problem("Install Google Chrome or set CHROME_PATH before starting the helper.");
  return new WA.Client({
    authStrategy: new WA.NoAuth(),
    webVersionCache: { type: "none" },
    puppeteer: { executablePath, headless: true, handleSIGINT: false, handleSIGTERM: false },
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

export class Link {
  constructor(create = createClient) {
    this.create = create;
    this.state = "offline";
  }

  info() {
    return { state: this.state, phone: this.phone, qr: this.qr, error: this.error };
  }
  async disconnect() {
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
    this.error = this.qr = null;
    this.state = "opening";
    let revision = 0;
    const fail = (detail) => {
      if (this.client !== client) return;
      this.client = this.phone = this.qr = this.id = null;
      this.error = detail;
      this.state = "error";
      void close(client, false);
    };
    client.on("qr", async (code) => {
      if (this.client !== client || !["opening", "scan"].includes(this.state)) return;
      const version = ++revision;
      try {
        const qr = await QRCode.toDataURL(code, { width: 320, margin: 4, errorCorrectionLevel: "M" });
        if (this.client === client && revision === version) {
          this.qr = qr;
          this.state = "scan";
        }
      } catch {
        fail("QR generation failed. Try linking again.");
      }
    });
    client.on("authenticated", () => {
      if (this.client !== client) return;
      revision++;
      this.qr = null;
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
      if (!wid?._serialized || !/^[1-9][0-9]{6,14}$/.test(phone))
        return fail(
          "Could not identify your own number. Unlink this device on your phone and try again.",
        );
      this.phone = phone;
      this.state = "ready";
    });
    client.on("auth_failure", () => fail("Pairing failed. Try scanning a fresh code."));
    client.on("disconnected", () => fail("WhatsApp Web disconnected. Link your phone again."));
    client
      .initialize()
      .then(() => {
        if (this.client !== client) void close(client, false);
      })
      .catch(() => fail("WhatsApp Web could not start. Check Chrome and your internet connection."));
  }
  async resolve(row, linkId) {
    const current = this.client;
    if (this.state !== "ready" || this.id !== linkId)
      throw new Problem("The linked account changed. Review again.");
    const dest =
      row.phone === this.phone
        ? current.info.wid
        : await bounded(
            current.getNumberId(row.phone),
            30000,
            "WhatsApp timed out while checking the recipient.",
          );
    if (!dest?._serialized) throw new Problem("This number could not be found on WhatsApp.");
    return dest._serialized;
  }
  async send(row, destination, file, linkId) {
    if (this.state !== "ready" || this.id !== linkId)
      throw new Problem("WhatsApp disconnected. Check your phone.");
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
      "Send timed out. Check the chat before retrying.",
    );
    if (!result?.id?._serialized) throw new Problem("Send unconfirmed. Check the chat before retrying.");
    return result.id._serialized;
  }
}
