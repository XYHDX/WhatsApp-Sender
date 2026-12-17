"""Turn workbook data and explicitly selected attachments into a fixed send plan."""

from dataclasses import dataclass
import re
import unicodedata

from workbook import InputError, read_contacts


@dataclass(frozen=True)
class Attachment:
    name: str
    mime: str
    data: bytes

    @property
    def kind(self):
        return "image" if self.mime.startswith("image/") else "document"


TYPES = {
    "png": ("image/png", b"\x89PNG\r\n\x1a\n"),
    "jpeg": ("image/jpeg", b"\xff\xd8\xff"),
    "jpg": ("image/jpeg", b"\xff\xd8\xff"),
    "txt": ("text/plain", b""),
    "pdf": ("application/pdf", b"%PDF-"),
    "docx": (
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        b"PK\x03\x04",
    ),
    "xlsx": (
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        b"PK\x03\x04",
    ),
    "pptx": (
        "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        b"PK\x03\x04",
    ),
}


def attachment(name, data):
    name = unicodedata.normalize("NFC", name)
    if not re.fullmatch(r'[^./\x00-\x1f"\\][^/\x00-\x1f"\\]{0,179}', name):
        raise InputError("Choose a plain attachment filename without paths or quotes.")
    spec = TYPES.get(name.rsplit(".", 1)[-1].lower())
    if not spec:
        raise InputError(
            f"Unsupported file {name}. Use PNG, JPEG, TXT, PDF, DOCX, PPTX or XLSX."
        )
    mime, signature = spec
    if not data or not data.startswith(signature):
        raise InputError(f"{name} is empty or does not match its extension.")
    if mime == "text/plain":
        try:
            data.decode("utf-8")
        except UnicodeDecodeError as exc:
            raise InputError(f"Save {name} as UTF-8 text.") from exc
    if mime.startswith("image/") and len(data) > 5_000_000:
        raise InputError(f"Keep {name} under 5 MB.")
    return Attachment(name, mime, data)


def phone_number(value):
    return re.sub(r"[ ().-]", "", value).removeprefix("+")


def merge(text, cells, row):
    if len(text) > 4096:
        raise InputError(f"Shorten the message or parameter in row {row}.")
    available = 4096

    def substitute(match):
        nonlocal available
        field = re.sub(r"[\s_-]+", " ", match[1].strip().casefold())
        if not cells.get(field):
            raise InputError(f"Row {row} needs a value for {field}.")
        available -= len(cells[field])
        if available < 0:
            raise InputError(f"Shorten the personalized text in row {row}.")
        return cells[field]

    expanded = re.sub(r"\{\{([^{}]*)\}\}", substitute, text)
    if "{{" in expanded or "}}" in expanded:
        raise InputError(f"Check the double braces in row {row}.")
    return expanded


def build_plan(workbook, files, mode, default_message="", default_file=""):
    if mode not in ("test", "live"):
        raise InputError("Choose test or live mode.")
    records = read_contacts(workbook)
    # A No anywhere in the workbook takes precedence over another row for that number.
    declined = {
        phone_number(c.get("phone", ""))
        for _, c, _ in records
        if c.get("opt in", "").casefold() == "no"
    }
    rows, seen = [], set()
    for number, cells, hidden in records:
        phone = phone_number(cells.get("phone", ""))
        if len(cells.get("name", "")) > 256 or len(phone) > 50:
            raise InputError(f"Check the name and phone number in row {number}.")
        row = dict(row=number, phone=phone, name=cells.get("name", ""), status="Ready")
        rows.append(row)
        if hidden or cells.get("opt in", "").casefold() != "yes" or phone in declined:
            row.update(status="Skipped", reason="Hidden row" if hidden else "No opt-in")
            continue
        if not re.fullmatch(r"[1-9][0-9]{6,14}", phone):
            raise InputError(
                f"Row {number} needs a phone number including the country code."
            )
        if mode == "live" and re.fullmatch(r"1[2-9][0-9]{2}55501[0-9]{2}", phone):
            raise InputError(
                f"Row {number} uses a fictional number. Replace it before going live."
            )
        template = cells.get("template", "")
        name = unicodedata.normalize("NFC", cells.get("attachment", default_file))
        if name and name not in files:
            raise InputError(f"Row {number} needs {name}. Select it under Attachments.")
        file = files.get(name)
        if template:
            if cells.get("message"):
                raise InputError(f"Row {number} uses a template. Leave Message blank.")
            lang = cells.get("language", "")
            if not re.fullmatch(r"[a-z0-9_]{1,512}", template) or not re.fullmatch(
                r"[a-z]{2,3}(_[A-Z]{2})?", lang
            ):
                raise InputError(
                    f"Check Template and Language in row {number}, for example hello_world and en_US."
                )
            if file and file.kind == "document" and file.mime != "application/pdf":
                raise InputError(
                    f"Use a PDF for the template document in row {number}."
                )
            values = cells.get("parameters", "")
            if len(values) > 4096 or values.count("|") > 49:
                raise InputError(f"Too many parameters in row {number}.")
            params = (
                [merge(v.strip(), cells, number) for v in values.split("|")]
                if values
                else []
            )
            if sum(map(len, params)) > 4096:
                raise InputError(f"Shorten the parameters in row {number}.")
            if any(not p or "\n" in p or len(p) > 1024 for p in params):
                raise InputError(f"Check the template parameters in row {number}.")
            row.update(
                kind="template",
                template=template,
                language=lang,
                parameters=params,
                message=f"{template} ({lang})"
                + ("\n" + " | ".join(params) if params else ""),
            )
        else:
            if "language" in cells or "parameters" in cells:
                raise InputError(
                    f"Row {number} needs a template name or blank Language and Parameters."
                )
            text = merge(cells.get("message", default_message).strip(), cells, number)
            if not file and not text:
                raise InputError(
                    f"Row {number} needs a message, attachment or template."
                )
            limit = 1024 if file else 4096
            if len(text) > limit:
                raise InputError(f"Row {number} exceeds the {limit} character limit.")
            row.update(kind=file.kind if file else "text", message=text)
        row["attachment"] = name
        key = (phone, row["kind"], row["message"], name)
        if key in seen:
            row.update(status="Skipped", reason="Duplicate")
        seen.add(key)
    return rows
