import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import crypto from 'crypto';
import { NextRequest } from 'next/server';
import { POST } from '../app/webhooks/ghost/route';
import { verifyGhostSignature } from '../lib/ghost';

// Synthetic secret: Ghost uses whatever string you enter as the webhook's secret
const SECRET = 'test_ghost_webhook_secret';
const TIMESTAMP = '1734300000000';

// Payloads shaped like Ghost's serialised resources ({ <resource>: { current, previous } })
const postPublished = {
  event: 'post.published', // Ghost 6.45+ adds this; older versions omit it
  post: {
    current: { id: '6761f0a2c1d4e5f6a7b8c9d0', title: 'Hello world', status: 'published', url: 'https://blog.example.com/hello-world/' },
    previous: { status: 'draft' },
  },
};
const memberAdded = {
  event: 'member.added',
  member: { current: { id: '6761f0a2c1d4e5f6a7b8c9d1', email: 'jamie@example.com', status: 'free' }, previous: {} },
};
const memberDeleted = {
  event: 'member.deleted',
  member: { current: {}, previous: { id: '6761f0a2c1d4e5f6a7b8c9d1', email: 'jamie@example.com' } },
};

// Ghost signs body + timestamp (appended directly): "sha256=<hex>, t=<ms>"
function sign(body: string | Buffer, { secret = SECRET, timestamp = TIMESTAMP } = {}) {
  const hex = crypto.createHmac('sha256', secret).update(body).update(timestamp).digest('hex');
  return `sha256=${hex}, t=${timestamp}`;
}

interface Options {
  signature?: string | null;
  contentType?: string;
  query?: string;
}

function send(body: string, { signature = sign(body), contentType = 'application/json', query = '' }: Options = {}) {
  const headers: Record<string, string> = { 'content-type': contentType };
  if (signature !== null) headers['x-ghost-signature'] = signature;
  return POST(new NextRequest(`http://localhost:3000/webhooks/ghost${query}`, { method: 'POST', headers, body }));
}

beforeAll(() => {
  process.env.GHOST_WEBHOOK_SECRET = SECRET;
});

afterEach(() => {
  vi.restoreAllMocks();
  process.env.GHOST_WEBHOOK_SECRET = SECRET;
});

