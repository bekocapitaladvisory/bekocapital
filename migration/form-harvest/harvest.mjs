/**
 * Harvest visible form controls from Atlantis (or any server-rendered app).
 * Output: migration/output/form-harvest/<slug>.json + summary.csv
 *
 * Does NOT submit forms or change data if OPEN_MODAL_ONLY=true (default).
 */
import { chromium } from '@playwright/test';
import { config } from 'dotenv';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import routes from './routes.json' with { type: 'json' };
import { normalizeRoutePrefix } from './auth.mjs';

config({ path: join(dirname(fileURLToPath(import.meta.url)), '.env') });

const __dir = dirname(fileURLToPath(import.meta.url));
const OUT_DIR = join(__dir, '..', 'output', 'form-harvest');

const BASE_URL = (process.env.BASE_URL || '').replace(/\/$/, '');
/** BEKO Atlantis SPA: set ROUTE_PREFIX=/# so paths become ...:3050/#/ui/sgi/... */
const ROUTE_PREFIX = normalizeRoutePrefix(process.env.ROUTE_PREFIX);
const LOGIN_PATH = process.env.LOGIN_PATH || '/#/access/signin';
const HEADLESS = process.env.HEADLESS !== 'false';
const STORAGE_STATE = process.env.STORAGE_STATE
  ? join(__dir, process.env.STORAGE_STATE)
  : null;
const MODAL_TRIGGERS = (process.env.MODAL_TRIGGERS || 'Ajouter,Nouveau')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);
const OPEN_MODAL = process.env.OPEN_MODAL_ONLY !== 'false';

function slug(path) {
  return path.replace(/^\//, '').replace(/\//g, '_') || 'root';
}

/** Extract fields from current DOM (main page + open modals). */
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
      const prev = el.previousElementSibling;
      if (prev?.tagName === 'LABEL') return prev.textContent?.trim() || '';
      return '';
    };

    const controls = document.querySelectorAll(
      'input:not([type="hidden"]):not([type="submit"]):not([type="button"]), select, textarea',
    );
    const seen = new Set();
    const fields = [];

    for (const el of controls) {
      if (!(el instanceof HTMLElement)) continue;
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden') continue;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) continue;

      const name = el.getAttribute('name') || el.id || '';
      const key = `${el.tagName}:${name}:${labelFor(el)}`;
      if (seen.has(key)) continue;
      seen.add(key);

      let options = [];
      if (el.tagName === 'SELECT') {
        options = [...el.options].slice(0, 30).map((o) => ({
          value: o.value,
          text: o.text?.trim(),
        }));
      }

      fields.push({
        tag: el.tagName.toLowerCase(),
        type: el.getAttribute('type') || (el.tagName === 'SELECT' ? 'select' : 'textarea'),
        name: el.getAttribute('name') || null,
        id: el.id || null,
        label: labelFor(el).replace(/\s+/g, ' ').slice(0, 200),
        required: el.required || el.getAttribute('aria-required') === 'true',
        readOnly: el.readOnly || el.hasAttribute('readonly'),
        disabled: el.disabled,
        placeholder: el.getAttribute('placeholder'),
        optionsCount: el.tagName === 'SELECT' ? el.options.length : undefined,
        optionsSample: options.length ? options : undefined,
      });
    }

    return {
      title: document.title,
      h1: document.querySelector('h1')?.textContent?.trim() || null,
      url: location.href,
      fieldCount: fields.length,
      fields,
    };
  });
}

async function tryOpenModal(page) {
  if (!OPEN_MODAL) return { opened: false, trigger: null };
  for (const text of MODAL_TRIGGERS) {
    const btn = page.getByRole('button', { name: new RegExp(text, 'i') }).first();
    if (await btn.isVisible({ timeout: 800 }).catch(() => false)) {
      await btn.click({ timeout: 5000 }).catch(() => {});
      await page.waitForTimeout(800);
      return { opened: true, trigger: text };
    }
    const link = page.getByRole('link', { name: new RegExp(text, 'i') }).first();
    if (await link.isVisible({ timeout: 500 }).catch(() => false)) {
      await link.click({ timeout: 5000 }).catch(() => {});
      await page.waitForTimeout(800);
      return { opened: true, trigger: text };
    }
  }
  return { opened: false, trigger: null };
}

