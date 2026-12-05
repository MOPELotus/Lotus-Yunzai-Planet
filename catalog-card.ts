import { Canvas, loadImage, type CanvasRenderingContext2D as Context, type Image } from 'skia-canvas';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderPng, type PngRender } from '@lotus-yunzai/skia';
import { builtinFontFallback, prepareBuiltinFonts } from '../../packages/skia/builtin-fonts.ts';
import { createTranslator } from '../../packages/i18n/index.ts';
import copy from './i18n/zh-CN.json';
import manifest from './assets/image-manifest.json';
import type { CatalogEntry, CatalogModel } from './catalog.ts';
const t = createTranslator('planet', copy.messages);
const imagesRoot = fileURLToPath(new URL('./assets/images/', import.meta.url));
const icons = manifest as Record<string, string>;
const aliases: Record<string, string> = { '梦幻百香满溢杯': '梦幻百香溢满杯', '阳光波波蛋糕': '阳光菠菠蛋糕' };
const width = 960, scale = 2;
const backdropFile = fileURLToPath(new URL('./assets/backgrounds/planet-banner.png', import.meta.url));
let backdrop: Promise<Image> | undefined;
const loadBackdrop = () => backdrop ??= loadImage(backdropFile);
function setText(ctx: Context, size: number, color = '#fff', bold = false) { ctx.font = `${bold ? 'bold ' : ''}${size}px ${builtinFontFallback}`; ctx.fillStyle = color; ctx.textBaseline = 'top'; }
function wrap(ctx: Context, value: string, max: number): string[] { const lines: string[] = []; for (const part of value.split('\n')) {
    let current = '';
    for (const c of part) {
        if (current && ctx.measureText(current + c).width > max) {
            lines.push(current);
            current = '';
        }
        current += c;
    }
    lines.push(current);
} return lines; }
function imagePath(entry: Pick<CatalogEntry, 'name' | 'image'>) { const region = entry.image?.match(/\/starsea\/map\/([A-Z]\d{2})\.png$/u)?.[1]; if (region)
    return join(imagesRoot, '../maps', region + '.png'); const name = icons[entry.name] ?? icons[aliases[entry.name] ?? '']; if (name && /^[a-z\d._-]+\.(?:webp|png|jpg)$/iu.test(name))
    return join(imagesRoot, name); const id = entry.image?.match(/\/([a-f\d]{64})\.(?:png|webp)(?:\?|$)/iu)?.[1]; return id ? join(imagesRoot, id + '.webp') : undefined; }
export function catalogArtworkPath(entry: Pick<CatalogEntry, 'name' | 'image'>) { return imagePath(entry); }
async function artwork(entry: Pick<CatalogEntry, 'name' | 'image'>) { const path = imagePath(entry); return path ? loadImage(path).catch(() => undefined) : undefined; }
function contain(ctx: Context, image: Image, x: number, y: number, size: number) { const factor = Math.min(size / image.width, size / image.height); ctx.drawImage(image, x + (size - image.width * factor) / 2, y + (size - image.height * factor) / 2, image.width * factor, image.height * factor); }
function background(ctx: Context, height: number, image: Image) {
    const ratio = Math.max(width / image.width, height / image.height);
    const sourceWidth = width / ratio, sourceHeight = height / ratio;
    ctx.drawImage(image, (image.width - sourceWidth) / 2, (image.height - sourceHeight) / 2,
        sourceWidth, sourceHeight, 0, 0, width, height);
    ctx.fillStyle = 'rgba(7, 16, 34, .45)';
    ctx.fillRect(0, 0, width, height);
}
function header(ctx: Context, model: CatalogModel, page: number, pages: number) { setText(ctx, 32, '#e9d6aa', true); ctx.fillText(model.title, 32, 24, width - 64); setText(ctx, 15, '#bdd4cf'); ctx.fillText(model.source, 32, 70, width - 64); ctx.fillText(`${t('catalog.total', { count: model.pagination?.total ?? model.entries.length })} · ${t('catalog.page', { page: model.pagination?.page ?? page, pages: model.pagination?.pages ?? pages })}`, 32, 96, width - 64); }
interface DetailLine {
    readonly text: string;
    readonly color: string;
    readonly title?: boolean;
}
function detailLines(entry: CatalogEntry, ctx: Context): DetailLine[] { const rows: DetailLine[] = []; setText(ctx, 23); for (const value of wrap(ctx, entry.name, width - 204))
    rows.push({ text: value, color: '#e9d6aa', title: true }); setText(ctx, 18); for (const [key, value] of entry.fields)
    for (const line of wrap(ctx, `${key}：${value}`, width - 204))
        rows.push({ text: line, color: '#fff' }); if (entry.description)
    for (const line of wrap(ctx, entry.description, width - 204))
        rows.push({ text: line, color: '#b7cdcd' }); return rows; }
