import hashlib
import hmac
import json
import os
import time

import pytest
from fastapi.testclient import TestClient

# Outline generates secrets as 'ol_whs_' + 32 random characters; the whole
# string (prefix included) is the HMAC key.
SECRET = "ol_whs_abcdefghijklmnopqrstuvwxyz012345"
os.environ["OUTLINE_WEBHOOK_SECRET"] = SECRET
os.environ.pop("OUTLINE_WEBHOOK_TOLERANCE_SECONDS", None)

from main import app, verify_outline_signature  # noqa: E402

client = TestClient(app)

# Shape of Outline's presentWebhook() envelope
DELIVERY = {
    "id": "5f2b6a4e-0d55-4c43-9a0b-3c8f0f1f6a11",
    "actorId": "0a9c8f3e-6c1d-4b2e-8f4a-1b2c3d4e5f60",
    "webhookSubscriptionId": "7d3e2c1b-9a8f-4e5d-b6c7-0f1e2d3c4b5a",
    "createdAt": "2026-12-15T12:00:00.000Z",
    "event": "documents.publish",
    "payload": {
        "id": "b1c2d3e4-f5a6-4b7c-8d9e-0f1a2b3c4d5e",
        "model": {
            "id": "b1c2d3e4-f5a6-4b7c-8d9e-0f1a2b3c4d5e",
            "title": "Onboarding guide",
            "url": "/doc/onboarding-guide-AbC123xyZ9",
        },
    },
}
# Compact separators match JSON.stringify, which is what Outline sends
BODY = json.dumps(DELIVERY, separators=(",", ":")).encode()


def outline_signature(body: bytes, ts=None, secret: str = SECRET) -> str:
    """Mirrors Outline's WebhookSubscription.signature(): t=<ms>,s=hex(HMAC(secret, f"{t}.{body}"))."""
    if ts is None:
        ts = int(time.time() * 1000)
    sig = hmac.new(secret.encode(), f"{ts}.".encode() + body, hashlib.sha256).hexdigest()
    return f"t={ts},s={sig}"


def send(body: bytes, header="__auto__", content_type="application/json"):
    headers = {"Content-Type": content_type}
    if header == "__auto__":
        header = outline_signature(body)
    if header is not None:
        headers["Outline-Signature"] = header
    return client.post("/webhooks/outline", content=body, headers=headers)


class TestVerifyOutlineSignature:
    ts = 1765800000000

    def test_accepts_outline_algorithm(self):
        assert verify_outline_signature(BODY, outline_signature(BODY, self.ts), SECRET) == (True, None)

    def test_fixed_regression_vector(self):
        # Computed with Outline's algorithm for this payload, timestamp and secret
        # (not a vendor-published vector).
        header = "t=1765800000000,s=fc5f0fcc5cdac8d89738df789b912a2ec6246f3c6f437b3f5b82bf24473e8ad6"
        assert verify_outline_signature(BODY, header, SECRET)[0]

    def test_accepts_uppercase_hex(self):
        t, s = outline_signature(BODY, self.ts).split(",s=")
        assert verify_outline_signature(BODY, f"{t},s={s.upper()}", SECRET)[0]

    def test_rejects_tampered_body(self):
        header = outline_signature(BODY, self.ts)
        assert verify_outline_signature(BODY.replace(b"Onboarding", b"Offboarding"), header, SECRET) == (False, "Invalid signature")

    def test_rejects_wrong_secret(self):
        header = outline_signature(BODY, self.ts, "ol_whs_another_secret_0000000000000")
        assert verify_outline_signature(BODY, header, SECRET) == (False, "Invalid signature")

    def test_rejects_changed_timestamp(self):
        header = outline_signature(BODY, self.ts).replace(f"t={self.ts}", f"t={self.ts + 1}")
        assert not verify_outline_signature(BODY, header, SECRET)[0]

    def test_keeps_prefix_in_key(self):
        header = outline_signature(BODY, self.ts, SECRET[len("ol_whs_"):])
        assert not verify_outline_signature(BODY, header, SECRET)[0]

    def test_rejects_missing_header_or_secret(self):
        assert verify_outline_signature(BODY, None, SECRET) == (False, "Missing Outline-Signature header")
        assert verify_outline_signature(BODY, "", SECRET) == (False, "Missing Outline-Signature header")
        assert verify_outline_signature(BODY, outline_signature(BODY), None) == (False, "Webhook secret not configured")

    def test_rejects_malformed_headers(self):
        header = outline_signature(BODY, self.ts)
        sig = header.split(",s=")[1]
        for value in [
            sig,
            f"s={sig},t={self.ts}",
            f"t={self.ts}, s={sig}",
            f" {header}",
            header + "\n",
            f"t={self.ts},s={sig[:-1]}",
            f"t={self.ts},s={sig}00",
            f"t={self.ts},s={sig[:-1]}g",
            f"t=abc,s={sig}",
            f"t=١٢٣,s={sig}",  # non-ASCII digits
            f"t={self.ts},v1={sig}",
            f"{header},{header}",
            "é" * 70,
        ]:
            assert verify_outline_signature(BODY, value, SECRET) == (False, "Malformed Outline-Signature header"), value

    def test_timestamp_ignored_without_tolerance(self):
        old = outline_signature(BODY, 1000)
        assert verify_outline_signature(BODY, old, SECRET)[0]
        assert verify_outline_signature(BODY, old, SECRET, 0)[0]

    def test_millisecond_tolerance_when_enabled(self):
        now = self.ts
        assert verify_outline_signature(BODY, outline_signature(BODY, now - 299000), SECRET, 300, now)[0]
        assert verify_outline_signature(BODY, outline_signature(BODY, now - 301000), SECRET, 300, now) == (
            False,
            "Timestamp outside tolerance",
        )
        assert not verify_outline_signature(BODY, outline_signature(BODY, now + 301000), SECRET, 300, now)[0]


