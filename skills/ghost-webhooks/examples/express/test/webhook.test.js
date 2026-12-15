const crypto = require('crypto');
const request = require('supertest');

// Synthetic secret: Ghost uses whatever string you enter as the webhook's secret
const SECRET = 'test_ghost_webhook_secret';
process.env.GHOST_WEBHOOK_SECRET = SECRET;

const { app, verifyGhostSignature } = require('../src/index');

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
function sign(body, { secret = SECRET, timestamp = TIMESTAMP } = {}) {
  const hex = crypto.createHmac('sha256', secret).update(`${body}${timestamp}`).digest('hex');
  return `sha256=${hex}, t=${timestamp}`;
}

function send(rawBody, { signature = sign(rawBody), contentType = 'application/json', path = '/webhooks/ghost' } = {}) {
  let req = request(app).post(path).set('Content-Type', contentType);
  if (signature !== null) req = req.set('X-Ghost-Signature', signature);
  return req.send(rawBody);
}

describe('Ghost webhook verification', () => {
  let logSpy;
  beforeEach(() => {
    logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => jest.restoreAllMocks());

  it('accepts a post.published event with a valid signature', async () => {
    const res = await send(JSON.stringify(postPublished));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ received: true });
    expect(logSpy).toHaveBeenCalledWith('post.published: "Hello world" https://blog.example.com/hello-world/');
  });

  it('accepts member.added and member.deleted events', async () => {
    expect((await send(JSON.stringify(memberAdded))).status).toBe(200);
    expect(logSpy).toHaveBeenCalledWith('member.added: jamie@example.com (free)');
    expect((await send(JSON.stringify(memberDeleted))).status).toBe(200);
    expect(logSpy).toHaveBeenCalledWith('member.deleted: jamie@example.com');
  });

  it('takes the event from ?event= when the body has none (Ghost before 6.45)', async () => {
    const { event, ...legacy } = postPublished;
    const res = await send(JSON.stringify(legacy), { path: '/webhooks/ghost?event=post.published' });
    expect(res.status).toBe(200);
    expect(logSpy).toHaveBeenCalledWith('post.published: "Hello world" https://blog.example.com/hello-world/');
  });

  it('prefers the signed body event over the unsigned query string', async () => {
    const res = await send(JSON.stringify(memberAdded), { path: '/webhooks/ghost?event=member.deleted' });
    expect(res.status).toBe(200);
    expect(logSpy).toHaveBeenCalledWith('member.added: jamie@example.com (free)');
  });

  it('accepts a delivery with no event name and says how to add one', async () => {
    const { event, ...legacy } = memberAdded;
    expect((await send(JSON.stringify(legacy))).status).toBe(200);
    expect(logSpy).toHaveBeenCalledWith(
      'Ghost webhook without an event name (resource: member); add ?event=<event> to its target URL'
    );
  });

  it('accepts site.changed (body has only the event name, or is empty on older Ghost)', async () => {
    expect((await send(JSON.stringify({ event: 'site.changed' }))).status).toBe(200);
    expect((await send('{}', { path: '/webhooks/ghost?event=site.changed' })).status).toBe(200);
    expect(logSpy).toHaveBeenCalledWith('site.changed: rebuild the site');
  });

  it('verifies the exact bytes received, not a re-serialised body', async () => {
    const raw = '{\n  "event": "post.added",  "post": {"current": {"title": "Café ☃"}}\n}';
    expect((await send(raw)).status).toBe(200);
  });

  it('accepts any content type', async () => {
    expect((await send(JSON.stringify(postPublished), { contentType: 'text/plain' })).status).toBe(200);
  });

  it('logs and accepts events it does not handle', async () => {
    expect((await send(JSON.stringify({ event: 'tag.added', tag: { current: {}, previous: {} } }))).status).toBe(200);
    expect(logSpy).toHaveBeenCalledWith('Unhandled Ghost event: tag.added');
  });

  it('rejects a missing signature with 401 (a webhook without a secret sends none)', async () => {
    expect((await send(JSON.stringify(postPublished), { signature: null })).status).toBe(401);
  });

  it('rejects a signature made with the wrong secret', async () => {
    const raw = JSON.stringify(postPublished);
    expect((await send(raw, { signature: sign(raw, { secret: 'another-secret' }) })).status).toBe(401);
  });

  it('rejects a tampered body', async () => {
    const raw = JSON.stringify(postPublished);
    expect((await send(raw.replace('Hello', 'Goodbye'), { signature: sign(raw) })).status).toBe(401);
  });

  it('rejects a changed timestamp: it is part of the signed content', async () => {
    const raw = JSON.stringify(postPublished);
    const hex = sign(raw).slice(7, 71);
    expect((await send(raw, { signature: `sha256=${hex}, t=1734300000001` })).status).toBe(401);
  });

  it('rejects a signature over the body alone or with a separator', async () => {
    const raw = JSON.stringify(postPublished);
    const bodyOnly = crypto.createHmac('sha256', SECRET).update(raw).digest('hex');
    const dotted = crypto.createHmac('sha256', SECRET).update(`${raw}.${TIMESTAMP}`).digest('hex');
    expect((await send(raw, { signature: `sha256=${bodyOnly}, t=${TIMESTAMP}` })).status).toBe(401);
    expect((await send(raw, { signature: `sha256=${dotted}, t=${TIMESTAMP}` })).status).toBe(401);
  });

  it('rejects malformed headers', async () => {
    const raw = JSON.stringify(postPublished);
    const good = sign(raw);
    const hex = good.slice(7, 71);
    const bad = [
      '',
      hex,
      `sha256=${hex}`, // no timestamp
      `sha256=${hex},t=${TIMESTAMP}`, // Ghost always puts a space after the comma
      `t=${TIMESTAMP}, sha256=${hex}`, // wrong order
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
    delete process.env.GHOST_WEBHOOK_SECRET;
    try {
      expect((await send(JSON.stringify(postPublished))).status).toBe(500);
    } finally {
      process.env.GHOST_WEBHOOK_SECRET = SECRET;
    }
  });
});

describe('verifyGhostSignature', () => {
  it('handles non-string headers', () => {
    const body = Buffer.from('{"post":{}}');
    expect(verifyGhostSignature(body, sign(body), SECRET)).toBe(true);
    expect(verifyGhostSignature(body, undefined, SECRET)).toBe(false);
    expect(verifyGhostSignature(body, ['a', 'b'], SECRET)).toBe(false);
  });
});
