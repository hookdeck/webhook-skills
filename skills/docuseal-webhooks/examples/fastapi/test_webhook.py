import base64
import hashlib
import hmac
import json
import time

import pytest
from fastapi.testclient import TestClient

from main import app, verify_docuseal_signature

# DocuSeal secrets are 'whsec_' + base64 of 24 random bytes, used WHOLE as the HMAC key.
# This synthetic one is 'whsec_' + base64('docuseal-test-secret-key').
SECRET = "whsec_ZG9jdXNlYWwtdGVzdC1zZWNyZXQta2V5"

# Payloads trimmed from the examples in DocuSeal's webhook API reference
FORM_COMPLETED = {
    "event_type": "form.completed",
    "timestamp": "2023-09-24T13:48:36Z",
    "data": {
        "id": 1,
        "submission_id": 12,
        "email": "john.doe@example.com",
        "status": "completed",
        "documents": [{"name": "sample-document", "url": "https://docuseal.com/file/eyJfcmFpbHMiOnsib/sample-document.pdf"}],
    },
}
SUBMISSION_COMPLETED = {
    "event_type": "submission.completed",
    "timestamp": "2024-05-26T17:40:01.518Z",
    "data": {"id": 1, "name": "Sample Submission", "status": "completed", "submitters": []},
}
TEMPLATE_CREATED = {
    "event_type": "template.created",
    "timestamp": "2024-05-26T16:59:47.237Z",
    "data": {"id": 1, "slug": "UwRU9ir5dvhSRY", "name": "Sample Document"},
}


@pytest.fixture(autouse=True)
def secret(monkeypatch):
    monkeypatch.setenv("DOCUSEAL_WEBHOOK_SECRET", SECRET)
    monkeypatch.delenv("DOCUSEAL_WEBHOOK_TOLERANCE_SECONDS", raising=False)


@pytest.fixture
def client():
    return TestClient(app)


def now() -> int:
    return int(time.time())


def sign(body: bytes, timestamp: int | None = None, key: bytes | str = SECRET) -> str:
    """DocuSeal signs "<timestamp>.<raw body>" and sends "<timestamp>.<hex>"."""
    ts = now() if timestamp is None else timestamp
    key_bytes = key.encode() if isinstance(key, str) else key
    return f"{ts}." + hmac.new(key_bytes, f"{ts}.".encode() + body, hashlib.sha256).hexdigest()


def send(client, body, signature="auto", content_type="application/json"):
    raw = body if isinstance(body, bytes) else json.dumps(body).encode()
    headers = {"content-type": content_type}
    if signature == "auto":
        signature = sign(raw)
    if signature is not None:
        headers["x-docuseal-signature"] = signature
    return client.post("/webhooks/docuseal", content=raw, headers=headers)


class TestValidEvents:
    def test_form_completed(self, client, capsys):
        res = send(client, FORM_COMPLETED)
        assert res.status_code == 200
        assert res.json() == {"received": True}
        out = capsys.readouterr().out
        assert "form.completed: submitter 1 <john.doe@example.com> on submission 12 (1 document(s))" in out

    def test_submission_and_template(self, client, capsys):
        assert send(client, SUBMISSION_COMPLETED).status_code == 200
        assert send(client, TEMPLATE_CREATED).status_code == 200
        out = capsys.readouterr().out
        assert "submission.completed: submission 1 (completed)" in out
        assert 'template.created: template 1 "Sample Document"' in out

    def test_unhandled_event(self, client, capsys):
        assert send(client, {"event_type": "form.something_new", "data": {}}).status_code == 200
        assert "Unhandled DocuSeal event: form.something_new" in capsys.readouterr().out

    def test_exact_bytes_and_any_content_type(self, client):
        raw = '{\n  "event_type": "form.viewed",\n  "data":   {"id": 3, "email": "zoë@example.com"}\n}'.encode()
        assert send(client, raw).status_code == 200
        assert send(client, raw, content_type="text/plain").status_code == 200

    def test_no_window_by_default(self, client):
        raw = json.dumps(FORM_COMPLETED).encode()
        assert send(client, raw, signature=sign(raw, now() - 86400)).status_code == 200
        assert send(client, raw, signature=sign(raw, 1700000000)).status_code == 200

    def test_zero_tolerance_means_no_window(self, client, monkeypatch):
        monkeypatch.setenv("DOCUSEAL_WEBHOOK_TOLERANCE_SECONDS", "0")
        raw = json.dumps(FORM_COMPLETED).encode()
        assert send(client, raw, signature=sign(raw, now() - 86400)).status_code == 200

    def test_timestamp_within_configured_window(self, client, monkeypatch):
        monkeypatch.setenv("DOCUSEAL_WEBHOOK_TOLERANCE_SECONDS", "300")
        raw = json.dumps(FORM_COMPLETED).encode()
        assert send(client, raw, signature=sign(raw, now() - 240)).status_code == 200


