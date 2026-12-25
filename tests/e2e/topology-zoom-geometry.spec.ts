import { test, expect, type Locator, type Page } from '@playwright/test';

/**
 * PR-MEMTOP-013's geometry, which no unit test can reach: jsdom has no layout, so the ratio of the
 * fit box to the diagram, and the distance the box can be panned, are only observable in a browser.
 *
 * The panel renders in two hosts with different pixel budgets — the stacked aside (a box that
 * already has the chrome's ratio) and the wide fullscreen overlay — and the invariant has to hold in
 * both: the visible *drawing* keeps 416:391, the fitted scale fills the box it was given, and the scroll
 * range covers exactly the diagram's own overflow rather than empty stage.
 */

const VIEW_X = 16;
const VIEW_Y = 16;
const CHROME_W = 416;
const CHROME_H = 391;
/** `scrollWidth` reports an integer, and the diagram's own edges land on fractions. */
const SLOP = 2;

/**
 * Every test here waits a tween out, so the suite pins the motion preference it is asserting: under
 * `prefers-reduced-motion: reduce` `animateProgress` lands the step synchronously, the panel never
 * paints `data-topo-zoom-animating="true"`, and the settle hook below has nothing to wait for — a
 * machine (or CI image) with OS reduced-motion would time the suite out rather than run it. The
 * reduce path itself is covered in jsdom (`PR-MEMTOP-019b`).
 *
 * Emulated on the page rather than asked for with `test.use`: a runner-level `reducedMotion` is
 * recorded by Playwright but does not reach the page's `matchMedia` here (measured — the page still
 * reports no reduce), and `matchMedia` is the reading the panel's own `prefersReducedMotion()` makes.
 */
test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
});

/**
 * The diagram's on-screen rectangle, mapped from visible viewBox units (16,16)–(432,407) through the `svg`'s own
 * CTM — the *drawing*, not the `svg` element around it, which letterboxes under
 * `preserveAspectRatio` when the element and the viewBox disagree.
 */
async function probe(panel: Locator) {
  return panel.evaluate((root, chrome) => {
    const frame = root.querySelector('.pr-topo__frame') as HTMLElement;
    const viewport = root.querySelector('[data-testid="topology-viewport"]') as HTMLElement;
    const svg = root.querySelector('.pr-topo__svg') as SVGSVGElement;
    const ctm = svg.getScreenCTM()!;
    const map = (x: number, y: number) => ({
      x: ctm.a * x + ctm.c * y + ctm.e,
      y: ctm.b * x + ctm.d * y + ctm.f,
    });
    const tl = map(chrome.x, chrome.y);
    const br = map(chrome.x + chrome.w, chrome.y + chrome.h);
    // Frame is the stable fit box (PR-MEMTOP-013b); the scrollport's border box matches it, but
    // classic bars shrink only `clientWidth` / `clientHeight`.
    const box = frame.getBoundingClientRect();
    const inkW = br.x - tl.x;
    const inkH = br.y - tl.y;
    return {
      box: { w: box.width, h: box.height },
      ink: { w: inkW, h: inkH },
      inkRatio: inkW / inkH,
      /** Fitted = the drawing reaches the box on at least one axis without overhanging either. */
      fitsInside: inkW <= box.width + chrome.slop && inkH <= box.height + chrome.slop,
      touchesBox: inkW >= box.width - chrome.slop || inkH >= box.height - chrome.slop,
      /**
       * The drawing's own excess over the *client* box — the distance panning has to cover. Both
       * sides are in the client box on purpose: `scrollWidth - clientWidth` is measured without a
       * classic scrollbar's width, so comparing it against the *border* box would differ by the
       * scrollbar (~15px) on platforms that reserve it, and Chromium's overlay scrollbars here
       * would hide that. In the client box the two agree either way.
       */
      panX: Math.max(0, inkW - viewport.clientWidth),
      panY: Math.max(0, inkH - viewport.clientHeight),
      /** What the box can actually be scrolled by. */
      scrollX: viewport.scrollWidth - viewport.clientWidth,
      scrollY: viewport.scrollHeight - viewport.clientHeight,
      /** What the bars reserve: inline-end for the vertical one, block-end for the horizontal. */
      gutterX: Math.round(box.width - viewport.clientWidth),
      gutterY: Math.round(box.height - viewport.clientHeight),
    };
  }, { x: VIEW_X, y: VIEW_Y, w: CHROME_W, h: CHROME_H, slop: SLOP });
}

const barBackground = (panel: Locator) =>
  panel.evaluate((root) => {
    const raw = getComputedStyle(root.querySelector('.pr-topo__bar')!).backgroundColor;
    const bg = /^rgba?\(([^)]+)\)$/.exec(raw)?.[1].split(',').map(Number);
    if (!bg || bg.length < 4 || bg[3] === 1) return raw;
    const card = /^rgba?\(([^)]+)\)$/.exec(getComputedStyle(root).backgroundColor)?.[1]
      .split(',')
      .map(Number);
    if (!card || card.length < 3) return raw;
    const mix = (top: number, under: number) => Math.round(top * bg[3]! + under * (1 - bg[3]!));
    return `rgb(${mix(bg[0]!, card[0]!)}, ${mix(bg[1]!, card[1]!)}, ${mix(bg[2]!, card[2]!)})`;
  });

/**
 * Arms an in-page observer before the click: resolves after the panel paints
 * `data-topo-zoom-animating` true and then false, and rejects after 5s.
 */
