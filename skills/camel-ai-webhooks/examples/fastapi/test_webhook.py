import base64
import hashlib
import hmac
import json
import time

import pytest
from fastapi.testclient import TestClient

# camelRun v2 secrets are used verbatim: no "whsec_" prefix, no base64 decode.
SECRET = "camelrun_test_secret"

import main  # noqa: E402

client = TestClient(main.app)

EVENT_TYPES = [
    "run.completed",
    "run.failed",
    "run.cancelled",
    "run.input_required",
    "agent.dream_completed",
    "voice.session.started",
    "voice.utterance",
    "voice.agent.replied",
    "voice.session.ended",
    "usage.recorded",
]


@pytest.fixture(autouse=True)
def _env(monkeypatch):
    monkeypatch.setenv("CAMEL_AI_WEBHOOK_SECRET", SECRET)
    main.processed_event_ids.clear()


def sign(timestamp: str, body: str, secret: str = SECRET) -> str:
    return hmac.new(
        secret.encode(), f"{timestamp}.{body}".encode(), hashlib.sha256
    ).hexdigest()


def make_event(event_type: str = "run.completed", event_id: str = "evt_test_123") -> str:
    return json.dumps(
        {
            "id": event_id,
            "type": event_type,
            "tenantId": "tnt_test",
            "createdAt": int(time.time() * 1000),
            "data": {"agentId": "agt_test", "runId": "run_test"},
        }
    )


def signed_headers(
    body: str,
    event_id: str = "evt_test_123",
    event_type: str = "run.completed",
    timestamp: int = None,
    secret: str = SECRET,
) -> dict:
    ts = str(int(time.time()) if timestamp is None else timestamp)
    return {
        "x-camelrun-signature": f"t={ts},v1={sign(ts, body, secret)}",
        "x-camelrun-event": event_type,
        "x-camelrun-delivery": event_id,
        "x-camelrun-timestamp": ts,
    }


def post(body: str, headers: dict, content_type: str = "application/json"):
    return client.post(
        "/webhooks/camel-ai",
        content=body.encode(),
        headers={"content-type": content_type, **headers},
    )


class TestSignatureConstruction:
    """Known-answer tests pinning the exact v2 signing scheme."""

    def test_matches_fixed_hex_vector(self):
        # Pins the signed string f"{t}.{raw_body}", HMAC-SHA256 and hex
        # encoding against a fixed vector shared with the JS examples. If any
        # of those three change this fails, even though every status-code test
        # below would still pass.
        body = (
            '{"id":"evt_kat","type":"run.completed","tenantId":"tnt_kat",'
            '"createdAt":1763760000000,"data":{}}'
        )
        expected = "ba59f5f856f2e608e0d8fbf4f3432c369a686e35257bf1a12c885af87371bbfa"

        assert sign("1763760000", body) == expected

        # Window disabled so the fixed 2025 timestamp stays verifiable.
        assert main.verify_camel_run_webhook(
            body.encode(), f"t=1763760000,v1={expected}", SECRET, max_age_seconds=None
        )

    def test_secret_used_verbatim_not_base64_decoded(self):
        body = make_event()
        ts = str(int(time.time()))
        # The v1 key derivation: base64-decode the secret.
        decoded_key = base64.b64decode(SECRET + "==", validate=False)
        wrong = hmac.new(
            decoded_key, f"{ts}.{body}".encode(), hashlib.sha256
        ).hexdigest()

        assert not main.verify_camel_run_webhook(
            body.encode(), f"t={ts},v1={wrong}", SECRET
        )

    def test_rejects_base64_digest_which_is_the_v1_encoding(self):
        body = make_event()
        ts = str(int(time.time()))
        b64 = base64.b64encode(
            hmac.new(SECRET.encode(), f"{ts}.{body}".encode(), hashlib.sha256).digest()
        ).decode()

        assert not main.verify_camel_run_webhook(
            body.encode(), f"t={ts},v1={b64}", SECRET
        )

    def test_does_not_sign_the_event_id(self):
        body = make_event("run.completed", "evt_threepart")
        ts = str(int(time.time()))
        three_part = hmac.new(
            SECRET.encode(), f"evt_threepart.{ts}.{body}".encode(), hashlib.sha256
        ).hexdigest()

        assert not main.verify_camel_run_webhook(
            body.encode(), f"t={ts},v1={three_part}", SECRET
        )


