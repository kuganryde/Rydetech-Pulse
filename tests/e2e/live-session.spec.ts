import { test, expect, type Page } from '@playwright/test';

/**
 * Full presenter -> audience loop in one browser context (two tabs share the
 * BroadcastChannel transport): create from template, publish, present,
 * join by code, answer, and see the presenter screen update in real time.
 */
async function startSession(page: Page) {
  await page.goto('/#home');
  await page.getByRole('button', { name: 'Start from the Gen AI template' }).click();
  await expect(page.getByRole('navigation', { name: 'Questions' })).toBeVisible();
  await page.getByRole('button', { name: 'Publish & share' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: 'Your session is live' })).toBeVisible();
  const link = await dialog.getByLabel('Join link').inputValue();
  const code = link.match(/#join-(\d{6})$/)?.[1];
  expect(code).toBeTruthy();
  await expect(dialog.getByRole('img', { name: /QR code/ })).toBeVisible();
  await dialog.getByRole('link', { name: 'Start presenting' }).click();
  await expect(page.locator('#stage-title')).toContainText('generative AI');
  return code!;
}

test('presenter publishes, participant joins by QR link and answers live', async ({ context }) => {
  const presenter = await context.newPage();
  const code = await startSession(presenter);

  const phone = await context.newPage();
  await phone.setViewportSize({ width: 390, height: 844 });
  await phone.goto(`/#join-${code}`);
  await phone.getByLabel('Your name (optional)').fill('Ada');
  await phone.getByRole('button', { name: 'Join now' }).click();

  // Word cloud
  await phone.getByPlaceholder('Type a word or short phrase').fill('Creativity');
  await phone.getByRole('button', { name: 'Send' }).click();
  await expect(phone.locator('.status-line', { hasText: 'Sent!' })).toBeVisible();
  await expect(presenter.getByLabel('1 responses')).toBeVisible();

  // Next: poll
  await presenter.getByRole('button', { name: 'Next' }).click();
  await expect(phone.getByRole('heading', { name: /Which Gen AI tool/ })).toBeVisible();
  await phone.getByRole('radio', { name: /Code copilots/ }).click();
  await expect(phone.locator('.status-line', { hasText: 'Vote received' })).toBeVisible();
  await expect(presenter.getByLabel('1 responses')).toBeVisible();

  // Next: quiz, answer stays hidden until reveal
  await presenter.getByRole('button', { name: 'Next' }).click();
  await expect(phone.getByRole('heading', { name: /neural network architecture/ })).toBeVisible();
  await phone.getByRole('radio', { name: /Transformer/ }).click();
  await expect(phone.locator('.status-line', { hasText: 'Answer locked in' })).toBeVisible();
  await presenter.getByRole('button', { name: 'Reveal answer' }).click();
  // Scope to the visible status line: the same text is also mirrored into a screen-reader live region.
  await expect(phone.locator('.status-line', { hasText: 'Correct! Nice work.' })).toBeVisible();
});

test('user-submitted text is rendered as text, never as HTML', async ({ context }) => {
  const presenter = await context.newPage();
  const code = await startSession(presenter);
  for (let i = 0; i < 5; i++) await presenter.getByRole('button', { name: 'Next' }).click();
  await expect(presenter.locator('#stage-title')).toContainText('Ask anything');

  const phone = await context.newPage();
  await phone.goto(`/#join-${code}`);
  await phone.getByLabel('Your name (optional)').fill('<img src=x onerror=alert(1)>');
  await phone.getByRole('button', { name: 'Join now' }).click();
  const payload = '<script>window.__pwned=1</script><img src=x onerror="window.__pwned=1"> how?';
  await phone.getByLabel('Your question').fill(payload);
  await phone.getByRole('button', { name: 'Ask' }).click();
  await expect(presenter.locator('.qa-text').first()).toContainText('<script>');
  expect(await presenter.evaluate(() => (window as unknown as { __pwned?: number }).__pwned)).toBeUndefined();
  expect(await presenter.locator('.qa-board img').count()).toBe(0);
});

test('join page rejects malformed codes with a helpful message', async ({ page }) => {
  await page.goto('/#join');
  await page.getByLabel('Session code').fill('12ab');
  await page.getByRole('button', { name: 'Join now' }).click();
  await expect(page.getByText('Enter the 6-digit code from the screen.')).toBeVisible();
});
