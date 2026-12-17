"""Read the first worksheet of a small XLSX. Never extract files or evaluate formulas."""

from decimal import Decimal, InvalidOperation
from io import BytesIO
import posixpath
import re
from xml.etree import ElementTree as ET
from zipfile import ZipFile, BadZipFile
import zlib


class InputError(ValueError):
    """A validation error that can be shown to the operator."""


def _xml(archive, path):
    raw = archive.read(path)
    if b"\0" in raw or b"<!DOCTYPE" in raw or b"<!ENTITY" in raw:
        raise InputError("Use a standard UTF-8 Excel workbook without custom entities.")
    return ET.fromstring(raw.decode("utf-8-sig"))


def _sheet(archive):
    sheet = _xml(archive, "xl/workbook.xml").find("{*}sheets/{*}sheet")
    if sheet is None or sheet.get("state", "visible") != "visible":
        raise InputError("The first sheet must be visible.")
    rel_id = next(value for key, value in sheet.items() if key.endswith("}id"))
    rels = _xml(archive, "xl/_rels/workbook.xml.rels")
    rel = next(link for link in rels if link.get("Id") == rel_id)
    path = posixpath.normpath(posixpath.join("xl", rel.attrib["Target"])).lstrip("/")
    if not path.startswith("xl/worksheets/") or rel.get("TargetMode") == "External":
        raise InputError("The first tab must be a worksheet inside this workbook.")
    return _xml(archive, path)


def _text(el):
    # Exclude pronunciation guides and formatting in rich-text strings.
    return "".join(t.text or "" for t in el.findall("{*}t") + el.findall("{*}r/{*}t"))


def _value(cell, shared):
    ref = cell.get("r", "")
    if cell.find("{*}f") is not None or cell.get("t") == "e":
        raise InputError(f"{ref} has a formula or error. Paste plain values first.")
    kind = cell.get("t", "n")
    if kind == "inlineStr":
        return _text(cell.find("{*}is"))
    raw = cell.findtext("{*}v", "")
    if kind == "s":
        if not raw.isdigit():
            raise InputError(f"Invalid text reference in {ref}.")
        return shared[int(raw)]
    if kind == "n" and raw:
        number = Decimal(raw)
        if not number.is_finite() or abs(number.adjusted()) > 100:
            raise InputError(f"Enter a plain number in {ref}.")
        if number == number.to_integral_value():
            return str(int(number))
    if kind == "b":
        return "yes" if raw == "1" else "no"
    return raw


def _records(archive):
    if (
        len(archive.infolist()) > 800
        or sum(x.file_size for x in archive.infolist()) > 24_000_000
    ):
        raise InputError(
            "Workbook is too large. Copy just the contacts to a new workbook."
        )
    sheet = _sheet(archive)
    shared = []
    if "xl/sharedStrings.xml" in archive.namelist():
        shared = [
            _text(x) for x in _xml(archive, "xl/sharedStrings.xml").findall("{*}si")
        ]
    headers, result, total = {}, [], 0
    previous = 0
    for row in sheet.iterfind("{*}sheetData/{*}row"):
        n = int(row.get("r", previous + 1))
        if n <= previous:
            raise InputError("Check the worksheet row numbers.")
        previous = n
        cells = {}
        for cell in row.findall("{*}c"):
            ref = re.fullmatch(r"([A-Z]{1,3})[0-9]+", cell.get("r", ""))
            if not ref:
                raise InputError(f"Missing cell address in row {n}. Re-save as .xlsx.")
            value = _value(cell, shared).strip()
            total += len(value)
            if total > 2_000_000:
                raise InputError(
                    "Too much text in this workbook. Split it into smaller batches."
                )
            if value:
                cells[ref[1]] = value
        if not cells:
            continue
        if not headers:
            headers = {
                k: re.sub(r"[\s_-]+", " ", v.casefold()) for k, v in cells.items()
            }
            if len(headers) != len(set(headers.values())):
                raise InputError("Each column needs a different header.")
            if not {"phone", "opt in"}.issubset(headers.values()):
                raise InputError(
                    "Include Phone and Opt in headers in the first row. See the example."
                )
            continue
        if cells.keys() - headers.keys():
            raise InputError(f"Row {n} contains data in an unlabeled column.")
        if len(result) >= 500:
            raise InputError("Split this workbook into batches of up to 500 rows.")
        data = {headers[k]: v for k, v in cells.items()}
        result.append((n, data, row.get("hidden") in ("1", "true")))
    if not result:
        raise InputError("Add at least one contact below the header row.")
    return result


def read_contacts(contents):
    if len(contents) > 5_000_000:
        raise InputError("Choose an .xlsx file up to 5 MB.")
    try:
        with ZipFile(BytesIO(contents)) as archive:
            return _records(archive)
    except InputError:
        raise
    except (
        BadZipFile,
        KeyError,
        AttributeError,
        TypeError,
        IndexError,
        StopIteration,
        InvalidOperation,
        OSError,
        RuntimeError,
        ValueError,
        ET.ParseError,
        zlib.error,
    ) as exc:
        raise InputError(
            "Cannot read the sheet. Save a plain, unencrypted .xlsx file."
        ) from exc
