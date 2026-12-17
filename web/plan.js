export class Problem extends Error {}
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
    throw new Problem("Choose a JPEG, PNG, PDF, TXT, DOCX, XLSX or PPTX file.");
  const mime = types[ext];
  const signature = {
    jpg: [255, 216, 255],
    jpeg: [255, 216, 255],
    png: [137, 80, 78, 71, 13, 10, 26, 10],
    pdf: [37, 80, 68, 70, 45],
    txt: [],
  }[ext] || [80, 75, 3, 4];
  if (!size || signature.some((v, i) => first[i] !== v))
    throw new Problem(name + " is empty or has the wrong file extension.");
  if (mime.startsWith("image/") && size > 5000000)
    throw new Problem(name + " exceeds the 5 MB image limit.");
  return mime;
}
const numberOf = (c) =>
  String(c.phone || "")
    .replace(/[ ().-]/g, "")
    .replace(/^\+/, "");

function fill(text, values, n) {
  let available = 4096;
  if (typeof text !== "string" || text.length > 4096)
    throw new Problem("Shorten the message in row " + n + ".");
  const expanded = text.trim().replace(/\{\{([^{}]*)\}\}/g, (_, key) => {
    const field = normalize(key),
      value = Object.hasOwn(values, field) ? values[field] : "";
    if (!value) throw new Problem("Row " + n + " needs a value for " + field + ".");
    available -= value.length;
    if (available < 0) throw new Problem("Shorten the personalized text in row " + n + ".");
    return value;
  });
  if (expanded.includes("{{") || expanded.includes("}}"))
    throw new Problem("Check double braces in row " + n + ".");
  return expanded;
}

export function plan({ mode, records, message = "", defaultFile = "" }, files, ownPhone) {
  if (!["self", "live", "test"].includes(mode)) throw new Problem("Select a sending mode.");
  // Ignore all client-supplied recipients in self mode.
  if (mode === "self") {
    if (!ownPhone) throw new Problem("Link WhatsApp to message yourself.");
    records = [{ row: 1, values: { name: "You", phone: ownPhone, "opt in": "yes" } }];
  }
  if (!Array.isArray(records) || records.length < 1 || records.length > 500)
    throw new Problem("Use a workbook with 1 to 500 contacts.");
  const no = new Set(
    records.filter((r) => r.values["opt in"]?.toLowerCase() === "no").map((r) => numberOf(r.values)),
  );
  const seen = new Set();
  return records.map(({ values: c, row, hidden }) => {
    const phone = numberOf(c);
    const item = { name: c.name || "", phone, row, status: "Ready" };
    if (hidden || c["opt in"]?.toLowerCase() !== "yes" || no.has(phone))
      return { ...item, status: "Skipped", reason: hidden ? "Hidden row" : "No opt-in" };
    if (!/^[1-9][0-9]{6,14}$/.test(phone))
      throw new Problem("Use a phone number including country code in row " + row + ".");
    if (mode === "live" && /^1[2-9][0-9]{2}55501[0-9]{2}$/.test(phone))
      throw new Problem("Replace the example numbers with your own contacts or choose Simulation.");
    if (c.template)
      throw new Problem(
        "Row " +
          row +
          " uses a Cloud API template. Replace Template with a Message column and enter ordinary text.",
      );
    const name = (c.attachment || defaultFile).normalize("NFC");
    const file = files.get(name);
    if (name && !file) throw new Problem("Add " + name + " for row " + row + ".");
    const body = mode === "self" ? message.trim() : fill(c.message || message, c, row);
    if (!body && !file) throw new Problem("Add a message or an attachment for row " + row + ".");
    const limit = file ? 1024 : 4096;
    if (body.length > limit) throw new Problem("Keep row " + row + " within " + limit + " characters.");
    const key = JSON.stringify([phone, body, name]);
    if (seen.has(key)) return { ...item, status: "Skipped", reason: "Duplicate" };
    seen.add(key);
    return {
      ...item,
      kind: file ? (file.mime.startsWith("image/") ? "image" : "document") : "text",
      message: body,
      attachment: name,
    };
  });
}
