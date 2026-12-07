// Generated with: autodesk-flow-webhooks skill
// https://github.com/hookdeck/webhook-skills
//
// Autodesk Flow Production Tracking (formerly ShotGrid, before that Shotgun).
// The wire format still says "Shotgun"/"SG" everywhere: event types start with
// Shotgun_, headers are X-SG-*. That is current, not stale.
import { NextResponse } from 'next/server';
import crypto from 'crypto';

// X-SG-SIGNATURE is "<algorithm>=<signature>"; the algorithm is always sha1
const SIGNATURE_FORMAT = /^sha1=([0-9a-fA-F]{40})$/;

/**
 * Verify an Autodesk Flow Production Tracking webhook signature.
 * The header carries "sha1=" + hex HMAC-SHA1 of the raw body, keyed with the
 * webhook's Secret Token (UTF-8, used as-is).
 */
function verifyAutodeskFlowSignature(
  rawBody: Buffer,
  signatureHeader: string | null,
  secret: string | undefined
): boolean {
  // Fail closed: no secret configured or no header (webhook has no Secret Token)
  if (!signatureHeader || !secret) return false;

  const match = SIGNATURE_FORMAT.exec(signatureHeader);
  if (!match) return false;

  const expected = crypto.createHmac('sha1', secret).update(rawBody).digest();
  // The format was validated above, so hex decoding cannot silently drop characters
  const received = Buffer.from(match[1], 'hex');

  return received.length === expected.length && crypto.timingSafeEqual(received, expected);
}

// Custom (non-lifecycle) events Autodesk lists as webhook-subscribable.
// Checked before the lifecycle pattern: some of these (e.g. Shotgun_Preferences_Change)
// also look like Shotgun_<Entity>_<Suffix>.
const CUSTOM_EVENTS = new Set([
  'ClientUser_FailedLogin',
  'ClientUser_Login',
  'ClientUser_Logout',
  'CRS_HumanUser_Thumbnail_Access_By_Client',
  'CRS_PlaylistShare_Create',
  'CRS_PlaylistShare_Revoke',
  'CRS_Preferences_Change',
  'CRS_Version_Media_Download',
  'CRS_Version_Thumbnail_Access_By_Client',
  'SG_RV_Session_Validate_Success',
  'ShotGrid_Invitation',
  'ShotGrid_PAT_Added',
  'ShotGrid_PAT_Exchanged',
  'ShotGrid_PAT_Removed',
  'Shotgun_ActionMenuItem_Triggered',
  'Shotgun_CutSupportDataMigration_data_migration',
  'Shotgun_CutSupportDataMigration_disable_cutversionconnection',
  'Shotgun_CutSupportDataMigration_schema_cleanup',
  'Shotgun_DisplayColumn_Delete',
  'Shotgun_ImportApp_Complete',
  'Shotgun_ImportApp_Failed',
  'Shotgun_ImportApp_Start',
  'Shotgun_NotesApp_Summary_Email',
  'Shotgun_Nsx_Support_Ticket',
  'Shotgun_PageSetting_Change',
  'Shotgun_PermissionRuleSet_ChangeRule',
  'Shotgun_PermissionRuleSet_DeleteRule',
  'Shotgun_PermissionRuleSet_NewRule',
  'Shotgun_Preferences_Change',
  'Shotgun_ProjectConfiguration_Update',
  'Shotgun_Reading_Change',
  'Shotgun_Review_Tools_Version_View',
  'Shotgun_User_FailedLogin',
  'Shotgun_User_Login',
  'Shotgun_User_Logout',
  'Shotgun_User_PasswordChange',
  'Shotgun_ValidationRule_Create',
  'Shotgun_Webhook_Created',
  'Shotgun_Webhook_Deleted',
  'Shotgun_Webhook_Updated',
]);

// Entity lifecycle events are a pattern, not a fixed list: the entity types are
// site-specific (custom entities included), so match the suffix.
const LIFECYCLE_EVENT = /^Shotgun_(\w+)_(New|Change|Retirement|Revival)$/;

type JsonObject = Record<string, unknown>;

const isObject = (value: unknown): value is JsonObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Batched webhooks send { data: { deliveries: [...] } }; the default sends one
 * delivery as { data: {...} }. Decide from the body, never from the
 * x-sg-event-batch-* headers (they are present on non-batched deliveries too).
 */
function normaliseDeliveries(payload: unknown): { batched: boolean; deliveries: JsonObject[] } | null {
  if (!isObject(payload) || !isObject(payload.data)) return null;
  const data = payload.data;
  if (Array.isArray(data.deliveries)) {
    const items: unknown[] = data.deliveries;
    const deliveries = items.filter(isObject);
    return deliveries.length === items.length ? { batched: true, deliveries } : null;
  }
  return { batched: false, deliveries: [data] };
}

/** Idempotency key: delivery_id when present (omitted in batched examples), else the header or the dotted id */
function deliveryKey(delivery: JsonObject, batched: boolean, headerDeliveryId: string | null): string {
  if (typeof delivery.delivery_id === 'string') return delivery.delivery_id;
  if (!batched && headerDeliveryId) return headerDeliveryId;
  return typeof delivery.id === 'string' ? delivery.id : String(delivery.event_log_entry_id ?? 'unknown');
}

