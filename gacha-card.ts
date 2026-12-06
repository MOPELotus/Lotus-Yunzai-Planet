import { loadImage, type CanvasRenderingContext2D as Context, type Image } from 'skia-canvas';
import { renderPng, type PngRender } from '@lotus-yunzai/skia';
import { prepareBuiltinFonts, builtinFontFallback } from '../../packages/skia/builtin-fonts.ts';
import { createTranslator } from '../../packages/i18n/index.ts';
import copy from './i18n/zh-CN.json';
import { planetGachaFeaturedRows, planetGachaMaterialName, type PlanetGachaCardModel } from './gacha-history.ts';

const t = createTranslator('planet', copy.messages);
const width = 1000, scale = 2, recentLimit = 60;
const colors: Readonly<Record<number, string>> = { 1: '#83B4BA', 2: '#9F84A6', 3: '#D3A63B' };
let backdrop: Promise<Image> | undefined;
function font(ctx: Context, size: number, color = '#edf0e8', bold = false) {
  ctx.font = `${bold ? 'bold ' : ''}${size}px ${builtinFontFallback}`; ctx.fillStyle = color; ctx.textBaseline = 'top';
}
function lines(ctx: Context, text: string, max: number) {
  const out: string[] = []; let line = '';
  for (const c of text) {
    if (line && ctx.measureText(line + c).width > max) { out.push(line); line = ''; }
    line += c;
  }
  if (line) out.push(line);
  return out;
}
function rankColor(ctx: Context, rank: number, x: number, y: number) {
  if (rank !== 4) return colors[rank] ?? '#908D80';
  const gradient = ctx.createLinearGradient(x, y, x + 150, y + 30);
  for (const [at, color] of [[0, '#f2bdc8'], [.3, '#c0b5ed'], [.65, '#8ed9dc'], [1, '#f4dda3']] as const) gradient.addColorStop(at, color);
  return gradient;
}
function quality(rank: number) { return t(rank >= 1 && rank <= 4 ? `gacha.quality${rank}` : 'gacha.unknownQuality'); }

export async function renderPlanetGachaCard(model: PlanetGachaCardModel, profileId: number,
  mode: 'gpu' | 'cpu' | 'auto' = 'auto'): Promise<PngRender> {
  prepareBuiltinFonts();
  const background = await (backdrop ??= loadImage(new URL('./assets/backgrounds/planet-banner.png', import.meta.url).pathname));
  const featured = planetGachaFeaturedRows(model);
  const records = featured.slice(0, recentLimit);
  const rowHeights = records.map(row => {
    const name = row.item?.name ?? t('gacha.unknownItem', { id: row.itemId, slot: row.slot });
    // Wide item names wrap rather than being horizontally compressed or silently clipped.
    return Math.max(60, Math.ceil([...name].length / 14) * 28 + 18);
  });
  const tableTop = 300;
  const height = Math.max(590, tableTop + 50 + rowHeights.reduce((a, b) => a + b, 0) + 146);
  return renderPng(width * scale, height * scale, ctx => {
    ctx.scale(scale, scale);
    const ratio = Math.max(width / background.width, height / background.height);
    ctx.drawImage(background, (width - background.width * ratio) / 2, (height - background.height * ratio) / 2, background.width * ratio, background.height * ratio);
    ctx.fillStyle = 'rgba(12,23,39,.90)'; ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = 'rgba(255,255,255,.06)'; ctx.beginPath(); ctx.roundRect(24, 22, width - 48, height - 60, 24); ctx.fill();
    font(ctx, 18, '#a5c6bf'); ctx.fillText(t('gacha.title'), 48, 42);
    font(ctx, 36, '#f4dc9c', true); ctx.fillText(model.pool.name, 48, 74);
    font(ctx, 17, '#b9caca'); ctx.fillText(t('lib.planet.profile', { id: profileId }), 48, 126);
    if (model.unknown) { font(ctx, 16, '#e8be99'); ctx.fillText(t('gacha.unknownCount', { count: model.unknown }), 480, 128); }
    font(ctx, 26, '#fff', true); ctx.fillText(t('gacha.total', { count: model.total }), 48, 171);
    let x = 48;
    for (const rank of [4, 3, 2, 1]) {
      ctx.fillStyle = rankColor(ctx, rank, x, 230); ctx.beginPath(); ctx.roundRect(x, 224, 12, 32, 4); ctx.fill();
      font(ctx, 19); ctx.fillText(`${quality(rank)}  ${model.rankCounts[rank] ?? 0}`, x + 24, 228); x += 224;
    }
    font(ctx, 17, '#b9caca'); ctx.fillText(t('gacha.featuredCount', { shown: records.length, count: featured.length, total: model.total }), 48, 278);
    ctx.fillStyle = 'rgba(255,255,255,.10)'; ctx.fillRect(44, tableTop + 14, width - 88, 42);
    font(ctx, 18, '#dfd5b8'); ctx.fillText(t('gacha.date'), 56, tableTop + 23); ctx.fillText(t('gacha.item'), 300, tableTop + 23); ctx.fillText(t('gacha.drawInterval'), 740, tableTop + 23); ctx.fillText(t('gacha.quality'), 842, tableTop + 23);
    let y = tableTop + 60;
    if (!records.length) { font(ctx, 26, '#c9d4cd'); ctx.textAlign = 'center'; ctx.fillText(t(model.total ? 'gacha.noFeatured' : 'gacha.empty'), width / 2, y + 60); ctx.textAlign = 'left'; }
    records.forEach((row, index) => {
      const h = rowHeights[index]!;
      if (index % 2 === 0) { ctx.fillStyle = 'rgba(255,255,255,.035)'; ctx.fillRect(44, y, width - 88, h); }
      font(ctx, 17, '#b7ccc9'); const [day, time] = row.time.split(' '); ctx.fillText(day!, 56, y + 10); ctx.fillText(time!, 56, y + 32);
      const name = row.item?.name ?? t('gacha.unknownItem', { id: row.itemId, slot: row.slot });
      font(ctx, 22); ctx.fillStyle = rankColor(ctx, row.item?.rank ?? 0, 300, y);
      lines(ctx, name, 400).forEach((line, i) => ctx.fillText(line, 300, y + 12 + i * 28));
      font(ctx, 20, '#e8e4d1'); ctx.fillText(row.interval === undefined ? '—' : String(row.interval), 748, y + 17);
      font(ctx, 18); ctx.fillStyle = rankColor(ctx, row.item?.rank ?? 0, 842, y); ctx.fillText(row.item ? quality(row.item.rank) : t('gacha.unknownQuality'), 842, y + 17);
      y += h;
    });
    font(ctx, 14, '#bdc9c2'); ctx.fillText(t('gacha.intervalNote'), 48, height - 111);
    font(ctx, 16, '#bdc9c2'); ctx.fillText(t('gacha.historyOnly'), 48, height - 86);
    font(ctx, 14); ctx.textAlign = 'center'; ctx.fillText('Lotus-Yunzai · 星布谷地', width / 2, height - 20);
  }, mode, { renderScale: scale, brandGame: '星布谷地' });
}