class TestSignatureRejection:
    def test_missing_or_empty(self, client):
        assert send(client, FORM_COMPLETED, signature=None).status_code == 401
        assert send(client, FORM_COMPLETED, signature="").status_code == 401

    def test_wrong_secret(self, client):
        raw = json.dumps(FORM_COMPLETED).encode()
        assert send(client, raw, signature=sign(raw, key="whsec_another")).status_code == 401

    def test_secret_used_whole(self, client):
        raw = json.dumps(FORM_COMPLETED).encode()
        bare = SECRET[len("whsec_"):]
        assert send(client, raw, signature=sign(raw, key=bare)).status_code == 401
        assert send(client, raw, signature=sign(raw, key=base64.b64decode(bare))).status_code == 401

    def test_tampered_body(self, client):
        raw = json.dumps(FORM_COMPLETED).encode()
        tampered = raw.replace(b"completed", b"declined")
        assert send(client, tampered, signature=sign(raw)).status_code == 401

    def test_tampered_timestamp(self, client):
        raw = json.dumps(FORM_COMPLETED).encode()
        ts, hex_digest = sign(raw).split(".")
        assert send(client, raw, signature=f"{int(ts) + 1}.{hex_digest}").status_code == 401

    def test_body_only_signature(self, client):
        raw = json.dumps(FORM_COMPLETED).encode()
        body_only = hmac.new(SECRET.encode(), raw, hashlib.sha256).hexdigest()
        assert send(client, raw, signature=f"{now()}.{body_only}").status_code == 401

    def test_malformed_headers(self, client):
        raw = json.dumps(FORM_COMPLETED).encode()
        ts, hex_digest = sign(raw).split(".")
        malformed = [
            hex_digest,
            ts,
            f"{ts}:{hex_digest}",
            f"t={ts}.{hex_digest}",
            f"-{ts}.{hex_digest}",
            f"{ts}.{hex_digest.upper()}",
            f"{ts}.{hex_digest[:-1]}",
            f"{ts}.{hex_digest}0",
            f"{ts}.{hex_digest}.{hex_digest}",
        ]
        for signature in malformed:
            assert send(client, raw, signature=signature).status_code == 401

    @pytest.mark.parametrize("offset", [-301, 301])
    def test_timestamp_outside_configured_window(self, client, monkeypatch, offset):
        monkeypatch.setenv("DOCUSEAL_WEBHOOK_TOLERANCE_SECONDS", "300")
        raw = json.dumps(FORM_COMPLETED).encode()
        assert send(client, raw, signature=sign(raw, now() + offset)).status_code == 401


class TestBodyHandling:
    @pytest.mark.parametrize(
        "raw", [b"not json", b"null", b"[1,2]", b'{"data":{}}', b'{"event_type":"form.viewed"}', b'{"event_type":7,"data":{}}']
    )
    def test_invalid_body(self, client, raw):
        assert send(client, raw).status_code == 400

    def test_wrong_typed_fields_are_ignored(self, client):
        weird = {"event_type": "form.declined", "data": {"id": {"x": 1}, "email": 5, "decline_reason": [], "documents": "x"}}
        assert send(client, weird).status_code == 200

    def test_secret_not_configured(self, client, monkeypatch):
        monkeypatch.delenv("DOCUSEAL_WEBHOOK_SECRET")
        assert send(client, FORM_COMPLETED).status_code == 500


class TestVerifyFunction:
    def test_clock(self):
        body = b'{"event_type":"form.viewed","data":{}}'
        header = sign(body, 1700000000)
        assert verify_docuseal_signature(body, header, SECRET, 300, now=1700000000) == (True, None)
        assert verify_docuseal_signature(body, header, SECRET, 300, now=1700000300)[0] is True
        assert verify_docuseal_signature(body, header, SECRET, 300, now=1700000301) == (
            False,
            "Timestamp outside the tolerance window",
        )
        # No tolerance (the default): any timestamp passes once the HMAC matches
        assert verify_docuseal_signature(body, header, SECRET, now=1800000000) == (True, None)
        assert verify_docuseal_signature(body, header + "\n", SECRET, now=1700000000)[0] is False
        assert verify_docuseal_signature(body, None, SECRET) == (False, "Missing signature header")
        # re.ASCII: non-ASCII digits are not accepted as a timestamp
        assert verify_docuseal_signature(body, "١٢٣." + "a" * 64, SECRET)[1] == "Malformed signature header"
