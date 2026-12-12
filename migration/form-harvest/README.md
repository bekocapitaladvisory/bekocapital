# Form harvest (Playwright)

Capture **input fields and labels** on Atlantis for mapping to the new BEKO model.

| Method                                          | When                                                 |
| ----------------------------------------------- | ---------------------------------------------------- |
| **[Codegen + flows](CODEGEN.md)** (recommended) | Sub-menus, tabs, modals (Instruments, Paramètres, …) |
| **`harvest.mjs`**                               | Quick pass on flat URLs in `routes.json`             |

## Prerequisites

- BEKO approval; on **LAN** or VPN with route to `192.168.1.0/24`.
- Node 18+.

**URL:** `http://192.168.1.97:3050/#/ui/sgi/...` — set in `.env` (`BASE_URL`, `ROUTE_PREFIX=/#`).

```bash
nc -vz 192.168.1.97 3050
```

## Setup

```bash
cd migration/form-harvest
cp .env.example .env
npm install
npx playwright install chromium
chmod +x codegen.sh
```

## Recommended: codegen workflow

```bash
# 1) Log in once, save cookies
npm run codegen:auth

# 2) Record clicks — copy locators into flows/*.json (see CODEGEN.md)
npm run codegen

# 3) Replay flows and export fields
npm run flows:headed
```

Output: `migration/output/form-harvest/flows/*.json`

## Optional: bulk URL harvest

```bash
npm run harvest:headed
```

Output: `migration/output/form-harvest/*.json`

## Browser console → repo folder (recommended on site)

Browsers cannot write to your disk directly. Run a **local receiver** on your Mac:

```bash
# terminal 1 — leave running
npm run harvest:receive
```

On Atlantis in Chrome: paste all of [`browser-console-harvest.js`](browser-console-harvest.js) on each form/tab.

Files land in **`migration/output/form-harvest/manual/`** (gitignored — may contain client data).

Console should show: `Saved in project: …/manual/ui_sgi_….json` and a **Path:** line (e.g. `Client Personne Physique › Informations du Compte`).

**One paste per tab** on multi-tab forms (Identification, Informations du Compte, Barème, …).

Build a single hierarchy map from all manual captures:

```bash
npm run harvest:merge
```

→ `migration/output/form-harvest/manual/_SYSTEM_MAP.json` (screens → tabs → fields).

## Merge results

1. Labels/`name` → CDC EXD-\* / `NOMENCLATURE_BDD.md`
2. `name`/`id` → Atlantis columns / SQL inventory
3. Workshop with BEKO for mandatory fields and rules
