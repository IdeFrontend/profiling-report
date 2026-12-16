#!/usr/bin/env node
/* global document, window */
// Records BEFORE (base ref) and AFTER (HEAD by default) clips for the 5 UI changes,
// then composites a split-screen WebM with labels and per-scene captions.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '../../../..');
const FFMPEG = process.env.FFMPEG || 'ffmpeg';
const LOCALE = process.env.DEMO_LOCALE === 'en' ? 'en' : 'zh';
const UI_LOCALE = LOCALE === 'zh' ? 'zh-CN' : 'en';
const EN_FONT = '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf';
const CJK_FONT_CANDIDATES = [
  '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc',
  '/usr/share/fonts/opentype/noto/NotoSansCJKsc-Regular.otf',
  '/usr/share/fonts/truetype/noto/NotoSansCJK-Regular.ttc',
  '/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc',
  '/usr/share/fonts/truetype/wqy/wqy-microhei.ttc',
  '/usr/share/fonts/truetype/droid/DroidSansFallbackFull.ttf',
];
const CHROME_CSS = '.playground__chrome { display: none !important; }';
const ACTION_TIMEOUT_MS = 1500;
const LOAD_TIMEOUT_MS = 30000;
const READY_TIMEOUT_MS = 15000;
const READY_SETTLE_MS = 2000;
const END_PAD_MS = 400;
const TRANSITION_SEC = 0.4;
const SEGMENT_FPS = 25;
const BLANK_BACKGROUND_MAX = 48;
const BLANK_CONTRAST_DELTA = 16;
const MIN_CONTENT_PIXELS = 4;
const CURSOR_MASK_PX = 80;

function resolveFont(locale) {
  if (process.env.FFMPEG_FONT) return process.env.FFMPEG_FONT;
  if (locale !== 'zh') return EN_FONT;
  const fc = spawnSync('fc-list', [':lang=zh', '-f', '%{file}\n'], { encoding: 'utf8' });
  const fcFonts = fc.status === 0
    ? fc.stdout.split('\n').map((line) => line.trim()).filter(Boolean)
    : [];
  const font = CJK_FONT_CANDIDATES.find((candidate) => fs.existsSync(candidate)) || fcFonts.find((candidate) => fs.existsSync(candidate));
  if (!font) {
    throw new Error('zh captions need a CJK-capable font; install Noto Sans CJK or WenQuanYi Zen Hei, or set FFMPEG_FONT to a CJK font file');
  }
  return font;
}

function loadPlaywright() {
  const require = createRequire(path.join(REPO_ROOT, 'package.json'));
  try {
    return require('playwright');
  } catch {
    return require('@playwright/test');
  }
}

function git(args) {
  return spawnSync('git', ['-C', REPO_ROOT, ...args], { encoding: 'utf8' });
}

function parseOptions(argv) {
  const options = {
    outDir: process.env.DEMO_OUT_DIR || path.join(os.tmpdir(), 'profiling-report-demo'),
    beforeUrl: process.env.BEFORE_URL || 'http://127.0.0.1:5174',
    afterUrl: process.env.AFTER_URL || 'http://127.0.0.1:5173',
    baseRef: process.env.BEFORE_REF || process.env.BASE_REF || '',
    afterRef: process.env.AFTER_REF || 'HEAD',
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const eq = arg.indexOf('=');
    const key = eq === -1 ? arg : arg.slice(0, eq);
    const value = eq === -1 ? argv[++i] : arg.slice(eq + 1);
    if (key === '--out-dir') options.outDir = value;
    else if (key === '--before-url') options.beforeUrl = value;
    else if (key === '--after-url') options.afterUrl = value;
    else if (key === '--base-ref') options.baseRef = value;
    else if (key === '--after-ref') options.afterRef = value;
    else throw new Error(`unknown option: ${arg}`);
  }
  return options;
}

function defaultBaseRef() {
  const before = process.env.BASE_BEFORE || '7 days ago';
  const r = git(['rev-list', '-1', `--before=${before}`, 'HEAD']);
  if (r.status === 0 && r.stdout.trim()) return r.stdout.trim();
  const fallback = git(['rev-parse', 'HEAD~1']);
  if (fallback.status === 0) return fallback.stdout.trim();
  throw new Error(`cannot resolve default base ref before "${before}"`);
}

function refLabel(ref, name = '') {
  if (!ref) return 'HEAD';
  const full = git(['rev-parse', '--verify', `${ref}^{commit}`]);
  if (full.status !== 0) return ref;
  const sha = full.stdout.trim();
  const date = git(['log', '-1', '--format=%cd', '--date=format:%b %e', sha]);
  const short = git(['rev-parse', '--short', sha]);
  const display = name || (ref === 'HEAD' ? 'HEAD' : short.stdout.trim());
  return `${display}, ${date.stdout.trim()}`;
}

// Segment highlights draw on the AFTER pane only. Each highlight accepts a
// selector (string or fallback list), an optional viewport-relative region
// { x, y, width, height } in the 1280x800 clip, an optional badge label, an
// optional badgeAnchor { x, y } in the clip, and an optional tone ('neutral'
// avoids the yellow new-change frame). A segment may set highlightAtMs to
// apply highlights at that offset instead of after its runner returns.
const LOCALE_TEXT = {
  zh: {
    before: '之前',
    after: '之后',
    aicoreUtilization: 'AICore 并行使用率',
    captions: [
      '汇编：指令、寄存器与立即数已按语法着色',
      '源码对比：两栏从第一行打开，滚动同步',
      '新增 Speed Of Light 卡片：Cube、Vector、Memory 进度条与悬浮提示',
      '内存视图本次区间无改动',
      '子核利用率改为阶梯式 CounterTrack；单轨迹显示流水视图选择器',
    ],
  },
  en: {
    before: 'BEFORE',
    after: 'AFTER',
    aicoreUtilization: 'AICore utilization',
    captions: [
      'Assembly: instructions, registers and immediates are syntax-coloured',
      'Source diff: opens at row 1; panes scroll in sync',
      'New Speed Of Light card: Cube, Vector and Memory bars with tooltip',
      'Memory view: no changes in this range',
      'Sub-Core utilization uses step-after CounterTrack; single trace shows pipeline selector',
    ],
  },
};
const TEXT = LOCALE_TEXT[LOCALE];
const SCENE_CAPTIONS = TEXT.captions;
const SCENE_SPECS = [
  {
    caption: TEXT.captions[0],
    segments: [{
      fixture: 'sample',
      durationMs: 11000,
      run: runScene1,
      highlightAtMs: 6500,
      highlights: [{
        selector: '[data-testid="source-pane-asm"]',
        badge: 'NEW · syntax colours',
        badgeAnchor: { x: 76, y: 183 },
      }],
    }],
  },
  {
    caption: TEXT.captions[1],
    segments: [{
      fixture: 'source-diff',
      durationMs: 12000,
      run: runScene2,
      highlights: [{
        selector: '[data-testid="source-diff-view"]',
        badge: 'FROM ROW 1 · scroll sync',
        tone: 'neutral',
        badgeAnchor: { x: 20, y: 158 },
      }],
    }],
  },
  {
    caption: TEXT.captions[2],
    segments: [
      { fixture: 'roofline_multi', durationMs: 8000, run: runScene3Roofline },
      {
        fixture: 'simt_roofline',
        durationMs: 4000,
        run: runScene3Sol,
        highlights: [{
          selector: '[data-testid="sol-card"]',
          badge: 'NEW · SOL',
          badgeAnchor: { x: 1025, y: 421 },
        }],
      },
    ],
  },
  {
    caption: TEXT.captions[3],
    segments: [{ fixture: 'gelu', durationMs: 11000, run: runScene4 }],
  },
  {
    caption: TEXT.captions[4],
    segments: [
      {
        fixture: 'gelu',
        durationMs: 10000,
        run: runScene5Gelu,
        highlights: [
          {
            selector: [
              '[data-testid="card-strip-p-subcore-util"]',
              '[data-testid="gutter-lane-t-subcore-AIC"]',
            ],
            badge: 'NEW · CounterTrack',
            badgeAnchor: { x: 300, y: 562 },
          },
          {
            selector: '[data-testid="timeline-trace-selector"]',
            badge: 'NEW · trace selector',
            badgeAnchor: { x: 300, y: 170 },
          },
        ],
      },
      { fixture: 'sample', durationMs: 9600, run: runScene5Sample },
    ],
  },
];
// Legacy scene-level summary fields keep the first highlight; items carry all.
for (const scene of SCENE_SPECS) {
  const highlights = scene.segments.flatMap((segment) => normalizeHighlights(segment.highlights));
  scene.highlight = highlights[0] ?? null;
  scene.highlightItems = highlights;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, Math.max(0, ms)));
