import base64
import hashlib
import hmac
import json
import time

import pytest
from fastapi.testclient import TestClient

from main import app

client = TestClient(app)


def secret_for(text: str) -> str:
    """Not a real secret: whsec_ plus the base64 of a fixed text."""
    return "whsec_" + base64.b64encode(text.encode()).decode()


SECRET = secret_for("carbium example signing key")


def sign(body: str, webhook_id="evt_1", ts=None, secrets=(SECRET,)) -> dict:
    """The three headers of a delivery, signed by hand and not with the package under test:
    v1,<base64 HMAC-SHA256 of "{id}.{ts}.{body}">, keyed with the decoded base64 after whsec_."""
    ts = int(time.time()) if ts is None else ts
    entries = []
    for secret in secrets:
        key = base64.b64decode(secret.removeprefix("whsec_"))
        entries.append("v1," + base64.b64encode(hmac.new(key, f"{webhook_id}.{ts}.{body}".encode(), hashlib.sha256).digest()).decode())
    return {"webhook-id": webhook_id, "webhook-timestamp": str(ts), "webhook-signature": " ".join(entries)}


def transaction(err=None) -> dict:
    return {
        "slot": 485311810,
        "blockTime": 1798097000,
        "indexWithinBlock": 412,
        "transaction": {"signatures": ["5h6xSig"], "message": {"accountKeys": ["Payer"], "instructions": []}},
        "meta": {"err": err, "fee": 5000, "preBalances": [10], "postBalances": [5], "logMessages": ["Memo: café ✓"]},
        "version": 0,
    }


SHORT = {"slot": 485311810, "blockTime": None, "indexWithinBlock": 3, "signature": "5h6xSig", "err": None, "status": {"Ok": None}, "truncated": True}
TEST = {"slot": 0, "blockTime": 1798097000, "indexWithinBlock": 0, "signature": "1" * 64, "err": None, "status": {"Ok": None}, "test": True}
BODY = json.dumps([TEST])


@pytest.fixture(autouse=True)
def env(monkeypatch):
    monkeypatch.setenv("CARBIUM_WEBHOOK_SECRET", SECRET)
    monkeypatch.delenv("CARBIUM_WEBHOOK_TOLERANCE_SECONDS", raising=False)


def post(body: str, headers: dict) -> int:
    return client.post("/webhooks/carbium", content=body.encode(), headers={"content-type": "application/json", **headers}).status_code


@pytest.mark.parametrize("item, line", [
    (transaction(), "Transaction 5h6xSig in slot 485311810: succeeded (evt_1)"),
    (transaction({"InstructionError": [0, "Custom"]}), "Transaction 5h6xSig in slot 485311810: failed (evt_1)"),
    (SHORT, "Large transaction 5h6xSig in slot 485311810: succeeded (evt_1)"),
    (TEST, "Test delivery evt_1"),
])
def test_accepts_each_form(item, line, caplog):
    body = json.dumps([item], ensure_ascii=False)
    with caplog.at_level("INFO", logger="main"):
        assert post(body, sign(body)) == 200
    assert [r.getMessage() for r in caplog.records if r.name == "main"] == [line]


def test_rejects_a_delivery_with_one_changed_byte(caplog):
    body = json.dumps([transaction()])
    changed = body.replace('"fee": 5000', '"fee": 5001')
    assert changed != body
    with caplog.at_level("INFO", logger="main"):
        assert post(changed, sign(body)) == 401
    assert not [r for r in caplog.records if r.name == "main"]


def test_accepts_either_signature_while_a_rotated_secret_is_still_valid():
    other = secret_for("another signing key")
    assert post(BODY, sign(BODY, secrets=(other, SECRET))) == 200
    assert post(BODY, sign(BODY, secrets=(SECRET, other))) == 200
    assert post(BODY, sign(BODY, secrets=(other,))) == 401


def test_rejects_an_id_or_a_timestamp_changed_after_signing():
    headers = sign(BODY)
    assert post(BODY, {**headers, "webhook-id": "evt_2"}) == 401
    assert post(BODY, {**headers, "webhook-timestamp": str(int(time.time()) + 1)}) == 401


@pytest.mark.parametrize("signature", ["v1,", "v1,AAAA", "v2,AAAA", "nonsense", "v1,%%%", "v1,\u00e9".encode("latin-1")])
def test_rejects_a_malformed_signature(signature):
    assert post(BODY, {**sign(BODY), "webhook-signature": signature}) == 401


@pytest.mark.parametrize("name", ["webhook-id", "webhook-timestamp", "webhook-signature"])
def test_answers_400_without_a_header(name):
    assert post(BODY, {k: v for k, v in sign(BODY).items() if k != name}) == 400


def test_accepts_an_old_timestamp_by_default():
    assert post(BODY, sign(BODY, ts=int(time.time()) - 86400)) == 200


def test_applies_the_window_when_a_tolerance_is_set(monkeypatch):
    monkeypatch.setenv("CARBIUM_WEBHOOK_TOLERANCE_SECONDS", "300")
    assert post(BODY, sign(BODY, ts=int(time.time()) - 600)) == 401
    assert post(BODY, sign(BODY)) == 200


@pytest.mark.parametrize("value", ["0", "abc", "-5"])
def test_treats_other_tolerances_as_off(monkeypatch, value):
    monkeypatch.setenv("CARBIUM_WEBHOOK_TOLERANCE_SECONDS", value)
    assert post(BODY, sign(BODY, ts=int(time.time()) - 86400)) == 200


@pytest.mark.parametrize("body", ["not json", '{"slot": 1}'])
def test_answers_400_for_a_signed_body_that_is_not_a_json_list(body):
    assert post(body, sign(body)) == 400


def test_answers_500_when_the_secret_is_missing_or_not_a_whsec_value(monkeypatch):
    monkeypatch.delenv("CARBIUM_WEBHOOK_SECRET")
    assert post(BODY, sign(BODY)) == 500
    monkeypatch.setenv("CARBIUM_WEBHOOK_SECRET", "plain")
    assert post(BODY, sign(BODY)) == 500


def test_health_check():
    assert client.get("/health").status_code == 200
