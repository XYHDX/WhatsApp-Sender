import { unzipSync, strFromU8 } from "./fflate.js";
import { Problem, header } from "./plan.js";

function readZip(buffer) {
  let total = 0,
    count = 0;
  return unzipSync(new Uint8Array(buffer), {
    filter(entry) {
      total += entry.originalSize;
      if (++count > 800 || total > 24000000) throw new Problem("bigWorkbook");
      return /^xl\/(?:workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|worksheets\/[^/]+\.xml)$/.test(
        entry.name,
      );
    },
  });
}
function xml(files, path) {
  const source = strFromU8(files[path]);
  if (/<!DOCTYPE|<!ENTITY/.test(source)) throw new Problem("badWorkbook");
  const doc = new DOMParser().parseFromString(source, "application/xml");
  if (doc.querySelector("parsererror")) throw new Problem("badWorkbook");
  return doc;
}

const all = (root, name) => Array.from(root.getElementsByTagNameNS("*", name));
function plain(root) {
  return all(root, "t")
    .filter((el) => el.parentNode.localName !== "rPh")
    .map((el) => el.textContent)
    .join("");
}
function cellValue(cell, shared) {
  const kind = cell.getAttribute("t");
  if (["e", "b", "d"].includes(kind) || all(cell, "f").length)
    throw new Problem("plainCells", { cell: cell.getAttribute("r") });
  if (kind === "inlineStr") return plain(cell);
  const raw = all(cell, "v")[0]?.textContent || "";
  if (kind === "s") {
    if (!/^\d+$/.test(raw) || !Object.hasOwn(shared, raw)) throw new Problem("badWorkbook");
    return shared[raw];
  }
  if (raw && (kind === "n" || !kind)) {
    if (!Number.isSafeInteger(Number(raw)) || Number(raw) < 0)
      throw new Problem("plainCells", { cell: cell.getAttribute("r") });
    return String(Number(raw));
  }
  return raw;
}

export async function readSheet(file) {
  if (!/\.xlsx$/i.test(file.name) || file.size > 5000000) throw new Problem("xlsxLimit");
  try {
    const zip = readZip(await file.arrayBuffer());
    const [sheet, ...other] = all(xml(zip, "xl/workbook.xml"), "sheet");
    if (!sheet || other.length || !["visible", null].includes(sheet.getAttribute("state")))
      throw new Problem("sheetCount");
    const id = Array.from(sheet.attributes).find((a) => a.localName === "id").value;
    const rel = all(xml(zip, "xl/_rels/workbook.xml.rels"), "Relationship").find(
      (x) => x.getAttribute("Id") === id,
    );
    const path = new URL(rel.getAttribute("Target"), "https://sheet.invalid/xl/").pathname.slice(1);
    if (!path.startsWith("xl/worksheets/")) throw new Problem("sheetCount");
    const shared = zip["xl/sharedStrings.xml"]
      ? all(xml(zip, "xl/sharedStrings.xml"), "si").map(plain)
      : [];
    const rows = all(xml(zip, path), "row");
    const result = [];
    let labels,
      total = 0,
      previous = 0;
    for (const line of rows) {
      const row = Number(line.getAttribute("r") || previous + 1);
      if (!Number.isInteger(row) || row <= previous) throw new Problem("rowOrder");
      previous = row;
      const cells = new Map();
      for (const cell of all(line, "c")) {
        const ref = /^([A-Z]{1,3})(\d+)$/.exec(cell.getAttribute("r"));
        if (!ref || Number(ref[2]) !== row || cells.has(ref[1])) throw new Problem("badWorkbook");
        const col = ref[1];
        const value = cellValue(cell, shared).trim();
        if ((total += value.length) > 2000000) throw new Problem("bigWorkbook");
        if (value) cells.set(col, value);
      }
      if (!cells.size) continue;
      if (!labels) {
        if (cells.size !== 2 || ["1", "true"].includes(line.getAttribute("hidden")))
          throw new Problem("columns");
        labels = new Map([...cells].map(([key, val]) => [key, header(val)]));
        if (new Set(labels.values()).size !== 2) throw new Problem("columns");
        continue;
      }
      if (result.length >= 500) throw new Problem("rowLimit");
      const values = Object.create(null);
      for (const [key, val] of cells) {
        if (!labels.has(key)) throw new Problem("columns");
        values[labels.get(key)] = val;
      }
      result.push({ row, values, hidden: ["1", "true"].includes(line.getAttribute("hidden")) });
    }
    if (!result.length) throw new Problem("emptySheet");
    return result;
  } catch (e) {
    if (e instanceof Problem) throw e;
    throw new Problem("badWorkbook");
  }
}
