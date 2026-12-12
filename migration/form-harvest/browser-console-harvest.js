/**
 * Paste in DevTools Console on Atlantis (Chrome/Edge).
 * Captures fields + hierarchy: route → page → form (modal) → form tab.
 *
 *   npm run harvest:receive
 * Paste once per *form* tab (Identification, Informations du Compte, …)
 *   npm run harvest:merge
 */
(() => {
  const RECEIVER = 'http://127.0.0.1:3939/save';

  const labelFor = (el) => {
    if (el.labels?.length) return el.labels[0].innerText.trim();
    const id = el.id;
    if (id) {
      const lab = document.querySelector(`label[for="${CSS.escape(id)}"]`);
      if (lab) return lab.innerText.trim();
    }
    const parent = el.closest('.form-group, .field, tr, .row');
    const lab = parent?.querySelector('label');
    return lab?.innerText?.trim() || el.getAttribute('aria-label') || '';
  };

  const visible = (el) => {
    if (!(el instanceof Element)) return false;
    const s = getComputedStyle(el);
    if (s.display === 'none' || s.visibility === 'hidden') return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 || r.height > 0;
  };

  function readTabBar(container) {
    if (!container) return { labels: [], active: null };
    const uls = container.querySelectorAll('ul.nav-tabs, ul.nav-pills, [role="tablist"]');
    let bestUl = null;
    let bestCount = 0;
    for (const ul of uls) {
      const links = ul.querySelectorAll(':scope > li > a, [role="tab"]');
      if (links.length > bestCount) {
        bestCount = links.length;
        bestUl = ul;
      }
    }
    if (!bestUl || bestCount < 2) return { labels: [], active: null };

    const tabs = [...bestUl.querySelectorAll(':scope > li > a, [role="tab"]')]
      .map((a) => {
        const label = a.innerText.replace(/\s+/g, ' ').trim();
        if (!label) return null;
        const li = a.closest('li');
        const active =
          li?.classList.contains('active') ||
          a.classList.contains('active') ||
          a.getAttribute('aria-selected') === 'true';
        return { label, active };
      })
      .filter(Boolean);

    return {
      labels: tabs.map((t) => t.label),
      active: tabs.find((t) => t.active)?.label ?? null,
    };
  }

  function isModalVisible(m) {
    const s = getComputedStyle(m);
    if (s.display === 'none' || s.visibility === 'hidden') return false;
    if (m.getAttribute('aria-hidden') === 'true') return false;
    const r = m.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    return m.classList.contains('in') || m.classList.contains('show') || s.opacity !== '0';
  }

  /** Modal / panel that owns the visible fields (not the list behind it). */
  function findFormContainer() {
    const modals = [...document.querySelectorAll('.modal')].filter(isModalVisible);
    if (modals.length) {
      let best = modals[0];
      let bestN = 0;
      for (const m of modals) {
        const root = m.querySelector('.modal-content') || m;
        const n = [...root.querySelectorAll('input, select, textarea')].filter(visible).length;
        if (n >= bestN) {
          bestN = n;
          best = m;
        }
      }
      if (bestN > 0) return best.querySelector('.modal-content') || best;
    }

    const controls = [
      ...document.querySelectorAll(
        'input:not([type="hidden"]):not([type="submit"]):not([type="button"]), select, textarea',
      ),
    ].filter(visible);

    if (!controls.length) return document.querySelector('#my-body') || document.body;

    let best = null;
    let bestN = 0;
    for (const panel of document.querySelectorAll('.panel, .widget')) {
      if (!visible(panel)) continue;
      const n = [...panel.querySelectorAll('input, select, textarea')].filter(visible).length;
      if (n > bestN) {
        bestN = n;
        best = panel;
      }
    }
    return best || controls[0].closest('#my-body') || document.body;
  }

  function captureContext(formContainer) {
    const hashRoute = location.hash.replace(/^#\/?/, '') || '';
    const hashPath = hashRoute.startsWith('/') ? hashRoute : `/${hashRoute}`;
    const body = document.querySelector('#my-body');

    const topNavEl = document.querySelector(
      '#top-nav li.active a, #top-nav a.active, #top-nav .active a',
    );
    const topNav = topNavEl?.innerText?.replace(/\s+/g, ' ').trim() || null;

    const inModal =
      formContainer.matches?.('.modal, .modal.in, .modal.show') ||
      formContainer.closest?.('.modal');

    let pageSection = null;
    if (body) {
      for (const sel of ['h1', 'h2', '.page-title', '.panel-title']) {
        for (const el of body.querySelectorAll(sel)) {
          if (inModal && formContainer.contains(el)) continue;
          const t = el.innerText?.replace(/\s+/g, ' ').trim();
          if (t && t.length < 120 && !/^client personne/i.test(t)) {
            pageSection = t;
            break;
          }
        }
        if (pageSection) break;
      }
    }

    let formTitle = null;
    for (const sel of ['.modal-title', '.panel-heading h3', '.panel-heading', 'h3', 'h4']) {
      const el = formContainer.querySelector(sel);
      const t = el?.innerText?.replace(/\s+/g, ' ').trim();
      if (t && t.length < 120) {
        formTitle = t;
        break;
      }
    }

    const formTabs = readTabBar(formContainer);

    let listTab = null;
    let listTabs = [];
    if (body) {
      for (const ul of body.querySelectorAll('ul.nav-tabs')) {
        if (formContainer.contains(ul)) continue;
        const bar = readTabBar(ul.parentElement || ul);
        if (bar.labels.length > listTabs.length) {
          listTabs = bar.labels;
          listTab = bar.active;
        }
      }
    }
    const pageTab = listTab;

    const breadcrumb = [...document.querySelectorAll('.breadcrumb li, ol.breadcrumb li')]
      .map((li) => li.innerText.replace(/\s+/g, ' ').trim())
      .filter(Boolean);

    const formTab = formTabs.active;
    const tab = formTab || pageTab;

    const pathParts = [...breadcrumb];
    if (topNav) pathParts.push(topNav);
    if (pageSection) pathParts.push(pageSection);
    if (pageTab && !formTitle) pathParts.push(pageTab);
    if (formTitle && formTitle !== pageSection) pathParts.push(formTitle);
    if (formTab) pathParts.push(formTab);
    else if (pageTab && formTitle) pathParts.push(pageTab);

    const pathLabel = [...new Set(pathParts.filter(Boolean))].join(' › ');

    return {
      hashPath,
      hashRoute,
      documentTitle: document.title,
      topNav,
      pageSection,
      formTitle,
      listTab: pageTab,
      pageTab,
      listTabs,
      formTab,
      formTabs: formTabs.labels,
      tab,
      tabActive: tab,
      breadcrumb,
      pathLabel,
      screen: formTitle || pageSection,
    };
  }

  const formContainer = findFormContainer();
  const context = captureContext(formContainer);

  const fields = [];
  const seen = new Set();

  const scope = formContainer.querySelectorAll(
    'input:not([type="hidden"]):not([type="submit"]):not([type="button"]), select, textarea',
  );

  for (const el of scope) {
    if (!visible(el)) continue;
    const rawLabel = labelFor(el).replace(/\s+/g, ' ').slice(0, 200);
    const ngModel =
      el.getAttribute('ng-model') ||
      el.getAttribute('data-ng-model') ||
      el.getAttribute('ng-bind') ||
      null;
    // Atlantis often leaves id/name empty — dedupe by label + ng-model, not id alone
    const key = `${el.tagName}:${el.id || ''}:${el.name || ''}:${ngModel || ''}:${rawLabel}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const row = {
      tag: el.tagName.toLowerCase(),
      type: el.type || (el.tagName === 'SELECT' ? 'select-one' : 'textarea'),
      name: el.name || null,
      id: el.id || null,
      ngModel,
      label: rawLabel,
      labelRequired: /^\*\s*/.test(rawLabel) || el.required,
      required: el.required,
      readOnly: el.readOnly,
      disabled: el.disabled,
      pathLabel: context.pathLabel,
      pageSection: context.pageSection,
      formTitle: context.formTitle,
      formTab: context.formTab,
      pageTab: context.pageTab,
      listTab: context.pageTab,
      tab: context.tab,
      hashPath: context.hashPath,
    };

    if (el.tagName === 'SELECT') {
      const options = [...el.options].map((o) => ({
        value: o.value,
        text: o.text.replace(/\s+/g, ' ').trim(),
        selected: o.selected,
      }));
      row.optionsCount = options.length;
      row.options = options.length <= 80 ? options : options.slice(0, 80);
      if (options.length > 80) row.optionsTruncated = true;
    }

    fields.push(row);
  }

  const out = {
    url: location.href,
    title: document.title,
    capturedAt: new Date().toISOString(),
    context,
    fieldCount: fields.length,
    fields,
  };

  const json = JSON.stringify(out, null, 2);
  window.__bekoFieldHarvest = out;

  console.log('%c BEKO field harvest ', 'background:#0a0;color:#fff;font-weight:bold');
  console.log('Path:', context.pathLabel);
  console.log('Form tab:', context.formTab, '| Page tab:', context.pageTab);
  console.log('Fields:', fields.length);

  function downloadJson() {
    const slug = context.hashPath.replace(/[^\w-]+/g, '_').slice(0, 50) || 'form';
    const tabSlug = (context.formTab || context.tab || 'tab').replace(/[^\w-]+/g, '_').slice(0, 30);
    const blob = new Blob([json], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `beko-fields-${slug}-${tabSlug}-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  window.__bekoDownloadFieldHarvest = downloadJson;

  fetch(RECEIVER, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: json,
  })
    .then(async (r) => {
      const data = await r.json().catch(() => ({}));
      if (r.ok && data.ok) {
        console.log('%c Saved in project: ' + data.file, 'color:#080;font-weight:bold');
      } else {
        throw new Error(data.error || r.statusText);
      }
    })
    .catch((err) => {
      console.warn('Receiver not running (' + err.message + '). Start: npm run harvest:receive');
      if (typeof copy === 'function') {
        try {
          copy(json);
          console.log('Copied to clipboard (Cmd+V).');
        } catch {
          downloadJson();
        }
      } else {
        downloadJson();
      }
    });

  return out;
})();
