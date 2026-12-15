import base64
import hashlib
import hmac
import json
import os
import time

import pytest
from fastapi.testclient import TestClient

# Port signs with the organization's client secret (used as UTF-8, no decoding).
SECRET = "test_port_client_secret"
os.environ["PORT_IO_WEBHOOK_SECRET"] = SECRET
os.environ.pop("PORT_IO_WEBHOOK_TOLERANCE_SECONDS", None)

from main import app, verify_port_signature, is_timestamp_fresh, get_port_event_type  # noqa: E402

client = TestClient(app)

# Self-service action run with Port's default body mapping:
# { "{{ spreadValue() }}": "{{ .inputs }}", "port_context": { "runId": "{{ .run.id }}", ... } }
ACTION_PAYLOAD = {
    "service_name": "payments-api",
    "language": "Python",
    "port_context": {"runId": "r_Q0YotCZMKxDLdlaU", "action": "scaffold_microservice"},
}

ENTITY_AFTER = {
    "identifier": "example-service-identifier",
    "title": "Example service renamed",
    "blueprint": "service",
    "team": ["Rocket"],
    "properties": {"language": "Python", "repo": "https://github.com/some-org/example-service"},
    "relations": {},
}
ENTITY_BEFORE = {
    **ENTITY_AFTER,
    "title": "Example service",
    "properties": {**ENTITY_AFTER["properties"], "language": "TypeScript"},
}
RUN_AFTER = {
    "id": "r_Q0YotCZMKxDLdlaU",
    "status": "IN_PROGRESS",
    "action": {"identifier": "scaffold_microservice", "title": "Scaffold a microservice"},
    "source": "UI",
    "properties": {},
}


def automation_payload(resource_type, action, before, after):
    """Automation with { "port_context": { "runId": "{{ .run.id }}" }, "event": "{{ .event }}" }"""
    if resource_type == "entity":
        context = {
            "blueprintIdentifier": "service",
            "entityIdentifier": ENTITY_AFTER["identifier"],
            "propertyIdentifier": None,
        }
    else:
        context = {"action": {"identifier": "scaffold_microservice", "title": "Scaffold a microservice"}}
    return {
        "port_context": {"runId": "r_k86OUzq80jRlxFV0"},
        "event": {
            "action": action,
            "resourceType": resource_type,
            "trigger": {
                "by": {"orgId": "org_XXXXXXXXXXXXXXXX", "userId": "auth0|xxxxxxxxxxxxxxxxxxxxxxxx"},
                "origin": "UI",
                "at": "2024-06-09T12:28:18.477Z",
            },
            "context": context,
            "diff": {"before": before, "after": after},
        },
    }


ENTITY_UPDATED = automation_payload("entity", "UPDATE", ENTITY_BEFORE, ENTITY_AFTER)
ENTITY_CREATED = automation_payload("entity", "CREATE", None, ENTITY_AFTER)
ENTITY_DELETED = automation_payload("entity", "DELETE", ENTITY_BEFORE, None)
RUN_CREATED = automation_payload("run", "CREATE", None, RUN_AFTER)
RUN_UPDATED = automation_payload("run", "UPDATE", RUN_AFTER, {**RUN_AFTER, "status": "SUCCESS"})

BODY = json.dumps(ENTITY_UPDATED).encode()


def sign(body: bytes, timestamp: str, key: str = SECRET) -> str:
    """'v1,' + base64(HMAC-SHA256(secret, f"{timestamp}.{rawBody}"))."""
    digest = hmac.new(key.encode(), b"".join([timestamp.encode(), b".", body]), hashlib.sha256).digest()
    return "v1," + base64.b64encode(digest).decode()


def now_seconds() -> str:
    return str(int(time.time()))


def send(body: bytes, timestamp="__now__", signature="__auto__", content_type="application/json"):
    if timestamp == "__now__":
        timestamp = now_seconds()
    headers = {"Content-Type": content_type}
    if signature == "__auto__":
        signature = sign(body, timestamp or "")
    if signature is not None:
        headers["x-port-signature"] = signature
    if timestamp is not None:
        headers["x-port-timestamp"] = timestamp
    return client.post("/webhooks/port-io", content=body, headers=headers)


