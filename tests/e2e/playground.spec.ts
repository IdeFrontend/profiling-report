import { test, expect } from '@playwright/test';

test('PR-SCAFFOLD-004: playground loads ProfilingReport placeholder', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('playground-ready')).toBeVisible();
  await expect(page.getByTestId('profiling-report')).toBeVisible();
});

test('PR-E2E-027: playground loads compute and emulate target samples', async ({ page }) => {
  test.setTimeout(120_000);

  await page.goto('/?fixture=compute');
  await expect(page.getByTestId('playground-ready')).toContainText('compute.npu-rep');
  await expect(page.getByTestId('profiling-report')).toBeVisible();
  await expect(page.getByTestId('tab-overview')).toBeVisible();
  await expect(page.getByTestId('tab-source')).toBeVisible();

  await page.goto('/?fixture=emulate');
  await expect(page.getByTestId('playground-ready')).toContainText('emulate.npu-rep');
  await expect(page.getByTestId('profiling-report')).toBeVisible();
  await expect(page.getByTestId('tab-source')).toBeVisible();
});