function armZoomTweenSettled(panel: Locator): Promise<void> {
  return panel.evaluate(
    (root) =>
      new Promise<void>((resolve, reject) => {
        let started = false;
        const observer = new MutationObserver(() => {
          const animating = root.getAttribute('data-topo-zoom-animating');
          if (animating === 'true') started = true;
          if (started && animating === 'false') {
            window.clearTimeout(guard);
            observer.disconnect();
            resolve();
          }
        });
        const guard = window.setTimeout(() => {
          observer.disconnect();
          reject(new Error('zoom tween did not raise and clear data-topo-zoom-animating within 5s'));
        }, 5000);
        observer.observe(root, {
          attributes: true,
          attributeFilter: ['data-topo-zoom-animating'],
        });
      }),
  );
}

/**
 * A ladder step is tweened (PR-MEMTOP-019), so a probe of the diagram's geometry is only the
 * committed one once the step has landed. The panel raises `data-topo-zoom-animating` for the
 * length of the tween — the settle hook `ReportLayout` gives the aside track — so a step here is a
 * click plus a wait, and no probe below has to know the duration.
 *
 * The wait is `false` *after* `true`: `false` is also the idle value, so waiting on it alone would
 * resolve before the step had even started and let the probe below run mid-flight. Every call site
 * steps the ladder (no call here is a no-op that would never raise the flag).
 */
async function stepZoom(panel: Locator, control: 'in' | 'out' | 'fit'): Promise<void> {
  const settled = armZoomTweenSettled(panel);
  await panel.getByTestId(`topology-zoom-${control}`).click();
  await settled;
}

/** The sample fixture parses in the background; wait for the playground shell and the panel. */
async function openSampleTopology(page: Page): Promise<Locator> {
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto('/?fixture=sample&renderer=canvas');
  await expect(page.getByTestId('playground-ready')).toBeVisible({ timeout: 15_000 });
  const aside = page.locator('[data-testid="stats-topology"] [data-testid="memory-topology-panel"]');
  await expect(aside).toBeVisible({ timeout: 30_000 });
  return aside;
}

test('PR-MEMTOP-013: each host fits the diagram, and pans it by its own overflow', async ({
  page,
}) => {
  const aside = await openSampleTopology(page);

  // Fitted: the drawing is the chrome's ratio, it fills the box it was given, and the box is not a
  // scroll container at all (PR-MEMTOP-015's stray-scrollbar rule).
  const asideFitted = await probe(aside);
  expect(asideFitted.inkRatio).toBeCloseTo(CHROME_W / CHROME_H, 2);
  expect(asideFitted.fitsInside).toBe(true);
  expect(asideFitted.touchesBox).toBe(true);
  expect(asideFitted.scrollX).toBe(0);
  expect(asideFitted.scrollY).toBe(0);

  // Past the fit, panning is the platform's scroll — and it covers the diagram, not a letterbox.
  await stepZoom(aside, 'in');
  const asideZoomed = await probe(aside);
  expect(asideZoomed.inkRatio).toBeCloseTo(CHROME_W / CHROME_H, 2);
  expect(Math.abs(asideZoomed.scrollX - asideZoomed.panX)).toBeLessThanOrEqual(SLOP);
  expect(Math.abs(asideZoomed.scrollY - asideZoomed.panY)).toBeLessThanOrEqual(SLOP);
  // Fit box itself does not move when the diagram overflows (PR-MEMTOP-013b).
  expect(Math.abs(asideZoomed.box.w - asideFitted.box.w)).toBeLessThanOrEqual(SLOP);
  expect(Math.abs(asideZoomed.box.h - asideFitted.box.h)).toBeLessThanOrEqual(SLOP);
  // Stage sized from the frame: ink is zoom × fitted, not (frame − scrollbar).
  expect(asideZoomed.ink.h).toBeCloseTo(asideFitted.ink.h * 1.5, 0);
  expect(asideZoomed.ink.w).toBeCloseTo(asideFitted.ink.w * 1.5, 0);

  // The overlay is the wide host: its box is the leftover area, far wider than the diagram, so a
  // stage that followed the box would let the pan travel through empty space on both sides.
  // Probe it *before* the aside's `scrollbar-gutter` style tag below — that rule is global and
  // would change the overlay's fitted vs pannable gutters for reasons that are not this host's.
  await aside.getByTestId('topology-fullscreen').click();
  const overlay = page.locator(
    '[data-testid="topology-fullscreen-overlay"] [data-testid="memory-topology-panel"]',
  );
  await expect(overlay).toBeVisible();
  await expect(page.getByTestId('topology-fullscreen-overlay')).toHaveCSS('transform', 'none');

  const overlayFitted = await probe(overlay);
  expect(overlayFitted.box.w).toBeGreaterThan(overlayFitted.box.h * 1.5);
  expect(overlayFitted.inkRatio).toBeCloseTo(CHROME_W / CHROME_H, 2);
  expect(overlayFitted.fitsInside).toBe(true);
  expect(overlayFitted.touchesBox).toBe(true);
  expect(overlayFitted.scrollX).toBe(0);
  expect(overlayFitted.scrollY).toBe(0);

  await stepZoom(overlay, 'in');
  const overlayZoomed = await probe(overlay);
  expect(overlayZoomed.inkRatio).toBeCloseTo(CHROME_W / CHROME_H, 2);
  expect(Math.abs(overlayZoomed.scrollX - overlayZoomed.panX)).toBeLessThanOrEqual(SLOP);
  expect(Math.abs(overlayZoomed.scrollY - overlayZoomed.panY)).toBeLessThanOrEqual(SLOP);
  // PR-MEMTOP-013b: drawing scales with zoom; fit frame and reserved gutter stay put.
  expect(Math.abs(overlayZoomed.box.w - overlayFitted.box.w)).toBeLessThanOrEqual(SLOP);
  expect(Math.abs(overlayZoomed.box.h - overlayFitted.box.h)).toBeLessThanOrEqual(SLOP);
  expect(overlayZoomed.ink.h).toBeCloseTo(overlayFitted.ink.h * 1.5, 0);
  expect(overlayZoomed.ink.w).toBeCloseTo(overlayFitted.ink.w * 1.5, 0);
  expect(overlayZoomed.gutterX).toBe(overlayFitted.gutterX);

  await page.getByTestId('topology-fullscreen-back').click();
  await expect(page.getByTestId('topology-fullscreen-overlay')).toHaveCount(0);

  // Both sides of that comparison are in the *client* box, because `scrollWidth - clientWidth`
  // excludes a classic scrollbar while the border box includes it. Chromium's overlay scrollbars
  // reserve nothing, which would hide a mismatch — `scrollbar-gutter: stable` reserves the gutter
  // regardless, so the reserving regime (Windows / a stable gutter) is exercised rather than
  // assumed. Against the border box this step is off by exactly the gutter. Ink must still track
  // the frame × zoom (not shrink with the gutter) — that is PR-MEMTOP-013b.
  await page.addStyleTag({
    content: '.pr-topo__viewport--pannable { scrollbar-gutter: stable; }',
  });
  const asideReserved = await probe(aside);
  // Only the inline gutter has a CSS switch — the vertical bar — so the block-end gutter stays 0.
  expect(asideReserved.gutterX).toBeGreaterThan(0);
  expect(Math.abs(asideReserved.scrollX - asideReserved.panX)).toBeLessThanOrEqual(SLOP);
  expect(Math.abs(asideReserved.scrollY - asideReserved.panY)).toBeLessThanOrEqual(SLOP);
  expect(asideReserved.ink.h).toBeCloseTo(asideFitted.ink.h * 1.5, 0);
  expect(asideReserved.ink.w).toBeCloseTo(asideFitted.ink.w * 1.5, 0);
  expect(Math.abs(asideReserved.box.w - asideFitted.box.w)).toBeLessThanOrEqual(SLOP);
  expect(Math.abs(asideReserved.box.h - asideFitted.box.h)).toBeLessThanOrEqual(SLOP);
});