class TestVerifyPortSignature:
    ts = "1718000000"

    def test_accepts_valid_signature(self):
        assert verify_port_signature(BODY, sign(BODY, self.ts), self.ts, SECRET)

    def test_rejects_other_secret_timestamp_or_body(self):
        assert not verify_port_signature(BODY, sign(BODY, self.ts, "other_secret"), self.ts, SECRET)
        assert not verify_port_signature(BODY, sign(BODY, self.ts), "1718000001", SECRET)
        assert not verify_port_signature(b"{}", sign(BODY, self.ts), self.ts, SECRET)

    def test_rejects_missing_values(self):
        sig = sign(BODY, self.ts)
        assert not verify_port_signature(BODY, None, self.ts, SECRET)
        assert not verify_port_signature(BODY, "", self.ts, SECRET)
        assert not verify_port_signature(BODY, sig, None, SECRET)
        assert not verify_port_signature(BODY, sig, "", SECRET)
        assert not verify_port_signature(BODY, sig, self.ts, None)

    def test_rejects_malformed_signatures(self):
        sig = sign(BODY, self.ts)
        digest = sig[3:]
        assert not verify_port_signature(BODY, digest, self.ts, SECRET)  # no v1, prefix
        assert not verify_port_signature(BODY, "v2," + digest, self.ts, SECRET)
        assert not verify_port_signature(BODY, "v1=" + digest, self.ts, SECRET)
        assert not verify_port_signature(BODY, sig[:-1], self.ts, SECRET)
        assert not verify_port_signature(BODY, sig.rstrip("="), self.ts, SECRET)
        assert not verify_port_signature(BODY, sig[:-2] + "!=", self.ts, SECRET)
        assert not verify_port_signature(BODY, sig + " " + sig, self.ts, SECRET)
        assert not verify_port_signature(BODY, sig + "\n", self.ts, SECRET)
        assert not verify_port_signature(BODY, "v1," + "é" * 44, self.ts, SECRET)

    def test_is_case_sensitive(self):
        sig = sign(BODY, self.ts)
        assert not verify_port_signature(BODY, "v1," + sig[3:].lower(), self.ts, SECRET)


class TestIsTimestampFresh:
    now = 1718000000

    def test_off_by_default(self):
        assert is_timestamp_fresh("1", None, self.now)
        assert is_timestamp_fresh("1", 0, self.now)

    def test_uses_seconds_when_enabled(self):
        assert is_timestamp_fresh(str(self.now - 299), 300, self.now)
        assert not is_timestamp_fresh(str(self.now - 301), 300, self.now)
        assert not is_timestamp_fresh(str(self.now + 301), 300, self.now)
        assert not is_timestamp_fresh("not-a-number", 300, self.now)


class TestGetPortEventType:
    def test_derives_automation_trigger_types(self):
        assert get_port_event_type(ENTITY_CREATED) == "ENTITY_CREATED"
        assert get_port_event_type(ENTITY_UPDATED) == "ENTITY_UPDATED"
        assert get_port_event_type(ENTITY_DELETED) == "ENTITY_DELETED"
        assert get_port_event_type(RUN_CREATED) == "RUN_CREATED"
        assert get_port_event_type(RUN_UPDATED) == "RUN_UPDATED"

    def test_bodies_without_event_are_action_runs(self):
        assert get_port_event_type(ACTION_PAYLOAD) == "SELF_SERVICE_ACTION"


class TestWebhookEndpoint:
    def test_valid_webhook(self):
        res = send(BODY)
        assert res.status_code == 200
        assert res.json() == {"received": True}

    def test_any_content_type(self):
        assert send(BODY, content_type="text/plain").status_code == 200

    def test_bytes_that_do_not_survive_reserialization(self):
        raw = '{ "service_name": "payments-api",  "owner": "Zoë", "port_context": { "runId": "r_Q0YotCZMKxDLdlaU" } }'.encode()
        assert send(raw).status_code == 200

    def test_old_timestamp_accepted_by_default(self):
        assert send(BODY, timestamp="1718000000").status_code == 200

    def test_invalid_signature(self):
        assert send(BODY, signature="v1," + "A" * 43 + "=").status_code == 401

    def test_wrong_secret(self):
        ts = now_seconds()
        assert send(BODY, timestamp=ts, signature=sign(BODY, ts, "wrong_secret")).status_code == 401

    def test_tampered_body(self):
        ts = now_seconds()
        tampered = json.dumps(ENTITY_CREATED).encode()
        assert send(tampered, timestamp=ts, signature=sign(BODY, ts)).status_code == 401

    def test_malformed_signature(self):
        assert send(BODY, signature="not-a-signature").status_code == 401

    def test_missing_signature(self):
        assert send(BODY, signature=None).status_code == 401

    def test_missing_timestamp(self):
        assert send(BODY, timestamp=None, signature=sign(BODY, "")).status_code == 401

    @pytest.mark.parametrize("raw", [b"not json", b"[1,2,3]", b'"hello"', b"null"])
    def test_acknowledges_signed_non_object_body(self, raw):
        assert send(raw).status_code == 200

    @pytest.mark.parametrize(
        "payload",
        [
            ACTION_PAYLOAD, ENTITY_CREATED, ENTITY_UPDATED, ENTITY_DELETED,
            RUN_CREATED, RUN_UPDATED, {"message": "hello from Port"},
        ],
    )
    def test_acknowledges_payloads(self, payload):
        assert send(json.dumps(payload).encode()).status_code == 200


class TestTolerance:
    @pytest.fixture(autouse=True)
    def tolerance(self, monkeypatch):
        monkeypatch.setenv("PORT_IO_WEBHOOK_TOLERANCE_SECONDS", "300")

    def test_fresh_timestamp(self):
        assert send(BODY).status_code == 200

    def test_stale_timestamp_rejected_even_when_signed(self):
        stale = str(int(time.time()) - 3600)
        assert send(BODY, timestamp=stale).status_code == 401