class TestWebhookEndpoint:
    def test_valid_webhook(self):
        res = send(BODY)
        assert res.status_code == 200
        assert res.json() == {"received": True}

    def test_any_content_type(self):
        assert send(BODY, content_type="text/plain").status_code == 200

    def test_bytes_that_do_not_survive_reserialization(self):
        raw = '{ "id": "d1",  "event": "documents.update", "payload": { "id": "x", "model": { "title": "Café ☕" } } }'.encode()
        assert send(raw).status_code == 200

    def test_old_timestamp_accepted_by_default(self):
        assert send(BODY, header=outline_signature(BODY, 1700000000000)).status_code == 200

    def test_tampered_body(self):
        assert send(BODY.replace(b"Onboarding", b"Offboarding"), header=outline_signature(BODY)).status_code == 401

    def test_wrong_secret(self):
        assert send(BODY, header=outline_signature(BODY, secret="ol_whs_wrong")).status_code == 401

    def test_malformed_header(self):
        assert send(BODY, header="not-a-signature").status_code == 401

    def test_missing_header(self):
        # A webhook saved without a secret sends no Outline-Signature header
        assert send(BODY, header=None).status_code == 401

    def test_signed_non_json_body(self):
        assert send(b"not json").status_code == 400

    def test_secret_not_configured(self, monkeypatch):
        monkeypatch.delenv("OUTLINE_WEBHOOK_SECRET")
        assert send(BODY).status_code == 500

    @pytest.mark.parametrize(
        "event",
        [
            "documents.create", "documents.publish", "documents.update", "documents.delete",
            "collections.create", "comments.create", "users.create", "something.new",
        ],
    )
    def test_acknowledges_events(self, event):
        body = json.dumps({**DELIVERY, "event": event}).encode()
        assert send(body).status_code == 200

    def test_null_model(self):
        body = json.dumps({**DELIVERY, "event": "documents.delete", "payload": {"id": "gone", "model": None}}).encode()
        assert send(body).status_code == 200


class TestTolerance:
    @pytest.fixture(autouse=True)
    def tolerance(self, monkeypatch):
        monkeypatch.setenv("OUTLINE_WEBHOOK_TOLERANCE_SECONDS", "300")

    def test_fresh_timestamp(self):
        assert send(BODY).status_code == 200

    def test_stale_timestamp_rejected_even_when_signed(self):
        stale = int(time.time() * 1000) - 3600 * 1000
        assert send(BODY, header=outline_signature(BODY, stale)).status_code == 401
