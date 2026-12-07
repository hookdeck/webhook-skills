import hashlib
import hmac
import json
import logging
import os

import pytest
from fastapi.testclient import TestClient

# The Secret Token is free text typed into the webhook record in Flow Production Tracking
os.environ["AUTODESK_FLOW_WEBHOOK_SECRET"] = "flow_test_secret_token"

from main import (  # noqa: E402
    CUSTOM_EVENTS,
    app,
    delivery_key,
    normalise_deliveries,
    verify_autodesk_flow_signature,
)

client = TestClient(app)

SECRET = os.environ["AUTODESK_FLOW_WEBHOOK_SECRET"]

# Headers documented under "Acknowledgements > Example headers"
SG_HEADERS = {
    "content-type": "application/json; charset=utf-8",
    "x-sg-webhook-id": "30f279a0-42a6-4cf2-bb5e-6fc550d187c8",
    "x-sg-delivery-id": "dea7a71d-4896-482f-b238-b61820df8b65",
    "x-sg-event-batch-id": "1",
    "x-sg-event-batch-size": "4",
    "x-sg-event-batch-index": "3",
    "x-sg-webhook-site-url": "https://yoursite.shotgunstudio.com/",
}


def generate_signature(payload: bytes, secret: str = SECRET) -> str:
    """Generate an X-SG-SIGNATURE value the same way Flow does: "sha1=" + hex(HMAC-SHA1(token, raw_body))."""
    return "sha1=" + hmac.new(secret.encode("utf-8"), payload, hashlib.sha1).hexdigest()


def delivery(**overrides) -> dict:
    """Non-batched delivery, from the example in Autodesk's webhook docs."""
    base = {
        "id": "11777.3065.0",
        "meta": {
            "type": "attribute_change",
            "entity_id": 1246,
            "new_value": "*Add fog and mist with depth",
            "old_value": "*Add fog and mist.",
            "entity_type": "Shot",
            "attribute_name": "description",
            "field_data_type": "text",
        },
        "user": {"id": 88, "type": "HumanUser"},
        "entity": {"id": 1246, "type": "Shot"},
        "project": {"id": 122, "type": "Project"},
        "operation": "update",
        "created_at": "2022-02-01 20:53:08.523887",
        "event_type": "Shotgun_Shot_Change",
        "delivery_id": "3a5de4ee-8f05-4eac-b537-611e845352fc",
        "session_uuid": "dd6a1d6a-83a0-11ec-8826-0242ac110006",
        "attribute_name": "description",
        "event_log_entry_id": 545175,
    }
    base.update(overrides)
    return base


def single(**overrides) -> bytes:
    return json.dumps({"data": delivery(**overrides), "timestamp": "2022-02-01T20:53:09Z"}).encode()


def batch_element(element_id: str, event_type: str = "Shotgun_Asset_Change") -> dict:
    """Batched element, from the batched example in Autodesk's docs (no delivery_id)."""
    return {
        "id": element_id,
        "event_log_entry_id": 480850,
        "event_type": event_type,
        "operation": "update",
        "user": {"type": "HumanUser", "id": 24},
        "entity": {"type": "Asset", "id": 1424},
        "project": {"type": "Project", "id": 132},
        "meta": {
            "type": "attribute_change",
            "attribute_name": "code",
            "entity_type": "Asset",
            "entity_id": 1424,
            "field_data_type": "text",
            "old_value": "Cypress test asset for Webhooks deliveries",
            "new_value": "Revised test asset for Webhooks deliveries",
        },
        "created_at": "2021-02-22 18:04:39.198641",
        "attribute_name": "code",
        "session_uuid": None,
    }


def batched(*elements: dict) -> bytes:
    return json.dumps({"timestamp": "2021-02-22T18:04:40.140Z", "data": {"deliveries": list(elements)}}).encode()


def post_signed(body: bytes, signature: str | None = None, include_signature: bool = True):
    headers = dict(SG_HEADERS)
    if include_signature:
        headers["x-sg-signature"] = signature if signature is not None else generate_signature(body)
    return client.post("/webhooks/autodesk-flow", content=body, headers=headers)