function handleDelivery(delivery: JsonObject, key: string): void {
  // Every field is untrusted: check types before reading into it
  const eventType = typeof delivery.event_type === 'string' ? delivery.event_type : undefined;
  const entity = isObject(delivery.entity) ? delivery.entity : {};
  const meta = isObject(delivery.meta) ? delivery.meta : {};
  // Your code: skip if `key` was already processed (deliveries can repeat)
  console.log(`Received ${eventType ?? 'unknown event'} (key ${key}, event log entry ${delivery.event_log_entry_id ?? 'n/a'})`);

  // Payloads over 1 MB arrive with meta.old_value/new_value removed and a warning added
  if (typeof delivery.warning === 'string') {
    console.warn(`Oversized payload, values stripped; re-fetch EventLogEntry ${delivery.event_log_entry_id}`);
  }

  // The "Test Connection" button sends this. Autodesk's advice: return 200 and
  // skip processing. entity.type is null, entity.id is 0, and meta.entity_type /
  // meta.entity_id are the *string* "null" — nothing here points at a real record.
  if (eventType === 'Test_Connection') {
    console.log(`Test Connection from webhook ${meta.hook_id ?? 'n/a'}; skipping processing`);
    return;
  }

  if (eventType && CUSTOM_EVENTS.has(eventType)) {
    switch (eventType) {
      case 'Shotgun_User_FailedLogin':
      case 'ClientUser_FailedLogin':
        console.log(`Failed login (user ${isObject(delivery.user) ? delivery.user.id : 'n/a'})`);
        // Your code: Feed your security alerting
        break;
      case 'Shotgun_Webhook_Created':
      case 'Shotgun_Webhook_Updated':
      case 'Shotgun_Webhook_Deleted':
        // Careful: changes this handler makes to webhooks would feed back in here
        console.log(`Webhook configuration changed: ${eventType}`);
        break;
      default:
        console.log(`Custom event: ${eventType}`);
    }
    return;
  }

  const lifecycle = eventType ? LIFECYCLE_EVENT.exec(eventType) : null;
  if (!lifecycle) {
    console.log(`Unhandled event: ${eventType}`);
    return;
  }

  const [, entityType, action] = lifecycle;
  switch (action) {
    case 'New':
      console.log(`${entityType} ${entity.id} created`);
      // Your code: e.g. kick off a pipeline step for a new Version
      break;
    case 'Change': {
      const field = typeof meta.attribute_name === 'string' ? meta.attribute_name : delivery.attribute_name;
      if (field === 'image' && meta.is_transient === true) {
        // First thumbnail event: the URL is not ready yet, wait for is_transient: false
        console.log(`${entityType} ${entity.id} thumbnail pending`);
        break;
      }
      // old_value/new_value are polymorphic (string, number, null, object) and may be absent
      const hasNewValue = Object.prototype.hasOwnProperty.call(meta, 'new_value');
      console.log(`${entityType} ${entity.id} field ${field ?? 'n/a'} changed${hasNewValue ? '' : ' (new value not included)'}`);
      // Your code: sync the changed field
      break;
    }
    case 'Retirement':
      console.log(`${entityType} ${entity.id} retired (moved to trash)`);
      break;
    case 'Revival':
      console.log(`${entityType} ${entity.id} revived (restored from trash)`);
      break;
  }
}

export async function POST(request: Request) {
  // Read the raw bytes before parsing - the signature covers exactly these bytes
  const rawBody = Buffer.from(await request.arrayBuffer());
  const signature = request.headers.get('x-sg-signature');
  const secret = process.env.AUTODESK_FLOW_WEBHOOK_SECRET;

  if (!secret) {
    console.error('AUTODESK_FLOW_WEBHOOK_SECRET is not set; rejecting webhook');
  }
  if (!verifyAutodeskFlowSignature(rawBody, signature, secret)) {
    console.error(
      `Autodesk Flow signature verification failed (header ${signature ? 'present' : 'missing'}, body ${rawBody.length} bytes)`
    );
    // Keep response bodies short and free of internals: Flow stores 100 chars of them
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
  }

  // Parse the payload only after verification
  let payload: unknown;
  try {
    payload = JSON.parse(rawBody.toString('utf8'));
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const normalised = normaliseDeliveries(payload);
  if (!normalised) {
    return NextResponse.json({ error: 'Unexpected payload shape' }, { status: 400 });
  }

  // X-SG-* headers are only trustworthy now that the body has verified
  const headerDeliveryId = request.headers.get('x-sg-delivery-id');
  const webhookId = request.headers.get('x-sg-webhook-id');

  // Flow allows 6 s per request and throttles the whole site by total response
  // time. This dispatch only logs; for real work, enqueue it (or use after() from
  // next/server) and return straight away.
  for (const delivery of normalised.deliveries) {
    try {
      handleDelivery(delivery, deliveryKey(delivery, normalised.batched, headerDeliveryId));
    } catch (err) {
      // Report processing failures out of band (e.g. the delivery acknowledgement
      // via the REST API) rather than failing a delivery that was received
      console.error(`Failed to process delivery from webhook ${webhookId}:`, err);
    }
  }

  return NextResponse.json({ received: true });
}