test('PR-MEMTOP-014: the overlay uses the fullscreen zoom strip fill and drops 全屏', async ({
  page,
}) => {
  const aside = await openSampleTopology(page);
  await expect(aside.getByTestId('topology-controls')).toBeVisible();
  // Screenshot fill for 缩放控件 (`--pr-topo-bar` `#313131` composites the design glass).
  expect(await barBackground(aside)).toBe('rgb(49, 49, 49)');
  await expect(aside.getByTestId('topology-fullscreen')).toBeVisible();

  await aside.getByTestId('topology-fullscreen').click();
  const overlay = page.locator(
    '[data-testid="topology-fullscreen-overlay"] [data-testid="memory-topology-panel"]',
  );
  await expect(overlay).toBeVisible();
  await expect(overlay.getByTestId('topology-controls')).toBeVisible();
  // Overlay 缩放控件 paints `--pr-topo-fs-bar` `#262626`; 全屏 is omitted (already full).
  expect(await barBackground(overlay)).toBe('rgb(38, 38, 38)');
  await expect(overlay.getByTestId('topology-fullscreen')).toHaveCount(0);
});

/**
 * A step's own offset (PR-MEMTOP-018): `scrollLeft`/`scrollTop` start at the origin, so a drawing
 * that simply grew would do it away from the box's middle and the part being looked at would slide
 * off the corner. The step keeps the middle instead. The assertion is the middle of the visible box
 * in the *drawing's* own px, which is the same number at any scale — that is what "still looking at
 * the same place" means, and it is comparable across two steps whose drawings are different sizes.
 */
