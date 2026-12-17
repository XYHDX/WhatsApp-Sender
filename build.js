import { copyFileSync, mkdirSync } from "node:fs";

mkdirSync("dist", { recursive: true });
for (const name of ["index.html", "style.css", "mark.svg", "app.js", "xlsx.js", "plan.js", "queue.js"]) {
  copyFileSync("web/" + name, "dist/" + name);
}
for (const name of ["contacts.xlsx", "poster.png", "schedule.txt"])
  copyFileSync("examples/" + name, "dist/" + name);
copyFileSync("node_modules/fflate/esm/browser.js", "dist/fflate.js");
copyFileSync("node_modules/fflate/LICENSE", "dist/fflate-license.txt");
const fonts = "node_modules/@fontsource-variable/dm-sans/";
copyFileSync(fonts + "files/dm-sans-latin-wght-normal.woff2", "dist/dm.woff2");
copyFileSync(fonts + "LICENSE", "dist/font-license.txt");
