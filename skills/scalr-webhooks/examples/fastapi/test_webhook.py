import hashlib
import hmac
import json
import os
import time
from email.utils import formatdate

import pytest
from fastapi.testclient import TestClient

SECRET = "test_secret_key"
os.environ["SCALR_WEBHOOK_SECRET"] = SECRET
os.environ.pop("SCALR_WEBHOOK_TOLERANCE_SECONDS", None)

from main import app, verify_scalr_signature, is_date_fresh  # noqa: E402

client = TestClient(app)

# Trimmed from the example payload in Scalr's webhook docs
RUN_PAYLOAD = {
    "environment": {"id": "env-u0b83rvjmsjk123", "name": "Research-Development"},
    "event-name": "run:completed",
    "payload-version": 1,
    "run": {
        "id": "run-v0oe5ki1pnaptv123",
        "status": "applied",
        "source": "dashboard-workspace",
        "url": "https://example.scalr.io/v2/e/env-u0b83rvjmsjk123/workspaces/ws-v0oapbepcjdj9d123/runs/run-v0oe5ki1pnaptv123/",
    },
    "variables": {"some_variable": "some_value"},
    "webhook": {"id": "wh-v0o8vscu2ccgva123", "name": "dev"},
    "workspace": {"id": "ws-v0oapbepcjdj9d123", "name": "blue_green"},
}
BODY = json.dumps(RUN_PAYLOAD).encode()
FIXED_DATE = "Tue, 14 Nov 2023 22:13:20 GMT"
FIXED_NOW = 1700000000.0  # FIXED_DATE as a Unix timestamp


def http_date(ts: float) -> str:
    return formatdate(ts, usegmt=True)


def sign(body: bytes, date: str, key: str = SECRET) -> str:
    """hex(HMAC-SHA256(secret, rawBody + Date)), no separator."""
    return hmac.new(key.encode(), body + date.encode("latin-1"), hashlib.sha256).hexdigest()


def send(body: bytes, date="__now__", signature="__auto__", content_type="application/json"):
    if date == "__now__":
        date = http_date(time.time())
    headers = {"Content-Type": content_type}
    if signature == "__auto__":
        signature = sign(body, date or "")
    if signature is not None:
        headers["X-Signature"] = signature
    if date is not None:
        headers["Date"] = date
    return client.post("/webhooks/scalr", content=body, headers=headers)


class TestVerifyScalrSignature:
    def test_known_answer_from_scalr_sample_algorithm(self):
        # hmac.new(b'this-is-secret-key', body + date.encode(), hashlib.sha256).hexdigest()
        raw = b'{"event-name":"run:completed"}'
        expected = "0cbfc74ded5665ffe82f5de8893591d9d2257c35beb3ed77e394ce53f4ec331b"
        assert verify_scalr_signature(raw, expected, FIXED_DATE, "this-is-secret-key")

    def test_accepts_valid_signature(self):
        assert verify_scalr_signature(BODY, sign(BODY, FIXED_DATE), FIXED_DATE, SECRET)

    def test_rejects_wrong_secret(self):
        assert not verify_scalr_signature(BODY, sign(BODY, FIXED_DATE, "wrong_secret"), FIXED_DATE, SECRET)

    def test_rejects_tampered_body(self):
        assert not verify_scalr_signature(b"{}", sign(BODY, FIXED_DATE), FIXED_DATE, SECRET)

    def test_rejects_different_date(self):
        assert not verify_scalr_signature(
            BODY, sign(BODY, FIXED_DATE), "Tue, 14 Nov 2023 22:13:21 GMT", SECRET
        )

    def test_rejects_date_first_or_separator(self):
        before = hmac.new(SECRET.encode(), FIXED_DATE.encode() + BODY, hashlib.sha256).hexdigest()
        dotted = hmac.new(SECRET.encode(), BODY + b"." + FIXED_DATE.encode(), hashlib.sha256).hexdigest()
        assert not verify_scalr_signature(BODY, before, FIXED_DATE, SECRET)
        assert not verify_scalr_signature(BODY, dotted, FIXED_DATE, SECRET)

    def test_rejects_missing_values(self):
        sig = sign(BODY, FIXED_DATE)
        assert not verify_scalr_signature(BODY, None, FIXED_DATE, SECRET)
        assert not verify_scalr_signature(BODY, "", FIXED_DATE, SECRET)
        assert not verify_scalr_signature(BODY, sig, None, SECRET)
        assert not verify_scalr_signature(BODY, sig, "", SECRET)
        assert not verify_scalr_signature(BODY, sig, FIXED_DATE, None)
        assert not verify_scalr_signature(BODY, sig, FIXED_DATE, "")

    def test_rejects_malformed_signatures(self):
        sig = sign(BODY, FIXED_DATE)
        assert not verify_scalr_signature(BODY, sig[:-1], FIXED_DATE, SECRET)
        assert not verify_scalr_signature(BODY, sig + "0", FIXED_DATE, SECRET)
        assert not verify_scalr_signature(BODY, sig[:63] + "g", FIXED_DATE, SECRET)
        assert not verify_scalr_signature(BODY, "sha256=" + sig, FIXED_DATE, SECRET)
        assert not verify_scalr_signature(BODY, sig + "\n", FIXED_DATE, SECRET)
        assert not verify_scalr_signature(BODY, sig.upper(), FIXED_DATE, SECRET)
        assert not verify_scalr_signature(BODY, "é" * 64, FIXED_DATE, SECRET)