test('PR-MEMTOP-018: a zoom step keeps the middle on the same part of the drawing', async ({
  page,
}) => {
  const aside = await openSampleTopology(page);
  const viewport = aside.getByTestId('topology-viewport');
  await expect(viewport).toBeVisible();

  /** The drawing's own point under the middle of the visible box, in the visible viewBox units.
   *  Measured from the box's `clientWidth` because that is the visible width on a platform whose
   *  bars reserve a gutter, while the border box also counts the band they reserved. */
  const middle = () =>
    viewport.evaluate(
      (el, chrome) => {
        const box = el.getBoundingClientRect();
        const ink = el.querySelector('.pr-topo__stage')!.getBoundingClientRect();
        return {
          x: ((box.left + el.clientWidth / 2 - ink.left) / ink.width) * chrome.w,
          y: ((box.top + el.clientHeight / 2 - ink.top) / ink.height) * chrome.h,
        };
      },
      { w: CHROME_W, h: CHROME_H },
    );

  // Fitted, the whole drawing is in the box: its middle is the drawing's own middle.
  const fitted = await middle();
  expect(fitted.x).toBeCloseTo(CHROME_W / 2, 0);
  expect(fitted.y).toBeCloseTo(CHROME_H / 2, 0);

  await stepZoom(aside, 'in');
  const stepped = await middle();
  expect(Math.abs(stepped.x - fitted.x)).toBeLessThanOrEqual(SLOP);
  expect(Math.abs(stepped.y - fitted.y)).toBeLessThanOrEqual(SLOP);

  // And it holds from an offset the step did not choose — both axes, and back down a stop. A tenth
  // of the range is deliberate: the middle of a 150% drawing sits within a quarter of its own width
  // of the edges, so a deeper offset would be clamped on the way back down and move the middle for
  // a reason that is not this rule.
  await viewport.evaluate((el) => {
    el.scrollLeft = el.scrollWidth * 0.1;
    el.scrollTop = el.scrollHeight * 0.1;
  });
  const panned = await middle();

  await stepZoom(aside, 'in');
  const deeper = await middle();
  expect(Math.abs(deeper.x - panned.x)).toBeLessThanOrEqual(SLOP);
  expect(Math.abs(deeper.y - panned.y)).toBeLessThanOrEqual(SLOP);

  await stepZoom(aside, 'out');
  const back = await middle();
  expect(Math.abs(back.x - panned.x)).toBeLessThanOrEqual(SLOP);
  expect(Math.abs(back.y - panned.y)).toBeLessThanOrEqual(SLOP);

  // Same rule in the wide overlay, whose box is a different *shape* — and there, X is letterboxed at
  // first: the stage is narrower than the box until the ladder reaches ~300%, so `scrollWidth` is the
  // box's own width and the anchor is the fitted `margin-inline: auto` case. The step that crosses
  // over is the one the aside cannot reach (its box is narrow enough that 150% overflows both axes):
  // the placement has to hand over from centring to a real scroll, and a regression that left the
  // stage left-aligned while `scrollLeft` stayed 0 would only show up here. So step the ladder until
  // X really does overflow, asserting the middle at every step, including the crossing one.
  await aside.getByTestId('topology-fullscreen').click();
  const overlay = page.locator(
    '[data-testid="topology-fullscreen-overlay"] [data-testid="memory-topology-panel"]',
  );
  const overlayViewport = overlay.getByTestId('topology-viewport');
  await expect(overlayViewport).toBeVisible();
  // The overlay opens under a 200ms `scale(0.98)` enter transition, and every rect inside it moves
  // with that transform: measured through it, the "before" reading is 2% small and the drift this
  // test reports would be the animation rather than the step. Wait for the transform to come off.
  await expect(page.getByTestId('topology-fullscreen-overlay')).toHaveCSS('transform', 'none');
  const overlayMiddle = () =>
    overlayViewport.evaluate(
      (el, chrome) => {
        const box = el.getBoundingClientRect();
        const ink = el.querySelector('.pr-topo__stage')!.getBoundingClientRect();
        return {
          x: ((box.left + el.clientWidth / 2 - ink.left) / ink.width) * chrome.w,
          y: ((box.top + el.clientHeight / 2 - ink.top) / ink.height) * chrome.h,
        };
      },
      { w: CHROME_W, h: CHROME_H },
    );
  /** What the box can scroll, and whether X has overflowed its own width yet. */
  const overlayBox = () =>
    overlayViewport.evaluate((el) => ({
      left: el.scrollLeft,
      top: el.scrollTop,
      sw: el.scrollWidth,
      sh: el.scrollHeight,
      cw: el.clientWidth,
      ch: el.clientHeight,
    }));

  const overlayFitted = await overlayMiddle();
  // The ladder has five stops above the fit (125 … 400), so this cannot run past the end of it — a
  // sixth click would land on a disabled 放大 and time out instead of failing on the line below.
  let crossed = false;
  for (let step = 0; step < 5 && !crossed; step++) {
    await stepZoom(overlay, 'in');
    const stepped = await overlayMiddle();
    expect(Math.abs(stepped.x - overlayFitted.x)).toBeLessThanOrEqual(SLOP);
    expect(Math.abs(stepped.y - overlayFitted.y)).toBeLessThanOrEqual(SLOP);

    const box = await overlayBox();
    if (box.sw > box.cw) {
      crossed = true;
      // On a scrollable X the anchor is a real placement, not the letterboxed 0: half of the
      // drawing's own overflow. This is the case a left-aligned-stage regression would move.
      expect(box.sw - box.cw).toBeGreaterThan(SLOP);
      expect(Math.abs(box.left - (box.sw - box.cw) / 2)).toBeLessThanOrEqual(SLOP);
    }
    // Y overflows in this host from the first step, so its placement is exercised on every one.
    expect(Math.abs(box.top - (box.sh - box.ch) / 2)).toBeLessThanOrEqual(SLOP);
  }
  // The loop must have actually reached the crossing, or the assertions above say nothing about it.
  expect(crossed).toBe(true);
});

/**
 * PR-MEMTOP-017's drag is a gesture over a real scroll container: the pointer must move the box's
 * own `scrollLeft`/`scrollTop`, which only a browser can show. The maths is unit-tested
 * (`MemoryTopologyPanel.spec.ts`); what this covers is that a press on the diagram reaches the
 * handler at all, that the grab cursor follows the gesture, and that 100% is not draggable.
 */