const sleepUntil = (deadline) => sleep(deadline - Date.now());

function computeTimeline(sceneSpecs, transitionSec) {
  const durations = sceneSpecs.map((scene) => Number(
    (scene.segments.reduce((sum, segment) => sum + segment.durationMs, 0) / 1000).toFixed(3),
  ));
  const starts = [0];
  for (let i = 1; i < durations.length; i++) {
    starts.push(Number((starts[i - 1] + durations[i - 1] - transitionSec).toFixed(3)));
  }
  const total = Number((starts[starts.length - 1] + durations[durations.length - 1]).toFixed(3));
  return { durations, starts, total };
}

async function addCursor(context) {
  await context.addInitScript((chromeCss) => {
    const mountChrome = () => {
      if (document.getElementById('__changes_hide_chrome')) return;
      const style = document.createElement('style');
      style.id = '__changes_hide_chrome';
      style.textContent = `${chromeCss}\nhtml { background-color: #101010 !important; }`;
      (document.head || document.documentElement).appendChild(style);
    };
    const mount = () => {
      mountChrome();
      if (document.getElementById('__changes_cursor')) return;
      const cursor = document.createElement('div');
      cursor.id = '__changes_cursor';
      cursor.style.cssText = 'position:fixed;left:0;top:0;width:16px;height:16px;border-radius:50%;border:2px solid #fff;background:rgba(255,64,64,0.9);box-shadow:0 0 0 2px rgba(0,0,0,0.55),0 2px 8px rgba(0,0,0,0.45);transform:translate(-50%,-50%);pointer-events:none;z-index:2147483647';
      document.documentElement.appendChild(cursor);
      const place = (x, y) => {
        cursor.style.left = `${x}px`;
        cursor.style.top = `${y}px`;
      };
      window.addEventListener('mousemove', (e) => place(e.clientX, e.clientY), true);
    };
    if (document.documentElement) mount();
    else document.addEventListener('DOMContentLoaded', mount, { once: true });
  }, CHROME_CSS);
}

async function hideChrome(page) {
  await page.addStyleTag({ content: CHROME_CSS }).catch(() => {});
}

async function preparePage(side, sceneId, fixture) {
  const { page } = side;
  const url = `${side.base}/?fixture=${fixture}&locale=${UI_LOCALE}`;
  try {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: LOAD_TIMEOUT_MS });
    await hideChrome(page);
    await page.waitForSelector('[data-testid="profiling-report"]', { timeout: READY_TIMEOUT_MS });
    await page.waitForTimeout(READY_SETTLE_MS);
  } catch {
    side.checks.missingSelectors.push({
      side: side.name,
      scene: sceneId,
      fixture,
      action: 'loadOrReady',
      selector: '[data-testid="profiling-report"]',
    });
  }
}

async function inViewport(page, selector) {
  const loc = page.locator(selector);
  const vp = page.viewportSize();
  for (let i = 0; i < await loc.count(); i++) {
    const item = loc.nth(i);
    if (!(await item.isVisible().catch(() => false))) continue;
    const box = await item.boundingBox({ timeout: ACTION_TIMEOUT_MS }).catch(() => null);
    if (!box) continue;
    if (box.x + box.width <= 0 || box.y + box.height <= 0) continue;
    if (box.x >= vp.width || box.y >= vp.height) continue;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    const hit = await item.evaluate((el, point) => {
      const top = document.elementFromPoint(point.x, point.y);
      return !!top && (top === el || el.contains(top));
    }, { x, y }).catch(() => false);
    if (!hit) continue;
    return { item, box };
  }
  return null;
}

async function clickIf(ctx, selector) {
  const target = await inViewport(ctx.page, selector);
  if (!target) {
    ctx.noteMissing(selector, 'clickIf');
    return false;
  }
  try {
    await target.item.click({ timeout: ACTION_TIMEOUT_MS });
    return true;
  } catch {
    ctx.noteMissing(selector, 'clickIf');
    return false;
  }
}

async function clickUnique(ctx, selector) {
  const { page } = ctx;
  const loc = page.locator(selector).first();
  if (await loc.count() === 0) {
    ctx.noteMissing(selector, 'clickUnique');
    return false;
  }
  try {
    await loc.click({ timeout: ACTION_TIMEOUT_MS });
    return true;
  } catch {
    ctx.noteMissing(selector, 'clickUnique');
    return false;
  }
}

async function hoverIf(ctx, selector, fx = 0.5, fy = 0.5) {
  const target = await inViewport(ctx.page, selector);
  if (!target) {
    ctx.noteMissing(selector, 'hoverIf');
    return false;
  }
  const { box } = target;
  try {
    await ctx.page.mouse.move(box.x + box.width * fx, box.y + box.height * fy, { steps: 10 });
    await ctx.page.waitForTimeout(220);
    return true;
  } catch {
    ctx.noteMissing(selector, 'hoverIf');
    return false;
  }
}

async function clickAtIf(ctx, selector, fx = 0.5, fy = 0.5) {
  const target = await inViewport(ctx.page, selector);
  if (!target) {
    ctx.noteMissing(selector, 'clickAtIf');
    return false;
  }
  const { box } = target;
  try {
    await ctx.page.mouse.move(box.x + box.width * fx, box.y + box.height * fy, { steps: 10 });
    await ctx.page.mouse.down();
    await ctx.page.waitForTimeout(120);
    await ctx.page.mouse.up();
    await ctx.page.waitForTimeout(250);
    return true;
  } catch {
    ctx.noteMissing(selector, 'clickAtIf');
    return false;
  }
}

async function hoverStallBar(ctx) {
  const { page } = ctx;
  const loc = page.locator('[data-testid="source-metric-bar"]');
  const vp = page.viewportSize();
  let tried = 0;
  for (let i = 0; i < await loc.count() && tried < 8; i++) {
    const item = loc.nth(i);
    if (!(await item.isVisible().catch(() => false))) continue;
    const box = await item.boundingBox({ timeout: ACTION_TIMEOUT_MS }).catch(() => null);
    if (!box) continue;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    if (x < 0 || y < 0 || x > vp.width || y > vp.height) continue;
    const hit = await item.evaluate((el, point) => {
      const top = document.elementFromPoint(point.x, point.y);
      return !!top && (top === el || el.contains(top));
    }, { x, y }).catch(() => false);
    if (!hit) continue;
    tried += 1;
    await page.mouse.move(x, y, { steps: 5 });
    await page.waitForTimeout(220);
    if (await page.locator('[data-testid="stall-tooltip"]').count() > 0) return true;
  }
  if (tried === 0) ctx.noteMissing('[data-testid="source-metric-bar"]', 'hoverStallBar');
  return false;
}

