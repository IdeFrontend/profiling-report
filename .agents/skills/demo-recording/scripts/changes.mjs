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
const SCENE_MS = 18000;
const CHROME_CSS = '.playground__chrome { display: none !important; }';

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

// Each scene has an optional AFTER highlight: a selector (string or fallback list)
// or a viewport-relative region { x, y, width, height } in the 1280x800 clip.
const LOCALE_TEXT = {
  zh: {
    before: '之前',
    after: '之后',
    aicoreUtilization: 'AICore 并行使用率',
    captions: [
      '源码：带类型提示的搜索、查找与排序导航、指标悬浮提示，以及 Sudu 操作',
      '源码对比：基线选择、对比搜索与导航、下拉选择与退出',
      'Roofline：图例开关、拐点与数据点悬浮提示、混合标签，以及 Speed of Light 悬浮提示',
      '内存：热力图标签页、指标选择器、悬停字段，以及拓扑缩放与全屏',
      '时间线：卡片指标、泳道置顶与折叠、概览悬停、详情、测距与缩放',
    ],
  },
  en: {
    before: 'BEFORE',
    after: 'AFTER',
    aicoreUtilization: 'AICore utilization',
    captions: [
      'Source: typed search, find and sort navigation, metric tooltips, and Sudu actions',
      'Source diff: baseline pick, compare search and navigation, selects, and exit',
      'Roofline: legend toggles, knee and point tooltips, mix labels, plus Speed of Light tooltip',
      'Memory: heat tabs, metric picker, hover fields, and topology zoom and fullscreen',
      'Timeline: card metric, lane pin and collapse, overview hover, details, measure, and zoom',
    ],
  },
};
const TEXT = LOCALE_TEXT[LOCALE];
const SCENES = [
  { caption: TEXT.captions[0], highlight: { selector: '[data-testid="source-view"]' } },
  { caption: TEXT.captions[1], highlight: { selector: '[data-testid="source-diff-view"]' } },
  {
    caption: TEXT.captions[2],
    highlight: { selector: ['[data-testid="sol-card"]', '[data-testid="roofline-panel"]'] },
  },
  { caption: TEXT.captions[3], highlight: { selector: '[data-testid="memory-heatmap-panel"]' } },
  { caption: TEXT.captions[4], highlight: { selector: '[data-testid^="card-strip-"]' } },
];
const SCENE_CAPTIONS = SCENES.map((scene) => scene.caption);

const sleep = (ms) => new Promise((r) => setTimeout(r, Math.max(0, ms)));

