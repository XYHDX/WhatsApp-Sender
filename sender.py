"""One verified batch at a time, with a shared 10-second spacing between sends."""

from datetime import datetime, timezone
from http.client import HTTPSConnection, HTTPException
import json
import os
import re
import secrets
import threading
import time

from workbook import InputError

INTERVAL = 10.0
PREVIEW_TTL = 15 * 60
GRAPH_VERSION = os.environ.get("WHATSAPP_GRAPH_VERSION", "v27.0")


class SendError(Exception):
    pass


def graph_post(phone_id, token, endpoint, content_type, data):
    conn = HTTPSConnection("graph.facebook.com", timeout=45)
    try:
        conn.request(
            "POST",
            f"/{GRAPH_VERSION}/{phone_id}/{endpoint}",
            data,
            {
                "Authorization": "Bearer " + token,
                "Content-Type": content_type,
            },
        )
        response = conn.getresponse()
        result = json.loads(response.read(1_000_000))
        if not 200 <= response.status < 300:
            code = result.get("error", {}).get("code")
            detail = f", code {code}" if isinstance(code, int) else ""
            raise SendError(
                f"Meta rejected {endpoint} (HTTP {response.status}{detail})."
            )
        identifier = (
            result["id"] if endpoint == "media" else result["messages"][0]["id"]
        )
        if not isinstance(identifier, str) or not identifier:
            raise ValueError("Missing ID")
        return identifier
    except (
        HTTPException,
        OSError,
        KeyError,
        IndexError,
        ValueError,
        TypeError,
        AttributeError,
    ) as exc:
        raise SendError(
            f"Unconfirmed {endpoint} request. Check Meta before retrying."
        ) from exc
    finally:
        conn.close()


def multipart(file):
    boundary = secrets.token_hex(24)
    prefix = (
        f'--{boundary}\r\nContent-Disposition: form-data; name="messaging_product"\r\n\r\n'
        f"whatsapp\r\n--{boundary}\r\n"
        f'Content-Disposition: form-data; name="file"; filename="{file.name}"\r\n'
        f"Content-Type: {file.mime}\r\n\r\n"
    )
    return (
        "multipart/form-data; boundary=" + boundary,
        prefix.encode() + file.data + f"\r\n--{boundary}--\r\n".encode(),
    )


def payload(row, file=None, media_id=None):
    kind = row["kind"]
    message = {"messaging_product": "whatsapp", "to": row["phone"], "type": kind}
    if file:
        media = {"id": media_id}
        if file.kind == "document":
            media["filename"] = file.name
    if kind == "template":
        template = {"name": row["template"], "language": {"code": row["language"]}}
        parts = []
        if file:
            parts.append(
                {
                    "type": "header",
                    "parameters": [{"type": file.kind, file.kind: media}],
                }
            )
        if row["parameters"]:
            params = [{"type": "text", "text": value} for value in row["parameters"]]
            parts.append({"type": "body", "parameters": params})
        if parts:
            template["components"] = parts
        message["template"] = template
    elif file:
        if row["message"]:
            media["caption"] = row["message"]
        message[kind] = media
    else:
        message["text"] = {"body": row["message"], "preview_url": False}
    return message


