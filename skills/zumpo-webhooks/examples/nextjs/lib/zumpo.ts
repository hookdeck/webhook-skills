// Generated with: zumpo-webhooks skill
// https://github.com/hookdeck/webhook-skills
import type { ZumpoWebhookEvent } from '@zumpo/sdk';

// Event ids already handled. Use a database or cache with a unique index in production.
export const processedEvents = new Set<string>();

// `zumpo` payload format: {id, type, createdAt, data} plus optional test / truncated flags.
// Every `data` field is optional: Zumpo leaves out what the platform did not report.
export type ZumpoEvent = ZumpoWebhookEvent<Record<string, any>> & {
  test?: boolean;
  truncated?: boolean;
};

/** Route a verified Zumpo event. */
export function handleZumpoEvent(event: ZumpoEvent): void {
  const data = event.data ?? {};

  if (event.test) {
    // Sample event from POST /v1/webhooks/test: placeholder ids, real signature
    console.log(`Test sample of ${event.type}`);
  }
  if (event.truncated) {
    // Long text was shortened to fit the size limit: re-read the resource from the API
    console.log(`Event ${event.id} was truncated; fetch the full resource from the API`);
  }

  switch (event.type) {
    case 'webhook.test':
      // Endpoint verification request, or POST /v1/webhooks/test without `event`.
      // Not a subscribable event: just verify it and answer 2xx.
      console.log('Zumpo endpoint verification / test delivery');
      break;

    case 'post.scheduled':
      console.log(`Post ${data.postId} scheduled for ${data.scheduledFor}`);
      break;

    case 'post.published':
      console.log(`Post ${data.postId} published (status: ${data.status})`);
      // TODO: Mark the post live, notify the author, etc.
      break;

    case 'post.partial':
      console.log(`Post ${data.postId} published on some platforms only`);
      // TODO: Inspect the post's targets and retry the failed ones
      break;

    case 'post.failed':
      console.log(`Post ${data.postId} failed (status: ${data.status})`);
      // TODO: Alert the author
      break;

    case 'post.platform.published':
      console.log(`Post ${data.postId} published on ${data.platform} (${data.platformPostId})`);
      break;

    case 'post.platform.failed':
      console.log(`Post ${data.postId} failed on ${data.platform}: ${data.errorCode}`);
      break;

    case 'comment.received':
      // Comments written by the connected account itself are delivered too.
      // Skip them before replying automatically, or you will answer yourself.
      if (data.isOwnAccount === true) {
        console.log(`Skipping own comment ${data.platformCommentId}`);
        break;
      }
      console.log(`Comment on ${data.platform} from ${data.senderDisplayName}: ${data.text}`);
      // TODO: Route to moderation, auto-reply, etc.
      break;

    case 'message.received':
      console.log(`DM on ${data.platform}: ${data.text}`);
      // TODO: Route to the inbox / support tooling
      break;

    case 'account.connected':
      console.log(`Account connected: ${data.platform} @${data.username}`);
      break;

    case 'account.disconnected':
      console.log(`Account disconnected (${data.disconnectionType}): ${data.reason}`);
      // TODO: Prompt the user to reconnect
      break;

    default:
      // Zumpo has 154 subscribable event types; acknowledge the ones you don't handle
      console.log(`Unhandled event: ${event.type}`);
  }
}
