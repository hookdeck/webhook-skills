import base64
import hashlib
import hmac
import json

import pytest
from fastapi.testclient import TestClient

from main import app, verify_paycor_signature

# Synthetic Event Secret (AppCreator asks you to generate a random string) and the
# Event Notification URL set in AppCreator
SECRET = "test_event_secret_Q2hhbmdlTWUtUGF5Y29yLUV2ZW50cw"
NOTIFICATION_URL = "https://example.com/webhooks/paycor"
DATE = "Tue, 15 Dec 2026 10:00:00 GMT"

# Event bodies from Paycor's Event Triggers documentation
EMPLOYEE_CREATED = {
    "EventType": "Employee.Created",
    "EventId": "e8cc9552-0a79-4c44-8358-fcdd8cf9c741",
    "TenantId": 851966,
    "LegalEntityId": 770137,
    "ItemId": "5441d21d-4ef7-4530-b77f-99ac0a281065",
    "ExtendedProperties": {},
    "ChangedFields": [],
    "Resource": {
        "Id": "5441d21d-4ef7-4530-b77f-99ac0a281065",
        "Url": "/v2/employees/5441d21d-4ef7-4530-b77f-99ac0a281065",
    },
}
PAYRUN_DISTRIBUTED = {
    "EventType": "Payroll.Payrun.Distributed",
    "EventId": "cd93ac09-e08f-45b8-946c-bc00b7bbd7fb",
    "LegalEntityId": 200021,
    "ItemId": "eb96aaf9-81a2-0000-0000-0000550d0300",
    "ExtendedProperties": {"ProcessType": "Posted", "RunType": "R"},
    "ChangedFields": [],
    "Resource": {"Id": "200021", "Url": "/v1/legalentities/200021/paydata?plannerId=eb96aaf9-81a2-0000-0000-0000550d0300"},
}


@pytest.fixture(autouse=True)
def config(monkeypatch):
    monkeypatch.setenv("PAYCOR_EVENT_SECRET", SECRET)
    monkeypatch.setenv("PAYCOR_NOTIFICATION_URL", NOTIFICATION_URL)


@pytest.fixture
def client():
    return TestClient(app)


def sign(body: bytes, url=NOTIFICATION_URL, date=DATE, key=SECRET) -> str:
    """Paycor signs URL + body + Date header, concatenated, as base64(HMAC-SHA256(secret, ...))."""
    message = url.encode() + body + date.encode()
    return base64.b64encode(hmac.new(key.encode(), message, hashlib.sha256).digest()).decode()


def send(client, body, signature="auto", date=DATE, content_type="application/json"):
    raw = body if isinstance(body, bytes) else json.dumps(body).encode()
    headers = {"content-type": content_type}
    if date is not None:
        headers["date"] = date
    if signature == "auto":
        signature = sign(raw)
    if signature is not None:
        headers["paycor-signature"] = signature
    # The test client's URL is http://testserver/...: verification must use PAYCOR_NOTIFICATION_URL
    return client.post("/webhooks/paycor", content=raw, headers=headers)


class TestValidEvents:
    def test_employee_created(self, client, capsys):
        res = send(client, EMPLOYEE_CREATED)
        assert res.status_code == 200
        assert res.json() == {"received": True}
        out = capsys.readouterr().out
        assert "Employee.Created: employee 5441d21d-4ef7-4530-b77f-99ac0a281065 in legal entity 770137" in out

    def test_payrun_distributed(self, client, capsys):
        assert send(client, PAYRUN_DISTRIBUTED).status_code == 200
        assert "Payroll.Payrun.Distributed: fetch /v1/legalentities/200021/paydata" in capsys.readouterr().out

    def test_exact_bytes_and_any_content_type(self, client):
        raw = '{\n  "EventType": "Employee.Modified",   "x": "Zoë ☃"\n}'.encode()
        assert send(client, raw).status_code == 200
        assert send(client, EMPLOYEE_CREATED, content_type="text/plain").status_code == 200

    def test_unhandled_event(self, client, capsys):
        body = {"EventType": "Department.Created", "Resource": {"Url": "/v1/departments/1"}}
        assert send(client, body).status_code == 200
        assert "Unhandled Paycor event: Department.Created (/v1/departments/1)" in capsys.readouterr().out


class TestSignatureRejection:
    def test_missing_headers(self, client):
        assert send(client, EMPLOYEE_CREATED, signature=None).status_code == 401
        assert send(client, EMPLOYEE_CREATED, date=None).status_code == 401

    def test_wrong_secret(self, client):
        raw = json.dumps(EMPLOYEE_CREATED).encode()
        assert send(client, raw, signature=sign(raw, key="another-secret")).status_code == 401

    def test_tampered_body(self, client):
        raw = json.dumps(EMPLOYEE_CREATED).encode()
        assert send(client, raw.replace(b"770137", b"770138"), signature=sign(raw)).status_code == 401

    def test_other_date_or_url(self, client):
        raw = json.dumps(EMPLOYEE_CREATED).encode()
        assert send(client, raw, date="Tue, 15 Dec 2026 10:00:01 GMT", signature=sign(raw)).status_code == 401
        for url in ["http://testserver/webhooks/paycor", "http://example.com/webhooks/paycor", NOTIFICATION_URL + "/"]:
            assert send(client, raw, signature=sign(raw, url=url)).status_code == 401

    def test_separators_are_not_used(self, client):
        raw = json.dumps(EMPLOYEE_CREATED).encode()
        message = NOTIFICATION_URL.encode() + b"\n" + raw + b"\n" + DATE.encode()
        signature = base64.b64encode(hmac.new(SECRET.encode(), message, hashlib.sha256).digest()).decode()
        assert send(client, raw, signature=signature).status_code == 401

    def test_malformed_signatures(self, client):
        raw = json.dumps(EMPLOYEE_CREATED).encode()
        good = sign(raw)
        hex_digest = hmac.new(SECRET.encode(), NOTIFICATION_URL.encode() + raw + DATE.encode(), hashlib.sha256).hexdigest()
        for bad in [hex_digest, good[:-1], good + "x", "sha256=" + good, ""]:
            assert send(client, raw, signature=bad).status_code == 401


class TestBodyHandling:
    def test_invalid_json(self, client):
        assert send(client, b"not json").status_code == 400

    def test_body_must_be_an_object(self, client):
        assert send(client, b"[1,2]").status_code == 400

    def test_wrong_typed_fields(self, client):
        weird = {"EventType": "Employee.Created", "ItemId": {"x": 1}, "LegalEntityId": [], "Resource": "x"}
        assert send(client, weird).status_code == 200

    def test_not_configured(self, client, monkeypatch):
        monkeypatch.delenv("PAYCOR_EVENT_SECRET")
        assert send(client, EMPLOYEE_CREATED).status_code == 500
        monkeypatch.setenv("PAYCOR_EVENT_SECRET", SECRET)
        monkeypatch.delenv("PAYCOR_NOTIFICATION_URL")
        assert send(client, EMPLOYEE_CREATED).status_code == 500


def test_verify_function_rejects_bad_input():
    good = sign(b"{}")
    assert verify_paycor_signature(b"{}", good, DATE, NOTIFICATION_URL, SECRET) == (True, None)
    assert verify_paycor_signature(b"{}", good + "\n", DATE, NOTIFICATION_URL, SECRET)[0] is False
    assert verify_paycor_signature(b"{}", "é" * 44, DATE, NOTIFICATION_URL, SECRET)[0] is False
    assert verify_paycor_signature(b"{}", good, "bad\ndate", NOTIFICATION_URL, SECRET)[0] is False
