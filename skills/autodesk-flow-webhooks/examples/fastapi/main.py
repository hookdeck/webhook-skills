# Generated with: autodesk-flow-webhooks skill
# https://github.com/hookdeck/webhook-skills
#
# Autodesk Flow Production Tracking (formerly ShotGrid, before that Shotgun).
# The wire format still says "Shotgun"/"SG" everywhere: event types start with
# Shotgun_, headers are X-SG-*. That is current, not stale.
import hashlib
import hmac
import json
import logging
import os
import re

from dotenv import load_dotenv
from fastapi import BackgroundTasks, FastAPI, Header, HTTPException, Request

load_dotenv()

logger = logging.getLogger("autodesk_flow_webhooks")
logging.basicConfig(level=logging.INFO)

app = FastAPI()

# X-SG-SIGNATURE is "<algorithm>=<signature>"; the algorithm is always sha1
SIGNATURE_FORMAT = re.compile(r"sha1=([0-9a-fA-F]{40})")


def verify_autodesk_flow_signature(
    raw_body: bytes, signature_header: str | None, secret: str | None
) -> bool:
    """Verify an Autodesk Flow Production Tracking webhook signature.

    The header carries "sha1=" + hex HMAC-SHA1 of the raw body, keyed with the
    webhook's Secret Token (UTF-8, used as-is). Unlike the Python-2-era sample in
    Autodesk's docs, hmac.new needs bytes for both key and message on Python 3.
    """
    # Fail closed: no secret configured or no header (webhook has no Secret Token)
    if not signature_header or not secret:
        return False

    match = SIGNATURE_FORMAT.fullmatch(signature_header)
    if not match:
        return False

    expected = hmac.new(secret.encode("utf-8"), raw_body, hashlib.sha1).digest()
    # The format was validated above, so decoding cannot fail
    received = bytes.fromhex(match.group(1))

    # Timing-safe comparison (the vendor samples use ==, which leaks timing)
    return hmac.compare_digest(received, expected)


# Custom (non-lifecycle) events Autodesk lists as webhook-subscribable.
# Checked before the lifecycle pattern: some of these (e.g. Shotgun_Preferences_Change)
# also look like Shotgun_<Entity>_<Suffix>.
CUSTOM_EVENTS = frozenset(
    {
        "ClientUser_FailedLogin",
        "ClientUser_Login",
        "ClientUser_Logout",
        "CRS_HumanUser_Thumbnail_Access_By_Client",
        "CRS_PlaylistShare_Create",
        "CRS_PlaylistShare_Revoke",
        "CRS_Preferences_Change",
        "CRS_Version_Media_Download",
        "CRS_Version_Thumbnail_Access_By_Client",
        "SG_RV_Session_Validate_Success",
        "ShotGrid_Invitation",
        "ShotGrid_PAT_Added",
        "ShotGrid_PAT_Exchanged",
        "ShotGrid_PAT_Removed",
        "Shotgun_ActionMenuItem_Triggered",
        "Shotgun_CutSupportDataMigration_data_migration",
        "Shotgun_CutSupportDataMigration_disable_cutversionconnection",
        "Shotgun_CutSupportDataMigration_schema_cleanup",
        "Shotgun_DisplayColumn_Delete",
        "Shotgun_ImportApp_Complete",
        "Shotgun_ImportApp_Failed",
        "Shotgun_ImportApp_Start",
        "Shotgun_NotesApp_Summary_Email",
        "Shotgun_Nsx_Support_Ticket",
        "Shotgun_PageSetting_Change",
        "Shotgun_PermissionRuleSet_ChangeRule",
        "Shotgun_PermissionRuleSet_DeleteRule",
        "Shotgun_PermissionRuleSet_NewRule",
        "Shotgun_Preferences_Change",
        "Shotgun_ProjectConfiguration_Update",
        "Shotgun_Reading_Change",
        "Shotgun_Review_Tools_Version_View",
        "Shotgun_User_FailedLogin",
        "Shotgun_User_Login",
        "Shotgun_User_Logout",
        "Shotgun_User_PasswordChange",
        "Shotgun_ValidationRule_Create",
        "Shotgun_Webhook_Created",
        "Shotgun_Webhook_Deleted",
        "Shotgun_Webhook_Updated",
    }
)

# Entity lifecycle events are a pattern, not a fixed list: the entity types are
# site-specific (custom entities included), so match the suffix.
LIFECYCLE_EVENT = re.compile(r"Shotgun_(\w+)_(New|Change|Retirement|Revival)")


def normalise_deliveries(payload) -> tuple[bool, list[dict]] | None:
    """Return (batched, deliveries), or None for a shape we can't handle.

    Batched webhooks send {"data": {"deliveries": [...]}}; the default sends one
    delivery as {"data": {...}}. Decide from the body, never from the
    x-sg-event-batch-* headers (they are present on non-batched deliveries too).
    """
    if not isinstance(payload, dict) or not isinstance(payload.get("data"), dict):
        return None
    data = payload["data"]
    if isinstance(data.get("deliveries"), list):
        deliveries = data["deliveries"]
        if not all(isinstance(d, dict) for d in deliveries):
            return None
        return True, deliveries
    return False, [data]


def delivery_key(delivery: dict, batched: bool, header_delivery_id: str | None) -> str:
    """Idempotency key: delivery_id when present (omitted in batched examples), else the header or the dotted id."""
    if isinstance(delivery.get("delivery_id"), str):
        return delivery["delivery_id"]
    if not batched and header_delivery_id:
        return header_delivery_id
    if isinstance(delivery.get("id"), str):
        return delivery["id"]
    return str(delivery.get("event_log_entry_id", "unknown"))


