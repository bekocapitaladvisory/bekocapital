# Atlantis UI capture with Playwright Codegen

Use **codegen** when screens need **sub-menus, tabs, or modals** (e.g. Instruments → Obligations → Ajouter). The bulk `harvest.mjs` only opens top-level URLs.

## 1. One-time setup (on BEKO LAN, VPN off)

```bash
cd migration/form-harvest
cp .env.example .env
# Edit USER/PASSWORD if harvest.mjs logs in for you; codegen:auth is manual login in the browser
# Hash paths must be quoted in .env: LOGIN_PATH="/#/access/signin"
npm install
npx playwright install chromium
```

If `npm run codegen:auth` fails with a `.env` syntax error, you are on an old `codegen.sh` that ran `source .env` — update the repo. Selector lines like `button:has-text("Connexion")` are for Node/Playwright only, not bash.

## 2. Save login session

```bash
chmod +x codegen.sh
./codegen.sh --save-auth
```

1. Browser opens on `http://192.168.1.97:3050/#/access/signin`
2. Log in manually
3. **Close** the Playwright Codegen window → session saved to `migration/output/playwright-auth.json`

## 3. Record a journey (sub-menus)

```bash
./codegen.sh
```

1. You start **already logged in** (if `playwright-auth.json` exists)
2. **Click** your way: menu → tab → Ajouter → etc.
3. In the **Codegen panel**, copy the generated lines (`page.getByRole(...)`, `page.locator(...)`) into a flow file (see below)
4. Do **not** click Enregistrer / Valider on real production unless IT allows — stop on the open form

Repeat for each referential:

| Flow file                           | Example path                               |
| ----------------------------------- | ------------------------------------------ |
| `flows/instruments-obligation.json` | Instruments → onglet Obligations → Ajouter |
| `flows/instruments-bon.json`        | … → Bons                                   |
| `flows/demande-compte.json`         | Demande compte → création PP               |

## 4. Turn recording into a flow JSON

Copy steps from codegen into `flows/<name>.json`:

```json
{
  "id": "instruments-obligation-ajouter",
  "name": "Instruments — Obligation — Ajouter",
  "steps": [
    { "goto": "http://192.168.1.97:3050/#/ui/sgi/instruments-financiers" },
    { "clickText": "Obligations" },
    { "clickText": "Ajouter" },
    { "waitMs": 800 }
  ]
}
```

Supported step types in `run-flows.mjs`:

| Step        | Example                                                |
| ----------- | ------------------------------------------------------ |
| `goto`      | full URL with `#/…`                                    |
| `clickText` | visible link/button/tab text (regex, case-insensitive) |
| `clickRole` | `{ "role": "button", "name": "Ajouter" }`              |
| `waitMs`    | pause for modal animation                              |

Prefer **`clickRole`** when codegen shows `getByRole('tab', { name: '…' })`.

**From your Ouverture de Compte recording — keep vs drop:**

| Keep in `flows/*.json`                              | Drop (handled elsewhere)                                                                       |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `#top-nav a` + `Clients & Comptes` → `clickLocator` | `page.goto` login + `fill` password → use `npm run codegen:auth`                               |
| `getByRole('link', … 'Ouverture de Compte')`        | Emoji in name is OK; use partial name `Ouverture de Compte`                                    |
| `getByRole('button', … 'Personne Physique')`        | `#my-body` + `ControlOrMeta` zoom keys (accidental)                                            |
| Field clicks at the end                             | Not needed — `run-flows.mjs` dumps all visible inputs after last step                          |
| `<select>` dropdowns                                | **Do not** click every option — all `<option>` rows in the DOM are exported in `optionsSample` |

**Debug screenshot: empty `#my-body`, no « Ouverture de Compte », or `{{app.sgi.…}}` on a nav tile?**

You are **not missing a harvest step** — the automated session never reaches the same state as your manual codegen run.

1. In **Chrome** (not Playwright): log in, wait until labels are normal (no `{{app.…}}`) and you see **🔥 Ouverture de Compte** (or open **Clients & Comptes** / **Espace Client** first).
2. `npm run codegen:auth` → close codegen to save `playwright-auth.json`.
3. `node run-flows.mjs flows/clients-ouverture-compte-pdc.json` (uses saved session + `openOuvertureCompte` helper).

`.env` login alone often boots the shell without i18n; **codegen:auth after manual login** is the reliable path.

### Browser console harvest (no Playwright)

1. On your Mac: **`npm run harvest:receive`** (keep it running).
2. On Atlantis: paste all of [`browser-console-harvest.js`](browser-console-harvest.js) once per tab.

JSON is **POSTed to localhost** and saved under **`migration/output/form-harvest/manual/`**. Console: `Saved in project: …`.

If the receiver is off, the script falls back to clipboard or download.

For huge dropdowns, cross-check **`value`** codes against SQL lookup tables in the `.bak`.

**Flow timeout on `#top-nav`?** Prefer **direct hash URLs** (`gotoPath`: `/ui/sgi/demande-compte`) after dashboard warm-up. Set **USER/PASSWORD** in `.env`; `run-flows` will log in if the session file is missing or expired.

Ouverture compte (from codegen — link on dashboard, **not** `/demande-compte` alone):

| Flow                                | Modes / tabs                  |
| ----------------------------------- | ----------------------------- |
| `clients-ouverture-compte-pp.json`  | Personne Physique + 4 onglets |
| `clients-ouverture-compte-pm.json`  | Personne Morale + 7 onglets   |
| `clients-ouverture-compte-pdc.json` | Personne Déjà Cliente         |

Put `"tabs": [ "Informations du Compte", … ]` in JSON — `run-flows` clicks each tab link and merges `fields[]` with a `tab` property. Drop login, Annuler/Oui, zoom keys from codegen.

**Never commit** generated `.spec.ts` files that contain passwords. Put secrets only in gitignored `.env` or rely on saved storage.

## 5. Run flow → field JSON

```bash
node run-flows.mjs
# or one file:
node run-flows.mjs flows/instruments-obligation.json
```

Output: `migration/output/form-harvest/flows/<id>.json` with the same `fields[]` structure as bulk harvest.

Optional: save Playwright’s full recording:

```bash
# In codegen UI: set output path to recordings/my-flow.spec.ts
mkdir -p recordings
```

Keep `.spec.ts` files as **human-readable backup**; **`flows/*.json` + run-flows** is what we run in batch.

## 6. Merge with bulk harvest

| Source           | Use for                  |
| ---------------- | ------------------------ |
| `harvest.mjs`    | Fast pass on flat URLs   |
| `run-flows.mjs`  | Tabs, sub-menus, wizards |
| DB `sys.columns` | Technical column names   |

→ `docs/MODELE_DONNEES_V2.md` and its coverage matrices (`migration/mapping/build-coverage-matrix.mjs`)

## Troubleshooting

| Issue                            | Fix                                                                   |
| -------------------------------- | --------------------------------------------------------------------- |
| Codegen opens logged out         | Run `./codegen.sh --save-auth` again                                  |
| Hash URL doesn’t change on click | Normal for SPAs — trust codegen locators, use `goto` + clicks in flow |
| Tab not found                    | Use exact French label from UI; try `clickRole` tab                   |
| Wrong port                       | `.env` → `BASE_URL=http://192.168.1.97:3050`                          |
