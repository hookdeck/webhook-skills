import base64
import json
import os

from fastapi.testclient import TestClient

os.environ["WALMART_WEBHOOK_USERNAME"] = "test_user"
os.environ["WALMART_WEBHOOK_PASSWORD"] = "test_password"
os.environ.pop("WALMART_AUTH_HEADER", None)

from main import app, describe_event, verify_walmart_basic_auth  # noqa: E402

client = TestClient(app)

ENCODED = base64.b64encode(b"test_user:test_password").decode("ascii")

# Walmart's OFFER_UNPUBLISHED example (offer-unpublished-event page).
OFFER_UNPUBLISHED = {
    "source": {
        "eventType": "OFFER_UNPUBLISHED",
        "eventTime": "2019-02-21T01:01:08.000Z",
        "eventId": "03d34580-61d4-11ea-9e23-cd38810ff7cd",
    },
    "payload": {
        "partnerId": "12300014482",
        "sku": "83852627",
        "publishStatus": "UNPUBLISHED",
        "lifecycleStatus": "ACTIVE",
        "statusChangeReasons": {"SHIPPING_INFO_MISSING": "No shipping information was set up."},
    },
}


def post(body, auth=None):
    headers = {"content-type": "application/json"}
    if auth:
        headers["authorization"] = auth
    return client.post("/webhooks/walmart", content=json.dumps(body), headers=headers)


def test_basic_and_bare_forms_accepted():
    assert verify_walmart_basic_auth(f"Basic {ENCODED}", "test_user", "test_password") is True
    assert verify_walmart_basic_auth(ENCODED, "test_user", "test_password") is True


def test_wrong_or_missing_credentials_rejected():
    wrong = base64.b64encode(b"test_user:other").decode("ascii")
    assert verify_walmart_basic_auth(f"Basic {wrong}", "test_user", "test_password") is False
    assert verify_walmart_basic_auth(None, "test_user", "test_password") is False


def test_unconfigured_returns_none():
    assert verify_walmart_basic_auth(ENCODED, "", "") is None


def test_dedupe_key_and_sub_type():
    assert describe_event(OFFER_UNPUBLISHED)["dedupe_key"] == "03d34580-61d4-11ea-9e23-cd38810ff7cd:OFFER_UNPUBLISHED"
    body = {"source": {"eventType": "ORDER_UPDATES"}, "payload": {"meta": {"subEventType": "FRAUD_CANCEL"}}}
    assert describe_event(body)["sub_type"] == "FRAUD_CANCEL"


def test_valid_request_returns_200():
    assert post(OFFER_UNPUBLISHED, f"Basic {ENCODED}").status_code == 200


def test_missing_credentials_returns_401():
    assert post(OFFER_UNPUBLISHED).status_code == 401


def test_missing_event_type_returns_400():
    assert post({"eventType": "OFFER_UNPUBLISHED"}, f"Basic {ENCODED}").status_code == 400
