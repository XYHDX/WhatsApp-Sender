"""Local, single-operator browser interface for WhatsApp Sender."""

import argparse
import base64
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import webbrowser

from plan import attachment, build_plan
from sender import Sender
from workbook import InputError

ROOT = Path(__file__).resolve().parent
HOST = "127.0.0.1"
PORT = 8765
STATIC = {
    "/": ("web/index.html", "text/html; charset=utf-8"),
    "/style.css": ("web/style.css", "text/css; charset=utf-8"),
    "/app.js": ("web/app.js", "text/javascript; charset=utf-8"),
    "/mark.svg": ("web/mark.svg", "image/svg+xml"),
    "/contacts.xlsx": (
        "examples/contacts.xlsx",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    ),
    "/poster.png": ("examples/poster.png", "image/png"),
    "/schedule.txt": ("examples/schedule.txt", "text/plain; charset=utf-8"),
}


def prepare(body, sender):
    sheet = base64.b64decode(body["sheet"], validate=True)
    files = {}
    total = 0
    for item in body.get("files", []):
        file = attachment(item["name"], base64.b64decode(item["data"], validate=True))
        total += len(file.data)
        if file.name in files:
            raise InputError(f"Select only one copy of {file.name}.")
        if total > 25_000_000 or len(files) >= 50:
            raise InputError("Choose up to 50 attachments totaling 25 MB or less.")
        files[file.name] = file
    mode = body["mode"]
    default = body.get("defaultMessage", "")
    if len(default) > 4096:
        raise InputError("The default message exceeds 4,096 characters.")
    rows = build_plan(sheet, files, mode, default, body.get("defaultFile", ""))
    return sender.preview(rows, files, mode)


class Handler(BaseHTTPRequestHandler):
    # Never write access tokens, workbook data, or request bodies to logs.
    def log_message(self, *args):
        pass

    def setup(self):
        super().setup()
        self.connection.settimeout(30)

    def reply(self, status, data, mime="application/json"):
        if not isinstance(data, bytes):
            data = json.dumps(data).encode()
        self.send_response(status)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header(
            "Content-Security-Policy",
            "default-src 'self'; img-src 'self' blob:; "
            "frame-ancestors 'none'; base-uri 'none'; form-action 'none'; object-src 'none'",
        )
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if self.headers.get("Host") != self.server.address or self.path not in STATIC:
            return self.reply(404, {"error": "Unknown page."})
        filename, mime = STATIC[self.path]
        self.reply(200, (ROOT / filename).read_bytes(), mime)

    def do_POST(self):
        if (
            self.headers.get("Host") != self.server.address
            or self.headers.get("Origin") != "http://" + self.server.address
            or self.headers.get("Content-Type") != "application/json"
        ):
            return self.reply(403, {"error": "Use the local app to make requests."})
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if not 0 < size <= 41_000_000:
                raise InputError(
                    "Request too large or empty. Check the workbook and attachments."
                )
            body = json.loads(self.rfile.read(size))
            sender = self.server.sender
            sender.expire()
            if self.path == "/preview":
                result = prepare(body, sender)
            elif self.path == "/confirm":
                result = sender.confirm(body)
            elif self.path in ("/status", "/stop"):
                result = sender.status(body["id"], self.path == "/stop")
            else:
                return self.reply(404, {"error": "Unknown action."})
        except InputError as exc:
            return self.reply(400, {"error": str(exc)})
        except (ValueError, AttributeError, TypeError, KeyError, RecursionError):
            return self.reply(400, {"error": "Check the input file and fields."})
        self.reply(200, result)


class LocalServer(ThreadingHTTPServer):
    def __init__(self, port=PORT):
        super().__init__((HOST, port), Handler)
        self.address = f"{HOST}:{self.server_port}"
        self.sender = Sender()

    def service_actions(self):
        self.sender.expire()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--no-browser", action="store_true", help="Only print the local URL."
    )
    args = parser.parse_args()
    try:
        import pyexpat  # noqa: F401
    except ImportError:
        raise SystemExit(
            "Python XML support is missing. On a Mac, run ./Start.command."
        )
    try:
        server = LocalServer()
    except OSError as exc:
        raise SystemExit(
            f"Cannot start on {HOST}:{PORT}. Check for another running copy. {exc}"
        )
    with server:
        url = "http://" + server.address
        print(
            f"WhatsApp Sender is running at {url}\nKeep this window open. Press Ctrl+C to quit.",
            flush=True,
        )
        if not args.no_browser:
            webbrowser.open(url)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            server.sender.stop.set()
            print("\nServer stopped. Check any in-flight requests in WhatsApp Manager.")


if __name__ == "__main__":
    main()
