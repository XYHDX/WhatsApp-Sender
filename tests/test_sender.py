"""Run with python3 -m unittest discover -s tests -v. All network calls are mocked."""

from pathlib import Path
from unittest import TestCase
from unittest.mock import patch, Mock
import base64
import json
from datetime import datetime
import time

from app import prepare
from plan import attachment, build_plan
from sender import Sender, SendError, graph_post, payload
from workbook import InputError, read_contacts

EXAMPLES = Path(__file__).resolve().parents[1] / "examples"
XLSX = (EXAMPLES / "contacts.xlsx").read_bytes()
MEDIA = {
    name: attachment(name, (EXAMPLES / name).read_bytes())
    for name in ("poster.png", "schedule.txt")
}
CONTACT = {
    "name": "Maya",
    "phone": "+44 (7700) 900-123",
    "opt in": "Yes",
    "message": "Hi {{name}}",
}


def plan(*records, files=None, **kwargs):
    with patch("plan.read_contacts", return_value=records):
        return build_plan(b"", files or {}, "live", **kwargs)


def consent(preview):
    return {
        **{key: preview[key] for key in ("id", "mode", "code")},
        "window": True,
        "verified": True,
        "phoneId": "123456789",
        "token": "fake-test-credential",
    }


class WorkbookTests(TestCase):
    def test_example(self):
        rows = build_plan(XLSX, MEDIA, "test")
        self.assertEqual(
            [r.get("kind") for r in rows], ["text", "image", "document", None]
        )
        self.assertEqual(rows[3]["reason"], "No opt-in")
        self.assertEqual(
            rows[1]["message"], "Hi Leo Park, here’s the poster for Saturday."
        )
        self.assertEqual(rows[0]["phone"], "12025550141")

    def test_bad_sheet_and_missing_files(self):
        with self.assertRaises(InputError):
            read_contacts(b"not xlsx")
        with self.assertRaisesRegex(InputError, "poster.png"):
            build_plan(XLSX, {}, "test")
        with self.assertRaisesRegex(InputError, "fictional"):
            build_plan(XLSX, MEDIA, "live")

    def test_no_local_paths_or_wrong_types(self):
        for name in [
            "../secrets.txt",
            "/etc/test.txt",
            "note.exe",
            "file.png",
            'a".txt',
        ]:
            with self.subTest(name=name), self.assertRaises(InputError):
                attachment(name, b"plain text")

    def test_hidden_missing_opt_in_and_duplicates(self):
        rows = plan(
            (2, CONTACT, False),
            (3, CONTACT, False),
            (4, dict(CONTACT, message="Other"), True),
            (5, dict(CONTACT, **{"opt in": ""}), False),
        )
        self.assertEqual(
            [r["status"] for r in rows], ["Ready", "Skipped", "Skipped", "Skipped"]
        )
        opted_out = plan(
            (2, CONTACT, False),
            (3, dict(CONTACT, phone="447700900123", **{"opt in": "No"}), False),
        )
        self.assertTrue(all(row["status"] == "Skipped" for row in opted_out))

    def test_default_message_and_attachment(self):
        row = CONTACT.copy()
        del row["message"]
        result = plan(
            (2, row, False),
            files=MEDIA,
            default_message="مرحباً {{Name}}",
            default_file="poster.png",
        )[0]
        self.assertEqual(result["message"], "مرحباً Maya")
        self.assertEqual(result["kind"], "image")

    def test_invalid_inputs(self):
        for bad in [
            dict(phone="012345678"),
            dict(message="{{missing}}"),
            dict(message="x" * 4097),
            dict(template="hello_world"),
            dict(attachment="absent.pdf"),
        ]:
            with self.subTest(bad=bad), self.assertRaisesRegex(InputError, "[Rr]ow 2"):
                plan((2, dict(CONTACT, **bad), False))

    def test_approved_template_shape(self):
        row = dict(
            CONTACT,
            message="",
            template="workshop_update",
            language="en_US",
            parameters="{{name}} | Saturday",
            attachment="poster.png",
        )
        item = plan((2, row, False), files=MEDIA)[0]
        obj = payload(item, MEDIA["poster.png"], "image-id")
        parts = obj["template"]["components"]
        self.assertEqual(parts[0]["parameters"][0]["image"]["id"], "image-id")
        self.assertEqual(
            [p["text"] for p in parts[1]["parameters"]], ["Maya", "Saturday"]
        )