async function hoverCounterLane(ctx) {
  const { page } = ctx;
  const lane = await page.locator('[data-testid="gutter-lane-aicore-util-AIC"]')
    .boundingBox({ timeout: ACTION_TIMEOUT_MS }).catch(() => null);
  const canvas = await page.locator('[data-testid="swimlane"]')
    .boundingBox({ timeout: ACTION_TIMEOUT_MS }).catch(() => null);
  if (!lane || !canvas) {
    ctx.noteMissing('[data-testid="gutter-lane-aicore-util-AIC"], [data-testid="swimlane"]', 'hoverCounterLane');
    return false;
  }
  await page.mouse.move(canvas.x + canvas.width * 0.45, lane.y + lane.height / 2, { steps: 10 });
  await page.waitForTimeout(250);
  return true;
}

async function moveTo(page, x, y, steps = 18, delay = 80) {
  for (let i = 1; i <= steps; i++) {
    await page.mouse.move(x, y, { steps: 1 });
    await page.waitForTimeout(delay);
  }
}

function normalizeHighlights(highlights) {
  if (!highlights) return [];
  return Array.isArray(highlights) ? highlights : [highlights];
}

async function highlightRegion(page, highlights) {
  const entries = normalizeHighlights(highlights);
  if (entries.length === 0) return { items: [] };
  return page.evaluate((metaList) => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const pad = 6;
    const resolved = [];
    for (const meta of metaList) {
      const selectors = meta.selector
        ? (Array.isArray(meta.selector) ? meta.selector : [meta.selector])
        : [];
      let rect = null;
      for (const selector of selectors) {
        const el = document.querySelector(selector);
        if (!el) continue;
        const r = el.getBoundingClientRect();
        const visible = r.width > 0 && r.height > 0
          && r.right > 0 && r.bottom > 0 && r.left < vw && r.top < vh;
        if (visible) {
          rect = { x: r.left, y: r.top, width: r.width, height: r.height };
          break;
        }
      }
      if (!rect && meta.region) rect = meta.region;
      if (!rect) {
        resolved.push({ found: false, selector: meta.selector || null, badge: meta.badge || null });
        continue;
      }
      const x = Math.max(0, Math.min(vw - 4, rect.x - pad));
      const y = Math.max(0, Math.min(vh - 4, rect.y - pad));
      const width = Math.min(vw - x, rect.width + pad * 2);
      const height = Math.min(vh - y, rect.height + pad * 2);
      resolved.push({
        found: true,
        x: Math.round(x),
        y: Math.round(y),
        width: Math.round(width),
        height: Math.round(height),
        selector: meta.selector || null,
        badge: meta.badge || null,
        badgeAnchor: meta.badgeAnchor || null,
        tone: meta.tone || null,
      });
    }
    let root = document.getElementById('__changes_highlight');
    if (!root) {
      root = document.createElement('div');
      root.id = '__changes_highlight';
      root.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483646;overflow:hidden';
      document.documentElement.appendChild(root);
    }
    root.replaceChildren();
    const boxes = resolved.filter((item) => item.found);
    if (boxes.length > 0) {
      const svgNs = 'http://www.w3.org/2000/svg';
      const svg = document.createElementNS(svgNs, 'svg');
      svg.setAttribute('width', String(vw));
      svg.setAttribute('height', String(vh));
      svg.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;pointer-events:none';
      const path = document.createElementNS(svgNs, 'path');
      path.setAttribute('fill', 'rgba(0,0,0,0.55)');
      path.setAttribute('fill-rule', 'evenodd');
      let d = `M0 0H${vw}V${vh}H0Z`;
      for (const box of boxes) {
        d += `M${box.x} ${box.y}H${box.x + box.width}V${box.y + box.height}H${box.x}Z`;
      }
      path.setAttribute('d', d);
      svg.appendChild(path);
      root.appendChild(svg);
    }
    const placedBadges = [];
    const overlaps = (a, b) => a.x < b.x + b.width && a.x + a.width > b.x
      && a.y < b.y + b.height && a.y + a.height > b.y;
    for (const box of boxes) {
      const neutral = box.tone === 'neutral';
      const frame = document.createElement('div');
      frame.style.cssText = `position:fixed;box-sizing:border-box;border:3px solid ${neutral ? '#d0d7de' : '#ffd54f'};border-radius:6px;box-shadow:0 0 0 2px rgba(0,0,0,0.6)`;
      frame.style.left = `${box.x}px`;
      frame.style.top = `${box.y}px`;
      frame.style.width = `${box.width}px`;
      frame.style.height = `${box.height}px`;
      root.appendChild(frame);
      if (!box.badge) continue;
      const badge = document.createElement('div');
      badge.textContent = box.badge;
      badge.style.cssText = 'position:fixed;box-sizing:border-box;padding:3px 8px;border-radius:6px;white-space:nowrap;font:700 26px/1.1 system-ui,"Noto Sans SC","Microsoft YaHei","PingFang SC",sans-serif;box-shadow:0 2px 8px rgba(0,0,0,0.55),0 0 0 1px rgba(0,0,0,0.5);pointer-events:none;visibility:hidden';
      badge.style.background = neutral ? '#e6e6e6' : '#ffd54f';
      badge.style.color = '#111111';
      root.appendChild(badge);
      const badgeBox = badge.getBoundingClientRect();
      const bw = Math.ceil(badgeBox.width);
      const bh = Math.ceil(badgeBox.height);
      const gap = 10;
      const edge = 1;
      const fits = (rect) => rect.x >= edge && rect.y >= edge
        && rect.x + rect.width <= vw - edge && rect.y + rect.height <= vh - edge;
      const free = (rect) => !boxes.some((other) => overlaps(rect, other))
        && !placedBadges.some((other) => overlaps(rect, other));
      const pick = (candidates) => {
        for (const candidate of candidates) {
          const rect = {
            x: Math.floor(candidate.x),
            y: Math.floor(candidate.y),
            width: bw,
            height: bh,
          };
          if (fits(rect) && free(rect)) return rect;
        }
        return null;
      };
      const anchor = box.badgeAnchor;
      let chosen = anchor && Number.isFinite(anchor.x) && Number.isFinite(anchor.y)
        ? {
          x: Math.max(edge, Math.min(Math.floor(vw - bw - edge), Math.floor(anchor.x))),
          y: Math.max(edge, Math.min(Math.floor(vh - bh - edge), Math.floor(anchor.y))),
          width: bw,
          height: bh,
        }
        : null;
      const centeredX = box.x + (box.width - bw) / 2;
      const centeredY = box.y + (box.height - bh) / 2;
      if (!chosen) {
        chosen = pick([
          { x: box.x + box.width + gap, y: centeredY },
          { x: box.x - bw - gap, y: centeredY },
          { x: box.x + box.width + gap, y: box.y },
          { x: box.x - bw - gap, y: box.y },
          { x: centeredX, y: box.y - bh - gap },
          { x: centeredX, y: box.y + box.height + gap },
          { x: box.x, y: box.y - bh - gap },
          { x: box.x, y: box.y + box.height + gap },
        ]);
      }
      if (!chosen) {
        chosen = pick([
          { x: edge, y: edge },
          { x: vw - bw - edge, y: edge },
          { x: edge, y: vh - bh - edge },
          { x: vw - bw - edge, y: vh - bh - edge },
        ]);
      }
      if (!chosen) {
        const fallbackY = box.y >= bh + gap + edge ? box.y - bh - gap : box.y + box.height + gap;
        chosen = {
          x: Math.max(edge, Math.min(Math.floor(vw - bw - edge), box.x)),
          y: Math.max(edge, Math.min(Math.floor(vh - bh - edge), Math.floor(fallbackY))),
          width: bw,
          height: bh,
        };
      }
      box.badgeRect = chosen;
      badge.style.left = `${chosen.x}px`;
      badge.style.top = `${chosen.y}px`;
      badge.style.visibility = 'visible';
      placedBadges.push(chosen);
    }
    return { items: resolved };
  }, entries);
}

