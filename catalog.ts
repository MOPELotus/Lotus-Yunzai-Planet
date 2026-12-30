import { systemHelpReply } from '../system/help-command.ts';
import { createTranslator } from '../../packages/i18n/index.ts';
import copy from './i18n/zh-CN.json';
import type { CommandModule } from '../../lib/commands.ts';
import { segment, type MessageReply } from '../../lib/messages.ts';
import type { ProtocolButton } from '../../lib/adapters/optional-protocol.ts';
import recipesData from './assets/data/recipes.json';
import creaturesData from './assets/data/creatures.json';
import cropsData from './assets/data/crops.json';
import flowersData from './assets/data/flowers.json';
import neighborsData from './assets/data/neighbors.json';
import catalogData from './assets/data/catalog.json';
import starseaData from './assets/data/ref_starsea.json';
import starseaRegions from './assets/data/starsea-regions.json';
const t = createTranslator('planet', copy.messages);
export interface CatalogEntry {
    readonly name: string;
    readonly image?: string;
    readonly fields: readonly (readonly [
        string,
        string
    ])[];
    readonly description?: string;
    readonly parents?: readonly string[];
    readonly searchTerms?: readonly string[];
}
export interface CatalogModel {
    readonly title: string;
    readonly entries: readonly CatalogEntry[];
    readonly detailed: boolean;
    readonly source: string;
    readonly pagination?: { page: number; pages: number; total: number };
}
type ObjectData = Record<string, unknown>;
const obj = (value: unknown): ObjectData => value !== null && typeof value === 'object' && !Array.isArray(value) ? value as ObjectData : {};
const arr = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
const str = (value: unknown): string => typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '';
const text = (value: unknown): string => Array.isArray(value) ? value.map(text).filter(Boolean).join('、') : str(value);
const label = (key: string) => t('catalog.' + key);
function fields(...values: (readonly [
    string,
    unknown
])[]): (readonly [
    string,
    string
])[] { return values.flatMap(([key, value]) => text(value) ? [[label(key), text(value)] as const] : []); }
function facts(value: unknown): (readonly [
    string,
    string
])[] { return arr(value).flatMap(raw => { const row = obj(raw); return str(row.label) && text(row.value) ? [[str(row.label), text(row.value)] as const] : []; }); }
const recipes = recipesData.items as readonly ObjectData[], creatures = creaturesData.items as readonly ObjectData[], neighbors = neighborsData.items as readonly ObjectData[], flowers = flowersData.flowers as readonly ObjectData[], catalog = catalogData.items as readonly ObjectData[];
const crops = cropsData.crops.flatMap(group => group.varieties.map(row => ({ ...row, kind: group.kind }))) as readonly ObjectData[];
function recipeEntry(row: ObjectData): CatalogEntry {
    const ingredient = arr(row.ingredients).map(v => { const i = obj(v); return [text(i.names), str(i.quality)].filter(Boolean).join(' · '); }).join(' + ');
    return { name: str(row.name), image: str(row.image), description: str(row.description), fields: fields(['category', row.category], ['quality', row.quality], ['cooker', row.cooker], ['ingredient', ingredient], ['effect', [obj(row.buff).name, obj(row.buff).tier].filter(Boolean)], ['stamina', row.stamina], ['strength', row.strength], ['origin', row.cuisine]) };
}
function creatureEntry(row: ObjectData): CatalogEntry { return { name: str(row.name), image: str(row.icon), description: str(row.description), fields: [...fields(['category', row.subcategory], ['quality', row.quality], ['area', row.region], ['habitat', row.habitat], ['season', row.season], ['time', row.time], ['weather', row.weather], ['acquire', row.acquire]), ...Object.entries(obj(row.facts)).filter(([key]) => !['地区', '出没地', '活跃季节', '出没时间', '活跃天气', '获取方式', '原始品质'].includes(key)).map(([key, value]) => [key, text(value)] as const)] }; }
function cropEntry(row: ObjectData): CatalogEntry { const legacy = obj(row.giteeDetail), growing = obj(row.growing), rule = obj(growing.ruleDetails); return { name: str(row.name), image: str(row.icon), description: str(row.description), fields: fields(['category', row.kind], ['quality', row.quality], ['days', legacy.time], ['acquire', legacy.seeds_way], ['growth', arr(rule.steps).length ? rule.steps : legacy.crops_way]) }; }
function flowerEntry(row: ObjectData): CatalogEntry { return { name: str(row.name), image: str(row.icon), fields: fields(['category', row.family], ['quality', row.grade], ['area', row.area]) }; }
function neighborEntry(row: ObjectData): CatalogEntry { return { name: str(row.name), image: str(row.avatar), description: [str(row.intro_title), str(row.intro_text)].filter(Boolean).join('\n'), fields: [...fields(['origin', row.origin], ['job', row.job], ['birthday', row.birthday]), ...Object.entries(obj(row.giftGuide)).map(([key, value]) => [key, text(value)] as const)] }; }
function itemEntry(row: ObjectData): CatalogEntry { const d = obj(row.details), rows = facts(d.facts); return { searchTerms: [...arr(d.tags), ...arr(d.types)].map(text), name: str(row.name), image: str(row.icon), description: str(row.description), fields: [...fields(['category', [row.category, row.subcategory]], ['quality', row.quality]), ...rows] }; }
function islandEntries(): CatalogEntry[] { return starseaRegions.flatMap(region => region.islands.map(row => ({ name: row.name, fields: fields(['area', region.title], ['resources', row.specialty], ['creature', row.species], ['description', row.note]) }))); }
const normalize = (value: string) => value.normalize('NFKC').toLowerCase().replace(/\s+/gu, '');
function match(row: CatalogEntry, query: string) { const q = normalize(query); return normalize(row.name).includes(q) || normalize(row.fields.map(([k, v]) => k + v).join(' ')).includes(q) || normalize(row.description ?? '').includes(q) || (row.searchTerms ?? []).some(value => normalize(value).includes(q)); }
function select(rows: CatalogEntry[], query: string) { if (!query)
    return rows; const exact = rows.filter(row => normalize(row.name) === normalize(query)); return exact.length ? exact : rows.filter(row => match(row, query)); }