test('PR-MEMTOP-017: dragging the zoomed diagram pans it', async ({ page }) => {
  const aside = await openSampleTopology(page);
  const viewport = aside.getByTestId('topology-viewport');
  await expect(viewport).toBeVisible();

  const scroll = () => viewport.evaluate((el) => ({ x: el.scrollLeft, y: el.scrollTop }));
  const cursor = () => viewport.evaluate((el) => getComputedStyle(el).cursor);
  /** Press in the box at a fraction of its size, drag by (dx, dy), release; returns the cursor
   *  seen mid-gesture. */
  const drag = async (dx: number, dy: number, at = { x: 0.5, y: 0.5 }) => {
    await viewport.scrollIntoViewIfNeeded();
    const box = (await viewport.boundingBox())!;
    const from = { x: box.x + box.width * at.x, y: box.y + box.height * at.y };
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + dx, from.y + dy, { steps: 5 });
    const during = await cursor();
    await page.mouse.up();
    return during;
  };

  // Fitted: nothing to pan, and no grab affordance either (PR-MEMTOP-013/017).
  expect(await cursor()).not.toBe('grab');
  await drag(-40, -30);
  expect(await scroll()).toEqual({ x: 0, y: 0 });

  // 200%: the box has its own width and height of drawing to travel through, both axes.
  for (let i = 0; i < 3; i++) await stepZoom(aside, 'in');
  // Back to the origin by hand: a zoom step now lands on the middle of the drawing (PR-MEMTOP-018),
  // and this test is about the drag's own 1:1 maths, whose expectations below are measured from a
  // known 0 rather than from wherever the last step happened to leave the offset.
  await viewport.evaluate((el) => {
    el.scrollLeft = 0;
    el.scrollTop = 0;
  });
  expect(await cursor()).toBe('grab');
  expect(await drag(-40, -30)).toBe('grabbing');

  const panned = await scroll();
  expect(Math.abs(panned.x - 40)).toBeLessThanOrEqual(SLOP);
  expect(Math.abs(panned.y - 30)).toBeLessThanOrEqual(SLOP);

  // Already panned, and pressed near the box's own right edge: still the drawing's gesture. A
  // scrollbar test measured from Chromium's `offsetX` (which is reported against the *content* and
  // so walks with the pan) reads this press as a thumb and drops the drag — hence the box-relative
  // one the component uses (PR-MEMTOP-017). 0.9 rather than the last pixel: on a platform whose
  // bars reserve a gutter, the band past the client box is the platform's, and this press has to
  // stay inside it.
  expect(await drag(-30, 0, { x: 0.9, y: 0.5 })).toBe('grabbing');
  const pannedAgain = await scroll();
  expect(Math.abs(pannedAgain.x - 70)).toBeLessThanOrEqual(SLOP);
  expect(Math.abs(pannedAgain.y - 30)).toBeLessThanOrEqual(SLOP);

  // The native bars are still there, and 适应窗口 still returns to the origin.
  await stepZoom(aside, 'fit');
  expect(await scroll()).toEqual({ x: 0, y: 0 });
});

/**
 * The guard that keeps a scrollbar's press out of the pan: it only fires where the bars *reserve*
 * a gutter, which Chromium's overlay bars do not, so the test above never reaches it. A stable
 * gutter reserves one the way Windows / a classic-bar platform does (the geometry test uses the
 * same switch), which is where the press of a thumb would otherwise fight the drag.
 */
