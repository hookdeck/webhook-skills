# Anchor Webhooks Overview

## What Are Anchor Webhooks?

[Anchor](https://getanchor.co) is a Nigerian banking-as-a-service platform. When something happens in your organization (a customer passes KYC, an account opens, money arrives, a transfer settles), Anchor creates an **Event** and `POST`s it as JSON to every webhook endpoint subscribed to that event type. Each delivery is signed in the `x-anchor-signature` header with the webhook's token.

Events are intentionally minimal: they name the event and point at the related resources. Fetch the resource from the API for details, or turn on **Support Included** on the webhook to receive the related resources in the payload. Sandbox webhooks receive sandbox events and live webhooks receive live events.

## Event Payload Structure

```json
{
  "data": {
    "id": "17314910010651037850-anc_py_et",
    "type": "payin.received",
    "attributes": {
      "createdAt": "2024-11-13T09:43:21.065172119"
    },
    "relationships": {
      "payIn": {
        "data": { "id": "17314909327443804742-anc_py", "type": "PayIn" }
      }
    }
  }
}
```

| Field | Meaning |
|-------|---------|
| `data.id` | Event id: dedupe on it |
| `data.type` | Event type: dispatch on it |
| `data.attributes.createdAt` | When the event was created |
| `data.relationships` | Related resources, by JSON:API `{ id, type }` reference (`DepositAccount`, `VirtualNuban`, `PayIn`, `CardPayment`...) |
| `included` | Full related resources, only when the webhook has Support Included on |

## Common Event Types

| Event | Triggered When | Common Use Cases |
|-------|----------------|------------------|
| `customer.created` | A customer is created | Start onboarding |
| `customer.identification.approved` | KYC is approved | Open accounts |
| `account.opened` | A deposit account is opened | Show account details |
| `payment.received` | Money arrives in a virtual account number | Show a pending credit |
| `payment.settled` | That money is settled into the deposit account | Give value to the customer |
| `nip.inbound.completed` | An inbound bank transfer is settled | Give value to the customer |
| `nip.transfer.successful` | An outgoing NIP transfer succeeds | Mark a payout complete |
| `nip.transfer.failed` / `nip.transfer.reversed` | An outgoing transfer fails or is reversed | Refund the customer's balance |
| `bills.successful` | A bill payment succeeds | Deliver airtime, data or a token |

## All Documented Event Types

From Anchor's [Event Types](https://docs.getanchor.co/docs/event-types-1) page (Anchor notes the list may not include every event):

- **Customers:** `customer.created`, `customer.updated`, `customer.identification.approved`, `customer.identification.manualReview`, `customer.identification.error`, `customer.identification.rejected`, `customer.identification.reenter_information`, `customer.identification.awaitingDocument`, `document.approved`, `document.rejected`
- **Accounts:** `account.opened`, `account.closed`, `account.frozen`, `account.unfrozen`, `account.creation.failed`, `accountNumber.created`, `sub_account.created`
- **Incoming money:** `payin.received`, `payment.received`, `payment.settled`, `nip.inbound.received`, `nip.inbound.completed`, `nip.incomingTransfer.received`
- **Transfers:** `nip.transfer.initiated`, `nip.transfer.successful`, `nip.transfer.failed`, `nip.transfer.reversed`, `book.transfer.initiated`, `book.transfer.successful`, `book.transfer.failed`
- **Bulk transfers:** `bulkTransfer.started`, `bulkTransfer.completed`, `bulkTransfer.partiallyCompleted`, `bulkTransfer.failed`
- **Bills:** `bills.initiated`, `bills.successful`, `bills.failed`
- **Reports and statements:** `balance_summary.reporting.*`, `transaction_history.reporting.*`, `statement.*` (`initiated`, `scheduled`, `completed`, `failed`)

Other pages name more events: `virtualNuban.created` and `virtualNuban.closed` in the webhook examples, and `cardPayment.authorized`, `cardPayment.settled`, `cardPayment.declined`, `cardPayment.refunded` and others on [Card Payment Events](https://docs.getanchor.co/docs/card-payment-events). `GET /api/v1/events/event-types` (the Event Types API) returns the current list.

## Delivery and Retries

- `deliveryMode` is chosen per webhook. **`AtMostOnce`**: one attempt; a timeout or any response other than 200 is not retried. **`AtLeastOnce`**: a timeout or non-successful response is retried. The Create Webhooks page says 5 retries; the Manage Webhooks page says "a delivery backoff policy of 26 times"
- Return **200** quickly and do slow work asynchronously
- Deliveries can repeat: dedupe on `data.id`
- Events are kept for 30 days. Resend one from the dashboard: Developers → Events → select the event → Deliveries → Resend
- Anchor sends webhooks from `18.133.55.102`

## Full Event Reference

See Anchor's [Webhooks and Events overview](https://docs.getanchor.co/docs/webhooks-overview) and [Event Types](https://docs.getanchor.co/docs/event-types-1).
