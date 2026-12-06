import { createConnection, isIPv4, type Socket } from 'node:net';
import { createSocket, type Socket as DatagramSocket } from 'node:dgram';
import { randomBytes } from 'node:crypto';
import { decodeFrame, encodeFields, encodeFrame, fail, PlanetSessionError, protobuf } from './gacha-session-crypto.ts';

export interface GameDatagrams {
  send(data: Buffer): Promise<void>;
  receive(timeout: number): Promise<Buffer | undefined>;
  close(): void;
}
class StreamReader {
  private buffer: Buffer = Buffer.alloc(0);
  private wake?: () => void;
  private ended = false;
  constructor(readonly socket: Socket, readonly signal: AbortSignal) {
    socket.on('data', (chunk) => { const data = typeof chunk === 'string' ? Buffer.from(chunk) : chunk; if (this.buffer.length + data.length > 65536) { this.ended = true; socket.destroy(); } else this.buffer = Buffer.concat([this.buffer, data]); this.wake?.(); });
    socket.on('error', () => { this.ended = true; this.wake?.(); });
    socket.on('close', () => { this.ended = true; this.wake?.(); });
  }
  async read(n: number): Promise<Buffer> {
    const deadline = Date.now() + 10000;
    while (this.buffer.length < n) {
      this.signal.throwIfAborted(); if (this.ended) return fail('proxy');
      const remaining = deadline - Date.now(); if (remaining <= 0) return fail('timeout');
      await new Promise<void>((resolve, reject) => {
        const finish = () => { clearTimeout(timer); this.signal.removeEventListener('abort', aborted); this.wake = undefined; resolve(); };
        const aborted = () => { finish(); reject(this.signal.reason); };
        const timer = setTimeout(finish, Math.min(remaining, 250)); this.wake = finish; this.signal.addEventListener('abort', aborted, { once: true });
      });
    }
    const result = this.buffer.subarray(0, n); this.buffer = this.buffer.subarray(n); return result;
  }
}
export async function socksGameDatagrams(host: string, port: number, proxy: URL, signal: AbortSignal): Promise<GameDatagrams> {
  if (!isIPv4(host) || !Number.isInteger(port) || port < 1 || port > 65535 || !['socks5:', 'socks5h:', 'http:', 'https:'].includes(proxy.protocol) || proxy.username || proxy.password) return fail('proxy');
  const proxyPort = Number(proxy.port || (proxy.protocol === 'https:' ? 443 : proxy.protocol === 'http:' ? 80 : 1080));
  if (!proxy.hostname || !Number.isInteger(proxyPort) || proxyPort < 1 || proxyPort > 65535) return fail('proxy');
  const control = createConnection({ host: proxy.hostname, port: proxyPort }); const reader = new StreamReader(control, signal);
  let udp: DatagramSocket | undefined; const messages: Buffer[] = []; let queued = 0, broken = false, wake: (() => void) | undefined;
  const close = () => { broken = true; control.destroy(); try { udp?.close(); } catch {} wake?.(); };
  const abort = () => close(); signal.addEventListener('abort', abort, { once: true });
  const finish = () => { signal.removeEventListener('abort', abort); close(); };
  try {
    signal.throwIfAborted();
    control.write(Buffer.from([5, 1, 0]));
    const auth = await reader.read(2); if (auth[0] !== 5 || auth[1] !== 0) return fail('proxy');
    control.write(Buffer.from([5, 3, 0, 1, 0, 0, 0, 0, 0, 0])); const head = await reader.read(4);
    if (head[0] !== 5 || head[1] !== 0 || head[2] !== 0) return fail('proxy'); let relay: string;
    if (head[3] === 1) relay = [...await reader.read(4)].join('.');
    else if (head[3] === 3) relay = (await reader.read((await reader.read(1))[0]!)).toString('ascii');
    else return fail('proxy');
    const relayPort = (await reader.read(2)).readUInt16BE(); if (!relayPort) return fail('proxy');
    if (relay === '0.0.0.0') relay = proxy.hostname;
    udp = createSocket('udp4');
    udp.on('message', (data) => { if (queued + data.length > 32 * 1024 * 1024 || messages.length >= 2048) { close(); return; } messages.push(data); queued += data.length; wake?.(); });
    udp.on('error', close); control.on('close', close);
    await new Promise<void>((resolve, reject) => { const timer = setTimeout(() => { reject(new PlanetSessionError('timeout')); }, 10000); udp!.once('error', () => { clearTimeout(timer); reject(new PlanetSessionError('proxy')); }); udp!.connect(relayPort, relay, () => { clearTimeout(timer); resolve(); }); });
    const address = Buffer.alloc(10); address[3] = 1; host.split('.').forEach((part, i) => { address[4 + i] = Number(part); }); address.writeUInt16BE(port, 8);
    return {
      async send(data) {
        signal.throwIfAborted(); if (broken || !udp || data.length > 65507 - 10) return fail('proxy');
        await new Promise<void>((resolve, reject) => udp!.send(Buffer.concat([address, data]), (err) => err ? reject(new PlanetSessionError('proxy')) : resolve()));
      },
      async receive(timeout) {
        signal.throwIfAborted();
        if (!messages.length && !broken) await new Promise<void>((resolve) => { const done = () => { clearTimeout(timer); wake = undefined; resolve(); }; const timer = setTimeout(done, timeout); wake = done; });
        signal.throwIfAborted(); if (broken) return fail('proxy'); const data = messages.shift(); if (!data) return undefined; queued -= data.length;
        if (data.length < 10 || !data.subarray(0, 10).equals(address)) return fail('protocol'); return data.subarray(10);
      }, close: finish,
    };
  } catch (error) { finish(); throw error; }
}
export interface KcpSegment { conversation: number; token: number; command: number; fragment: number; time: number; sequence: number; una: number; data: Buffer }
export function kcpSegments(raw: Buffer): KcpSegment[] {
  const out: KcpSegment[] = []; let offset = 0;
  while (offset < raw.length) {
    if (raw.length - offset < 32) return fail('protocol'); const n = raw.readUInt32LE(offset + 24);
    if (n > raw.length - offset - 32 || ![81, 82, 83, 84].includes(raw[offset + 8]!)) return fail('protocol');
    out.push({ conversation: raw.readUInt32LE(offset), token: raw.readUInt32LE(offset + 4), command: raw[offset + 8]!, fragment: raw[offset + 9]!, time: raw.readUInt32LE(offset + 12), sequence: raw.readUInt32LE(offset + 16), una: raw.readUInt32LE(offset + 20), data: raw.subarray(offset + 32, offset + 32 + n) }); offset += 32 + n;
  }
  return out;
}
export class PlanetKcpPeer {
  conversation = 0; token = 0; receiveSequence = 0; private sendSequence = 0; private headerSequence = 0;
  private waiting = new Map<number, { data: Buffer; at: number; retries: number }>();
  private pending = new Map<number, KcpSegment>(); private parts: KcpSegment[] = []; private partBytes = 0;
  private frames: Buffer[] = []; private frameBytes = 0;
  constructor(readonly io: GameDatagrams, public key: Buffer, readonly signal: AbortSignal) {}
  async connect() {
    const nonce = randomBytes(4).readUInt32BE(), request = Buffer.alloc(20); request.writeUInt32BE(255); request.writeUInt32BE(nonce, 12); request.writeUInt32BE(0xffffffff, 16);
    const deadline = Date.now() + 8000; let sent = 0;
    while (Date.now() < deadline) {
      this.signal.throwIfAborted(); if (Date.now() >= sent) { await this.io.send(request); sent = Date.now() + 1000; }
      const data = await this.io.receive(200); if (!data) continue;
      if (data.length !== 20 || data.readUInt32BE() !== 325 || data.readUInt32BE(12) !== nonce || data.readUInt32BE(16) !== 0x14514545) return fail('protocol');
      this.conversation = data.readUInt32BE(4); this.token = data.readUInt32BE(8); return;
    }
    return fail('timeout');
  }
  private segment(command: number, sequence: number, data: Buffer = Buffer.alloc(0), time = Math.floor(performance.now()) >>> 0): Buffer {
    const head = Buffer.alloc(32); head.writeUInt32LE(this.conversation); head.writeUInt32LE(this.token, 4); head[8] = command; head.writeUInt16LE(Math.max(0, 256 - this.pending.size), 10); head.writeUInt32LE(time, 12); head.writeUInt32LE(sequence, 16); head.writeUInt32LE(this.receiveSequence, 20); head.writeUInt32LE(data.length, 24); return Buffer.concat([head, data]);
  }
  async feed(raw: Buffer) {
    if (raw.length === 20) return fail('protocol');
    for (const s of kcpSegments(raw)) {
      if (s.conversation !== this.conversation || s.token !== this.token) return fail('protocol');
      if (s.command === 82) { this.waiting.delete(s.sequence); continue; }
      if (s.command === 83) { await this.io.send(this.segment(84, 0)); continue; }
      if (s.command !== 81) continue;
      if (s.sequence >= this.receiveSequence + 256) continue;
      if (s.sequence >= this.receiveSequence) {
        const old = this.pending.get(s.sequence); if (old && (old.fragment !== s.fragment || !old.data.equals(s.data))) return fail('protocol'); this.pending.set(s.sequence, s);
      }
      while (this.pending.has(this.receiveSequence)) {
        const part = this.pending.get(this.receiveSequence)!; this.pending.delete(this.receiveSequence++);
        if (this.parts.length && part.fragment !== this.parts.at(-1)!.fragment - 1) return fail('protocol');
        this.parts.push(part); this.partBytes += part.data.length; if (this.partBytes > 16 * 1024 * 1024) return fail('protocol');
        if (part.fragment === 0) {
          if (this.parts.length !== this.parts[0]!.fragment + 1 || this.frameBytes + this.partBytes > 32 * 1024 * 1024 || this.frames.length >= 2048) return fail('protocol');
          this.frames.push(Buffer.concat(this.parts.map(x => x.data))); this.frameBytes += this.partBytes; this.parts = []; this.partBytes = 0;
        }
      }
      await this.io.send(this.segment(82, s.sequence, Buffer.alloc(0), s.time));
    }
  }
  async pump() {
    this.signal.throwIfAborted(); const now = performance.now();
    for (const [sn, entry] of this.waiting) if (now - entry.at > 500) {
      if (entry.retries >= 8) return fail('timeout'); await this.io.send(this.segment(81, sn, entry.data)); this.waiting.set(sn, { data: entry.data, at: now, retries: entry.retries + 1 });
    }
    const raw = await this.io.receive(200); if (raw) await this.feed(raw);
  }
  async request(command: number, body: Buffer, expected: number) {
    this.signal.throwIfAborted(); const head = encodeFields([[3, ++this.headerSequence], [6, Date.now()]]); const cipher = encodeFrame(command, head, body, this.key);
    if (cipher.length > 1168) return fail('unsupported-build'); const sequence = this.sendSequence++;
    await this.io.send(this.segment(81, sequence, cipher)); this.waiting.set(sequence, { data: cipher, at: performance.now(), retries: 0 });
    const until = Date.now() + 30000; let ignored = 0;
    while (Date.now() < until) {
      this.signal.throwIfAborted();
      while (this.frames.length) {
        const frame = this.frames.shift()!; this.frameBytes -= frame.length; const result = decodeFrame(frame, this.key);
        if (result.command === expected) return protobuf(result.body);
        if (++ignored > 2000) return fail('protocol');
      }
      await this.pump();
    }
    return fail('timeout');
  }
  close() { this.io.close(); this.key.fill(0); this.waiting.clear(); this.pending.clear(); this.parts = []; this.frames = []; }
}
