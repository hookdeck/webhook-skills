# Talkable Webhooks Overview

## What Are Talkable Webhooks?

[Talkable](https://www.talkable.com) runs referral and loyalty programs. Its **Custom App** (Site Settings → App Store → Custom app) sends Talkable event data to one Endpoint URL as HTTP `POST` requests with a JSON body. You choose which **actions** to turn on, which **payload attributes** each sends, and Liquid **trigger criteria** that decide when it fires. Each request is signed with the installation's webhook key in `x-talkable-signature`.

You can install Custom App more than once (one Endpoint URL per installation) to route actions to different endpoints.

Talkable's older **Webhooks** feature (`referral_web_hook`, `reward_web_hook`, ...) is different: it posts a form field `payload` with a site-wide `key` parameter and no HMAC signature. Talkable recommends migrating to Custom App.

## Common Event Types (Actions)

| Action | Triggered When | Default fields | Common Use Cases |
|--------|----------------|----------------|------------------|
| Referral create | A referral is created | `site_id`, `campaign_id`, `referral_status`, `advocate_email`, `friend_email` | CRM sync |
| Referral status change | A referral changes status | same as above | Approve / void rewards in your system |
| Send reward | A reward is paid, excluding loyalty points | `description`, `amount`, `coupon_code`, `reason`, `site_id` | Issue credit, email the coupon |
| Event | A new Purchase or Event is registered | `site_id`, `type`, `created_at`, `event_category`, `event_number`, `subtotal`, `currency_iso_code`, `email` | Attribution, analytics |
| Refund | A refund is created | `site_id`, `refunded_at`, `partially_refunded`, `refunded_by`, `subtotal`, `refund_subtotal` | Claw back rewards |
| Sync signups | An advocate or friend signs up (opted in or not) | `site_id`, `email`, `email_optin`, `phone_number`, `phone_optin` | Add to your ESP |
| Sync email opt-ins | A person opts in to email | `site_id`, `email`, `email_optin` | Subscribe to a list |
| Sync phone opt-ins | A person opts in to text messages | `site_id`, `email`, `phone_number` | Subscribe to SMS |
| Unsubscribe | A person unsubscribes from Talkable emails | `site_id`, `email` | Suppress in your ESP |
| Offer share | An advocate shares an offer | `share_type`, `site_id` | Engagement tracking |
| Create coupon | Talkable generates a coupon to send to your store | `site_id`, `coupon_code`, `coupon_discount_amount`, `coupon_percentage_discount`, `coupon_expires_at` | Create the coupon in your store |
| Sync loyalty actions | A loyalty member performs an action | `site_id`, `email` | Loyalty analytics |
| Sync loyalty tier transitions | A member changes loyalty tier | `site_id`, `email` | Tier perks |
| Send wallet install event | An eligible wallet pass is registered (replaces the wallet welcome email) | `site_id`, `email`, `pass_provider` | Send your own welcome email |

Two more actions, **Click reward verification** and **Check Unsubscribed**, ask your endpoint a question and read a JSON boolean from the response (for example `{"result": {"unsubscribed": true}}`, with a configurable path). They have a 1-second default timeout (up to 10 seconds).

## Event Payload Structure

Bodies are flat JSON objects of the action's payload attributes. Blank values are omitted. There is **no event-name or event-id field by default**, so add custom attributes in each action's Payload attributes table, for example:

| Attribute name | Value | Why |
|----------------|-------|-----|
| `action` | `referral_status_change` (fixed text) | Dispatch on it (the examples in this skill read `action`) |
| `event_id` | `{{ origin.id }}` | Deduplicate retried deliveries |
| `campaign_name` | `{{ campaign.name }}` | Extra context |

Example body of a Referral status change action with those additions:

```json
{
  "action": "referral_status_change",
  "site_id": "1",
  "campaign_id": 12345,
  "referral_status": "approved",
  "advocate_email": "advocate@example.com",
  "friend_email": "friend@example.com"
}
```

A few payload-table keys configure the request instead of the body: `headers[Header-Name]` adds a request header (not signed), `_request_timeout` sets the timeout.

## Delivery and Retries

- Talkable rejects `localhost` and private or reserved IPs: use a public HTTPS endpoint with a valid certificate
- Any **2xx** status is success; no response body is required
- HTTP errors and timeouts are failed deliveries and **can be retried**; handle the same event more than once
- Ordinary requests time out after **10 seconds** by default (1-60 via `_request_timeout`)
- Talkable sends from a published list of IP addresses (see the Custom App docs)

## Full Event Reference

See Talkable's [Custom App](https://docs.talkable.com/email_marketing_and_automation/custom_app.html) and [Events and actions](https://docs.talkable.com/advanced_features/app_store/events/) docs. The **Show available variables** button on each action lists the Liquid variables it can send.