const ingredientParents: Record<string, readonly string[]> = { 红色蔬菜: ['蔬菜类'], 绿色蔬菜: ['蔬菜类'], 黄色蔬菜: ['蔬菜类'], 竹笋: ['蔬菜类'], 蘑菇: ['蔬菜类'], 胡萝卜: ['蔬菜类'], 茄子: ['蔬菜类'], 番茄: ['红色蔬菜', '蔬菜类'], 卷心菜: ['绿色蔬菜', '蔬菜类'], 红色水果: ['水果类'], 黄色水果: ['水果类'], 绿色水果: ['水果类'], 牛油果: ['水果类'], 李子: ['水果类'], 蓝莓: ['水果类'], 苹果: ['红色水果', '水果类'], 淡水鱼: ['鱼类'], 海鱼: ['鱼类'], 虾类: ['海鲜'], 龙虾: ['海鲜'], 蟹类: ['海鲜'], 贝类: ['海鲜'], 海胆: ['海鲜'], 鱼类: ['荤菜'], 海鲜: ['荤菜'], 肉: ['荤菜'], 蛋: ['荤菜'], 奶: ['荤菜'], 水果类: ['素食'], 鲜花: ['素食'], 谷物类: ['素食'], 蔬菜类: ['素食'] };
function ingredientScope(query: string) { const scope = new Set([query, query.endsWith('类') ? query.slice(0, -1) : query + '类']); for (const row of creatures) {
    if (str(row.name) === query) {
        for (const tag of str(obj(row.facts)['食材标签']).split(/[、,，]/u))
            scope.add(tag);
    }
} for (const recipe of recipes)
    for (const raw of arr(recipe.ingredients)) {
        const ingredient = obj(raw);
        if (str(ingredient.note).split(/[、,，\s]+/u).includes(query))
            for (const n of arr(ingredient.names))
                scope.add(str(n));
    } const queue = [...scope]; while (queue.length) {
    for (const p of ingredientParents[queue.shift()!] ?? [])
        if (!scope.has(p)) {
            scope.add(p);
            queue.push(p);
        }
} return scope; }
export function normalizePlanetCatalogMessage(message: string): string | undefined { const found = /^(?:[&＆]|#(?:星布谷地|星布|杏鲍菇)|(?:planet|pp|p))\s*(.*)$/iu.exec(message.trim()); return found?.[1]?.trim(); }
export function catalogQuery(kind: string, query = ''): CatalogModel {
    const categoryQuery = /^(菜谱|生物|鱼|海洋生物|海岸生物|陆地生物|作物|花卉|友邻|家具|服饰|发型|材料|植物|露卡果实)\s+(.+)$/u.exec(query);
    if ((kind === '图鉴' || kind === '物品') && categoryQuery) return catalogQuery(categoryQuery[1]!, categoryQuery[2]!);
    if ((kind === '图鉴' || kind === '物品') && ['菜谱', '生物', '鱼', '海洋生物', '海岸生物', '陆地生物', '作物', '花卉', '友邻', '家具', '服饰', '发型', '材料', '植物', '露卡果实'].includes(query)) return catalogQuery(query);
    let rows: CatalogEntry[] = [];
    let titleKey = 'item';
    let detailed = !!query;
    if (kind === '菜谱') {
        titleKey = 'recipe';
        const special = /^(食材|效果|厨具)\s+(.+)$/u.exec(query);
        const q = special?.[2] ?? query;
        const scope = ingredientScope(q);
        const exact = recipes.filter(row => normalize(str(row.name)) === normalize(q));
        const matching = recipes.filter(row => {
            if (!q)
                return true;
            if (special?.[1] === '厨具')
                return str(row.cooker).includes(q);
            if (special?.[1] === '效果')
                return text([obj(row.buff).name, obj(row.buff).tier]).includes(q) || text(row.tags).includes(q);
            const ingredient = arr(row.ingredients).some(raw => arr(obj(raw).names).some(n => [...scope].some(s => normalize(str(n)).includes(normalize(s)))));
            return special?.[1] === '食材' ? ingredient : str(row.name).includes(q) || ingredient || str(row.cooker).includes(q) || text([obj(row.buff).name, obj(row.buff).tier]).includes(q);
        });
        rows = (exact.length && !special ? exact : matching).map(recipeEntry);
        detailed = !!q && rows.length <= 4;
    }
    else if (kind === '生物' || kind === '鱼' || kind === '海洋生物' || kind === '海岸生物' || kind === '陆地生物') {
        titleKey = 'creature';
        const category = kind === '鱼' || kind === '海洋生物' ? '水生生物' : kind === '生物' ? '' : kind;
        rows = select(creatures.filter(row => !category || row.subcategory === category).map(creatureEntry), query);
    }
    else if (kind === '作物' || kind === '变异') {
        titleKey = 'crop';
        rows = select(crops.map(cropEntry), query);
    }
    else if (kind === '花卉') {
        titleKey = 'flower';
        rows = select(flowers.map(flowerEntry), query);
        if (query) {
            const exact = flowers.find(row => normalize(str(row.name)) === normalize(query));
            const families = new Set((exact ? [exact] : flowers.filter(row => normalize(str(row.family)).includes(normalize(query)) || normalize(str(row.name)).includes(normalize(query)))).map(row => str(row.family)));
            const routes = flowersData.crossbreed.filter(row => families.has(row.family)).map(row => ({ name: row.result, parents: row.parents, image: str(flowers.find(f => f.name === row.result)?.icon), fields: fields(['category', row.family], ['parents', row.parents], ['quality', row.grade], ['result', row.result]) }));
            if (routes.length) { rows = [...(exact ? [flowerEntry(exact)] : []), ...routes]; detailed = true; }
        }
    }
    else if (kind === '友邻' || kind === '生日' || kind === '礼物') {
        titleKey = kind === '生日' ? 'birthday' : kind === '礼物' ? 'gift' : 'neighbor';
        rows = neighbors.map(neighborEntry);
        if (kind === '生日') {
            rows = rows.map(row => ({ ...row, description: undefined, fields: row.fields.filter(([key]) => key === label('birthday')) }));
            rows = select(rows, query);
            detailed = false;
        }
        else if (kind === '礼物')
            rows = query ? rows.filter(row => row.fields.some(([key, value]) => key !== '生日' && normalize(value).includes(normalize(query)))) : rows;
        else
            rows = select(rows, query);
    }
    else if (kind === '星海' || kind === '地图') {
        titleKey = 'island';
        rows = starseaData.maps.map(region => ({ name: region.name, image: region.image, fields: fields(['area', region.code], ['neighbor', region.encounters.map(row => row.name)]), description: str(region.note) }));
        rows = select(rows, query);
        detailed = true;
    }
    else if (kind === '星屿') {
        titleKey = 'island';
        rows = islandEntries();
        if (query.startsWith('规划 '))
            query = query.slice(3).trim();
        const terms = query.split(/[\s、,，]+/u).filter(Boolean);
        rows = terms.length ? rows.filter(row => terms.some(term => match(row, term))) : rows;
    }
    else if (kind === '杂交') {
        titleKey = 'crossbreed';
        rows = flowersData.crossbreed.filter(row => !query || [row.family, row.result, ...row.parents].some(v => v.includes(query))).map(row => ({ name: row.result, parents: row.parents, image: str(flowers.find(f => f.name === row.result)?.icon), fields: fields(['category', row.family], ['parents', row.parents], ['quality', row.grade], ['result', row.result]) }));
        detailed = true;
    }
    else {
        rows = kind === '图鉴' || kind === '物品' ? [...catalog.map(itemEntry), ...creatures.map(creatureEntry), ...flowers.map(flowerEntry), ...recipes.map(recipeEntry), ...crops.map(cropEntry), ...neighbors.map(neighborEntry)] : catalog.filter(row => str(row.category) === kind || str(row.subcategory) === kind || (kind === '材料' && row.category === '杂物')).map(itemEntry);
        rows = select(rows, query);
    }
    return { title: [titleKey === 'item' && !['图鉴', '物品'].includes(kind) ? kind : label(titleKey), query].filter(Boolean).join(' · '), entries: rows, detailed: detailed && (kind === '花卉' || rows.length <= 8), source: label('source') };
}
export function parseCatalogPage(kind: string, raw = '', list = false): { query: string; page: number } {
    if (!raw) return { query: '', page: 1 };
    // A real complete item name wins over a trailing number in its name.
    if (!list && catalogQuery(kind, raw).entries.some(row => normalize(row.name) === normalize(raw))) return { query: raw, page: 1 };
    const found = /^(?:(.*?)\s+)?([1-9]\d{0,8})$/u.exec(raw);
    return found ? { query: found[1]?.trim() ?? '', page: Number(found[2]) } : { query: raw, page: 1 };
}
export function catalogPage(model: CatalogModel, requested = 1): CatalogModel {
    const size = model.detailed ? 4 : 30, total = model.entries.length, pages = Math.max(1, Math.ceil(total / size));
    const page = Math.min(pages, Math.max(1, Number.isSafeInteger(requested) ? requested : 1));
    return { ...model, entries: model.entries.slice((page - 1) * size, page * size), pagination: { page, pages, total } };
}
export function createCatalogCommands(signal: AbortSignal, options: {
    render?: (model: CatalogModel, signal: AbortSignal) => Promise<readonly { png: Uint8Array }[]>;
} = {}): CommandModule {
    return { name: '@lotus-yunzai/planet-catalog', commands: {}, async fallback(message, context) {
            const command = normalizePlanetCatalogMessage(message);
            if (command === undefined) return;
            if (command === '帮助' || command === '图鉴' || command === '物品') return systemHelpReply();
            if (/^(?:兑换码|code)$/iu.test(command)) return label('codesUnavailable');
            const cleaned = command.replace(/^星屿特产\s+/u, '星屿 ');
            const parsed = /^(菜谱|图鉴|物品|生物|鱼|海洋生物|海岸生物|陆地生物|作物|变异|花卉|友邻|生日|礼物|星屿|星海|地图|杂交|家具|服饰|发型|材料|植物|露卡果实)(列表)?(?:\s+(.+)|(?<=列表)([1-9]\d{0,8}))?$/u.exec(cleaned);
            if (!parsed) return;
            signal.throwIfAborted();
            const selection = parseCatalogPage(parsed[1]!, (parsed[3] ?? parsed[4])?.trim() ?? '', !!parsed[2]);
            const model = catalogPage(catalogQuery(parsed[1]!, selection.query), selection.page);
            if (!model.entries.length) return label('empty');
            try {
                const render = options.render ?? (await import('./catalog-card.ts')).renderCatalogCards;
                const images = await render(model, signal);
                signal.throwIfAborted();
                if (images.length !== 1) throw new Error('catalog-page-image-count');
                const replies: Exclude<MessageReply, readonly unknown[]>[] = images.map(image => segment.image(image.png));
                const pagination = model.pagination!;
                const base = '&' + parsed[1] + (parsed[2] ?? '') + (selection.query ? ' ' + selection.query : '');
                const buttons: ProtocolButton[] = [];
                for (const [key, page] of [['prev', pagination.page - 1], ['next', pagination.page + 1]] as const) {
                    if (page < 1 || page > pagination.pages) continue;
                    const command = base + ' ' + page;
                    const caption = label(key);
                    replies.push(t('catalog.pageHint', { label: caption, command }));
                    buttons.push({ id: 'planet-page-' + page, label: caption, action: { type: 'command', data: command, enter: true, permission: { type: 'all' } } });
                }
                if (buttons.length && context.protocolMessage?.scope.adapter === 'qqbot') {
                    // QQBot forbids binary media + keyboards in a single API message.
                    // Explicit Markdown also preserves command buttons in inline mode.
                    const delivered = await context.reply(replies[0]!);
                    signal.throwIfAborted();
                    if (delivered === false) return label('failed');
                    return [{ type: 'markdown', content: replies.slice(images.length).join('\n') }, { type: 'keyboard', rows: [{ buttons }] }];
                }
                return replies.length === 1 ? replies[0] : replies;
            }
            catch {
                if (signal.aborted) return;
                return label('failed');
            }
        } };
}
export const catalogDatasets = { recipes, creatures, crops, flowers, neighbors, catalog, islands: islandEntries(), starsea: starseaData.maps };
