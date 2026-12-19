import { Problem, digits, plan } from "./plan.js";
export const SPACING = 10000;
const now = () => performance.now();
const code = () => String(crypto.getRandomValues(new Uint32Array(1))[0] % 1000000).padStart(6, "0");

// A single FIFO for all live sessions on a helper. No new slot while a
// previous send is in flight. Even an ambiguous failure uses its cooldown.
export class Dispatcher {
  constructor(clock = now, initialDelay = 0) {
    this.clock = clock;
    this.next = clock() + initialDelay;
    this.tail = Promise.resolve();
    this.accounts = new Set();
  }
  get wait() {
    return Math.max(0, this.next - this.clock());
  }
  schedule(action, signal) {
    let cancel;
    const cancelled = new Promise((resolve) => {
      cancel = () => resolve();
    });
    signal.addEventListener("abort", cancel, { once: true });
    const job = this.tail.then(async () => {
      while (!signal.aborted && this.wait > 0) {
        let timer;
        await Promise.race([
          cancelled,
          new Promise((resolve) => {
            timer = setTimeout(resolve, Math.ceil(this.wait));
          }),
        ]);
        clearTimeout(timer);
      }
      if (signal.aborted) return;
      // A stop can interrupt a wait but must never detach an active send.
      signal.removeEventListener("abort", cancel);
      try {
        await action();
      } finally {
        this.next = this.clock() + SPACING;
      }
    });
    this.tail = job.catch(() => {});
    return Promise.race([job, cancelled]);
  }
}

export class Queue {
  constructor(link = null, dispatcher = new Dispatcher()) {
    this.link = link;
    this.dispatcher = dispatcher;
    this.clock = dispatcher.clock;
  }
  get running() {
    return this.batch?.state === "Running";
  }
  expire() {
    if (!this.running && this.clock() >= this.expires) this.batch = this.files = null;
  }
  preview(input, files) {
    if (this.running) throw new Problem("activeBatch");
    if (input.mode !== "test" && this.link?.state !== "ready") throw new Problem("linkFirst");
    const { rows, omitted } = plan(input, files, this.link?.phone);
    if (!rows.length) throw new Problem("noneEligible");
    this.batch = {
      id: crypto.randomUUID(),
      mode: input.mode,
      code: code(),
      state: "Preview",
      rows,
      omitted,
    };
    this.files = files;
    this.linkId = this.link?.id;
    this.expires = this.clock() + 900000;
    return this.snapshot();
  }
  snapshot() {
    return {
      ...this.batch,
      rows: this.batch.rows.map((r) => ({ ...r })),
      wait: this.dispatcher.wait,
    };
  }
  check(id) {
    this.expire();
    if (!this.batch || id !== this.batch.id) throw new Problem("expired");
  }
  confirm({ id, mode, code, verified }) {
    this.check(id);
    const b = this.batch;
    if (b.state !== "Preview" || mode !== b.mode) throw new Problem("usedCode");
    if (verified !== true || typeof code !== "string" || b.code !== digits(code))
      throw new Problem("checkCode");
    if (mode !== "test" && (this.link?.state !== "ready" || this.link.id !== this.linkId))
      throw new Problem("accountChanged");
    const account = mode === "test" ? null : this.link.phone;
    if (account && this.dispatcher.accounts.has(account)) throw new Problem("busyAccount");
    if (account) this.dispatcher.accounts.add(account);
    delete b.code;
    b.state = "Running";
    b.stopping = false;
    this.controller = new AbortController();
    this.task = this.run(b, account);
    return this.snapshot();
  }
  status(id, cancel = false) {
    this.check(id);
    if (cancel && this.running) {
      this.batch.stopping = true;
      this.controller.abort();
    }
    return this.snapshot();
  }
  async run(b, account) {
    const targets = new Set();
    let current;
    try {
      for (const row of b.rows) {
        if (b.stopping) break;
        current = row;
        row.status = "Waiting";
        await this.dispatcher.schedule(async () => {
          if (b.mode !== "test") {
            row.status = "Checking";
            const target = await this.link.resolve(row, this.linkId);
            if (b.stopping) return;
            if (!target || targets.has(target)) {
              row.status = "Skipped";
              row.reason = target ? "sameChat" : "unregistered";
              return;
            }
            targets.add(target);
            row.started = new Date().toISOString();
            row.status = "Sending";
            row.messageId = await this.link.send(
              row,
              target,
              this.files.get(row.attachment),
              this.linkId,
            );
            row.status = "Sent";
          } else {
            row.started = new Date().toISOString();
            row.status = "Simulated";
          }
        }, this.controller.signal);
      }
      b.state = b.stopping && b.rows.some(unfinished) ? "Stopped" : "Complete";
    } catch (error) {
      current.status = "Failed";
      current.reason = error instanceof Problem ? error.message : "unconfirmed";
      b.state = "Failed";
    } finally {
      if (account) this.dispatcher.accounts.delete(account);
      for (const r of b.rows) if (unfinished(r)) r.status = "Stopped";
      this.expires = this.clock() + 3600000;
      this.files = null;
    }
  }
}
const unfinished = (r) => ["Ready", "Waiting", "Checking"].includes(r.status);
