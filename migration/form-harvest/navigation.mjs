/** Reach « Ouverture de Compte » — dashboard often has no link until a client menu is opened. */
export async function openOuvertureCompte(page) {
  const ouverture = page.getByRole('link', { name: /ouverture de compte/i });
  if (await ouverture.first().isVisible({ timeout: 2500 }).catch(() => false)) {
    await ouverture.first().click({ timeout: 15000 });
    return;
  }

  const navLabels = ['Clients & Comptes', 'Clients', 'Espace Client'];
  for (const label of navLabels) {
    const tab = page.locator('#top-nav a').filter({ hasText: new RegExp(label.replace(/&/g, '&'), 'i') });
    if (!(await tab.first().isVisible({ timeout: 1500 }).catch(() => false))) continue;
    await tab.first().click({ timeout: 15000 });
    await page.waitForTimeout(1200);
    if (await ouverture.first().isVisible({ timeout: 5000 }).catch(() => false)) {
      await ouverture.first().click({ timeout: 15000 });
      return;
    }
  }

  if (await page.getByText(/ouverture de compte/i).first().isVisible({ timeout: 2000 }).catch(() => false)) {
    await page.getByText(/ouverture de compte/i).first().click({ timeout: 15000 });
    return;
  }

  throw new Error(
    'Link « Ouverture de Compte » not found. Dashboard body is often empty until i18n loads — run npm run codegen:auth after a manual login, or HEADLESS=false and wait on home.',
  );
}