async function login(page) {
  const user = process.env.USER;
  const pass = process.env.PASSWORD;
  if (!user || !pass) {
    console.warn('USER/PASSWORD not set — expecting STORAGE_STATE or public pages.');
    return;
  }
  await page.goto(`${BASE_URL}${LOGIN_PATH}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  const userSel = process.env.SELECTOR_USER || 'input[type="text"]';
  const passSel = process.env.SELECTOR_PASSWORD || 'input[type="password"]';
  const submitSel = process.env.SELECTOR_SUBMIT || 'button[type="submit"]';

  await page.locator(userSel).first().fill(user);
  await page.locator(passSel).first().fill(pass);
  await page.locator(submitSel).first().click();
  await page.waitForLoadState('networkidle', { timeout: 30000 }).catch(() => {});
  if (STORAGE_STATE) {
    await mkdir(dirname(STORAGE_STATE), { recursive: true });
    await page.context().storageState({ path: STORAGE_STATE });
    console.log('Saved session:', STORAGE_STATE);
  }
}

async function main() {
  if (!BASE_URL) {
    console.error('Set BASE_URL in migration/form-harvest/.env');
    process.exit(1);
  }

  await mkdir(OUT_DIR, { recursive: true });

  const browser = await chromium.launch({ headless: HEADLESS });
  const contextOpts = {};
  if (STORAGE_STATE) {
    try {
      const { access } = await import('node:fs/promises');
      await access(STORAGE_STATE);
      contextOpts.storageState = STORAGE_STATE;
    } catch {
      /* first run: login will create it */
    }
  }
  const context = await browser.newContext(contextOpts);
  const page = await context.newPage();

  if (!contextOpts.storageState) await login(page);

  const summary = [];

  for (const route of routes) {
    const url = `${BASE_URL}${ROUTE_PREFIX}${route.path}`;
    const entry = { path: route.path, name: route.name, url, ok: false, error: null };
    try {
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
      await page.waitForTimeout(1200);

      const listView = await extractFields(page);
      const modal = await tryOpenModal(page);
      let modalView = null;
      if (modal.opened) {
        modalView = await extractFields(page);
      }

      const payload = {
        route: route.name,
        path: route.path,
        capturedAt: new Date().toISOString(),
        listView,
        modal: modal.opened ? { trigger: modal.trigger, ...modalView } : null,
      };

      const outFile = join(OUT_DIR, `${slug(route.path)}.json`);
      await writeFile(outFile, JSON.stringify(payload, null, 2), 'utf8');

      entry.ok = true;
      entry.listFields = listView.fieldCount;
      entry.modalFields = modalView?.fieldCount ?? 0;
      entry.modalTrigger = modal.trigger;
      console.log(`OK ${route.path} — ${listView.fieldCount} fields` + (modal.opened ? ` + modal ${modalView?.fieldCount}` : ''));
    } catch (e) {
      entry.error = String(e.message || e);
      console.warn(`FAIL ${route.path}:`, entry.error);
    }
    summary.push(entry);
  }

  const csv = [
    'path,name,ok,listFields,modalFields,modalTrigger,error',
    ...summary.map((r) =>
      [r.path, `"${r.name.replace(/"/g, '""')}"`, r.ok, r.listFields ?? '', r.modalFields ?? '', r.modalTrigger ?? '', `"${(r.error || '').replace(/"/g, '""')}"`].join(','),
    ),
  ].join('\n');
  await writeFile(join(OUT_DIR, 'summary.csv'), csv, 'utf8');
  await writeFile(join(OUT_DIR, 'summary.json'), JSON.stringify(summary, null, 2), 'utf8');

  await browser.close();
  console.log('\nOutput:', OUT_DIR);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
