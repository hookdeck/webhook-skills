interface AccountRef {
  id?: string;
  accountId?: string;
  platform?: string;
  username?: string;
}

interface V2Payload {
  id: string;
  type: string;
  apiVersion: 2;
  dataTruncated?: boolean;
  data: {
    object: {
      id: string;
      accountId?: string;
      platform?: string;
      username?: string;
      message?: string | null;
      scheduledFor?: string;
      platforms?: {
        id: string;
        platform: string;
        accountId: string;
        platformPostUrl: string | null;
        error: { message: string; category: string | null } | null;
      }[];
    };
    legId?: string;
    accountId?: string;
    account?: AccountRef;
    reason?: { type: string; message: string };
  };
}

interface V1Target {
  accountId?: string;
  publishedUrl?: string | null;
  error?: string | null;
  errorCategory?: string;
}

interface V1Payload {
  id: string;
  event: string;
  apiVersion?: undefined;
  truncated?: boolean;
  post?: { id: string; scheduledFor?: string; platforms?: (V1Target & { platform: string })[] };
  platform?: string | (V1Target & { name: string });
  message?: string | { id: string; platform: string; text: string | null };
  comment?: { id: string; platform: string; text: string };
  account?: AccountRef & { disconnectionType?: string; reason?: string };
}

export type ZernioPayload = V1Payload | V2Payload;

export interface ZernioEvent {
  id: string;
  type: string;
  truncated: boolean;
  objectId?: string;
  scheduledFor?: string;
  targets: {
    platform: string;
    accountId?: string;
    url?: string | null;
    error?: string | null;
    errorCategory?: string | null;
  }[];
  accountId?: string;
  platform?: string;
  username?: string;
  text?: string | null;
  reason?: { type: string; message?: string };
}

/** post.platform.* and post.tiktok.url_resolved name one platform entry in data.legId. */
function isAboutOneTarget({ type, data }: Pick<V2Payload, 'type' | 'data'>): boolean {
  return type.startsWith('post.platform.') || Boolean(data.legId);
}

/** The connected account a v2 event is about. A few events name it elsewhere in `data`. */
function v2AccountId({ type, data }: V2Payload, targets: ZernioEvent['targets']): string | undefined {
  const { object } = data;
  if (/^(whatsapp\.)?account\./.test(type)) return object.id;
  if (isAboutOneTarget({ type, data })) return targets[0]?.accountId;
  // a comment id is `{accountId}:{platformPostId}:{platformCommentId}`
  if (type === 'comment.received' || type === 'comment.updated') return object.id.split(':')[0];
  return data.account?.id || data.accountId || object.accountId;
}

/** The platform entries of a v2 post event; other events have no such list. */
function v2Targets({ type, data }: V2Payload): ZernioEvent['targets'] {
  if (!type.startsWith('post.')) return [];
  return (data.object.platforms ?? [])
    .filter((target) => !isAboutOneTarget({ type, data }) || target.id === data.legId)
    .map((target) => ({
      platform: target.platform,
      accountId: target.accountId,
      url: target.platformPostUrl,
      error: target.error?.message,
      errorCategory: target.error?.category,
    }));
}

/** v2: the resource is in `data.object`, and fields only the event knows sit beside it. */
function readV2Event(payload: V2Payload): ZernioEvent {
  const { object, account, reason } = payload.data;
  const targets = v2Targets(payload);

  return {
    id: payload.id,
    type: payload.type,
    truncated: payload.dataTruncated === true,
    objectId: object.id,
    scheduledFor: object.scheduledFor,
    targets,
    accountId: v2AccountId(payload, targets),
    platform: object.platform ?? account?.platform,
    username: object.username,
    text: object.message,
    reason,
  };
}

/** v1: each event has its own top-level objects (`post`, `message`, `comment`, `account`). */
function readV1Event(payload: V1Payload): ZernioEvent {
  const { post, comment, account } = payload;
  // `message` and `platform` are objects on the events below and strings on a few others
  const message = typeof payload.message === 'object' ? payload.message : undefined;
  const target = typeof payload.platform === 'object' ? payload.platform : undefined;
  const targets = target
    ? [{ ...target, platform: target.name, accountId: account?.accountId }]
    : post?.platforms ?? [];

  return {
    id: payload.id,
    type: payload.event,
    truncated: payload.truncated === true,
    objectId: (comment ?? message ?? post)?.id ?? account?.accountId,
    scheduledFor: post?.scheduledFor,
    targets: targets.map((target) => ({
      platform: target.platform,
      accountId: target.accountId,
      url: target.publishedUrl,
      error: target.error,
      errorCategory: target.errorCategory,
    })),
    accountId: account?.accountId,
    platform: (comment ?? message ?? account)?.platform,
    username: account?.username,
    text: (comment ?? message)?.text,
    reason: account?.disconnectionType
      ? { type: account.disconnectionType, message: account.reason }
      : undefined,
  };
}

/** Read a payload of either format into one shape. */
export function readEvent(payload: ZernioPayload): ZernioEvent {
  return payload.apiVersion === 2 ? readV2Event(payload) : readV1Event(payload);
}

/**
 * The same event has the id `3f0c1c2e-6c4a-...` in v1 and `evt_3f0c1c2e6c4a...` in v2.
 * One key for both keeps it from being handled twice while you run both webhooks.
 */
export function dedupeKey(eventId: string): string {
  return eventId.replace(/^evt_/, '').replaceAll('-', '');
}
