import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { recordConsole } from './helpers';

/**
 * Chart and table wrappers in a real browser under the production CSP and
 * Trusted Types (test-only harness build, vite.harness.config.ts, port 4174).
 * Recharts measures text and sets styles at runtime, so this is where a CSP
 * conflict would show up.
 */
const HARNESS = 'http://localhost:4174/harness/charts.html';

test('charts render under the production CSP with no console output', async ({ page }) => {
  const logs = recordConsole(page);
  const response = await page.goto(HARNESS);
  expect(response?.headers()['content-security-policy']).toContain(
    "require-trusted-types-for 'script'",
  );
  await expect(page.getByRole('heading', { name: 'Chart harness' })).toBeVisible();
  // Five charts, each with a drawn SVG (paths or rectangles).
  await expect(page.locator('svg.recharts-surface')).toHaveCount(5);
  // Revenue: an area over two months. Activity: one day, so each series is a single dot.
  await expect(page.locator('.recharts-area-area')).toHaveCount(1);
  await expect(page.locator('.recharts-line-dot')).toHaveCount(2);
  expect(await page.locator('.recharts-bar-rectangle').count()).toBeGreaterThanOrEqual(12);
  expect(await page.locator('.recharts-pie-sector').count()).toBe(3);
  // Charts take the width of their card (ResizeObserver works in the browser).
  const width = await page
    .locator('svg.recharts-surface')
    .first()
    .evaluate((svg) => svg.getBoundingClientRect().width);
  expect(width).toBeGreaterThan(300);
  expect(logs).toEqual([]);
});

test('tooltip shows formatted values on hover; the table toggle shows the same values', async ({
  page,
}) => {
  await page.goto(HARNESS);
  const risk = page.getByRole('region', { name: 'Risk by plan' });
  const bar = risk.locator('.recharts-bar-rectangle').first();
  await bar.hover();
  await expect(risk.locator('.recharts-tooltip-wrapper')).toContainText('Starter');
  await expect(risk.locator('.recharts-tooltip-wrapper')).toContainText('600');
  await risk.getByRole('button', { name: 'Show data table' }).click();
  await expect(risk.getByRole('table', { name: 'Risk by plan data' })).toContainText(
    'Starter60025090',
  );
});

test('the data table sorts by keyboard and shows masked emails only', async ({ page }) => {
  await page.goto(HARNESS);
  const tableEl = page.getByRole('table', { name: 'Customers' });
  await expect(tableEl).toContainText('s***@example.org');
  await expect(tableEl).not.toContainText(/[a-z]{2,}@example/);
  const header = tableEl.getByRole('columnheader', { name: /Monthly spend/ });
  await expect(header).toHaveAttribute('aria-sort', 'none');
  await tableEl.getByRole('button', { name: /Monthly spend/ }).focus();
  await page.keyboard.press('Enter');
  await expect(header).toHaveAttribute('aria-sort', 'ascending');
  await page.keyboard.press('Enter');
  await expect(header).toHaveAttribute('aria-sort', 'descending');
  await expect(tableEl.getByRole('row').nth(1)).toContainText('$180.00');
  await expect(page.getByRole('navigation', { name: 'Customers pages' })).toContainText(
    'Showing 1–2 of 2,000',
  );
});

for (const width of [375, 768, 1280]) {
  test(`charts and table fit ${width} px and have no axe violations`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(HARNESS);
    await expect(page.locator('svg.recharts-surface')).toHaveCount(5);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(results.violations).toEqual([]);
  });
}