async function runScene1(ctx) {
  const { page, checks, at, act } = ctx;
  await at(0);
  await act('click tab-source', '[data-testid="tab-source"]', () => page.locator('[data-testid="tab-source"]').click({ timeout: ACTION_TIMEOUT_MS }));
  await at(1000);
  checks.sourceView = await page.locator('[data-testid="source-view"]').count() > 0;
  await at(1100);
  await act('fill source-search', '[data-testid="source-search"]', () => page.locator('[data-testid="source-search"]').fill('add', { timeout: ACTION_TIMEOUT_MS }));
  await at(1700);
  await clickIf(ctx, '[data-testid="source-find-next"]');
  await at(2200);
  await clickIf(ctx, '[data-testid="source-find-prev"]');
  await at(2700);
  await clickIf(ctx, '[data-testid="source-nav-highest"]');
  await at(3200);
  await clickIf(ctx, '[data-testid="source-sort-desc"]');
  await at(3700);
  await clickIf(ctx, '[data-testid="source-sort-asc"]');
  await at(4300);
  await hoverStallBar(ctx);
  await at(5000);
  checks.sourceMetricTip = await page.locator('[data-testid="stall-tooltip"]').count() > 0;
  await at(5100);
  await hoverIf(ctx, '[data-testid="source-metric-stack-bar"]');
  await at(5600);
  await act('right-click sudu-editor-host', '[data-testid="sudu-editor-host"]', () => page.locator('[data-testid="sudu-editor-host"]').click({ button: 'right', position: { x: 220, y: 180 }, timeout: ACTION_TIMEOUT_MS }));
  await at(5900);
  checks.suduContextMenu = await page.locator('[data-testid="sudu-context-menu"]').count() > 0;
  await at(6000);
  await clickIf(ctx, '[data-testid="sudu-context-copy"]');
  await at(6250);
  await page.mouse.move(420, 360);
  await moveTo(page, 760, 520, 3, 60);
}

async function runScene2(ctx) {
  const { page, checks, at, act } = ctx;
  await at(0);
  await act('click toggle-baselines', '[data-testid="toggle-baselines"]', () => page.locator('[data-testid="toggle-baselines"]').click({ timeout: ACTION_TIMEOUT_MS }));
  await at(450);
  await act('click baseline source-diff mid', '.pr-baseline__item:has-text("source-diff mid")', () => page.locator('.pr-baseline__item:has-text("source-diff mid")').first().click({ timeout: ACTION_TIMEOUT_MS }));
  await at(900);
  checks.sourceDiffBaselineSelected = await page.locator('.pr-baseline__item--check input:checked').count() > 0;
  await at(1000);
  await clickIf(ctx, '[data-testid="baselines-close"]');
  await at(1500);
  await act('click tab-source', '[data-testid="tab-source"]', () => page.locator('[data-testid="tab-source"]').click({ timeout: ACTION_TIMEOUT_MS }));
  await at(2100);
  await act('click compare-enter', '[data-testid="compare-enter"]', () => page.locator('[data-testid="compare-enter"]').click({ timeout: ACTION_TIMEOUT_MS }));
  await at(2800);
  checks.sourceDiffView = await page.locator('[data-testid="source-diff-view"]').count() > 0;
  await at(2900);
  await act('fill compare-search', '[data-testid="compare-search"]', () => page.locator('[data-testid="compare-search"]').fill('add', { timeout: ACTION_TIMEOUT_MS }));
  await at(3400);
  await clickIf(ctx, '[data-testid="compare-find-next"]');
  await at(3900);
  await clickIf(ctx, '[data-testid="compare-find-prev"]');
  await at(4400);
  await clickIf(ctx, '[data-testid="compare-nav-highest"]');
  await at(4900);
  await clickIf(ctx, '[data-testid="compare-nav-lowest"]');
  await at(5400);
  await clickIf(ctx, '[data-testid="compare-sort-asc"]');
  await at(5900);
  await clickIf(ctx, '[data-testid="compare-sort-desc"]');
  await at(6400);
  await clickIf(ctx, '[data-testid="compare-report-select"], [data-testid="compare-report"]');
  await at(6750);
  checks.sourceDiffCompareSelects = await page.locator('[data-testid^="compare-report-option"], [data-testid="compare-operator-select"]').count() > 0;
  await at(6850);
  await page.keyboard.press('Escape');
  await page.mouse.move(340, 360);
  await at(6900);
  await moveTo(page, 920, 520, 4, 80);
  await at(7300);
  await clickIf(ctx, '[data-testid="compare-exit"]');
  await at(7700);
  checks.sourceDiffExit = await page.locator('[data-testid="source-diff-view"]').count() === 0;
  await at(7850);
  await clickIf(ctx, '[data-testid="compare-enter"]');
}

async function runScene3Roofline(ctx) {
  const { page, checks, at, act } = ctx;
  await at(0);
  checks.rooflinePanel = await page.locator('[data-testid="roofline-panel"]').count() > 0;
  await at(100);
  const aivSelector = '[data-testid="roofline-leg-head"][data-group="aiv"]';
  const aiv = page.locator(aivSelector).first();
  const hasAiv = await aiv.count() > 0;
  if (!hasAiv) ctx.noteMissing(aivSelector, 'roofline aiv toggle');
  const aivBefore = hasAiv ? await aiv.getAttribute('aria-pressed', { timeout: ACTION_TIMEOUT_MS }).catch(() => null) : null;
  if (hasAiv) await act('click aiv legend', aivSelector, () => aiv.click({ timeout: ACTION_TIMEOUT_MS }));
  await at(800);
  const aivAfter = hasAiv ? await aiv.getAttribute('aria-pressed', { timeout: ACTION_TIMEOUT_MS }).catch(() => null) : null;
  checks.rooflineLegendToggle = aivBefore !== null && aivAfter !== null && aivBefore !== aivAfter;
  if (hasAiv) await act('click aiv legend again', aivSelector, () => aiv.click({ timeout: ACTION_TIMEOUT_MS }));
  await at(1400);
  await clickIf(ctx, '[data-testid="roofline-leg-head"][data-group="aic"]');
  await at(2000);
  await clickIf(ctx, '[data-testid="roofline-leg-head"][data-group="aic"]');
  await at(2600);
  await hoverIf(ctx, '[data-testid="roofline-knee-hit"]');
  await at(3100);
  checks.rooflineKneeTip = await page.locator('[data-testid="roofline-tooltip"]').count() > 0;
  await at(3200);
  await hoverIf(ctx, '[data-testid="roofline-point"]', 0.5, 0.5);
  await at(3700);
  checks.rooflinePointTip = await page.locator('[data-testid="roofline-tooltip"]').count() > 0;
  const mixCount = await page.locator('[data-testid="roofline-mix"]').count();
  const mixText = mixCount > 0
    ? await page.locator('[data-testid="roofline-mix"]').textContent({ timeout: ACTION_TIMEOUT_MS }).catch(() => '')
    : '';
  checks.rooflineMixLabels = mixCount > 0 && (mixText ?? '').trim().length > 0;
  if (mixCount === 0) ctx.noteMissing('[data-testid="roofline-mix"]', 'roofline mix labels');
  await at(3900);
  await clickIf(ctx, '[data-testid="roofline-leg-item"]');
  await at(4500);
  await page.mouse.move(360, 360);
  await moveTo(page, 700, 480, 12, 80);
}

