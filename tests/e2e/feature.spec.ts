import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test, expect, type Locator, type Page } from '@playwright/test';
import { LANE_GROUP_HEADER_HEIGHT, LANE_HEIGHT } from '../../src/swimlane/CanvasSwimlaneRenderer';
import { DOCK_HEIGHT_COLLAPSED, DOCK_HEIGHT_EXPANDED, DOCK_HEIGHT_MARQUEE_PREVIEW } from '../../src/ui/panelResize';
import { DEMO_RECENT_BASELINES } from '../../src/host/baselinesHost';
import { DEFAULT_HTML_EXPORT_TEMPLATE_URL, HTML_EXPORT_B64_PLACEHOLDER } from '../../src/export/stitchHtmlReport';

/** With fit = [minTime, maxTime], events fill the canvas; probe near the left first. */
const EVENT_X_FRACTIONS = [0.02, 0.05, 0.1, 0.15, 0.2, 0.35, 0.5, 0.65, 0.8];

type CanvasBox = { x: number; y: number; width: number; height: number };

type ScrollAlignmentFrame = {
  scrollTop: number;
  pairs: { id: string; delta: number | null }[];
};
type ScrollAlignmentProbe = { frames: ScrollAlignmentFrame[]; raf: number };

function xOffsets(box: CanvasBox, fractions: number[]): number[] {
  return fractions.map((f) => Math.min(Math.round(f * box.width), box.width - 4));
}

/** Resolve after two animation frames report the same non-zero height and no dock tween is active. */
async function waitForStableHeight(
  locator: Locator,
  timeoutMs = 10_000,
  requiredDockClass = 'pr-dock',
): Promise<number> {
  return locator.evaluate(
    (el, { timeoutMs: timeout, requiredDockClass: dockClass }) =>
      new Promise<number>((resolve, reject) => {
        let last = -1;
        let stable = 0;
        let finished = false;
        const timer = setTimeout(() => {
          finished = true;
          const dock = document.querySelector<HTMLElement>('[data-testid="dock"]');
          reject(
            new Error(
              `Height did not stabilize within ${timeout}ms (last=${last}, dockClass=${dock?.className || 'none'})`,
            ),
          );
        }, timeout);
        const tick = () => {
          if (finished) return;
          const h = (el as HTMLElement).getBoundingClientRect().height;
          if (h > 0 && Math.abs(h - last) < 0.5) stable += 1;
          else stable = 0;
          last = h;
          const dock = document.querySelector<HTMLElement>('[data-testid="dock"]');
          const hasRequiredDockClass = dock?.classList.contains(dockClass) ?? false;
          const settling =
            dock?.classList.contains('pr-dock-enter-active') ||
            dock?.classList.contains('pr-dock-enter-from') ||
            dock?.classList.contains('pr-dock-leave-active');
          if (stable >= 2 && hasRequiredDockClass && !settling) {
            finished = true;
            clearTimeout(timer);
            resolve(h);
          } else requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      }),
    { timeoutMs, requiredDockClass },
  );
}

async function expandGutterFolder(page: Page, id: string): Promise<void> {
  const btn = page.getByTestId(`gutter-folder-${id}`);
  await expect(btn).toBeVisible();
  if ((await btn.getAttribute('aria-expanded')) === 'false') {
    // Toggle without Playwright scrolling the gutter away from the top sample.
    await btn.evaluate((el) => (el as HTMLElement).click());
  }
}

type AutoscrollSnapshot = {
  scrollTop: number;
  rectTop: number;
  rectVisible: boolean;
  cardId: string | null;
  cardTop: number | null;
};

/** Resolve after scrollTop stays unchanged for 8 quiet frames above a minimum. */
async function waitForSettledScroll(
  locator: Locator,
  minTop: number,
  timeoutMs = 8000,
): Promise<number> {
  return locator.evaluate(
    (el, { min, timeout }) =>
      new Promise<number>((resolve, reject) => {
        const started = performance.now();
        const requiredStableFrames = 8;
        let last = (el as HTMLElement).scrollTop;
        let stable = 0;
        const tick = () => {
          const top = (el as HTMLElement).scrollTop;
          const scrolling = el.closest('.pr-swim-stack--lane-scrolling') !== null;
          stable = top > min && top === last && !scrolling ? stable + 1 : 0;
          last = top;
          if (stable >= requiredStableFrames) {
            resolve(top);
            return;
          }
          if (performance.now() - started > timeout) {
            reject(
              new Error(
                `lane-gutter scrollTop ${top} did not settle above ${min} (stable=${stable}, scrolling=${scrolling})`,
              ),
            );
            return;
          }
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      }),
    { min: minTop, timeout: timeoutMs },
  );
}

async function readMultiSelectCount(page: Page): Promise<number> {
  const count = page.getByTestId('multi-select-count');
  if ((await count.count()) === 0) return 0;
  const text = await count.first().textContent();
  const match = /\d+/.exec(text ?? '');
  return match ? Number(match[0]) : 0;
}

/**
 * Wait for post-commit dock growth and ensure-scroll to finish, then require gutter
 * scrollTop and selected count to stay quiet for several frames.
 */
async function waitForStableCommit(
  page: Page,
  stableFrames = 8,
  timeoutMs = 8000,
): Promise<{ scrollTop: number; count: number }> {
  return page.evaluate(
    ({ stableFrames: requiredFrames, timeoutMs: timeout }) =>
      new Promise<{ scrollTop: number; count: number }>((resolve, reject) => {
        const started = performance.now();
        // Dock grow wait (280ms) plus ensure-scroll tween (200ms).
        const postCommitWindowMs = 520;
        const read = () => {
          const gutter = document.querySelector<HTMLElement>('[data-testid="lane-gutter"]');
          const count = document.querySelector<HTMLElement>('[data-testid="multi-select-count"]');
          const dock = document.querySelector<HTMLElement>('[data-testid="dock"]');
          const match = /\d+/.exec(count?.textContent ?? '');
          return {
            scrollTop: gutter?.scrollTop ?? -1,
            count: match ? Number(match[0]) : 0,
            dockHeight: dock?.getBoundingClientRect().height ?? 0,
            liveDock: dock?.classList.contains('pr-dock--live') ?? false,
            laneScrolling: gutter?.closest('.pr-swim-stack--lane-scrolling') !== null,
          };
        };
        let previous = read();
        let unchanged = 0;
        const tick = () => {
          const current = read();
          const elapsed = performance.now() - started;
          const dockStable =
            current.dockHeight > 0 &&
            Math.abs(current.dockHeight - previous.dockHeight) < 0.5;
          const settled =
            elapsed >= postCommitWindowMs &&
            !current.liveDock &&
            !current.laneScrolling &&
            dockStable &&
            current.scrollTop === previous.scrollTop &&
            current.count === previous.count;
          unchanged = settled ? unchanged + 1 : 0;
          previous = current;
          if (unchanged >= requiredFrames) {
            resolve({ scrollTop: current.scrollTop, count: current.count });
            return;
          }
          if (elapsed > timeout) {
            reject(
              new Error(
                `Commit did not settle within ${timeout}ms (scrollTop=${current.scrollTop}, count=${current.count}, dockHeight=${current.dockHeight}, liveDock=${current.liveDock}, laneScrolling=${current.laneScrolling})`,
              ),
            );
            return;
          }
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      }),
    { stableFrames, timeoutMs },
  );
}

/** Sample gutter scroll, marquee anchor rect and a matched card strip from one frame. */
async function snapshotAutoscroll(page: Page, cardId: string | null): Promise<AutoscrollSnapshot> {
  return page.evaluate((wantedCardId) => {
    const gutter = document.querySelector<HTMLElement>('[data-testid="lane-gutter"]');
    const rect = document.querySelector<HTMLElement>('[data-testid="marquee-rect"]');
    const wrap = document.querySelector<HTMLElement>('[data-testid="swimlane"]');
    const wrapRect = wrap?.getBoundingClientRect() ?? null;
    let card: HTMLElement | null = null;
    if (wantedCardId) {
      card = document.querySelector<HTMLElement>(`[data-testid="${wantedCardId}"]`);
    } else if (wrap && wrapRect) {
      const strips = [...document.querySelectorAll<HTMLElement>('[data-testid^="card-strip-"]')];
      const mid = wrapRect.top + wrapRect.height / 2;
      card =
        strips
          .filter((el) => {
            const r = el.getBoundingClientRect();
            return r.bottom > wrapRect.top && r.top < wrapRect.bottom;
          })
          .sort(
            (a, b) =>
              Math.abs(a.getBoundingClientRect().top - mid) -
              Math.abs(b.getBoundingClientRect().top - mid),
          )[0] ?? null;
    }
    const rectBox = rect?.getBoundingClientRect() ?? null;
    const cardBox = card?.getBoundingClientRect() ?? null;
    const visibleWidth =
      rectBox && wrapRect
        ? Math.min(rectBox.right, wrapRect.right) - Math.max(rectBox.left, wrapRect.left)
        : 0;
    const visibleHeight =
      rectBox && wrapRect
        ? Math.min(rectBox.bottom, wrapRect.bottom) - Math.max(rectBox.top, wrapRect.top)
        : 0;
    return {
      scrollTop: gutter?.scrollTop ?? -1,
      rectTop: rectBox?.top ?? NaN,
      rectVisible: visibleWidth > 0 && visibleHeight > 0,
      cardId: card?.getAttribute('data-testid') ?? null,
      cardTop: cardBox?.top ?? null,
    };
  }, cardId);
}

/** Scrollable 统计分析 block overlays the canvas top (contentTopPad). */
async function overviewTopPad(page: Page): Promise<number> {
  const ov = page.getByTestId('overview-charts');
  if ((await ov.count()) === 0) return 0;
  const b = await ov.boundingBox();
  return b?.height ?? 0;
}


/**
 * Marquee over the deps fixture's first two ProfilerStep events (same lane).
 * Must reach ~step-2 start (~19% of the fit window); a short x-drag only hits one event
 * and demotes to DetailPanel instead of MultiSelectSummary.
 */
async function marqueeDepsMultiSelect(page: Page): Promise<{
  overlay: ReturnType<Page['getByTestId']>;
  box: CanvasBox;
  laneY: number;
}> {
  const overlay = page.getByTestId('swimlane-canvas');
  await expect(overlay).toBeVisible({ timeout: 15_000 });
  const box = (await overlay.boundingBox())!;
  const topPad = await overviewTopPad(page);
  const laneY = box.y + topPad + LANE_GROUP_HEADER_HEIGHT + LANE_HEIGHT / 2;
  const endX = box.x + Math.max(420, Math.round(box.width * 0.35));
  await page.mouse.move(box.x + 8, laneY);
  await page.mouse.down();
  await page.mouse.move(endX, laneY + LANE_HEIGHT, { steps: 12 });
  return { overlay, box, laneY };
}

async function waitForDepCurves(
  page: Page,
  gl: ReturnType<Page['getByTestId']>,
  timeoutMs: number,
): Promise<boolean> {
  // Any painted curves count. A gen-delta check missed the case where the prior
  // click's late paint landed after that wait expired (CI flake on PR-E2E-007):
  // curves were already > 0 but gen no longer moved on the next click.
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    // count() is instant — do not let getAttribute auto-wait eat the test budget
    // if the WebGL canvas briefly detaches during a layout pass.
    if ((await gl.count()) === 0) {
      await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => r())));
      continue;
    }
    const now = Number((await gl.getAttribute('data-dep-curves')) ?? 0);
    if (now > 0) return true;
    await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => r())));
  }
  return false;
}

async function probeSwimlane(
  page: Page,
  box: CanvasBox,
  opts: {
    action: 'move' | 'click';
    expectTestId: 'event-tooltip' | 'detail-panel';
    maxLanes?: number;
    xFractions?: number[];
    hitTimeoutMs?: number;
    predicate?: () => Promise<boolean>;
  },
): Promise<boolean> {
  const maxLanes = opts.maxLanes ?? 12;
  const fractions = opts.xFractions ?? EVENT_X_FRACTIONS;
  const hitTimeoutMs = opts.hitTimeoutMs ?? 400;
  const overlay = page.getByTestId('swimlane-canvas');
  const candidates = await overlay.evaluate((canvas, max) => {
    type Hooks = {
      hitTestCss: (x: number, y: number) => string | null;
      eventScreenRectCss: (
        id: string,
      ) => { x: number; y: number; w: number; h: number } | null;
    };
    const wrap = canvas.closest('[data-testid="swimlane"]') as HTMLElement & {
      __prSwimlaneTestHooks?: Hooks;
    };
    const hooks = wrap?.__prSwimlaneTestHooks;
    if (!hooks) return [] as { clientX: number; clientY: number }[];
    const w = wrap.clientWidth;
    const h = wrap.clientHeight;
    const origin = wrap.getBoundingClientRect();
    const seen = new Set<string>();
    const out: { clientX: number; clientY: number }[] = [];
    for (let y = 24; y < h - 8 && out.length < max; y += 14) {
      for (let x = 12; x < w - 8 && out.length < max; x += 36) {
        const id = hooks.hitTestCss(x, y);
        if (!id || seen.has(id)) continue;
        const rect = hooks.eventScreenRectCss(id);
        if (!rect || rect.w < 2 || rect.h < 2) continue;
        seen.add(id);
        out.push({
          clientX: origin.left + rect.x + rect.w / 2,
          clientY: origin.top + rect.y + rect.h / 2,
        });
      }
    }
    return out;
  }, 64);

  if (candidates.length > 0) {
    const target = page.getByTestId(opts.expectTestId);
    for (const hit of candidates) {
      if (opts.action === 'move') await page.mouse.move(hit.clientX, hit.clientY);
      else await page.mouse.click(hit.clientX, hit.clientY);
      const visible = await target
        .waitFor({ state: 'visible', timeout: hitTimeoutMs })
        .then(() => true)
        .catch(() => false);
      if (!visible) continue;
      if (opts.predicate && !(await opts.predicate())) continue;
      return true;
    }
    // Hook candidates can miss a predicate the old lane×fraction grid still hits.
  }

  const topPad = await overviewTopPad(page);
  for (let lane = 0; lane < maxLanes; lane++) {
    const y = box.y + topPad + LANE_GROUP_HEADER_HEIGHT + lane * LANE_HEIGHT + LANE_HEIGHT / 2;
    if (y > box.y + box.height - 2) break;
    for (const xOff of xOffsets(box, fractions)) {
      const x = box.x + xOff;
      if (opts.action === 'move') await page.mouse.move(x, y);
      else await page.mouse.click(x, y);
      const hit = await page
        .getByTestId(opts.expectTestId)
        .waitFor({ state: 'visible', timeout: hitTimeoutMs })
        .then(() => true)
        .catch(() => false);
      if (!hit) continue;
      if (opts.predicate && !(await opts.predicate())) continue;
      return true;
    }
  }
  return false;
}

/**
 * Click real events (via DEV hit-test hooks) until WebGL dependency curves paint.
 * Blind lane×x grids burned 40×11×800ms into the 120s test budget on misses.
 */
async function probeSwimlaneDepCurves(
  page: Page,
  gl: ReturnType<Page['getByTestId']>,
  _box: CanvasBox,
  opts?: { paintTimeoutMs?: number; maxCandidates?: number },
): Promise<boolean> {
  const paintTimeoutMs = opts?.paintTimeoutMs ?? 800;
  const maxCandidates = opts?.maxCandidates ?? 24;
  const overlay = page.getByTestId('swimlane-canvas');

  const candidates = await overlay.evaluate((canvas, max) => {
    type Hooks = {
      hitTestCss: (x: number, y: number) => string | null;
      eventScreenRectCss: (
        id: string,
      ) => { x: number; y: number; w: number; h: number } | null;
    };
    const wrap = canvas.closest('[data-testid="swimlane"]') as HTMLElement & {
      __prSwimlaneTestHooks?: Hooks;
    };
    const hooks = wrap.__prSwimlaneTestHooks;
    if (!hooks) return [] as { clientX: number; clientY: number }[];
    const w = wrap.clientWidth;
    const h = wrap.clientHeight;
    const origin = wrap.getBoundingClientRect();
    const seen = new Set<string>();
    const out: { clientX: number; clientY: number }[] = [];
    for (let y = 24; y < h - 8 && out.length < max; y += 14) {
      for (let x = 12; x < w - 8 && out.length < max; x += 36) {
        const id = hooks.hitTestCss(x, y);
        if (!id || seen.has(id)) continue;
        const rect = hooks.eventScreenRectCss(id);
        if (!rect || rect.w < 2 || rect.h < 2) continue;
        seen.add(id);
        out.push({
          clientX: origin.left + rect.x + rect.w / 2,
          clientY: origin.top + rect.y + rect.h / 2,
        });
      }
    }
    return out;
  }, maxCandidates);

  for (const hit of candidates) {
    await page.mouse.click(hit.clientX, hit.clientY);
    if (await waitForDepCurves(page, gl, paintTimeoutMs)) return true;
  }
  // Last click may still be painting after its per-click wait expired.
  return waitForDepCurves(page, gl, paintTimeoutMs);
}

/**
 * Feature e2e — playground loads data/sample.lite.rep into ProfilingReport by default.
 */