class TestIsDateFresh:
    def test_off_by_default(self):
        assert is_date_fresh("Mon, 01 Jan 2001 00:00:00 GMT", None, FIXED_NOW)
        assert is_date_fresh("Mon, 01 Jan 2001 00:00:00 GMT", 0, FIXED_NOW)

    def test_parses_rfc7231_date_when_enabled(self):
        assert is_date_fresh(FIXED_DATE, 300, FIXED_NOW)
        assert is_date_fresh(http_date(FIXED_NOW - 299), 300, FIXED_NOW)
        assert not is_date_fresh(http_date(FIXED_NOW - 301), 300, FIXED_NOW)
        assert not is_date_fresh(http_date(FIXED_NOW + 301), 300, FIXED_NOW)

    def test_rejects_other_formats_when_enabled(self):
        assert not is_date_fresh("2023-11-14T22:13:20Z", 300, FIXED_NOW)
        assert not is_date_fresh("1700000000", 300, FIXED_NOW)
        assert not is_date_fresh("not a date", 300, FIXED_NOW)


class TestWebhookEndpoint:
    def test_valid_webhook(self):
        res = send(BODY)
        assert res.status_code == 200
        assert res.json() == {"received": True}

    def test_any_content_type(self):
        assert send(BODY, content_type="text/plain").status_code == 200

    def test_bytes_that_do_not_survive_reserialization(self):
        raw = '{ "event-name": "run:completed",  "run": { "id": "run-1", "message": "déployé" } }'.encode()
        assert send(raw).status_code == 200

    def test_old_date_accepted_by_default(self):
        assert send(BODY, date=FIXED_DATE).status_code == 200

    def test_tampered_body(self):
        date = http_date(time.time())
        tampered = BODY.replace(b"applied", b"errored")
        assert send(tampered, date=date, signature=sign(BODY, date)).status_code == 401

    def test_wrong_secret(self):
        date = http_date(time.time())
        assert send(BODY, date=date, signature=sign(BODY, date, "wrong_secret")).status_code == 401

    def test_malformed_signature(self):
        assert send(BODY, signature="not-hex").status_code == 401

    def test_missing_signature(self):
        assert send(BODY, signature=None).status_code == 401

    def test_missing_date(self):
        assert send(BODY, date=None, signature=sign(BODY, "")).status_code == 401

    def test_signed_non_json_body(self):
        assert send(b"not json").status_code == 400

    @pytest.mark.parametrize(
        "event_name", ["run:completed", "run:errored", "run:needs_attention", "something:new"]
    )
    def test_acknowledges_events(self, event_name):
        body = json.dumps({**RUN_PAYLOAD, "event-name": event_name}).encode()
        assert send(body).status_code == 200


class TestTolerance:
    @pytest.fixture(autouse=True)
    def tolerance(self, monkeypatch):
        monkeypatch.setenv("SCALR_WEBHOOK_TOLERANCE_SECONDS", "300")

    def test_fresh_date(self):
        assert send(BODY).status_code == 200

    def test_stale_date_rejected_even_when_signed(self):
        assert send(BODY, date=http_date(time.time() - 3600)).status_code == 401
