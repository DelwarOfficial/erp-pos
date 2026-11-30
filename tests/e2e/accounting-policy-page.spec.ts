// tests/e2e/accounting-policy-page.spec.ts
// E2e tests for the accounting policy screen. The policy and chart-of-accounts
// APIs are mocked with page.route, so these tests never change the database.

import { test, expect, type Page, type Route } from '@playwright/test';

const BASE_URL = process.env.E2E_BASE_URL ?? 'http://localhost:3000';
const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL ?? 'admin@erp-platform.local';
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD ?? 'ChangeMe!2026';

const acc = (id: string, code: string, name: string) => ({ id, code, name, accountClass: 'asset' });
const ACCOUNTS = [
  acc('a-inv', '1300', 'Inventory'), acc('a-cogs', '5000', 'Cost of goods sold'),
  acc('a-rev', '4000', 'Sales revenue'), acc('a-ar', '1200', 'Receivables'),
  acc('a-ap', '2000', 'Payables'), acc('a-round', '4300', 'Rounding'),
];
const POLICY = {
  policy: {
    inventoryAccountId: ACCOUNTS[0], cogsAccountId: ACCOUNTS[1], salesRevenueAccountId: ACCOUNTS[2],
    arAccountId: ACCOUNTS[3], apAccountId: ACCOUNTS[4], roundingAccountId: ACCOUNTS[5],
  },
};

async function login(page: Page) {
  await page.goto(`${BASE_URL}/login`);
  await page.fill('[id="email"]', ADMIN_EMAIL);
  await page.fill('[id="password"]', ADMIN_PASSWORD);
  await page.click('button[type="submit"]');
  await page.waitForURL('**/dashboard', { timeout: 45000 });
}

/** Mock both APIs; returns the PUT bodies the page sent. */
async function mockApis(page: Page, opts: { policyStatus?: number; putStatus?: number; putError?: string } = {}) {
  const puts: unknown[] = [];
  await page.route('**/api/v1/chart-of-accounts**', (route: Route) => route.fulfill({
    json: { items: ACCOUNTS.map(a => ({ id: a.id, code: a.code, name: a.name, account_class: a.accountClass, is_active: true })) },
  }));
  await page.route('**/api/v1/accounting-policies', async (route: Route) => {
    if (route.request().method() === 'PUT') {
      puts.push(route.request().postDataJSON());
      if (opts.putStatus && opts.putStatus >= 400) {
        return route.fulfill({ status: opts.putStatus, json: { error: { code: 'VALIDATION_FAILED', message: opts.putError } } });
      }
      return route.fulfill({ json: POLICY });
    }
    if (opts.policyStatus === 404) return route.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND', message: 'none' } } });
    return route.fulfill({ json: POLICY });
  });
  return puts;
}

const select = (page: Page, label: string) => page.getByLabel(label, { exact: true });
const saveButton = (page: Page) => page.getByRole('button', { name: 'Save policy' });

test.describe('Accounting policy page', () => {
  test.beforeEach(async ({ page }) => { await login(page); });

  test('hub card opens the policy screen', async ({ page }) => {
    await mockApis(page);
    await page.goto(`${BASE_URL}/dashboard/accounting`);
    await page.locator('a[href="/dashboard/accounting/policies"]').click();
    await page.waitForURL('**/dashboard/accounting/policies');
    await expect(page.locator('h1')).toContainText('Accounting policy');
  });

  test('shows the saved accounts and no pending changes', async ({ page }) => {
    await mockApis(page);
    await page.goto(`${BASE_URL}/dashboard/accounting/policies`);
    await expect(select(page, 'Inventory')).toHaveValue('a-inv');
    await expect(select(page, 'Cost of goods sold')).toHaveValue('a-cogs');
    await expect(page.getByText('No changes')).toBeVisible();
    await expect(saveButton(page)).toBeDisabled();
  });

  test('flags two core roles on one account and blocks saving', async ({ page }) => {
    const puts = await mockApis(page);
    await page.goto(`${BASE_URL}/dashboard/accounting/policies`);
    await select(page, 'Cost of goods sold').selectOption('a-inv');

    await expect(page.getByText('Two core roles share one account')).toBeVisible();
    await expect(select(page, 'Cost of goods sold')).toHaveAttribute('aria-invalid', 'true');
    await expect(select(page, 'Inventory')).toHaveAttribute('aria-invalid', 'true');
    await expect(page.getByText('Same account as Inventory. Choose a different one.')).toBeVisible();
    await expect(saveButton(page)).toBeDisabled();
    expect(puts).toHaveLength(0);

    // Putting it back clears the warning.
    await select(page, 'Cost of goods sold').selectOption('a-cogs');
    await expect(page.getByText('Two core roles share one account')).toHaveCount(0);
  });

  test('saves only the changed role', async ({ page }) => {
    const puts = await mockApis(page);
    await page.goto(`${BASE_URL}/dashboard/accounting/policies`);
    await select(page, 'Cost of goods sold').selectOption('a-round');
    await expect(page.getByText('1 change not saved')).toBeVisible();

    await saveButton(page).click();
    await expect(page.getByText('Saved. 1 account updated.')).toBeVisible();
    expect(puts).toEqual([{ cogs_account_id: 'a-round' }]);
    await expect(page.getByText('No changes')).toBeVisible();
  });

  test('discard puts the saved accounts back', async ({ page }) => {
    await mockApis(page);
    await page.goto(`${BASE_URL}/dashboard/accounting/policies`);
    await select(page, 'Cost of goods sold').selectOption('a-round');
    await page.getByRole('button', { name: 'Discard changes' }).click();
    await expect(select(page, 'Cost of goods sold')).toHaveValue('a-cogs');
    await expect(page.getByText('No changes')).toBeVisible();
  });

  test('shows the server refusal and keeps the change', async ({ page }) => {
    await mockApis(page, { putStatus: 409, putError: 'Account 1300 is used by inventory and cogs.' });
    await page.goto(`${BASE_URL}/dashboard/accounting/policies`);
    await select(page, 'Cost of goods sold').selectOption('a-round');
    await saveButton(page).click();
    await expect(page.getByRole('alert').filter({ hasText: 'Account 1300 is used by inventory and cogs.' })).toBeVisible();
    await expect(page.getByText('1 change not saved')).toBeVisible();
  });

  test('explains when the company has no policy', async ({ page }) => {
    await mockApis(page, { policyStatus: 404 });
    await page.goto(`${BASE_URL}/dashboard/accounting/policies`);
    await expect(page.getByText('This company has no accounting policy yet.', { exact: false })).toBeVisible();
    await expect(saveButton(page)).toHaveCount(0);
  });
});