export async function renderCatalogCards(model: CatalogModel, signal: AbortSignal, mode: 'gpu' | 'cpu' | 'auto' = 'auto'): Promise<PngRender[]> {
    signal.throwIfAborted();
    prepareBuiltinFonts();
    const backdropImage = await loadBackdrop();
    signal.throwIfAborted();
    const detail = model.detailed;
    const pages: CatalogEntry[][] = [];
    for (let start = 0; start < model.entries.length; start += detail ? 4 : 30)
        pages.push(model.entries.slice(start, start + (detail ? 4 : 30)));
    const output: PngRender[] = [];
    for (let page = 0; page < pages.length; page++) {
        signal.throwIfAborted();
        const entries = pages[page]!;
        const images = await Promise.all(entries.map(artwork));
        const parentImages = await Promise.all(entries.map(entry => Promise.all((entry.parents ?? []).map(name => artwork({ name })))));
        const ctx = new Canvas(1, 1).getContext('2d');
        const lines = entries.map(entry => detailLines(entry, ctx));
        const blocks = lines.map((row, i) => Math.max(124, row.length * 28 + 32) + (entries[i]?.parents?.length ? 126 : 0) + (entries[i]?.image?.includes('/starsea/map/') && images[i] ? Math.min(900, Math.round((images[i]!.height / images[i]!.width) * (width - 80))) + 16 : 0));
        setText(ctx, 17, '#fff', true);
        const names = entries.map(entry => wrap(ctx, entry.name, 164));
        setText(ctx, 13);
        const subtitles = entries.map(entry => wrap(ctx, entry.fields.find(([key]) => key === t('catalog.area'))?.[1] ?? entry.fields[0]?.[1] ?? '', 164));
        const rowHeights = Array.from({ length: Math.ceil(entries.length / 5) }, (_, row) => Math.max(155, ...names.slice(row * 5, row * 5 + 5).map((lines, col) => 113 + lines.length * 22 + (subtitles[row * 5 + col]?.length ?? 0) * 18)));
        const rowTops = rowHeights.map((_, row) => 136 + rowHeights.slice(0, row).reduce((a, b) => a + b, 0));
        const height = detail ? 164 + blocks.reduce((sum, n) => sum + n + 12, 0) : 164 + rowHeights.reduce((a, b) => a + b, 0);
        output.push(await renderPng(width * scale, height * scale, context => {
            context.scale(scale, scale);
            background(context, height, backdropImage);
            header(context, model, page + 1, pages.length);
            let y = 136;
            for (let i = 0; i < entries.length; i++) {
                const entry = entries[i]!, image = images[i];
                if (detail) {
                    const h = blocks[i]!;
                    context.fillStyle = 'rgba(6,14,28,.55)';
                    context.beginPath();
                    context.roundRect(24, y, width - 48, h, 16);
                    context.fill();
                    if (image && !entry.image?.includes('/starsea/map/'))
                        contain(context, image, 40, y + 14, 112);
                    let textY = y + 16;
                    for (const row of lines[i]!) {
                        setText(context, row.title ? 23 : 18, row.color, !!row.title);
                        context.fillText(row.text, 172, textY);
                        textY += 28;
                    }
                    if (entry.parents?.length) {
                        let px = 190;
                        for (let pi = 0; pi < entry.parents.length; pi++) {
                            const parent = parentImages[i]?.[pi];
                            if (parent)
                                contain(context, parent, px, textY + 4, 64);
                            setText(context, 14);
                            context.fillText(entry.parents[pi]!, px - 10, textY + 74, 130);
                            setText(context, 25, '#e9d6aa');
                            context.fillText(pi === entry.parents.length - 1 ? '→' : '+', px + 105, textY + 25);
                            px += 165;
                        }
                        if (image)
                            contain(context, image, px, textY + 4, 64);
                        setText(context, 14);
                        context.fillText(entry.name, px - 10, textY + 74, 155);
                    }
                    if (image && entry.image?.includes('/starsea/map/')) {
                        const mh = Math.min(900, Math.round((image.height / image.width) * (width - 80)));
                        context.drawImage(image, 40, textY + 10, width - 80, mh);
                    }
                    y += h + 12;
                }
                else {
                    const col = i % 5, row = Math.floor(i / 5), x = 24 + col * 184, top = rowTops[row]!;
                    context.fillStyle = 'rgba(6,14,28,.55)';
                    context.beginPath();
                    context.roundRect(x, top, 176, rowHeights[row]! - 8, 12);
                    context.fill();
                    if (image)
                        contain(context, image, x + 44, top + 5, 88);
                    setText(context, 17, '#fff', true);
                    const titleLines = names[i]!;
                    for (let n = 0; n < titleLines.length; n++)
                        context.fillText(titleLines[n]!, x + 6, top + 97 + n * 22);
                    setText(context, 13, '#bdd4cf');
                    for (let n = 0; n < subtitles[i]!.length; n++) context.fillText(subtitles[i]![n]!, x + 6, top + 101 + titleLines.length * 22 + n * 18);
                }
            }
            setText(context, 16, '#fff');
            context.textAlign = 'center';
            context.fillText(`Lotus-Yunzai · ${t('catalog.game')}`, width / 2, height - 26);
            context.textAlign = 'left';
        }, mode, { renderScale: scale, brandGame: '星布谷地' }));
    }
    return output;
}
