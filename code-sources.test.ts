import { test, expect } from 'bun:test';
import { createPlanetCodeReader, normalizeHolyfoxCodes, mergePlanetCodes, holyfoxCodeSource } from './code-sources.ts';
import { planetLaunchMessages } from './launch-code.ts';
test('code source trims values, limits to CN, and uses explicit expiry without inheriting launch expiry',()=>{
 const rows=normalizeHolyfoxCodes({codes:[{code:' NewCode ',expires_at:'2026-12-09',server:'国服'},{code:'FOREIGN',server:'OS'},{code:'BAD CODE'},{code:'INVALID',expires_at:'unknown'},{code:'LATER',status:'pending'},{code:'NO_DATE'}]});
 expect(rows.map(x=>x.code)).toEqual(['NewCode','LATER','NO_DATE']);
 expect(rows[0]?.expiresAt).toBe(Date.parse('2026-12-09T23:59:59.999+08:00'));
 expect(rows[2]?.expiresAt).toBeUndefined();
 expect(normalizeHolyfoxCodes({codes:[{code:'EXACT',expires_at:'2026-12-10T10:00:00+08:00'}]})[0]?.expiresAt).toBe(Date.parse('2026-12-10T10:00:00+08:00'));
});
test('case-insensitive merge preserves source priority and excludes expired or pending codes from replies',()=>{
 const rows=mergePlanetCodes([[{code:'ABCD',source:'official',expiresAt:100}], [{code:'abcd',source:'community',expiresAt:200,status:'expired'},{code:'PENDING',source:'community',status:'pending'},{code:'NEWCODE',source:'community'}]]);
 expect(rows).toHaveLength(3);expect(rows[0]).toMatchObject({code:'ABCD',source:'official',expiresAt:100,status:'expired'});
 const reply=planetLaunchMessages(1,rows);expect(reply.messages).toContain('NEWCODE');expect(reply.messages).not.toContain('ABCD');expect(reply.messages).not.toContain('PENDING');
});
test('code reader caches public GET, coalesces concurrent reads and keeps last source status on failure',async()=>{
 let now=0,calls=0;const read=createPlanetCodeReader(async(url,init)=>{calls++;expect(url.href).toBe(holyfoxCodeSource);expect(init.method).toBe('GET');expect(new Headers(init.headers).has('Cookie')).toBe(false);if(calls>1)return new Response('down',{status:503});return Response.json({codes:[{code:'XBGD1204',status:'expired'},{code:'NEWCODE'}]});},()=>now);
 const signal=AbortSignal.timeout(5000),[a,b]=await Promise.all([read(signal),read(signal)]);expect(calls).toBe(1);expect(a).toEqual(b);expect(a.find(x=>x.code==='XBGD1204')?.status).toBe('expired');expect(a.some(x=>x.code==='NEWCODE')).toBe(true);
 now=600001;const fallback=await read(signal);expect(calls).toBe(2);expect(fallback.find(x=>x.code==='XBGD1204')?.status).toBe('expired');
});
test('code reader falls back to static codes on oversized response, malformed schema, and cancelled reads never start',async()=>{
 for(const response of [new Response('x',{headers:{'content-length':String(4*1024*1024)}}),Response.json({items:[]}),new Response('x'.repeat(3*1024*1024+1))]){
  const read=createPlanetCodeReader(async()=>response);const rows=await read(AbortSignal.timeout(5000));expect(rows.some(x=>x.code==='XBGD1204')).toBe(true);
 }
 let calls=0;const read=createPlanetCodeReader(async()=>{calls++;return Response.json({codes:[]});});const abort=new AbortController();abort.abort();await expect(read(abort.signal)).rejects.toThrow();expect(calls).toBe(0);
});

test('source rejects invalid calendar dates and malformed field types instead of treating expiry as unknown', () => {
 const rows = normalizeHolyfoxCodes({codes:[
  {code:'ROLLOVER',expires_at:'2027-02-30 10:00'},
  {code:'NUMERIC',expires_at:1},
  {code:'OBJECT',expires_at:{}},
  {code:'REGION',server:123},
  {code:'HOUR',expires_at:'2027-01-03 24:00'},
  {code:'OFFSET',expires_at:'2027-01-03T10:00:00+25:00'},
  {code:'LEAP',expires_at:'2028-02-29T10:00:00Z'},
  {code:'CNDATE',expires_at:'2027-01-03 10:00'},
  {code:'EMPTY',expires_at:''},
  {code:'NULL',expires_at:null},
 ]});
 expect(rows.map(row => row.code)).toEqual(['LEAP','CNDATE','EMPTY','NULL']);
 expect(rows[0]?.expiresAt).toBe(Date.parse('2028-02-29T10:00:00Z'));
 expect(rows[1]?.expiresAt).toBe(Date.parse('2027-01-03T10:00:00+08:00'));
});