test.describe('PR-E2E feature paths', () => {
  test('PR-E2E-018: Source tab opens only when the fixture has real source data', async ({ page }) => {
    await page.goto('/?fixture=vector_muladd');
    await expect(page.getByTestId('profiling-report')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('tab-source')).toHaveCount(0);

    await page.goto('/');
    await expect(page.getByTestId('profiling-report')).toBeVisible({ timeout: 30_000 });
    const sourceTab = page.getByTestId('tab-source');
    await expect(sourceTab).toBeVisible({ timeout: 15_000 });
    await sourceTab.click();
    await expect(page.getByTestId('source-view')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('source-mock-badge')).toHaveCount(0);
    await page.getByTestId('tab-timeline').click();
    await expect(page.getByTestId('source-view')).toHaveCount(0);
  });

  test('PR-E2E-001: playground loads sample.lite.rep timeline (UX S1, interim DATA-31a)', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByTestId('playground-ready')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('profiling-report')).toBeVisible();
    await expect(page.getByTestId('swimlane').first()).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('swimlane-canvas')).toBeVisible();
    await expect(page.getByTestId('pipe-occupancy')).toBeVisible();
    await expect(page.getByTestId('stats-summary')).toBeVisible();
    await expect(page.locator('.pr-pipe-row').first()).toBeVisible();
    // sample.lite.rep embeds Sampling.json (CUBE/VECTOR) → overview tracks (DATA-39).
    await expect(page.getByTestId('overview-charts')).toBeVisible();
    await expect(page.locator('[data-testid="overview-charts"] [data-series-id="CUBE"]')).toBeVisible();
  });

  test('PR-E2E-017: playground Export downloads a stitched HTML report', async ({ page }) => {
    test.setTimeout(120_000);
    const templateRes = await page.request.get(DEFAULT_HTML_EXPORT_TEMPLATE_URL);
    expect(templateRes.ok(), `template HTTP ${templateRes.status()}`).toBe(true);
    const template = await templateRes.text();
    expect(template).toContain('<!-- __NPU_REP_EMBED_START__ -->');
    expect(template).toContain(HTML_EXPORT_B64_PLACEHOLDER);

    await page.goto('/?locale=en');
    await expect(page.getByTestId('playground-ready')).toBeVisible({ timeout: 30_000 });
    const exportBtn = page.getByTestId('export-html');
    await expect(exportBtn).toBeVisible({ timeout: 30_000 });

    const downloadPromise = page.waitForEvent('download', { timeout: 120_000 });
    await exportBtn.click();
    let download;
    try {
      download = await downloadPromise;
    } catch (cause) {
      const errText = await page.getByTestId('html-export-error').textContent().catch(() => null);
      throw new Error(errText || (cause instanceof Error ? cause.message : String(cause)));
    }
    expect(download.suggestedFilename()).toMatch(/\.html$/);
    const saved = await download.path();
    expect(saved).toBeTruthy();
    const html = readFileSync(saved!, 'utf8');
    expect(html).toContain('id="app"');
    expect(html).toMatch(/window\.__NPU_REP_B64__ = '[A-Za-z0-9+/]+=*'/);
    expect(html).not.toContain(`window.__NPU_REP_B64__ = '${HTML_EXPORT_B64_PLACEHOLDER}'`);
    expect(html).toContain("window.__NPU_REP_LOCALE__ = 'en'");
    expect(html).toMatch(/\blang="en"/);
  });

  test('PR-E2E-028: playground loads the product 160-byte npu-rep sample (in-browser parse)', async ({ page }) => {
    await page.goto('/?fixture=npu160');
    await expect(page.getByTestId('playground-ready')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('swimlane').first()).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('swimlane-canvas')).toBeVisible();
    await expect(page.getByTestId('pipe-occupancy')).toBeVisible();
    await expect(page.getByTestId('stats-summary')).toBeVisible();
    // No error: the 160-byte container parsed and adapted in-browser.
    await expect(page.getByTestId('load-error')).toHaveCount(0);
  });

  test('PR-E2E-002: hover shows tooltip (UX S3)', async ({ page }) => {
    await page.goto('/');
    const canvas = page.getByTestId('swimlane-canvas');
    await expect(canvas).toBeVisible({ timeout: 15_000 });
    const box = await canvas.boundingBox();
    expect(box).toBeTruthy();
    const tooltip = page.getByTestId('event-tooltip');
    expect(
      await probeSwimlane(page, box!, {
        action: 'move',
        expectTestId: 'event-tooltip',
        predicate: async () => {
          const name = tooltip.locator('.pr-tooltip__name');
          if ((await name.count()) === 0) return false;
          const text = (await name.textContent())?.trim() ?? '';
          if (!text || /^\d+ tasks?$/.test(text)) return false;
          const body = (await tooltip.textContent()) ?? '';
          return /Start:/.test(body) && /Duration:/.test(body) && /End:/.test(body);
        },
      }),
    ).toBe(true);
    await expect(tooltip).toBeVisible();
    const name = tooltip.locator('.pr-tooltip__name');
    await expect(name).toBeVisible();
    await expect(name).toHaveText(/\S/);
    await expect(name).not.toHaveText(/^\d+ tasks?$/);
    await expect(tooltip).toContainText(/Start:\s*[\d]/);
    await expect(tooltip).toContainText(/Duration:\s*[\d]/);
    await expect(tooltip).toContainText(/End:\s*[\d]/);
    await page.mouse.move(0, 0);
    await expect(tooltip).toHaveCount(0);
  });

  test('PR-E2E-003: click selects event (UX S3)', async ({ page }) => {
    await page.goto('/');
    const canvas = page.getByTestId('swimlane-canvas');
    await expect(canvas).toBeVisible({ timeout: 15_000 });
    const box = await canvas.boundingBox();
    expect(box).toBeTruthy();
    const panel = page.getByTestId('detail-panel');
    expect(
      await probeSwimlane(page, box!, {
        action: 'click',
        expectTestId: 'detail-panel',
        predicate: async () => {
          const name = panel.locator('.pr-detail-summary__name');
          if ((await name.count()) === 0) return false;
          const text = (await name.textContent())?.trim() ?? '';
          if (!text || /^\d+ tasks?$/.test(text)) return false;
          const labels = await panel.locator('.pr-detail-summary__label').allTextContents();
          return labels.includes('Start') && labels.includes('Duration') && labels.includes('End');
        },
      }),
    ).toBe(true);
    await expect(panel).toBeVisible();
    await expect(panel.locator('.pr-detail-summary__name')).toHaveText(/\S/);
    await expect(panel.locator('.pr-detail-summary__name')).not.toHaveText(/^\d+ tasks?$/);
    await expect(panel.locator('.pr-detail-summary__label')).toHaveText([
      'Start',
      'Duration',
      'End',
    ]);
    const numbers = panel.locator('.pr-detail-summary__number');
    await expect(numbers).toHaveCount(3);
    for (let i = 0; i < 3; i++) await expect(numbers.nth(i)).toHaveText(/\d/);

    // Let the dock finish resizing the canvas, then click a hit-tested empty point.
    await expect
      .poll(async () => (await page.getByTestId('dock').boundingBox())?.height ?? 0, {
        timeout: 3000,
      })
      .toBe(DOCK_HEIGHT_COLLAPSED);
    const empty = await canvas.evaluate((el) => {
      const wrap = el.closest('[data-testid="swimlane"]') as HTMLElement & {
        __prSwimlaneTestHooks?: { hitTestCss: (x: number, y: number) => string | null };
      };
      const hooks = wrap.__prSwimlaneTestHooks;
      if (!hooks) throw new Error('swimlane test hooks missing');
      const rect = el.getBoundingClientRect();
      // A click within 10px of an event edge snaps to that edge (`EVENT_EDGE_MAGNET_PX`),
      // and the magnet checks the full 22px lane row, not only the 18px event block.
      // Probe off-center Y too so a point in row padding cannot hide nearby edges.
      for (let y = rect.height - 8; y > 8; y -= 8) {
        for (let x = 16; x < rect.width - 12; x += 12) {
          const cx = rect.left + x;
          const cy = rect.top + y;
          if (document.elementFromPoint(cx, cy) !== el) continue;
          let clear = true;
          for (const dy of [-8, 0, 8]) {
            const py = y + dy;
            if (py < 0 || py > rect.height) continue;
            for (let off = -12; off <= 12; off += 1) {
              if (hooks.hitTestCss(x + off, py) != null) {
                clear = false;
                break;
              }
            }
            if (!clear) break;
          }
          if (clear) return { x: cx, y: cy };
        }
      }
      return null;
    });
    expect(empty, 'need an empty spot on the timeline canvas').toBeTruthy();
    await page.mouse.click(empty!.x, empty!.y);
    await expect(panel).toHaveCount(0);
  });

  test('PR-E2E-004: timeline zoom, pan and fit restore overview geometry (UX S2)', async ({
    page,
  }) => {
    await page.goto('/');
    await expect(page.getByTestId('report-toolbar')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('time-overview-window')).toBeVisible();
    await expect(page.getByTestId('swimlane-canvas')).toBeVisible();

    const windowBox = async () => {
      const b = await page.getByTestId('time-overview-window').boundingBox();
      expect(b).toBeTruthy();
      return b!;
    };

    const fitted = await windowBox();
    await page.getByTestId('zoom-in').click();
    await expect.poll(async () => (await windowBox()).width).toBeLessThan(fitted.width - 4);

    await page.getByTestId('zoom-to-fit').click();
    await expect
      .poll(
        async () => {
          const b = await windowBox();
          return (
            Math.abs(b.x - fitted.x) <= 1 &&
            Math.abs(b.y - fitted.y) <= 1 &&
            Math.abs(b.width - fitted.width) <= 1 &&
            Math.abs(b.height - fitted.height) <= 1
          );
        },
        { timeout: 5000 },
      )
      .toBe(true);

    // Zoom back in, then pan the visible range with a horizontal wheel over the timeline.
    await page.getByTestId('zoom-in').click();
    await expect.poll(async () => (await windowBox()).width).toBeLessThan(fitted.width - 4);
    const zoomedAgain = await windowBox();
    const canvasBox = await page.getByTestId('swimlane-canvas').boundingBox();
    expect(canvasBox).toBeTruthy();
    await page.mouse.move(
      canvasBox!.x + canvasBox!.width / 2,
      canvasBox!.y + canvasBox!.height / 2,
    );
    await page.mouse.wheel(120, 0);
    await expect
      .poll(async () => (await windowBox()).x, { timeout: 3000 })
      .toBeGreaterThan(zoomedAgain.x + 20);
  });

  test('PR-E2E-005: standalone Chrome Trace hides aside (PROC-3)', async ({ page }) => {
    await page.goto('/?fixture=ffn_dense');
    await expect(page.getByTestId('playground-ready')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('swimlane').first()).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('pipe-occupancy')).toHaveCount(0);
    await expect(page.getByTestId('stats-summary')).toHaveCount(0);
    // Trace-only still shows task/util gutter bars from events (no pipe CSV).
    await expect(page.getByTestId('lane-util').first()).toBeVisible();
  });

  test('PR-E2E-006: time overview and mouse cursor line (sketch parity)', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByTestId('time-overview')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('time-overview-window')).toBeVisible();
    await expect(page.getByTestId('time-overview-handle-left')).toBeVisible();
    const rightHandle = page.getByTestId('time-overview-handle-right');
    await expect(rightHandle).toBeVisible();
    const windowBeforeDrag = await page.getByTestId('time-overview-window').boundingBox();
    const handleBox = await rightHandle.boundingBox();
    expect(windowBeforeDrag).toBeTruthy();
    expect(handleBox).toBeTruthy();
    const handleX = handleBox!.x + handleBox!.width / 2 - 2;
    const handleY = handleBox!.y + handleBox!.height / 2;
    await page.mouse.move(handleX, handleY);
    await page.mouse.down();
    await page.mouse.move(handleX - 60, handleY, { steps: 6 });
    await page.mouse.up();
    await expect
      .poll(async () => {
        const b = await page.getByTestId('time-overview-window').boundingBox();
        return b ? windowBeforeDrag!.width - b.width : 0;
      })
      .toBeGreaterThan(10);
    const windowAfterDrag = await page.getByTestId('time-overview-window').boundingBox();
    expect(windowAfterDrag).toBeTruthy();
    expect(windowAfterDrag!.width).toBeLessThan(windowBeforeDrag!.width - 10);
    // No stale playhead before mouse move
    await expect(page.getByTestId('playhead')).toHaveCount(0);
    const canvas = page.getByTestId('swimlane-canvas');
    const box = await canvas.boundingBox();
    expect(box).toBeTruthy();
    const topPad = await overviewTopPad(page);
    await page.mouse.move(
      box!.x + 40,
      box!.y + topPad + LANE_GROUP_HEADER_HEIGHT + LANE_HEIGHT / 2,
    );
    await expect(page.getByTestId('cursor-line')).toBeVisible();
    await expect(page.getByTestId('cursor-label')).toBeVisible();
    await expect(page.getByTestId('cursor-label')).toHaveText(/^[\d][\d. ]*\s+(ms|µs|ns|s)$/);
  });

  test('PR-E2E-007: Chromium WebGL paints ffn_dense dependency curves', async ({ page }) => {
    test.setTimeout(120_000);
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto('/?fixture=ffn_dense&renderer=webgl');
    await expect(page.getByTestId('playground-ready')).toBeVisible({ timeout: 30_000 });
    const swim = page.getByTestId('swimlane').first();
    await expect(swim).toBeVisible({ timeout: 15_000 });
    await expect(swim).toHaveAttribute('data-renderer', 'webgl');

    const gl = page.getByTestId('swimlane-webgl');
    await expect(gl).toBeVisible();
    // render() writes these; wait so the first clicks are not racing attach.
    await expect(gl).toHaveAttribute('data-dep-curves', /\d+/);
    await expect(gl).toHaveAttribute('data-dep-graph-gen', /\d+/);
    await page.getByTestId('zoom-to-fit').click();
    await page.evaluate(
      () =>
        new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))),
    );

    const overlay = page.getByTestId('swimlane-canvas');
    const box = await overlay.boundingBox();
    expect(box).toBeTruthy();

    // Hit-test real events (not a blind grid) until a linked one paints curves.
    expect(
      await probeSwimlaneDepCurves(page, gl, box!, {
        maxCandidates: 32,
        paintTimeoutMs: 1_500,
      }),
    ).toBe(true);

    const gen = await gl.getAttribute('data-dep-graph-gen');
    expect(gen).toBeTruthy();
    await page.getByTestId('search-input').fill('matmul');
    await page.evaluate(
      () =>
        new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))),
    );
    await expect(gl).toHaveAttribute('data-dep-graph-gen', gen!);
    await expect(swim).toHaveAttribute('data-renderer', 'webgl');
    expect(pageErrors).toEqual([]);
  });

  test('PR-E2E-008: measure toggle activates and retints its masked design icon', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByTestId('playground-ready')).toBeVisible();
    await expect(page.getByTestId('swimlane').first()).toBeVisible({ timeout: 15_000 });
    const btn = page.getByTestId('toggle-measure');
    await expect(btn).toBeVisible({ timeout: 15_000 });
    await btn.click();
    await expect(btn).toHaveAttribute('aria-pressed', 'true');
    await expect(btn).toHaveClass(/pr-toolbar__icon-btn--on/);

    const icon = btn.locator('.pr-icon--measure');
    await expect(icon).toHaveCount(1);
    const paint = (): Promise<{ mask: string; box: string; tint: string }> =>
      icon.evaluate((el) => {
        const s = getComputedStyle(el);
        return {
          mask: s.maskImage === 'none' ? s.webkitMaskImage : s.maskImage,
          box: `${s.width} ${s.height}`,
          tint: s.backgroundColor,
        };
      });

    // Hover tints the button the same blue as the active state, so park the pointer
    // before sampling or both reads come back identical.
    const parked = async (): Promise<{ mask: string; box: string; tint: string }> => {
      await page.mouse.move(0, 0);
      return paint();
    };

    const on = await parked();
    expect(on.mask).toMatch(/^url\(/);
    expect(on.box).toBe('16px 16px');

    await btn.click();
    await expect(btn).toHaveAttribute('aria-pressed', 'false');
    const off = await parked();
    // One glyph tinted through currentColor is the whole point of masking: the
    // artwork must not change between states, only its colour.
    expect(off.mask).toBe(on.mask);
    expect(off.tint).not.toBe(on.tint);
  });

  test('PR-E2E-009: Relevent chips fill their track so curves start at the chip edge', async ({
    page,
  }) => {
    // The deps fixture pairs a short predecessor name with a long one — chips of
    // unequal length in one column is exactly when a content-sized chip falls short of
    // its connector. Wide viewport so neither name hits the truncation cap.
    await page.setViewportSize({ width: 1600, height: 900 });
    await page.goto('/?fixture=deps');
    await expect(page.getByTestId('playground-ready')).toBeVisible({ timeout: 30_000 });
    const overlay = page.getByTestId('swimlane-canvas');
    await expect(overlay).toBeVisible({ timeout: 15_000 });
    const box = await overlay.boundingBox();
    expect(box).toBeTruthy();

    // Select MOV_OUT: the one task with two predecessors and two successors.
    // Read the count via evaluate — locator.innerText() waits for visibility and can
    // burn the whole test timeout when the badge is in the DOM but not actionable yet
    // (dock animating / scrolled).
    const inCount = page.getByTestId('detail-relevant-incoming-count');
    expect(
      await probeSwimlane(page, box!, {
        action: 'click',
        expectTestId: 'detail-panel',
        maxLanes: 8,
        predicate: async () => {
          if ((await inCount.count()) === 0) return false;
          // textContent waits for attached (not visible). A short timeout turns a detached
          // race into TimeoutError → false so the probe keeps scanning (timeout: 0 means
          // wait forever in Playwright — do not use it here).
          try {
            const text = await inCount.textContent({ timeout: 1000 });
            return text != null && Number(text) >= 2;
          } catch {
            return false;
          }
        },
      }),
    ).toBe(true);

    // Every chip must span its whole track. Comparing chip-to-curve distance is not
    // enough: when all the names happen to be the same length the gap is zero either
    // way, and the assertion passes on a broken layout.
    const fill = await page.evaluate(() => {
      const cols = [...document.querySelectorAll('.pr-detail-relevant__side .pr-detail-relevant__column')];
      return cols.flatMap((col) => {
        const track = col.getBoundingClientRect().width;
        return [...col.querySelectorAll('.pr-detail-relevant__chip')].map(
          (chip) => track - chip.getBoundingClientRect().width,
        );
      });
    });

    expect(fill.length).toBeGreaterThanOrEqual(4);
    for (const short of fill) expect(Math.abs(short)).toBeLessThan(1);
  });

  test('PR-E2E-010: expanding the dock grows its columns with it', async ({ page }) => {
    // The body was content-sized, so it kept its ~212px whatever height the dock had:
    // the identity card stopped short and the rest was dead space. Only a real layout
    // engine sees this — jsdom reports zero-height boxes.
    await page.setViewportSize({ width: 1600, height: 900 });
    await page.goto('/?fixture=deps');
    await expect(page.getByTestId('playground-ready')).toBeVisible({ timeout: 30_000 });
    const overlay = page.getByTestId('swimlane-canvas');
    await expect(overlay).toBeVisible({ timeout: 15_000 });
    const box = (await overlay.boundingBox())!;
    const topPad = await overviewTopPad(page);

    await page.mouse.click(
      box.x + 106,
      box.y + topPad + LANE_GROUP_HEADER_HEIGHT + LANE_HEIGHT / 2,
    );
    const panel = page.getByTestId('detail-panel');
    await expect(panel).toBeVisible();

    const heights = async () =>
      page.evaluate(() =>
        ['.pr-dock', '.pr-detail-panel__body', '.pr-detail-summary'].map(
          (sel) => document.querySelector(sel)!.getBoundingClientRect().height,
        ),
      );
    // The dock animates in, so a baseline taken on `toBeVisible` catches it mid-slide.
    const settledAt = (h: number) =>
      expect.poll(async () => (await heights())[0], { timeout: 2000 }).toBe(h);
    await settledAt(DOCK_HEIGHT_COLLAPSED);
    const [dock0, body0] = await heights();

    await page.getByTestId('detail-panel-expander').click();
    await settledAt(DOCK_HEIGHT_EXPANDED);

    const [dock1, body1, card1] = await heights();
    expect(dock1).toBeGreaterThan(dock0 + 100);
    // The body has to follow the dock, and the card has to fill the body.
    expect(body1).toBeGreaterThan(body0 + 100);
    expect(dock1 - body1).toBeCloseTo(dock0 - body0, 0);
    expect(card1).toBeGreaterThan(body1 - 40);
  });

  test('PR-E2E-011: drag marquees real events into the multi-select dock', async ({
    page,
  }) => {
    // Real pointer + layout: jsdom fakes both, so only Chromium proves the rect the user
    // drags matches the blocks the renderer actually painted.
    await page.setViewportSize({ width: 1600, height: 900 });
    await page.goto('/?fixture=deps');
    await expect(page.getByTestId('playground-ready')).toBeVisible({ timeout: 30_000 });
    await marqueeDepsMultiSelect(page);
    // Mid-drag the rect must be visible; the tooltip must not.
    await expect(page.getByTestId('marquee-rect')).toBeVisible();
    await expect(page.getByTestId('event-tooltip')).toHaveCount(0);
    // Live dock follows coverage before commit (≥2 events → summary). The table stays
    // mounted while the marquee is still growing (it is dimmed and recalculated on
    // settle/commit — that transient state is unit-tested with fake timers, not e2e).
    // Height is slack-based preview toward the session target (PR-ROOT-020) — floor
    // fits the count header only; with room below lanes it may reach collapsed.
    await expect(page.getByTestId('dock')).toBeVisible();
    await expect(page.getByTestId('multi-select-summary')).toBeVisible();
    await expect(page.locator('.pr-multi-select__table')).toHaveCount(1);
    const midDragDockH = (await page.getByTestId('dock').boundingBox())!.height;
    expect(midDragDockH).toBeGreaterThanOrEqual(DOCK_HEIGHT_MARQUEE_PREVIEW);
    expect(midDragDockH).toBeLessThanOrEqual(DOCK_HEIGHT_EXPANDED);

    // Δt chrome tracks the live rect (measure parity), with measure mode off.
    await expect(page.getByTestId('measure-arrow')).toBeVisible();
    await page.mouse.up();

    const dock = page.getByTestId('multi-select-summary');
    await expect(dock).toBeVisible();
    // Committed: the table is recalculated and no longer dimmed; dock grows to session height.
    await expect(page.locator('.pr-multi-select__table--dimmed')).toHaveCount(0);
    await expect
      .poll(async () => (await page.getByTestId('dock').boundingBox())?.height ?? 0)
      .toBeGreaterThanOrEqual(midDragDockH);
    await expect
      .poll(async () => (await page.getByTestId('dock').boundingBox())?.height ?? 0)
      .toBeGreaterThan(200);

    await expect(page.getByTestId('marquee-rect')).toHaveCount(0);
    // Δt is cleared on commit; only the live drag showed the measure chrome.
    await expect(page.getByTestId('measure-arrow')).toHaveCount(0);
    // The shared dock shell shows multi-select content; single-select DetailPanel is hidden.
    await expect(page.getByTestId('detail-panel')).toHaveCount(0);

    const tabText = await page.getByTestId('multi-select-tab').textContent();
    const selected = Number(/Slices \((\d+)\)/.exec(tabText ?? '')?.[1]);
    expect(selected).toBeGreaterThan(0);
    const rows = page.locator('[data-testid^="multi-select-row-"]');
    const count = await rows.count();
    expect(count).toBeGreaterThan(0);
    expect(count).toBeLessThanOrEqual(selected);

    // Table-cell `height` is a CSS minimum; the metric chip must still fit 29px
    // or the ranked-window scrollTop / ROW_HEIGHT_PX math drifts.
    const rowHeight = await rows.first().evaluate((el) => el.getBoundingClientRect().height);
    expect(rowHeight).toBe(29);

    // Bars are laid out by the real engine: the longest row fills its track.
    const widths = await page.evaluate(() =>
      [...document.querySelectorAll('.pr-multi-select__bar-fill')].map((el) => {
        const fill = el.getBoundingClientRect().width;
        const track = el.parentElement!.getBoundingClientRect().width;
        return track > 0 ? fill / track : -1;
      }),
    );
    expect(widths.length).toBeGreaterThan(0);
    expect(Math.max(...widths)).toBeCloseTo(1, 1);
    for (const w of widths) expect(w).toBeGreaterThanOrEqual(0);

    // Name click hands off to single-select.
    await page.locator('.pr-multi-select__name').first().click();
    await expect(page.getByTestId('detail-panel')).toBeVisible();
    await expect(dock).toHaveCount(0);
  });

  test('PR-E2E-013: closing the dock frees the swimlane while the dock slides away', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1600, height: 900 });
    await page.goto('/?fixture=deps');
    await expect(page.getByTestId('playground-ready')).toBeVisible({ timeout: 30_000 });
    const { overlay } = await marqueeDepsMultiSelect(page);
    await page.mouse.up();
    await expect(page.getByTestId('multi-select-summary')).toBeVisible();

    const wrapBeforeLeave = await overlay.evaluate((canvas) =>
      (canvas.closest('[data-testid="swimlane"]') as HTMLElement).clientHeight,
    );
    await page.getByTestId('multi-select-close').click();

    // Vue's leave element is still mounted, but it must no longer reserve the
    // dock's flex slot; otherwise the root background is exposed as a blank box.
    const dock = page.getByTestId('dock');
    await expect(dock).toHaveCSS('position', 'absolute');
    await expect
      .poll(() =>
        overlay.evaluate((canvas) =>
          (canvas.closest('[data-testid="swimlane"]') as HTMLElement).clientHeight,
        ),
      )
      .toBeGreaterThan(wrapBeforeLeave + 100);
    await expect(dock).toHaveCount(0);
    await expect(overlay).toBeVisible();
  });

  test('PR-E2E-014: dock enter grows layout height with the timeline (no black-hole slot)', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1600, height: 900 });
    await page.goto('/?fixture=deps');
    await expect(page.getByTestId('playground-ready')).toBeVisible({ timeout: 30_000 });
    const overlay = page.getByTestId('swimlane-canvas');
    await expect(overlay).toBeVisible({ timeout: 15_000 });
    const box = (await overlay.boundingBox())!;
    const topPad = await overviewTopPad(page);

    // Beat scoped `.pr-dock-enter-active[data-v-*]` so the mid-flight sample is reliable.
    await page.addStyleTag({
      content: `
        [data-testid="dock"].pr-dock-enter-active {
          transition: height 2000ms linear !important, opacity 2000ms linear !important;
        }
      `,
    });

    const swimBefore = await overlay.evaluate(
      (canvas) => (canvas.closest('[data-testid="swimlane"]') as HTMLElement).clientHeight,
    );

    // Capture climbing frames before the click so we cannot miss the mid window.
    await page.evaluate(() => {
      (window as unknown as { __dockEnterSamples: Array<{ dockH: number; swimH: number }> })
        .__dockEnterSamples = [];
      const tick = () => {
        const d = document.querySelector('[data-testid="dock"]') as HTMLElement | null;
        const s = document.querySelector('[data-testid="swimlane"]') as HTMLElement | null;
        if (d && s) {
          (
            window as unknown as { __dockEnterSamples: Array<{ dockH: number; swimH: number }> }
          ).__dockEnterSamples.push({
            dockH: d.getBoundingClientRect().height,
            swimH: s.clientHeight,
          });
        }
        (
          window as unknown as { __dockEnterRaf?: number }
        ).__dockEnterRaf = requestAnimationFrame(tick);
      };
      (
        window as unknown as { __dockEnterRaf?: number }
      ).__dockEnterRaf = requestAnimationFrame(tick);
    });

    await page.mouse.click(
      box.x + 106,
      box.y + topPad + LANE_GROUP_HEADER_HEIGHT + LANE_HEIGHT / 2,
    );
    const dock = page.getByTestId('dock');
    await expect(dock).toBeVisible();

    let mid: { dockH: number; swimH: number } | null = null;
    await expect
      .poll(
        async () => {
          const samples = await page.evaluate(() => {
            return (
              (
                window as unknown as {
                  __dockEnterSamples?: Array<{ dockH: number; swimH: number }>;
                }
              ).__dockEnterSamples ?? []
            );
          });
          mid =
            samples.find((s) => s.dockH > 8 && s.dockH < DOCK_HEIGHT_COLLAPSED * 0.6) ?? null;
          return mid != null;
        },
        { timeout: 2500 },
      )
      .toBe(true);
    expect(mid).not.toBeNull();

    await page.evaluate(() => {
      const w = window as unknown as { __dockEnterRaf?: number };
      if (w.__dockEnterRaf) cancelAnimationFrame(w.__dockEnterRaf);
    });

    // Catch the regression: full-height reserved slot + translateY left swim shrunk by
    // ~DOCK_HEIGHT while dock layout height was already final. Mid-enter must couple them.
    expect(mid!.dockH).toBeLessThan(DOCK_HEIGHT_COLLAPSED * 0.6);
    expect(swimBefore - mid!.swimH).toBeLessThan(DOCK_HEIGHT_COLLAPSED * 0.6 + 40);
    // Layout shrink tracks the dock's current layout height (not a pre-claimed full slot).
    expect(Math.abs(swimBefore - mid!.swimH - mid!.dockH)).toBeLessThan(48);

    await expect
      .poll(async () => (await dock.boundingBox())?.height ?? 0, { timeout: 5000 })
      .toBe(DOCK_HEIGHT_COLLAPSED);
  });

  test('PR-E2E-012: Escape cancels a marquee mid-drag and clears a committed one', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1600, height: 900 });
    await page.goto('/?fixture=deps');
    await expect(page.getByTestId('playground-ready')).toBeVisible({ timeout: 30_000 });
    const overlay = page.getByTestId('swimlane-canvas');
    await expect(overlay).toBeVisible({ timeout: 15_000 });
    const box = (await overlay.boundingBox())!;
    const topPad = await overviewTopPad(page);
    const laneY = box.y + topPad + LANE_GROUP_HEADER_HEIGHT + LANE_HEIGHT / 2;

    // Seed a single selection so Escape mid-drag must restore DetailPanel.
    await page.mouse.click(box.x + 40, laneY);
    await expect(page.getByTestId('detail-panel')).toBeVisible();

    // Cancelled mid-drag: live summary appears, Escape restores prior DetailPanel.
    await marqueeDepsMultiSelect(page);
    await expect(page.getByTestId('multi-select-summary')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('marquee-rect')).toHaveCount(0);
    await page.mouse.up();
    await expect(page.getByTestId('multi-select-summary')).toHaveCount(0);
    await expect(page.getByTestId('detail-panel')).toBeVisible();
    await expect(page.getByTestId('measure-arrow')).toHaveCount(0);

    // Committed, then cleared by Escape — the axis Δt goes with it.
    await marqueeDepsMultiSelect(page);
    await page.mouse.up();
    await expect(page.getByTestId('multi-select-summary')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('multi-select-summary')).toHaveCount(0);
    await expect(page.getByTestId('detail-panel')).toHaveCount(0);
    await expect(page.getByTestId('measure-arrow')).toHaveCount(0);
  });

  test('PR-E2E-015: wheel scroll keeps gutter and card headers locked', async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 1600, height: 1000 });
    await page.goto('/?fixture=stress&scale=large');
    await expect(page.getByTestId('playground-ready')).toBeVisible({ timeout: 60_000 });
    await expect(page.getByTestId('swimlane-canvas')).toBeVisible({ timeout: 30_000 });
    // Expand enough sampled lanes for vertical scroll room.
    for (const id of [
      'card0/Core0/Vec0',
      'card0/Core1',
      'card0/Core1/Cube',
      'card0/Core1/Vec0',
      'card0/Core2',
      'card0/Core2/Cube',
      'card0/Core2/Vec0',
    ]) {
      await expandGutterFolder(page, id);
    }
    for (const id of [
      'card0/Core0/Vec0/MTE3',
      'card0/Core1/Cube/MTE3',
      'card0/Core1/Vec0/MTE3',
      'card0/Core2/Cube/MTE3',
      'card0/Core2/Vec0/MTE3',
    ]) {
      await expect(page.getByTestId(`gutter-lane-${id}`)).toBeVisible();
    }
    const overlay = page.getByTestId('swimlane-canvas');
    const gutter = page.getByTestId('lane-gutter');
    await expect
      .poll(async () => {
        return gutter.evaluate((el) => el.scrollHeight - el.clientHeight);
      }, { timeout: 20_000 })
      .toBeGreaterThan(200);

    const box = (await overlay.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + 200);
    await page.evaluate(() => {
      const gutter = document.querySelector<HTMLElement>('[data-testid="lane-gutter"]');
      if (!gutter) throw new Error('lane-gutter missing');
      const probe: ScrollAlignmentProbe = { frames: [], raf: 0 };
      const target = window as Window & { __prScrollAlignmentProbe?: ScrollAlignmentProbe };
      target.__prScrollAlignmentProbe = probe;
      let lastTop = gutter.scrollTop;
      const tick = () => {
        const top = gutter.scrollTop;
        if (top !== lastTop) {
          lastTop = top;
          // Card strips bake the scroll offset into `top` (no container transform).
          const pairs: ScrollAlignmentFrame['pairs'] = [
            ...document.querySelectorAll<HTMLElement>('[data-testid^="card-strip-"]'),
          ].map((strip) => {
            const id = strip.getAttribute('data-testid')!.replace('card-strip-', '');
            const group = document.querySelector<HTMLElement>(`[data-testid="gutter-group-${id}"]`);
            return {
              id,
              delta: group
                ? Math.round(strip.getBoundingClientRect().top - group.getBoundingClientRect().top)
                : null,
            };
          });
          probe.frames.push({ scrollTop: top, pairs });
        }
        probe.raf = requestAnimationFrame(tick);
      };
      probe.raf = requestAnimationFrame(tick);
    });
    // Stay within the card strip overscan so every mounted strip has a gutter pair.
    for (let i = 0; i < 4; i++) await page.mouse.wheel(0, 80);
    const settledTop = await waitForSettledScroll(gutter, 100);
    expect(settledTop).toBeGreaterThan(100);
    const frames = await page.evaluate(() => {
      const target = window as Window & { __prScrollAlignmentProbe?: ScrollAlignmentProbe };
      const probe = target.__prScrollAlignmentProbe;
      if (!probe) return [];
      cancelAnimationFrame(probe.raf);
      delete target.__prScrollAlignmentProbe;
      return probe.frames;
    });
    expect(frames.length, 'wheel scroll moved at least one frame').toBeGreaterThan(0);
    expect(frames[frames.length - 1]!.scrollTop).toBe(settledTop);
    for (const frame of frames) {
      expect(frame.pairs.length, `frame at ${frame.scrollTop}`).toBeGreaterThan(0);
      for (const pair of frame.pairs) {
        expect(pair.delta, `${pair.id} at ${frame.scrollTop}`).not.toBeNull();
        expect(Math.abs(pair.delta!), `${pair.id} at ${frame.scrollTop}`).toBeLessThanOrEqual(1);
      }
    }
  });

  test('PR-E2E-016: marquee edge autoscroll moves the timeline while the rect stays live', async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 1600, height: 1000 });
    await page.goto('/?fixture=stress&scale=large');
    await expect(page.getByTestId('playground-ready')).toBeVisible({ timeout: 60_000 });
    await expect(page.getByTestId('swimlane-canvas')).toBeVisible({ timeout: 30_000 });
    // The full fixture auto-opens the 480px aside, shrinking the canvas. Close it
    // and zoom in so the marquee covers few events and does not stall the main thread.
    await page.getByTestId('stats-aside-close').click();
    await expect(page.getByTestId('stats-aside')).toHaveCount(0);
    await page.getByTestId('zoom-slider').fill('40');
    for (const id of [
      'card0/Core0/Vec0',
      'card0/Core1',
      'card0/Core1/Cube',
      'card0/Core1/Vec0',
      'card0/Core2',
      'card0/Core2/Cube',
    ]) {
      await expandGutterFolder(page, id);
    }
    for (const id of [
      'card0/Core0/Vec0/MTE3',
      'card0/Core1/Cube/MTE3',
      'card0/Core1/Vec0/MTE3',
      'card0/Core2/Cube/MTE3',
    ]) {
      await expect(page.getByTestId(`gutter-lane-${id}`)).toBeVisible();
    }
    const gutter = page.getByTestId('lane-gutter');
    await expect
      .poll(async () => gutter.evaluate((el) => el.scrollHeight - el.clientHeight), {
        timeout: 20_000,
      })
      .toBeGreaterThan(200);

    const wrap = page.getByTestId('swimlane');
    let box = (await wrap.boundingBox())!;
    const startY = box.y + box.height / 2;
    await page.mouse.move(box.x + 40, startY);
    await page.mouse.down();
    // Cross the 4px gate in the interior (outside the 40px edge bands).
    await page.mouse.move(box.x + 120, startY + 20, { steps: 6 });
    await expect(page.getByTestId('marquee-rect')).toBeVisible();
    // Extend into the bottom band first so the preview dock mounts.
    await page.mouse.move(box.x + 120, box.y + box.height - 8, { steps: 4 });
    await expect(page.getByTestId('dock')).toBeVisible({ timeout: 15_000 });
    // Dock preview can shrink the wrap and suspend edge autoscroll until the
    // pointer leaves the band (PR-CANVAS-109). Wait for the resize to settle,
    // move to the interior once to clear suspension, then re-enter the band.
    await waitForStableHeight(wrap, 15_000, 'pr-dock--live');
    box = (await wrap.boundingBox())!;
    await page.mouse.move(box.x + 140, box.y + box.height / 2, { steps: 4 });
    // The first band entry autoscrolls past the few card headers in this fixture.
    // Return to the top while interior so the before-sample has a card strip to pair.
    await page.mouse.wheel(0, -1000);
    await expect
      .poll(async () => gutter.evaluate((el) => el.scrollTop), { timeout: 5000 })
      .toBe(0);
    // Enter the bottom edge band, then sample before/after while the pointer stays
    // below the anchor so the rect top is always the content-anchored edge.
    await page.mouse.move(box.x + 140, box.y + box.height - 8, { steps: 4 });
    const before = await snapshotAutoscroll(page, null);
    expect(before.cardId, 'visible card strip before autoscroll').not.toBeNull();
    expect(before.rectVisible, 'marquee rect visible before autoscroll').toBe(true);
    const selectedBeforeScroll = await readMultiSelectCount(page);
    await page.waitForFunction(
      (top) =>
        (document.querySelector<HTMLElement>('[data-testid="lane-gutter"]')?.scrollTop ?? 0) > top,
      before.scrollTop,
      { timeout: 8000 },
    );
    await expect
      .poll(() => readMultiSelectCount(page), { timeout: 8000 })
      .toBeGreaterThan(selectedBeforeScroll);
    const selectedDuringAutoscroll = await readMultiSelectCount(page);
    expect(selectedDuringAutoscroll).toBeGreaterThan(selectedBeforeScroll);
    const after = await snapshotAutoscroll(page, before.cardId);
    await expect(page.getByTestId('marquee-rect')).toBeVisible();
    expect(after.rectVisible).toBe(true);
    expect(after.cardId).toBe(before.cardId);
    const scrollDelta = after.scrollTop - before.scrollTop;
    expect(after.scrollTop).toBeGreaterThan(before.scrollTop);
    expect(scrollDelta).toBeGreaterThan(0);
    const rectDelta = before.rectTop - after.rectTop;
    const cardDelta = before.cardTop! - after.cardTop!;
    expect(rectDelta).toBeGreaterThan(0);
    expect(Math.abs(rectDelta - scrollDelta)).toBeLessThanOrEqual(1);
    expect(cardDelta).toBeGreaterThan(0);
    expect(Math.abs(cardDelta - scrollDelta)).toBeLessThanOrEqual(1);
    // Leave the edge band inside the canvas, widen the settled preview, and read its
    // real row ids before release. Pointerup then commits exactly that preview.
    await page.mouse.move(box.x + 200, box.y + box.height - 42, { steps: 4 });
    const summaryTable = page.locator('.pr-multi-select__table');
    await expect(summaryTable).not.toHaveClass(/pr-multi-select__table--dimmed/, {
      timeout: 5000,
    });
    await expect(page.getByTestId('multi-select-summary')).toBeVisible({ timeout: 15_000 });
    const previewCount = await readMultiSelectCount(page);
    expect(previewCount).toBeGreaterThan(1);
    const rowPrefix = 'multi-select-row-';
    const readRowIds = () =>
      page
        .locator(`[data-testid^="${rowPrefix}"]`)
        .evaluateAll(
          (els, prefix) =>
            els.map((el) => el.getAttribute('data-testid')!.slice(prefix.length)).sort(),
          rowPrefix,
        );
    const previewRowIds = await readRowIds();
    expect(previewRowIds).toHaveLength(previewCount);
    await page.mouse.up();
    await expect(page.getByTestId('marquee-rect')).toHaveCount(0);
    const committed = await waitForStableCommit(page);
    expect(committed.count).toBe(previewCount);
    expect(committed.scrollTop).toBeGreaterThan(before.scrollTop);
    await expect(page.getByTestId('multi-select-summary')).toBeVisible({ timeout: 15_000 });
    await expect(summaryTable).not.toHaveClass(/pr-multi-select__table--inert/);
    const rows = page.locator(`[data-testid^="${rowPrefix}"]`);
    await expect(rows.first()).toBeVisible();
    expect(await rows.count()).toBe(committed.count);
    expect(await readRowIds()).toEqual(previewRowIds);
    expect(await readMultiSelectCount(page)).toBe(committed.count);
  });
});