describe('Ghost webhook route', () => {
  it('accepts a post.published event with a valid signature', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const res = await send(JSON.stringify(postPublished));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: true });
    expect(log).toHaveBeenCalledWith('post.published: "Hello world" https://blog.example.com/hello-world/');
  });

  it('accepts member.added and member.deleted events', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    expect((await send(JSON.stringify(memberAdded))).status).toBe(200);
    expect(log).toHaveBeenCalledWith('member.added: jamie@example.com (free)');
    expect((await send(JSON.stringify(memberDeleted))).status).toBe(200);
    expect(log).toHaveBeenCalledWith('member.deleted: jamie@example.com');
  });

  it('takes the event from ?event= when the body has none (Ghost before 6.45)', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const { event, ...legacy } = postPublished;
    expect((await send(JSON.stringify(legacy), { query: '?event=post.published' })).status).toBe(200);
    expect(log).toHaveBeenCalledWith('post.published: "Hello world" https://blog.example.com/hello-world/');
  });

  it('prefers the signed body event over the unsigned query string', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    expect((await send(JSON.stringify(memberAdded), { query: '?event=member.deleted' })).status).toBe(200);
    expect(log).toHaveBeenCalledWith('member.added: jamie@example.com (free)');
  });

  it('accepts a delivery with no event name and says how to add one', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const { event, ...legacy } = memberAdded;
    expect((await send(JSON.stringify(legacy))).status).toBe(200);
    expect(log).toHaveBeenCalledWith(
      'Ghost webhook without an event name (resource: member); add ?event=<event> to its target URL'
    );
  });

  it('accepts site.changed (body has only the event name, or is empty on older Ghost)', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    expect((await send(JSON.stringify({ event: 'site.changed' }))).status).toBe(200);
    expect((await send('{}', { query: '?event=site.changed' })).status).toBe(200);
    expect(log).toHaveBeenCalledWith('site.changed: rebuild the site');
  });

  it('verifies the exact bytes received, not a re-serialised body', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const raw = '{\n  "event": "post.added",  "post": {"current": {"title": "Café ☃"}}\n}';
    expect((await send(raw)).status).toBe(200);
  });

  it('accepts any content type', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    expect((await send(JSON.stringify(postPublished), { contentType: 'text/plain' })).status).toBe(200);
  });

  it('logs and accepts events it does not handle', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    expect((await send(JSON.stringify({ event: 'tag.added', tag: { current: {}, previous: {} } }))).status).toBe(200);
    expect(log).toHaveBeenCalledWith('Unhandled Ghost event: tag.added');
  });

  it('rejects a missing signature with 401 (a webhook without a secret sends none)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect((await send(JSON.stringify(postPublished), { signature: null })).status).toBe(401);
  });

  it('rejects a signature made with the wrong secret', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const raw = JSON.stringify(postPublished);
    expect((await send(raw, { signature: sign(raw, { secret: 'another-secret' }) })).status).toBe(401);
  });

  it('rejects a tampered body', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const raw = JSON.stringify(postPublished);
    expect((await send(raw.replace('Hello', 'Goodbye'), { signature: sign(raw) })).status).toBe(401);
  });

  it('rejects a changed timestamp: it is part of the signed content', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const raw = JSON.stringify(postPublished);
    const hex = sign(raw).slice(7, 71);
    expect((await send(raw, { signature: `sha256=${hex}, t=1734300000001` })).status).toBe(401);
  });

  it('rejects a signature over the body alone or with a separator', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const raw = JSON.stringify(postPublished);
    const bodyOnly = crypto.createHmac('sha256', SECRET).update(raw).digest('hex');
    const dotted = crypto.createHmac('sha256', SECRET).update(`${raw}.${TIMESTAMP}`).digest('hex');
    expect((await send(raw, { signature: `sha256=${bodyOnly}, t=${TIMESTAMP}` })).status).toBe(401);
    expect((await send(raw, { signature: `sha256=${dotted}, t=${TIMESTAMP}` })).status).toBe(401);
  });

  it('rejects malformed headers', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const raw = JSON.stringify(postPublished);
    const good = sign(raw);
    const hex = good.slice(7, 71);
    const bad = [
      '',
      hex,
      `sha256=${hex}`,
      `sha256=${hex},t=${TIMESTAMP}`,
      `t=${TIMESTAMP}, sha256=${hex}`,
      `sha256=${hex.toUpperCase()}, t=${TIMESTAMP}`,
      `sha256=${hex.slice(0, -1)}, t=${TIMESTAMP}`,
      `sha256=${hex}0, t=${TIMESTAMP}`,
      `sha256=${hex}, t=-1`,
      `sha256=${hex}, t=12a`,
      `sha256=${hex}, t=`,
      `sha1=${hex}, t=${TIMESTAMP}`,
      `${good}, t=${TIMESTAMP}`,
    ];
    for (const signature of bad) {
      expect((await send(raw, { signature })).status).toBe(401);
    }
  });

  it('returns 400 for invalid JSON with a valid signature', async () => {
    expect((await send('not json')).status).toBe(400);
  });

  it('returns 400 when the body is not a JSON object', async () => {
    for (const raw of ['null', '[1,2]', '42', '"text"']) {
      expect((await send(raw)).status).toBe(400);
    }
  });

  it('ignores wrong-typed fields instead of failing', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const weird = [
      { event: 'post.published', post: { current: { title: 7, url: null } } },
      { event: 'member.added', member: 'x' },
      { event: 42, post: [] },
      { event: 'not an event!' },
    ];
    for (const body of weird) {
      expect((await send(JSON.stringify(body))).status).toBe(200);
    }
  });

  it('returns 500 when the secret is not configured', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    delete process.env.GHOST_WEBHOOK_SECRET;
    expect((await send(JSON.stringify(postPublished))).status).toBe(500);
  });
});

describe('verifyGhostSignature', () => {
  it('returns a result object with an error for failures', () => {
    const body = Buffer.from('{"post":{}}');
    expect(verifyGhostSignature(body, sign(body), SECRET)).toEqual({ valid: true });
    expect(verifyGhostSignature(body, null, SECRET).valid).toBe(false);
    expect(verifyGhostSignature(body, 'garbage', SECRET).error).toBe('Malformed X-Ghost-Signature header');
  });
});
