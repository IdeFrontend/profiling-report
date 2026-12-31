#!/usr/bin/env node
/* global document, window, location, getComputedStyle */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const HOST = '127.0.0.1';
const PORT = Number(process.env.AGENT_PORT || 4399);
const DEMO_LOCALE = process.env.DEMO_LOCALE === 'en' ? 'en' : 'zh';
const UI_LOCALE = DEMO_LOCALE === 'zh' ? 'zh-CN' : 'en';
const IS_ZH = DEMO_LOCALE === 'zh';
const DEFAULT_URL = `http://127.0.0.1:5173/?fixture=sample&locale=${UI_LOCALE}`;
const CHROME_CSS = '.playground__chrome { display: none !important; }';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '../../../..');

function parseOutDir(argv) {
  let outDir = process.env.DEMO_OUT_DIR || path.join(os.tmpdir(), 'profiling-report-demo');
  const rest = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--out-dir') {
      outDir = argv[++i] ?? outDir;
    } else if (argv[i].startsWith('--out-dir=')) {
      outDir = argv[i].slice('--out-dir='.length);
    } else {
      rest.push(argv[i]);
    }
  }
  return { outDir: path.resolve(outDir), rest };
}

const { outDir, rest: cliArgs } = parseOutDir(process.argv.slice(2));
process.env.DEMO_OUT_DIR = outDir;

function recordingsDir() {
  return path.resolve(process.env.DEMO_OUT_DIR || outDir);
}

function loadPlaywright() {
  const require = createRequire(path.join(REPO_ROOT, 'package.json'));
  try {
    return require('playwright');
  } catch {
    return require('@playwright/test');
  }
}

async function post(action, arg) {
  const res = await fetch(`http://${HOST}:${PORT}/action`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action, arg }),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(text);
  return text;
}

async function isUp() {
  try {
    const res = await fetch(`http://${HOST}:${PORT}/health`);
    return res.ok;
  } catch {
    return false;
  }
}

function startSubtitle(url) {
  try {
    const u = new URL(url);
    const fixture = u.searchParams.get('fixture');
    const locale = u.searchParams.get('locale');
    if (fixture) {
      if (IS_ZH) return `打开 playground 样例 ${fixture}${locale ? `（${locale}）` : ''}`;
      return `Open playground fixture ${fixture}${locale ? ` (${locale})` : ''}`;
    }
    return IS_ZH ? `打开 ${u.host}${u.pathname}` : `Open ${u.host}${u.pathname}`;
  } catch {
    return IS_ZH ? `打开 ${url}` : `Open ${url}`;
  }
}

function actionCaption(action, detail) {
  if (!IS_ZH) return `${action} ${detail}`;
  const labels = {
    click: '点击',
    hover: '悬停',
    type: '输入',
    'right-click': '右键点击',
    wheel: '滚动',
    drag: '拖动',
    press: '按下',
  };
  return `${labels[action] || action} ${detail}`;
}

async function start(url, video) {
  if (await isUp()) throw new Error('bridge already running on 127.0.0.1:4399; run stop first');
  fs.mkdirSync(recordingsDir(), { recursive: true });
  const target = video || path.join(recordingsDir(), 'demo.webm');
  const logPath = path.join(recordingsDir(), 'bridge-server.log');
  const logFd = fs.openSync(logPath, 'a');
  const child = spawn(
    process.execPath,
    [fileURLToPath(import.meta.url), 'serve', url || DEFAULT_URL, target],
    { detached: true, stdio: ['ignore', logFd, logFd] }
  );
  child.unref();
  fs.closeSync(logFd);
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    if (await isUp()) {
      console.log(`started ${url || DEFAULT_URL} -> ${target}; subtitle "${startSubtitle(url || DEFAULT_URL)}"`);
      return;
    }
    if (child.exitCode !== null) break;
    await new Promise((r) => setTimeout(r, 150));
  }
  const log = fs.readFileSync(logPath, 'utf8').trim().split('\n').slice(-10).join('\n');
  throw new Error(`bridge failed to start\n${log}`);
}

async function hideChrome(page) {
  await page.addStyleTag({ content: CHROME_CSS }).catch(() => {});
}