class Sender:
    def __init__(self, post=graph_post):
        self.post = post
        self.lock = threading.Lock()
        self.batch = None
        self.files = {}
        self.expires = self.next_send = 0
        self.stop = threading.Event()

    def expire(self):
        with self.lock:
            if (
                self.batch
                and self.batch["state"] != "Running"
                and time.monotonic() >= self.expires
            ):
                self.batch = None
                self.files = {}

    def preview(self, rows, files, mode):
        with self.lock:
            if self.batch and self.batch["state"] == "Running":
                raise InputError("A batch is running. Finish or stop it first.")
            self.stop.clear()
            self.expires = time.monotonic() + PREVIEW_TTL
            self.files = files
            self.batch = dict(
                id=secrets.token_urlsafe(24),
                mode=mode,
                state="Preview",
                rows=rows,
                code=f"{secrets.randbelow(1_000_000):06d}",
            )
            return self._snapshot()

    def _snapshot(self):
        return {
            **self.batch,
            "rows": [row.copy() for row in self.batch["rows"]],
            "wait": max(0, self.next_send - time.monotonic()),
            "stopping": self.stop.is_set(),
        }

    def _check(self, batch_id):
        if not self.batch or self.batch["id"] != batch_id:
            raise InputError(
                "This preview has expired or changed. Prepare a new preview."
            )

    def status(self, batch_id, cancel=False):
        with self.lock:
            self._check(batch_id)
            if cancel and self.batch["state"] == "Running":
                self.stop.set()
            return self._snapshot()

    def confirm(self, request):
        with self.lock:
            self._check(request.get("id"))
            batch = self.batch
            if batch["state"] != "Preview" or time.monotonic() >= self.expires:
                raise InputError(
                    "Preview expired or already used. Prepare a new preview."
                )
            if (
                request.get("mode") != batch["mode"]
                or request.get("code") != batch["code"]
            ):
                raise InputError("Check the six-digit confirmation code and mode.")
            if request.get("verified") is not True:
                raise InputError("Confirm that you reviewed this batch.")
            ready = [r for r in batch["rows"] if r["status"] == "Ready"]
            if not ready:
                raise InputError("No eligible messages in this batch.")
            phone_id = token = ""
            if batch["mode"] == "live":
                if (
                    any(r["kind"] != "template" for r in ready)
                    and request.get("window") is not True
                ):
                    raise InputError(
                        "Confirm the 24-hour reply window for all free-form messages."
                    )
                phone_id, token = request.get("phoneId", ""), request.get("token", "")
                if not re.fullmatch(r"[0-9]{5,25}", phone_id) or not re.fullmatch(
                    r"[!-~]{10,4096}", token
                ):
                    raise InputError(
                        "Enter a valid Meta Phone Number ID and access token."
                    )
                if not re.fullmatch(r"v[0-9]+\.[0-9]+", GRAPH_VERSION):
                    raise InputError("Check WHATSAPP_GRAPH_VERSION.")
                batch["phoneId"] = phone_id
            batch.pop("code")
            batch["state"] = "Running"
            self.stop.clear()
            self.worker = threading.Thread(
                target=self._run, args=(ready, phone_id, token), daemon=True
            )
            self.worker.start()
            return self._snapshot()

    def _run(self, ready, phone_id, token):
        live = self.batch["mode"] == "live"
        media_ids = {}
        state = "Complete"
        try:
            for row in ready:
                if self.stop.is_set():
                    break
                file = self.files.get(row["attachment"])
                if file and file.name not in media_ids:
                    with self.lock:
                        row["status"] = "Uploading" if live else "Preparing"
                    mime, body = multipart(file)
                    media_ids[file.name] = (
                        self.post(phone_id, token, "media", mime, body)
                        if live
                        else "test-media"
                    )
                    del body
                data = json.dumps(
                    payload(row, file, media_ids.get(row["attachment"]))
                ).encode()
                # Wait immediately before /messages, even if an upload finished late.
                while not self.stop.is_set():
                    remaining = self.next_send - time.monotonic()
                    if remaining <= 0:
                        break
                    with self.lock:
                        row["status"] = "Waiting"
                    self.stop.wait(remaining)
                with self.lock:
                    if self.stop.is_set():
                        break
                    row.update(
                        status="Sending" if live else "Testing",
                        started=datetime.now(timezone.utc).isoformat(
                            timespec="milliseconds"
                        ),
                    )
                    self.next_send = time.monotonic() + INTERVAL
                if live:
                    msg_id = self.post(
                        phone_id, token, "messages", "application/json", data
                    )
                    with self.lock:
                        row.update(status="Accepted", messageId=msg_id)
                else:
                    with self.lock:
                        row.update(status="Simulated")
        except Exception as exc:
            state = "Failed"
            with self.lock:
                row.update(
                    status="Failed",
                    reason=str(exc)
                    if isinstance(exc, SendError)
                    else "Unexpected error. Check Meta before retrying.",
                )
        finally:
            with self.lock:
                for item in ready:
                    if item["status"] in ("Ready", "Waiting", "Uploading", "Preparing"):
                        item["status"] = "Stopped"
                        if state == "Complete":
                            state = "Stopped"
                self.batch["state"] = state
                self.expires = time.monotonic() + 3600
                self.files = {}
