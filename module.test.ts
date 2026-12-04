import { expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createModule } from './index.ts';
import type { MessageFallbackContext } from '../../lib/commands.ts';
const context = { user_id:42, self_id:99, message_type:'private', isMaster:false, isBotMaster:()=>false,
 normalizedMessage:'', reply:async()=>true } as unknown as MessageFallbackContext;
test('native planet module combines help, preserves launch code and keeps unrelated messages untouched', async () => {
 const previous=Bun.env.LOTUS_PROFILE_DIR,dir=await mkdtemp(join(tmpdir(),'planet-module-'));
 Bun.env.LOTUS_PROFILE_DIR=dir;
 const signal=new AbortController();const mod=createModule({signal:signal.signal,hoyoTransport:async()=>{throw Error('unexpected network');}});
 try {
  expect(await mod.fallback?.('#帮助',context)).toBe('点击查看帮助：\nhttps://www.lotusshared.cn/yunzai/');
  for (const input of ['p帮助','pphelp','planet帮助','#星布谷地帮助','#杏鲍菇帮助','p社区帮助']) {
   expect(await mod.fallback?.(input,context)).toBe('点击查看帮助：\nhttps://www.lotusshared.cn/yunzai/');
  }
  expect(await mod.fallback?.('p资料',context)).toContain('档案 1');
  expect(await mod.fallback?.('#星球名片',context)).toContain('档案 1');
  expect(await mod.fallback?.('pcode',context)).toMatchObject({type:'forward'});
 } finally {signal.abort();mod.dispose();if(previous===undefined)delete Bun.env.LOTUS_PROFILE_DIR;else Bun.env.LOTUS_PROFILE_DIR=previous;await rm(dir,{recursive:true,force:true});}
});
