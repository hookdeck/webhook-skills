# Microsoft Teams Outgoing Webhooks Overview

## What Are Outgoing Webhooks?

An outgoing webhook lets a Teams channel talk to your service without building a full Bot Framework bot. You add it to a team with a name, and users invoke it by **@mentioning** that name in a channel. Teams sends the message to your callback URL, and your response appears in the same reply chain.

| Feature | What Microsoft documents |
|---------|--------------------------|
| Scope | Team level. Each team needs its own outgoing webhook. Visible to all team members. |
| Trigger | Reactive only: users must **@mention** the webhook. Only in **public channels**, not personal or private scope. |
| Request | HTTP `POST` with a JSON Bot Framework activity, signed with `Authorization: HMAC <base64>`. |
| Response | Appears in the same chain as the original message. Can carry Bot Framework message content: text, images, cards. Cards support only the `openURL` action. |
| Timeout | Your code gets **5 seconds** to respond before the connection times out. |
| API access | None. Outgoing webhooks can't call other Teams APIs (roster, channel list, ...). |

Use them for slash-command-style helpers ("@Helper status", "@Helper ticket 123"), lookups and simple notifications back into the thread.

## The Request

Teams sends a Bot Framework `message` activity ("a standard Azure bot service messaging schema"). Microsoft's outgoing webhook page prints no inbound example, so log one real request before relying on any field. The Activity object in the [Bot Connector API reference](https://learn.microsoft.com/en-us/azure/bot-service/rest-api/bot-framework-rest-connector-api-reference) defines the fields, including:

| Field | Use |
|-------|-----|
| `type` | `message` for an @mention |
| `text` | The message the user posted. Microsoft's Node sample looks for commands in it with `includes()` |
| `from.name` | Who posted it (Microsoft's samples read it) |
| `id`, `timestamp` | The activity's ID and when it was sent |
| `conversation`, `channelData` | Where it was posted |

## The Response

Return JSON. A text reply:

```json
{ "type": "message", "text": "This is a reply!" }
```

An Adaptive Card reply (from Microsoft's examples):

```json
{
  "type": "message",
  "attachments": [
    {
      "contentType": "application/vnd.microsoft.card.adaptive",
      "content": {
        "type": "AdaptiveCard",
        "version": "1.4",
        "body": [{ "type": "TextBlock", "text": "Request sent by: Megan" }]
      }
    }
  ]
}
```

Hero cards (`application/vnd.microsoft.card.hero`) work too. Only `openURL` actions are supported on cards.

## Behind Hookdeck

Teams waits for the response and posts it. Hookdeck accepts the request and replies to Teams itself, before your destination runs, so your handler's reply is never posted. Set a custom response on the Hookdeck source (content type JSON, body like `{"type":"message","text":"Received"}`). Use Hookdeck when you want queueing, retries and replay for the processing, and post any result back through another route.

## Full Reference

- [Create Outgoing Webhooks](https://learn.microsoft.com/en-us/microsoftteams/platform/webhooks-and-connectors/how-to/add-outgoing-webhook) ([raw markdown](https://github.com/MicrosoftDocs/msteams-docs/blob/main/msteams-platform/webhooks-and-connectors/how-to/add-outgoing-webhook.md), which keeps the tabbed sections)
- [Microsoft's outgoing webhook samples](https://github.com/OfficeDev/Microsoft-Teams-Samples/tree/main/samples/TeamsSDK/Archived/outgoing-webhook) (C# and Node.js)