type SummaryProbe = {
  /** Used grid tracks — 2 for the sketch 2×2, 1 once the well drops under the documented 430px. */
  cols: number;
  /** Content box of the scroll body: the container the summary grid queries. */
  well: number;
  /** Card label / duration secondary text wider than its own box (the old paint-outside-tile bug). */
  overflowing: string[];
  /** Column labels cut by their own box — `text-overflow: ellipsis` paints the cue. Fine when tipped. */
  ellipsized: string[];
  /** Column labels hard-clipped by an ancestor instead — no cue, the pre-fix bug shape. Never allowed. */
  ancestorClipped: string[];
  /** Column labels cut with no tooltip text — a silent crop, never allowed. */
  cropped: string[];
  /** Column labels with no tooltip text at all, cut or not — the spec's floor is unconditional. */
  untitled: string[];
};

/**
 * Geometry-only probe: jsdom cannot measure wrapping or ellipsis, so this reads real layout boxes
 * from the mounted aside.
 */
async function probeSummary(page: Page): Promise<SummaryProbe> {
  return page.evaluate(() => {
    const summary = document.querySelector('[data-testid="stats-summary"]');
    if (!summary) throw new Error('stats-summary not mounted');
    const body = document.querySelector('.pr-aside__body');
    const textOf = (el: Element) => (el.textContent ?? '').trim();
    const overflows = (el: Element) => el.scrollWidth > el.clientWidth + 1;
    /** Text run width, independent of the box that happens to be clipping it. */
    const textRun = (el: Element) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return range.getBoundingClientRect().width;
    };

    const overflowing: string[] = [];
    summary.querySelectorAll('.pr-card__label, .pr-card__sub').forEach((el) => {
      if (overflows(el)) overflowing.push(textOf(el));
    });

    const ellipsized: string[] = [];
    const ancestorClipped: string[] = [];
    const cropped: string[] = [];
    const untitled: string[] = [];
    summary.querySelectorAll('.pr-bw-col').forEach((col) => {
      col.querySelectorAll('.pr-bw-col__side').forEach((el) => {
        // The label opens the shared card tooltip (PR-STATS-041); `data-tip` is its full text.
        const tip = el.getAttribute('data-tip');
        if (!tip) untitled.push(textOf(el));
        if (overflows(el)) {
          // The span is its own clipping box, so the browser paints the ellipsis: a visible cue.
          (tip ? ellipsized : cropped).push(textOf(el));
        } else if (textRun(el) > col.clientWidth + 1) {
          // Fits its own box but not the column: an ancestor `overflow: hidden` hard-cuts it with
          // no ellipsis and no cue — the exact shape this PR removed.
          ancestorClipped.push(textOf(el));
          if (!tip) cropped.push(textOf(el));
        }
      });
    });

    return {
      cols: getComputedStyle(summary).gridTemplateColumns.split(' ').filter(Boolean).length,
      well: body?.clientWidth ?? 0,
      overflowing,
      ellipsized,
      ancestorClipped,
      cropped,
      untitled,
    };
  });
}