async function serve(url, video) {
  if (!video) video = path.join(recordingsDir(), 'demo.webm');
  video = path.resolve(video);
  fs.mkdirSync(recordingsDir(), { recursive: true });
  fs.mkdirSync(path.dirname(video), { recursive: true });
  const { chromium } = loadPlaywright();
  const launchOptions = {
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  };
  if (process.env.AGENT_EXECUTABLE_PATH) launchOptions.executablePath = process.env.AGENT_EXECUTABLE_PATH;
  const browser = await chromium.launch(launchOptions);
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    recordVideo: { dir: recordingsDir(), size: { width: 1280, height: 800 } },
  });
  await context.addInitScript((chromeCss) => {
    const mountChrome = () => {
      if (document.getElementById('__agent_hide_chrome')) return;
      const style = document.createElement('style');
      style.id = '__agent_hide_chrome';
      style.textContent = chromeCss;
      (document.head || document.documentElement).appendChild(style);
    };
    const mount = () => {
      mountChrome();
      if (document.getElementById('__agent_overlay')) return;
      const root = document.createElement('div');
      root.id = '__agent_overlay';
      root.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483647;overflow:hidden';
      const cursor = document.createElement('div');
      cursor.style.cssText = 'position:fixed;left:0;top:0;width:18px;height:18px;border-radius:50%;border:2px solid #fff;background:rgba(255,64,64,0.85);box-shadow:0 0 0 2px rgba(0,0,0,0.55),0 2px 8px rgba(0,0,0,0.45);transform:translate(-50%,-50%);pointer-events:none';
      const caption = document.createElement('div');
      caption.style.cssText = 'position:fixed;left:0;top:0;pointer-events:none;font:600 13px/1.2 system-ui,"Noto Sans SC","Microsoft YaHei","PingFang SC",sans-serif;color:#fff;background:rgba(20,20,20,0.88);padding:5px 9px;border-radius:6px;box-shadow:0 2px 8px rgba(0,0,0,0.4);white-space:nowrap;opacity:0;transition:opacity 150ms ease';
      const subtitle = document.createElement('div');
      subtitle.style.cssText = 'position:fixed;left:50%;bottom:28px;transform:translateX(-50%);max-width:80vw;pointer-events:none;font:600 18px/1.35 system-ui,"Noto Sans SC","Microsoft YaHei","PingFang SC",sans-serif;color:#fff;text-align:center;background:rgba(16,16,16,0.78);padding:10px 18px;border-radius:8px;box-shadow:0 2px 12px rgba(0,0,0,0.45);white-space:normal;overflow-wrap:anywhere;opacity:0;transition:opacity 150ms ease';
      const highlight = document.createElement('div');
      highlight.style.cssText = 'position:fixed;display:none;pointer-events:none;box-sizing:border-box;border:3px solid #ffd54f;border-radius:6px;box-shadow:0 0 0 9999px rgba(0,0,0,0.55),0 0 0 2px rgba(0,0,0,0.6);z-index:1';
      const highlightLabel = document.createElement('div');
      highlightLabel.style.cssText = 'position:absolute;left:50%;transform:translateX(-50%);padding:5px 10px;border-radius:6px;background:#ffd54f;color:#111;font:700 14px/1.2 system-ui,"Noto Sans SC","Microsoft YaHei","PingFang SC",sans-serif;white-space:nowrap;box-shadow:0 2px 8px rgba(0,0,0,0.4);display:none';
      highlight.appendChild(highlightLabel);
      root.append(highlight, cursor, caption, subtitle);
      document.documentElement.appendChild(root);
      let pos = { x: window.innerWidth / 2, y: window.innerHeight / 2 };
      let hideTimer = null;
      let highlightTimer = null;
      const place = () => {
        cursor.style.transform = `translate(${pos.x}px, ${pos.y}px) translate(-50%, -50%)`;
        caption.style.transform = `translate(${pos.x + 16}px, ${pos.y + 16}px)`;
      };
      place();
      window.addEventListener('mousemove', (e) => {
        pos = { x: e.clientX, y: e.clientY };
        place();
      }, true);
      window.addEventListener('mousedown', (e) => {
        const ripple = document.createElement('div');
        ripple.style.cssText = `position:fixed;left:${e.clientX}px;top:${e.clientY}px;width:12px;height:12px;margin:-6px 0 0 -6px;border-radius:50%;border:2px solid #ff4040;background:rgba(255,64,64,0.22);pointer-events:none`;
        root.appendChild(ripple);
        const anim = ripple.animate([
          { transform: 'scale(1)', opacity: 0.95 },
          { transform: 'scale(4.5)', opacity: 0 },
        ], { duration: 550, easing: 'ease-out' });
        anim.onfinish = () => ripple.remove();
      }, true);
      window.__agentOverlay = {
        setAction(text) {
          pos = pos || { x: 0, y: 0 };
          caption.textContent = text;
          caption.style.opacity = '1';
          place();
          clearTimeout(hideTimer);
          hideTimer = setTimeout(() => { caption.style.opacity = '0'; }, 1400);
        },
        setSubtitle(text) {
          subtitle.textContent = text;
          subtitle.style.opacity = text ? '1' : '0';
        },
        setHighlight(rect, label, durationMs) {
          highlight.style.display = 'block';
          highlight.style.left = `${rect.x}px`;
          highlight.style.top = `${rect.y}px`;
          highlight.style.width = `${rect.width}px`;
          highlight.style.height = `${rect.height}px`;
          const text = String(label || '').trim();
          highlightLabel.textContent = text;
          highlightLabel.style.display = text ? 'block' : 'none';
          if (text) {
            if (rect.y >= 48) {
              highlightLabel.style.top = 'auto';
              highlightLabel.style.bottom = 'calc(100% + 8px)';
            } else {
              highlightLabel.style.bottom = 'auto';
              highlightLabel.style.top = 'calc(100% + 8px)';
            }
          }
          clearTimeout(highlightTimer);
          highlightTimer = setTimeout(() => { highlight.style.display = 'none'; }, durationMs);
        },
      };
    };
    if (document.documentElement) mount();
    else document.addEventListener('DOMContentLoaded', mount, { once: true });
  }, CHROME_CSS);
  const narrationPath = path.join(recordingsDir(), 'narration.json');
  const narration = [];
  fs.writeFileSync(narrationPath, '[]\n');
  const videoStart = Date.now();
  context.on('page', (p) => {
    p.waitForLoadState('domcontentloaded').then(() => hideChrome(p)).catch(() => {});
  });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  page.on('load', () => { hideChrome(page).catch(() => {}); });
  let lastDownload = null;
  page.on('download', (download) => {
    lastDownload = download.suggestedFilename();
  });
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await hideChrome(page);
  await page.evaluate((text) => window.__agentOverlay?.setSubtitle(text), startSubtitle(url)).catch(() => {});

  const handlers = {
    async snapshot() {
      const data = await page.evaluate(() => {
        document.querySelectorAll('[data-agent-ref]').forEach((el) => el.removeAttribute('data-agent-ref'));
        const visible = (el) => {
          const r = el.getBoundingClientRect();
          const s = getComputedStyle(el);
          return r.width > 0 && r.height > 0 && s.display !== 'none' && s.visibility !== 'hidden';
        };
        const selector = [
          'a[href]', 'button', 'input', 'select', 'textarea', 'summary',
          '[role="button"]', '[role="tab"]', '[role="link"]', '[tabindex]',
        ].join(',');
        const elements = [];
        const seen = new Set();
        let n = 0;
        for (const el of document.querySelectorAll(selector)) {
          if (seen.has(el) || !visible(el)) continue;
          seen.add(el);
          const ref = `e${++n}`;
          el.setAttribute('data-agent-ref', ref);
          const label = (
            el.getAttribute('aria-label') ||
            el.innerText ||
            el.value ||
            el.getAttribute('placeholder') ||
            el.getAttribute('title') ||
            ''
          ).replace(/\s+/g, ' ').trim().slice(0, 80);
          const id = el.id ? `#${el.id}` : '';
          const testId = el.getAttribute('data-testid');
          const testAttr = testId ? `[data-testid=${testId}]` : '';
          const role = el.getAttribute('role') || el.tagName.toLowerCase();
          const extra = el.getAttribute('aria-selected') === 'true' ? ' selected' : '';
          const value = el.tagName === 'SELECT' ? ` value=${el.value}` : '';
          elements.push(`${ref} ${role} "${label}" ${id}${testAttr}${extra}${value}`.replace(/\s+/g, ' ').trim());
        }
        const bodyText = (document.body?.innerText || '')
          .replace(/[ \t]+\n/g, '\n')
          .replace(/\n{3,}/g, '\n\n')
          .trim()
          .slice(0, 800);
        const ready = !!document.querySelector('[data-testid="playground-ready"]');
        return { title: document.title, url: location.href, ready, elements, bodyText };
      });
      return [
        `url: ${data.url}`,
        `title: ${data.title}`,
        `ready: ${data.ready}`,
        'elements:',
        ...data.elements.map((line) => `  ${line}`),
        'text:',
        ...data.bodyText.split('\n').map((line) => `  ${line}`),
      ].join('\n');
    },
    async click(arg) {
      if (!arg) throw new Error('click needs a ref (e1) or selector');
      let selector = arg;
      const match = /^@?(e\d+)$/.exec(arg);
      if (match) selector = `[data-agent-ref="${match[1]}"]`;
      const locator = page.locator(selector).first();
      await locator.waitFor({ state: 'visible' });
      await locator.scrollIntoViewIfNeeded();
      const info = await locator.evaluate((el) => {
        const role = el.getAttribute('role') || el.tagName.toLowerCase();
        const name = (
          el.getAttribute('aria-label') ||
          el.innerText ||
          el.value ||
          el.getAttribute('placeholder') ||
          el.getAttribute('title') ||
          ''
        ).replace(/\s+/g, ' ').trim().slice(0, 80);
        return { role, name, ref: el.getAttribute('data-agent-ref') || '' };
      });
      const captionText = actionCaption('click', info.name || info.ref || arg);
      const box = await locator.boundingBox();
      if (!box) throw new Error(`no bounding box for ${arg}`);
      const tx = box.x + box.width / 2;
      const ty = box.y + box.height / 2;
      const start = await page.evaluate(() => {
        const c = document.getElementById('__agent_overlay')?.firstElementChild;
        const m = c ? /translate\(([-\d.]+)px, ([-\d.]+)px\)/.exec(c.style.transform) : null;
        return m ? { x: Number(m[1]), y: Number(m[2]) } : null;
      }) || { x: 640, y: 400 };
      const steps = 36;
      await page.evaluate((text) => {
        window.__agentOverlay?.setAction(text);
      }, captionText);
      for (let i = 1; i <= steps; i++) {
        const t = i / steps;
        const ease = t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) * (1 - t);
        await page.mouse.move(start.x + (tx - start.x) * ease, start.y + (ty - start.y) * ease);
        await page.waitForTimeout(22);
      }
      await page.mouse.move(tx, ty);
      await page.waitForTimeout(110);
      await page.mouse.down();
      await page.waitForTimeout(160);
      await page.mouse.up();
      await page.waitForTimeout(280);
      return `clicked ${arg}; caption "${captionText}"; moved mouse (${start.x.toFixed(0)},${start.y.toFixed(0)}) -> (${tx.toFixed(0)},${ty.toFixed(0)}) in ${steps} steps; click at (${tx.toFixed(0)},${ty.toFixed(0)})${lastDownload ? `; download "${lastDownload}"` : ''}`;
    },
    async clickAt(arg) {
      const tokens = String(arg || '').trim().split(/\s+/);
      const fyRaw = tokens.pop();
      const fxRaw = tokens.pop();
      const selector = tokens.join(' ');
      const fx = Number(fxRaw);
      const fy = Number(fyRaw);
      if (!selector || !Number.isFinite(fx) || !Number.isFinite(fy)) {
        throw new Error('clickAt needs a selector and fx fy fractions');
      }
      const locator = page.locator(selector).first();
      await locator.waitFor({ state: 'visible' });
      await locator.scrollIntoViewIfNeeded();
      const box = await locator.boundingBox();
      if (!box) throw new Error(`no bounding box for ${selector}`);
      const x = box.x + box.width * fx;
      const y = box.y + box.height * fy;
      await page.evaluate((text) => window.__agentOverlay?.setAction(text), actionCaption('click', selector));
      await page.mouse.move(x, y, { steps: 12 });
      await page.mouse.down();
      await page.waitForTimeout(120);
      await page.mouse.up();
      await page.waitForTimeout(280);
      return `clicked ${selector} at (${x.toFixed(0)},${y.toFixed(0)})`;
    },
    async hover(arg) {
      const tokens = String(arg || '').trim().split(/\s+/);
      const nums = [];
      while (tokens.length > 1 && nums.length < 2 && /^-?\d+(?:\.\d+)?$/.test(tokens[tokens.length - 1])) {
        nums.unshift(Number(tokens.pop()));
      }
      const selector = tokens.join(' ');
      if (!selector) throw new Error('hover needs a selector');
      const fx = nums[0] ?? 0.5;
      const fy = nums[1] ?? 0.5;
      if (!Number.isFinite(fx) || !Number.isFinite(fy)) throw new Error('hover fractions must be numbers');
      const locator = page.locator(selector).first();
      await locator.waitFor({ state: 'visible' });
      await locator.scrollIntoViewIfNeeded();
      const box = await locator.boundingBox();
      if (!box) throw new Error(`no bounding box for ${selector}`);
      const x = box.x + box.width * fx;
      const y = box.y + box.height * fy;
      await page.evaluate((text) => window.__agentOverlay?.setAction(text), actionCaption('hover', selector));
      await page.mouse.move(x, y, { steps: 12 });
      await page.waitForTimeout(280);
      return `hovered ${selector} at (${x.toFixed(0)},${y.toFixed(0)})`;
    },
    async type(arg) {
      const raw = String(arg || '').trim();
      const sep = raw.search(/\s/);
      if (sep < 1) throw new Error('type needs a selector and text');
      const selector = raw.slice(0, sep);
      const text = raw.slice(sep).trim();
      const locator = page.locator(selector).first();
      await locator.waitFor({ state: 'visible' });
      await locator.scrollIntoViewIfNeeded();
      await locator.click();
      await locator.fill(text);
      await page.evaluate((value) => window.__agentOverlay?.setAction(value), actionCaption('type', text));
      await page.waitForTimeout(240);
      return `typed "${text}" into ${selector}`;
    },
    async rclick(arg) {
      const tokens = String(arg || '').trim().split(/\s+/);
      const nums = [];
      while (tokens.length > 1 && nums.length < 2 && /^-?\d+(?:\.\d+)?$/.test(tokens[tokens.length - 1])) {
        nums.unshift(Number(tokens.pop()));
      }
      const selector = tokens.join(' ');
      if (!selector) throw new Error('rclick needs a selector');
      const fx = nums[0] ?? 0.5;
      const fy = nums[1] ?? 0.5;
      if (!Number.isFinite(fx) || !Number.isFinite(fy)) throw new Error('rclick fractions must be numbers');
      const locator = page.locator(selector).first();
      await locator.waitFor({ state: 'visible' });
      await locator.scrollIntoViewIfNeeded();
      const box = await locator.boundingBox();
      if (!box) throw new Error(`no bounding box for ${selector}`);
      const x = box.x + box.width * fx;
      const y = box.y + box.height * fy;
      await page.evaluate((text) => window.__agentOverlay?.setAction(text), actionCaption('right-click', selector));
      await page.mouse.move(x, y, { steps: 12 });
      await page.mouse.down({ button: 'right' });
      await page.waitForTimeout(100);
      await page.mouse.up({ button: 'right' });
      await page.waitForTimeout(320);
      return `right-clicked ${selector} at (${x.toFixed(0)},${y.toFixed(0)})`;
    },
    async wheel(arg) {
      const tokens = String(arg || '').trim().split(/\s+/);
      const isNum = (v) => /^-?\d+(?:\.\d+)?$/.test(v);
      let count = 1;
      if (tokens.length >= 4 && tokens.slice(-3).every(isNum)) count = Number(tokens.pop());
      const dy = Number(tokens.pop());
      const dx = Number(tokens.pop());
      const selector = tokens.join(' ');
      if (!selector || !Number.isFinite(dx) || !Number.isFinite(dy) || !Number.isInteger(count) || count < 1 || count > 100) {
        throw new Error('wheel needs selector dx dy [count 1..100]');
      }
      const locator = page.locator(selector).first();
      await locator.waitFor({ state: 'visible' });
      await locator.scrollIntoViewIfNeeded();
      const box = await locator.boundingBox();
      if (!box) throw new Error(`no bounding box for ${selector}`);
      const x = box.x + box.width / 2;
      const y = box.y + box.height / 2;
      await page.mouse.move(x, y);
      await page.evaluate((text) => window.__agentOverlay?.setAction(text), actionCaption('wheel', `${dx},${dy} x${count}`));
      for (let i = 0; i < count; i++) {
        await page.mouse.wheel(dx, dy);
        await page.waitForTimeout(120);
      }
      await page.waitForTimeout(240);
      return `wheeled ${selector} (${dx},${dy}) x${count}`;
    },
    async drag(arg) {
      const [selector, fx1Raw, fy1Raw, fx2Raw, fy2Raw, modifier] = String(arg || '').trim().split(/\s+/);
      const nums = [fx1Raw, fy1Raw, fx2Raw, fy2Raw].map(Number);
      if (!selector || nums.some((n) => !Number.isFinite(n))) {
        throw new Error('drag needs selector fx1 fy1 fx2 fy2 [modifier]');
      }
      const locator = page.locator(selector).first();
      await locator.waitFor({ state: 'visible' });
      await locator.scrollIntoViewIfNeeded();
      const box = await locator.boundingBox();
      if (!box) throw new Error(`no bounding box for ${selector}`);
      const [fx1, fy1, fx2, fy2] = nums;
      const x1 = box.x + box.width * fx1;
      const y1 = box.y + box.height * fy1;
      const x2 = box.x + box.width * fx2;
      const y2 = box.y + box.height * fy2;
      await page.evaluate((text) => window.__agentOverlay?.setAction(text), actionCaption('drag', selector));
      if (modifier) await page.keyboard.down(modifier);
      try {
        await page.mouse.move(x1, y1, { steps: 8 });
        await page.mouse.down();
        await page.waitForTimeout(80);
        await page.mouse.move(x2, y2, { steps: 20 });
        await page.waitForTimeout(120);
        await page.mouse.up();
      } finally {
        if (modifier) await page.keyboard.up(modifier);
      }
      await page.waitForTimeout(320);
      return `dragged ${selector} (${fx1},${fy1}) -> (${fx2},${fy2})${modifier ? ` with ${modifier}` : ''}`;
    },
    async goto(arg) {
      const target = String(arg || '').trim();
      if (!target) throw new Error('goto needs a url');
      await page.goto(target, { waitUntil: 'domcontentloaded' });
      await hideChrome(page);
      await page.evaluate((text) => window.__agentOverlay?.setSubtitle(text), startSubtitle(target)).catch(() => {});
      return `navigated to ${page.url()}`;
    },
    async reload() {
      await page.reload({ waitUntil: 'domcontentloaded' });
      await hideChrome(page);
      return `reloaded ${page.url()}`;
    },
    async press(arg) {
      if (!arg) throw new Error('press needs a key name');
      const captionText = actionCaption('press', arg);
      await page.evaluate((text) => {
        window.__agentOverlay?.setAction(text);
      }, captionText);
      await page.keyboard.press(arg);
      await page.waitForTimeout(180);
      return `pressed ${arg}; caption "${captionText}"`;
    },
    async highlight(arg) {
      let tokens = [];
      if (typeof arg === 'string') {
        const trimmed = arg.trim();
        if (trimmed.startsWith('[')) {
          try { const parsed = JSON.parse(trimmed); if (Array.isArray(parsed)) tokens = parsed.map(String); } catch { /* ignore malformed JSON */ }
        }
        if (!tokens.length) tokens = trimmed.split(/\s+/).filter(Boolean);
      } else if (Array.isArray(arg)) {
        tokens = arg.map(String);
      }
      if (!tokens.length) throw new Error('highlight needs a selector');
      let durationMs = 5200;
      if (tokens.length > 1 && /^\d+$/.test(tokens[tokens.length - 1])) {
        durationMs = Number(tokens.pop());
        if (!Number.isFinite(durationMs) || durationMs < 100 || durationMs > 60000) {
          throw new Error('highlight duration_ms must be 100..60000');
        }
      }
      const selector = tokens.shift();
      const label = tokens.join(' ').trim();
      const locator = page.locator(selector).first();
      await locator.waitFor({ state: 'visible' });
      await locator.scrollIntoViewIfNeeded();
      const box = await locator.boundingBox();
      if (!box) throw new Error(`no bounding box for ${selector}`);
      await page.evaluate(({ box, label, durationMs }) => {
        const pad = 6;
        const x = Math.max(0, box.x - pad);
        const y = Math.max(0, box.y - pad);
        const width = Math.min(window.innerWidth - x, box.width + pad * 2);
        const height = Math.min(window.innerHeight - y, box.height + pad * 2);
        window.__agentOverlay?.setHighlight({ x, y, width, height }, label, durationMs);
      }, { box, label, durationMs });
      return `highlighted ${selector} for ${durationMs}ms${label ? ` with label "${label}"` : ''}`;
    },
    async say(arg) {
      const text = String(arg || '').replace(/\s+/g, ' ').trim();
      if (!text) throw new Error('say needs subtitle text');
      await page.evaluate((value) => window.__agentOverlay?.setSubtitle(value), text);
      const time = Number(((Date.now() - videoStart) / 1000).toFixed(2));
      narration.push({ time, text });
      fs.writeFileSync(narrationPath, `${JSON.stringify(narration, null, 2)}\n`);
      return `said at ${time}s: "${text}"`;
    },
    async wait(arg) {
      const ms = Number(arg);
      if (!Number.isFinite(ms) || ms < 0 || ms > 60000) throw new Error('wait needs milliseconds 0..60000');
      await page.waitForTimeout(ms);
      return `waited ${ms}ms${lastDownload ? `; download "${lastDownload}"` : ''}`;
    },
    async stop() {
      await context.close();
      let src = null;
      try {
        src = await page.video().path();
      } catch { /* video unavailable */ }
      await browser.close();
      if (!src || !fs.existsSync(src)) throw new Error('video file was not produced');
      if (path.resolve(src) !== video) {
        fs.mkdirSync(path.dirname(video), { recursive: true });
        fs.copyFileSync(src, video);
        fs.unlinkSync(src);
      }
      return `stopped; video ${video}`;
    },
  };

  const server = http.createServer(async (req, res) => {
    try {
      if (req.method === 'GET' && req.url === '/health') {
        res.writeHead(200, { 'content-type': 'text/plain' });
        res.end('ok');
        return;
      }
      if (req.method !== 'POST' || req.url !== '/action') {
        res.writeHead(404, { 'content-type': 'text/plain' });
        res.end('not found');
        return;
      }
      let body = '';
      for await (const chunk of req) body += chunk;
      const { action, arg } = JSON.parse(body || '{}');
      if (!handlers[action]) throw new Error(`unknown action: ${action}`);
      const output = await handlers[action](arg);
      res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
      res.end(output);
      if (action === 'stop') {
        server.close();
        setTimeout(() => process.exit(0), 100);
      }
    } catch (err) {
      res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
      res.end(String(err && err.stack ? err.stack : err));
    }
  });
  server.listen(PORT, HOST);
}

const [cmd, ...args] = cliArgs;
try {
  if (cmd === 'serve') {
    await serve(args[0], args[1]);
  } else if (cmd === 'start') {
    await start(args[0], args[1]);
  } else if (cmd === 'highlight') {
    console.log(await post(cmd, JSON.stringify(args)));
  } else if (['snapshot', 'click', 'clickAt', 'goto', 'reload', 'press', 'say', 'wait', 'hover', 'type', 'rclick', 'wheel', 'drag', 'stop'].includes(cmd)) {
    console.log(await post(cmd, args.join(' ')));
  } else {
    console.error('usage: agent.mjs [--out-dir <dir>] start <url> <video> | snapshot | click <ref|selector> | clickAt <selector> <fx> <fy> | goto <url> | reload | press <key> | say <text> | highlight <selector> [label] [duration_ms] | hover <selector> [fx] [fy] | type <selector> <text> | rclick <selector> [fx] [fy] | wheel <selector> <dx> <dy> [count] | drag <selector> <fx1> <fy1> <fx2> <fy2> [modifier] | wait <ms> | stop');
    process.exit(1);
  }
} catch (err) {
  console.error(String(err && err.message ? err.message : err));
  process.exit(1);
}
