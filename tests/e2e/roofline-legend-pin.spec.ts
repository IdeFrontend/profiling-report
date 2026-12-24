import { expect, test } from '@playwright/test';

test('PR-ROOF-006: pinned legend heads keep a gap and keyboard focus clears them', async ({
  page,
}) => {
  await page.goto('/?fixture=simt_roofline&locale=en');
  const legend = page.getByTestId('roofline-legend');
  await expect(legend).toBeVisible({ timeout: 30_000 });

  const overflowed = await legend.evaluate((el) => el.scrollWidth > el.clientWidth + 1);
  expect(overflowed).toBe(true);

  const restGap = await legend.evaluate((el) => {
    el.scrollLeft = 0;
    const head = el.querySelector('[data-group="aiv"]') as HTMLElement;
    const item = head.nextElementSibling as HTMLElement;
    return item.getBoundingClientRect().left - head.getBoundingClientRect().right;
  });
  expect(restGap).toBeGreaterThanOrEqual(9);

  const afterScroll = await legend.evaluate((el) => {
    el.scrollLeft = 140;
    const head = el.querySelector('[data-group="aiv"]') as HTMLElement;
    const scroll = el.getBoundingClientRect();
    const gutter = getComputedStyle(head, '::after');
    return {
      headLeft: head.getBoundingClientRect().left,
      scrollLeft: scroll.left,
      gutterWidth: gutter.width,
      gutterBg: gutter.backgroundColor,
      headBg: getComputedStyle(head).backgroundColor,
    };
  });
  expect(afterScroll.headLeft).toBeCloseTo(afterScroll.scrollLeft, 0);
  expect(afterScroll.gutterWidth).toBe('10px');
  expect(afterScroll.gutterBg).toBe(afterScroll.headBg);

  await legend.evaluate((el) => {
    el.scrollLeft = 140;
    const head = el.querySelector('[data-group="aiv"]') as HTMLElement;
    const hr = head.getBoundingClientRect();
    const item = [...el.querySelectorAll('.pr-roofline__leg-item')].find((node) => {
      const r = (node as HTMLElement).getBoundingClientRect();
      return r.left < hr.right && r.right > hr.left && Math.abs(r.top - hr.top) < 4;
    }) as HTMLElement | undefined;
    item?.focus();
  });

  const focusedGap = await legend.evaluate((el) => {
    const head = el.querySelector('[data-group="aiv"]') as HTMLElement;
    const item = document.activeElement as HTMLElement;
    return item.getBoundingClientRect().left - head.getBoundingClientRect().right;
  });
  expect(focusedGap).toBeGreaterThanOrEqual(9);
});