/** PR-STATS-036's documented collapse threshold (content well, px). */
const SUMMARY_COLLAPSE_MAX_WELL = 430;

test.describe('PR-STATS-036 summary tiles at resized widths', () => {
  // `en` has the longest column label ("Parallel utilization"); zh-CN is the default shell.
  for (const [locale, url] of [
    ['zh', '/'],
    ['en', '/?locale=en'],
  ] as const) {
    test(`PR-STATS-036: ${locale} tile text stays readable as the aside narrows`, async ({ page }) => {
      const sides = page.locator('[data-testid="stats-summary"] .pr-bw-col__side');

      // Default aside (480px): sketch 2×2, no card text outside its own box.
      await page.setViewportSize({ width: 1600, height: 900 });
      await page.goto(url);
      await expect(page.getByTestId('playground-ready')).toBeVisible({ timeout: 30_000 });
      // The summary hydrates once the sample report loads, as in the sibling feature paths.
      await expect(page.getByTestId('stats-summary')).toBeVisible({ timeout: 30_000 });
      await expect(sides.first()).toBeVisible({ timeout: 30_000 });

      const wide = await probeSummary(page);
      // The track count follows the documented threshold, so a Product change to it fails here.
      expect(wide.cols, `well ${wide.well}px vs the ${SUMMARY_COLLAPSE_MAX_WELL}px threshold`).toBe(
        wide.well > SUMMARY_COLLAPSE_MAX_WELL ? 2 : 1,
      );
      expect(wide.overflowing, 'card label / duration secondary must wrap inside the tile').toEqual([]);
      expect(wide.untitled, 'every column label opens the shared card tooltip').toEqual([]);
      expect(
        wide.ancestorClipped,
        'a cut label must be cut by its own ellipsis, never hard-clipped by an ancestor',
      ).toEqual([]);
      expect(wide.cropped, 'a cut column label must open the shared card tooltip').toEqual([]);

      // `en` is the widest case: at 2 columns its long label is genuinely cut, so the ellipsis +
      // tooltip path above is exercised rather than passing vacuously.
      if (locale === 'en' && wide.cols === 2) {
        expect(wide.ellipsized).toContain('Parallel utilization');
      }

      // Aside at its 280px minimum: the grid collapses, so nothing needs an ellipsis at all.
      await page.setViewportSize({ width: 820, height: 900 });
      await expect
        .poll(async () => (await probeSummary(page)).cols, { timeout: 10_000 })
        .toBe(1);

      const narrow = await probeSummary(page);
      expect(
        narrow.well,
        'a 820px host must squeeze the aside under the collapse threshold',
      ).toBeLessThanOrEqual(SUMMARY_COLLAPSE_MAX_WELL);
      expect(narrow.overflowing).toEqual([]);
      expect(narrow.ellipsized, 'one tile per row gives every column label the full well width').toEqual([]);
      expect(narrow.ancestorClipped).toEqual([]);
      expect(narrow.cropped).toEqual([]);
      expect(narrow.untitled).toEqual([]);
    });
  }

  test('PR-STATS-036: a long label or secondary wraps instead of spilling', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 });
    // sample.lite.rep carries a duration breakdown, which hides the Blocks/opName
    // secondary. out.rep still shows that fallback, which is what this wrap check needs.
    await page.goto('/?fixture=rep&locale=en');
    await expect(page.getByTestId('playground-ready')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('stats-summary')).toBeVisible({ timeout: 30_000 });

    /*
     * No fixture carries a label long enough to wrap inside the 2×2, so the wrap rule would pass
     * vacuously. Stress it with the two shapes it exists for: a long card label, and DATA-1's
     * duration-secondary `opName` fallback — underscores, so no break opportunity at all.
     */
    const measured = await page.evaluate(() => {
      const sub = document.querySelector<HTMLElement>('[data-testid="stats-duration-secondary"]');
      const label = document.querySelector<HTMLElement>('.pr-card__label');
      if (!sub || !label) throw new Error('duration card not mounted');
      sub.textContent = 'ReduceSum_MatMul_V2_fused_attention_score_split_0_0_1_0_0_0_0_reduce';
      label.textContent = 'AICore parallel utilization across every launched core in this block';
      const box = (el: HTMLElement) => ({
        scrollW: el.scrollWidth,
        clientW: el.clientWidth,
        h: el.getBoundingClientRect().height,
      });
      return { sub: box(sub), label: box(label) };
    });

    // Wrapped, not clipped: the text stayed inside the box and the box grew taller to hold it.
    expect(measured.sub.scrollW).toBeLessThanOrEqual(measured.sub.clientW + 1);
    expect(measured.label.scrollW).toBeLessThanOrEqual(measured.label.clientW + 1);
    expect(measured.sub.h, 'the unbreakable secondary must gain lines').toBeGreaterThan(20);
    expect(measured.label.h, 'the long card label must gain lines').toBeGreaterThan(20);
  });
});

/** PR-STATS-012b: a 300px axis or narrower thins to even 0/50/100. */
const PIPE_SCALE_THIN_MAX_AXIS = 300;

async function probePipeScale(page: Page) {
  return page.evaluate(() => {
    const axis = document.querySelector<HTMLElement>('.pr-pipe-scale__axis');
    const ticks = [...document.querySelectorAll<HTMLElement>('.pr-pipe-scale__tick')];
    if (!axis) throw new Error('PIPE scale axis missing');
    const visible = ticks
      .map((el) => {
        const style = getComputedStyle(el);
        const box = el.getBoundingClientRect();
        return {
          tick: el.dataset.tick ?? el.textContent ?? '',
          visible: style.visibility !== 'hidden' && style.display !== 'none' && box.width > 0,
          left: box.left,
          right: box.right,
        };
      })
      .filter((tick) => tick.visible);
    const overlaps: string[] = [];
    for (let i = 0; i < visible.length; i += 1) {
      for (let j = i + 1; j < visible.length; j += 1) {
        const a = visible[i]!;
        const b = visible[j]!;
        if (a.right > b.left + 0.5 && b.right > a.left + 0.5) overlaps.push(`${a.tick}/${b.tick}`);
      }
    }
    return {
      axis: axis.getBoundingClientRect().width,
      visible: visible.map((tick) => tick.tick),
      overlaps,
    };
  });
}

test.describe('PR-STATS-012b PIPE scale ticks at resized widths', () => {
  test('PR-STATS-012b: scale labels stay readable as the aside narrows', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 });
    await page.goto('/?fixture=example');
    await expect(page.getByTestId('playground-ready')).toBeVisible();
    await expect(page.getByTestId('pipe-scale')).toBeVisible({ timeout: 30_000 });

    const wide = await probePipeScale(page);
    expect(wide.axis, 'default aside keeps a wide PIPE axis').toBeGreaterThan(PIPE_SCALE_THIN_MAX_AXIS);
    expect(wide.visible).toEqual(['0', '20', '40', '60', '80', '100']);
    expect(wide.overlaps, 'wide PIPE ticks must not overlap').toEqual([]);

    // Mid host: six NN% labels no longer fit; remaining ticks stay evenly spaced.
    await page.setViewportSize({ width: 980, height: 900 });
    await expect
      .poll(async () => (await probePipeScale(page)).axis, { timeout: 10_000 })
      .toBeLessThanOrEqual(PIPE_SCALE_THIN_MAX_AXIS);

    const mid = await probePipeScale(page);
    expect(mid.visible).toEqual(['0', '50', '100']);
    expect(mid.overlaps, 'mid PIPE ticks must not overlap').toEqual([]);

    // Aside at its 280px minimum still keeps the even 0/50/100 labels.
    await page.setViewportSize({ width: 820, height: 900 });
    await expect
      .poll(async () => (await probePipeScale(page)).axis, { timeout: 10_000 })
      .toBeLessThanOrEqual(PIPE_SCALE_THIN_MAX_AXIS);

    const narrow = await probePipeScale(page);
    expect(narrow.visible).toEqual(['0', '50', '100']);
    expect(narrow.overlaps, 'narrow PIPE ticks must not overlap').toEqual([]);
    await expect(page.locator('.pr-pipe-row__grid').first()).toBeVisible();
  });
});

test('PR-STATS-059: comparison tiles go vertical before their diff chips overlap the card edge', async ({ page }) => {
  // The comparison grid's 2-column state must not start while a value + diff
  // chip still paints past its card (product saw text over the block right
  // before the grid collapsed). Walk the aside down from a wide state one drag
  // at a time: every 2-column width keeps the chips inside their cards, and the
  // single-column state arrives before the first overflow (2 × 300 + 8 = 608).
  const COMPARE_2COL_MIN_WELL = 2 * 300 + 8;
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto('/?fixture=sample');
  await expect(page.getByTestId('playground-ready')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('toggle-baselines').click();
  for (let i = 0; i < 5; i++) await page.locator('.pr-baseline__item--check').nth(i).click();
  // 基线对比 starts the comparison; checking alone does not.
  await page.getByTestId('baseline-compare').click();
  await expect(page.getByTestId('stats-baseline-bar')).toBeVisible();
  await expect(page.locator('[data-testid="stats-summary"].pr-cards--compare')).toBeVisible({
    timeout: 15_000,
  });
  await page.keyboard.press('Escape');

  const probeGrid = () =>
    page.evaluate(() => {
      const body = document.querySelector('.pr-aside__body')!;
      const summary = document.querySelector<HTMLElement>('[data-testid="stats-summary"]')!;
      const cols = getComputedStyle(summary).gridTemplateColumns.split(' ').filter(Boolean).length;
      const outside = [...summary.querySelectorAll('.pr-card')].flatMap((card) => {
        const box = card.getBoundingClientRect();
        return [...card.querySelectorAll('.pr-diff')]
          .filter((el) => {
            const r = el.getBoundingClientRect();
            return r.right > box.right + 0.5 || r.left < box.left - 0.5;
          })
          .map((el) => (el.textContent ?? '').trim());
      });
      return { well: body.clientWidth, cols, outside };
    });
  const dragSplitter = async (dx: number) => {
    const box = await page.getByTestId('aside-resize-handle').boundingBox();
    await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
    await page.mouse.down();
    await page.mouse.move(box!.x + box!.width / 2 + dx, box!.y + box!.height / 2, { steps: 8 });
    await page.mouse.up();
    await expect
      .poll(async () => {
        const w1 = await page.evaluate(() => document.querySelector('.pr-aside__body')!.clientWidth);
        await page.evaluate(
          () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))),
        );
        const w2 = await page.evaluate(() => document.querySelector('.pr-aside__body')!.clientWidth);
        return w1 === w2 ? w1 : 0;
      })
      .toBeGreaterThan(0);
  };

  await dragSplitter(-260);
  let narrowestTwo = await probeGrid();
  expect(narrowestTwo.cols, 'a wide aside paints two columns').toBe(2);
  let firstSingle: { well: number; cols: number; outside: string[] } | null = null;
  for (let i = 0; i < 50; i++) {
    await dragSplitter(10);
    const now = await probeGrid();
    if (now.cols === 2) {
      expect(now.outside, `2 columns at a ${now.well}px well`).toEqual([]);
      narrowestTwo = now;
      continue;
    }
    expect(now.outside, `1 column at a ${now.well}px well`).toEqual([]);
    firstSingle = now;
    break;
  }
  expect(firstSingle, 'the drag must reach the single-column state').not.toBeNull();
  expect(
    narrowestTwo.well,
    `the narrowest 2-column well must fit 2 × 300 + 8 (${COMPARE_2COL_MIN_WELL}px)`,
  ).toBeGreaterThanOrEqual(COMPARE_2COL_MIN_WELL);
  expect(
    firstSingle!.well,
    `the single column starts below ${COMPARE_2COL_MIN_WELL}px`,
  ).toBeLessThan(COMPARE_2COL_MIN_WELL);
});

test.describe('PR-STATS-041f card tooltip over the timeline seam', () => {
  test('a left-flipped tooltip is not cropped by the timeline panel', async ({ page }) => {
    // The aside is docked right, so a tip that flips left of the pointer reaches past the seam
    // into `.pr-main`. That subtree is `z-index: 1` against the aside slot's `0`, so a tip living
    // inside the aside was painted over for the width of the overlap — measured, 177px of 320.
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.goto('/?locale=en');
    await expect(page.getByTestId('stats-summary')).toBeVisible({ timeout: 30_000 });

    const value = page.getByTestId('stats-duration-value');
    const box = (await value.boundingBox())!;
    await page.mouse.move(box.x + box.width - 2, box.y + box.height / 2);
    await expect(page.getByTestId('stats-card-tooltip')).toBeVisible();

    const geo = await page.evaluate(() => {
      const tip = document.querySelector('[data-testid="stats-card-tooltip"]')!;
      const aside = document.querySelector('.pr-layout__aside')!.getBoundingClientRect();
      const r = tip.getBoundingClientRect();
      return {
        parentIsPrRoot: tip.parentElement?.classList.contains('pr-root') === true,
        insideTimeline: !!tip.closest('.pr-main'),
        insideAside: !!tip.closest('.pr-layout__aside'),
        overTimelinePx: Math.round(Math.max(0, aside.left - r.left)),
        hintColor: getComputedStyle(
          tip.querySelector('.pr-stat-tip__hint') ?? tip,
        ).color,
      };
    });

    // Teleport into `.pr-root` so light tokens apply; still outside aside/main panels.
    expect(geo.parentIsPrRoot).toBe(true);
    expect(geo.insideTimeline).toBe(false);
    expect(geo.insideAside).toBe(false);
    // The scenario the report describes is genuinely exercised, not passed vacuously.
    expect(geo.overTimelinePx, 'the tip must reach past the seam into the panel').toBeGreaterThan(
      20,
    );
    // `--pr-text` dark `#e6e6e6`.
    expect(geo.hintColor).toBe('rgb(230, 230, 230)');
  });
});

test.describe('PR-E2E-019 closed-dock click ensure-scroll', () => {
  test('PR-E2E-019: single-click that opens the dock keeps the selected event above it', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1600, height: 900 });
    await page.goto('/?fixture=gelu');
    await expect(page.getByTestId('playground-ready')).toBeVisible({ timeout: 30_000 });
    const overlay = page.getByTestId('swimlane-canvas');
    await expect(overlay).toBeVisible({ timeout: 30_000 });
    // First core and its descendants start expanded, so pipe events fill the dock-cover band.
    const aic = page.getByTestId('gutter-folder-card-emulate/Core0/AIC');
    await expect(aic).toHaveAttribute('aria-expanded', 'true');
    for (const unit of ['AIC', 'AIV0', 'AIV1'] as const) {
      const folder = page.getByTestId(`gutter-folder-card-emulate/Core0/${unit}`);
      await expect(folder).toHaveAttribute('aria-expanded', 'true');
    }

    await expect
      .poll(
        async () =>
          overlay.evaluate((canvas) => {
            const wrap = canvas.closest('[data-testid="swimlane"]') as HTMLElement & {
              __prSwimlaneTestHooks?: {
                hitTestCss: (x: number, y: number) => string | null;
                eventScreenRectCss: (
                  id: string,
                ) => { x: number; y: number; w: number; h: number } | null;
              };
            };
            const hooks = wrap.__prSwimlaneTestHooks;
            if (!hooks) return false;
            const w = wrap.clientWidth;
            const h = wrap.clientHeight;
            for (let y = h - 18; y > h * 0.45; y -= 10) {
              for (let x = 20; x < w - 8; x += 28) {
                const id = hooks.hitTestCss(x, y);
                if (!id) continue;
                const rect = hooks.eventScreenRectCss(id);
                if (!rect || rect.w < 8) continue;
                const distBottom = h - (rect.y + rect.h);
                if (distBottom >= 16 && distBottom <= 230) return true;
              }
            }
            return false;
          }),
        { timeout: 10_000 },
      )
      .toBe(true);

    const hit = await overlay.evaluate((canvas) => {
      const wrap = canvas.closest('[data-testid="swimlane"]') as HTMLElement & {
        __prSwimlaneTestHooks?: {
          hitTestCss: (x: number, y: number) => string | null;
          eventScreenRectCss: (
            id: string,
          ) => { x: number; y: number; w: number; h: number } | null;
        };
      };
      const hooks = wrap.__prSwimlaneTestHooks;
      if (!hooks) throw new Error('swimlane test hooks missing');
      const w = wrap.clientWidth;
      const h = wrap.clientHeight;
      const box = wrap.getBoundingClientRect();
      for (let y = h - 18; y > h * 0.45; y -= 10) {
        for (let x = 20; x < w - 8; x += 28) {
          const id = hooks.hitTestCss(x, y);
          if (!id) continue;
          const rect = hooks.eventScreenRectCss(id);
          if (!rect || rect.w < 8) continue;
          const distBottom = h - (rect.y + rect.h);
          if (distBottom < 16 || distBottom > 230) continue;
          return {
            id,
            clientX: box.left + rect.x + rect.w / 2,
            clientY: box.top + rect.y + rect.h / 2,
            wrapH: h,
          };
        }
      }
      return null;
    });
    expect(hit, 'need a wide event in the dock-cover band').toBeTruthy();

    await page.mouse.click(hit!.clientX, hit!.clientY);
    const dock = page.getByTestId('dock');
    await expect(dock).toBeVisible({ timeout: 10_000 });

    // Wait until the dock *finishes* growing. Polling `above` during the 200ms
    // enter tween is a false pass: the event is still above a short dock.
    await expect
      .poll(async () => dock.evaluate((el) => Math.round(el.getBoundingClientRect().height)), {
        timeout: 10_000,
      })
      .toBeGreaterThan(200);

    await expect
      .poll(async () => {
        return overlay.evaluate(
          (canvas, args: { eventId: string; wrapH0: number }) => {
            const wrap = canvas.closest('[data-testid="swimlane"]') as HTMLElement & {
              __prSwimlaneTestHooks?: {
                eventScreenRectCss: (
                  id: string,
                ) => { x: number; y: number; w: number; h: number } | null;
              };
            };
            const hooks = wrap.__prSwimlaneTestHooks;
            const dockEl = document.querySelector('[data-testid="dock"]') as HTMLElement | null;
            const rect = hooks?.eventScreenRectCss(args.eventId) ?? null;
            if (!dockEl || !rect) {
              return { wrapH: wrap.clientHeight, dockH: 0, above: false, wrapShrunk: false };
            }
            const box = wrap.getBoundingClientRect();
            const eventBottom = box.top + rect.y + rect.h;
            const dockTop = dockEl.getBoundingClientRect().top;
            return {
              wrapH: wrap.clientHeight,
              dockH: dockEl.getBoundingClientRect().height,
              wrapShrunk: wrap.clientHeight < args.wrapH0 - 40,
              above: eventBottom <= dockTop - 8,
            };
          },
          { eventId: hit!.id, wrapH0: hit!.wrapH },
        );
      }, { timeout: 10_000 })
      .toEqual(expect.objectContaining({ above: true, wrapShrunk: true }));
  });
});

