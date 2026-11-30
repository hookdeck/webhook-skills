# Scrapfly Webhooks Overview

## What Are Scrapfly Webhooks?

Scrapfly is a web scraping API. When you submit a long-running job (async scrape, extraction, screenshot, or a Crawler run), Scrapfly delivers the result to a webhook endpoint you configure in the dashboard.

A webhook is identified by a **name** in the dashboard. You attach it to a request by passing `webhook_name=<name>` on the Scrape / Extraction / Screenshot API call, or by configuring it on the Crawler job. Scrapfly then POSTs the result (or, for the Crawler, lifecycle events) to your endpoint.

## Resource Types

The `X-Scrapfly-Webhook-Resource-Type` header tells you which product the delivery came from. Use it to dispatch when one endpoint handles multiple Scrapfly products:

| Resource Type | Triggered When | Common Use Cases |
|---------------|----------------|------------------|
| `scrape` | An async Scrape API job finishes | Save HTML / extracted fields, kick off downstream parsing |
| `extraction` | An async Extraction API job finishes | Persist structured data, enqueue follow-up enrichment |
| `screenshot` | An async Screenshot API job finishes | Store the image (the body is the image bytes), notify users |
| `crawl` | A Crawler API event fires | See Crawler Events below |

The body of a `scrape` / `extraction` / `screenshot` webhook is the full JSON response of the corresponding synchronous API call with a `context` overlay added:

```json
{
  "...api_response": "...",
  "context": {
    "...api_context": "...",
    "webhook": {
      "name": "my-webhook",
      "secret": "<signing secret — DO NOT log>",
      "consecutive_failed_count": 0
    },
    "job": {
      "uuid": "550e8400-e29b-41d4-a716-446655440000"
    }
  }
}
```

The webhook overlay always carries:

- `context.webhook.name` — webhook name configured in the dashboard
- `context.webhook.secret` — the signing secret (**never log or echo this field**)
- `context.webhook.consecutive_failed_count` — current consecutive-failure count
- `context.job.uuid` — job UUID (same value as `X-Scrapfly-Webhook-Job-Id`)

Product-specific fields (such as `result.content`, `result.data`, `result.screenshot_url`, or the API's own `context.url`) come from the underlying API response — see the [Scrape](https://scrapfly.io/docs/scrape-api/getting-started), [Extraction](https://scrapfly.io/docs/extraction-api/getting-started), and [Screenshot](https://scrapfly.io/docs/screenshot-api/getting-started) getting-started pages for shapes.

## Crawler Events

The Crawler API is a separate product that delivers **lifecycle events** rather than a single result. Each event has an `event` field in the body (and an `X-Scrapfly-Crawl-Event-Name` header):

| Event | Default? | Triggered When |
|-------|----------|----------------|
| `crawler_started` | Yes | Crawl job started |
| `crawler_stopped` | Yes | The crawl ended without succeeding (`state.stop_reason`: seed URL failed, crawler error, or credit budget) |
| `crawler_cancelled` | Yes | The crawl was cancelled |
| `crawler_finished` | Yes | The crawl completed after visiting at least one URL (the success signal) |
| `crawler_url_visited` | Opt-in | A URL was fetched successfully |
| `crawler_url_discovered` | Opt-in | A new URL was added to the queue |
| `crawler_url_skipped` | Opt-in | A URL was skipped (deduped, filtered) |
| `crawler_url_failed` | Opt-in | A URL fetch failed |
| `crawler_search_ready` | Opt-in | Search index published for a `search=true` crawl |
| `crawler_search_failed` | Opt-in | Search index for a `search=true` crawl could not be published |
| `crawler_updated` | Opt-in | An auto-refresh run changed at least one page |

By default Scrapfly only delivers the four lifecycle events: `crawler_started`, `crawler_stopped`, `crawler_cancelled`, `crawler_finished`. The per-URL events (`crawler_url_visited`, `crawler_url_discovered`, `crawler_url_skipped`, `crawler_url_failed`) are high-volume and must be enabled explicitly via the `webhook_events` parameter when submitting the crawl job.

Example Crawler payload (`crawler_started`, from Scrapfly's crawler webhook docs):

```json
{
    "event": "crawler_started",
    "payload": {
        "crawler_uuid": "60cf1121-9de4-43fc-a0c6-7dda1721a65b",
        "project": "default",
        "env": "LIVE",
        "seed_url": "https://web-scraping.dev/products",
        "action": "started",
        "state": {
            "duration": 1,
            "urls_visited": 0,
            "urls_extracted": 0,
            "urls_failed": 0,
            "urls_skipped": 0,
            "urls_to_crawl": 0,
            "api_credit_used": 0,
            "stop_reason": null,
            "start_time": 1762939798,
            "stop_time": 1762939799
        },
        "links": {
            "status": "https://api.scrapfly.io/crawl/60cf1121-9de4-43fc-a0c6-7dda1721a65b/status"
        }
    }
}
```

## Common Headers

| Header | Description |
|--------|-------------|
| `X-Scrapfly-Webhook-Signature` | HMAC-SHA256 of the raw body, **uppercase hex** |
| `X-Scrapfly-Webhook-Signature-Lowercase` | Same signature in lowercase hex |
| `X-Scrapfly-Webhook-Id` | Identifies the webhook (the same on every delivery from it); not an idempotency key |
| `X-Scrapfly-Webhook-Name` | Name of the webhook configured in the dashboard |
| `X-Scrapfly-Webhook-Resource-Type` | `scrape`, `extraction`, `screenshot`, or `crawl` |
| `X-Scrapfly-Webhook-Job-Id` | Job UUID returned at enqueue time — reconciliation key |
| `X-Scrapfly-Webhook-Env` | Environment label (e.g. `LIVE`) |
| `X-Scrapfly-Webhook-Project` | Project name |
| `X-Scrapfly-Crawl-Event-Name` | Crawler API event name (e.g. `crawler_finished`) |
| `X-Scrapfly-Log-Uuid` / `X-Scrapfly-Log-Url` | Pointers to the Scrapfly log entry for the delivery |

## Delivery & Retries

Scrapfly says retries can deliver the same event twice. Use `X-Scrapfly-Webhook-Job-Id` as the idempotency key for scrape, extraction and screenshot jobs (one delivery per job). For crawler events, every event of a crawl shares `payload.crawler_uuid`, and per-URL events repeat the event name, so key on `crawler_uuid` + event name, plus the URL for per-URL events.

Retry schedule on non-2xx responses (or timeout):

| Attempt | Delay after previous |
|---------|----------------------|
| 1 | initial delivery |
| 2 | 30 s |
| 3 | 1 min |
| 4 | 5 min |
| 5 | 30 min |
| 6 | 1 h |
| 7 | 1 d |

After a run of consecutive failures (**50** per the Scrape API page, **100** per the Extraction, Screenshot and Crawler pages) Scrapfly automatically **disables** the webhook — no further deliveries are attempted until you re-enable it in the dashboard. Because of this, handlers should:

- Return 2xx as soon as the signature is verified and the job is enqueued.
- Surface processing errors out-of-band (logs, alerts, dead-letter queue) rather than 5xx-ing back to Scrapfly.

## Full Event Reference

- [Scrape API webhook](https://scrapfly.io/docs/scrape-api/webhook)
- [Extraction API webhook](https://scrapfly.io/docs/extraction-api/webhook)
- [Screenshot API webhook](https://scrapfly.io/docs/screenshot-api/webhook)
- [Crawler API getting started](https://scrapfly.io/docs/crawler-api/getting-started)