class TestVerifySignature:
    body = single()
    valid = generate_signature(body)

    def test_accepts_valid_signature(self):
        assert verify_autodesk_flow_signature(self.body, self.valid, SECRET)

    def test_accepts_uppercase_hex(self):
        assert verify_autodesk_flow_signature(self.body, "sha1=" + self.valid[5:].upper(), SECRET)

    def test_rejects_bare_hex_without_prefix(self):
        assert not verify_autodesk_flow_signature(self.body, self.valid[5:], SECRET)

    def test_rejects_sha256(self):
        hex256 = hmac.new(SECRET.encode(), self.body, hashlib.sha256).hexdigest()
        assert not verify_autodesk_flow_signature(self.body, "sha1=" + hex256, SECRET)
        assert not verify_autodesk_flow_signature(self.body, "sha256=" + hex256, SECRET)

    def test_rejects_other_token(self):
        assert not verify_autodesk_flow_signature(self.body, generate_signature(self.body, "other"), SECRET)

    def test_rejects_reserialised_body(self):
        reserialised = json.dumps(json.loads(self.body), indent=2).encode()
        assert not verify_autodesk_flow_signature(reserialised, self.valid, SECRET)

    @pytest.mark.parametrize("suffix", ["00", "\n", " "])
    def test_rejects_padded_value(self, suffix):
        assert not verify_autodesk_flow_signature(self.body, self.valid + suffix, SECRET)

    def test_rejects_malformed_values(self):
        for sig in ["sha1=abc", self.valid[:-2] + "zz", "sha1=", "SHA1"]:
            assert not verify_autodesk_flow_signature(self.body, sig, SECRET)

    def test_fails_closed_on_missing_header_or_secret(self):
        assert not verify_autodesk_flow_signature(self.body, None, SECRET)
        assert not verify_autodesk_flow_signature(self.body, "", SECRET)
        assert not verify_autodesk_flow_signature(self.body, self.valid, None)
        assert not verify_autodesk_flow_signature(self.body, self.valid, "")


class TestNormalise:
    def test_single(self):
        assert normalise_deliveries(json.loads(single())) == (False, [delivery()])

    def test_batched_with_one_element(self):
        batched_flag, deliveries = normalise_deliveries(json.loads(batched(batch_element("170.141.0"))))
        assert batched_flag is True and len(deliveries) == 1

    @pytest.mark.parametrize("payload", [None, [], {"data": "x"}, {"data": {"deliveries": [1]}}])
    def test_rejects_bad_shapes(self, payload):
        assert normalise_deliveries(payload) is None

    def test_delivery_key_fallbacks(self):
        assert delivery_key(delivery(), False, "hdr") == "3a5de4ee-8f05-4eac-b537-611e845352fc"
        no_id = delivery()
        del no_id["delivery_id"]
        assert delivery_key(no_id, False, "hdr") == "hdr"
        assert delivery_key(batch_element("170.141.1"), True, "hdr") == "170.141.1"


