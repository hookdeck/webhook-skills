import json
import os

# Set test environment variables before importing the app
SECRET = "Bearer wj_test_3f9a1c7e5b2d4086"
os.environ["WEBINARJAM_WEBHOOK_SECRET"] = SECRET
os.environ.pop("WEBINARJAM_WEBHOOK_HEADER", None)  # default: Authorization

import pytest
from fastapi.testclient import TestClient
from starlette.datastructures import Headers

from main import app, parse_body, verify_webinarjam_request

client = TestClient(app)

# Test input only: WebinarJam publishes no example body or field names.
BODY = json.dumps({"test": True})


def post(body=None, headers=None, content_type="application/json", path="/webhooks/webinarjam"):
    content = body if body is not None else BODY
    return client.post(
        path,
        content=content,
        headers={"Content-Type": content_type, **(headers or {})},
    )


def test_accepts_whole_authorization_value():
    res = post(headers={"Authorization": SECRET})
    assert res.status_code == 200
    assert res.json() == {"received": True}


def test_rejects_missing_header():
    assert post().status_code == 401


def test_rejects_wrong_token():
    assert post(headers={"Authorization": "Bearer nope"}).status_code == 401


def test_rejects_token_without_bearer_prefix():
    assert post(headers={"Authorization": SECRET.replace("Bearer ", "")}).status_code == 401


def test_rejects_longer_value():
    assert post(headers={"Authorization": SECRET + "x"}).status_code == 401


def test_non_ascii_header_does_not_raise():
    res = post(headers={"Authorization": "Bearer café".encode("utf-8")})
    assert res.status_code == 401


def test_accepts_any_content_type():
    assert post(BODY, {"Authorization": SECRET}, "text/plain").status_code == 200
    assert post("not json", {"Authorization": SECRET}).status_code == 200
    form = "application/x-www-form-urlencoded"
    assert post("a=1&b=2", {"Authorization": SECRET}, form).status_code == 200


def test_parse_body():
    assert parse_body(b"a=1&b=2", "application/x-www-form-urlencoded") == {"a": "1", "b": "2"}
    assert parse_body(b'{"a": 1}', "application/json") == {"a": 1}
    assert parse_body(b"not json", "text/plain") == {"raw": "not json"}


@pytest.mark.parametrize(
    "trigger",
    ["registered", "attended-live", "attended-replay", "purchased", "missed", "left-early", "other"],
)
def test_routes_trigger_parameter(trigger):
    res = post(BODY, {"Authorization": SECRET}, path=f"/webhooks/webinarjam?trigger={trigger}")
    assert res.status_code == 200


def test_returns_500_when_unconfigured(monkeypatch):
    monkeypatch.delenv("WEBINARJAM_WEBHOOK_SECRET")
    assert post(headers={"Authorization": SECRET}).status_code == 500


def test_custom_header_name_is_case_insensitive():
    config = {"WEBINARJAM_WEBHOOK_HEADER": "X-Webinar-Key", "WEBINARJAM_WEBHOOK_SECRET": "abc123"}
    assert verify_webinarjam_request(Headers({"x-webinar-key": "abc123"}), config)
    assert not verify_webinarjam_request(Headers({"x-webinar-key": "abc124"}), config)
    assert not verify_webinarjam_request(Headers({"authorization": "abc123"}), config)


def test_unset_secret_never_matches():
    assert not verify_webinarjam_request(Headers({"authorization": ""}), {})
    assert not verify_webinarjam_request(Headers({"authorization": ""}), {"WEBINARJAM_WEBHOOK_SECRET": ""})
