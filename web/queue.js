import { Problem, plan } from "./plan.js";
export const SPACING = 10000;
const now = () => performance.now();
const code = () => String(crypto.getRandomValues(new Uint32Array(1))[0] % 1000000).padStart(6, "0");

export class Queue {
  constructor(link = null, clock = now) {
    this.link = link;
    this.clock = clock;
    this.next = 0;
  }
  get running() {
    return this.batch?.state === "Running";
  }
  expire() {
    if (!this.running && this.clock() >= this.expires) this.batch = this.files = null;
  }
  preview(input, files) {
    if (this.running) throw new Problem("Stop the active batch first.");
    if (input.mode !== "test" && this.link?.state !== "ready")
      throw new Problem("Link your phone before sending.");
    const rows = plan(input, files, this.link?.phone);
    this.batch = { id: crypto.randomUUID(), mode: input.mode, code: code(), state: "Preview", rows };
    this.files = files;
    this.linkId = this.link?.id;
    this.expires = this.clock() + 900000;
    return this.snapshot();
  }
  snapshot() {
    return {
      ...this.batch,
      rows: this.batch.rows.map((r) => ({ ...r })),
      wait: Math.max(0, this.next - this.clock()),
    };
  }
  check(id) {
    this.expire();
    if (!this.batch || id !== this.batch.id)
      throw new Problem("This preview has changed or expired. Review it again.");
  }
  confirm({ id, mode, code, verified }) {
    this.check(id);
    const b = this.batch;
    if (b.state !== "Preview" || mode !== b.mode)
      throw new Problem("Already confirmed or replaced. Prepare a new preview.");
    if (verified !== true || b.code !== code)
      throw new Problem("Check the six digits and tick the confirmation box.");
    if (mode !== "test" && (this.link?.state !== "ready" || this.link.id !== this.linkId))
      throw new Problem("The linked account changed. Review again.");
    const rows = b.rows.filter((r) => r.status === "Ready");
    if (!rows.length) throw new Problem("No eligible recipients.");
    delete b.code;
    b.state = "Running";
    b.stopping = false;
    this.task = this.run(rows);
    return this.snapshot();
  }
  status(id, cancel = false) {
    this.check(id);
    if (cancel && this.running) {
      this.batch.stopping = true;
      this.wake?.();
    }
    return this.snapshot();
  }
  async run(rows) {
    const b = this.batch;
    let current;
    try {
      for (const row of rows) {
        if (b.stopping) break;
        current = row;
        const live = b.mode !== "test";
        const target = live ? await this.link.resolve(row, this.linkId) : null;
        while (!b.stopping && this.next > this.clock()) {
          row.status = "Waiting";
          await new Promise((resolve) => {
            const t = setTimeout(resolve, Math.max(1, this.next - this.clock()));
            this.wake = () => {
              clearTimeout(t);
              resolve();
            };
          });
          this.wake = null;
        }
        if (b.stopping) break;
        row.started = new Date().toISOString();
        this.next = this.clock() + SPACING;
        if (live) {
          row.status = "Sending";
          row.messageId = await this.link.send(row, target, this.files.get(row.attachment), this.linkId);
          row.status = "Sent";
        } else row.status = "Simulated";
      }
      b.state =
        b.stopping && rows.some((r) => ["Ready", "Waiting"].includes(r.status)) ? "Stopped" : "Complete";
    } catch (error) {
      current.status = "Failed";
      current.reason =
        error instanceof Problem ? error.message : "Send unconfirmed. Check WhatsApp before retrying.";
      b.state = "Failed";
    } finally {
      for (const r of rows) if (["Ready", "Waiting"].includes(r.status)) r.status = "Stopped";
      this.expires = this.clock() + 3600000;
      this.files = null;
    }
  }
}
