// The browser and local helper validate with the same pinned phone metadata.
const { parsePhoneNumberFromString } =
  typeof window === "undefined" ? await import("libphonenumber-js/max") : globalThis.libphonenumber;

export class Problem extends Error {
  constructor(key, args = {}) {
    super(key);
    this.args = args;
  }
}
export const types = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  txt: "text/plain",
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
};
export const normalize = (key) =>
  key
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, " ");
export const extension = (name) => name.split(".").pop().toLowerCase();
export function checkFile(name, size, first) {
  const ext = extension(name);
  if (!/^[^./"\\\x00-\x1f][^/"\\\x00-\x1f]{0,179}$/u.test(name) || !Object.hasOwn(types, ext))
    throw new Problem("fileType");
  const mime = types[ext];
  const signature = {
    jpg: [255, 216, 255],
    jpeg: [255, 216, 255],
    png: [137, 80, 78, 71, 13, 10, 26, 10],
    pdf: [37, 80, 68, 70, 45],
    txt: [],
  }[ext] || [80, 75, 3, 4];
  if (!size || signature.some((v, i) => first[i] !== v)) throw new Problem("badFile", { name });
  if (mime.startsWith("image/") && size > 5000000) throw new Problem("imageLimit", { name });
  return mime;
}

export function digits(value) {
  return value.replace(/[٠-٩۰-۹]/g, (c) => String(c.charCodeAt(0) & 15));
}

export function header(value) {
  const label = normalize(value)
    .replace(/[\u200e\u200f\u061c]/g, "")
    .trim();
  if (
    [
      "name",
      "names",
      "full name",
      "contact name",
      "الاسم",
      "الإسم",
      "اسم",
      "الأسماء",
      "الاسم الكامل",
      "اسم العميل",
    ].includes(label)
  )
    return "name";
  if (
    [
      "phone",
      "number",
      "numbers",
      "phone number",
      "phone numbers",
      "mobile",
      "mobile number",
      "رقم",
      "الرقم",
      "الأرقام",
      "الهاتف",
      "رقم الهاتف",
      "رقم الجوال",
      "الجوال",
      "الموبايل",
      "رقم الموبايل",
      "رقم الواتساب",
    ].includes(label)
  )
    return "phone";
  throw new Problem("columns");
}

export function phoneNumber(raw) {
  if (typeof raw !== "string" || raw.length > 80) return null;
  const text = digits(raw)
    .replace(/[\u200e\u200f\u061c\u202a-\u202e\u2066-\u2069]/gu, "")
    .trim();
  if (!/^[+(0-9]/.test(text) || /[\n\r]/.test(text)) return null;
  let value = text.replace(/[\s()‐‑–-]/gu, "");
  if (/^09\d{8}$/.test(value)) value = "+963" + value.slice(1);
  value = value.replace(/^(?:00|\+)/, "");
  if (!/^[1-9][0-9]{6,14}$/.test(value)) return null;
  const parsed = parsePhoneNumberFromString("+" + value, { extract: false });
  return parsed?.isValid() ? parsed.number.slice(1) : null;
}

// Only the first valid visible occurrence of a number can enter a plan.
// Keep row numbers for diagnostics without displaying rejected contact data.
export function contacts(records) {
  if (!Array.isArray(records) || !records.length || records.length > 500) throw new Problem("rowLimit");
  const omitted = { duplicate: [], invalid: [], hidden: [] };
  const recipients = [],
    seen = new Set();
  let previous = 0;
  for (const { row, values, hidden } of records) {
    if (!Number.isInteger(row) || row <= previous || row > 1048576) throw new Problem("rowOrder");
    previous = row;
    if (
      !values ||
      typeof values !== "object" ||
      Object.keys(values).some((key) => key !== "name" && key !== "phone")
    )
      throw new Problem("columns");
    if (hidden) {
      omitted.hidden.push(row);
      continue;
    }
    const phone = phoneNumber(values.phone);
    const name = typeof values.name === "string" ? values.name.trim() : "";
    if (
      !phone ||
      !name ||
      name.length > 160 ||
      /[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/u.test(name)
    ) {
      omitted.invalid.push(row);
      continue;
    }
    if (seen.has(phone)) {
      omitted.duplicate.push(row);
      continue;
    }
    seen.add(phone);
    recipients.push({ name, phone, row });
  }
  return { recipients, omitted };
}

function fill(text, name) {
  const template = text.replace(/\{\{\s*(name|الاسم|الإسم|اسم)\s*\}\}/gi, () => "\0");
  if (template.includes("{{") || template.includes("}}")) throw new Problem("placeholder");
  return template.replaceAll("\0", () => name);
}

export function plan(
  { mode, records, message = "", defaultFile = "", attachments = {} },
  files,
  ownPhone,
  validated,
) {
  if (!["self", "live", "test"].includes(mode)) throw new Problem("mode");
  const self = mode === "self";
  if (self && !ownPhone) throw new Problem("linkFirst");
  if (typeof message !== "string" || message.length > 4096 || message.includes("\0"))
    throw new Problem("messageLimit");
  const { recipients, omitted } = self
    ? { recipients: [{ row: 1, name: "", phone: ownPhone }], omitted: {} }
    : (validated ?? contacts(records));
  const rows = recipients.map(({ name, phone, row }) => {
    if (mode === "live" && /^1[2-9][0-9]{2}55501[0-9]{2}$/.test(phone)) throw new Problem("fictional");
    const selected = !self && Object.hasOwn(attachments, row) ? attachments[row] : defaultFile;
    if (typeof selected !== "string") throw new Problem("fileType");
    const attachment = selected.normalize("NFC");
    const file = files.get(attachment);
    if (attachment && !file) throw new Problem("missingFile", { name: attachment, row });
    const body = self ? message.trim() : fill(message.trim(), name);
    if (!body && !file) throw new Problem("emptyMessage", { row });
    const limit = file ? 1024 : 4096;
    if (body.length > limit) throw new Problem("tooLong", { row, limit });
    return {
      name,
      phone,
      row,
      status: "Ready",
      message: body,
      attachment,
      kind: file ? (file.mime.startsWith("image/") ? "image" : "document") : "text",
    };
  });
  return { rows, omitted };
}
