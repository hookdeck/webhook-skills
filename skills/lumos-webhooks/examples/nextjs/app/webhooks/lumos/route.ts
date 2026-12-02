// Generated with: lumos-webhooks skill
// https://github.com/hookdeck/webhook-skills
import { NextRequest, NextResponse } from 'next/server';
import { authenticateLumos } from '../../../lib/verify-lumos';

// SIEM webhook: one activity-log entry, type in event.event_type.
// Provisioning/Deprovisioning webhook: application, permissions, target_user (no event name).
interface LumosPayload {
  event?: { event_type?: string; event_hash?: string; [key: string]: unknown };
  application?: { app_id?: string; instance_id?: string; user_friendly_label?: string };
  permissions?: unknown[];
  target_user?: { email?: string; given_name?: string; family_name?: string };
  [key: string]: unknown;
}

function handleWebhook(payload: LumosPayload): void {
  if (payload.event && typeof payload.event === 'object') {
    const { event_type: eventType, event_hash: eventHash } = payload.event;
    switch (eventType) {
      case 'APP_STORE_APPROVE_ACCESS_REQUEST':
      case 'USER_OFFBOARDING_COMPLETE':
        console.log(`Lumos ${eventType} (${eventHash})`);
        // Your code: deduplicate on event_hash, then act on the entry
        break;
      default:
        console.log(`Ignoring Lumos ${eventType}`);
    }
    return;
  }
  const email = payload.target_user?.email;
  const app = payload.application?.app_id;
  const permissions = Array.isArray(payload.permissions) ? payload.permissions : [];
  console.log(`Lumos access change for ${email || 'unknown user'} on ${app || 'unknown app'}: ${permissions.length} permission(s)`);
  // Your code: grant or remove the listed permissions (or queue the work)
}

export async function POST(request: NextRequest) {
  // Read as text so any content type is accepted, and authenticate before parsing.
  const raw = await request.text();
  if (!authenticateLumos(request.headers, raw)) {
    return NextResponse.json({ error: 'Invalid Lumos signature or webhook header' }, { status: 401 });
  }

  let payload: unknown;
  try {
    payload = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return NextResponse.json({ error: 'Expected a JSON object' }, { status: 400 });
  }

  try {
    handleWebhook(payload as LumosPayload);
  } catch (err) {
    console.error('Error handling Lumos webhook:', err);
    return NextResponse.json({ error: 'Handler error' }, { status: 500 });
  }

  // Provisioning and Deprovisioning webhooks count as successful only on a 204 or a
  // JSON `response` value; SIEM webhooks accept any 2xx. 204 works for all three.
  return new NextResponse(null, { status: 204 });
}
