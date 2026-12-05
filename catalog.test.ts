import { test, expect } from 'bun:test';
import { stat } from 'node:fs/promises';
import { catalogQuery, catalogDatasets, normalizePlanetCatalogMessage, createCatalogCommands } from './catalog.ts';
import { catalogArtworkPath } from './catalog-card.ts';
test('catalog preserves complete reference datasets and uses actual neighbor profile rather than conflicting legacy demo rows', () => {
    expect(catalogDatasets.recipes.length).toBe(121);
    expect(catalogDatasets.creatures.length).toBe(317);
    expect(catalogDatasets.crops.length).toBe(85);
    expect(catalogDatasets.flowers.length).toBe(87);
    const yungu = catalogQuery('友邻', '云果');
    expect(yungu.entries).toHaveLength(1);
    expect(yungu.entries[0]!.fields).toContainEqual(['生日', '9月19日']);
    expect(JSON.stringify(yungu)).not.toContain('04-18');
});
test('recipe query resolves exact names, ingredient groups, actual buff objects and cookware', () => {
    expect(catalogQuery('菜谱', '菌菇汤').entries).toHaveLength(1);
    expect(catalogQuery('菜谱', '食材 苹果').entries.length).toBeGreaterThan(0);
    expect(catalogQuery('菜谱', '食材 小麦').entries.length).toBeGreaterThan(0);
    const buff = catalogQuery('菜谱', '效果 钓鱼之力');
    expect(buff.entries.length).toBeGreaterThan(0);
    expect(buff.entries.every(entry => entry.fields.some(([key, v]) => key === '效果' && v.includes('钓鱼之力')))).toBe(true);
    const cook = catalogQuery('菜谱', '厨具 榨汁机');
    expect(cook.entries.length).toBeGreaterThan(0);
    expect(cook.entries.every(entry => entry.fields.some(([key, v]) => key === '厨具' && v === '榨汁机'))).toBe(true);
});
test('creature queries preserve actual time weather acquisition and do not silently substitute another entry', () => {
    const fish = catalogQuery('生物', '草鱼');
    expect(fish.entries).toHaveLength(1);
    expect(fish.entries[0]!.fields).toContainEqual(['时间', '全天']);
    expect(fish.entries[0]!.fields).toContainEqual(['天气', '任意天气']);
    expect(catalogQuery('生物', '不存在的测试生物').entries).toHaveLength(0);
});
test('crossbreeding retains exact parents and all four rows for chosen family', () => {
    const rows = catalogQuery('杂交', '冰凌花').entries;
    expect(rows).toHaveLength(4);
    expect(rows.find(row => row.name === '奶桃冰凌花')?.parents).toEqual(['白冰凌花', '红冰凌花']);
    expect(rows.find(row => row.name === '寒霜冰凌花')?.parents).toEqual(['白冰凌花', '浅蓝冰凌花']);
});
test('star regions, island specialties and gift reverse lookup use bundled reference data', () => {
    expect(catalogQuery('星海', 'H83').entries).toHaveLength(1);
    const route = catalogQuery('星屿', '规划 竹子 大蒜');
    expect(route.entries.length).toBeGreaterThan(0);
    expect(route.entries.every(row => JSON.stringify(row).includes('竹子') || JSON.stringify(row).includes('大蒜'))).toBe(true);
    expect(catalogQuery('礼物', '苹果').entries.some(row => row.name === '云果')).toBe(true);
    expect(catalogQuery('图鉴', '鱼').entries).toHaveLength(139);expect(catalogQuery('图鉴', '鱼 草鱼').entries).toHaveLength(1);
    expect(catalogQuery('家具').entries.length).toBe(887);
    expect(catalogQuery('服饰').entries.length).toBe(590);
});
test('all ordinary encyclopedia icons resolve to existing bundled files without runtime network requests', async () => {
    const models = [catalogQuery('图鉴'), catalogQuery('菜谱'), catalogQuery('友邻'), catalogQuery('花卉')];
    expect(models.flatMap(model => model.entries).filter(row => row.image && !catalogArtworkPath(row))).toHaveLength(0);
    const paths = [...new Set(models.flatMap(model => model.entries).map(catalogArtworkPath).filter((p): p is string => !!p))];
    expect(paths.length).toBeGreaterThan(2000);
    for (const path of paths)
        expect((await stat(path)).size).toBeGreaterThan(0);
});
test('prefixes normalize without capturing unrelated p words or existing account record aliases', () => {
    for (const prefix of ['&', '＆', 'p', 'pp', 'planet', '#星布谷地', '#星布', '#杏鲍菇'])
        expect(normalizePlanetCatalogMessage(prefix + '菜谱 菌菇汤')).toBe('菜谱 菌菇汤');
    expect(normalizePlanetCatalogMessage('#原神面板')).toBeUndefined();
    for (const input of ['AT&T', '*菜谱', '%菜谱', '普通文字＆菜谱']) expect(normalizePlanetCatalogMessage(input)).toBeUndefined();
});
test('reserved code entry never emits unverifiable legacy voucher examples', async () => {
    const module = createCatalogCommands(new AbortController().signal);
    const reply = await module.fallback!('p兑换码', {} as never);
    expect(typeof reply).toBe('string');
    expect(reply).not.toContain('XBGD');
});
