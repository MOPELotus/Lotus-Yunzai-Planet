import { expect, test } from 'bun:test';
import catalog from './i18n/zh-CN.json';
test('migrated catalog copy does not expose upstream plugin branding or assert an unverified release stage', () => {
 for (const [key,value] of Object.entries(catalog.messages)) {
  expect(value).not.toMatch(/Planet-Plugin|ZZZ-Plugin|Miao-Plugin/iu);
  if (key === 'catalog.source') expect(value).not.toMatch(/三测|公测|正式服|beta/iu);
 }
});
