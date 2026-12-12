/**
 * Replay flows/ JSON (steps from Playwright codegen) and dump form fields.
 */
import { chromium } from '@playwright/test';
import { config } from 'dotenv';
import { access, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gotoApp, isSignInPage, normalizeRoutePrefix, spaDiagnostics, waitForSpaReady } from './auth.mjs';
import { openOuvertureCompte } from './navigation.mjs';

config({ path: join(dirname(fileURLToPath(import.meta.url)), '.env') });

const __dir = dirname(fileURLToPath(import.meta.url));
const FLOWS_DIR = join(__dir, 'flows');
const OUT_DIR = join(__dir, '..', 'output', 'form-harvest', 'flows');
const stateRel = process.env.STORAGE_STATE || '../output/playwright-auth.json';
const STATE = stateRel.startsWith('/') ? stateRel : join(__dir, stateRel);
const BASE_URL = (process.env.BASE_URL || 'http://192.168.1.97:3050').replace(/\/$/, '');
const ROUTE_PREFIX = normalizeRoutePrefix(process.env.ROUTE_PREFIX);
const LOGIN_PATH = process.env.LOGIN_PATH || '/#/access/signin';
const HEADLESS = process.env.HEADLESS !== 'false';

const authOpts = {
  baseUrl: BASE_URL,
  routePrefix: ROUTE_PREFIX,
  loginPath: LOGIN_PATH,
  storagePath: STATE,
};

async function extractFields(page) {
  return page.evaluate(() => {
    const labelFor = (el) => {
      const id = el.id;
      if (id) {
        const lab = document.querySelector(`label[for="${CSS.escape(id)}"]`);
        if (lab) return lab.textContent?.trim() || '';
      }
      const parent = el.closest('.form-group, .field, tr, .row, label');
      if (parent) {
        const lab = parent.querySelector('label');
        if (lab && lab !== el) return lab.textContent?.trim() || '';
      }
      return '';
    };
    const controls = document.querySelectorAll(
      'input:not([type="hidden"]):not([type="submit"]):not([type="button"]), select, textarea',
    );
    const fields = [];
    const seen = new Set();
    for (const el of controls) {
      if (!(el instanceof HTMLElement)) continue;
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden') continue;
      const name = el.getAttribute('name') || el.id || '';
      const key = `${el.tagName}:${name}`;
      if (seen.has(key)) continue;
      seen.add(key);
      let optionsSample;
      if (el.tagName === 'SELECT') {
        optionsSample = [...el.options].slice(0, 40).map((o) => ({
          value: o.value,
          text: o.text?.trim(),
        }));
      }

      fields.push({
        tag: el.tagName.toLowerCase(),
        type: el.getAttribute('type') || (el.tagName === 'SELECT' ? 'select' : 'textarea'),
        name: el.getAttribute('name'),
        id: el.id || null,
        label: labelFor(el).replace(/\s+/g, ' ').slice(0, 200),
        required: el.required,
        readOnly: el.readOnly || el.hasAttribute('readonly'),
        disabled: el.disabled,
        optionsCount: el.tagName === 'SELECT' ? el.options.length : undefined,
        optionsSample,
      });
    }
    return { title: document.title, url: location.href, fieldCount: fields.length, fields };
  });
}

async function runStep(page, context, step, flowId) {
  const optional = step.optional === true;
  const clean = { ...step };
  delete clean.optional;

  try {
    await runStepInner(page, context, clean);
  } catch (e) {
    if (optional) {
      console.warn(`  [${flowId}] optional step skipped:`, e.message || e);
      return;
    }
    throw e;
  }
}

async function runStepInner(page, context, step) {
  if (step.gotoPath) {
    await gotoApp(page, context, authOpts, step.gotoPath);
    return;
  }
  if (step.goto) {
    const hash = step.goto.includes('#') ? step.goto.split('#')[1] : step.goto;
    const path = hash.startsWith('/') ? hash : `/${hash}`;
    await gotoApp(page, context, authOpts, path);
    return;
  }
  if (step.waitFor) {
    const { selector, timeoutMs = 30000 } = step.waitFor;
    await page.locator(selector).first().waitFor({ state: 'visible', timeout: timeoutMs });
    return;
  }
  if (step.waitForSpa !== undefined) {
    const opts =
      typeof step.waitForSpa === 'number'
        ? { timeoutMs: step.waitForSpa, strict: true }
        : { timeoutMs: step.waitForSpa.timeoutMs ?? 60000, strict: step.waitForSpa.strict !== false };
    await waitForSpaReady(page, opts);
    return;
  }
  if (step.openOuvertureCompte) {
    await openOuvertureCompte(page);
    return;
  }
  if (step.waitMs) {
    await page.waitForTimeout(step.waitMs);
    return;
  }
  if (step.hoverLocator) {
    const { selector, hasText } = step.hoverLocator;
    let loc = page.locator(selector);
    if (hasText) loc = loc.filter({ hasText: new RegExp(hasText, 'i') });
    await loc.first().hover({ timeout: 15000 });
    return;
  }
  if (step.clickText) {
    const pattern = new RegExp(step.clickText, 'i');
    const candidates = [
      page.getByRole('button', { name: pattern }),
      page.getByRole('link', { name: pattern }),
      page.getByText(pattern),
      page.locator('button, a, [role="button"]').filter({ hasText: pattern }),
    ];
    for (const loc of candidates) {
      const first = loc.first();
      if (await first.isVisible({ timeout: 2000 }).catch(() => false)) {
        await first.click({ timeout: 15000 });
        return;
      }
    }
    throw new Error(`clickText: no visible match for /${step.clickText}/i`);
  }
  if (step.clickRole) {
    const { role, name, exact } = step.clickRole;
    const loc = page.getByRole(role, { name, exact: exact ?? false });
    await loc.first().click({ timeout: 15000 });
    return;
  }
  if (step.clickLocator) {
    const { selector, hasText } = step.clickLocator;
    let loc = page.locator(selector);
    if (hasText) {
      loc = loc.filter({ hasText: new RegExp(hasText, 'i') });
    }
    await loc.first().click({ timeout: 15000 });
    return;
  }
  if (step.selectLabel) {
    const { label, value, optionLabel } = step.selectLabel;
    const loc = page.getByLabel(label, { exact: false });
    if (value !== undefined) await loc.selectOption(String(value));
    else if (optionLabel) await loc.selectOption({ label: optionLabel });
    return;
  }
  throw new Error(`Unknown step: ${JSON.stringify(step)}`);
}

