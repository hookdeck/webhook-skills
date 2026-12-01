# Webflow Webhooks Overview

## What Are Webflow Webhooks?

Webflow webhooks are HTTP callbacks that notify your application when events occur in a Webflow site. They enable real-time integration with external systems, allowing you to react to form submissions, content changes, ecommerce orders, and site publishing events.

## Common Event Types

| Event | Triggered When | Common Use Cases |
|-------|----------------|------------------|
| `form_submission` | A form is submitted on your site | Lead capture, email notifications, CRM integration |
| `site_publish` | Site is published | Clear CDN caches, trigger static site builds, notify team |
| `page_created` | New page created | Content auditing, SEO tools integration |
| `page_metadata_updated` | Page metadata changes | Update sitemap, SEO monitoring |
| `page_deleted` | Page is deleted | Remove from external indexes, cleanup |
| `ecomm_new_order` | New ecommerce order placed | Order processing, inventory management, fulfillment |
| `ecomm_order_changed` | Order status/details change | Update shipping, customer notifications |
| `ecomm_inventory_changed` | Product inventory changes | Sync with external inventory systems |
| `collection_item_created` | CMS item created | Content syndication, search indexing |
| `collection_item_changed` | CMS item updated | Update external systems, clear caches |
| `collection_item_deleted` | CMS item deleted | Remove from external systems |
| `collection_item_published` | CMS item published | Invalidate caches, publish downstream content |
| `collection_item_unpublished` | CMS item unpublished | Update content visibility |
| `comment_created` | A comment is added to a page | Notify editors, route review workflows |

### Removed event types

| Event | Status |
|-------|--------|
| `user_account_added` | Removed January 29, 2026 |
| `user_account_updated` | Removed January 29, 2026 |
| `user_account_deleted` | Removed January 29, 2026 |

Webflow's [changelog](https://developers.webflow.com/home/changelog/2026/1/29)
says the User Accounts APIs and these three webhooks were removed from every
API version on January 29, 2026, as part of the User Accounts sunset. They are
not accepted `triggerType` values. They stay listed here so existing
integrations can recognise the names; don't register webhooks for them.

## Event Payload Structure

All Webflow webhook events follow a consistent structure:

```json
{
  "triggerType": "event_name",
  "payload": {
    // Event-specific data
  }
}
```

### Example: Form Submission Event

From Webflow's [Working with webhooks](https://developers.webflow.com/data/docs/working-with-webhooks) tutorial, with the email replaced by a placeholder:

```json
{
  "triggerType": "form_submission",
  "payload": {
    "name": "Email Form",
    "siteId": "65427cf400e02b306eaa049c",
    "data": {
      "Email 2": "user@example.com"
    },
    "submittedAt": "2024-07-30T20:07:15.220Z",
    "id": "66a947f35b9d7ba400e22733",
    "formId": "65429eadebe8a9f3a30f62d7"
  }
}
```

The keys under `data` are your form's field names.

### Ecommerce Order Events

`ecomm_new_order` and `ecomm_order_changed` carry the full order: `orderId`,
`status` (`pending`, `unfulfilled`, `fulfilled`, `disputed`, `dispute-lost` or
`refunded`), `customerPaid` and `netAmount` (each `{unit, value, string}`),
`customerInfo`, the addresses, `purchasedItems`, `stripeDetails` and `totals`.
See the example on [All Events](https://developers.webflow.com/data/reference/all-events#ecomm_new_order).

### Example: CMS Collection Item Event

From [All Events](https://developers.webflow.com/data/reference/all-events) (single locale; `fieldData` follows your collection's schema):

```json
{
  "triggerType": "collection_item_created",
  "payload": {
    "id": "582b900cba19143b2bb8a759",
    "siteId": "1111111",
    "workspaceId": "1111111",
    "collectionId": "1111111",
    "lastPublished": null,
    "lastUpdated": "2023-03-27T22:26:40.926Z",
    "createdOn": "2023-03-27T22:26:40.926Z",
    "archived": false,
    "draft": true,
    "fieldData": {
      "name": "hello world",
      "slug": "hello-world",
      "favoriteColor": "#ff00ff"
    }
  }
}
```

If you edit or delete an item across multiple locales, Webflow sends one
webhook per locale.

## Webhook Limits

| Criteria | Limit |
|----------|-------|
| Max webhooks per trigger type, per site | 75 |
| Retry attempts after a failed delivery | 3 |
| Interval between retries | 10 minutes |

Only an HTTP `200` counts as success. Any other status, a redirect, an SSL
certificate problem or a slow response is a failure, and Webflow deactivates a
webhook that fails repeatedly and notifies you by email. Webflow doesn't
publish a timeout value.

## Security Considerations

- **Signature Verification**: Webhooks created by an OAuth app, or with the API using a site token after April 14, 2025, include signature headers; dashboard-created webhooks don't
- **HTTPS Only**: Webhook endpoints must use HTTPS in production
- **Timestamp Validation**: Check timestamps to prevent replay attacks (5-minute window)
- **Raw Body**: Always use the raw request body for signature verification

## Full Event Reference

For the complete list of events and their payload structures, see [Webflow's webhook documentation](https://developers.webflow.com/data/docs/working-with-webhooks).