import { expect, test, type Page } from '@playwright/test';
import { LANE_GROUP_HEADER_HEIGHT, LANE_HEIGHT } from '../../src/swimlane/CanvasSwimlaneRenderer';

/** Scrollable 统计分析 block overlays the canvas top (contentTopPad). */
async function overviewTopPad(page: Page): Promise<number> {
  const ov = page.getByTestId('overview-charts');
  if ((await ov.count()) === 0) return 0;
  const b = await ov.boundingBox();
  return b?.height ?? 0;
}

test('hover gap measure overlay appears between events', async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto('/?fixture=sample&renderer=canvas');
  await page.waitForSelector('[data-testid="swimlane-canvas"]', { timeout: 30_000 });

  const canvas = page.locator('[data-testid="swimlane-canvas"]');
  const box = await canvas.boundingBox();
  expect(box).toBeTruthy();

  // Zoom in so sub-microsecond matmul gaps are wide enough for inline Δt.
  const zoomIn = page.getByTestId('zoom-in');
  await expect(zoomIn).toBeVisible({ timeout: 15_000 });
  for (let i = 0; i < 8; i++) {
    await zoomIn.click();
  }

  const topPad = await overviewTopPad(page);
  const gap = page.locator('[data-testid="gap-measure"]');
  const leftStick = page.locator('[data-testid="gap-measure-stick-left"]');
  const rightStick = page.locator('[data-testid="gap-measure-stick-right"]');
  let foundBoth = false;
  // UI-71 adds Card/Core/Unit folder rows under Onboard. Prefer a mid-viewport gap
  // so both sticks render (left edge-trimmed gaps hide showLeft).
  for (let lane = 0; lane < 40; lane++) {
    const y = box!.y + topPad + LANE_GROUP_HEADER_HEIGHT + lane * LANE_HEIGHT + LANE_HEIGHT / 2;
    if (y > box!.y + box!.height - 2) break;
    for (let px = 80; px < box!.width - 80; px += 8) {
      await page.mouse.move(box!.x + px, y);
      if ((await gap.count()) === 0) continue;
      if ((await leftStick.count()) > 0 && (await rightStick.count()) > 0) {
        foundBoth = true;
        break;
      }
    }
    if (foundBoth) break;
  }

  expect(foundBoth).toBe(true);
  await expect(leftStick).toBeVisible();
  await expect(rightStick).toBeVisible();
  await expect(page.locator('[data-testid="measure-label"]')).toBeVisible();
});