async function addCursor(context) {
  await context.addInitScript((chromeCss) => {
    const mountChrome = () => {
      if (document.getElementById('__changes_hide_chrome')) return;
      const style = document.createElement('style');
      style.id = '__changes_hide_chrome';
      style.textContent = chromeCss;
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

async function gotoPage(page, url) {
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await hideChrome(page);
}

async function waitReport(page) {
  await page.waitForSelector('[data-testid="profiling-report"]', { timeout: 30000 });
  await page.waitForTimeout(2000);
}

async function inViewport(page, selector) {
  const loc = page.locator(selector);
  const vp = page.viewportSize();
  for (let i = 0; i < await loc.count(); i++) {
    const item = loc.nth(i);
    if (!(await item.isVisible().catch(() => false))) continue;
    const box = await item.boundingBox();
    if (!box) continue;
    if (box.x + box.width <= 0 || box.y + box.height <= 0) continue;
    if (box.x >= vp.width || box.y >= vp.height) continue;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    const hit = await item.evaluate((el, point) => {
      const top = document.elementFromPoint(point.x, point.y);
      return !!top && (top === el || el.contains(top));
    }, { x, y });
    if (!hit) continue;
    return { item, box };
  }
  return null;
}

async function clickIf(page, selector) {
  const target = await inViewport(page, selector);
  if (!target) return false;
  await target.item.click();
  return true;
}

async function clickUnique(page, selector) {
  const loc = page.locator(selector).first();
  if (await loc.count() === 0) return false;
  await loc.click({ timeout: 3000 }).catch(() => {});
  return true;
}

async function hoverIf(page, selector, fx = 0.5, fy = 0.5) {
  const target = await inViewport(page, selector);
  if (!target) return false;
  const { box } = target;
  await page.mouse.move(box.x + box.width * fx, box.y + box.height * fy, { steps: 10 });
  await page.waitForTimeout(220);
  return true;
}

async function clickAtIf(page, selector, fx = 0.5, fy = 0.5) {
  const target = await inViewport(page, selector);
  if (!target) return false;
  const { box } = target;
  await page.mouse.move(box.x + box.width * fx, box.y + box.height * fy, { steps: 10 });
  await page.mouse.down();
  await page.waitForTimeout(120);
  await page.mouse.up();
  await page.waitForTimeout(250);
  return true;
}

async function hoverStallBar(page) {
  const loc = page.locator('[data-testid="source-metric-bar"]');
  const vp = page.viewportSize();
  let tried = 0;
  for (let i = 0; i < await loc.count() && tried < 8; i++) {
    const item = loc.nth(i);
    if (!(await item.isVisible().catch(() => false))) continue;
    const box = await item.boundingBox();
    if (!box) continue;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    if (x < 0 || y < 0 || x > vp.width || y > vp.height) continue;
    const hit = await item.evaluate((el, point) => {
      const top = document.elementFromPoint(point.x, point.y);
      return !!top && (top === el || el.contains(top));
    }, { x, y });
    if (!hit) continue;
    tried += 1;
    await page.mouse.move(x, y, { steps: 5 });
    await page.waitForTimeout(220);
    if (await page.locator('[data-testid="stall-tooltip"]').count() > 0) return true;
  }
  return false;
}

async function hoverCounterLane(page) {
  const lane = await page.locator('[data-testid="gutter-lane-aicore-util-AIC"]').boundingBox();
  const canvas = await page.locator('[data-testid="swimlane"]').boundingBox();
  if (!lane || !canvas) return false;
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

async function highlightRegion(page, highlight) {
  return page.evaluate((meta) => {
    const selectors = meta.selector
      ? (Array.isArray(meta.selector) ? meta.selector : [meta.selector])
      : [];
    let rect = null;
    for (const selector of selectors) {
      const el = document.querySelector(selector);
      if (!el) continue;
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        rect = { x: r.left, y: r.top, width: r.width, height: r.height };
        break;
      }
    }
    if (!rect && meta.region) rect = meta.region;
    if (!rect) return null;
    const pad = 6;
    const x = Math.max(0, Math.min(window.innerWidth - 4, rect.x - pad));
    const y = Math.max(0, Math.min(window.innerHeight - 4, rect.y - pad));
    const width = Math.min(window.innerWidth - x, rect.width + pad * 2);
    const height = Math.min(window.innerHeight - y, rect.height + pad * 2);
    let root = document.getElementById('__changes_highlight');
    if (!root) {
      root = document.createElement('div');
      root.id = '__changes_highlight';
      root.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483646;overflow:hidden';
      const frame = document.createElement('div');
      frame.id = '__changes_highlight_frame';
      frame.style.cssText = 'position:fixed;box-sizing:border-box;border:3px solid #ffd54f;border-radius:6px;box-shadow:0 0 0 9999px rgba(0,0,0,0.55),0 0 0 2px rgba(0,0,0,0.6)';
      root.appendChild(frame);
      document.documentElement.appendChild(root);
    }
    const frame = document.getElementById('__changes_highlight_frame');
    frame.style.left = `${x}px`;
    frame.style.top = `${y}px`;
    frame.style.width = `${width}px`;
    frame.style.height = `${height}px`;
    return {
      x: Math.round(x),
      y: Math.round(y),
      width: Math.round(width),
      height: Math.round(height),
      selector: meta.selector || null,
    };
  }, highlight);
}

async function runScene(page, n, proofDir, side, checks) {
  const t0 = Date.now();
  if (n === 1) {
    await gotoPage(page, `${page.__base}/?fixture=sample&locale=${UI_LOCALE}`);
    await waitReport(page);
    await page.locator('[data-testid="tab-source"]').click();
    await page.waitForTimeout(1200);
    checks.sourceView = await page.locator('[data-testid="source-view"]').count() > 0;
    await page.locator('[data-testid="source-search"]').fill('add');
    await page.waitForTimeout(500);
    await clickIf(page, '[data-testid="source-find-next"]');
    await page.waitForTimeout(350);
    await clickIf(page, '[data-testid="source-find-prev"]');
    await page.waitForTimeout(350);
    await clickIf(page, '[data-testid="source-nav-highest"]');
    await page.waitForTimeout(350);
    await clickIf(page, '[data-testid="source-sort-desc"]');
    await page.waitForTimeout(350);
    await clickIf(page, '[data-testid="source-sort-asc"]');
    await page.waitForTimeout(350);
    await hoverStallBar(page);
    checks.sourceMetricTip = await page.locator('[data-testid="stall-tooltip"]').count() > 0;
    await hoverIf(page, '[data-testid="source-metric-stack-bar"]');
    await page.locator('[data-testid="sudu-editor-host"]').click({ button: 'right', position: { x: 220, y: 180 } });
    await page.waitForTimeout(450);
    checks.suduContextMenu = await page.locator('[data-testid="sudu-context-menu"]').count() > 0;
    await clickIf(page, '[data-testid="sudu-context-copy"]');
    await page.waitForTimeout(400);
    await page.mouse.move(420, 360);
    await moveTo(page, 760, 520, 14, 80);
  } else if (n === 2) {
    await gotoPage(page, `${page.__base}/?fixture=source-diff&locale=${UI_LOCALE}`);
    await waitReport(page);
    await page.locator('[data-testid="toggle-baselines"]').click();
    await page.waitForTimeout(700);
    await page.locator('.pr-baseline__item:has-text("source-diff mid")').first().click();
    await page.waitForTimeout(800);
    checks.sourceDiffBaselineSelected = await page.locator('.pr-baseline__item--check input:checked').count() > 0;
    await clickIf(page, '[data-testid="baselines-close"]');
    await page.waitForTimeout(500);
    await page.locator('[data-testid="tab-source"]').click();
    await page.waitForTimeout(700);
    await page.locator('[data-testid="compare-enter"]').click();
    await page.waitForTimeout(900);
    checks.sourceDiffView = await page.locator('[data-testid="source-diff-view"]').count() > 0;
    await page.locator('[data-testid="compare-search"]').fill('add');
    await page.waitForTimeout(500);
    await clickIf(page, '[data-testid="compare-find-next"]');
    await page.waitForTimeout(280);
    await clickIf(page, '[data-testid="compare-find-prev"]');
    await page.waitForTimeout(280);
    await clickIf(page, '[data-testid="compare-nav-highest"]');
    await page.waitForTimeout(280);
    await clickIf(page, '[data-testid="compare-nav-lowest"]');
    await page.waitForTimeout(280);
    await clickIf(page, '[data-testid="compare-sort-asc"]');
    await page.waitForTimeout(280);
    await clickIf(page, '[data-testid="compare-sort-desc"]');
    await page.waitForTimeout(350);
    await clickIf(page, '[data-testid="compare-report-select"], [data-testid="compare-report"]');
    await page.waitForTimeout(300);
    checks.sourceDiffCompareSelects = await page.locator('[data-testid^="compare-report-option"], [data-testid="compare-operator-select"]').count() > 0;
    await page.keyboard.press('Escape');
    await page.mouse.move(340, 360);
    await moveTo(page, 920, 520, 14, 80);
    await clickIf(page, '[data-testid="compare-exit"]');
    await page.waitForTimeout(550);
    checks.sourceDiffExit = await page.locator('[data-testid="source-diff-view"]').count() === 0;
    await clickIf(page, '[data-testid="compare-enter"]');
    await page.waitForTimeout(650);
  } else if (n === 3) {
    await gotoPage(page, `${page.__base}/?fixture=roofline_multi&locale=${UI_LOCALE}`);
    await waitReport(page);
    checks.rooflinePanel = await page.locator('[data-testid="roofline-panel"]').count() > 0;
    const aiv = page.locator('[data-testid="roofline-leg-head"][data-group="aiv"]').first();
    const aivBefore = await aiv.getAttribute('aria-pressed').catch(() => null);
    if (await aiv.count()) await aiv.click();
    await page.waitForTimeout(650);
    const aivAfter = await aiv.getAttribute('aria-pressed').catch(() => null);
    checks.rooflineLegendToggle = aivBefore !== null && aivAfter !== null && aivBefore !== aivAfter;
    if (await aiv.count()) await aiv.click();
    await page.waitForTimeout(550);
    await clickIf(page, '[data-testid="roofline-leg-head"][data-group="aic"]');
    await page.waitForTimeout(550);
    await clickIf(page, '[data-testid="roofline-leg-head"][data-group="aic"]');
    await page.waitForTimeout(550);
    await hoverIf(page, '[data-testid="roofline-knee-hit"]');
    checks.rooflineKneeTip = await page.locator('[data-testid="roofline-tooltip"]').count() > 0;
    await hoverIf(page, '[data-testid="roofline-point"]', 0.5, 0.5);
    checks.rooflinePointTip = await page.locator('[data-testid="roofline-tooltip"]').count() > 0;
    checks.rooflineMixLabels = await page.locator('[data-testid="roofline-mix"]').count() > 0
      && ((await page.locator('[data-testid="roofline-mix"]').textContent()) ?? '').trim().length > 0;
    await clickIf(page, '[data-testid="roofline-leg-item"]');
    await page.waitForTimeout(500);
    await page.mouse.move(360, 360);
    await moveTo(page, 700, 480, 12, 80);
    await gotoPage(page, `${page.__base}/?fixture=simt_roofline&locale=${UI_LOCALE}`);
    await waitReport(page);
    checks.rooflineSolCard = await page.locator('[data-testid="sol-card"]').count() > 0;
    await hoverIf(page, '[data-testid="sol-track"]', 0.5, 0.5);
    await page.waitForTimeout(450);
    checks.solTooltip = await page.locator('[data-testid="sol-tooltip"]').count() > 0;
  } else if (n === 4) {
    await gotoPage(page, `${page.__base}/?fixture=gelu&locale=${UI_LOCALE}`);
    await waitReport(page);
    await clickUnique(page, '[data-testid="topology-zoom-in"]');
    await page.waitForTimeout(550);
    checks.topologyZoom = await page.locator('[data-testid="topology-zoom-percent"]').count() > 0;
    await clickUnique(page, '[data-testid="topology-fullscreen"]');
    await page.waitForTimeout(850);
    checks.topologyFullscreen = await page.locator('[data-testid="topology-fullscreen-overlay"]').count() > 0;
    checks.heatmap = await page.locator('[data-testid="memory-heatmap-panel"]').count() > 0;
    checks.heatTabs = await page.locator('[data-testid^="heat-tab-"]').count() > 1;
    await clickUnique(page, '[data-testid="heat-tab-l0c"]');
    await page.waitForTimeout(550);
    await clickUnique(page, '[data-testid="heat-tab-ub"]');
    await page.waitForTimeout(650);
    await clickUnique(page, '[data-testid="heat-view-select"]');
    await page.waitForTimeout(550);
    checks.heatMetricPicker = await page.locator('[data-testid="heat-view-select-menu"]').count() > 0;
    await page.keyboard.press('Escape');
    await page.waitForTimeout(250);
    await hoverIf(page, '[data-testid="heat-grid"]', 0.45, 0.45);
    await page.waitForTimeout(500);
    checks.heatTooltip = await page.locator('[data-testid="heat-cell-tooltip"]').count() > 0;
    checks.heatTooltipFields = await page.locator('[data-testid^="heat-cell-tip-"]').count() >= 3;
    await hoverIf(page, '[data-testid="topology-fullscreen-overlay"] [data-testid="memory-unit-ub"]');
    await page.waitForTimeout(300);
  } else if (n === 5) {
    await gotoPage(page, `${page.__base}/?fixture=gelu&locale=${UI_LOCALE}`);
    await waitReport(page);
    await hoverIf(page, '[data-testid="swim-body"]', 0.543, 0.077);
    await clickAtIf(page, '[data-testid="swim-body"]', 0.543, 0.077);
    await page.waitForTimeout(450);
    checks.detailPanel = await page.locator('[data-testid="detail-panel"]').count() > 0;
    await clickIf(page, '[data-testid="detail-panel-close"]');
    await page.waitForTimeout(300);
    const geluBody = await page.locator('[data-testid="swim-body"]').boundingBox();
    await page.mouse.move(geluBody.x + 260, geluBody.y + 240);
    for (let i = 0; i < 10; i++) {
      await page.mouse.wheel(0, 900);
      await page.waitForTimeout(100);
    }
    await page.waitForTimeout(900);
    const strips = await page.locator('[data-testid^="card-strip-"]').evaluateAll((els) => els.map((e) => e.innerText));
    checks.aicoreCard = strips.some((text) => text.includes(TEXT.aicoreUtilization));
    await clickIf(page, '[data-testid="card-metric-select"]');
    await page.waitForTimeout(450);
    await clickIf(page, '[data-testid="card-metric-option-utilization"]');
    await page.waitForTimeout(450);
    await hoverCounterLane(page);
    checks.counterTooltip = await page.locator('[data-testid="counter-hover-tooltip"]').count() > 0;
    await gotoPage(page, `${page.__base}/?fixture=sample&locale=${UI_LOCALE}`);
    await waitReport(page);
    await hoverIf(page, '[data-testid="lane-util"][tabindex="0"]');
    await page.waitForTimeout(450);
    checks.laneUtilTip = await page.locator('[data-testid="lane-util-tip"]').count() > 0;
    await clickIf(page, '[data-testid="lane-pin"]');
    await page.waitForTimeout(450);
    await clickIf(page, '[data-testid^="gutter-collapse-"]');
    await page.waitForTimeout(400);
    await hoverIf(page, '[data-testid="overview-chart-col"]', 0.45, 0.5);
    await page.waitForTimeout(400);
    checks.overviewHover = await page.locator('[data-testid="overview-value-tooltip"]').count() > 0;
    const body = await page.locator('[data-testid="swim-body"]').boundingBox();
    await clickIf(page, '[data-testid="toggle-measure"]');
    await page.waitForTimeout(450);
    await page.mouse.move(body.x + 340, body.y + 260);
    await page.mouse.down();
    await page.mouse.move(body.x + 560, body.y + 260, { steps: 12 });
    await page.mouse.up();
    await page.waitForTimeout(450);
    await clickIf(page, '[data-testid="toggle-measure"]');
    await page.waitForTimeout(350);
    await clickIf(page, '[data-testid="zoom-in"]');
    await page.waitForTimeout(450);
    const laneRows = await page.locator('[data-testid^="gutter-lane-"]').evaluateAll((els) => els.map((e) => {
      const r = e.getBoundingClientRect();
      return { y: r.y, h: r.height, w: r.width };
    }));
    const lane = laneRows.find((r) => r.w > 0 && r.y > body.y && r.y + r.h < body.y + body.height);
    if (lane) {
      await page.locator('[data-testid="swim-body"]').click({
        button: 'right',
        position: { x: 360, y: Math.round(lane.y + lane.h / 2 - body.y) },
      });
      await page.waitForTimeout(400);
    }
    checks.contextMenu = await page.locator('[data-testid="context-menu"]').count() > 0;
    await clickIf(page, '[data-testid="context-menu-scrim"]');
    await page.waitForTimeout(350);
  }
  if (side === 'after') {
    checks[`highlightScene${n}`] = await highlightRegion(page, SCENES[n - 1].highlight);
  }
  await page.screenshot({ path: path.join(proofDir, `${side}-scene${n}.png`) });
  await sleep(SCENE_MS - (Date.now() - t0));
}

async function record(base, outFile, side, proofDir) {
  const { chromium } = loadPlaywright();
  const launchOptions = {
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  };
  if (process.env.AGENT_EXECUTABLE_PATH) launchOptions.executablePath = process.env.AGENT_EXECUTABLE_PATH;
  const browser = await chromium.launch(launchOptions);
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), `changes-${side}-`));
  let video;
  try {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      recordVideo: { dir: tmpDir, size: { width: 1280, height: 800 } },
    });
    await addCursor(context);
    context.on('page', (p) => {
      p.waitForLoadState('domcontentloaded').then(() => hideChrome(p)).catch(() => {});
    });
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    page.on('load', () => { hideChrome(page).catch(() => {}); });
    page.__base = base;
    const checks = { base };
    const sceneStarts = [];
    const start = Date.now();
    for (let n = 1; n <= SCENES.length; n++) {
      sceneStarts.push(Number(((Date.now() - start) / 1000).toFixed(2)));
      await runScene(page, n, proofDir, side, checks);
    }
    const clipSeconds = Number(((Date.now() - start) / 1000).toFixed(2));
    await context.close();
    video = await page.video().path();
    fs.copyFileSync(video, outFile);
    checks.clipSeconds = clipSeconds;
    checks.sceneStarts = sceneStarts;
    return checks;
  } finally {
    await browser.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

function composite(beforeFile, afterFile, outFile, captionsDir, beforeLabel, afterLabel, font) {
  fs.mkdirSync(captionsDir, { recursive: true });
  const files = SCENE_CAPTIONS.map((text, i) => {
    const f = path.join(captionsDir, `caption-${i + 1}.txt`);
    fs.writeFileSync(f, text);
    return f;
  });
  const sceneSeconds = SCENE_MS / 1000;
  const sceneFrames = (i) => `enable='between(t,${i * sceneSeconds},${(i + 1) * sceneSeconds})'`;
  const filters = [
    '[0:v]fps=25,scale=960:600,pad=960:700:0:44:color=0x101010[a0]',
    '[1:v]fps=25,scale=960:600,pad=960:700:0:44:color=0x101010[a1]',
    '[a0][a1]hstack=inputs=2[stack]',
    '[stack]drawbox=x=0:y=0:w=1920:h=44:color=0x1b1b1b:t=fill',
    'drawbox=x=0:y=644:w=1920:h=56:color=0x151515:t=fill',
    'drawbox=x=959:y=0:w=2:h=700:color=0x555555:t=fill',
    `drawtext=fontfile=${font}:text='${TEXT.before} (${beforeLabel})':fontcolor=white:fontsize=22:x=480-text_w/2:y=10`,
    `drawtext=fontfile=${font}:text='${TEXT.after} (${afterLabel})':fontcolor=white:fontsize=22:x=1440-text_w/2:y=10`,
    ...files.map((f, i) => `drawtext=fontfile=${font}:textfile=${f}:fontcolor=0xf0f0f0:fontsize=22:x=(w-text_w)/2:y=661:${sceneFrames(i)}`),
  ].join(',') + '[v]';
  const args = [
    '-y', '-hide_banner', '-loglevel', 'error',
    '-i', beforeFile, '-i', afterFile,
    '-filter_complex', filters,
    '-map', '[v]', '-t', String((SCENES.length * SCENE_MS) / 1000),
    '-r', '25', '-c:v', 'libvpx', '-b:v', '2400k', '-crf', '10', '-deadline', 'good', '-cpu-used', '2',
    '-an', outFile,
  ];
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

  const before = await record(options.beforeUrl, beforeFile, 'before', proofDir);
  const after = await record(options.afterUrl, afterFile, 'after', proofDir);
  composite(beforeFile, afterFile, outFile, captionsDir, beforeLabel, afterLabel, font);
  const summary = {
    before,
    after,
    output: {
      file: outFile,
      locale: LOCALE,
      scenes: SCENE_CAPTIONS,
      sceneHighlights: SCENES.map((scene) => scene.highlight),
      baseRef,
      beforeLabel,
      afterLabel,
    },
  };
  fs.writeFileSync(path.join(outDir, 'changes-checks.json'), `${JSON.stringify(summary, null, 2)}\n`);
  console.log(JSON.stringify(summary, null, 2));
}

await main();
