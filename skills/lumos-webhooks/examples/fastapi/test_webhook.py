import hashlib
import hmac
import json
import os
import time

# Set test environment variables before importing the app
os.environ["LUMOS_WEBHOOK_SECRET"] = "Bearer test_lumos_secret_0123456789"
os.environ["LUMOS_WEBHOOK_SIGNING_SECRET"] = "test-signing-secret"
os.environ.pop("LUMOS_WEBHOOK_HEADER", None)  # default: Authorization

from fastapi.testclient import TestClient
from starlette.datastructures import Headers

from main import app, verify_lumos_request, verify_lumos_signature

client = TestClient(app)

SECRET = os.environ["LUMOS_WEBHOOK_SECRET"]
SIGNING_SECRET = os.environ["LUMOS_WEBHOOK_SIGNING_SECRET"]

# The example vector printed on Lumos's "Verifying Webhook Signatures" page.
DOC_HEADER = "ts=1694184183813,sig:v1=180fd37372087b41e47b7ca2c2ceb04900ed1be602835350383691e85c07e5e2"
DOC_SECRET = "webhook-signing-secret"
DOC_BODY = '{"application":{"app_id":"okta.com","instance_id":"example-instance-id"},"permissions":[{"label":"ExamplePermission","source":"OKTA","type":"GROUP","value":"example-permission"}],"user":{"email":"john.doe@example.com","family_name":"Doe","given_name":"John"}}'


def provisioning_payload():
    # Shape of the Provisioning Webhooks page's example, with placeholder values.
    return {
        "application": {"app_id": "demo_app", "instance_id": "0ob3ggjlhx892dc4abcde", "user_friendly_label": "Demo App"},
        "permissions": [{"label": "Permission One Label", "value": "Permission One", "type": "PERMISSION", "source": "MANUAL"}],
        "target_user": {"email": "user1@example.com", "given_name": "Example", "family_name": "User"},
        "access_length": 43189,
        "request_comment": "Give me access!",
        "custom_fields": None,
    }


def sign(body: str, ts=None, secret=SIGNING_SECRET) -> str:
    ts = ts or int(time.time() * 1000)
    compact = json.dumps(json.loads(body), separators=(",", ":"))
    sig = hmac.new(secret.encode(), f"{ts}:{compact}".encode(), hashlib.sha256).hexdigest()
    return f"ts={ts},sig:v1={sig}"


def post(headers=None, body=None, content_type="application/json"):
    content = body if body is not None else json.dumps(provisioning_payload())
    return client.post(
        "/webhooks/lumos",
        content=content,
        headers={"Content-Type": content_type, **(headers or {})},
    )


def signed(body=None, **extra):
    body = body if body is not None else json.dumps(provisioning_payload())
    return post({"Authorization": SECRET, "X-Lumos-Webhook-Signature": sign(body), **extra}, body)


class TestSignature:
    def test_documented_vector(self):
        assert verify_lumos_signature(DOC_BODY.encode(), DOC_HEADER, DOC_SECRET)

    def test_vector_with_whitespace(self):
        pretty = json.dumps(json.loads(DOC_BODY), indent=2)
        assert verify_lumos_signature(pretty.encode(), DOC_HEADER, DOC_SECRET)

    def test_wrong_secret_or_changed_body(self):
        assert not verify_lumos_signature(DOC_BODY.encode(), DOC_HEADER, "other-secret")
        assert not verify_lumos_signature(DOC_BODY.replace("Doe", "Roe").encode(), DOC_HEADER, DOC_SECRET)

    def test_any_v1_signature_matches(self):
        header = DOC_HEADER.replace(",sig:v1=", ",sig:v1=" + "0" * 64 + ",sig:v1=")
        assert verify_lumos_signature(DOC_BODY.encode(), header, DOC_SECRET)

    def test_malformed_headers(self):
        assert not verify_lumos_signature(DOC_BODY.encode(), "sig:v1=abc", DOC_SECRET)
        assert not verify_lumos_signature(DOC_BODY.encode(), "ts=1694184183813", DOC_SECRET)
        assert not verify_lumos_signature(DOC_BODY.encode(), None, DOC_SECRET)


class TestEndpoint:
    def test_signed_request_returns_204(self):
        assert signed().status_code == 204

    def test_missing_signature(self):
        assert post({"Authorization": SECRET}).status_code == 401

    def test_missing_custom_header(self):
        body = json.dumps(provisioning_payload())
        assert post({"X-Lumos-Webhook-Signature": sign(body)}, body).status_code == 401

    def test_bearer_prefix_not_stripped(self):
        assert signed(Authorization=SECRET.replace("Bearer ", "")).status_code == 401

    def test_no_secret_configured(self):
        saved = os.environ.pop("LUMOS_WEBHOOK_SECRET"), os.environ.pop("LUMOS_WEBHOOK_SIGNING_SECRET")
        try:
            assert signed().status_code == 401
        finally:
            os.environ["LUMOS_WEBHOOK_SECRET"], os.environ["LUMOS_WEBHOOK_SIGNING_SECRET"] = saved

    def test_siem_body(self):
        body = json.dumps({"event": {"event_type": "ADMIN_UPDATED_APP_ADMINS", "event_hash": "f9d5af29"}})
        assert signed(body).status_code == 204

    def test_non_object_body(self):
        assert signed("[1,2]").status_code == 400

    def test_configured_header_name(self):
        headers = Headers({"X-Api-Key": SECRET})
        assert verify_lumos_request(headers, "X-Api-Key", SECRET)
        assert not verify_lumos_request(headers, "Authorization", SECRET)

    def test_health(self):
        assert client.get("/health").json() == {"status": "ok"}