async function runScene3Sol(ctx) {
  const { page, checks, at } = ctx;
  await at(0);
  checks.rooflineSolCard = await page.locator('[data-testid="sol-card"]').count() > 0;
  await ctx.applyHighlights?.();
  await at(100);
  await hoverIf(ctx, '[data-testid="sol-track"]', 0.5, 0.5);
  await at(450);
  checks.solTooltip = await page.locator('[data-testid="sol-tooltip"]').count() > 0;
}

async function runScene4(ctx) {
  const { page, checks, at } = ctx;
  await at(0);
  await clickUnique(ctx, '[data-testid="topology-zoom-in"]');
  await at(600);
  checks.topologyZoom = await page.locator('[data-testid="topology-zoom-percent"]').count() > 0;
  await at(700);
  await clickUnique(ctx, '[data-testid="topology-fullscreen"]');
  await at(1600);
  checks.topologyFullscreen = await page.locator('[data-testid="topology-fullscreen-overlay"]').count() > 0;
  checks.heatmap = await page.locator('[data-testid="memory-heatmap-panel"]').count() > 0;
  checks.heatTabs = await page.locator('[data-testid^="heat-tab-"]').count() > 1;
  await at(2100);
  await clickUnique(ctx, '[data-testid="heat-tab-l0c"]');
  await at(2700);
  await clickUnique(ctx, '[data-testid="heat-tab-ub"]');
  await at(3400);
  await clickUnique(ctx, '[data-testid="heat-view-select"]');
  await at(4000);
  checks.heatMetricPicker = await page.locator('[data-testid="heat-view-select-menu"]').count() > 0;
  await at(4100);
  await page.keyboard.press('Escape');
  await at(4400);
  await hoverIf(ctx, '[data-testid="heat-grid"]', 0.45, 0.45);
  await at(5100);
  checks.heatTooltip = await page.locator('[data-testid="heat-cell-tooltip"]').count() > 0;
  checks.heatTooltipFields = await page.locator('[data-testid^="heat-cell-tip-"]').count() >= 3;
  await at(5200);
  await hoverIf(ctx, '[data-testid="topology-fullscreen-overlay"] [data-testid="memory-unit-ub"]');
}

async function runScene5Gelu(ctx) {
  const { page, checks, at } = ctx;
  await at(0);
  await hoverIf(ctx, '[data-testid="swim-body"]', 0.543, 0.077);
  await at(400);
  await clickAtIf(ctx, '[data-testid="swim-body"]', 0.543, 0.077);
  await at(900);
  checks.detailPanel = await page.locator('[data-testid="detail-panel"]').count() > 0;
  await clickIf(ctx, '[data-testid="detail-panel-close"]');
  await at(1200);
  const geluBody = await page.locator('[data-testid="swim-body"]')
    .boundingBox({ timeout: ACTION_TIMEOUT_MS }).catch(() => null);
  if (!geluBody) {
    ctx.noteMissing('[data-testid="swim-body"]', 'scroll bounds');
  } else {
    await page.mouse.move(geluBody.x + 260, geluBody.y + 240);
    for (let i = 0; i < 3; i++) {
      await page.mouse.wheel(0, 3000);
      await page.waitForTimeout(80);
    }
  }
  await at(2600);
  const strips = await page.locator('[data-testid^="card-strip-"]').evaluateAll((els) => els.map((e) => e.innerText)).catch(() => []);
  checks.aicoreCard = strips.some((text) => text.includes(TEXT.aicoreUtilization));
  await hoverCounterLane(ctx);
  await at(3000);
  checks.counterTooltip = await page.locator('[data-testid="counter-hover-tooltip"]').count() > 0;
  await at(3100);
  await page.mouse.move(150, 20);
  await at(3250);
  await ctx.applyHighlights?.();
  await at(3500);
  await clickIf(ctx, '[data-testid="card-metric-select"]');
  await at(3800);
  await clickIf(ctx, '[data-testid="card-metric-option-utilization"]');
}

async function runScene5Sample(ctx) {
  const { page, checks, at, act } = ctx;
  await at(0);
  await hoverIf(ctx, '[data-testid="lane-util"][tabindex="0"]');
  await at(600);
  checks.laneUtilTip = await page.locator('[data-testid="lane-util-tip"]').count() > 0;
  await clickIf(ctx, '[data-testid="lane-pin"]');
  await at(1100);
  await clickIf(ctx, '[data-testid^="gutter-collapse-"]');
  await at(1700);
  await hoverIf(ctx, '[data-testid="overview-chart-col"]', 0.45, 0.5);
  await at(2300);
  checks.overviewHover = await page.locator('[data-testid="overview-value-tooltip"]').count() > 0;
  const body = await page.locator('[data-testid="swim-body"]')
    .boundingBox({ timeout: ACTION_TIMEOUT_MS }).catch(() => null);
  if (!body) ctx.noteMissing('[data-testid="swim-body"]', 'measure bounds');
  await at(2500);
  await clickIf(ctx, '[data-testid="toggle-measure"]');
  await at(3100);
  if (body) {
    await page.mouse.move(body.x + 340, body.y + 260);
    await page.mouse.down();
    await page.mouse.move(body.x + 560, body.y + 260, { steps: 12 });
    await page.mouse.up();
  }
  await at(3900);
  await clickIf(ctx, '[data-testid="toggle-measure"]');
  await at(4400);
  await clickIf(ctx, '[data-testid="zoom-in"]');
  await at(5000);
  const laneRows = await page.locator('[data-testid^="gutter-lane-"]').evaluateAll((els) => els.map((e) => {
    const r = e.getBoundingClientRect();
    return { y: r.y, h: r.height, w: r.width };
  })).catch(() => []);
  const lane = body
    ? laneRows.find((r) => r.w > 0 && r.y > body.y && r.y + r.h < body.y + body.height)
    : null;
  if (body && lane) {
    await act('right-click swim-body lane', '[data-testid="swim-body"]', () => page.locator('[data-testid="swim-body"]').click({
      button: 'right',
      position: { x: 360, y: Math.round(lane.y + lane.h / 2 - body.y) },
      timeout: ACTION_TIMEOUT_MS,
    }));
  }
  await at(5800);
  checks.contextMenu = await page.locator('[data-testid="context-menu"]').count() > 0;
  await clickIf(ctx, '[data-testid="context-menu-scrim"]');
}

function makeSceneContext(side, sceneId, start) {
  const ctx = {
    page: side.page,
    checks: side.checks,
    side: side.name,
    scene: sceneId,
    at: (offsetMs) => sleepUntil(start + offsetMs),
    noteMissing: (selector, action) => {
      side.checks.missingSelectors.push({ side: side.name, scene: sceneId, selector, action });
    },
    act: async (action, selector, fn) => {
      try {
        return await fn();
      } catch {
        ctx.noteMissing(selector, action);
        return false;
      }
    },
  };
  return ctx;
}

