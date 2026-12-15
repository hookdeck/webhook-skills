# MultiSafepay Webhooks Overview

## What Are MultiSafepay Webhooks?

[MultiSafepay](https://www.multisafepay.com) is a Dutch payment service provider. Its webhook (also called notification URL) tells your server when an order's or transaction's status changes, for example when:

- A customer completes a payment
- A payment is declined or fails
- A customer starts paying but doesn't finish
- An order is shipped
- A refund is processed
- A chargeback is opened or changes status

You can set the webhook URL per **website** (dashboard) or per **order** (`payment_options.notification_url`). If both are set, the order-level URL is used first, and if that notification fails MultiSafepay sends it to the website-level URL straight away. Terminal groups (POS) have their own webhook URL.

## Request Format

```
POST {your-webhook-endpoint}?transactionid=my-order-id&timestamp=140292929
Auth: MTY0MTIxODg4NDowNmNiZjIy...
Content-Type: application/json

{"amount":1000,"amount_refunded":0,"costs":[...],"created":"2022-01-03T15:08:02","currency":"EUR",
 "customer":{...},"description":"product description","financial_status":"initialized",
 "order_id":"my-order-id","payment_details":{...},"payment_methods":[...],"reason":"",
 "status":"initialized","transaction_id":"123456789", ...}
```

- `transactionid` in the URL is your `order_id`; `timestamp` is when the notification was triggered. MultiSafepay says you can ignore notifications without the `timestamp` parameter or with an unchanged status
- The body is the order/transaction as `GET /v1/json/orders/{order_id}` returns it
- IBANs are masked (last 4 digits) in POST notifications by default
- `GET` notifications (if you choose `notification_method: GET`) have no body and **no signature**: you'd have to fetch the order to learn anything. Use POST

## Common Statuses

| Status | Triggered When | Common Use Cases |
|--------|----------------|------------------|
| `initialized` | Customer started a payment; also a refund being initiated | Show "awaiting payment" |
| `completed` | Customer completed the payment (or a refund/chargeback completed) | Fulfil the order, send a receipt |
| `uncleared` | Payment needs a manual capture or decline | Review, then capture or decline |
| `declined` | Issuer or acquirer declined | Ask for another payment method |
| `cancelled` | Transaction cancelled | Release stock |
| `void` | Order voided, e.g. after a chargeback request | Flag the order |
| `expired` | Customer didn't complete payment in time | Release stock |
| `shipped` | Order shipped, funds pending | Track settlement |
| `refunded` / `partial_refunded` | Refund processed | Update accounting |

`status` is the order status; `financial_status` is the transaction status. A customer who starts paying but gets no PSP ID ends up as `cancelled`. Card payments on POS devices can produce soft declines. See [payment statuses](https://docs.multisafepay.com/docs/payment-statuses).

## Acknowledgement, Timeout and Resends

- Return **HTTP 200** with a body that **starts or ends with `OK`**, or contains `MULTISAFEPAY_OK`, `>OK<` or `"OK"`. Example: `Content-Type: text/plain` and the body `OK`
- The notification times out after **15 seconds**
- Until acknowledged, MultiSafepay resends **3 times at 15-minute intervals**, each with a **new timestamp** (so a new signature)
- You can resend manually from the dashboard: Transactions > Transaction overview > the transaction > Notification history > Resend. Transactions > Notifications lists everything sent

## Fallback Status Checks

Notifications can be delayed under high volume. MultiSafepay recommends keeping the webhook as the primary path and, if the final status hasn't arrived when the customer returns to your `redirect_url`, calling `GET /v1/json/orders/{order_id}`, then a later delayed check if still unresolved.

## Idempotency

The same status can arrive more than once (resends, manual resends, status checks). Don't fulfil, email or reduce stock twice: key your processing on `order_id` plus `status`.

## Full Reference

See [MultiSafepay's webhook documentation](https://docs.multisafepay.com/docs/webhook).
