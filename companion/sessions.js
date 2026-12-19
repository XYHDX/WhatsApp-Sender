import { Problem, checkFile } from "../web/plan.js";
import { Dispatcher, Queue, SPACING } from "../web/queue.js";
function readFiles(entries = []) {
  if (!Array.isArray(entries) || entries.length > 50) throw new Problem("fileLimit");
  const files = new Map();
  let bytes = 0;
  for (const { name, data } of entries) {
    if (typeof name !== "string" || typeof data !== "string" || files.has(name))
      throw new Problem("fileNames");
    const buf = Buffer.from(data, "base64");
    bytes += buf.length;
    if (bytes > 25000000) throw new Problem("fileLimit");
    const mime = checkFile(name, buf.length, buf);
    files.set(name, { mime, name, data: buf.toString("base64") });
  }
  return files;
}

export const validTab = (key) =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(key || "");

export function createSessions(
  createLink,
  dispatcher = new Dispatcher(undefined, SPACING),
  deadline = Infinity,
) {
  const sessions = new Map();
  // Each active batch competes for the same 10-second slots. Count the
  // remaining rows again at confirmation so a second user cannot reserve
  // slots already needed by the first batch.
  function checkRemaining(rows) {
    let total = rows.length;
    for (const { queue } of sessions.values()) {
      if (queue.running) {
        total += queue.batch.rows.filter((r) =>
          ["Ready", "Checking", "Waiting", "Sending"].includes(r.status),
        ).length;
      }
    }
    if (Date.now() + total * SPACING + 30000 >= deadline) throw new Problem("batchTime");
  }
  async function release(key) {
    const session = sessions.get(key);
    if (!session) return;
    sessions.delete(key);
    const { link, queue } = session;
    if (queue.running) queue.status(queue.batch.id, true);
    await link.disconnect();
    queue.files = queue.batch = null;
  }

  async function handle(owner, tab, action, body) {
    if (!validTab(tab)) throw new Problem("unsupported");
    const key = owner + "#" + tab;
    if (action === "link" && !sessions.has(key)) {
      if (sessions.size >= 8) throw new Problem("sessionLimit");
      if (Date.now() + 90000 >= deadline) throw new Problem("renewSoon");
      const link = createLink();
      sessions.set(key, { owner, link, queue: new Queue(link, dispatcher) });
    }
    const session = sessions.get(key);
    if (!session) throw new Problem("linkFirst");
    session.lastSeen = Date.now();
    const { link, queue } = session;
    switch (action) {
      case "link":
        if (queue.running && link.state !== "ready") throw new Problem("activeBatch");
        link.connect();
        return link.info();
      case "connection":
        return link.info();
      case "unlink":
        if (queue.running) throw new Problem("activeBatch");
        await release(key);
        return { state: "offline" };
      case "chunk": {
        if (queue.running) throw new Problem("activeBatch");
        const { upload, index, data } = body;
        if (
          !validTab(upload) ||
          !Number.isInteger(index) ||
          index < 0 ||
          index > 30 ||
          typeof data !== "string" ||
          data.length > 1600000
        )
          throw new Problem("requestSize");
        if (index === 0) session.upload = { id: upload, parts: [], size: 0 };
        const pending = session.upload;
        if (
          !pending ||
          pending.id !== upload ||
          pending.parts.length !== index ||
          (pending.size += Buffer.byteLength(data)) > 41500000
        )
          throw new Problem("requestSize");
        pending.parts.push(data);
        pending.at = Date.now();
        return { received: index };
      }
      case "preview": {
        if (body.upload) {
          const pending = session.upload;
          session.upload = null;
          if (!pending || pending.id !== body.upload || pending.parts.length !== body.parts)
            throw new Problem("requestSize");
          body = JSON.parse(pending.parts.join(""));
        }
        if (!["live", "self"].includes(body.mode)) throw new Problem("mode");
        const result = queue.preview(body, readFiles(body.files));
        checkRemaining(result.rows);
        return result;
      }
      case "confirm":
        if (queue.batch?.state === "Preview") checkRemaining(queue.batch.rows);
        return queue.confirm(body);
      case "status":
      case "stop":
        return queue.status(body.id, action === "stop");
      default:
        throw new Problem("unsupported");
    }
  }
  const timer = setInterval(() => {
    for (const [key, session] of sessions) {
      const { link, queue, lastSeen } = session;
      queue.expire();
      if (session.upload && Date.now() - session.upload.at > 120000) session.upload = null;
      if (!queue.running && Date.now() - lastSeen > (link.state === "ready" ? 900000 : 180000))
        void release(key);
    }
  }, 30000);
  timer.unref();
  const drop = (owner) =>
    Promise.all(
      [...sessions].filter(([, s]) => !owner || s.owner === owner).map(([key]) => release(key)),
    );
  return {
    handle,
    get idle() {
      return sessions.size === 0;
    },
    drop,
    close: () => {
      clearInterval(timer);
      return drop();
    },
  };
}