async function createSide(browser, name, base) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), `changes-${name}-`));
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    colorScheme: 'dark',
    recordVideo: { dir: tmpDir, size: { width: 1280, height: 800 } },
  });
  await addCursor(context);
  const page = await context.newPage();
  page.setDefaultTimeout(ACTION_TIMEOUT_MS);
  await page.emulateMedia({ colorScheme: 'dark' }).catch(() => {});
  const cdp = await context.newCDPSession(page).catch(() => null);
  if (cdp) {
    await cdp.send('Emulation.setDefaultBackgroundColorOverride', {
      color: { r: 16, g: 16, b: 16, a: 1 },
    }).catch(() => {});
  }
  page.on('load', () => { hideChrome(page).catch(() => {}); });
  page.__base = base;
  const checks = { base, missingSelectors: [], overruns: [], segments: [] };
  return { name, base, tmpDir, context, page, checks, recordedSegments: [] };
}

function probeRawDuration(filePath) {
  const result = spawnSync(FFMPEG, ['-hide_banner', '-i', filePath], { encoding: 'utf8' });
  if (result.error) {
    throw new Error(`failed to probe raw video duration (${FFMPEG}): ${result.error.message}`);
  }
  const output = `${result.stderr || ''}\n${result.stdout || ''}`;
  const match = output.match(/\bDuration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
  if (!match) {
    throw new Error(`failed to probe raw video duration for ${filePath}: ffmpeg reported no Duration`);
  }
  const seconds = Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
  if (!Number.isFinite(seconds) || seconds <= 0) {
    throw new Error(`failed to probe raw video duration for ${filePath}: invalid Duration ${match[0]}`);
  }
  return seconds;
}

function probeContentRuns(filePath) {
  const width = 64;
  const height = 40;
  const result = spawnSync(FFMPEG, [
    '-hide_banner', '-loglevel', 'error', '-i', filePath,
    '-vf', `fps=${SEGMENT_FPS},scale=${width}:${height},format=gray`,
    '-f', 'rawvideo', '-',
  ], { maxBuffer: 64 * 1024 * 1024 });
  if (result.error || result.status !== 0 || !result.stdout?.length) return null;
  const frameBytes = width * height;
  const frameCount = Math.floor(result.stdout.length / frameBytes);
  // Fresh navigation renders the cursor overlay at the top-left corner.
  const cursorMaskW = Math.max(2, Math.ceil((CURSOR_MASK_PX * width) / 1280));
  const cursorMaskH = Math.max(2, Math.ceil((CURSOR_MASK_PX * height) / 800));
  const runs = [];
  let runStart = null;
  for (let frame = 0; frame <= frameCount; frame++) {
    let blank = frame === frameCount;
    if (!blank) {
      const histogram = new Uint32Array(256);
      const offset = frame * frameBytes;
      let samples = 0;
      for (let y = 0; y < height; y++) {
        const row = offset + y * width;
        for (let x = 0; x < width; x++) {
          if (x < cursorMaskW && y < cursorMaskH) continue;
          histogram[result.stdout[row + x]]++;
          samples++;
        }
      }
      let median = 0;
      let accumulated = 0;
      for (let value = 0; value < 256; value++) {
        accumulated += histogram[value];
        if (accumulated * 2 >= samples) {
          median = value;
          break;
        }
      }
      // Blank loading frames are uniform dark backgrounds; content has contrast.
      let content = median > BLANK_BACKGROUND_MAX;
      for (let y = 0; y < height && !content; y++) {
        const row = offset + y * width;
        let outliers = 0;
        for (let x = 0; x < width; x++) {
          if (x < cursorMaskW && y < cursorMaskH) continue;
          if (Math.abs(result.stdout[row + x] - median) > BLANK_CONTRAST_DELTA) {
            outliers++;
            if (outliers >= MIN_CONTENT_PIXELS) {
              content = true;
              break;
            }
          }
        }
      }
      blank = !content;
    }
    if (!blank && runStart == null) runStart = frame;
    if (blank && runStart != null) {
      const startSec = runStart / SEGMENT_FPS;
      const endSec = frame / SEGMENT_FPS;
      if (endSec - startSec >= 1) runs.push({ startSec, endSec });
      runStart = null;
    }
  }
  return runs;
}

function computeSegmentWindows(videoPath, rawDurationSec, recordedSegments, endWallMs) {
  // Raw video tails can outlast the segment end; trim to detected non-blank runs.
  const runs = probeContentRuns(videoPath);
  const toWindow = (segment, startSec, durationSec = segment.durationSec) => ({
    scene: segment.scene,
    fixture: segment.fixture,
    startSec,
    durationSec,
    actionMs: segment.actionMs,
    ...(segment.highlightAtMs == null ? {} : { highlightAtMs: segment.highlightAtMs }),
  });
  if (!runs || runs.length === 0 || recordedSegments.length === 0) {
    const originWall = endWallMs - rawDurationSec * 1000;
    return recordedSegments.map((segment) => {
      const rawStartSec = (segment.wallStartMs - originWall) / 1000;
      const maxStartSec = Math.max(0, rawDurationSec - segment.durationSec);
      const startSec = Math.floor(Math.max(0, Math.min(rawStartSec, maxStartSec)) * 1000) / 1000;
      return toWindow(segment, startSec);
    });
  }
  const count = recordedSegments.length;
  let originWallMs = null;
  if (count > 1) {
    const toleranceMs = 1500;
    const approxOrigin = endWallMs - rawDurationSec * 1000;
    const wallEnds = recordedSegments.slice(0, -1).map((segment) => (
      segment.wallStartMs + segment.durationSec * 1000
    ));
    let best = null;
    for (const wallEnd of wallEnds) {
      for (const run of runs) {
        const candidate = wallEnd - run.endSec * 1000;
        let score = 0;
        for (const target of wallEnds) {
          const targetSec = (target - candidate) / 1000;
          if (runs.some((entry) => Math.abs(entry.endSec - targetSec) * 1000 <= toleranceMs)) score++;
        }
        const distance = Math.abs(candidate - approxOrigin);
        if (!best || score > best.score || (score === best.score && distance < best.distance)) {
          best = { score, distance, candidate };
        }
      }
    }
    if (best) {
      const inliers = [];
      for (const target of wallEnds) {
        const targetSec = (target - best.candidate) / 1000;
        let nearest = null;
        for (const run of runs) {
          const delta = Math.abs(run.endSec - targetSec);
          if (!nearest || delta < nearest.delta) nearest = { delta, run };
        }
        if (nearest && nearest.delta * 1000 <= toleranceMs) {
          inliers.push(target - nearest.run.endSec * 1000);
        }
      }
      inliers.sort((a, b) => a - b);
      originWallMs = inliers.length > 0 ? inliers[Math.floor(inliers.length / 2)] : best.candidate;
    } else {
      originWallMs = approxOrigin;
    }
  }
  return recordedSegments.map((segment) => {
    const durationSec = segment.durationSec;
    let run;
    if (count === 1 || originWallMs == null) {
      run = runs.reduce((longest, entry) => (
        !longest || entry.endSec - entry.startSec > longest.endSec - longest.startSec ? entry : longest
      ), null);
    } else {
      const plannedStart = (segment.wallStartMs - originWallMs) / 1000;
      const plannedEnd = plannedStart + durationSec;
      run = runs.reduce((bestRun, entry) => {
        const overlap = Math.min(plannedEnd, entry.endSec) - Math.max(plannedStart, entry.startSec);
        const distance = Math.abs(entry.endSec - plannedEnd);
        if (!bestRun || overlap > bestRun.overlap || (overlap === bestRun.overlap && distance < bestRun.distance)) {
          return { entry, overlap, distance };
        }
        return bestRun;
      }, null).entry;
    }
    const contentStart = Math.max(0, run.startSec);
    const contentEnd = Math.min(rawDurationSec, run.endSec);
    const windowDurationSec = Math.min(durationSec, Math.max(0, contentEnd - contentStart));
    let startSec;
    if (count === 1 || originWallMs == null) {
      startSec = Math.max(contentStart, contentEnd - windowDurationSec);
    } else {
      const plannedStart = (segment.wallStartMs - originWallMs) / 1000;
      startSec = Math.min(
        Math.max(plannedStart, contentStart),
        Math.max(contentStart, contentEnd - windowDurationSec),
      );
    }
    startSec = Math.floor(Math.max(0, startSec) * 1000) / 1000;
    return toWindow(segment, startSec, windowDurationSec);
  });
}

async function recordChanges(options, proofDir, beforeFile, afterFile) {
  const { chromium } = loadPlaywright();
  const launchOptions = {
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  };
  if (process.env.AGENT_EXECUTABLE_PATH) launchOptions.executablePath = process.env.AGENT_EXECUTABLE_PATH;
  const browser = await chromium.launch(launchOptions);
  const sides = [];
  const timeline = computeTimeline(SCENE_SPECS, TRANSITION_SEC);
  try {
    sides.push(await createSide(browser, 'before', options.beforeUrl));
    sides.push(await createSide(browser, 'after', options.afterUrl));
    for (let sceneIndex = 0; sceneIndex < SCENE_SPECS.length; sceneIndex++) {
      const scene = SCENE_SPECS[sceneIndex];
      const sceneId = sceneIndex + 1;
      for (let segmentIndex = 0; segmentIndex < scene.segments.length; segmentIndex++) {
        const segment = scene.segments[segmentIndex];
        const isLastSegment = segmentIndex === scene.segments.length - 1;
        const highlights = normalizeHighlights(segment.highlights);
        await Promise.all(sides.map((side) => preparePage(side, sceneId, segment.fixture)));
        const start = Date.now();
        const sideStates = await Promise.all(sides.map(async (side) => {
          const ctx = makeSceneContext(side, sceneId, start);
          let highlightAtMs = null;
          let highlightsApplied = false;
          const applyHighlights = async () => {
            if (highlightsApplied) return;
            highlightsApplied = true;
            const outcome = await highlightRegion(side.page, highlights).catch(() => null);
            const items = outcome?.items ?? highlights.map((item) => ({
              found: false,
              selector: item.selector ?? null,
              badge: item.badge ?? null,
            }));
            const found = items
              .filter((item) => item.found)
              .map((item) => {
                const rest = { ...item };
                delete rest.found;
                return rest;
              });
            for (const item of items.filter((entry) => !entry.found)) {
              side.checks.missingSelectors.push({
                side: side.name,
                scene: sceneId,
                selector: item.selector == null ? 'null' : JSON.stringify(item.selector),
                action: 'highlight',
              });
            }
            side.checks[`highlightScene${sceneId}`] = found[0] ?? null;
            side.checks[`highlightsScene${sceneId}`] = found;
            highlightAtMs = Date.now() - start;
          };
          if (side.name === 'after' && highlights.length > 0) {
            ctx.applyHighlights = applyHighlights;
            if (Number.isFinite(segment.highlightAtMs)) {
              const scheduled = (async () => {
                await sleepUntil(start + segment.highlightAtMs);
                await applyHighlights();
              })();
              await Promise.all([segment.run(ctx), scheduled]);
            } else {
              await segment.run(ctx);
              if (!highlightsApplied) await applyHighlights();
            }
          } else {
            await segment.run(ctx);
          }
          return { actionMs: Date.now() - start, highlightAtMs };
        }));
        const actionMsBySide = sideStates.map((state) => state.actionMs);
        if (isLastSegment) {
          const afterSide = sides.find((side) => side.name === 'after');
          if (afterSide && !(`highlightScene${sceneId}` in afterSide.checks)) {
            afterSide.checks[`highlightScene${sceneId}`] = null;
          }
          if (afterSide && !(`highlightsScene${sceneId}` in afterSide.checks)) {
            afterSide.checks[`highlightsScene${sceneId}`] = [];
          }
        }
        if (isLastSegment || highlights.length > 0) {
          const proofSuffix = isLastSegment ? '' : `-seg${segmentIndex + 1}`;
          for (let sideIndex = 0; sideIndex < sides.length; sideIndex++) {
            const side = sides[sideIndex];
            const proofStart = Date.now();
            await side.page.screenshot({
              path: path.join(proofDir, `${side.name}-scene${sceneId}${proofSuffix}.png`),
              timeout: 5000,
            }).catch(() => {});
            actionMsBySide[sideIndex] += Date.now() - proofStart;
          }
        }
        await sleepUntil(start + segment.durationMs);
        const durationSec = Number((segment.durationMs / 1000).toFixed(3));
        for (let sideIndex = 0; sideIndex < sides.length; sideIndex++) {
          const side = sides[sideIndex];
          const actionMs = actionMsBySide[sideIndex];
          if (actionMs > segment.durationMs) {
            side.checks.overruns.push({
              scene: sceneId,
              fixture: segment.fixture,
              actionMs,
              durationMs: segment.durationMs,
            });
          }
          const highlightAtMs = sideStates[sideIndex].highlightAtMs;
          side.recordedSegments.push({
            scene: sceneId,
            fixture: segment.fixture,
            wallStartMs: start,
            durationSec,
            actionMs,
            ...(highlightAtMs == null ? {} : { highlightAtMs }),
          });
        }
      }
    }
    await sleep(END_PAD_MS);
    await Promise.all(sides.map((side) => {
      side.endWallMs = Date.now();
      return side.context.close().catch(() => {});
    }));
    for (const side of sides) {
      const videoPath = await side.page.video().path();
      const rawDurationSec = probeRawDuration(videoPath);
      fs.copyFileSync(videoPath, side.name === 'before' ? beforeFile : afterFile);
      side.checks.clipSeconds = Number(rawDurationSec.toFixed(2));
      side.checks.segments = computeSegmentWindows(
        videoPath,
        rawDurationSec,
        side.recordedSegments,
        side.endWallMs,
      );
      side.checks.sceneStarts = timeline.starts;
      side.checks.sceneDurations = timeline.durations;
    }
    return { before: sides[0].checks, after: sides[1].checks };
  } finally {
    await Promise.all(sides.map((side) => side.context.close().catch(() => {})));
    await browser.close().catch(() => {});
    for (const side of sides) fs.rmSync(side.tmpDir, { recursive: true, force: true });
  }
}

function buildCompositeArgs({
  beforeFile,
  afterFile,
  outFile,
  captionFiles,
  beforeLabel,
  afterLabel,
  font,
  sceneSpecs,
  beforeWindows,
  afterWindows,
  transitionSec,
  starts,
  totalSeconds,
}) {
  const segments = [];
  for (let sceneIndex = 0; sceneIndex < sceneSpecs.length; sceneIndex++) {
    for (const segment of sceneSpecs[sceneIndex].segments) {
      segments.push({
        sceneIndex,
        durationSec: segment.durationMs / 1000,
      });
    }
  }
  const count = segments.length;
  const filters = [];
  filters.push(`[0:v]split=${count}${segments.map((_, i) => `[braw${i}]`).join('')}`);
  filters.push(`[1:v]split=${count}${segments.map((_, i) => `[araw${i}]`).join('')}`);
  const sides = [
    { name: 'b', raw: 'braw', windows: beforeWindows },
    { name: 'a', raw: 'araw', windows: afterWindows },
  ];
  for (const side of sides) {
    for (let i = 0; i < count; i++) {
      const win = side.windows[i];
      const plannedDurationSec = segments[i].durationSec;
      const sourceDurationSec = Math.min(plannedDurationSec, win.durationSec ?? plannedDurationSec);
      const padSec = plannedDurationSec - sourceDurationSec;
      const padFilter = padSec > 0.0005
        ? `tpad=stop_mode=clone:stop_duration=${(padSec + 0.1).toFixed(3)},trim=duration=${plannedDurationSec},setpts=PTS-STARTPTS,`
        : '';
      filters.push(
        `[${side.raw}${i}]trim=start=${win.startSec}:duration=${sourceDurationSec},setpts=PTS-STARTPTS,`
        + `fps=${SEGMENT_FPS},${padFilter}scale=960:600,pad=960:700:0:44:color=0x101010,format=yuv420p,settb=AVTB[${side.name}seg${i}]`,
      );
    }
  }
  for (let sceneIndex = 0; sceneIndex < sceneSpecs.length; sceneIndex++) {
    for (const side of sides) {
      const indices = segments
        .map((segment, index) => (segment.sceneIndex === sceneIndex ? index : -1))
        .filter((index) => index >= 0);
      if (indices.length === 1) {
        const label = `${side.name}scene${sceneIndex}`;
        filters.push(`[${side.name}seg${indices[0]}]null[${label}]`);
      } else {
        filters.push(
          `${indices.map((index) => `[${side.name}seg${index}]`).join('')}`
          + `concat=n=${indices.length}:v=1:a=0[${side.name}scene${sceneIndex}]`,
        );
      }
    }
    filters.push(`[bscene${sceneIndex}][ascene${sceneIndex}]hstack=inputs=2[stack${sceneIndex}]`);
  }
  let previous = '[stack0]';
  let accumulated = Number((sceneSpecs[0].segments.reduce((sum, segment) => sum + segment.durationMs, 0) / 1000).toFixed(3));
  for (let i = 1; i < sceneSpecs.length; i++) {
    const sceneDuration = Number((sceneSpecs[i].segments.reduce((sum, segment) => sum + segment.durationMs, 0) / 1000).toFixed(3));
    const offset = Math.max(0, accumulated - transitionSec).toFixed(3);
    const outLabel = i === sceneSpecs.length - 1 ? '[xfaded]' : `[x${i}]`;
    filters.push(
      `${previous}[stack${i}]xfade=transition=fade:duration=${transitionSec.toFixed(3)}:offset=${offset}${outLabel}`,
    );
    previous = outLabel;
    accumulated = accumulated + sceneDuration - transitionSec;
  }
  const drawFilters = [
    'drawbox=x=0:y=0:w=1920:h=44:color=0x1b1b1b:t=fill',
    'drawbox=x=0:y=644:w=1920:h=56:color=0x151515:t=fill',
    'drawbox=x=959:y=0:w=2:h=700:color=0x555555:t=fill',
    `drawtext=fontfile=${font}:text='${TEXT.before} (${beforeLabel})':fontcolor=white:fontsize=22:x=480-text_w/2:y=10`,
    `drawtext=fontfile=${font}:text='${TEXT.after} (${afterLabel})':fontcolor=white:fontsize=22:x=1440-text_w/2:y=10`,
    ...captionFiles.map((file, i) => {
      const end = i + 1 < starts.length ? starts[i + 1] : totalSeconds;
      return `drawtext=fontfile=${font}:textfile=${file}:fontcolor=0xf0f0f0:fontsize=22:x=(w-text_w)/2:y=661:enable='gte(t,${starts[i]})*lt(t,${end})'`;
    }),
  ];
  filters.push(`[${previous.slice(1, -1)}]${drawFilters.join(',')}[v]`);
  return [
    '-y', '-hide_banner', '-loglevel', 'error',
    '-i', beforeFile, '-i', afterFile,
    '-filter_complex', filters.join(';'),
    '-map', '[v]', '-t', String(totalSeconds),
    '-r', String(SEGMENT_FPS), '-threads', '1', '-c:v', 'libvpx', '-b:v', '2400k', '-crf', '10', '-deadline', 'good', '-cpu-used', '2',
    '-an', outFile,
  ];
}

function composite(beforeFile, afterFile, outFile, captionsDir, beforeLabel, afterLabel, font, beforeChecks, afterChecks, timeline) {
  fs.mkdirSync(captionsDir, { recursive: true });
  const files = SCENE_CAPTIONS.map((text, i) => {
    const f = path.join(captionsDir, `caption-${i + 1}.txt`);
    fs.writeFileSync(f, text);
    return f;
  });
  const args = buildCompositeArgs({
    beforeFile,
    afterFile,
    outFile,
    captionFiles: files,
    beforeLabel,
    afterLabel,
    font,
    sceneSpecs: SCENE_SPECS,
    beforeWindows: beforeChecks.segments,
    afterWindows: afterChecks.segments,
    transitionSec: TRANSITION_SEC,
    starts: timeline.starts,
    totalSeconds: timeline.total,
  });
  const result = spawnSync(FFMPEG, args, { encoding: 'utf8' });
  if (result.error) throw new Error(`ffmpeg failed (${FFMPEG}): ${result.error.message}`);
  if (result.status !== 0) throw new Error(`ffmpeg failed: ${result.stderr || result.stdout}`);
}

async function main() {
  const options = parseOptions(process.argv.slice(2));
  const font = resolveFont(LOCALE);
  const outDir = path.resolve(options.outDir);
  const baseRef = options.baseRef || defaultBaseRef();
  const beforeLabel = refLabel(baseRef);
  const afterLabel = refLabel(options.afterRef, options.afterRef === 'HEAD' ? 'HEAD' : '');
  const proofDir = process.env.PROOF_DIR || path.join(outDir, 'proof');
  const captionsDir = path.join(outDir, 'captions');
  fs.mkdirSync(outDir, { recursive: true });
  fs.mkdirSync(proofDir, { recursive: true });
  const beforeFile = path.join(outDir, 'changes-before.webm');
  const afterFile = path.join(outDir, 'changes-after.webm');
  const outFile = path.join(outDir, 'demo-changes.webm');
  const timeline = computeTimeline(SCENE_SPECS, TRANSITION_SEC);

  const { before, after } = await recordChanges(options, proofDir, beforeFile, afterFile);
  composite(
    beforeFile,
    afterFile,
    outFile,
    captionsDir,
    beforeLabel,
    afterLabel,
    font,
    before,
    after,
    timeline,
  );
  const summary = {
    before,
    after,
    output: {
      file: outFile,
      locale: LOCALE,
      scenes: SCENE_CAPTIONS,
      sceneHighlights: SCENE_SPECS.map((scene) => scene.highlight),
      sceneHighlightItems: SCENE_SPECS.map((scene) => scene.highlightItems),
      sceneStarts: timeline.starts,
      sceneDurations: timeline.durations,
      transitionSeconds: TRANSITION_SEC,
      durationSeconds: timeline.total,
      baseRef,
      beforeLabel,
      afterLabel,
    },
  };
  fs.writeFileSync(path.join(outDir, 'changes-checks.json'), `${JSON.stringify(summary, null, 2)}\n`);
  console.log(JSON.stringify(summary, null, 2));
}

export { buildCompositeArgs, computeSegmentWindows, computeTimeline, probeRawDuration, SCENE_SPECS, TRANSITION_SEC };

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
