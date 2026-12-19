import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";

mkdirSync("dist", { recursive: true });
for (const name of [
  "index.html",
  "style.css",
  "mark.svg",
  "app.js",
  "xlsx.js",
  "i18n.js",
  "plan.js",
  "queue.js",
]) {
  copyFileSync("web/" + name, "dist/" + name);
}
for (const name of ["contacts.xlsx", "contacts-ar.xlsx", "poster.png", "schedule.txt"])
  copyFileSync("examples/" + name, "dist/" + name);
copyFileSync("node_modules/fflate/esm/browser.js", "dist/fflate.js");
copyFileSync("node_modules/fflate/LICENSE", "dist/fflate-license.txt");
const fonts = "node_modules/@fontsource-variable/dm-sans/";
copyFileSync(fonts + "files/dm-sans-latin-wght-normal.woff2", "dist/dm.woff2");
copyFileSync(fonts + "LICENSE", "dist/font-license.txt");

const arabic = "node_modules/@fontsource-variable/noto-sans-arabic/";
copyFileSync(arabic + "files/noto-sans-arabic-arabic-wght-normal.woff2", "dist/arabic.woff2");
copyFileSync(arabic + "LICENSE", "dist/arabic-license.txt");
const phones = "node_modules/libphonenumber-js/";
copyFileSync(phones + "bundle/libphonenumber-max.js", "dist/phones.js");
copyFileSync(phones + "LICENSE", "dist/phones-license.txt");
copyFileSync(phones + "LICENSE.Apache", "dist/phones-apache.txt");

// Package only the server sources needed by the cloud worker, outside dist.
const worker = {};
for (const path of [
  "web/queue.js",
  "web/plan.js",
  "companion/whatsapp.js",
  "companion/sessions.js",
  "cloud/worker.js",
  "cloud/accounts.js",
  "cloud/launch.js",
  "cloud/runtime/package.json",
  "cloud/runtime/package-lock.json",
]) {
  if (path.endsWith(".js")) execFileSync(process.execPath, ["--check", path]);
  worker[path.replace("cloud/runtime/", "")] = readFileSync(path, "utf8");
}
writeFileSync("cloud/payload.json", JSON.stringify(worker));
