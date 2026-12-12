import { mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';

/** BEKO Atlantis uses hash routes: http://host:3050/#/ui/sgi/... */
export function normalizeRoutePrefix(routePrefix) {
  const raw = (routePrefix ?? '/#').trim();
  if (!raw || raw === '/') return '/#';
  if (!raw.includes('#')) return '/#';
  return raw.startsWith('/') ? raw : `/${raw}`;
}

export function appUrl(baseUrl, routePrefix, path = '') {
  const base = baseUrl.replace(/\/$/, '');
  const p = path.startsWith('/') ? path : path ? `/${path}` : '';

  if (path.includes('#/') || (path.startsWith('/') && path.includes('#'))) {
    return `${base}${p}`;
  }

  const prefix = normalizeRoutePrefix(routePrefix);
  return `${base}${prefix}${p}`;
}

export async function spaDiagnostics(page) {
  return page.evaluate(() => {
    const body = document.querySelector('#my-body');
    const text = document.body.innerText;
    return {
      hasTemplateKeys: /\{\{app\.\S+\}\}/.test(text),
      myBodyLength: body?.innerText?.trim().length ?? 0,
      hash: location.hash,
    };
  });
}

/** True if sign-in form is visible. */
export async function isSignInPage(page) {
  return page
    .getByRole('textbox', { name: /login|identifiant/i })
    .isVisible({ timeout: 2500 })
    .catch(() => false);
}

/** Atlantis labels from codegen: Login, Mot de passe, Connexion. */
export async function loginWithEnv(page, context, { baseUrl, loginPath, storagePath }) {
  const user = process.env.USER?.trim();
  const pass = process.env.PASSWORD;
  if (!user || !pass) {
    throw new Error(
      'Not logged in. Set USER/PASSWORD in .env or run: npm run codegen:auth (close codegen after login).',
    );
  }

  const signInUrl = loginPath.includes('#')
    ? appUrl(baseUrl, '', loginPath)
    : appUrl(baseUrl, '/#', loginPath || '/access/signin');

  await page.goto(signInUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.getByRole('textbox', { name: /login/i }).fill(user);
  await page.getByRole('textbox', { name: /mot de passe/i }).fill(pass);
  await page.getByRole('button', { name: /connexion/i }).click();
  await page.waitForURL((url) => !url.hash.includes('signin'), { timeout: 45000 }).catch(() => {});
  await page.waitForLoadState('networkidle', { timeout: 45000 }).catch(() => {});
  await page.waitForTimeout(2500);

  if (await isSignInPage(page)) {
    throw new Error('Login failed — check USER/PASSWORD in .env');
  }

  const diag = await spaDiagnostics(page);
  if (diag.hasTemplateKeys || diag.myBodyLength < 30) {
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForLoadState('networkidle', { timeout: 45000 }).catch(() => {});
    await page.waitForTimeout(3000);
  }

  await waitForSpaReady(page, { timeoutMs: 120000, strict: true });

  if (storagePath) {
    await mkdir(dirname(storagePath), { recursive: true });
    await context.storageState({ path: storagePath });
  }
}

/** Wait until Atlantis shell + i18n are ready (no raw {{app.*}} in the page). */
export async function waitForSpaReady(page, { timeoutMs = 60000, strict = false } = {}) {
  await page.locator('#top-nav, #my-body').first().waitFor({ state: 'visible', timeout: timeoutMs });

  let ready = false;
  try {
    await page.waitForFunction(
      () => {
        if (/\{\{app\.\S+\}\}/.test(document.body.innerText)) return false;
        const body = document.querySelector('#my-body');
        return Boolean(body && body.innerText.replace(/\s+/g, ' ').trim().length > 30);
      },
      { timeout: timeoutMs },
    );
    ready = true;
  } catch {
    ready = false;
  }

  if (strict && !ready) {
    const diag = await spaDiagnostics(page);
    if (diag.hasTemplateKeys) {
      throw new Error(
        'Atlantis i18n not loaded (labels like {{app.sgi.PortefeuilleSGI}}). Log in manually in Chrome, wait for the home screen to look normal, then: npm run codegen:auth',
      );
    }
    throw new Error(
      `#my-body is empty (${diag.myBodyLength} chars). Session may be invalid or the app did not boot — try codegen:auth after manual login.`,
    );
  }
}

/**
 * Open an in-app URL; if session is missing, log in with USER/PASSWORD when set.
 */
export async function gotoApp(page, context, { baseUrl, routePrefix, loginPath, storagePath }, targetPath) {
  const url = appUrl(baseUrl, routePrefix, targetPath);
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForLoadState('networkidle', { timeout: 25000 }).catch(() => {});

  if (await isSignInPage(page)) {
    await loginWithEnv(page, context, { baseUrl, loginPath, storagePath });
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForLoadState('networkidle', { timeout: 25000 }).catch(() => {});
  }

  if (await isSignInPage(page)) {
    throw new Error('Still on sign-in after login attempt.');
  }

  if (!page.url().includes('#/')) {
    throw new Error(
      `URL has no hash route (got ${page.url()}). Set ROUTE_PREFIX="/#" in .env — not "/" alone.`,
    );
  }

  await waitForSpaReady(page, { timeoutMs: 90000, strict: false });
}
