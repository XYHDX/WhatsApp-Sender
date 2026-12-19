// Runs in a disposable Vercel Sandbox. No deployment secrets are copied here.
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync, mkdirSync, symlinkSync, copyFileSync } from "node:fs";
const marker = "/tmp/sender-failure";
let step = "dependencies";
try {
  const revision = createHash("sha256")
    .update(readFileSync("package-lock.json"))
    .digest("hex")
    .slice(0, 16);
  const cache = "/data/deps-" + revision;
  process.umask(0o077);
  if (!existsSync(cache + "/installed")) {
    mkdirSync(cache, { recursive: true });
    for (const name of ["package.json", "package-lock.json"]) copyFileSync(name, cache + "/" + name);
    const installation = spawnSync(
      "npm",
      ["ci", "--ignore-scripts", "--no-fund", "--omit=optional", "--no-audit", "--fetch-retries=2"],
      { cwd: cache, timeout: 130000, stdio: "ignore" },
    );
    if (installation.status !== 0) throw Error("npm");
    writeFileSync(cache + "/installed", "ok");
  }
  symlinkSync(cache + "/node_modules", "node_modules", "dir");
  step = "browser";
  const { default: chromium, inflate, setupLambdaEnvironment } = await import("@sparticuz/chromium");
  setupLambdaEnvironment("/tmp/al2023/lib");
  await inflate("node_modules/@sparticuz/chromium/bin/al2023.tar.br");
  process.env.CHROME_PATH = await chromium.executablePath();
  process.env.SENDER_CLOUD = "1";
  // Verify the binary and its shared libraries before accepting logins.
  const check = spawnSync(process.env.CHROME_PATH, ["--version"], { timeout: 15000, encoding: "utf8" });
  if (check.status !== 0) {
    const lib = check.stderr?.match(/(lib[a-z0-9.+_-]+\.so[.0-9]*)/i)?.[1];
    step = lib ? "browser-" + lib : "browser-launch";
    throw Error("browser");
  }
  step = "database";
  const { start } = await import("./worker.js");
  await start();
} catch {
  writeFileSync(marker, step);
  process.exitCode = 1;
}
