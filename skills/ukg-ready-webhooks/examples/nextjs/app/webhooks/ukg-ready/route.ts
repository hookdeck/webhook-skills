// Generated with: ukg-ready-webhooks skill
// https://github.com/hookdeck/webhook-skills
import { NextRequest, NextResponse } from 'next/server';
import { verifyUkgReadyRequest } from '../../../lib/verify-ukg-ready';

/**
 * Every delivery uses one envelope (Webhooks Events Catalog): EventId, EventTime (UTC),
 * EventType, CompanyName and Payload, which holds the fields selected on the subscription.
 * UKG prints EventType values only for ACCOUNT_CREATED and EMPLOYEE_SCHEDULE_UPDATE
 * (ACCOUNT_UPDATED appears as a Category), so capture one delivery per subscription before
 * routing on other values. The Employee Schedule Update example puts CompanyName inside Payload.
 */
function handlePayload(event: Record<string, unknown>): void {
  console.log(`UKG Ready ${event.EventType} ${event.EventId} at ${event.EventTime}`);
  switch (event.EventType) {
    case 'ACCOUNT_CREATED':
      // Your code: create the employee from event.Payload.EmployeeId and the selected fields (upsert)
      break;
    case 'EMPLOYEE_SCHEDULE_UPDATE':
      // Your code: replace the employee's schedule from event.Payload.WeekScheduleTable
      break;
    default:
      // Log EventType values you don't handle yet, and still return 200
      console.log(`Unhandled UKG Ready EventType: ${event.EventType}`);
  }
}

export async function POST(request: NextRequest) {
  // Authenticate before reading or parsing the body.
  if (!verifyUkgReadyRequest(request.headers)) {
    return NextResponse.json({ error: 'Invalid or missing Authorization header' }, { status: 401 });
  }

  let payload: unknown;
  try {
    // Read the raw text so any content type works.
    payload = JSON.parse(await request.text());
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return NextResponse.json({ error: 'Expected a JSON object' }, { status: 400 });
  }

  try {
    handlePayload(payload as Record<string, unknown>);
  } catch (err) {
    console.error('Error handling UKG Ready webhook:', err);
    return NextResponse.json({ error: 'Handler error' }, { status: 500 });
  }

  return NextResponse.json({ received: true });
}
