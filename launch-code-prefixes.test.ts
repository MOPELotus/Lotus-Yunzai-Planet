import { expect, test } from 'bun:test';
import { CommandRegistry, sendCommandReply } from '../../lib/commands.ts';
import type { MessageEvent } from '../../lib/messages.ts';
import { createModule } from './index.ts';
import { holyfoxCodeSource } from './code-sources.ts';

test('real Planet module accepts available-code aliases without expanding other catalog prefixes', async () => {
  const requests: string[] = [];
  const lifecycle = new AbortController();
  const module = createModule({ signal: lifecycle.signal, hoyoTransport: async (url, init) => {
    requests.push(url.href);
    expect(url.href).toBe(holyfoxCodeSource);
    expect(init.method).toBe('GET');
    expect(new Headers(init.headers).has('Cookie')).toBe(false);
    return Response.json({ codes: [{ code: 'PLANET_PUBLIC_FIXTURE' }] });
  } });
  const registry = new CommandRegistry(); registry.registerModule(module);
  async function run(message: string, normalized = message) {
    const sent: unknown[] = [];
    const event: MessageEvent = { msg: message, message, raw_message: message, post_type: 'message',
      message_type: 'group', isGroup: true, isPrivate: false, isMaster: false,
      self_id: 99, user_id: 42, group_id: 77, reply(reply) { sent.push(reply); return true; },
      async forward(nodes) { sent.push([...nodes]); return true; } };
    const reply = await registry.dispatchFallback(event, () => true, () => false, normalized);
    if (reply !== undefined) await sendCommandReply(event, reply);
    return sent;
  }
  try {
    for (const command of ['，可用兑换码', ',国服可用兑换码', '#星布谷地可用兑换码', '#星布国服可用兑换码',
      '*星布谷地可用兑换码', '%星布可用兑换码', '星布谷地可用兑换码', '&可用兑换码', '＆国服可用兑换码',
      'p可用兑换码', 'pp国服可用兑换码', 'planet可用兑换码', '&兑换码', '#星布公测兑换码']) {
      const sent = await run(command);
      expect(sent).toHaveLength(1);
      expect(String(sent[0])).toContain('PLANET_PUBLIC_FIXTURE');
    }
    expect(await run('not a code command', ',可用兑换码')).toHaveLength(1);
    expect(requests).toEqual([holyfoxCodeSource]);
    for (const command of ['，图鉴', '#原神可用兑换码', ',未知可用兑换码', '，可用兑换码2'])
      expect(await run(command)).toHaveLength(0);
  } finally { module.dispose(); lifecycle.abort(); }
});

test('Planet international aliases never query or display its CN catalogue', async () => {
  let requests = 0;
  const lifecycle = new AbortController();
  const module = createModule({ signal: lifecycle.signal, hoyoTransport: async () => {
    requests++; throw new Error('must not read a CN feed');
  } });
  const registry = new CommandRegistry(); registry.registerModule(module);
  try {
    for (const message of [',国际服可用兑换码', '&国际服可用兑换码', '#星布谷地国际服可用兑换码']) {
      const event: MessageEvent = { msg: message, message, raw_message: message, post_type: 'message',
        message_type: 'group', isGroup: true, isPrivate: false, isMaster: false,
        self_id: 99, user_id: 42, group_id: 77, reply() { return true; } };
      const reply = await registry.dispatchFallback(event, () => true, () => false);
      expect(typeof reply).toBe('string');
      expect(reply).not.toContain('XBGD');
      expect(reply).not.toContain('PLANET_PUBLIC_FIXTURE');
    }
    expect(requests).toBe(0);
  } finally { module.dispose(); lifecycle.abort(); }
});

test('Planet available queries stop before reading and after awaits when their lifecycle or session is cancelled', async () => {
  for (const useLifecycle of [false, true]) {
    let reads = 0;
    const lifecycle = new AbortController(), session = new AbortController();
    const module = createModule({ signal: lifecycle.signal, hoyoTransport: async () => {
      reads++;
      session.abort();
      return Response.json({ codes: [{ code: 'CANCELLED_PLANET_CODE' }] });
    } });
    const registry = new CommandRegistry(); registry.registerModule(module);
    async function query(message: string) {
      const event: MessageEvent = { msg: message, message, raw_message: message, post_type: 'message',
        message_type: 'group', isGroup: true, isPrivate: false, isMaster: false,
        self_id: 99, user_id: 42, group_id: 77, privateCredentialSignal: session.signal,
        reply() { throw new Error('cancelled query must not send'); } };
      return registry.dispatchFallback(event, () => true, () => false);
    }
    try {
      if (useLifecycle) lifecycle.abort();
      else session.abort();
      expect(await query(',可用兑换码')).toBeUndefined();
      expect(await query(',国际服可用兑换码')).toBeUndefined();
      expect(reads).toBe(0);
    } finally { module.dispose(); lifecycle.abort(); }
  }
  const lifecycle = new AbortController(), session = new AbortController();
  let reads = 0;
  const module = createModule({ signal: lifecycle.signal, hoyoTransport: async () => {
    reads++; session.abort();
    return Response.json({ codes: [{ code: 'CANCELLED_PLANET_CODE' }] });
  } });
  const registry = new CommandRegistry(); registry.registerModule(module);
  const message = ',可用兑换码';
  const event: MessageEvent = { msg: message, message, raw_message: message, post_type: 'message',
    message_type: 'group', isGroup: true, isPrivate: false, isMaster: false,
    self_id: 99, user_id: 42, group_id: 77, privateCredentialSignal: session.signal,
    reply() { throw new Error('cancelled query must not send'); } };
  try {
    expect(await registry.dispatchFallback(event, () => true, () => false)).toBeUndefined();
    expect(reads).toBe(1);
  } finally { module.dispose(); lifecycle.abort(); }
});
