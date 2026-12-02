# WebinarJam Webhooks Overview

## What Are WebinarJam Webhooks?

WebinarJam and EverWebinar share a **Custom Webhook** autoresponder integration. The help
center says it "sends real-time data from WebinarJam or EverWebinar to an external endpoint
(URL). When a specific action occurs, such as a user registering or attending a webinar, the
system sends registrant data to the webhook URL you define."

The 8.17.0 release notes add: "For each trigger (e.g., registration, attended live, missed
live), we send a POST request with" lead details (first name, last name, email, phone, etc.),
key links (live room, replay, unsubscribe). The 8.18.1 release notes add that registration data
now includes custom fields "via POST webhooks".

Requests are **unsigned**: no HMAC, signing secret or timestamp. The only authentication is a
Bearer token or custom header you configure (see [verification.md](verification.md)). The docs
describe no retries, ordering or delivery ID, so make handlers idempotent (for example key on
email plus trigger plus webinar). With "Trigger automations for repeat registrations" on, rules
run again when the same email registers again, carrying the latest registration.

## What Triggers Fire Webhooks?

Triggers are the conditions of the webinar's automation rules (Edit webinar > Integrations >
Custom Webhook > trigger condition). The help center gives If they register, If they attend the
live webinar, If they attend the webinar replay, If they purchase your product, If they miss the
webinar and If they leave early as examples. Positive triggers run as soon as the event occurs;
negative ones (missed, left early) run after the session ends. For replays, only the register,
attend replay and purchase triggers apply. The request carries **no documented event string**.

Each rule can use a different webhook URL, so the examples route on a `trigger` query parameter
you put in the rule's URL (`?trigger=registered`, `?trigger=missed` and so on). The values are
yours, not WebinarJam strings. A separate path per rule works just as well.

## Payload Structure

WebinarJam documents no field names, content type or example body. Capture a real delivery for
each rule (for example in the Hookdeck CLI web UI) before you parse specific fields.

## Full Event Reference

See [Connect and use a custom webhook](https://support.webinarjam.com/en/articles/15370084-connect-and-use-a-custom-webhook)
and the [8.17.0 release notes](https://support.webinarjam.com/en/articles/15370089-2026-apr-6-webinarjam-8-17-0-release-notes).
