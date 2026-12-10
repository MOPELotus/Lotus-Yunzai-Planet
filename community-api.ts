import { withReadRetries, type ReadTransport } from '@lotus-yunzai/http';
export type CommunityRow = Record<string, unknown>;
export const planetCommunityOrigin = 'https://xbgd.sanha2333.cn';
export function row(value: unknown): CommunityRow { return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as CommunityRow : {}; }
export function string(value: unknown, limit = 2000): string { return typeof value === 'string' || typeof value === 'number' ? String(value).replace(/[\u0000-\u0008\u000b-\u001f\u007f]/gu, '').slice(0, limit) : ''; }
export function officialInvite(input: string): { code: string; url: string } | undefined {
  if (/^[A-Za-z0-9]{4,64}$/u.test(input)) return { code: input, url: `https://planet.mihoyo.com/?shareCode=${input}` };
  let url: URL; try { url = new URL(input); } catch { return; }
  if (url.protocol !== 'https:' || url.username || url.password || url.port || !['planet.mihoyo.com','act.mihoyo.com','webstatic.mihoyo.com'].includes(url.hostname)) return;
  const code = url.searchParams.get('shareCode') ?? url.searchParams.get('m_code');
  if (!code || !/^[A-Za-z0-9]{4,64}$/u.test(code)) return;
  return { code, url: url.href };
}
export function createCommunityApi(transport: ReadTransport = fetch) {
  const getTransport = withReadRetries(transport);
  async function json(url: URL, signal: AbortSignal, body?: unknown) {
    const response = await (body === undefined ? getTransport : transport)(url, { method: body === undefined ? 'GET' : 'POST',
      headers: { Accept: 'application/json', ...(body !== undefined && { 'Content-Type': 'application/json' }) },
      ...(body !== undefined && { body: JSON.stringify(body) }), redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(body ? 65_000 : 15_000)]) });
    if (!response.ok || response.redirected) { await response.body?.cancel(); throw Error('community-http'); }
    if (!response.body || Number(response.headers.get('Content-Length')) > 2 * 1024 * 1024) { await response.body?.cancel(); throw Error('community-size'); }
    const reader = response.body.getReader(), chunks: Uint8Array[] = []; let total = 0;
    try { for (;;) { signal.throwIfAborted(); const next = await reader.read(); if (next.done) break; total += next.value.byteLength; if (total > 2 * 1024 * 1024) throw Error('community-size'); chunks.push(next.value); } }
    finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
    const payload = row(JSON.parse(Buffer.concat(chunks).toString('utf8')));
    if (payload.success === false || (typeof payload.retcode === 'number' && payload.retcode !== 0)) throw Error('community-api');
    return payload.data ?? payload;
  }
  function endpoint(path: string) { if (!path.startsWith('/') || path.startsWith('//')) throw Error('community-path'); return new URL('/api' + path, planetCommunityOrigin); }
  return {
    get(path: string, signal: AbortSignal) { return json(endpoint(path), signal); },
    post(path: string, body: unknown, signal: AbortSignal) { return json(endpoint(path), signal, body); },
    async news(kind: 'official' | 'hot' | 'guide', signal: AbortSignal) {
      const url = new URL('https://bbs-api.miyoushe.com/post/wapi/getForumPostList');
      url.search = new URLSearchParams({ forum_id: kind === 'official' ? '949' : '950', gids: '10', is_good: String(kind === 'guide'), is_hot: String(kind === 'hot'), page_size: '10', sort_type: '1' }).toString();
      const data = row(await json(url, signal)); return Array.isArray(data.list) ? data.list.map(row) : [];
    },
    async submitRanking(body: CommunityRow, image: string, signal: AbortSignal, verify: () => Promise<void> = async () => {}) {
      // Only protocol-owned QQ CDN images; never relay arbitrary/private URLs to the public site.
      const url = new URL(image);
      if (url.protocol !== 'https:' || url.username || url.password || url.port || !['gchat.qpic.cn','multimedia.nt.qq.com','multimedia.nt.qq.com.cn','c2cpicdw.qpic.cn'].includes(url.hostname)) throw Error('community-image');
      const response = await transport(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]), redirect: 'error' });
      if (!response.ok || !response.body || Number(response.headers.get('Content-Length')) > 12 * 1024 * 1024) { await response.body?.cancel(); throw Error('community-image'); }
      const reader = response.body.getReader(), chunks: Uint8Array[] = []; let size = 0;
      try { for (;;) { signal.throwIfAborted(); const next = await reader.read(); if (next.done) break; size += next.value.byteLength; if (size > 12 * 1024 * 1024) throw Error('community-image'); chunks.push(next.value); } }
      finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
      const contentType = response.headers.get('Content-Type')?.split(';')[0];
      if (!contentType || !['image/png','image/jpeg','image/webp'].includes(contentType)) throw Error('community-image');
      const form = new FormData(); form.set('image', new Blob(chunks as BlobPart[], { type: contentType }), 'ranking.' + contentType.split('/')[1]);
      await verify();
      const uploaded = await transport(endpoint('/rankings/upload-image'), { method:'POST',body:form,redirect:'error',signal:AbortSignal.any([signal,AbortSignal.timeout(30_000)]) });
      if (!uploaded.ok) throw Error('community-upload');
      if(Number(uploaded.headers.get('Content-Length'))>64*1024){await uploaded.body?.cancel();throw Error('community-upload');}
      if(!uploaded.body)throw Error('community-upload');const uploadReader=uploaded.body.getReader(),uploadChunks:Uint8Array[]=[];let uploadBytes=0;try{for(;;){signal.throwIfAborted();const next=await uploadReader.read();if(next.done)break;uploadBytes+=next.value.byteLength;if(uploadBytes>64*1024)throw Error('community-upload');uploadChunks.push(next.value);}}finally{await uploadReader.cancel().catch(()=>{});uploadReader.releaseLock();}const uploadText=Buffer.concat(uploadChunks).toString('utf8');
      const upload = row(JSON.parse(uploadText)), data = row(upload.data); if (upload.success === false) throw Error('community-upload');
      const imageUrl = string(data.url ?? data.imageUrl ?? upload.url); if (!imageUrl) throw Error('community-upload');
      await verify();
      return json(endpoint('/tickets'), signal, { ...body, additionalData: { ...row(body.additionalData), imageUrl } });
    },
  };
}
