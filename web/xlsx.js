import { unzipSync, strFromU8 } from "./fflate.js";
import { Problem, normalize } from "./plan.js";

function readZip(buffer) {
  let total = 0,
    count = 0;
  return unzipSync(new Uint8Array(buffer), {
    filter(entry) {
      total += entry.originalSize;
      if (++count > 800 || total > 24000000)
        throw new Problem("Copy the contacts to a smaller workbook.");
      return /^xl\/(?:workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|worksheets\/[^/]+\.xml)$/.test(
        entry.name,
      );
    },
  });
}
function xml(files, path) {
  const source = strFromU8(files[path]);
  if (/<!DOCTYPE|<!ENTITY/.test(source))
    throw new Problem("Save a normal Excel workbook without custom XML.");
  const doc = new DOMParser().parseFromString(source, "application/xml");
  if (doc.querySelector("parsererror"))
    throw new Problem("The Excel file is damaged. Save a fresh copy.");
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
  if (kind === "e" || all(cell, "f").length)
    throw new Problem(
      "Paste plain values instead of formulas or errors in " + cell.getAttribute("r") + ".",
    );
  if (kind === "inlineStr") return plain(cell);
  const raw = all(cell, "v")[0]?.textContent || "";
  if (kind === "s") {
    if (!/^\d+$/.test(raw) || !Object.hasOwn(shared, raw))
      throw new Problem("Invalid workbook string reference.");
    return shared[raw];
  }
  if (kind === "b") return raw === "1" ? "yes" : "no";
  if (raw && (kind === "n" || !kind) && Number.isSafeInteger(Number(raw))) return String(Number(raw));
  return raw;
}

export async function readSheet(file) {
  if (!/\.xlsx$/i.test(file.name) || file.size > 5000000)
    throw new Problem("Choose an .xlsx workbook up to 5 MB.");
  try {
    const zip = readZip(await file.arrayBuffer());
    const sheet = all(xml(zip, "xl/workbook.xml"), "sheet")[0];
    if (!sheet || !["visible", null].includes(sheet.getAttribute("state")))
      throw new Problem("The first worksheet must be visible.");
    const id = Array.from(sheet.attributes).find((a) => a.localName === "id").value;
    const rel = all(xml(zip, "xl/_rels/workbook.xml.rels"), "Relationship").find(
      (x) => x.getAttribute("Id") === id,
    );
    const path = new URL(rel.getAttribute("Target"), "https://sheet.invalid/xl/").pathname.slice(1);
    if (!path.startsWith("xl/worksheets/")) throw new Problem("The first tab must be a worksheet.");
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
      if (!Number.isInteger(row) || row <= previous) throw new Problem("Check worksheet row numbers.");
      previous = row;
      const cells = new Map();
      for (const cell of all(line, "c")) {
        const col = /^([A-Z]{1,3})\d+$/.exec(cell.getAttribute("r"))[1];
        const value = cellValue(cell, shared).trim();
        if ((total += value.length) > 2000000) throw new Problem("There is too much text in the sheet.");
        if (value) cells.set(col, value);
      }
      if (!cells.size) continue;
      if (!labels) {
        labels = new Map([...cells].map(([key, val]) => [key, normalize(val)]));
        const names = new Set(labels.values());
        if (names.size !== labels.size) throw new Problem("Use unique column titles.");
        if (!names.has("phone") || !names.has("opt in"))
          throw new Problem("Add Phone and Opt in columns. Download the example for the full format.");
        continue;
      }
      if (result.length >= 500) throw new Problem("Split the sheet into batches of up to 500 rows.");
      const values = Object.create(null);
      for (const [key, val] of cells) {
        if (!labels.has(key)) throw new Problem("Missing header for column " + key + ".");
        values[labels.get(key)] = val;
      }
      result.push({ row, values, hidden: ["1", "true"].includes(line.getAttribute("hidden")) });
    }
    if (!result.length) throw new Problem("Add a contact below the headers.");
    return result;
  } catch (e) {
    if (e instanceof Problem) throw e;
    throw new Problem("Cannot read this workbook. Save it as a plain, unencrypted .xlsx file.");
  }
}