class TestWebhookEndpoint:
    @pytest.mark.parametrize(
        "event_type", ["Shotgun_Shot_Change", "Shotgun_Version_New", "Shotgun_Task_Change", "Shotgun_Note_New"]
    )
    def test_accepts_lifecycle_events(self, event_type):
        response = post_signed(single(event_type=event_type))
        assert response.status_code == 200
        assert response.json() == {"received": True}

    @pytest.mark.parametrize("event_type", sorted(CUSTOM_EVENTS))
    def test_accepts_custom_events(self, event_type):
        assert post_signed(single(event_type=event_type, meta={})).status_code == 200

    def test_custom_event_list_is_complete(self):
        assert len(CUSTOM_EVENTS) == 40

    def test_skips_processing_for_test_connection(self, caplog):
        # The Test Connection button's payload, from Autodesk's docs (documented batched)
        test_connection = {
            "id": "947.476.0",
            "event_log_entry_id": 335223354,
            "event_type": "Test_Connection",
            "operation": "test_connection",
            "user": {"type": "HumanUser", "id": 88},
            "entity": {"type": None, "id": 0},
            "project": {"type": "Project", "id": 0},
            "meta": {
                "type": "test_connection",
                "entity_type": "null",
                "entity_id": "null",
                "hook_id": "085512eb-0c62-4e98-bd36-386bb6579e2d",
            },
            "created_at": "2024-03-11 16:22:46.098513",
            "attribute_name": None,
            "session_uuid": None,
            "delivery_id": "6d0a3bcd-22d9-4321-940f-43bb92fdf6cf",
        }
        body = json.dumps(
            {"data": {"deliveries": [test_connection]}, "timestamp": "2024-03-11T16:22:46Z"}
        ).encode()
        caplog.set_level(logging.INFO, logger="autodesk_flow_webhooks")
        assert post_signed(body).status_code == 200
        assert (
            "Test Connection from webhook 085512eb-0c62-4e98-bd36-386bb6579e2d; "
            "skipping processing" in caplog.text
        )
        # Not mistaken for a custom or lifecycle event, and not left unhandled
        for wrong in ("Custom event", "Unhandled event", "created", "changed"):
            assert wrong not in caplog.text

    def test_routes_lifecycle_by_suffix_and_custom_first(self, caplog):
        caplog.set_level(logging.INFO, logger="autodesk_flow_webhooks")
        post_signed(single(event_type="Shotgun_CustomEntity06_New"))
        post_signed(single(event_type="Shotgun_Playlist_Retirement"))
        post_signed(single(event_type="Shotgun_Playlist_Revival"))
        post_signed(single(event_type="Shotgun_Preferences_Change"))
        assert "CustomEntity06 1246 created" in caplog.text
        assert "Playlist 1246 retired" in caplog.text
        assert "Playlist 1246 revived" in caplog.text
        assert "Custom event: Shotgun_Preferences_Change" in caplog.text

    def test_batched_deliveries_are_each_processed(self, caplog):
        caplog.set_level(logging.INFO, logger="autodesk_flow_webhooks")
        body = batched(batch_element("170.141.0"), batch_element("170.141.1", "Shotgun_Asset_New"))
        assert post_signed(body).status_code == 200
        assert "Shotgun_Asset_Change (key 170.141.0" in caplog.text
        assert "Shotgun_Asset_New (key 170.141.1" in caplog.text

    def test_transient_thumbnail_is_skipped(self, caplog):
        caplog.set_level(logging.INFO, logger="autodesk_flow_webhooks")
        post_signed(single(attribute_name="image", meta={"attribute_name": "image", "is_transient": True}))
        assert "thumbnail pending" in caplog.text

    def test_oversized_payload_without_values(self, caplog):
        caplog.set_level(logging.INFO, logger="autodesk_flow_webhooks")
        body = single(meta={"type": "attribute_change", "attribute_name": "description"}, warning="Payload too large")
        assert post_signed(body).status_code == 200
        assert "re-fetch EventLogEntry 545175" in caplog.text
        assert "new value not included" in caplog.text

    def test_unknown_events_and_wrong_types_get_200(self):
        assert post_signed(single(event_type="Something_New_Later")).status_code == 200
        body = json.dumps({"data": {"event_type": 5, "entity": "x", "meta": [1]}}).encode()
        assert post_signed(body).status_code == 200

    def test_missing_signature_is_401(self):
        assert post_signed(single(), include_signature=False).status_code == 401

    def test_missing_secret_is_401(self, monkeypatch):
        monkeypatch.delenv("AUTODESK_FLOW_WEBHOOK_SECRET")
        assert post_signed(single()).status_code == 401

    def test_invalid_signature_is_401(self):
        assert post_signed(single(), "sha1=" + "0" * 40).status_code == 401

    def test_altered_body_is_401(self):
        body = single()
        assert post_signed(body.replace(b"1246", b"1247"), generate_signature(body)).status_code == 401

    @pytest.mark.parametrize("body", [b"not json", b"[1]", b'{"timestamp":"x"}'])
    def test_signed_bad_body_is_400(self, body):
        assert post_signed(body).status_code == 400

    def test_health(self):
        assert client.get("/health").json() == {"status": "ok"}