class TestWebhookHandler:
    def test_accepts_valid_signed_delivery(self):
        body = make_event()
        res = post(body, signed_headers(body, event_id="evt_valid_1"))
        assert res.status_code == 200
        assert res.json() == {"received": True}

    @pytest.mark.parametrize("event_type", EVENT_TYPES)
    def test_handles_event_type(self, event_type):
        event_id = f"evt_{event_type}"
        body = make_event(event_type, event_id)
        res = post(body, signed_headers(body, event_id=event_id, event_type=event_type))
        assert res.status_code == 200

    def test_accepts_any_content_type(self):
        body = make_event("run.failed", "evt_ct_1")
        res = post(body, signed_headers(body, event_id="evt_ct_1"), "text/plain")
        assert res.status_code == 200

    def test_tolerates_spaces_around_signature_parts(self):
        body = make_event("run.cancelled", "evt_spaces_1")
        ts = str(int(time.time()))
        res = post(
            body,
            {
                "x-camelrun-signature": f"t = {ts} , v1 = {sign(ts, body)}",
                "x-camelrun-delivery": "evt_spaces_1",
            },
        )
        assert res.status_code == 200

    def test_accepts_uppercase_hex_signature(self):
        body = make_event("usage.recorded", "evt_upper_1")
        ts = str(int(time.time()))
        res = post(
            body,
            {
                "x-camelrun-signature": f"t={ts},v1={sign(ts, body).upper()}",
                "x-camelrun-delivery": "evt_upper_1",
            },
        )
        assert res.status_code == 200

    def test_rejects_tampered_body(self):
        body = make_event()
        headers = signed_headers(body, event_id="evt_tamper_1")
        res = post(body.replace("run.completed", "run.failed"), headers)
        assert res.status_code == 400

    def test_rejects_other_endpoint_secret(self):
        body = make_event()
        res = post(
            body,
            signed_headers(
                body, event_id="evt_other_1", secret="some_other_endpoint_secret"
            ),
        )
        assert res.status_code == 400

    def test_rejects_stale_timestamp(self):
        body = make_event()
        old = int(time.time()) - 600
        res = post(body, signed_headers(body, event_id="evt_old_1", timestamp=old))
        assert res.status_code == 400

    def test_rejects_moved_timestamp(self):
        # Signature valid for its own t, but t moved forward: the digest no
        # longer matches because t is part of the signed string.
        body = make_event()
        ts = int(time.time())
        res = post(
            body,
            {
                "x-camelrun-signature": f"t={ts},v1={sign(str(ts - 600), body)}",
                "x-camelrun-delivery": "evt_moved_1",
            },
        )
        assert res.status_code == 400

    def test_rejects_missing_signature_header(self):
        res = post(make_event(), {})
        assert res.status_code == 400

    def test_rejects_signature_header_without_v1(self):
        body = make_event()
        ts = str(int(time.time()))
        res = post(body, {"x-camelrun-signature": f"t={ts}"})
        assert res.status_code == 400

    def test_rejects_non_numeric_timestamp(self):
        body = make_event()
        res = post(
            body, {"x-camelrun-signature": f"t=not-a-number,v1={sign('0', body)}"}
        )
        assert res.status_code == 400

    def test_rejects_non_hex_signature(self):
        body = make_event()
        ts = str(int(time.time()))
        res = post(body, {"x-camelrun-signature": f"t={ts},v1=zzzz"})
        assert res.status_code == 400

    def test_rejects_v1_standard_webhooks_headers(self):
        body = make_event()
        ts = str(int(time.time()))
        digest = base64.b64encode(
            hmac.new(
                SECRET.encode(), f"evt_v1.{ts}.{body}".encode(), hashlib.sha256
            ).digest()
        ).decode()
        res = post(
            body,
            {
                "webhook-id": "evt_v1",
                "webhook-timestamp": ts,
                "webhook-signature": f"v1,{digest}",
            },
        )
        assert res.status_code == 400

    def test_rejects_signed_non_json_body(self):
        body = "not json at all"
        ts = str(int(time.time()))
        res = post(
            body,
            {
                "x-camelrun-signature": f"t={ts},v1={sign(ts, body)}",
                "x-camelrun-delivery": "evt_notjson",
            },
        )
        assert res.status_code == 400

    def test_rejects_signed_json_array(self):
        body = "[]"
        ts = str(int(time.time()))
        res = post(
            body,
            {
                "x-camelrun-signature": f"t={ts},v1={sign(ts, body)}",
                "x-camelrun-delivery": "evt_array",
            },
        )
        assert res.status_code == 400

    def test_acknowledges_retry_without_reprocessing(self):
        body = make_event("run.completed", "evt_dup_1")
        headers = signed_headers(body, event_id="evt_dup_1")
        first = post(body, headers)
        second = post(body, headers)
        assert first.status_code == 200
        assert second.json() == {"received": True, "duplicate": True}

    def test_fails_closed_without_secret(self, monkeypatch):
        body = make_event()
        headers = signed_headers(body, event_id="evt_nosecret")
        monkeypatch.delenv("CAMEL_AI_WEBHOOK_SECRET", raising=False)
        res = post(body, headers)
        assert res.status_code == 500