test('PR-E2E-020: the baselines toggle opens the picker; checked state is session-only', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto('/?fixture=vector_muladd');
  await expect(page.getByTestId('playground-ready')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('toggle-baselines')).toBeVisible({ timeout: 30_000 });

  // The baselines toggle opens the picker: the five demo reports, none checked.
  await page.getByTestId('toggle-baselines').click();
  await expect(page.getByTestId('baselines-popover')).toBeVisible();
  await expect(page.getByTestId('baselines-recent-list')).toBeVisible({ timeout: 10_000 });
  await expect(page.getByTestId('baseline-check')).toHaveCount(8);
  for (let i = 0; i < 8; i++) {
    await expect(page.getByTestId('baseline-check').nth(i)).not.toBeChecked();
  }
  // Rows title through the derived filename + timestamp, never the generated
  // OPPROF boilerplate id (review PR #234).
  await expect(page.locator('.pr-baseline__name').nth(0)).toHaveText('out.rep 2026-11-08 14:25');
  await expect(page.locator('.pr-baseline__name').nth(1)).toHaveText('example.rep 2026-11-09 11:18');
  // Footer: 添加报告文件 / Add report file + 基线对比 / Compare baselines.
  // 添加基线 / Add baseline is deliberately absent (PR #273 requirements).
  await expect(page.getByTestId('baseline-browse')).toContainText('添加报告文件');
  await expect(page.getByTestId('baseline-compare')).toBeDisabled();
  await expect(page.getByTestId('baseline-add')).toHaveCount(0);

  // Checking applies immediately; no comparison until 基线对比.
  const checkRows = page.locator('.pr-baseline__item--check');
  await checkRows.nth(0).click();
  await checkRows.nth(1).click();
  await expect(page.getByTestId('baseline-compare')).toBeEnabled();
  await expect(page.getByTestId('stats-baseline-bar')).toHaveCount(0);
  await page.getByTestId('baselines-close').click();
  await page.getByTestId('toggle-baselines').click();
  await expect(page.getByTestId('baseline-check').nth(0)).toBeChecked();
  await expect(page.getByTestId('baseline-check').nth(1)).toBeChecked();
  await expect(page.getByTestId('baseline-check').nth(2)).not.toBeChecked();

  // 添加报告文件 / Add report file appends the pick as a checked row immediately.
  const chooserPromise = page.waitForEvent('filechooser');
  await page.getByTestId('baseline-browse').click();
  const chooser = await chooserPromise;
  await chooser.setFiles({
    name: 'baseline-a.npu-rep',
    mimeType: 'application/octet-stream',
    buffer: Buffer.from('npu-rep\0fake-baseline'),
  });
  await expect(page.getByTestId('baseline-check')).toHaveCount(9);
  await expect(page.getByTestId('baseline-check').last()).toBeChecked();
  await expect(page.locator('.pr-baseline__item--check').last()).toContainText('baseline-a.npu-rep');
  // The browsed title is the filename + the pick timestamp (PR-BASELINE-030).
  await expect(page.locator('.pr-baseline__name').last()).toHaveText(
    /^baseline-a\.npu-rep \d{4}-\d{2}-\d{2} \d{2}:\d{2}$/,
  );

  // 基线对比 applies and closes the picker; the comparison starts.
  await page.getByTestId('baseline-compare').click();
  await expect(page.getByTestId('baselines-popover')).toHaveCount(0);
  await expect(page.getByTestId('stats-baseline-bar')).toBeVisible();

  // Session-only: a reload starts with nothing checked again.
  await page.reload();
  await expect(page.getByTestId('playground-ready')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('toggle-baselines')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('toggle-baselines').click();
  await expect(page.getByTestId('baseline-check')).toHaveCount(8);
  for (let i = 0; i < 8; i++) {
    await expect(page.getByTestId('baseline-check').nth(i)).not.toBeChecked();
  }
});

test('PR-BASELINE-027: the baselines popover teleports above the overview hover stems', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto('/?fixture=sample');
  await expect(page.getByTestId('playground-ready')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('toggle-baselines').click();
  const popover = page.getByTestId('baselines-popover');
  await expect(popover).toBeVisible();

  // The panel must leave the toolbar tree: in-tree it lives under `.pr-main`'s
  // z-index 1, while OverviewCharts paints its sample↔cursor stems on `.pr-root`
  // at z-index 998 — an in-tree popover can never win that paint order.
  const shell = await popover.evaluate((el) => ({
    onPrRoot: el.parentElement?.classList.contains('pr-root') === true,
    position: getComputedStyle(el).position,
    zIndex: getComputedStyle(el).zIndex,
  }));
  expect(shell).toEqual({ onPrRoot: true, position: 'fixed', zIndex: '1000' });

  // Hover a summary track (the stems paint) and prove a point inside the
  // popover still hit-tests to the popover itself, not to a stem above it.
  const track = page.locator('.pr-overview-track').first();
  await expect(track).toBeVisible();
  await track.hover();
  await expect
    .poll(
      async () => {
        const box = await popover.boundingBox();
        if (!box) return false;
        return page.evaluate(
          ({ x, y }) =>
            !!document.elementFromPoint(x, y)?.closest('[data-testid="baselines-popover"]'),
          { x: box.x + box.width / 2, y: box.y + box.height / 2 },
        );
      },
      { timeout: 10_000 },
    )
    .toBe(true);
});

test('PR-BASELINE-031: the baselines list keeps Chromium in webkit scrollbar mode', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto('/?fixture=sample');
  await expect(page.getByTestId('playground-ready')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('toggle-baselines').click();
  const list = page.locator('[data-testid="baselines-popover"] .pr-baseline__list');
  await expect(list).toBeVisible();

  // Issue #266: the default bar paints light with step arrow buttons. Auto keeps
  // Chromium in custom-ruleset mode, so the ::-webkit-scrollbar block below is
  // what paints — any non-auto value drops the whole block and restores the
  // native bar. Playwright hides scrollbars, so assert the declarations and the
  // rules that control rendering, not pixels.
  const state = await list.evaluate((el) => {
    const style = getComputedStyle(el);
    const root = el.closest('.pr-root') ?? document.querySelector('.pr-root');
    let thumbCss = '';
    let button = '';
    for (const sheet of Array.from(document.styleSheets)) {
      let rules: CSSRuleList;
      try {
        rules = (sheet as CSSStyleSheet).cssRules;
      } catch {
        continue;
      }
      for (const rule of Array.from(rules)) {
        if (!(rule instanceof CSSStyleRule) || !rule.selectorText.includes('pr-baseline__list')) {
          continue;
        }
        if (
          rule.selectorText.includes('::-webkit-scrollbar-thumb')
          && !rule.selectorText.includes(':hover')
        ) {
          thumbCss += rule.cssText;
        }
        if (rule.selectorText.includes('::-webkit-scrollbar-button')) button += rule.cssText;
      }
    }
    return {
      width: style.scrollbarWidth,
      color: style.scrollbarColor,
      thumbCss,
      button,
      // Chromium empties `background` longhands for `var(...)` in cssText; read the token.
      thumbToken: root
        ? getComputedStyle(root).getPropertyValue('--pr-scrollbar-thumb').trim()
        : '',
    };
  });
  expect(state.width).toBe('auto');
  expect(state.color).toBe('auto');
  // Dark `--pr-scrollbar-thumb` + content-box clip (custom webkit ruleset still active).
  expect(state.thumbToken).toBe('#5a5a5a');
  expect(state.thumbCss).toMatch(/content-box/);
  expect(state.button).toMatch(/display:\s*none/);
});

test('PR-E2E-021: the bar Operator select drives per-operator comparison badges', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto('/?fixture=vector_muladd');
  await expect(page.getByTestId('stats-aside')).toBeVisible({ timeout: 30_000 });
  // No comparison without an adapted baseline pack.
  await expect(page.locator('.pr-diff')).toHaveCount(0);

  // PR-STATS-059: without a pack the sketch's 2×2 grid keeps two cards on one
  // row (the default 480px aside well is above the 430px fallback)…
  const cardBoxes = async (): Promise<Array<{ x: number; y: number; width: number; bottom: number }>> => {
    const cards = page.locator('[data-testid="stats-summary"] .pr-card');
    const n = await cards.count();
    const boxes: Array<{ x: number; y: number; width: number; bottom: number }> = [];
    for (let i = 0; i < n; i++) {
      const b = await cards.nth(i).boundingBox();
      if (b) boxes.push({ x: b.x, y: b.y, width: b.width, bottom: b.y + b.height });
    }
    return boxes;
  };
  const plainCards = await cardBoxes();
  expect(plainCards.length).toBeGreaterThanOrEqual(4);
  expect(
    Math.abs(plainCards[1]!.y - plainCards[0]!.y),
    'the first two cards share one row without a pack',
  ).toBeLessThan(2);

  // Browse a REAL report (real bytes, so the host glue can adapt it).
  const outRep = readFileSync(resolve(process.cwd(), 'data/out.rep'));
  await page.getByTestId('toggle-baselines').click();
  const chooserPromise = page.waitForEvent('filechooser');
  await page.getByTestId('baseline-browse').click();
  const chooser = await chooserPromise;
  await chooser.setFiles({
    name: 'out.rep',
    mimeType: 'application/octet-stream',
    buffer: outRep,
  });

  // The browsed report is checked immediately; 基线对比 starts the comparison
  // and closes the picker — the host adapts its retained bytes, wraps them in a
  // demo multi-operator pack, and hands that to the aside.
  await page.getByTestId('baseline-compare').click();
  await expect(page.getByTestId('baselines-popover')).toHaveCount(0);
  await expect(page.getByTestId('aside-baseline-select')).not.toHaveAttribute('data-value', '');
  await expect(page.locator('.pr-diff').first()).toBeVisible();

  // …and in comparison mode the minimum tile is 300px, so the default ~456px
  // well keeps one card per row (2×300 + the 8px gap does not fit): every card
  // below the previous one, each spanning the same full width.
  const compared = await cardBoxes();
  expect(compared.length).toBeGreaterThanOrEqual(4);
  for (let i = 1; i < compared.length; i++) {
    expect(compared[i]!.y, `card ${i} stacks below card ${i - 1}`).toBeGreaterThanOrEqual(
      compared[i - 1]!.bottom - 1,
    );
  }
  const widths = new Set(compared.map((b) => Math.round(b.width)));
  expect(widths.size, 'all cards span the same full width').toBe(1);
  // Pressing the aside bar closes the open baselines popover (review PR #234).
  await page.getByTestId('toggle-baselines').click();
  await expect(page.getByTestId('baselines-popover')).toBeVisible();
  await page.getByTestId('aside-baseline-select').getByRole('button').click();
  await expect(page.getByTestId('baselines-popover')).toHaveCount(0);

  // The layout follows the WELL: widening the aside fits two tiles (the cards
  // switch back horizontal), and narrowing it restores the single column.
  const dragSplitter = async (dx: number) => {
    const box = await page.getByTestId('aside-resize-handle').boundingBox();
    await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
    await page.mouse.down();
    await page.mouse.move(box!.x + box!.width / 2 + dx, box!.y + box!.height / 2, { steps: 12 });
    await page.mouse.up();
  };
  await dragSplitter(-260);
  await expect
    .poll(
      async () => {
        const boxes = await cardBoxes();
        return Math.abs(boxes[1]!.y - boxes[0]!.y);
      },
      { timeout: 10_000 },
    )
    .toBeLessThan(2);
  await dragSplitter(260);
  await expect
    .poll(
      async () => {
        const boxes = await cardBoxes();
        return boxes[1]!.y - (boxes[0]!.bottom - 1);
      },
      { timeout: 10_000 },
    )
    .toBeGreaterThanOrEqual(0);

  // The always-visible bar's Operator select drives the comparison: the default
  // is the pack's first demo operator…
  await expect(page.getByTestId('aside-baseline-operator-select')).toHaveAttribute('data-value', 'matmul');
  const durationBadge = page.getByTestId('stats-duration-diff');
  await expect(durationBadge).toBeVisible();
  const before = await durationBadge.locator('.pr-diff__text').textContent();

  // …and a different operator repaints the badge value.
  await page.getByTestId('aside-baseline-operator-select').getByRole('button').click();
  await page.getByTestId('aside-baseline-operator-option-gelu').click();
  await expect(page.getByTestId('aside-baseline-operator-select')).toHaveAttribute('data-value', 'gelu');
  await expect
    .poll(async () => durationBadge.locator('.pr-diff__text').textContent())
    .not.toBe(before);

  // EVERY card shows a badge for EVERY demo operator, values differ from
  // operator to operator, and both tones appear across the operators.
  const cardBadges = [
    'stats-duration-diff',
    'stats-aicore-util-diff',
    'stats-aicore-balance-diff',
    'stats-compute-aic-diff',
    'stats-compute-aiv-diff',
    'stats-bandwidth-read-diff',
    'stats-bandwidth-write-diff',
  ];
  const present = new Set<string>();
  for (const testid of cardBadges) {
    if (await page.getByTestId(testid).count()) present.add(testid);
  }
  expect(present.size).toBeGreaterThanOrEqual(5);
  const tones = new Set<string>();
  const textsByCard = new Map<string, Set<string>>();
  const operators = ['matmul', 'matmul_t', 'add_n', 'relu', 'gelu', 'layernorm', 'softmax', 'conv2d'];
  for (const op of operators) {
    await page.getByTestId('aside-baseline-operator-select').getByRole('button').click();
    await page.getByTestId(`aside-baseline-operator-option-${op}`).click();
    await expect(page.getByTestId('aside-baseline-operator-select')).toHaveAttribute('data-value', op);
    for (const testid of present) {
      const badge = page.getByTestId(testid);
      await expect(badge).toBeVisible();
      const cls = (await badge.getAttribute('class')) ?? '';
      if (cls.includes('pr-diff--increase')) tones.add('increase');
      if (cls.includes('pr-diff--decrease')) tones.add('decrease');
      const text = (await badge.locator('.pr-diff__text').textContent()) ?? '';
      const seen = textsByCard.get(testid) ?? new Set<string>();
      seen.add(text);
      textsByCard.set(testid, seen);
    }
  }
  expect([...tones].sort()).toEqual(['decrease', 'increase']);
  // Values actually change from operator to operator on every card.
  for (const testid of present) {
    expect(textsByCard.get(testid)!.size, `card ${testid} varies per operator`).toBeGreaterThan(1);
  }

  // EVERY demo baseline paints comparison badges: check all demo rows
  // (re-opening the popover — the aside press above closed it), then select
  // each baseline in the aside and assert badges render and the values differ
  // from baseline to baseline.
  await page.getByTestId('toggle-baselines').click();
  await expect(page.getByTestId('baselines-popover')).toBeVisible();
  const checkRows = page.locator('.pr-baseline__item--check');
  // Each checkbox applies immediately; the running comparison is untouched.
  for (let i = 0; i < DEMO_RECENT_BASELINES.length; i++) {
    await checkRows.nth(i).click();
  }
  const demoIds = DEMO_RECENT_BASELINES.map((b) => b.id);
  const baselineDurTexts = new Set<string>();
  for (const id of demoIds) {
    await page.getByTestId('aside-baseline-select').getByRole('button').click();
    await page.getByTestId(`aside-baseline-option-${id}`).click();
    await expect(page.getByTestId('aside-baseline-select')).toHaveAttribute('data-value', id);
    await expect(page.locator('.pr-diff').first()).toBeVisible();
    const durText = (await page.getByTestId('stats-duration-diff').locator('.pr-diff__text').textContent()) ?? '';
    baselineDurTexts.add(durText);
  }
  // Different baselines repaint DIFFERENT delta values on the same card —
  // the raw text set must differ (an id-prefixed set would always differ
  // even when every baseline rendered the same delta).
  expect(baselineDurTexts.size).toBeGreaterThan(1);
  // The fetched pack adapted under the new selection: a high-scale operator
  // repaints a green-down read badge.
  await page.getByTestId('aside-baseline-operator-select').getByRole('button').click();
  await page.getByTestId('aside-baseline-operator-option-softmax').click();
  await expect(page.getByTestId('stats-bandwidth-read-diff')).toHaveClass(/pr-diff--decrease/);
});