export async function renderPlanetGachaMaterials(models: readonly PlanetGachaCardModel[], profileId: number,
  mode: 'gpu' | 'cpu' | 'auto' = 'auto'): Promise<PngRender> {
  if (!models.length || models.some(model => !planetGachaMaterialName(model))) throw new TypeError('invalid material pools');
  prepareBuiltinFonts();
  const background = await (backdrop ??= loadImage(new URL('./assets/backgrounds/planet-banner.png', import.meta.url).pathname));
  const rowHeights = models.map(model => Math.max(156, Math.ceil([...model.pool.name].length / 24) * 34 + 116));
  const height = 220 + rowHeights.reduce((a, b) => a + b, 0) + 106;
  return renderPng(width * scale, height * scale, ctx => {
    ctx.scale(scale, scale);
    const ratio = Math.max(width / background.width, height / background.height);
    ctx.drawImage(background, (width - background.width * ratio) / 2, (height - background.height * ratio) / 2, background.width * ratio, background.height * ratio);
    ctx.fillStyle = 'rgba(12,23,39,.90)'; ctx.fillRect(0, 0, width, height);
    font(ctx, 32, '#f4dc9c', true); ctx.fillText(t('gacha.materialTitle'), 48, 38);
    font(ctx, 17, '#b9caca'); ctx.fillText(t('lib.planet.profile', { id: profileId }), 48, 92);
    font(ctx, 16, '#b9caca'); lines(ctx, t('gacha.materialScope'), width - 96).forEach((line, i) => ctx.fillText(line, 48, 132 + i * 25));
    let y = 216;
    models.forEach((model, index) => {
      const h = rowHeights[index]!;
      ctx.fillStyle = 'rgba(255,255,255,.07)'; ctx.beginPath(); ctx.roundRect(32, y, width - 64, h - 12, 16); ctx.fill();
      font(ctx, 28, '#f4dc9c', true); const nameLines = lines(ctx, model.pool.name, width - 112);
      nameLines.forEach((line, i) => ctx.fillText(line, 56, y + 18 + i * 34));
      const body = y + 25 + nameLines.length * 34;
      font(ctx, 22, '#e8e4d1'); ctx.fillText(planetGachaMaterialName(model)!, 56, body + 6);
      font(ctx, 31, '#fff', true); ctx.fillText(t('gacha.materialTotal', { count: model.unknown ? `≥ ${model.quantity}` : model.quantity }), 500, body + 2);
      font(ctx, 16, '#b9caca'); ctx.fillText(t('gacha.total', { count: model.total }), 56, body + 45);
      if (model.unknown) { font(ctx, 16, '#e8be99'); ctx.fillText(t('gacha.unknownCount', { count: model.unknown }), 500, body + 45); }
      y += h;
    });
    font(ctx, 16, '#bdc9c2'); ctx.fillText(t('gacha.historyOnly'), 48, height - 78);
    font(ctx, 14); ctx.textAlign = 'center'; ctx.fillText('Lotus-Yunzai · 星布谷地', width / 2, height - 20);
  }, mode, { renderScale: scale, brandGame: '星布谷地' });
}
