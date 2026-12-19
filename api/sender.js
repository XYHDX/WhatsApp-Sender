import { createHash } from "node:crypto";
import { Drive, Sandbox } from "@vercel/sandbox";
import { readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";

const lifetime = 44 * 60 * 1000;
const appOrigin = "https://whatsapp-sender-eight-sand.vercel.app";
const actions = new Set([
  "me",
  "signup",
  "signin",
  "logout",
  "deleteAccount",
  "link",
  "connection",
  "unlink",
  "chunk",
  "preview",
  "confirm",
  "status",
  "stop",
]);
let pending, active;
class Setup extends Error {
  constructor(stage) {
    super(stage);
    this.stage = stage;
  }
}

async function waitForServer(box) {
  for (let n = 0; n < 95; n++) {
    const key = await box.readFileToBuffer({ path: "/tmp/sender-key" });
    if (key && /^[a-f0-9]{64}$/.test(key.toString())) {
      return {
        url: box.domain(8080),
        key: key.toString(),
        expires: box.createdAt.getTime() + lifetime - 12000,
      };
    }
    const failure = await box.readFileToBuffer({ path: "/tmp/sender-failure" });
    if (failure) {
      const stage = failure.toString();
      throw new Setup(/^[a-z0-9_.+-]{1,45}$/i.test(stage) ? stage : "launch");
    }
    await delay(1400);
  }
  throw new Setup("timeout");
}

async function connectWorker() {
  let stage = "storage";
  let created;
  try {
    // A Drive permits only one writable mount. All users on the deployment
    // therefore share one running queue and one rate limiter.
    const drive = await Drive.getOrCreate({ name: "whatsapp-sender-accounts", region: "iad1" });
    const bundle = readFileSync(process.cwd() + "/cloud/payload.json", "utf8");
    const release = createHash("sha256").update(bundle).digest("hex");
    const existing = drive.currentSandboxName;
    stage = "sandbox";
    if (existing) {
      const box = await Sandbox.get({ name: existing });
      const running = await waitForServer(box);
      const info = await fetch(running.url + "/worker-info", {
        method: "POST",
        headers: { "content-type": "application/json", "x-sender-bridge": running.key },
        body: '{"version":2}',
        redirect: "error",
        signal: AbortSignal.timeout(12000),
      });
      const version = await info.json();
      // Keep active sessions on their original version until they finish.
      if (version.release === release || version.idle !== true) return running;
      await box.stop();
    }
    try {
      created = await Sandbox.create({
        persistent: false,
        image: "vercel/sandbox/node:24",
        region: "iad1",
        resources: { vcpus: 2 },
        timeout: lifetime,
        ports: [8080],
        mounts: { "/data": drive },
      });
    } catch (error) {
      // Another cold start may have acquired the single writer first.
      await delay(1500);
      const current = await Drive.get({ name: drive.name });
      if (!current.currentSandboxName) throw error;
      return await waitForServer(await Sandbox.get({ name: current.currentSandboxName }));
    }
    stage = "bundle";
    const sources = JSON.parse(bundle);
    await created.writeFiles(
      Object.entries(sources).map(([path, content]) => ({ path, content: Buffer.from(content) })),
    );
    stage = "mount";
    const permissions = await created.runCommand({
      cmd: "chown",
      args: ["--reference=.", "/data"],
      sudo: true,
    });
    if (permissions.exitCode !== 0) throw new Setup(stage);
    // Use the image's own NSS and SQLite libraries, including NSS modules
    // that Chromium loads only when it first navigates to an HTTPS page.
    stage = "browser-libraries";
    const libraries = await created.runCommand({
      cmd: "sh",
      args: [
        "-ec",
        "dpkg -s libnss3 >/dev/null 2>&1 || (apt-get -qq update && apt-get -qq install -y --no-install-recommends libnss3 libexpat1)",
      ],
      env: { DEBIAN_FRONTEND: "noninteractive" },
      sudo: true,
    });
    if (libraries.exitCode !== 0) throw new Setup(stage);
    stage = "launch";
    await created.runCommand({
      cmd: "node",
      args: ["cloud/launch.js"],
      env: {
        SENDER_RELEASE: release,
        SENDER_DEADLINE: String(created.createdAt.getTime() + lifetime - 12000),
      },
      detached: true,
    });
    return await waitForServer(created);
  } catch (err) {
    if (created) await created.stop().catch(() => {});
    const code = err?.status ?? err?.response?.status;
    const where = err instanceof Setup ? err.stage : stage;
    // Do not log tokens, request contents or QR codes.
    console.warn("Sender startup", where, typeof code === "number" ? code : err?.name);
    throw new Setup(where + (typeof code === "number" ? "-" + code : ""));
  }
}
async function worker() {
  if (active && Date.now() < active.expires) return active;
  pending ??= connectWorker()
    .then((result) => (active = result))
    .finally(() => {
      pending = null;
    });
  return pending;
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  const answer = (status, data) => res.status(status).json({ version: 2, ...data });
  const action = req.headers["x-sender-action"];
  const tab = req.headers["x-sender-session"];
  if (
    process.env.VERCEL_ENV !== "production" ||
    req.method !== "POST" ||
    req.headers.origin !== appOrigin ||
    req.headers.host !== new URL(appOrigin).host ||
    req.headers["content-type"] !== "application/json" ||
    !actions.has(action) ||
    !/^[0-9a-f-]{36}$/.test(tab || "")
  )
    return answer(403, { error: "unsupported" });
  const cookie =
    (req.headers.cookie || "").split(/;\s*/).find((s) => /^__Host-sender=[0-9a-f]{64}$/.test(s)) || "";
  if (!cookie && action === "me") return answer(200, { username: null });
  if (!cookie && !["signin", "signup"].includes(action)) return answer(401, { error: "loginNeeded" });
  const body = JSON.stringify(req.body);
  const limit = action === "preview" || action === "chunk" ? 3800000 : 4096;
  if (!body || Buffer.byteLength(body) > limit || req.body?.version !== 2)
    return answer(400, { error: "requestSize" });
  try {
    const bridge = await worker();
    const result = await fetch(bridge.url + "/" + action, {
      method: "POST",
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(40000),
      headers: {
        "content-type": "application/json",
        "x-sender-bridge": bridge.key,
        "x-sender-session": tab,
        cookie,
        "x-sender-ip": (
          req.headers["x-vercel-forwarded-for"] ||
          req.headers["x-forwarded-for"] ||
          "local"
        )
          .split(",")[0]
          .trim(),
      },
      body,
    });
    if (!result.headers.get("content-type")?.includes("application/json")) throw new Setup("route");
    const json = await result.json();
    if (json.version !== 2) throw new Setup("response");
    const session = result.headers.get("set-cookie");
    if (session && session.startsWith("__Host-sender=")) res.setHeader("Set-Cookie", session);
    return answer(result.status, json);
  } catch (error) {
    active = null;
    // Never retry a request that could already have produced a send.
    return answer(503, {
      error: action === "confirm" ? "unconfirmed" : "cloudUnavailable",
      stage: error instanceof Setup ? error.stage : "network",
    });
  }
}