test('PR-E2E-022: the aside Baseline bar hides until checked and follows the checked set', async ({ page }) => {
  await page.goto('/?fixture=vector_muladd');
  // A cold vite start can take ~10s before the aside hydrates.
  await expect(page.getByTestId('stats-aside')).toBeVisible({ timeout: 15_000 });
  // Nothing checked → NO Baseline / Operator row at all (UI-63 resolved).
  await expect(page.getByTestId('stats-baseline-bar')).toHaveCount(0);
  await expect(page.getByTestId('aside-baseline-select')).toHaveCount(0);

  // Check two demo reports and start the comparison: 基线对比 defaults row 1 to
  // the first checked baseline.
  await page.getByTestId('toggle-baselines').click();
  const checkRows = page.locator('.pr-baseline__item--check');
  await checkRows.nth(0).click();
  await checkRows.nth(1).click();
  await page.getByTestId('baseline-compare').click();
  await expect(page.getByTestId('stats-baseline-bar')).toBeVisible();
  await expect(page.getByTestId('aside-baseline-select')).toHaveAttribute(
    'data-value',
    'demo-recent-1',
  );

  // Pick one globally through the aside: the value follows, the row's dropdown
  // lists exactly the checked set (no Not-selected sentinel), and the press
  // closes the baselines popover (review PR #234).
  await page.getByTestId('aside-baseline-select').getByRole('button').click();
  await expect(page.locator('[data-testid^="aside-baseline-option-"]')).toHaveCount(2);
  await page.locator('[data-testid^="aside-baseline-option-"]').nth(1).click();
  await expect(page.getByTestId('baselines-popover')).toHaveCount(0);
  const firstId = await page
    .getByTestId('aside-baseline-select')
    .getAttribute('data-value');
  expect(firstId).not.toBe('');
  await expect(page.getByTestId('aside-baseline-operator-select')).toHaveAttribute('data-value', 'matmul');

  // Unchecking the other report leaves the selected row untouched and drops
  // it from the row's dropdown options.
  await page.getByTestId('toggle-baselines').click();
  await expect(page.getByTestId('baselines-popover')).toBeVisible();
  await page.locator('.pr-baseline__item--check').nth(0).click();
  await expect(page.getByTestId('aside-baseline-select')).toHaveAttribute('data-value', 'demo-recent-2');
  await expect(page.getByTestId('aside-baseline-operator-select')).toHaveAttribute('data-value', 'matmul');
  await expect(page.getByTestId('stats-baseline-bar')).toBeVisible();

  // The dropdown lists the remaining checked report only.
  await page.getByTestId('aside-baseline-select').getByRole('button').click();
  await expect(page.locator('[data-testid^="aside-baseline-option-"]')).toHaveCount(1);

  // Baseline switch = in-place update, never a tear-down: while the host
  // adapts the new selection, the comparison chrome must stay mounted (the
  // PIPE deltas used to drop and re-add, shrinking the section so the memory
  // block below jumped up and flickered).
  await page.goto('/?fixture=sample');
  await page.getByTestId('toggle-baselines').click();
  await page.locator('.pr-baseline__item--check').nth(0).click();
  await page.locator('.pr-baseline__item--check').nth(1).click();
  await page.getByTestId('baseline-compare').click();
  await page.getByTestId('aside-baseline-select').getByRole('button').click();
  await page.locator('[data-testid="aside-baseline-option-demo-recent-1"]').click();
  await expect(page.locator('[data-testid^="pipe-diff-"]').first()).toBeVisible();
  const pairedDiffs = await page.locator('[data-testid^="pipe-diff-"]').count();
  await page.evaluate(() => {
    (window as unknown as { __trackSamples: number[] }).__trackSamples = [];
    (window as unknown as { __trackSampling: boolean }).__trackSampling = true;
    const tick = () => {
      if (!(window as unknown as { __trackSampling: boolean }).__trackSampling) return;
      (window as unknown as { __trackSamples: number[] }).__trackSamples.push(
        document.querySelectorAll('[data-testid^="pipe-diff-"]').length,
      );
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await page.getByTestId('aside-baseline-select').getByRole('button').click();
  await page.locator('[data-testid="aside-baseline-option-demo-recent-2"]').click();
  await expect
    .poll(async () => page.getByTestId('aside-baseline-select').getAttribute('data-value'))
    .toBe('demo-recent-2');
  const trackSettledAt = await page.evaluate(
    () => (window as unknown as { __trackSamples: number[] }).__trackSamples.length,
  );
  await expect
    .poll(async () =>
      page.evaluate(
        () => (window as unknown as { __trackSamples: number[] }).__trackSamples.length,
      ),
    )
    .toBeGreaterThan(trackSettledAt + 5);
  const samples = await page.evaluate(() => {
    (window as unknown as { __trackSampling: boolean }).__trackSampling = false;
    return (window as unknown as { __trackSamples: number[] }).__trackSamples;
  });
  expect(samples.length).toBeGreaterThan(5);
  // Every sampled frame during the switch kept the PIPE deltas mounted.
  expect(Math.min(...samples)).toBe(pairedDiffs);
  await expect(page.locator('[data-testid^="pipe-diff-"]').first()).toBeVisible();
});

test('PR-E2E-023: the aside Operator dropdown defaults to the matching (else first) operator, keeps a session pick, and resets on baseline change', async ({ page }) => {
  await page.goto('/?fixture=vector_muladd');
  // Check two demo reports, start the comparison, then select the second
  // baseline in the aside.
  await page.getByTestId('toggle-baselines').click();
  const checkRows = page.locator('.pr-baseline__item--check');
  await checkRows.nth(0).click();
  await checkRows.nth(1).click();
  await page.getByTestId('baseline-compare').click();
  await page.getByTestId('aside-baseline-select').getByRole('button').click();
  await page.locator('[data-testid^="aside-baseline-option-"]').nth(1).click();

  // Default operator = the baseline's first demo operator.
  await expect(page.getByTestId('aside-baseline-operator-select')).toHaveAttribute('data-value', 'matmul');
  // A session-local pick sticks…
  await page.getByTestId('aside-baseline-operator-select').getByRole('button').click();
  await page.getByTestId('aside-baseline-operator-option-gelu').click();
  await expect(page.getByTestId('aside-baseline-operator-select')).toHaveAttribute('data-value', 'gelu');

  // …and switching the row's report re-defaults to ITS first operator.
  await page.getByTestId('aside-baseline-select').getByRole('button').click();
  await page.locator('[data-testid^="aside-baseline-option-"]').nth(0).click();
  await expect(page.getByTestId('aside-baseline-operator-select')).toHaveAttribute('data-value', 'matmul');

  // A browsed pick joins the dropdowns too: the web host attaches the demo
  // operators, so its Operator select defaults to the first of them.
  const chooserPromise = page.waitForEvent('filechooser');
  // Re-open the popover — the aside presses above closed it (review PR #234).
  // 添加报告文件 stays in the left slot while comparing; its pick is added to
  // the checked set immediately, without restarting the comparison.
  await page.getByTestId('toggle-baselines').click();
  await expect(page.getByTestId('baselines-popover')).toBeVisible();
  await page.getByTestId('baseline-browse').click();
  const chooser = await chooserPromise;
  await chooser.setFiles({
    name: 'out.rep',
    mimeType: 'application/octet-stream',
    buffer: readFileSync(resolve(process.cwd(), 'data/out.rep')),
  });
  await expect(page.getByTestId('baseline-check')).toHaveCount(9);
  await page.getByTestId('aside-baseline-select').getByRole('button').click();
  await page.locator('[data-testid^="aside-baseline-option-"]').last().click();
  // The real browsed report adapts into a demo multi-operator pack; its first
  // operator is the default for the row.
  await expect(page.getByTestId('aside-baseline-operator-select')).toHaveAttribute('data-value', 'matmul');
});

test('PR-E2E-024: PIPE comparison keeps one bar with the baseline delta; details show delta badges', async ({ page }) => {
  await page.goto('/?fixture=vector_muladd');
  // Check a demo baseline and start the comparison.
  await page.getByTestId('toggle-baselines').click();
  await page.locator('.pr-baseline__item--check').nth(0).click();
  await page.getByTestId('baseline-compare').click();
  // The default row points at the first checked report — the comparison is live.
  await expect(page.getByTestId('aside-baseline-select')).toHaveAttribute('data-value', 'demo-recent-1');

  // PIPE rows: ONE bar per metric. Comparison mode adds the baseline delta on
  // the bar's value line — arrow badge, gap, unsigned percentage points.
  const firstRow = page.locator('.pr-pipe-row').first();
  await expect(firstRow).toBeVisible();
  await expect(firstRow.locator('.pr-pipe-row__track')).toHaveCount(1);
  await expect(firstRow.locator('.pr-pipe-row__pct')).toHaveCount(1);
  await expect(firstRow.locator('[data-testid="pipe-baseline-value"]')).toHaveCount(0);
  const pipeDelta = firstRow.locator('[data-testid^="pipe-diff-"]');
  await expect(pipeDelta).toBeVisible();
  // The badge on the bar is the mockup's WHITE circle (not the cards' tinted fill),
  // and its magnitude reads white like the in-bar value.
  const badgeBg = await pipeDelta
    .locator('.pr-diff__badge')
    .evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(badgeBg).toBe('rgb(255, 255, 255)');
  const deltaColor = await pipeDelta
    .locator('.pr-diff__text')
    .evaluate((el) => getComputedStyle(el).color);
  expect(deltaColor).toBe('rgb(255, 255, 255)');
  const deltaBefore = await pipeDelta.locator('.pr-diff__text').textContent();
  expect(deltaBefore).toMatch(/^\d+\.\d{2}%$/);
  // Value line order: in-bar value → delta indicator (badge first, then the magnitude).
  const lineOrder = await firstRow.locator('.pr-pipe-row__value').evaluate((line) => {
    const abs = line.querySelector('[data-testid="pipe-absolute"]');
    const diff = line.querySelector('[data-testid^="pipe-diff-"]');
    return {
      valueBeforeDelta: abs?.nextElementSibling === diff,
      badgeFirst: diff?.firstElementChild?.classList.contains('pr-diff__badge') ?? false,
    };
  });
  expect(lineOrder.valueBeforeDelta).toBe(true);
  expect(lineOrder.badgeFirst).toBe(true);
  // The layout is a STYLE contract, not just structure: the pct must be
  // absolutely positioned at the track's right in white — the branch once
  // shipped a swallowed CSS rule that left the pct static at the left, and
  // every structural assertion passed.
  const pctStyle = await firstRow
    .locator('.pr-pipe-row__track')
    .locator('.pr-pipe-row__pct')
    .evaluate((el) => {
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      const t = el.parentElement!.getBoundingClientRect();
      return { position: cs.position, color: cs.color, rightGap: t.right - r.right };
    });
  expect(pctStyle.position).toBe('absolute');
  expect(pctStyle.color).toBe('rgb(255, 255, 255)');
  expect(pctStyle.rightGap).toBeLessThan(10);
  // The value line is left-anchored: the delta follows the in-bar value.
  const valueStyle = await firstRow.locator('.pr-pipe-row__value').evaluate((el) => {
    const cs = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    const t = el.parentElement!.getBoundingClientRect();
    return { position: cs.position, leftGap: r.left - t.left };
  });
  expect(valueStyle.position).toBe('absolute');
  expect(valueStyle.leftGap).toBeLessThan(10);
  // The label column stays the metric label alone — no 基线 stacked under it.
  await expect(firstRow.locator('.pr-pipe-row__label')).toHaveCount(1);

  // Switching the operator visibly changes the delta magnitude.
  await page.getByTestId('aside-baseline-operator-select').getByRole('button').click();
  await page.getByTestId('aside-baseline-operator-option-gelu').click();
  await expect
    .poll(async () => pipeDelta.locator('.pr-diff__text').textContent())
    .not.toBe(deltaBefore);

  // details: delta badges right of the values.
  await page.getByTestId('pipe-details').click();
  await expect(page.getByTestId('summary-category-list')).toBeVisible();
  const badge = page.locator('[data-testid^="summary-field-diff-"]').first();
  await expect(badge).toBeVisible();
  // The badge shares the value's flex line wrapper — the same line, no wrap.
  await expect(badge.locator('xpath=..')).toHaveClass(/pr-summ__field-side/);

  // Details values read value-first from the LEFT edge (1130 diff-detail mockup): every
  // row's number starts at the same x, and each delta follows its own value.
  const rowGeometry = await page.locator('.pr-summ__field').evaluateAll((rows) =>
    rows.slice(0, 8).map((row) => {
      const value = row.querySelector('.pr-summ__field-value')!.getBoundingClientRect();
      const indicator = row.querySelector('[data-testid^="summary-field-diff-"]');
      const badgeBox = indicator ? indicator.getBoundingClientRect() : null;
      return { left: value.left, right: value.right, badgeLeft: badgeBox?.left ?? null };
    }),
  );
  expect(rowGeometry.length).toBeGreaterThan(1);
  const columnLeft = rowGeometry[0].left;
  for (const row of rowGeometry) expect(Math.abs(row.left - columnLeft)).toBeLessThan(1);
  for (const row of rowGeometry) {
    if (row.badgeLeft != null) expect(row.badgeLeft).toBeGreaterThanOrEqual(row.right - 1);
  }

  // Cube fixture: the Cube toggle rows pair with the baseline and DIFFER.
  await page.goto('/?fixture=gelu');
  await page.getByTestId('toggle-baselines').click();
  await page.locator('.pr-baseline__item--check').nth(0).click();
  await page.getByTestId('baseline-compare').click();
  // The default row points at the checked report — comparison is live.
  await expect(page.getByTestId('aside-baseline-select')).toHaveAttribute('data-value', 'demo-recent-1');
  // Default side is Cube (aic): every row carries ONE bar; emulate rows have no
  // in-bar time, so the delta paints in the same value slot by itself.
  await expect(page.getByTestId('pipe-side-toggle')).toBeVisible();
  const cubeRow = page.locator('.pr-pipe-row').first();
  await expect(cubeRow).toBeVisible();
  await expect(cubeRow.locator('.pr-pipe-row__track')).toHaveCount(1);
  await expect(cubeRow.locator('.pr-pipe-row__pct')).toHaveCount(1);
  await expect(cubeRow.locator('[data-testid="pipe-absolute"]')).toHaveCount(0);
  const cubeDelta = cubeRow.locator('[data-testid^="pipe-diff-"]');
  await expect(cubeDelta).toBeVisible();
  const baseA = await cubeDelta.locator('.pr-diff__text').textContent();
  expect(baseA).toMatch(/^\d+\.\d{2}%$/);
  // Switching the operator visibly changes the cube delta.
  await page.getByTestId('aside-baseline-operator-select').getByRole('button').click();
  await page.getByTestId('aside-baseline-operator-option-gelu').click();
  await expect
    .poll(async () => cubeDelta.locator('.pr-diff__text').textContent())
    .not.toBe(baseA);
});

/** The unit-control badge rule (PR-MEMTOP-027): every control badge is the same white circle,
 *  the confirmed 4.7-unit size enlarged by one third (× 4/3), centred on its value's x and
 *  hanging below the value's centre on the fitted `12`-unit row pitch (`≤ 12` when a shallow
 *  box shrinks the stack, PR-MEMTOP-031). */
const TOPO_BADGE_SIZE = (4.7 * 4) / 3;
const TOPO_BADGE_MAX_PITCH = 12;

test('PR-E2E-026: multiple comparison rows paint only the first inline; hover lists every baseline', async ({ page }) => {
  await page.goto('/?fixture=vector_muladd');
  // Check two demo baselines; 基线对比 starts the comparison with the first
  // checked one as the default row.
  await page.getByTestId('toggle-baselines').click();
  await page.locator('.pr-baseline__item--check').nth(0).click();
  await page.locator('.pr-baseline__item--check').nth(1).click();
  await page.getByTestId('baseline-compare').click();
  await expect(page.getByTestId('stats-baseline-row-1')).toBeVisible();
  await expect(page.getByTestId('aside-baseline-select')).toHaveAttribute('data-value', 'demo-recent-1');

  // + adds a second row: the same report with its NEXT operator — the cap is the
  // sum of the operator counts across the checked baselines, not the baseline count.
  await page.getByTestId('baseline-row-add').click();
  await expect(page.getByTestId('stats-baseline-row-2')).toBeVisible();
  await expect(page.getByTestId('aside-baseline-2-select')).toHaveAttribute('data-value', 'demo-recent-1');
  await expect(page.getByTestId('aside-baseline-operator-2-select')).toHaveAttribute('data-value', 'matmul_t');
  // The first row is the primary and cannot be removed (第一条不删除).
  await expect(page.getByTestId('baseline-row-remove-1')).toHaveCount(0);
  // Both demo baselines carry eight operators each, so the + stays open.
  await expect(page.getByTestId('baseline-row-add')).toBeEnabled();

  // − removes the second row and re-enables the +.
  await page.getByTestId('baseline-row-remove-2').click();
  await expect(page.getByTestId('stats-baseline-row-2')).toHaveCount(0);
  await expect(page.getByTestId('baseline-row-add')).toBeEnabled();

  // Add it back; hovering the primary inline badge lists the current value +
  // EVERY row's own value and delta (the other operators live only here).
  await page.getByTestId('baseline-row-add').click();
  await expect(page.getByTestId('stats-baseline-row-2')).toBeVisible();
  await expect(page.getByTestId('aside-baseline-operator-2-select')).toHaveAttribute('data-value', 'matmul_t');
  await expect(page.getByTestId('baseline-row-add')).toBeEnabled();
  const badge = page.getByTestId('stats-duration-diff');
  await expect(badge).toBeVisible();
  await badge.hover();
  const tipRows = page.locator('[data-testid^="baseline-compare-tip-row-"]');
  await expect
    .poll(async () => tipRows.count())
    .toBe(3);
  await expect(tipRows.nth(0)).toContainText('当前');
  for (const i of [1, 2]) {
    await expect(tipRows.nth(i)).toContainText('基线');
    await expect(tipRows.nth(i).locator('.pr-diff__text')).not.toHaveText('0.00');
  }
  // The first row still paints the primary inline delta.
  await expect(badge).toHaveClass(/pr-diff--(increase|decrease)/);

  // The PIPE delta chips join the same popup (Cube / Vector rows included):
  // the chip is interactive even though the value line is pointer-transparent.
  const pipeChip = page.locator('.pr-pipe-row [data-testid^="pipe-diff-"]').first();
  await pipeChip.hover();
  await expect(page.getByTestId('baseline-compare-tip')).toBeVisible();
  const pipeTipRows = page.locator('[data-testid^="baseline-compare-tip-row-"]');
  await expect.poll(async () => pipeTipRows.count()).toBe(3);
  await expect(pipeTipRows.first()).toContainText('当前');
  await expect(pipeTipRows.nth(1)).toContainText('基线');

  // A third checked baseline adds its operators to the pool; the next add still
  // walks the first report's remaining operators before moving on.
  await page.getByTestId('toggle-baselines').click();
  await page.locator('.pr-baseline__item--check').nth(2).click();
  await expect(page.getByTestId('baseline-row-add')).toBeEnabled();
  await page.getByTestId('baseline-row-add').click();
  await expect(page.getByTestId('stats-baseline-row-3')).toBeVisible();
  await expect(page.getByTestId('aside-baseline-3-select')).toHaveAttribute('data-value', 'demo-recent-1');
  await expect(page.getByTestId('aside-baseline-operator-3-select')).toHaveAttribute('data-value', 'add_n');
  await expect(page.getByTestId('baseline-row-add')).toBeEnabled();
});

test('PR-STATS-061b: widening restores the report text first, then the operator value', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto('/?fixture=sample');
  await expect(page.getByTestId('playground-ready')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('toggle-baselines').click();
  // demo-recent-5 has the longest derived title (roofline_multi.npu-rep …),
  // so the report value is genuinely trimmed at the default well. demo-recent-2
  // joins as a second row with a DIFFERENT, shorter report name.
  await page.locator('.pr-baseline__item--check').nth(4).click();
  await page.locator('.pr-baseline__item--check').nth(1).click();
  await page.getByTestId('baseline-compare').click();
  await expect(page.getByTestId('stats-baseline-bar')).toBeVisible();
  await page.getByTestId('baseline-row-add').click();
  await expect(page.getByTestId('stats-baseline-row-2')).toBeVisible();
  await page.getByTestId('aside-baseline-2-select').getByRole('button').click();
  await page.getByTestId('aside-baseline-2-option-demo-recent-2').click();

  /** The operator's left border, field-relative, per row: one column or not. */
  const operatorLefts = () =>
    page.evaluate(() =>
      [...document.querySelectorAll('[data-testid^="stats-baseline-row-"]')].map((row) => {
        const field = row.querySelector('.pr-aside__baseline-field')!.getBoundingClientRect();
        const cap = row
          .querySelector('.pr-aside__baseline-sub--operator .pr-aside__baseline-k')!
          .getBoundingClientRect();
        return +(cap.left - field.left).toFixed(1);
      }),
    );

  /** Field-relative geometry: how much of each dropdown's text is cut, how
   *  wide the controls themselves are, and whether the operator control
   *  stretches with the field (it must not). */
  const measure = () =>
    page.evaluate(() => {
      const row = document.querySelector('[data-testid="stats-baseline-row-1"]')!;
      const field = row.querySelector('.pr-aside__baseline-field')!;
      const rep = row.querySelector('.pr-aside__baseline-sub--report')!;
      const op = row.querySelector('.pr-aside__baseline-sub--operator')!;
      const repLabel = rep.querySelector('.pr-metric-select__label') as HTMLElement;
      const opLabel = op.querySelector('.pr-metric-select__label') as HTMLElement;
      const repSel = rep.querySelector('.pr-metric-select__trigger')!;
      const opSel = op.querySelector('.pr-metric-select__trigger')!;
      const caption = op.querySelector('.pr-aside__baseline-k')!;
      const f = field.getBoundingClientRect();
      const s = repSel.getBoundingClientRect();
      const r = rep.getBoundingClientRect();
      const o = caption.getBoundingClientRect();
      return {
        fieldW: f.width,
        reportSelectW: s.width,
        reportLabelClip: Math.max(0, repLabel.scrollWidth - repLabel.clientWidth),
        operatorLabelClip: Math.max(0, opLabel.scrollWidth - opLabel.clientWidth),
        operatorSelW: opSel.getBoundingClientRect().width,
        reportVisibleRight: Math.min(s.right, r.right) - f.left,
        gapSelectToOperator: o.left - Math.min(s.right, r.right),
        operatorLeft: o.left - f.left,
        spaceAfterSelect: f.right - 12 - opSel.getBoundingClientRect().right,
      };
    });

  const trim = await measure();
  // Default well: the long report title is trimmed; the operator value is whole.
  expect(trim.reportLabelClip).toBeGreaterThan(0);
  expect(trim.operatorLabelClip).toBe(0);
  expect(trim.gapSelectToOperator).toBeLessThanOrEqual(29);
  // The 算子 columns stand one under another despite the different report names.
  const trimLefts = await operatorLefts();
  expect(trimLefts).toHaveLength(2);
  expect(trimLefts[0]).toBeCloseTo(trimLefts[1], 0);

  // Widening the aside completes the REPORT text FIRST. The operator control
  // keeps its content width — it never stretches with the spare pixels.
  const dragSplitter = async (dx: number) => {
    const box = await page.getByTestId('aside-resize-handle').boundingBox();
    await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
    await page.mouse.down();
    await page.mouse.move(box!.x + box!.width / 2 + dx, box!.y + box!.height / 2, { steps: 12 });
    await page.mouse.up();
  };
  await dragSplitter(-260);
  await expect
    .poll(async () => (await measure()).reportLabelClip, { timeout: 10_000 })
    .toBe(0);
  const widened = await measure();
  expect(widened.reportSelectW).toBeGreaterThan(trim.reportSelectW + 10);
  expect(widened.operatorSelW).toBeCloseTo(trim.operatorSelW, 0);
  expect(widened.operatorLeft).toBeGreaterThan(trim.operatorLeft + 10);
  expect(widened.gapSelectToOperator).toBeCloseTo(28, 0);
  // The rest of the width stays after the operator, not inside either control.
  expect(widened.spaceAfterSelect).toBeGreaterThan(100);
  // The widened row keeps the shared operator column too.
  const widenedLefts = await operatorLefts();
  expect(widenedLefts[0]).toBeCloseTo(widenedLefts[1], 0);

  // Only now does a longer operator value get its room: layernorm reads in
  // full, and the report stays complete.
  await page.getByTestId('aside-baseline-operator-select').getByRole('button').click();
  await page.getByTestId('aside-baseline-operator-option-layernorm').click();
  const longer = await measure();
  expect(longer.operatorSelW).toBeGreaterThan(widened.operatorSelW + 10);
  expect(longer.operatorLeft).toBeCloseTo(widened.operatorLeft, 0);
  expect(longer.operatorLabelClip).toBe(0);
  expect(longer.reportLabelClip).toBe(0);

  // Squeezing trims the REPORT first while the operator value stays whole.
  await page.setViewportSize({ width: 1000, height: 900 });
  await expect
    .poll(async () => (await measure()).reportLabelClip, { timeout: 10_000 })
    .toBeGreaterThan(0);
  const mid = await measure();
  expect(mid.operatorLabelClip).toBe(0);
  expect(mid.reportVisibleRight).toBeLessThanOrEqual(mid.operatorLeft);
});

test('PR-E2E-025: memory topology node percentages paint in-place baseline badges', async ({ page }) => {
  test.setTimeout(120_000);
  // sample.lite.rep is drawable (three in-box plates + an L2 peak), so every node
  // percentage has something to diff once a baseline is selected.
  await page.goto('/?fixture=sample');
  await expect(page.getByTestId('playground-ready')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('stats-topology')).toBeVisible({ timeout: 30_000 });

  const topology = page.getByTestId('stats-topology');
  const badges = topology.locator('[data-testid^="topo-diff-"]');
  // No baseline: zero badge nodes - the un-compared DOM is exactly the old diagram.
  await expect(badges).toHaveCount(0);

  // Check every demo baseline (DEMO-DIFF RULE: every baseline must show every badgeable
  // element, with both tones at once).
  await page.getByTestId('toggle-baselines').click();
  const checkRows = page.locator('.pr-baseline__item--check');
  for (let i = 0; i < DEMO_RECENT_BASELINES.length; i++) {
    await checkRows.nth(i).click();
    await expect(checkRows.nth(i).locator('input')).toBeChecked();
  }
  await page.getByTestId('baseline-compare').click();
  await page.getByTestId('aside-baseline-select').getByRole('button').click();
  await page.locator('[data-testid="aside-baseline-option-demo-recent-1"]').click();
  await expect(page.getByTestId('aside-baseline-select')).toHaveAttribute(
    'data-value',
    'demo-recent-1',
  );

  // Node badges appear: one per comparable node percentage, never on an edge (GB/s) value.
  await expect(badges.first()).toBeVisible({ timeout: 15_000 });
  const allTones = new Set<string>();
  const titlesPerBaseline = new Set<string>();
  for (const id of DEMO_RECENT_BASELINES.map((b) => b.id)) {
    await page.getByTestId('aside-baseline-select').getByRole('button').click();
    await page.getByTestId(`aside-baseline-option-${id}`).click();
    await expect(page.getByTestId('aside-baseline-select')).toHaveAttribute('data-value', id);
    await expect(badges.first()).toBeVisible({ timeout: 15_000 });
    const badgeIds = await badges.evaluateAll((els) =>
      els.map((el) => el.getAttribute('data-testid') ?? ''),
    );
    // sample carries six in-box plates + the L2 peak - all seven must badge.
    expect(badgeIds.length).toBe(7);
    for (const bid of badgeIds) {
      expect(bid).toMatch(
        /^topo-diff-(aiv_scalar|vec|cube|simt|aic_scalar|aiv_scalar_unit)-\d+$|^topo-diff-l2-peak$/,
      );
    }
    for (const badge of await badges.all()) {
      const cls = (await badge.getAttribute('class')) ?? '';
      if (cls.includes('pr-topo__diff--increase')) allTones.add('increase');
      if (cls.includes('pr-topo__diff--decrease')) allTones.add('decrease');
      // The SVG paints ONLY the arrow: no numbers, and no native <title> — the
      // custom popup is the only tooltip (two would paint at once).
      await expect(badge.locator('text')).toHaveCount(0);
      await expect(badge.locator('title')).toHaveCount(0);
    }
    const summaryText = (await topology.locator('.pr-topo__sr').textContent()) ?? '';
    const deltas = summaryText.match(/\((增加|减少|Increased|Decreased) [^)]+\)/g) ?? [];
    expect(deltas.length).toBe(7);
    for (const delta of deltas) expect(delta).not.toContain('0.00%');
    titlesPerBaseline.add(summaryText);
  }
  // Every baseline shows both tones at once, and values vary baseline-to-baseline.
  expect([...allTones].sort()).toEqual(['decrease', 'increase']);
  expect(titlesPerBaseline.size).toBeGreaterThan(1);

  // Hovering the block's invisible hover COLUMN (one rect over the title, the
  // percentage and the badge) shows the popup with the current percentage +
  // the baseline row.
  const firstBadgeId = (await badges.first().getAttribute('data-testid')) ?? '';
  const firstHitTestId = firstBadgeId.replace(/^topo-diff-/, 'topo-hit-');
  const firstControlTestId =
    firstBadgeId === 'topo-diff-l2-peak'
      ? 'unit-control-peak'
      : `unit-control-${firstBadgeId.replace(/^topo-diff-/, '').replace(/-\d+$/, '')}`;
  const hit = page.getByTestId(firstHitTestId);
  await hit.hover();
  const compareTip = page.getByTestId('topology-compare-tip');
  await expect(compareTip).toBeVisible();
  // ONE hover column: moving between its rows (title -> value -> badge) keeps
  // the popup up — it must not flicker (no leave/enter inside the column).
  const hitBox = await hit.boundingBox();
  expect(hitBox).toBeTruthy();
  for (const dy of [0.2, 0.5, 0.8]) {
    await page.mouse.move(hitBox!.x + hitBox!.width / 2, hitBox!.y + hitBox!.height * dy);
    await expect(compareTip).toBeVisible();
  }
  // The control's cover OUTSIDE the column stays click-through for the heat
  // unit / the diagram: the whole control is not a live group, so a corner
  // hover closes the popup (PR-MEMTOP-021).
  const controlBox = await page.getByTestId(firstControlTestId).boundingBox();
  expect(controlBox).toBeTruthy();
  await page.mouse.move(controlBox!.x + 1, controlBox!.y + 1);
  await expect(compareTip).toHaveCount(0);
  await hit.hover();
  await expect(compareTip).toBeVisible();
  const tipRows = page.locator('[data-testid^="topology-compare-tip-row-"]');
  await expect(tipRows.first()).toContainText('当前');
  await expect(tipRows.first()).toContainText('%');
  await expect(tipRows.nth(1)).toContainText('基线');
  await page.mouse.move(0, 0);
  await expect(compareTip).toHaveCount(0);

  // The memory 详情 lists paint the same delta badges (PR-STATS-056).
  await page.getByTestId('topology-details').click();
  await expect(page.getByTestId('summary-category-list')).toBeVisible();
  await expect(page.locator('[data-testid^="summary-field-diff-"]').first()).toBeVisible({ timeout: 15_000 });
  const detailsBadgeCount = await page.locator('[data-testid^="summary-field-diff-"]').count();
  expect(detailsBadgeCount).toBeGreaterThanOrEqual(4);
  // Close the overlay so the in-place switch sampling below runs on the stack.
  await page.getByTestId('stats-aside-back').click();
  await expect(page.getByTestId('summary-category-list')).toHaveCount(0);

  // The badge rule (PR-MEMTOP-027): the WHITE circle is centred on its value's x (horizontal
  // centre), hangs BELOW the value, prints no numbers, and its bottom stays INSIDE the element
  // frame. Chrome units map to CSS px through the svg's own screen CTM, so it holds at zoom.
  const geometry = await topology.evaluate((root) => {
    const svg = root.querySelector('.pr-topo__svg') as SVGSVGElement;
    const ctm = svg.getScreenCTM()!;
    const scale = Math.abs(ctm.d);
    const toChromeY = (cssY: number): number => (cssY - ctm.f) / scale;
    const valueTestid = (id: string): string =>
      id === 'topo-diff-l2-peak' ? 'node-l2-peak' : id.replace(/^topo-diff-/, 'plate-');
    const values = new Map(
      [
        ...root.querySelectorAll(
          '[data-testid^="plate-"], [data-testid="node-l2-peak"]',
        ),
      ].map((t) => {
        const bb = t.getBoundingClientRect();
        return [
          t.getAttribute('data-testid') ?? '',
          {
            x: bb.left + bb.width / 2,
            centreY: (bb.top + bb.bottom) / 2,
            yAttr: Number(t.getAttribute('y') ?? '0'),
          },
        ] as [string, { x: number; centreY: number; yAttr: number }];
      }),
    );
    const badges = [...root.querySelectorAll('[data-testid^="topo-diff-"]')].map((g) => {
      const id = g.getAttribute('data-testid') ?? '';
      const node =
        id === 'topo-diff-l2-peak' ? 'l2-peak' : (id.match(/^topo-diff-(.+?)-\d+$/)?.[1] ?? '');
      const rect = g.querySelector('rect') as SVGRectElement;
      const arrow = g.querySelector('path') as SVGPathElement;
      const rbb = rect.getBoundingClientRect();
      const v = values.get(valueTestid(id))!;
      return {
        id,
        node,
        centreX: rbb.left + rbb.width / 2,
        valueX: v.x,
        badgeTop: rbb.top,
        valueCentreY: v.centreY,
        badgeBottom: rbb.bottom,
        diameterChrome: rbb.width / scale,
        badgeCentreChrome: toChromeY(rbb.top + rbb.height / 2),
        valueYAttr: v.yAttr,
        fill: getComputedStyle(rect).fill,
        hasText: g.querySelector('text') !== null,
        arrowSubpaths: (arrow.getAttribute('d') ?? '').match(/M/g)?.length ?? 0,
      };
    });
    return { scale, badges };
  });

  // sample carries the six in-box unit controls plus the L2 peak.
  expect(geometry.badges).toHaveLength(7);
  for (const b of geometry.badges) {
    // (a) ONE control badge size, centred under the value on the fitted row pitch.
    expect(b.diameterChrome, `badge ${b.id} circle diameter`).toBeCloseTo(TOPO_BADGE_SIZE, 1);
    const badgePitch = b.badgeCentreChrome - b.valueYAttr;
    expect(badgePitch, `badge ${b.id} centre below the value`).toBeGreaterThan(0);
    expect(badgePitch, `badge ${b.id} fitted row pitch`).toBeLessThanOrEqual(
      TOPO_BADGE_MAX_PITCH + 0.05,
    );
    expect(Math.abs(b.centreX - b.valueX), `badge ${b.id} centred on its value`).toBeLessThanOrEqual(
      0.8 * geometry.scale,
    );
    // (b) Below the value.
    expect(b.badgeTop, `badge ${b.id} sits below the value`).toBeGreaterThanOrEqual(
      b.valueCentreY - 0.1,
    );
    // (c) Arrow only, white circle, full two-subpath arrow.
    expect(b.hasText, `badge ${b.id} has no inline numbers`).toBe(false);
    expect(b.fill).toBe('rgb(255, 255, 255)');
    expect(b.arrowSubpaths).toBe(2);
  }

  // EVERY block gets the same four badges with large, both-tone deltas: the
  // demo glue seeds per-block PipeUtilization / L2Cache rows, so a picked block
  // no longer depends on which blocks the baseline fixture happened to share.
  const blockSelect = page.getByTestId('pipe-block-select');
  await expect(blockSelect).toBeVisible();
  await blockSelect.locator('.pr-metric-select__trigger').click();
  const blockIds = await page
    .locator('[data-testid^="pipe-block-option-"]')
    .evaluateAll((els) =>
      els
        .map((el) => el.getAttribute('data-testid')?.replace('pipe-block-option-', '') ?? '')
        .filter(Boolean),
    );
  await page.keyboard.press('Escape');
  expect(blockIds.length).toBeGreaterThan(1);
  for (const block of blockIds) {
    await blockSelect.locator('.pr-metric-select__trigger').click();
    await page.locator(`[data-testid="pipe-block-option-${block}"]`).click();
    await expect(badges).toHaveCount(7);
    const blockTones = await badges.evaluateAll((els) =>
      els.map((el) =>
        (el.getAttribute('class') ?? '').includes('pr-topo__diff--increase')
          ? 'increase'
          : 'decrease',
      ),
    );
    expect(new Set(blockTones).size, `block ${block} both tones`).toBe(2);
    const blockSummary = (await topology.locator('.pr-topo__sr').textContent()) ?? '';
    // The CURRENT L2 peak of a picked block may legitimately read 0.00%; only
    // the DELTA fragments must stay off the suppressed zero.
    const blockDeltas = blockSummary.match(/\((增加|减少|Increased|Decreased) [^)]+\)/g) ?? [];
    expect(blockDeltas.length).toBe(7);
    for (const delta of blockDeltas) expect(delta).not.toContain('0.00%');
  }

  // Switching the aside Operator repaints the badge deltas in place. The badges
  // carry no native <title> (the custom popup is the only tooltip), so the
  // hidden summary is the readable twin of the delta set.
  const titlesNow = async (): Promise<string[]> => [
    (await topology.locator('.pr-topo__sr').textContent()) ?? '',
  ];
  const beforeOperator = (await titlesNow()).join(',');
  await page.getByTestId('aside-baseline-operator-select').getByRole('button').click();
  await page.getByTestId('aside-baseline-operator-option-gelu').click();
  await expect(page.getByTestId('aside-baseline-operator-select')).toHaveAttribute(
    'data-value',
    'gelu',
  );
  await expect.poll(async () => (await titlesNow()).join(',')).not.toBe(beforeOperator);

  // Back to the default operator: a baseline switch re-defaults to it anyway (PR-E2E-023),
  // so keeping it fixed here makes the next delta clearly a BASELINE difference, not the
  // operator reset.
  await page.getByTestId('aside-baseline-operator-select').getByRole('button').click();
  await page.getByTestId('aside-baseline-operator-option-matmul').click();
  await expect(page.getByTestId('aside-baseline-operator-select')).toHaveAttribute(
    'data-value',
    'matmul',
  );

  // A baseline SWITCH is an in-place update: sample every animation frame while the host
  // adapts the next selection - the badge nodes must never leave the DOM (no tear-down).
  // The sampled set is the badges present both before and after the switch (a delta that
  // legitimately becomes zero may drop its own node, per the panel's suppression rule).
  const idsNow = async (): Promise<string[]> =>
    badges.evaluateAll((els) => els.map((el) => el.getAttribute('data-testid') ?? ''));
  const idsBefore = await idsNow();
  const beforeSwitch = (await titlesNow()).join(',');
  await page.evaluate(() => {
    (window as unknown as { __topoBadgeSamples: string[][] }).__topoBadgeSamples = [];
    (window as unknown as { __topoBadgeSampling: boolean }).__topoBadgeSampling = true;
    const tick = () => {
      if (!(window as unknown as { __topoBadgeSampling: boolean }).__topoBadgeSampling) return;
      (window as unknown as { __topoBadgeSamples: string[][] }).__topoBadgeSamples.push(
        [...document.querySelectorAll('[data-testid^="topo-diff-"]')].map(
          (el) => el.getAttribute('data-testid') ?? '',
        ),
      );
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await page.getByTestId('aside-baseline-select').getByRole('button').click();
  await page.locator('[data-testid="aside-baseline-option-demo-recent-2"]').click();
  await expect
    .poll(async () => page.getByTestId('aside-baseline-select').getAttribute('data-value'))
    .toBe('demo-recent-2');
  // Different baselines paint different deltas on the same nodes.
  await expect.poll(async () => (await titlesNow()).join(',')).not.toBe(beforeSwitch);
  const topoSettledAt = await page.evaluate(
    () => (window as unknown as { __topoBadgeSamples: string[][] }).__topoBadgeSamples.length,
  );
  await expect
    .poll(async () =>
      page.evaluate(
        () => (window as unknown as { __topoBadgeSamples: string[][] }).__topoBadgeSamples.length,
      ),
    )
    .toBeGreaterThan(topoSettledAt + 5);
  const samples = await page.evaluate(() => {
    (window as unknown as { __topoBadgeSampling: boolean }).__topoBadgeSampling = false;
    return (window as unknown as { __topoBadgeSamples: string[][] }).__topoBadgeSamples;
  });
  const idsAfter = await idsNow();
  const persisted = idsBefore.filter((id) => idsAfter.includes(id));
  expect(persisted.length).toBeGreaterThanOrEqual(2);
  expect(samples.length).toBeGreaterThan(5);
  for (const frame of samples) {
    for (const id of persisted) expect(frame).toContain(id);
  }

  // Unchecking the selected report drops its row; 基线对比 reapplies the
  // remaining checked set and re-defaults the row, so the badges stay. Clearing
  // every baseline and applying removes the comparison bar and the badges.
  // (The details click above closed the picker popover - reopen it.)
  await page.getByTestId('toggle-baselines').click();
  await expect(page.locator('.pr-baseline__item--check')).toHaveCount(8);
  // The in-place sampling above left demo-recent-2 selected - uncheck it
  // (the row is removed immediately, which prunes its comparison row).
  await page.locator('.pr-baseline__item--check').nth(1).click();
  await page.getByTestId('baseline-compare').click();
  await expect(page.getByTestId('aside-baseline-select')).toHaveAttribute('data-value', 'demo-recent-1');
  await expect(badges.first()).toBeVisible();
  // Compare closes the picker — reopen it before clearing the checked set.
  await page.getByTestId('toggle-baselines').click();
  await expect(page.getByTestId('baselines-popover')).toBeVisible();
  const checkedRows = page.locator('.pr-baseline__item--check:has(input:checked)');
  while ((await checkedRows.count()) > 0) {
    await checkedRows.first().click();
  }
  await expect(page.getByTestId('stats-baseline-bar')).toHaveCount(0);
  await expect.poll(async () => badges.count()).toBe(0);
});

type LayoutBox = { x: number; y: number; width: number; height: number };

function expectLayoutDisjoint(items: { name: string; box: LayoutBox }[]): void {
  for (let i = 0; i < items.length; i += 1) {
    for (let j = i + 1; j < items.length; j += 1) {
      const a = items[i]!;
      const b = items[j]!;
      const overlapX = Math.min(a.box.x + a.box.width, b.box.x + b.box.width) - Math.max(a.box.x, b.box.x);
      const overlapY = Math.min(a.box.y + a.box.height, b.box.y + b.box.height) - Math.max(a.box.y, b.box.y);
      expect(overlapX > 1 && overlapY > 1, `${a.name} overlaps ${b.name}`).toBe(false);
    }
  }
}

function expectLayoutInside(inner: LayoutBox, outer: LayoutBox, name: string, tolerance = 1): void {
  expect(inner.x, `${name} left`).toBeGreaterThanOrEqual(outer.x - tolerance);
  expect(inner.y, `${name} top`).toBeGreaterThanOrEqual(outer.y - tolerance);
  expect(inner.x + inner.width, `${name} right`).toBeLessThanOrEqual(outer.x + outer.width + tolerance);
  expect(inner.y + inner.height, `${name} bottom`).toBeLessThanOrEqual(outer.y + outer.height + tolerance);
}

async function contentBoxWidth(locator: Locator): Promise<number> {
  return locator.evaluate((el) => {
    const node = el as HTMLElement;
    const range = document.createRange();
    range.selectNodeContents(node);
    const style = getComputedStyle(node);
    return (
      range.getBoundingClientRect().width +
      parseFloat(style.paddingLeft) +
      parseFloat(style.paddingRight) +
      parseFloat(style.borderLeftWidth) +
      parseFloat(style.borderRightWidth)
    );
  });
}

async function openSourceDiffCompare(page: Page, path = '/?fixture=source-diff'): Promise<void> {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(path);
  await expect(page.getByTestId('profiling-report')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('toggle-baselines').click();
  await page.locator('.pr-baseline__item', { hasText: 'source-diff mid' }).first().click();
  await page.getByTestId('baselines-close').click();
  await expect(page.getByTestId('baselines-popover')).toBeHidden();
  await page.getByTestId('tab-source').click();
  await page.getByTestId('compare-enter').click();
  await expect(page.getByTestId('source-diff-view')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('source-diff-workspace-pick-right')).toBeVisible({ timeout: 15_000 });
}

test('PR-SOURCE-049: source toolbar wraps controls inside the 640px viewport without overlap', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/');
  await expect(page.getByTestId('profiling-report')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('tab-source').click();
  await expect(page.getByTestId('source-view')).toBeVisible({ timeout: 15_000 });
  await page.setViewportSize({ width: 640, height: 900 });
  const host = page.getByTestId('source-chrome-host');
  const toolbar = page.getByTestId('source-view-toolbar');
  await expect(toolbar).toBeVisible();
  await expect.poll(async () => (await toolbar.boundingBox())?.height ?? 0).toBeGreaterThan(28);
  const hostBox = (await host.boundingBox())!;
  const toolbarBox = (await toolbar.boundingBox())!;
  expect(hostBox).not.toBeNull();
  expect(toolbarBox).not.toBeNull();

  const viewField = toolbar.locator('.pr-source-view__field').first();
  const search = toolbar.locator('.pr-toolbar__search');
  const actions = toolbar.getByTestId('source-toolbar-actions');
  for (const locator of [viewField, search, actions, toolbar.getByTestId('source-view-select'), toolbar.getByTestId('source-search')]) {
    await expect(locator).toBeVisible();
  }
  const controls = [
    { name: 'View field', locator: viewField },
    { name: 'search', locator: search },
    { name: 'actions', locator: actions },
  ].map(({ name, locator }) => ({ name, box: null as LayoutBox | null, locator }));
  for (const control of controls) {
    const box = await control.locator.boundingBox();
    expect(box, control.name).not.toBeNull();
    control.box = box!;
    expectLayoutInside(box!, toolbarBox, control.name);
    expectLayoutInside(box!, hostBox, control.name);
  }
  expectLayoutDisjoint(controls.map(({ name, box }) => ({ name, box: box! })));

  const fieldBox = (await viewField.boundingBox())!;
  expect(fieldBox.width).toBeGreaterThanOrEqual(44);
  const actionsBox = (await actions.boundingBox())!;
  const buttons = actions.locator('button');
  await expect(buttons).toHaveCount(7);
  const buttonBoxes: { name: string; box: LayoutBox }[] = [];
  for (let i = 0; i < 7; i += 1) {
    const button = buttons.nth(i);
    await expect(button).toBeVisible();
    const box = (await button.boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(28);
    expect(box.height).toBeGreaterThanOrEqual(28);
    expectLayoutInside(box, actionsBox, `action ${i}`);
    buttonBoxes.push({ name: `action ${i}`, box });
  }
  expectLayoutDisjoint(buttonBoxes);
  const searchBox = (await search.boundingBox())!;
  const inputBox = (await toolbar.getByTestId('source-search').boundingBox())!;
  expectLayoutInside(inputBox, searchBox, 'search input');
});

test('PR-SOURCE-031: import source pick keeps natural width with 96px floor in one-line, wrapped, and narrow rows', async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto('/');
  await expect(page.getByTestId('profiling-report')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('tab-source').click();
  const sourceView = page.getByTestId('source-view');
  await expect(sourceView).toBeVisible({ timeout: 15_000 });
  await expect(sourceView).toHaveAttribute('data-pane-bars', 'one');
  const pick = page.getByTestId('source-workspace-hint');
  const bar = page.getByTestId('source-pane-bar').first();
  await expect(pick).toBeVisible();
  const zhBox = (await pick.boundingBox())!;
  const zhBarBox = (await bar.boundingBox())!;
  expect(Math.abs(zhBox.width - 96)).toBeLessThanOrEqual(1.5);
  expect(zhBarBox.width - zhBox.width).toBeGreaterThan(100);

  await page.goto('/?locale=en');
  await expect(page.getByTestId('profiling-report')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('tab-source').click();
  await expect(sourceView).toBeVisible({ timeout: 15_000 });
  await expect(sourceView).toHaveAttribute('data-pane-bars', 'one');
  const enPick = page.getByTestId('source-workspace-hint');
  await expect(enPick).toHaveText('Import source');
  const enNatural = Math.max(96, await contentBoxWidth(enPick));
  expect(enNatural).toBeGreaterThan(96);
  const enOneLineBox = (await enPick.boundingBox())!;
  const enOneLineBarBox = (await bar.boundingBox())!;
  expect(Math.abs(enOneLineBox.width - enNatural)).toBeLessThanOrEqual(1.5);
  expect(enOneLineBarBox.width - enOneLineBox.width).toBeGreaterThan(100);

  await page.setViewportSize({ width: 1024, height: 900 });
  await expect(sourceView).toHaveAttribute('data-pane-bars', 'two');
  await expect.poll(async () => (await enPick.boundingBox())?.width ?? 0).toBeLessThan(130);
  const enWrappedBox = (await enPick.boundingBox())!;
  const enWrappedBarBox = (await bar.boundingBox())!;
  expect(Math.abs(enWrappedBox.width - enNatural)).toBeLessThanOrEqual(1.5);
  expect(enWrappedBarBox.width - enWrappedBox.width).toBeGreaterThan(100);

  await page.setViewportSize({ width: 240, height: 900 });
  const enPickLabel = enPick.locator('.pr-source-view__workspace-pick-label');
  const enNarrowLabelState = await enPickLabel.evaluate((el) => {
    const node = el as HTMLElement;
    const cs = getComputedStyle(node);
    return {
      overflow: cs.overflow,
      textOverflow: cs.textOverflow,
      whiteSpace: cs.whiteSpace,
      clientWidth: node.clientWidth,
      scrollWidth: node.scrollWidth,
    };
  });
  expect(enNarrowLabelState.overflow).toBe('hidden');
  expect(enNarrowLabelState.textOverflow).toBe('ellipsis');
  expect(enNarrowLabelState.whiteSpace).toBe('nowrap');
  expect(enNarrowLabelState.scrollWidth).toBeGreaterThan(enNarrowLabelState.clientWidth);

  // Only the Source bar carries the pick in Source and SASS, so zh-CN wraps at a narrower width.
  await page.setViewportSize({ width: 760, height: 900 });
  await page.goto('/');
  await expect(page.getByTestId('profiling-report')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('tab-source')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('tab-source').click();
  await expect(sourceView).toBeVisible({ timeout: 15_000 });
  await expect(sourceView).toHaveAttribute('data-pane-bars', 'two');
  const wrappedZhBox = (await pick.boundingBox())!;
  const wrappedZhBarBox = (await bar.boundingBox())!;
  expect(Math.abs(wrappedZhBox.width - 96)).toBeLessThanOrEqual(1.5);
  expect(wrappedZhBarBox.width - wrappedZhBox.width).toBeGreaterThan(100);

  for (const width of [260, 240]) {
    await page.setViewportSize({ width, height: 900 });
    await expect.poll(async () => (await pick.boundingBox())?.width ?? 0).toBeLessThan(96);
    const pickBox = (await pick.boundingBox())!;
    const barBox = (await bar.boundingBox())!;
    const inner = await bar.evaluate((el) => {
      const cs = getComputedStyle(el);
      const rect = el.getBoundingClientRect();
      const paddingLeft = parseFloat(cs.paddingLeft);
      const paddingRight = parseFloat(cs.paddingRight);
      return {
        left: rect.left + paddingLeft,
        right: rect.right - paddingRight,
        width: rect.width - paddingLeft - paddingRight,
      };
    });
    const nav = bar.locator('.pr-source-view__pane-bar-nav');
    const navBox = (await nav.boundingBox())!;
    const navTrigger = bar.getByTestId('source-navigate-by');
    await expect(navTrigger).toBeVisible();
    const expectedNavWidth = Math.min(44, inner.width);
    expect(Math.abs(navBox.width - expectedNavWidth), `nav width at ${width}`).toBeLessThanOrEqual(1.5);
    expect(navBox.width).toBeGreaterThanOrEqual(43.5);
    expect(navBox.x).toBeGreaterThanOrEqual(inner.left - 1);
    expect(navBox.x + navBox.width).toBeLessThanOrEqual(inner.right + 1);
    expectLayoutDisjoint([
      { name: 'navigate field', box: navBox },
      { name: 'workspace pick', box: pickBox },
    ]);
    const expectedWidth = Math.min(96, Math.max(0, inner.width - 54));
    expect(expectedWidth, `width ${width} shrinks below floor`).toBeLessThan(96);
    expect(Math.abs(pickBox.width - expectedWidth), `width ${width}`).toBeLessThanOrEqual(1.5);
    expect(pickBox.width).toBeLessThan(96);
    expect(pickBox.height).toBeGreaterThan(0);
    expect(pickBox.x).toBeGreaterThanOrEqual(inner.left - 1);
    expect(pickBox.x + pickBox.width).toBeLessThanOrEqual(inner.right + 1);
    expectLayoutInside(pickBox, barBox, `pick at ${width}`);
    await expect(pick).toBeVisible();
    const label = pick.locator('.pr-source-view__workspace-pick-label');
    const labelState = await label.evaluate((el) => {
      const node = el as HTMLElement;
      const cs = getComputedStyle(node);
      return {
        overflow: cs.overflow,
        textOverflow: cs.textOverflow,
        whiteSpace: cs.whiteSpace,
        clientWidth: node.clientWidth,
        scrollWidth: node.scrollWidth,
      };
    });
    expect(labelState.overflow).toBe('hidden');
    expect(labelState.textOverflow).toBe('ellipsis');
    expect(labelState.whiteSpace).toBe('nowrap');
  }
});

test('PR-SOURCE-031: wrapped pane bar without workspace pick lets Navigate By use the row', async ({ page }) => {
  await page.route('**/sudu/worker.js', (route) => route.abort());
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/');
  await expect(page.getByTestId('profiling-report')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('tab-source').click();
  const sourceView = page.getByTestId('source-view');
  await expect(sourceView).toBeVisible({ timeout: 15_000 });
  const bar = page.getByTestId('source-pane-bar').first();
  await expect(bar).toBeVisible();
  await expect(bar.locator('.pr-source-view__workspace-pick')).toHaveCount(0);
  await expect(bar).not.toHaveClass(/pr-source-view__pane-bar--has-pick/);
  for (const width of [400, 260]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(sourceView).toHaveAttribute('data-pane-bars', 'two');
    const nav = bar.locator('.pr-source-view__pane-bar-nav');
    const inner = await bar.evaluate((el) => {
      const cs = getComputedStyle(el);
      const rect = el.getBoundingClientRect();
      const paddingLeft = parseFloat(cs.paddingLeft);
      const paddingRight = parseFloat(cs.paddingRight);
      return {
        left: rect.left + paddingLeft,
        right: rect.right - paddingRight,
        width: rect.width - paddingLeft - paddingRight,
      };
    });
    await expect.poll(async () => (await nav.boundingBox())?.width ?? 0).toBeGreaterThan(width < 300 ? 90 : 150);
    const navBox = (await nav.boundingBox())!;
    expect(Math.abs(navBox.width - inner.width), `nav width at ${width}`).toBeLessThanOrEqual(1.5);
    expect(navBox.x).toBeGreaterThanOrEqual(inner.left - 1);
    expect(navBox.x + navBox.width).toBeLessThanOrEqual(inner.right + 1);
    await expect(bar.getByTestId('source-navigate-by')).toBeVisible();
  }
});

test('PR-DIFF-112: narrow compare diff pane bar wraps controls, ellipsizes captions, and preserves pick width', async ({ page }) => {
  await openSourceDiffCompare(page);
  await page.setViewportSize({ width: 400, height: 900 });
  const pane = page.getByTestId('source-diff-pane-right');
  await expect(pane).toBeVisible();
  await expect.poll(async () => (await pane.boundingBox())?.width ?? 0).toBeLessThan(190);
  const bar = pane.locator('.pr-src-diff-pane__bar');
  const pick = pane.getByTestId('source-diff-workspace-pick-right');
  const fileField = bar.locator('.pr-src-diff-pane__file');
  const navField = bar.locator('.pr-src-diff-pane__nav');
  for (const locator of [bar, pick, fileField, navField, pane.getByTestId('source-diff-file-right'), pane.getByTestId('source-diff-navigate-right')]) {
    await expect(locator).toBeVisible();
  }
  await expect(bar.locator(':scope > *').last()).toHaveAttribute('data-testid', 'source-diff-workspace-pick-right');
  const barBox = (await bar.boundingBox())!;
  const paneBox = (await pane.boundingBox())!;
  const pickBox = (await pick.boundingBox())!;
  const fileBox = (await fileField.boundingBox())!;
  const navBox = (await navField.boundingBox())!;
  expectLayoutDisjoint([
    { name: 'file field', box: fileBox },
    { name: 'navigate field', box: navBox },
    { name: 'workspace pick', box: pickBox },
  ]);
  for (const [name, box] of [['file field', fileBox], ['navigate field', navBox], ['workspace pick', pickBox]] as const) {
    expectLayoutInside(box, barBox, name);
    expectLayoutInside(box, paneBox, name);
  }
  expect(fileBox.width).toBeGreaterThanOrEqual(44);
  expect(navBox.width).toBeGreaterThanOrEqual(44);
  expect(fileBox.height).toBeGreaterThanOrEqual(27.5);
  expect(navBox.height).toBeGreaterThanOrEqual(27.5);
  const pickNatural = Math.max(96, await contentBoxWidth(pick));
  expect(pickNatural).toBe(96);
  expect(Math.abs(pickBox.width - pickNatural)).toBeLessThanOrEqual(1.5);
  expect(pickBox.width).toBeLessThanOrEqual(96 + 1.5);
  expect(pickBox.height).toBeGreaterThanOrEqual(27.5);
  for (const label of [fileField.locator('label'), navField.locator('label')]) {
    const state = await label.evaluate((el) => {
      const node = el as HTMLElement;
      const cs = getComputedStyle(node);
      return {
        overflow: cs.overflow,
        textOverflow: cs.textOverflow,
        whiteSpace: cs.whiteSpace,
        clientWidth: node.clientWidth,
        scrollWidth: node.scrollWidth,
      };
    });
    expect(state.overflow).toBe('hidden');
    expect(state.textOverflow).toBe('ellipsis');
    expect(state.whiteSpace).toBe('nowrap');
    expect(state.scrollWidth).toBeGreaterThan(state.clientWidth);
  }
  await expect(pick).toBeEnabled();
  await pick.click({ trial: true });

  await openSourceDiffCompare(page, '/?fixture=source-diff&locale=en');
  await page.setViewportSize({ width: 400, height: 900 });
  await expect(pane).toBeVisible();
  await expect.poll(async () => (await pane.boundingBox())?.width ?? 0).toBeLessThan(190);
  const enPick = pane.getByTestId('source-diff-workspace-pick-right');
  await expect(enPick).toBeVisible();
  await expect(enPick).toHaveText('Import source');
  await expect(enPick).toHaveAttribute('title', 'Import source');
  await expect(enPick).toHaveAttribute('aria-label', 'Import source');
  await expect(fileField.locator('label')).toHaveText('Source:');
  await expect(navField.locator('label')).toHaveText('Navigate By:');
  const enPickLabel = enPick.locator('.pr-src-diff-pane__workspace-pick-label');
  await expect(enPickLabel).toHaveText('Import source');
  const enLabelState = await enPickLabel.evaluate((el) => {
    const node = el as HTMLElement;
    const cs = getComputedStyle(node);
    return {
      overflow: cs.overflow,
      textOverflow: cs.textOverflow,
      whiteSpace: cs.whiteSpace,
    };
  });
  expect(enLabelState.overflow).toBe('hidden');
  expect(enLabelState.textOverflow).toBe('ellipsis');
  expect(enLabelState.whiteSpace).toBe('nowrap');
  await page.setViewportSize({ width: 320, height: 900 });
  await expect(pane).toBeVisible();
  await expect.poll(async () => {
    const state = await enPickLabel.evaluate((el) => {
      const node = el as HTMLElement;
      return {
        overflow: node.scrollWidth > node.clientWidth,
        clientWidth: node.clientWidth,
        scrollWidth: node.scrollWidth,
      };
    });
    return state.overflow;
  }).toBe(true);
  const enNarrowLabel = await enPickLabel.evaluate((el) => {
    const node = el as HTMLElement;
    return { clientWidth: node.clientWidth, scrollWidth: node.scrollWidth };
  });
  expect(enNarrowLabel.scrollWidth).toBeGreaterThan(enNarrowLabel.clientWidth);
});

test('PR-TOOLBAR-041/042: compare controls stay disjoint inside chrome host at 640px and exit keeps natural width', async ({ page }) => {
  await openSourceDiffCompare(page);
  await page.setViewportSize({ width: 640, height: 900 });
  const host = page.getByTestId('source-chrome-host');
  await expect(host).toBeVisible();
  await expect.poll(async () => (await host.boundingBox())?.width ?? 0).toBeLessThan(640);
  const hostBox = (await host.boundingBox())!;
  const title = host.locator('.pr-compare__title');
  const baseline = host.locator('.pr-compare__baseline');
  const field = host.locator('.pr-compare__field');
  const reportSelect = host.getByTestId('compare-report-select');
  const operatorSelect = host.getByTestId('compare-operator-select');
  const exit = host.getByTestId('compare-exit');
  const search = host.locator('.pr-compare__right .pr-toolbar__search');
  const actionIds = [
    'compare-find-next',
    'compare-find-prev',
    'compare-nav-highest',
    'compare-sort-asc',
    'compare-sort-desc',
    'compare-nav-lowest',
  ];
  const actionLocators = actionIds.map((id) => host.getByTestId(id));
  for (const locator of [title, baseline, field, reportSelect, operatorSelect, exit, search, host.getByTestId('compare-search'), ...actionLocators]) {
    await expect(locator).toBeVisible();
  }
  const controls = [
    { name: 'title', locator: title },
    { name: 'baseline', locator: baseline },
    { name: 'compare field', locator: field },
    { name: 'compare exit', locator: exit },
    { name: 'compare search', locator: search },
    ...actionLocators.map((locator, index) => ({ name: `compare action ${actionIds[index]}`, locator })),
  ];
  const items: { name: string; box: LayoutBox }[] = [];
  for (const { name, locator } of controls) {
    const box = (await locator.boundingBox())!;
    expectLayoutInside(box, hostBox, name);
    items.push({ name, box });
  }
  expectLayoutDisjoint(items);
  const fieldBox = (await field.boundingBox())!;
  expect(fieldBox.width).toBeGreaterThanOrEqual(44);
  expect(fieldBox.height).toBeGreaterThanOrEqual(27.5);
  const reportBox = (await reportSelect.boundingBox())!;
  const operatorBox = (await operatorSelect.boundingBox())!;
  expectLayoutInside(reportBox, fieldBox, 'report select');
  expectLayoutInside(operatorBox, fieldBox, 'operator select');
  expectLayoutDisjoint([
    { name: 'report select', box: reportBox },
    { name: 'operator select', box: operatorBox },
  ]);
  const captions = field.locator('.pr-compare__k');
  await expect(captions).toHaveCount(2);
  for (let i = 0; i < 2; i += 1) {
    await expect(captions.nth(i)).toBeVisible();
  }
  const searchBox = (await search.boundingBox())!;
  expectLayoutInside((await host.getByTestId('compare-search').boundingBox())!, searchBox, 'compare search input');
  const exitBox = (await exit.boundingBox())!;
  const exitNatural = await contentBoxWidth(exit);
  expect(exitNatural).toBeGreaterThan(0);
  expect(Math.abs(exitBox.width - exitNatural)).toBeLessThanOrEqual(1.5);
  expect(exitBox.width).toBeLessThan(100);
  expect(exitBox.height).toBeGreaterThanOrEqual(27.5);
  expect(exitBox.height).toBeLessThanOrEqual(29);
  const hostOverflow = await host.evaluate((el) => ({ scrollWidth: el.scrollWidth, clientWidth: el.clientWidth }));
  expect(hostOverflow.scrollWidth).toBeLessThanOrEqual(hostOverflow.clientWidth + 1);

  for (const width of [400, 360]) {
    await page.setViewportSize({ width, height: 900 });
    await expect.poll(async () => (await host.boundingBox())?.width ?? 0).toBeLessThan(width);
    const narrowHostBox = (await host.boundingBox())!;
    const groups = host.locator('.pr-compare__left, .pr-compare__right');
    await expect(groups).toHaveCount(2);
    for (let i = 0; i < 2; i += 1) {
      const group = groups.nth(i);
      const rows = await group.locator(':scope > *').evaluateAll((children) =>
        Array.from(new Set(children.map((child) => Math.round(child.getBoundingClientRect().top)))),
      );
      expect(rows.length, `group ${i} rows at ${width}`).toBeGreaterThan(1);
    }
    const narrowItems: { name: string; box: LayoutBox }[] = [];
    for (const { name, locator } of controls) {
      const box = (await locator.boundingBox())!;
      expectLayoutInside(box, narrowHostBox, `${name} at ${width}`);
      narrowItems.push({ name, box });
    }
    expectLayoutDisjoint(narrowItems.map(({ name, box }) => ({ name: `${name} at ${width}`, box })));
    const narrowExitBox = (await exit.boundingBox())!;
    const narrowExitNatural = await contentBoxWidth(exit);
    expect(Math.abs(narrowExitBox.width - narrowExitNatural), `exit width at ${width}`).toBeLessThanOrEqual(1.5);
    const narrowHostOverflow = await host.evaluate((el) => ({ scrollWidth: el.scrollWidth, clientWidth: el.clientWidth }));
    expect(narrowHostOverflow.scrollWidth).toBeLessThanOrEqual(narrowHostOverflow.clientWidth + 1);
  }
});
