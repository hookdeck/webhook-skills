import base64
import hashlib
import hmac
import json
import os

from fastapi.testclient import TestClient

# Set test environment variables before importing the app
os.environ["TWITTER_CLIENT_SECRET"] = "test_client_secret"
os.environ["TWITTER_CONSUMER_SECRET"] = "test_consumer_secret"

from main import app, build_signature, event_type_of, verify_twitter_signature  # noqa: E402

client = TestClient(app)

CLIENT_SECRET = os.environ["TWITTER_CLIENT_SECRET"]
CONSUMER_SECRET = os.environ["TWITTER_CONSUMER_SECRET"]
OAUTH2 = "x-twitter-webhooks-signature-oauth2"
LEGACY = "x-twitter-webhooks-signature"


def sign(message: bytes, secret: str) -> str:
    """X's algorithm: sha256= + base64(HMAC-SHA256(secret, message))."""
    digest = hmac.new(secret.encode("utf-8"), message, hashlib.sha256).digest()
    return "sha256=" + base64.b64encode(digest).decode("utf-8")


XAA_BODY = json.dumps({
    "data": {
        "event_uuid": "-8917909039855612786",
        "created_at": "2026-10-07T19:17:36.304Z",
        "filter": {"user_id": "1111111111111111111"},
        "event_type": "profile.update.bio",
        "tag": "profile-bio",
        "payload": {"before": "Building with the X API", "after": "Building with the X API @XDevelopers"},
    }
}).encode()

AAA_BODY = json.dumps({
    "for_user_id": "930524282358325248",
    "tweet_delete_events": [
        {"status": {"id": "1045405559317569537", "user_id": "930524282358325248"}, "timestamp_ms": "1432228155593"}
    ],
}).encode()


class TestVerifyTwitterSignature:
    def test_oauth2_header_with_client_secret(self):
        headers = {OAUTH2: sign(XAA_BODY, CLIENT_SECRET)}
        assert verify_twitter_signature(XAA_BODY, headers, CLIENT_SECRET, CONSUMER_SECRET)

    def test_legacy_header_with_consumer_secret(self):
        headers = {LEGACY: sign(AAA_BODY, CONSUMER_SECRET)}
        assert verify_twitter_signature(AAA_BODY, headers, CLIENT_SECRET, CONSUMER_SECRET)

    def test_oauth2_header_signed_with_consumer_secret_fails(self):
        headers = {OAUTH2: sign(XAA_BODY, CONSUMER_SECRET)}
        assert not verify_twitter_signature(XAA_BODY, headers, CLIENT_SECRET, CONSUMER_SECRET)

    def test_legacy_header_without_consumer_secret_fails(self):
        headers = {LEGACY: sign(AAA_BODY, CONSUMER_SECRET)}
        assert not verify_twitter_signature(AAA_BODY, headers, CLIENT_SECRET, None)

    def test_tampered_body_fails(self):
        headers = {OAUTH2: sign(XAA_BODY, CLIENT_SECRET)}
        assert not verify_twitter_signature(XAA_BODY.replace(b"bio", b"geo"), headers, CLIENT_SECRET)

    def test_missing_header_fails(self):
        assert not verify_twitter_signature(XAA_BODY, {}, CLIENT_SECRET, CONSUMER_SECRET)


class TestEventTypeOf:
    def test_xaa(self):
        assert event_type_of(json.loads(XAA_BODY)) == "profile.update.bio"

    def test_aaa(self):
        assert event_type_of(json.loads(AAA_BODY)) == "tweet_delete_events"


class TestCrc:
    def test_response_token_uses_client_secret(self):
        response = client.get("/webhooks/twitter", params={"crc_token": "challenge_string"})
        assert response.status_code == 200
        assert response.json()["response_token"] == build_signature(b"challenge_string", CLIENT_SECRET)

    def test_missing_crc_token(self):
        assert client.get("/webhooks/twitter").status_code == 400


class TestWebhook:
    def test_missing_signature(self):
        response = client.post("/webhooks/twitter", content=XAA_BODY, headers={"content-type": "application/json"})
        assert response.status_code == 401

    def test_invalid_signature(self):
        response = client.post(
            "/webhooks/twitter",
            content=XAA_BODY,
            headers={"content-type": "application/json", OAUTH2: "sha256=invalid"},
        )
        assert response.status_code == 401

    def test_signed_xaa_event(self):
        response = client.post(
            "/webhooks/twitter",
            content=XAA_BODY,
            headers={"content-type": "application/json", OAUTH2: sign(XAA_BODY, CLIENT_SECRET)},
        )
        assert response.status_code == 200
        assert response.text == "OK"

    def test_signed_aaa_payload(self):
        response = client.post(
            "/webhooks/twitter",
            content=AAA_BODY,
            headers={"content-type": "application/json", LEGACY: sign(AAA_BODY, CONSUMER_SECRET)},
        )
        assert response.status_code == 200


def test_health():
    response = client.get("/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok"}