class BatchTests(TestCase):
    def setUp(self):
        self.post = Mock(return_value="wamid.fake")
        self.sender = Sender(self.post)
        self.rows = plan((2, CONTACT, False))

    def test_code_binding_consent_and_replay(self):
        preview = self.sender.preview(self.rows, {}, "live")
        request = consent(preview)
        for bad in [
            dict(code="wrong"),
            dict(verified=False),
            dict(mode="test"),
            dict(window=False),
            dict(token=""),
        ]:
            with self.assertRaises(InputError):
                self.sender.confirm(dict(request, **bad))
        self.post.assert_not_called()
        new = self.sender.preview(self.rows, {}, "live")
        with self.assertRaises(InputError):
            self.sender.confirm(request)
        self.sender.confirm(consent(new))
        self.sender.worker.join(2)
        with self.assertRaises(InputError):
            self.sender.confirm(consent(new))
        self.post.assert_called_once()
        result = self.sender.status(new["id"])
        self.assertEqual(result["rows"][0]["status"], "Accepted")
        self.assertNotIn("code", result)
        self.assertNotIn("fake-test-credential", json.dumps(result))

    def test_expiry(self):
        preview = self.sender.preview(self.rows, {}, "test")
        self.sender.expires = time.monotonic() - 1
        with self.assertRaises(InputError):
            self.sender.confirm(consent(preview))

    def test_run_example_locally(self):
        def encode(data):
            return base64.b64encode(data).decode("ascii")

        request = {
            "mode": "test",
            "sheet": encode(XLSX),
            "files": [{"name": f.name, "data": encode(f.data)} for f in MEDIA.values()],
        }
        preview = prepare(request, self.sender)
        with patch("sender.INTERVAL", 0.04):
            self.sender.confirm(consent(preview))
            self.sender.worker.join(2)
        self.post.assert_not_called()
        rows = self.sender.status(preview["id"])["rows"]
        self.assertEqual([r["status"] for r in rows], ["Simulated"] * 3 + ["Skipped"])
        started = [datetime.fromisoformat(r["started"]) for r in rows[:3]]
        self.assertTrue(
            all((b - a).total_seconds() >= 0.039 for a, b in zip(started, started[1:]))
        )

    def test_stop_and_concurrency(self):
        preview = self.sender.preview(self.rows, {}, "live")
        self.sender.next_send = time.monotonic() + 10
        self.sender.confirm(consent(preview))
        with self.assertRaises(InputError):
            self.sender.preview([], {}, "test")
        self.sender.status(preview["id"], cancel=True)
        self.sender.worker.join(2)
        self.assertEqual(self.sender.status(preview["id"])["state"], "Stopped")
        self.post.assert_not_called()

    def test_failure_stops_queue_without_retries(self):
        self.post.side_effect = SendError("HTTP 429")
        rows = plan((2, CONTACT, False), (3, dict(CONTACT, message="Two"), False))
        p = self.sender.preview(rows, {}, "live")
        self.sender.confirm(consent(p))
        self.sender.worker.join(2)
        self.post.assert_called_once()
        self.assertEqual(
            [r["status"] for r in self.sender.status(p["id"])["rows"]],
            ["Failed", "Stopped"],
        )

    def test_media_reuse_and_document(self):
        rows = plan(
            *[
                (i, dict(CONTACT, message=str(i), attachment=name), False)
                for i, name in enumerate(
                    ["poster.png", "poster.png", "schedule.txt"], 2
                )
            ],
            files=MEDIA,
        )
        self.post.side_effect = ["img-id", "wamid.1", "wamid.2", "doc-id", "wamid.3"]
        preview = self.sender.preview(rows, MEDIA, "live")
        with patch("sender.INTERVAL", 0.01):
            self.sender.confirm(consent(preview))
            self.sender.worker.join(2)
        calls = [c.args for c in self.post.call_args_list]
        self.assertEqual(
            [c[2] for c in calls],
            ["media", "messages", "messages", "media", "messages"],
        )
        self.assertIn(b"Content-Type: image/png", calls[0][4])
        self.assertIn(MEDIA["poster.png"].data, calls[0][4])
        self.assertEqual(
            json.loads(calls[2][4])["image"], {"id": "img-id", "caption": "3"}
        )
        self.assertEqual(
            json.loads(calls[4][4])["document"],
            {"id": "doc-id", "filename": "schedule.txt", "caption": "4"},
        )

    @patch("sender.HTTPSConnection")
    def test_meta_response_handling(self, connect):
        conn = connect.return_value
        response = conn.getresponse.return_value
        response.status = 200
        response.read.return_value = b'{"messages":[{"id":"wamid.test"}]}'
        args = ("12345", "fake", "messages", "application/json", b"{}")
        self.assertEqual(graph_post(*args), "wamid.test")
        self.assertTrue(conn.request.call_args.args[1].endswith("/12345/messages"))
        response.status = 429
        response.read.return_value = b'{"error":{"code":130429,"message":"private"}}'
        with self.assertRaisesRegex(SendError, "130429") as caught:
            graph_post(*args)
        self.assertNotIn("private", str(caught.exception))
        conn.request.side_effect = TimeoutError()
        with self.assertRaisesRegex(SendError, "Unconfirmed"):
            graph_post(*args)
