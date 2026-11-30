# Replicate Webhooks Overview

## What Are Replicate Webhooks?

Replicate uses webhooks to notify your application about prediction status changes in real-time. Instead of polling for prediction results, you can receive instant notifications when predictions start, generate output, produce logs, or complete.

## Common Event Types

| Event | Triggered When | Common Use Cases |
|-------|----------------|------------------|
| `start` | Prediction begins processing | Update UI to show "processing" state, notify users |
| `output` | Prediction generates output | Stream partial results, display progress |
| `logs` | Log output is generated | Display progress messages, debug information |
| `completed` | Prediction reaches terminal state (succeeded/failed/canceled) | Process final results, handle errors, update database |

## Event Payload Structure

The request body is the prediction object itself, with the same structure the
[get a prediction](https://replicate.com/docs/reference/http#predictions.get) API returns.
There is no `type` field and no wrapper: the `webhook_events_filter` value that triggered a
delivery is never sent, so read the phase from `status`, `output` and `logs`. A training's
webhook carries the training object instead.

Replicate's example of an unfinished prediction:

```json
{
  "id": "ufawqhfynnddngldkgtslldrkq",
  "version": "5c7d5dc6dd8bf75c1acaa8565735e7986bc5b66206b55cca93cb72c9bf15ccaa",
  "created_at": "2022-04-26T22:13:06.224088Z",
  "started_at": null,
  "completed_at": null,
  "status": "starting",
  "input": {
    "text": "Alice"
  },
  "output": null,
  "error": null,
  "logs": null,
  "metrics": {}
}
```

## Webhook Events Filter

You can control which events trigger webhook requests using `webhook_events_filter`:

- **Default behavior**: Sends requests for new outputs and prediction completion
- **Custom filtering**: Specify exact events you want to receive
- **Rate limiting**: `output` and `logs` requests are sent at most once every 500ms; `start` and `completed` are always sent

Example configuration:
```javascript
const prediction = await replicate.predictions.create({
  version: "d55b9f2d...",
  input: { prompt: "call me later maybe" },
  webhook: "https://example.com/webhooks/replicate",
  webhook_events_filter: ["start", "completed"] // Only receive start and completed events
});
```

## Prediction Status Flow

1. **starting** → Prediction created, waiting for resources
2. **processing** → Model is actively running
3. **succeeded** → Completed successfully with output
4. **failed** → Error occurred during processing
5. **canceled** → Prediction was canceled, or passed its deadline after starting
6. **aborted** → Prediction passed its deadline before it started running

Only the terminal webhook (`succeeded`, `failed` or `canceled`) is retried. Webhooks for one
prediction can arrive out of order, so ignore anything after a terminal status.

## Full Event Reference

For the complete list of webhook details and configuration options, see [Replicate's webhook documentation](https://replicate.com/docs/topics/webhooks).