import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

function isIgnoredConsoleError(text) {
  // Ignore Google GSI origin-allowlist errors when running locally on non-allowlisted origins
  if (text.includes('GSI_LOGGER') || text.includes('accounts.google.com/gsi')) return true;
  // Ignore harmless favicon / external avatar misses
  if (text.includes('favicon.ico')) return true;
  // Ignore harmless upstream threejs-components tubes1.min.js initial bounding-sphere warning
  if (text.includes('computeBoundingSphere')) return true;
  return false;
}

test.describe('Verity UI & Accessibility', () => {
  test('Light Mode load, Audit input modes, and Axe scan', async ({ page, viewport }) => {
    const consoleErrors = [];
    const pageErrors = [];

    page.on('console', (msg) => {
      if (msg.type() === 'error' && !isIgnoredConsoleError(msg.text())) {
        consoleErrors.push(msg.text());
      }
    });
    page.on('pageerror', (err) => pageErrors.push(String(err)));

    await page.goto('/');
    await page.waitForSelector('section.hah-root');

    // 1. Desktop mounts lazy Three.js canvas; mobile (<768px) or reduced-motion renders CSS fallback
    const isMobile = (viewport?.width || 1440) < 768;
    if (isMobile) {
      await expect(page.locator('section.hah-root .hah-css-fallback')).toBeVisible();
      await expect(page.locator('section.hah-root canvas')).toHaveCount(0);
    } else {
      await expect(page.locator('section.hah-root canvas').first()).toBeVisible({ timeout: 10000 });
    }
    await expect(page.locator('.hah-lens-glass-rim')).toHaveCount(0);
    await expect(page.getByText('Drop any link to expose hidden sponsors, promo share, and real facts.')).toBeVisible({ timeout: 10000 });

    // 2. Relocated Audit block visible exactly once inside Halo Arch
    const adviceCount = await page.getByText('Drop any link to expose hidden sponsors, promo share, and real facts.').count();
    expect(adviceCount).toBe(1);
    const analyzeInHero = await page.evaluate(() =>
      Boolean(document.querySelector('section.hah-root')?.contains(document.querySelector('#analyze-workspace')))
    );
    expect(analyzeInHero).toBe(true);

    // 3. No horizontal overflow
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth
    );
    expect(overflow, `Horizontal overflow detected at ${viewport?.width}x${viewport?.height}`).toBe(false);

    // 4. Paste URL <-> Upload File switcher works cleanly
    const uploadTab = page.locator('#analyze-workspace [role="tab"]', { hasText: 'Upload File' });
    const urlTab = page.locator('#analyze-workspace [role="tab"]', { hasText: 'Paste URL' });
    await uploadTab.click();
    await expect(uploadTab).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('#analyze-workspace input[type="file"]')).toBeAttached();

    await urlTab.click();
    await expect(urlTab).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('#analyze-workspace input[name="audit_url"]')).toBeVisible();

    // 5. Center nav capsule has no vertical separator line on desktop
    if ((viewport?.width || 1440) >= 768) {
      const dividerCount = await page.locator('section.hah-root nav span.w-px').count();
      expect(dividerCount).toBe(0);
    }

    // 6. Axe accessibility scan on Light Mode
    const lightAxe = await new AxeBuilder({ page }).analyze();
    const lightCritical = lightAxe.violations.filter((v) => v.impact === 'critical');
    const lightSerious = lightAxe.violations.filter((v) => v.impact === 'serious');
    if (lightSerious.length > 0 || lightCritical.length > 0) {
      console.log(
        `[Axe Light Mode ${viewport?.width}x${viewport?.height}] critical=${lightCritical.length}, serious=${lightSerious.length}`,
        [...lightCritical, ...lightSerious].map((v) => ({
          id: v.id,
          impact: v.impact,
          help: v.help,
          nodes: v.nodes.length,
        }))
      );
    }
    expect(
      lightCritical,
      `Critical axe violations in Light Mode: ${lightCritical.map((v) => v.id).join(', ')}`
    ).toHaveLength(0);
    expect(
      lightSerious,
      `Serious axe violations in Light Mode: ${lightSerious.map((v) => `${v.id}(${v.nodes.length})`).join(', ')}`
    ).toHaveLength(0);

    expect(consoleErrors, `Console errors: ${consoleErrors.join(' | ')}`).toHaveLength(0);
    expect(pageErrors, `Page errors: ${pageErrors.join(' | ')}`).toHaveLength(0);
  });

  test('Tool Finder Dark Mode toggle (button + Escape) and Axe scan', async ({ page, viewport }) => {
    const consoleErrors = [];
    const pageErrors = [];

    page.on('console', (msg) => {
      if (msg.type() === 'error' && !isIgnoredConsoleError(msg.text())) {
        consoleErrors.push(msg.text());
      }
    });
    page.on('pageerror', (err) => pageErrors.push(String(err)));

    await page.goto('/');
    await page.waitForSelector('section.hah-root');
    await expect(page.getByText('Drop any link to expose hidden sponsors, promo share, and real facts.')).toBeVisible({ timeout: 10000 });

    const isMobile = (viewport?.width || 1440) < 768;
    const toggleBtn = isMobile
      ? page.locator('section.hah-root button[aria-label*="Tool Finder"]')
      : page.locator('section.hah-root nav button', { hasText: 'Tool Finder' });

    // Enter Tool Finder Dark Mode and wait for the 700ms obsidian backdrop fade to settle
    await toggleBtn.click();
    await expect(page.getByText('Skip the comment.')).toBeVisible();
    await page.waitForTimeout(900);
    await expect(page.getByRole('button', { name: 'Extract Tool' })).toBeVisible();
    // Tool Finder Dark Mode Upload File fallback renders and accepts a file
    const tfUploadBtn = page.getByRole('button', { name: /Upload File/i }).first();
    await expect(tfUploadBtn).toBeVisible();
    await expect(page.locator('section.hah-root input[type="file"]').first()).toBeAttached();
    // Light Mode Audit block must be hidden inside Tool Finder Dark Mode
    await expect(page.getByText('Drop any link to expose hidden sponsors, promo share, and real facts.')).toHaveCount(0);

    const darkOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth
    );
    expect(darkOverflow, `Dark Mode overflow at ${viewport?.width}x${viewport?.height}`).toBe(false);

    // Axe scan on Tool Finder Dark Mode
    const darkAxe = await new AxeBuilder({ page }).analyze();
    const darkCritical = darkAxe.violations.filter((v) => v.impact === 'critical');
    const darkSerious = darkAxe.violations.filter((v) => v.impact === 'serious');
    if (darkSerious.length > 0 || darkCritical.length > 0) {
      console.log(
        `[Axe Dark Mode ${viewport?.width}x${viewport?.height}] critical=${darkCritical.length}, serious=${darkSerious.length}`,
        [...darkCritical, ...darkSerious].map((v) => ({
          id: v.id,
          impact: v.impact,
          help: v.help,
          nodes: v.nodes.length,
        }))
      );
    }
    expect(
      darkCritical,
      `Critical axe violations in Tool Finder Dark Mode: ${darkCritical.map((v) => v.id).join(', ')}`
    ).toHaveLength(0);
    expect(
      darkSerious,
      `Serious axe violations in Tool Finder Dark Mode: ${darkSerious.map((v) => `${v.id}(${v.nodes.length})`).join(', ')}`
    ).toHaveLength(0);

    // Exit Tool Finder via Escape key
    await page.keyboard.press('Escape');
    await page.waitForTimeout(900);
    await expect(page.getByText('Drop any link to expose hidden sponsors, promo share, and real facts.')).toBeVisible();
    await expect(page.locator('.hah-lens-glass-rim')).toHaveCount(0);

    // Toggle ON then OFF via navbar button
    await toggleBtn.click();
    await expect(page.getByText('Skip the comment.')).toBeVisible();
    await toggleBtn.click();
    await page.waitForTimeout(900);
    await expect(page.getByText('Drop any link to expose hidden sponsors, promo share, and real facts.')).toBeVisible();

    expect(consoleErrors, `Console errors: ${consoleErrors.join(' | ')}`).toHaveLength(0);
    expect(pageErrors, `Page errors: ${pageErrors.join(' | ')}`).toHaveLength(0);
  });
});