test('PR-MEMTOP-017: a press on a reserved scrollbar gutter does not pan', async ({ page }) => {
  const aside = await openSampleTopology(page);
  await page.addStyleTag({ content: '.pr-topo__viewport--pannable { scrollbar-gutter: stable; }' });
  const viewport = aside.getByTestId('topology-viewport');
  await expect(viewport).toBeVisible();
  for (let i = 0; i < 3; i++) await stepZoom(aside, 'in');
  await viewport.evaluate((el) => { el.scrollLeft = 60; el.scrollTop = 40; });
  await viewport.scrollIntoViewIfNeeded();

  const box = (await viewport.boundingBox())!;
  // `offsetWidth` is `HTMLElement`-only while a `Locator` handler's element is `HTMLElement |
  // SVGElement`, so the handler is typed at the element the testid actually resolves to.
  const gutter = await viewport.evaluate((el: HTMLElement) => el.offsetWidth - el.clientWidth);
  // The switch really did reserve one — otherwise this test asserts nothing.
  expect(gutter).toBeGreaterThan(0);

  const dragFrom = async (x: number) => {
    await page.mouse.move(x, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(x - 30, box.y + box.height / 2, { steps: 5 });
    await page.mouse.up();
    return viewport.evaluate((el) => el.scrollLeft);
  };

  // In the gutter, inside the border box: the platform's thumb, not the diagram's drag. The pan
  // must not move at all, so this one is exact.
  expect(await dragFrom(box.x + box.width - 4)).toBe(60);
  // The drawing just inside it still drags — the same 1:1 pan the test above budgets for `SLOP`,
  // where Playwright's mouse coordinates and `scrollLeft` both round.
  expect(Math.abs((await dragFrom(box.x + box.width - gutter - 8)) - 90)).toBeLessThanOrEqual(SLOP);
});

/**
 * PR-MEMTOP-019's tween, which the unit test can only see through a stubbed `requestAnimationFrame`:
 * here the frames are the browser's own. A step is done in two halves — the bar commits its stop on
 * the click (the readout moves at once) while the drawing travels to it over the following frames.
 * That is also the invariant every other test in this file leans on, so it is asserted rather than
 * assumed: the settle hook they wait on (`data-topo-zoom-animating`) does go up, and the drawing is
 * really between the two stops while it is up. The flight is sampled in one page-side loop, so the
 * flag and the height in each sample belong to the same frame.
 */
test('PR-MEMTOP-019: a ladder step contracts the bar at once and tweens the drawing', async ({
  page,
}) => {
  const aside = await openSampleTopology(page);
  const viewport = aside.getByTestId('topology-viewport');
  await expect(viewport).toBeVisible();

  const stageHeight = () =>
    viewport.locator('.pr-topo__stage').evaluate((el) => el.getBoundingClientRect().height);
  const fitted = await stageHeight();
  expect(fitted).toBeGreaterThan(0);

  // Bring the panel into view before the sampled click: with more sections above it the aside must
  // scroll further, and that scroll belongs to the click's actionability window, not to the 200ms
  // tween this test measures.
  await aside.getByTestId('topology-zoom-in').scrollIntoViewIfNeeded();
  const zoomIn = aside.getByTestId('topology-zoom-in');
  await expect
    .poll(async () => {
      const b1 = await zoomIn.boundingBox();
      await page.evaluate(
        () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))),
      );
      const b2 = await zoomIn.boundingBox();
      return b1 && b2 && Math.abs(b1.y - b2.y) < 1 ? 1 : 0;
    })
    .toBe(1);

  // The flight is sampled *inside* the page, flag and height read together in the same frame: two
  // round-trips can straddle the landing, and an upper bound alone (`< stop`) passes on a stage
  // that never moved. The samples are what can be held to "between the two stops" — every one of
  // them inside the pair, and at least one of them strictly between.
  //
  // The sampler starts before the click: a taller aside (extra sections above the topology panel)
  // means Playwright scrolls further to reach the zoom button, and a sampling round-trip that only
  // starts after the click can land past the 200ms tween on a busy frame. The page-side loop waits
  // for the click's own animation flag, then samples each frame until the step lands.
  //
  // Sampled until the step lands rather than for a fixed number of frames: six ticks is a frame
  // *count*, and at 120Hz that is ~50ms of an ease-in-out cubic that has barely left the stop (the
  // 511px stage below has moved ~1px by then, failing the "strictly between" sample for a tween that
  // is running perfectly), while at 60Hz the same six ticks are ~100ms and clear it. The guard is
  // wall-clock, past the 200ms tween, so a step that never lands fails here instead of hanging.
  const samplesPromise = aside.evaluate(async (root) => {
    const stage = root.querySelector('.pr-topo__stage') as HTMLElement;
    const out: { inFlight: boolean; h: number }[] = [];
    const guard = performance.now() + 5000;
    // Wait for the click to start the tween before recording.
    while (performance.now() < guard && root.getAttribute('data-topo-zoom-animating') !== 'true') {
      await new Promise((done) => requestAnimationFrame(() => done(null)));
    }
    while (performance.now() < guard) {
      await new Promise((done) => requestAnimationFrame(() => done(null)));
      const inFlight = root.getAttribute('data-topo-zoom-animating') === 'true';
      out.push({ inFlight, h: stage.getBoundingClientRect().height });
      // Landed: this frame and everything after it is the stop itself, not the flight.
      if (!inFlight && out.length > 1) break;
    }
    return out;
  });

  const settled = armZoomTweenSettled(aside);
  await aside.getByTestId('topology-zoom-in').click();
  await expect(aside.getByTestId('topology-zoom-percent')).toHaveText('150%');
  // In flight: the tween is a real rAF one, and the flag went up and back down.
  await settled;

  const samples = await samplesPromise;
  const inFlight = samples.filter((sample) => sample.inFlight).map((sample) => sample.h);
  expect(inFlight.length).toBeGreaterThan(0);
  expect(inFlight.every((h) => h >= fitted - SLOP && h <= fitted * 1.5 + SLOP)).toBe(true);
  expect(inFlight.some((h) => h > fitted + SLOP && h < fitted * 1.5 - SLOP)).toBe(true);

  // Landed: the stage is the stop's own size and the flag is down, which is what every other
  // probe in this file waits for.
  await expect(aside).toHaveAttribute('data-topo-zoom-animating', 'false');
  expect(await stageHeight()).toBeCloseTo(fitted * 1.5, 0);
});

/**
 * §11.2.3.2's heat column is a *layout* fact: the panel beside the diagram, the diagram still the
 * chrome's ratio inside a narrower box, and the grid laid out as cells. jsdom has no layout, so
 * this is the only place the column's geometry is observable.
 *
 * Fixture: `data/gelu.npu-rep` — the emulate smoke pack, whose Layout+Cells heat embeds light the unit
 * with a usable Layout+Cells source (DATA-50). Its five heat units are clickable on the stacked diagram
 * (PR-MEMTOP-021), so this also covers the 点击一个 memory 进来 → 全屏 path (PR-ROOT-026).
 */