function mergeFieldSnapshots(tabSnapshots) {
  const merged = [];
  const seen = new Set();
  for (const { tab, fields } of tabSnapshots) {
    for (const f of fields) {
      const key = `${tab}|${f.name}|${f.id}|${f.label}`;
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push({ ...f, tab });
    }
  }
  return merged;
}

async function clickTabLink(page, tabName) {
  const loose = tabName.replace(/'/g, "[''´`]?").replace(/\s+/g, '\\s*');
  const pattern = new RegExp(loose, 'i');
  await page.getByRole('link', { name: pattern }).first().click({ timeout: 15000 });
  await page.waitForTimeout(700);
}

async function runFlow(page, context, flow) {
  const flowId = flow.id || 'flow';
  for (const step of flow.steps) {
    await runStep(page, context, step, flowId);
  }
  await page.waitForTimeout(500);

  const tabSnapshots = [];
  const initial = await extractFields(page);
  tabSnapshots.push({ tab: '_default', ...initial });

  if (Array.isArray(flow.tabs) && flow.tabs.length) {
    for (const tabName of flow.tabs) {
      await clickTabLink(page, tabName);
      const snap = await extractFields(page);
      tabSnapshots.push({ tab: tabName, ...snap });
    }
  }

  const fieldsMerged = mergeFieldSnapshots(
    tabSnapshots.map(({ tab, fields }) => ({ tab, fields })),
  );

  return {
    url: page.url(),
    tabSnapshots,
    fieldCount: fieldsMerged.length,
    fields: fieldsMerged,
  };
}

async function main() {
  await mkdir(OUT_DIR, { recursive: true });

  const arg = process.argv[2];
  let files;
  if (arg) {
    files = [arg.startsWith('/') ? arg : join(FLOWS_DIR, arg)];
  } else {
    const all = await readdir(FLOWS_DIR);
    files = all
      .filter((f) => f.endsWith('.json') && !f.startsWith('_'))
      .map((f) => join(FLOWS_DIR, f));
  }

  if (!files.length) {
    console.error('No flows/*.json — see CODEGEN.md');
    process.exit(1);
  }

  const hasState = await access(STATE).then(() => true).catch(() => false);
  console.log(
    hasState ? `Session file: ${STATE}` : `No session file — will use USER/PASSWORD from .env if needed`,
  );

  const browser = await chromium.launch({ headless: HEADLESS });
  const context = await browser.newContext(hasState ? { storageState: STATE } : {});
  const page = await context.newPage();

  for (const file of files) {
    const flow = JSON.parse(await readFile(file, 'utf8'));
    console.log('Flow:', flow.id || basename(file));
    try {
      const snapshot = await runFlow(page, context, flow);
      const out = join(OUT_DIR, `${flow.id || basename(file, '.json')}.json`);
      await writeFile(
        out,
        JSON.stringify({ ...flow, capturedAt: new Date().toISOString(), snapshot }, null, 2),
        'utf8',
      );
      const tabs = flow.tabs?.length ? ` (${flow.tabs.length} tabs)` : '';
      console.log('  →', snapshot.fieldCount, `fields${tabs} →`, out);
    } catch (e) {
      const url = page.url();
      const signIn = await isSignInPage(page).catch(() => false);
      const id = flow.id || basename(file, '.json');
      const shot = join(OUT_DIR, `debug-${id}.png`);
      await page.screenshot({ path: shot, fullPage: true }).catch(() => {});
      const labels = await page
        .locator('button, a[href], [role="button"], .btn')
        .allInnerTexts()
        .catch(() => []);
      const sample = [...new Set(labels.map((t) => t.replace(/\s+/g, ' ').trim()).filter(Boolean))].slice(
        0,
        25,
      );
      console.error('  FAIL:', e.message || e);
      console.error('  URL at failure:', url);
      console.error('  Screenshot:', shot);
      if (sample.length) console.error('  Visible buttons/links (sample):', sample.join(' | '));
      if (!url.includes('#/')) {
        console.error('  Hint: fix .env → ROUTE_PREFIX="/#" (required for Atlantis hash router)');
      }
      if (signIn) console.error('  Hint: add USER/PASSWORD to .env or refresh: npm run codegen:auth');
      const diag = await spaDiagnostics(page).catch(() => null);
      if (diag) console.error('  SPA diag:', JSON.stringify(diag));
    }
  }

  await browser.close();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