def handle_delivery(delivery: dict, key: str) -> None:
    # Every field is untrusted: check types before reading into it
    event_type = delivery.get("event_type") if isinstance(delivery.get("event_type"), str) else None
    entity = delivery.get("entity") if isinstance(delivery.get("entity"), dict) else {}
    meta = delivery.get("meta") if isinstance(delivery.get("meta"), dict) else {}
    # Your code: skip if `key` was already processed (deliveries can repeat)
    logger.info(
        "Received %s (key %s, event log entry %s)",
        event_type or "unknown event", key, delivery.get("event_log_entry_id", "n/a"),
    )

    # Payloads over 1 MB arrive with meta.old_value/new_value removed and a warning added
    if isinstance(delivery.get("warning"), str):
        logger.warning(
            "Oversized payload, values stripped; re-fetch EventLogEntry %s",
            delivery.get("event_log_entry_id"),
        )

    # The "Test Connection" button sends this. Autodesk's advice: return 200 and
    # skip processing. entity.type is None, entity.id is 0, and meta.entity_type /
    # meta.entity_id are the *string* "null" — nothing here points at a real record.
    if event_type == "Test_Connection":
        logger.info(
            "Test Connection from webhook %s; skipping processing",
            meta.get("hook_id", "n/a"),
        )
        return

    if event_type in CUSTOM_EVENTS:
        if event_type in ("Shotgun_User_FailedLogin", "ClientUser_FailedLogin"):
            user = delivery.get("user") if isinstance(delivery.get("user"), dict) else {}
            logger.info("Failed login (user %s)", user.get("id", "n/a"))
            # Your code: Feed your security alerting
        elif event_type in ("Shotgun_Webhook_Created", "Shotgun_Webhook_Updated", "Shotgun_Webhook_Deleted"):
            # Careful: changes this handler makes to webhooks would feed back in here
            logger.info("Webhook configuration changed: %s", event_type)
        else:
            logger.info("Custom event: %s", event_type)
        return

    lifecycle = LIFECYCLE_EVENT.fullmatch(event_type) if event_type else None
    if not lifecycle:
        logger.info("Unhandled event: %s", event_type)
        return

    entity_type, action = lifecycle.groups()
    entity_id = entity.get("id")
    if action == "New":
        logger.info("%s %s created", entity_type, entity_id)
        # Your code: e.g. kick off a pipeline step for a new Version
    elif action == "Change":
        field = meta.get("attribute_name") if isinstance(meta.get("attribute_name"), str) else delivery.get("attribute_name")
        if field == "image" and meta.get("is_transient") is True:
            # First thumbnail event: the URL is not ready yet, wait for is_transient: False
            logger.info("%s %s thumbnail pending", entity_type, entity_id)
            return
        # old_value/new_value are polymorphic (str, int, None, dict) and may be absent
        suffix = "" if "new_value" in meta else " (new value not included)"
        logger.info("%s %s field %s changed%s", entity_type, entity_id, field or "n/a", suffix)
        # Your code: sync the changed field
    elif action == "Retirement":
        logger.info("%s %s retired (moved to trash)", entity_type, entity_id)
    elif action == "Revival":
        logger.info("%s %s revived (restored from trash)", entity_type, entity_id)


def process_deliveries(batched: bool, deliveries: list[dict], header_delivery_id: str | None, webhook_id: str | None) -> None:
    for delivery in deliveries:
        try:
            handle_delivery(delivery, delivery_key(delivery, batched, header_delivery_id))
        except Exception:
            # Already acknowledged: report processing failures out of band
            # (e.g. the delivery acknowledgement via the REST API)
            logger.exception("Failed to process delivery from webhook %s", webhook_id)


@app.post("/webhooks/autodesk-flow")
async def autodesk_flow_webhook(
    request: Request,
    background_tasks: BackgroundTasks,
    x_sg_signature: str | None = Header(default=None),
    x_sg_delivery_id: str | None = Header(default=None),
    x_sg_webhook_id: str | None = Header(default=None),
):
    # Read the raw bytes before parsing - the signature covers exactly these bytes
    raw_body = await request.body()

    # Read the secret per request so it can be rotated without a restart
    secret = os.environ.get("AUTODESK_FLOW_WEBHOOK_SECRET")
    if not secret:
        logger.error("AUTODESK_FLOW_WEBHOOK_SECRET is not set; rejecting webhook")
    if not verify_autodesk_flow_signature(raw_body, x_sg_signature, secret):
        logger.error(
            "Autodesk Flow signature verification failed (header %s, body %d bytes)",
            "present" if x_sg_signature else "missing", len(raw_body),
        )
        # Keep response bodies short and free of internals: Flow stores 100 chars of them
        raise HTTPException(status_code=401, detail="Invalid signature")

    # Parse the payload only after verification
    try:
        payload = json.loads(raw_body)
    except (json.JSONDecodeError, UnicodeDecodeError):
        raise HTTPException(status_code=400, detail="Invalid JSON")

    normalised = normalise_deliveries(payload)
    if normalised is None:
        raise HTTPException(status_code=400, detail="Unexpected payload shape")
    batched, deliveries = normalised

    # Acknowledge immediately and process after the response: Flow allows 6 s per
    # request and throttles the whole site by total response time.
    # X-SG-* headers are only trustworthy now that the body has verified.
    background_tasks.add_task(process_deliveries, batched, deliveries, x_sg_delivery_id, x_sg_webhook_id)
    return {"received": True}


@app.get("/health")
async def health():
    return {"status": "ok"}