test('PR-ROOT-025: the heat panel takes the overlay’s right column; the diagram keeps its ratio', async ({
  page,
}) => {
  test.slow();
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto('/?fixture=gelu&renderer=canvas');

  const aside = page.locator('[data-testid="stats-topology"] [data-testid="memory-topology-panel"]');
  await expect(aside).toBeVisible({ timeout: 60_000 });
  // SOL sits above topology in the stacked aside; scroll the diagram into the well before
  // mapping chrome units through the CTM (same pattern as PR-MEMTOP-019).
  await aside.scrollIntoViewIfNeeded();
  // Clicking a heat unit on the stacked diagram opens the overlay already on that unit.
  // The click lands inside the AIV Scalar unit control (chrome 280,315), whose opaque cover
  // sits over the UB hit box: the control must stay click-through (PR-MEMTOP-021).
  const chromePoint = await aside.evaluate((root) => {
    const svg = root.querySelector('.pr-topo__svg') as SVGSVGElement;
    const ctm = svg.getScreenCTM()!;
    return {
      x: ctm.a * 280 + ctm.c * 315 + ctm.e,
      y: ctm.b * 280 + ctm.d * 315 + ctm.f,
    };
  });
  await page.mouse.click(chromePoint.x, chromePoint.y);

  const overlay = page.getByTestId('topology-fullscreen-overlay');
  await expect(overlay).toBeVisible();
  // The overlay's enter is a scale + fade; measure the settled box (as PR-MEMTOP-013 does).
  await expect(overlay).toHaveCSS('transform', 'none');
  const heat = overlay.getByTestId('memory-heatmap-panel');
  await expect(heat).toBeVisible();
  await expect(overlay.getByTestId('heat-tab-ub')).toHaveAttribute('aria-selected', 'true');
  // DATA-51 capacity caption shape — parse Free === Total − Used so regenerating gelu N×CellSize
  // does not break chrome coverage (values still come from formatHeatBytes: KB/MB/B).
  const metricText = (await overlay.getByTestId('heat-metric').innerText()).trim();
  expect(metricText).toMatch(/^Total: .+ \/ Used: .+ \/ Free: .+$/);
  {
    const parts = metricText.match(/^Total: (.+) \/ Used: (.+) \/ Free: (.+)$/);
    expect(parts).not.toBeNull();
    const parseHeatBytes = (s: string): number => {
      const t = s.trim();
      const mb = t.match(/^([\d.]+)\s+MB$/);
      if (mb) return Number(mb[1]) * 1024 * 1024;
      const kb = t.match(/^([\d.]+)\s+KB$/);
      if (kb) return Number(kb[1]) * 1024;
      const b = t.match(/^([\d.]+)\s+B$/);
      if (b) return Number(b[1]);
      return NaN;
    };
    const total = parseHeatBytes(parts![1]);
    const used = parseHeatBytes(parts![2]);
    const free = parseHeatBytes(parts![3]);
    // Total/Used/Free share one KB/MB unit but round independently (#201) — allow sub-KB drift.
    expect(Math.abs(free - (total - used))).toBeLessThanOrEqual(1024);
  }

  // Two columns, heat on the right, both with a box of their own. Carrier locks the sketch's
  // ~398px band at 400px (PR-ROOT-025 / MemoryHeatmapPanel Visual).
  const column = overlay.locator('.pr-topo-fs__diagram');
  const columnBox = (await column.boundingBox())!;
  const heatBox = (await heat.boundingBox())!;
  expect(heatBox.width).toBeCloseTo(400, 0);
  // Split body keeps a 16px gap between the diagram column and the heat card.
  expect(heatBox.x - (columnBox.x + columnBox.width)).toBeCloseTo(16, 0);
  expect(Math.abs(heatBox.height - columnBox.height)).toBeLessThanOrEqual(SLOP + 2);

  // Zoom bar stays in the diagram column (sketch 1030) — left of the heat panel.
  // 6px under the pill keeps its radius and shadow inside the overflow clip.
  const controlsBox = (await overlay.getByTestId('topology-controls').boundingBox())!;
  expect(controlsBox.x + controlsBox.width).toBeLessThanOrEqual(heatBox.x - 16 + SLOP);
  expect(controlsBox.x).toBeGreaterThanOrEqual(columnBox.x - SLOP);
  expect(heatBox.y + heatBox.height - (controlsBox.y + controlsBox.height)).toBeCloseTo(6, 0);

  // The diagram still fills its (now narrower) box at the chrome's own ratio (PR-MEMTOP-013b).
  const panel = overlay.locator('[data-testid="memory-topology-panel"]');
  const fitted = await probe(panel);
  expect(fitted.inkRatio).toBeCloseTo(CHROME_W / CHROME_H, 2);
  expect(fitted.fitsInside).toBe(true);
  expect(fitted.touchesBox).toBe(true);

  // Lattice is Canvas 2D (base + mute veil + bright) inside the 1230 allocated board/frame.
  // gelu UB is 32×64 — cols/rows bind on the grid; painted board fills the inset.
  const frame = heat.locator('[data-testid="heat-grid"]');
  await expect(frame).toHaveCSS('background-color', 'rgb(56, 71, 100)');
  await expect(frame).toHaveCSS('border-top-width', '2px');
  await expect(frame).toHaveCSS('border-top-color', 'rgba(255, 255, 255, 0.3)');
  await expect(heat.getByTestId('heat-canvas')).toBeVisible();
  await expect(heat.getByTestId('heat-mute-veil')).toBeVisible();
  await expect(heat.getByTestId('heat-canvas-bright')).toBeVisible();
  const canvasBox = (await heat.getByTestId('heat-canvas').boundingBox())!;
  expect(canvasBox.width).toBeGreaterThan(0);
  expect(canvasBox.height).toBeGreaterThan(0);
  const layout = await frame.evaluate((el) => ({
    cols: getComputedStyle(el).getPropertyValue('--pr-heat-cols').trim(),
    rows: getComputedStyle(el).getPropertyValue('--pr-heat-rows').trim(),
    inset: parseFloat(getComputedStyle(el).paddingTop),
  }));
  expect(layout.cols).toBe('32');
  expect(layout.rows).toBe('64');
  // One gap of inset inside the frame, so the border does not sit on the outermost cells.
  expect(layout.inset).toBeGreaterThan(0);

  // The active tab's indicator is the frame's short white bar — narrower than its own tab — and the
  // legend is centred in the column, both as the frame draws them.
  const tabBox = (await overlay.getByTestId('heat-tab-ub').boundingBox())!;
  const indicator = await overlay.getByTestId('heat-tab-ub').evaluate((el) => {
    const after = getComputedStyle(el, '::after');
    return { bg: after.backgroundColor, h: after.height, w: after.width };
  });
  // Active tab indicator uses `--pr-text` (dark `#e6e6e6`).
  expect(indicator.bg).toBe('rgb(230, 230, 230)');
  expect(parseFloat(indicator.h)).toBe(2);
  expect(parseFloat(indicator.w)).toBeLessThan(tabBox.width);
  await expect(heat.locator('.pr-heat__legend')).toHaveCSS('justify-content', 'center');

  // Shipped block order: tabs → multi-view view-bar (PR-HEAT-012) → Access Count legend → body
  // (grid → `{owner} {MemoryName}` → DATA-51 capacity). gelu is a single-core pack, so UB's first
  // view stays plain `AIV0 UB` (Core prefix only when the pack has >1 distinct coreId — #198).
  const order = await heat.evaluate((panel) => {
    const at = (sel: string) => {
      const el = panel.querySelector(sel);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { top: r.top, bottom: r.bottom, text: el.textContent?.trim() ?? '' };
    };
    const tabs = at('.pr-heat__tabs');
    const legend = at('.pr-heat__legend');
    const gradient = at('.pr-heat__gradient');
    const viewBar = at('[data-testid="heat-view-bar"]');
    const grid = at('[data-testid="heat-grid"]');
    const name = at('[data-testid="heat-unit-name"]');
    const metric = at('[data-testid="heat-metric"]');
    return {
      tabs,
      legend,
      gradient,
      viewBar,
      grid,
      name,
      metric,
      bodyText: panel.querySelector('.pr-heat__body')?.textContent?.trim(),
    };
  });
  const stripRule = order.tabs!.bottom - 1;
  // UB is multi-view — view-bar sits under the tab rule, above Access Count.
  expect(order.viewBar).not.toBeNull();
  expect(order.viewBar!.top).toBeGreaterThanOrEqual(stripRule);
  expect(order.legend!.top).toBeGreaterThanOrEqual(order.viewBar!.bottom - 1);
  expect(order.gradient!.top - stripRule).toBeGreaterThan(40);
  expect(order.grid!.top).toBeGreaterThanOrEqual(order.legend!.bottom - 1);
  expect(order.grid!.top - order.gradient!.bottom).toBeGreaterThan(30);
  expect(order.name!.text).toBe('AIV0 UB');
  expect(order.name!.text).not.toContain('Core');
  expect(order.name!.top).toBeGreaterThan(order.grid!.bottom);
  // Spec Visual: 31px under the grid; CI can land ±1px on getBoundingClientRect.
  expect(Math.abs(order.name!.top - order.grid!.bottom - 31)).toBeLessThanOrEqual(SLOP);
  expect(order.metric!.top).toBeGreaterThan(order.name!.bottom);
  // The body's only text is those two lines — no unit title above the grid.
  expect(order.metric!.text).toMatch(/^Total: .+ \/ Used: .+ \/ Free: .+$/);
  expect(order.bodyText!.replace(order.name!.text, '').replace(order.metric!.text, '').trim()).toBe('');

  // Short column: height-fit shrinks the lattice — body never scrolls (PR-HEAT-011).
  await page.setViewportSize({ width: 1280, height: 720 });
  await expect(heat.getByTestId('heat-grid')).toBeVisible();
  const bodyFit = await heat.evaluate((panel) => {
    const body = panel.querySelector('[data-testid="heat-body"]') as HTMLElement | null;
    if (!body) return null;
    const cs = getComputedStyle(body);
    return {
      overflowY: cs.overflowY,
      scrollHeight: body.scrollHeight,
      clientHeight: body.clientHeight,
    };
  });
  expect(bodyFit).not.toBeNull();
  expect(bodyFit!.overflowY).toBe('hidden');
  expect(bodyFit!.scrollHeight).toBeLessThanOrEqual(bodyFit!.clientHeight + 1);

  // Tab click moves the diagram highlight with it. gelu Layout lights all five heat units, so the
  // body stays a lattice (blank-state coverage lives in MemoryHeatmapPanel.spec.ts PR-HEAT-005).
  await overlay.getByTestId('heat-tab-l0c').click();
  await expect(overlay.getByTestId('heat-grid')).toBeVisible();
  await expect(overlay.getByTestId('heat-empty')).toHaveCount(0);
  await expect(overlay.getByTestId('memory-unit-l0c')).toHaveClass(/pr-topo__unit--on/);
  await expect(overlay.getByTestId('memory-unit-ub')).not.toHaveClass(/pr-topo__unit--on/);
});
