/**
 * Merge migration/output/form-harvest/manual/*.json → _SYSTEM_MAP.json
 */
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dir = dirname(fileURLToPath(import.meta.url));
const MANUAL = join(__dir, '..', 'output', 'form-harvest', 'manual');
const OUT = join(MANUAL, '_SYSTEM_MAP.json');

function screenKey(ctx, url) {
  const hash = ctx?.hashPath || tryHash(url);
  const screen = ctx?.formTitle || ctx?.screen || ctx?.pageSection || 'Unknown screen';
  return `${hash}|${screen}`;
}

function tryHash(url) {
  try {
    return new URL(url).hash.replace(/^#\/?/, '') || '/';
  } catch {
    return '/';
  }
}

function tabKey(ctx) {
  return ctx?.formTab || ctx?.tab || ctx?.tabActive || ctx?.listTab || '_default';
}

const files = (await readdir(MANUAL)).filter(
  (f) => f.endsWith('.json') && f !== '_SYSTEM_MAP.json',
);
const screens = {};
let captureCount = 0;
let fieldCount = 0;

for (const file of files.sort()) {
  let data;
  try {
    data = JSON.parse(await readFile(join(MANUAL, file), 'utf8'));
  } catch {
    continue;
  }
  if (!data.fields?.length) continue;

  captureCount += 1;
  const ctx = data.context || {
    hashPath: tryHash(data.url),
    screen: data.screen || null,
    tab: data.tab || null,
    pathLabel: data.tab ? `${data.screen || ''} › ${data.tab}` : data.screen,
  };

  const sk = screenKey(ctx, data.url);
  if (!screens[sk]) {
    screens[sk] = {
      hashPath: ctx.hashPath || tryHash(data.url),
      screen: ctx.screen,
      topNav: ctx.topNav,
      pathLabel: ctx.pathLabel,
      tabsCatalog: ctx.tabs || [],
      captures: [],
      tabs: {},
    };
  }

  const screen = screens[sk];
  if (ctx.tabs?.length && !screen.tabsCatalog.length) screen.tabsCatalog = ctx.tabs;
  const tk = tabKey(ctx);

  screen.tabs[tk] = {
    pathLabel: ctx.pathLabel,
    capturedAt: data.capturedAt,
    sourceFile: file,
    fieldCount: data.fields.length,
    fields: data.fields,
  };

  for (const f of data.fields) fieldCount += 1;

  screen.captures.push({
    file,
    capturedAt: data.capturedAt,
    tab: tk,
    pathLabel: ctx.pathLabel,
    fieldCount: data.fields.length,
  });
}

const map = {
  generatedAt: new Date().toISOString(),
  captureFiles: files.length,
  captureCount,
  fieldRows: fieldCount,
  screenCount: Object.keys(screens).length,
  screens: Object.fromEntries(
    Object.entries(screens).sort(([a], [b]) => a.localeCompare(b)),
  ),
};

await writeFile(OUT, JSON.stringify(map, null, 2), 'utf8');
console.log('Wrote', OUT);
console.log('Screens:', map.screenCount, '| tab captures:', captureCount, '| field rows:', fieldCount);
