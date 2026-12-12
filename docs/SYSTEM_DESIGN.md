# BEKO CAPITAL ADVISORY — System design

**System:** Custody, brokerage back office, and asset-management platform
**Source:** _Cahier des charges_ v2.0 (17 September 2026), sections 5, 6 and 7
**Companion:** `docs/SECTIONS_5_6_EXPLAINED.md`, `docs/SECURITY.md`, the prototype in `prototype/`
**Audience:** Direction, DSI, RCCI, and the build team
**Status:** Design for the bid and for Phase 1 build. Not a deployed system.
**Version:** 1.1
**Date:** 13 October 2026

This document says how the system is shaped, which database owns the truth, and the relational tables required to cover sections 5 and 6. The prototype already behaves this way in memory. This is the design that makes that behaviour durable, auditable, and acceptable to COSUMAF.

---

## 1. What is being designed

One internal system of record for:

- clients, KYC, securities accounts and cash accounts
- purchases, sales, coupons, redemptions, transfers, deposits, withdrawals and fees
- the accounting entries those operations generate (SYSCOHADA, client ledger separate from the firm's own)
- stock orders, government auctions, funds, mandates, the yield curve and the simulator
- client statements, tax certificates and regulatory reports that can be regenerated identically
- a client extranet that can see and request, and cannot book

Out of scope, as in the specification: M&A advisory, complex derivatives, a native mobile app, and markets outside the franc zone. UEMOA (BRVM, BCEAO) is a later configuration of the same model, not a second system.

Current scale is about **22.3 billion XAF** under custody, a few dozen internal users, and a modest extranet. The design must still be correct if volumes grow by about three times (NFR-03). It does not need an exchange-style matching engine. BEKO is a participant on the BVMAC, not the exchange.

---

## 2. Rules the schema is built to enforce

These are invariants. A table design that makes any of them optional is the wrong design.

| #   | Rule                                                                                                                                                                                             | Where it lives                                         |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------ |
| 1   | **One writer.** Only the internal booking service inserts cash movements, security movements and journal lines. The extranet, the pricing service and batch jobs never update balances directly. | Application boundary, section 4                        |
| 2   | **Four eyes.** The user who creates a sensitive operation cannot be the user who gives second-level approval.                                                                                    | `operation` + `approval_step`, database check          |
| 3   | **Balances move only when status becomes booked.** Drafts, rejections and simulations change nothing.                                                                                            | Status machine, section 8                              |
| 4   | **Append-only.** A booked operation is never updated in place and never deleted. A correction is a new reversing operation.                                                                      | No `DELETE` grant on movement and journal tables       |
| 5   | **Segregation (REG-12).** Client assets and the firm's own assets are different accounts, and their journal lines carry a ledger of `CLIENTELE`, `PROPRE` or `HORS_BILAN`.                       | `securities_account.owner_kind`, `journal_line.ledger` |
| 6   | **Money is exact.** Amounts are decimals. JavaScript `number` and IEEE floats are not used for money, on either side of the pricing call.                                                        | `NUMBER` columns, decimal type in Java and Python      |
| 7   | **As-of (REG-11).** A report for 30 June 2026 is computed from the snapshots and the formula version that were in force that day, then stored with a hash.                                       | `position_snapshot`, `formula_version`, `report_run`   |
| 8   | **Parameters, not code.** Tax rates, fee grids, day-count bases, posting schemes and formulas are dated rows.                                                                                    | Sections 7.2 and 7.8                                   |
| 9   | **KYC gates the account.** An account cannot become active while KYC is incomplete, and cannot be closed while a position or a cash balance is non-zero.                                         | Checks in section 8                                    |
| 10  | **Provision.** A withdrawal, a buy order or a fee debit that would make client cash negative is rejected, unless a recorded waiver exists.                                                       | `cash_balance` lock inside the booking transaction     |

---

## 3. Architecture

### 3.1 Shape

The specification (TEC-01, TEC-03) asks for a web application on Oracle, with a strong server on BEKO's own network and a small online server for the extranet. The local database is the only source of truth. The online database holds a reduced copy plus the clients' requests. Replication of business tables is one-way, outward. Client requests come back through a queue, not through a second copy of the ledger.

```text
INTERNAL NETWORK (Douala, primary site)                DMZ or hoster (online)
┌─────────────────────────────────────────┐            ┌──────────────────────────┐
│  Browser  →  Nginx                      │            │  Browser / phone         │
│              Spring Boot API            │            │     → WAF / Nginx        │
│              (the only ledger writer)   │            │     → Extranet API       │
│                    │                    │            │          │               │
│         ┌──────────┴──────────┐         │            │   Online database        │
│         │  Database (truth)   │         │  encrypted │   · positions, movements │
│         │  + document store   │─────────┼───────────▶│   · documents, reports   │
│         └──────────┬──────────┘  outbox │            │   · client requests      │
│                    │             inbox  │◀───────────┤     (no balances)        │
│         Spring Batch (end of day)       │            └──────────────────────────┘
│         FastAPI calculator (no writes)  │
│         Keycloak (login, 2FA, LDAP)     │
└─────────────────────────────────────────┘
         Encrypted backups, off site
         Standby database later (PRA)
```

### 3.2 Components

| Component                   | Choice                                                                                                        | Responsibility                                                                                                                |
| --------------------------- | ------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Back-office and extranet UI | React, TypeScript                                                                                             | The prototype's screens, rebuilt against the API. French and English.                                                         |
| Application and API         | Java 21, Spring Boot 3, OpenAPI                                                                               | Clients, accounts, workflow, four-eyes, documents, extranet API, **all bookings**                                             |
| Jobs                        | Spring Batch + Quartz                                                                                         | Coupons, redemptions, custody fees, statements, curve build, replication, end of day                                          |
| Calculator                  | Python, FastAPI                                                                                               | Accrued coupon, BTA discount, yield, duration, convexity, Nelson-Siegel / Svensson. Returns decimals. **No database writes.** |
| Database                    | SQL Server, the engine BEKO already runs, unless DSI confirms the Oracle requirement in TEC-02 is mandatory   | System of record. The table design in this document is the same on both engines. See section 19.                              |
| Identity                    | Keycloak (OIDC) + TOTP / SMS / email. LDAP in Phase 2                                                         | Internal users and extranet users. 2FA for the extranet and for sensitive internal profiles (SEC-01).                         |
| Documents                   | Files on the internal server, path stored in `document`. Object storage is acceptable if it stays in-country. | ID scans, signed orders, issued PDF. The database stores the hash, not the PDF bytes of large files.                          |
| Reports                     | JasperReports or equivalent, plus Apache POI                                                                  | Statements, trade confirmations, invoices, Excel.                                                                             |
| Online copy                 | A second, smaller database of the same engine, filled by the application                                      | Positions, movements, documents and reports the client may see. No chart of accounts, no compliance cases, no other clients.  |
| Queue between the two       | RabbitMQ, or SQL Server Service Broker if the engine stays Microsoft                                          | Outbox (local → online) and inbox (online → local).                                                                           |

.NET 8 is an acceptable substitute for Spring Boot if the delivery team is stronger in C#. The table design does not change. Node remains a poor place to post the ledger; see the earlier stack note. The React prototype can still be the UI in front of Java.

### 3.3 Who may write what

| Actor           | May insert                                                                | May not                                         |
| --------------- | ------------------------------------------------------------------------- | ----------------------------------------------- |
| Back-office API | Operations, movements, journal lines, invoices, snapshots                 | —                                               |
| End-of-day job  | The same, through the booking service, with a service user                | Direct `UPDATE` of `position` or `cash_balance` |
| Pricing service | Nothing. It returns numbers; Spring persists `curve_fit` and `valuation`. | Any balance, any journal line                   |
| Extranet API    | A row in `client_request` on the **online** database                      | Operations, movements, journal lines            |
| Online database | Its own copy, overwritten by replication                                  | Being treated as the source of a balance        |

### 3.4 Request path for a booking

```text
UI  →  POST /operations
        1. authenticate, check role and client segment
        2. run blocking checks (section 8)
        3. insert operation as SAISIE
        4. N1 and N2 approvals, different users
        5. one database transaction:
             lock the cash row and the position row
             re-check provision
             insert movements
             recompute position and cash
             insert a balanced journal entry
             set status COMPTABILISEE
             write audit_event and outbox
        6. commit
        7. replicator copies the new rows to the online database
```

If step 5 fails, nothing is half-booked. The operation stays at `VALIDEE_N2` and can be retried with the same idempotency key.

### 3.5 Environments

Development, acceptance (recette), production, and a training copy. Each has its own Oracle instance. Production data is not copied into development without masking of identity documents, phone numbers and emails (SEC-08).

### 3.6 Availability targets (from section 8, to be confirmed by BEKO)

| Target           | Value used in the design                                                                       |
| ---------------- | ---------------------------------------------------------------------------------------------- |
| Back office      | 99.5% during business hours                                                                    |
| Extranet         | 99% on a 24/7 basis, read-only if the link to Douala is down                                   |
| RPO / RTO        | 15 minutes / 4 hours, once a standby exists. Until then, RPO is the last off-site archive log. |
| End of day       | Under one hour                                                                                 |
| Ordinary screens | Under 2 seconds                                                                                |

Internet cut at the extranet: clients still see the last replicated portfolio; new requests stay in the online inbox and are applied once, when the link returns (`client_request.idempotency_key`).

---

## 4. How data is stored

### 4.1 Conventions (apply to every table below)

| Topic                 | Convention                                                                                                                                                                                                                                                                                                                                                                                     |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Primary key           | `id NUMBER(19)` generated by identity. Users never see it.                                                                                                                                                                                                                                                                                                                                     |
| Business code         | A separate unique `code` where staff or clients need a reference: `CT-0001-01`, `OP-2026-001846`, `FA-2026-0412`.                                                                                                                                                                                                                                                                              |
| Names                 | **French** `snake_case` in the physical database (schemas, tables, columns). Status and business codes stay as in the specification (`COMPTABILISEE`, `SOUSCRIPTION`, …). Authoritative list: `docs/NOMENCLATURE_BDD.md`. Sections 5–14 below use **English logical names** for traceability to this document’s first version and to the prototype; DDL and ETL use the French physical names. |
| Money                 | `NUMBER(20,2)` plus a `currency_code`. XAF is rounded to 0 decimals at booking time, using `currency.decimal_places`.                                                                                                                                                                                                                                                                          |
| Rates                 | `NUMBER(12,8)` as a fraction. 6.5% is stored as `0.06500000`. Never as `6.5` in a calculation column.                                                                                                                                                                                                                                                                                          |
| Bond prices           | `NUMBER(12,6)` as a percent of nominal. 98.00 means 98% of nominal.                                                                                                                                                                                                                                                                                                                            |
| Share and fund prices | `NUMBER(20,4)` in currency per unit.                                                                                                                                                                                                                                                                                                                                                           |
| Quantities            | `NUMBER(20,4)`. For bonds and bills the quantity **is the nominal in currency**. For shares and fund units it is the number of units. `instrument.quantity_kind` says which.                                                                                                                                                                                                                   |
| Dates                 | `DATE` for business dates (trade date, value date, coupon date). `TIMESTAMP WITH TIME ZONE` (`Africa/Douala`) for audit timestamps.                                                                                                                                                                                                                                                            |
| Status                | A `VARCHAR2` check constraint, not a free string.                                                                                                                                                                                                                                                                                                                                              |
| No silent update      | Business tables that staff can edit (`client`, `instrument`, `fee_grid`, `tax_rate`) write a `data_change` row with the old value and the new value (SEC-03).                                                                                                                                                                                                                                  |
| No hard delete        | The application database user has `INSERT` and `UPDATE` on business tables, and **no `DELETE`** on `operation`, `security_movement`, `cash_movement`, `journal_line`, `invoice`, `report_run`, `audit_event`.                                                                                                                                                                                  |
| Audit columns         | Physical: `cree_le`, `cree_par`; `modifie_le`, `modifie_par` where updates are allowed. Logical names in the tables below: `created_at`, `created_by`, …                                                                                                                                                                                                                                       |

### 4.2 Schemas inside the one database

| Schema (physical, French) | Contents                                                               | Legacy alias |
| ------------------------- | ---------------------------------------------------------------------- | ------------ |
| `referentiel`             | Jurisdictions, calendars, instruments, clients, fees, taxes, formulas  | `REF`        |
| `tenue`                   | Accounts, operations, movements, positions, blocks                     | `BOOK`       |
| `compta`                  | Chart of accounts, posting schemes, journal, invoices                  | `GL`         |
| `marche`                  | Orders, auctions                                                       | `MKT`        |
| `gestion`                 | Funds, NAV, mandates                                                   | `AM`         |
| `valorisation`            | Curves and valuations                                                  | `PX`         |
| `reporting`               | Reports, snapshots, reconciliation, AML cases                          | `RPT`        |
| `securite`                | Users, roles, audit, outbox, batch runs                                | `SEC`        |
| `extranet`                | On the **online** database only: the reduced copy and `demande_client` | `XNET`       |

One application user per schema, with grants limited to what that service needs. The pricing service has **no Oracle account**.

### 4.3 The position is a cache, the movements are the truth

`position` and `cash_balance` exist so screens are fast. They are updated in the **same transaction** as the movement that changes them. They can be rebuilt at any time by replaying movements. A daily `position_snapshot` freezes the figures used for statements, fees, NAV and regulatory reports, which is what makes REG-11 possible.

```text
operation (intent, workflow)
   └── mouvement_titre / mouvement_especes   ← source of truth, append-only
          └── position / solde_especes        ← current cache, same transaction
                 └── snapshot_position       ← end-of-day freeze, used by reports
```

### 4.4 Core relationships

```text
client 1───* securities_account *───1 cash_account
                │                         │
                │                         └──* cash_movement ──▶ cash_balance
                └──* position ──* security_movement
                         │
instrument ──────────────┘
   └──* instrument_cashflow
   └──* market_price

operation 1───* security_movement
          1───* cash_movement
          1───1 journal_entry 1───* journal_line ──▶ gl_account
          *───1 operation            (reversal points at the original)

market_order ──▶ operation          (settlement creates the booking)
auction_bid  ──▶ operation
fund / mandate ──▶ securities_account
report_run.as_of ──▶ position_snapshot of that date
```

---

## 5. Identity, rights, audit

Internal users and extranet users are different populations. An extranet login can never receive an internal role.

### `app_user`

| Column                           | Notes                                                                       |
| -------------------------------- | --------------------------------------------------------------------------- |
| `id`, `username`, `display_name` |                                                                             |
| `kind`                           | `INTERNAL` or `CLIENT`                                                      |
| `client_id`                      | Set only when `kind = CLIENT`. Check: a client user has exactly one client. |
| `status`                         | `ACTIVE`, `LOCKED`, `DISABLED`                                              |
| `keycloak_subject`               | Link to Keycloak. Passwords are not stored in Oracle.                       |

### `role`, `permission`, `role_permission`, `user_role`

Permissions are function codes (`OPERATION_CREATE`, `OPERATION_APPROVE_N2`, `CURVE_PUBLISH`, `REPORT_VALIDATE`, `AML_REVIEW`), not screen names. Roles match section 4 of the specification: system administrator, back office, middle office, front office, portfolio manager, accounting, RCCI, management, auditor, client.

The system-administrator role has no booking permissions. The auditor role is read-only.

### `user_scope`

Optional restriction of an internal user to a client segment (`RETAIL`, `INSTITUTIONNEL`) or to a list of clients. Checked on every read and write (SEC-02).

### `audit_event` (insert-only)

One row per security-relevant action: login, logout, failed login, approval, rejection, export, report transmission, parameter change.

| Column                                                 | Notes                                    |
| ------------------------------------------------------ | ---------------------------------------- |
| `at`, `actor_id`, `action`, `object_type`, `object_id` |                                          |
| `ip`, `channel`                                        | `INTRANET` or `EXTRANET`                 |
| `detail`                                               | Short text. Not a copy of the whole row. |

### `data_change` (insert-only)

Before/after values for client, instrument, fee, tax and formula edits (SEC-03). `field_name`, `old_value`, `new_value`, `actor_id`, `at`.

---

## 6. Reference data

### 6.1 Geography, time, money

| Table               | Purpose                                                                 | Key columns                                                       |
| ------------------- | ----------------------------------------------------------------------- | ----------------------------------------------------------------- |
| `jurisdiction`      | A regulatory zone, so UEMOA can be added without a code change (REG-13) | `code` (`CEMAC`, `UEMOA`), `regulator`, `default_currency`        |
| `currency`          |                                                                         | `code` (`XAF`, `XOF`, `EUR`, `USD`), `decimal_places` (0 for XAF) |
| `business_calendar` | One per country                                                         | `country_code`                                                    |
| `holiday`           | Days that are not valid value dates                                     | `calendar_id`, `holiday_date`                                     |
| `fx_rate`           | Dated                                                                   | `currency_code`, `rate_date`, `rate_to_xaf`, `source`             |

### 6.2 Parties and clients

`party` is the shared legal-entity table: issuers, banks, the central depository, correspondents, and also the client when the client is a company. People who are not legal entities stay on `client`.

| Table               | Purpose                                                      | Key columns and rules                                                                                                                                                                       |
| ------------------- | ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `party`             | Issuer, bank, depository, correspondent                      | `code`, `name`, `kind`, `country_code`, `bic` nullable                                                                                                                                      |
| `client`            | The customer                                                 | `code` (`C001`), `kind` (`PP`, `PM`), `segment`, `category` (`CLIENT`, `NON_DEPOSITAIRE`, `STAFF`), `status`, `advisor_id`, `tax_residence`, `risk_level`, `pep`, `kyc_status`, `opened_on` |
| `client_person`     | 1:1 when `kind = PP`                                         | `last_name`, `first_name`, `birth_date`, `birth_place`, `nationality`, `profession`, `funds_source`                                                                                         |
| `client_company`    | 1:1 when `kind = PM`                                         | `legal_name`, `legal_form`, `rccm`, `tax_number`                                                                                                                                            |
| `identity_document` | ID, passport, RCCM, statutes                                 | `doc_type`, `number`, `issued_on`, `expires_on`. A job raises an alert before `expires_on`.                                                                                                 |
| `related_person`    | Beneficial owner, legal representative, authorised signatory | `role`, `full_name`, `pep`, `signing_limit` nullable. A minor's account must have a `LEGAL_REP` row.                                                                                        |
| `kyc_review`        | Each periodic review                                         | `reviewed_on`, `result`, `next_review_on`, `reviewer_id`. Next date depends on `risk_level`.                                                                                                |
| `investor_profile`  | Suitability questionnaire, dated                             | `horizon_years`, `risk_tolerance`, `valid_from`, `valid_to`                                                                                                                                 |
| `screening_hit`     | Sanctions or PEP list match                                  | `list_name`, `matched_name`, `status` (`OPEN`, `FALSE_POSITIVE`, `CONFIRMED`), `reviewed_by`                                                                                                |

Account opening checks `client.kyc_status = VALIDE` and the presence of a non-expired identity document.

### 6.3 Instruments

| Table                 | Purpose                                                     | Key columns and rules                                                                                                                                                                                                                                                                          |
| --------------------- | ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `instrument`          | OTA, BTA, government bond, corporate bond, share, fund unit | `isin` unique, `code`, `name`, `type`, `issuer_party_id`, `market_code`, `country_code`, `currency_code`, `status` (`ACTIF`, `SUSPENDU`, `ECHU`), `quantity_kind` (`NOMINAL`, `UNITS`)                                                                                                         |
| `debt_terms`          | 1:1 for bonds and bills                                     | `coupon_rate`, `coupon_frequency` (1, 2, 4; null for BTA), `day_count` (`EXACT_365`, `EXACT_366`, `EXACT_360`, `30_360`), `issue_date`, `interest_start`, `maturity_date`, `amortization` (`IN_FINE`, `CONSTANT`, `CONSTANT_DEFERRED`), `bta_weeks`, `bta_convention` (`PRECOMPTE`, `IN_FINE`) |
| `instrument_cashflow` | Generated schedule: coupons and capital repayments          | `flow_date`, `kind` (`COUPON`, `CAPITAL`), `amount_per_100`, unique (`instrument_id`, `flow_date`, `kind`)                                                                                                                                                                                     |
| `market_price`        | Every price, append-only                                    | `price_date`, `clean_price` or `unit_price`, `source` (`BVMAC`, `BRVM`, `BEAC`, `MANUAL`, `MODEL`), `entered_by`, `approved_by`. A manual price is not usable before `approved_by` is set and different from `entered_by`.                                                                     |
| `issuer_spread`       | Add-on to the government curve for another issuer           | `issuer_party_id`, `curve_id`, `spread`, `valid_from`                                                                                                                                                                                                                                          |

`day_count` sits on the instrument, never as a constant in code (section 6.2).

Changing coupon terms does not overwrite history. `debt_terms` carries `valid_from` / `valid_to`. The schedule is regenerated for the new version; past snapshots keep the old flows.

### 6.4 Fees, taxes, formulas

| Table             | Purpose                                                               | Key columns and rules                                                                                                                                                      |
| ----------------- | --------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `fee_grid`        | Brokerage, custody, subscription, depositary                          | `kind`, `segment` nullable, `client_id` nullable (a client-specific grid wins over the segment grid), `rate`, `minimum_amount`, `day_count_base`, `valid_from`, `valid_to` |
| `tax_rate`        | VAT, IRCM on coupons, IRCM on dividends, by country (REG-10)          | `code` (`TVA`, `IRCM_OBL`, `IRCM_DIV`), `country_code`, `rate`, `valid_from`, `valid_to`                                                                                   |
| `formula`         | A named calculation: accrued coupon, BTA price, YTM, custody fee, CMP | `code`, `description`                                                                                                                                                      |
| `formula_version` | The text or parameter set that was in force                           | `formula_id`, `version_no`, `body`, `valid_from`, `author_id`, `status` (`DRAFT`, `ACTIVE`, `RETIRED`). Only one `ACTIVE` row per formula.                                 |

Every booking stores the `formula_version.id` values it used, so a 2026 coupon can be recomputed after the rate changes in 2027.

Custody fee, as specified:

```text
fee = max(base × rate × days / annual_basis, minimum)
```

`fee_grid.base_kind` is `AVERAGE` or `AT_DATE`.

---

## 7. Accounts, operations, positions, accounting

This is the heart of the system. Phase 1 cannot go live without it.

### 7.1 Accounts

#### `securities_account`

| Column                   | Notes                                                                           |
| ------------------------ | ------------------------------------------------------------------------------- |
| `code`                   | `CT-0001-01`, unique                                                            |
| `client_id`              | Null only for the firm's own account                                            |
| `owner_kind`             | `CLIENT` or `HOUSE`. Exactly one `HOUSE` account for BEKO's own book (REG-12).  |
| `account_type`           | `INDIVIDUEL`, `JOINT`, `INDIVIS`, `MINEUR`, `INSTITUTIONNEL`, `PROPRE`          |
| `holding_mode`           | `NOMINATIF_PUR`, `NOMINATIF_ADMINISTRE`, `PORTEUR` (section 5.5)                |
| `currency_code`          | XAF at launch                                                                   |
| `status`                 | `EN_ATTENTE_KYC`, `ACTIF`, `BLOQUE`, `CLOTURE`                                  |
| `opened_on`, `closed_on` | Close is refused while any position quantity or linked cash balance is non-zero |
| `label`                  |                                                                                 |

#### `cash_account`

| Column                  | Notes                                                                                                               |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `code`                  | Unique                                                                                                              |
| `securities_account_id` | The securities account it serves. A securities account may have several cash accounts; one is flagged `is_default`. |
| `bank_party_id`         | The settlement bank                                                                                                 |
| `iban_or_rib`           |                                                                                                                     |
| `currency_code`         |                                                                                                                     |
| `status`                | Same life cycle as the securities account                                                                           |

The firm's own cash is a `cash_account` whose securities account has `owner_kind = HOUSE`. It is never the account that client coupons are credited to.

### 7.2 The operation

#### `operation`

| Column                                                                               | Notes                                                                                                                                                |
| ------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `code`                                                                               | `OP-2026-001846`, from a gap-free yearly sequence                                                                                                    |
| `op_type`                                                                            | `SOUSCRIPTION`, `VENTE`, `REMBOURSEMENT`, `COUPON`, `TRANSFERT_INTERNE`, `TRANSFERT_EXTERNE`, `NANTISSEMENT`, `OST`, `VERSEMENT`, `RETRAIT`, `FRAIS` |
| `status`                                                                             | `SAISIE`, `VALIDEE_N1`, `VALIDEE_N2`, `COMPTABILISEE`, `REJETEE`, `ANNULEE_PAR_CONTREPASSATION`                                                      |
| `securities_account_id`, `cash_account_id`                                           |                                                                                                                                                      |
| `instrument_id`                                                                      | Null for pure cash operations                                                                                                                        |
| `trade_date`, `value_date`                                                           | `value_date >= trade_date`, and `value_date` is a business day                                                                                       |
| `quantity`, `price`, `gross_amount`, `accrued_amount`, `fee_ht`, `vat`, `net_amount` | Signed from the client's point of view is **not** used. Each amount is absolute; the movement tables carry the direction.                            |
| `currency_code`                                                                      |                                                                                                                                                      |
| `formula_version_id`                                                                 | The version used for coupon, fee or price                                                                                                            |
| `channel`                                                                            | `INTRANET`, `EXTRANET`, `BATCH`                                                                                                                      |
| `client_request_id`                                                                  | Set when the operation came from the extranet                                                                                                        |
| `reverses_operation_id`                                                              | Set on a reversal. Unique: an operation is reversed at most once.                                                                                    |
| `created_by`                                                                         | The enterer. For `BATCH`, the service user.                                                                                                          |
| `idempotency_key`                                                                    | Unique. Retries do not double-post.                                                                                                                  |

#### `approval_step`

| Column                  | Notes                                           |
| ----------------------- | ----------------------------------------------- |
| `operation_id`, `level` | `N1` or `N2`. Unique (`operation_id`, `level`). |
| `decision`              | `APPROVED` or `REJECTED`                        |
| `actor_id`              |                                                 |
| `reason`                | Mandatory when rejected                         |
| `at`                    |                                                 |

Database check, enforced again in the service because a check constraint cannot always see the parent:

```text
approval_step.actor_id <> operation.created_by          -- for level N2
N1 actor and N2 actor are different people
COMPTABILISEE is reachable only when an APPROVED N2 row exists
```

Thresholds that require a third, management approval live in `approval_policy` (`op_type`, `amount_from`, `extra_level`). They are parameters.

#### `operation_event`

The visible timeline on the operation screen: entered, checked, approved, rejected, booked, notice sent. Insert-only. `at`, `actor_id`, `label`.

### 7.3 Movements

#### `security_movement`

| Column                                   | Notes                                                             |
| ---------------------------------------- | ----------------------------------------------------------------- |
| `operation_id`                           |                                                                   |
| `securities_account_id`, `instrument_id` |                                                                   |
| `direction`                              | `IN` or `OUT`                                                     |
| `quantity`                               | Always positive. Nominal for debt, units for shares and funds.    |
| `unit_cost`                              | Purchase price used for CMP. Null on an outflow.                  |
| `value_date`                             |                                                                   |
| `trade_kind`                             | Copy of `op_type`, so the position rebuild does not need to join. |

A transfer writes two movements in one transaction: `OUT` of the source account, `IN` of the destination. An internal transfer writes no cash movement unless a fee is configured.

#### `cash_movement`

| Column                            | Notes                                                                              |
| --------------------------------- | ---------------------------------------------------------------------------------- |
| `operation_id`, `cash_account_id` |                                                                                    |
| `direction`                       | `IN` or `OUT`                                                                      |
| `amount`                          | Always positive, already rounded in the account currency                           |
| `value_date`                      |                                                                                    |
| `component`                       | `PRINCIPAL`, `ACCRUED`, `FEE`, `TAX`, `REFUND` so a statement can explain the line |

#### `quantity_block`

Quantity that is not available: pledge, open order, or opposition.

| Column                                            | Notes                                                              |
| ------------------------------------------------- | ------------------------------------------------------------------ |
| `securities_account_id`, `instrument_id` nullable | Instrument null means a cash block; then `cash_account_id` is set. |
| `quantity` or `amount`                            | One of the two                                                     |
| `reason`                                          | `NANTISSEMENT`, `ORDRE`, `OPPOSITION`, `ADJUDICATION`              |
| `source_id`                                       | The order, the auction bid, or the pledge operation                |
| `released_at`                                     | Null while the block is live                                       |

```text
available quantity = position.quantity − sum(live blocks)
available cash     = cash_balance.amount − sum(live cash blocks)
```

A new sale or withdrawal is checked against **available**, not against the raw balance.

### 7.4 Current balances

#### `position`

Unique (`securities_account_id`, `instrument_id`).

| Column       | Notes                                                                                |
| ------------ | ------------------------------------------------------------------------------------ |
| `quantity`   | Includes blocked quantity                                                            |
| `cmp`        | Average cost. For debt, percent of nominal. For shares and funds, currency per unit. |
| `updated_at` |                                                                                      |

CMP on an inflow, from section 6.6:

```text
new_cmp = (held × old_cmp + incoming × price + capitalised_fees) / (held + incoming)
```

An outflow does not change `cmp`. When quantity reaches 0, `cmp` is kept for history and the row stays.

#### `cash_balance`

Unique (`cash_account_id`). `amount` may be negative only on the house account, or on a client account with a `waiver` row. The SAIM case in the prototype (fees skipped because cash is short) is the normal path: the fee operation stays unbooked and the invoice shows `PROVISION_INSUFFISANTE`.

Both rows are updated with `SELECT … FOR UPDATE` inside the booking transaction.

### 7.5 Snapshots

#### `position_snapshot`, `cash_snapshot`

Written by the end-of-day job. Unique (`snapshot_date`, account, instrument).

| Column                                                               | Notes                                                                              |
| -------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `snapshot_date`                                                      | The accounting date, not the time the job ran                                      |
| `quantity`, `cmp`, `price`, `clean_value`, `accrued`, `market_value` | Price and accrued are frozen, so a later price correction does not rewrite history |
| `price_id`, `formula_version_id`                                     | Provenance                                                                         |

Reports and custody fees read snapshots, not the live `position` table. Rebuilding a snapshot is allowed only while no `report_run` for that date has status `TRANSMIS`. After transmission, the snapshot is frozen.

### 7.6 Accounting

#### `gl_account`

| Column   | Notes                                                                     |
| -------- | ------------------------------------------------------------------------- |
| `code`   | `4671`, `5211`, `4718`, `4719`, `7061`, `7062`, `4431`, `9011`, `9021`, … |
| `name`   |                                                                           |
| `ledger` | `CLIENTELE`, `PROPRE`, `HORS_BILAN`                                       |
| `active` |                                                                           |

The liaison accounts `4718` (client ledger) and `4719` (firm ledger) are how a client fee becomes firm revenue without mixing the two balances. Off-balance accounts `9011` / `9021` record securities in custody, which are not BEKO's assets.

#### `posting_scheme`, `posting_scheme_line`

One scheme per `op_type`, dated (`valid_from`, `valid_to`), so a SYSCOHADA change does not require a release (section 5.8).

A line is: `gl_account_id`, `side` (`D` or `C`), `amount_role`.

`amount_role` is one of `TOTAL`, `MARKET`, `FEES`, `FEE_HT`, `VAT`, `SECURITIES`, `TAX`, `GAIN`, `LOSS`. The booking service fills the role from the operation. It does not let a user type a debit and a credit by hand for these operations.

#### `journal_entry`, `journal_line`

| Column                                                   | Notes                                                                                       |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `journal_entry.operation_id`                             | Unique. One entry per booked operation. A reversal is a new entry.                          |
| `journal_entry.booked_on`                                |                                                                                             |
| `journal_line.gl_account_id`, `side`, `amount`, `ledger` | `ledger` is copied from the account, so a line cannot be filed in the wrong book by mistake |
| `journal_line.securities_account_id`                     | Set for client-ledger lines, so a client statement can be produced from the journal         |

Checks inside the booking transaction:

```text
sum of debits = sum of credits          on the entry
sum of debits = sum of credits          inside each ledger of the entry
every amount > 0
```

The prototype's balance (debits equal credits, including the three ledgers) is this check.

#### `invoice`, `credit_note`

| Column                                                                                        | Notes                                                                                                  |
| --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `invoice.code`                                                                                | `FA-2026-0412` from a gap-free sequence. The sequence is consumed at issue time, never reused.         |
| `securities_account_id`, `period_start`, `period_end`                                         |                                                                                                        |
| `base_amount`, `rate`, `computed_amount`, `minimum_applied`, `amount_ht`, `vat`, `amount_ttc` | Copied onto the invoice. Later changes to positions or to the fee grid do not alter an issued invoice. |
| `status`                                                                                      | `ISSUED`, `COLLECTED`, `UNCOLLECTED`                                                                   |
| `operation_id`                                                                                | The `FRAIS` operation, once collection succeeds                                                        |
| `credit_note.invoice_id`, `code` (`AV-2026-0013`), `amount_ht`, `reason`                      | Reason length at least 10. The invoice row is not updated except for a status flag.                    |

### 7.7 Worked posting (purchase)

Client buys bonds. The scheme, matching the prototype:

| Ledger     | Account                    | Side | Role                            |
| ---------- | -------------------------- | ---- | ------------------------------- |
| Clientèle  | 4671 Client cash           | D    | Total paid                      |
| Clientèle  | 5211 Settlement bank       | C    | Market amount (price + accrued) |
| Clientèle  | 4718 Liaison               | C    | Fee including VAT               |
| Propre     | 4719 Liaison               | D    | Fee including VAT               |
| Propre     | 7061 Brokerage income      | C    | Fee excluding VAT               |
| Propre     | 4431 VAT                   | C    | VAT                             |
| Hors bilan | 9011 Securities in custody | D    | Securities value                |
| Hors bilan | 9021 Clients, contra       | C    | Securities value                |

Each of the three ledgers balances on its own. The client's cash falls. BEKO's revenue rises. The securities appear off balance sheet, because they are not BEKO's.

---

## 8. The booking transaction

Pseudocode for the only function that changes balances. Orders, auctions, coupons, fees and reversals all end here.

```text
book(operation_id):
    reject unless status is VALIDEE_N2
    reject unless an APPROVED N2 step exists
    reject unless N2 actor ≠ creator
    reject if value_date is not a business day
    reject if the account is not ACTIF
    reject if KYC is expired
    reject if the instrument is SUSPENDU or ECHU (except a redemption or a coupon)
    lock cash_balance and position
    available = balance − live blocks
    reject if an OUT movement would exceed available and no waiver exists
    round every amount to currency.decimal_places
    insert security_movement and cash_movement
    recompute position.quantity and position.cmp
    recompute cash_balance.amount
    build journal lines from the active posting_scheme
    reject unless the entry balances per ledger
    insert journal_entry and journal_line
    set status = COMPTABILISEE
    insert operation_event, audit_event, integration_outbox
    commit
```

End-of-day coupons and redemptions call the same function. The job creates the operation as the service user, auto-approves N1 as that user, and requires N2 from middle office **or** a pre-authorised batch policy signed by middle office for that job type. Automatic N2 without a recorded policy is not allowed.

A reversal builds a new operation of the same type with the opposite directions, `reverses_operation_id` set, and its own N1/N2. The original stays `COMPTABILISEE` and gains status `ANNULEE_PAR_CONTREPASSATION` only after the reversal is booked. Neither row is deleted.

---

## 9. Market: orders and auctions

### 9.1 `market_order`

| Column                                   | Notes                                                                          |
| ---------------------------------------- | ------------------------------------------------------------------------------ |
| `code`                                   | `ORD-26-0318`                                                                  |
| `securities_account_id`, `instrument_id` | Instrument must be a listed share in Phase 2 (`ACT`)                           |
| `side`                                   | `ACHAT`, `VENTE`                                                               |
| `order_kind`                             | `MARCHE`, `LIMITE`, `MEILLEURE_LIMITE`                                         |
| `limit_price`                            | Mandatory when `LIMITE`                                                        |
| `quantity`                               |                                                                                |
| `validity`                               | `JOUR`, `DATE`, `REVOCATION`                                                   |
| `valid_until`                            |                                                                                |
| `channel`                                |                                                                                |
| `status`                                 | `RECU`, `TRANSMIS`, `PARTIEL`, `EXECUTE`, `ALLOUE`, `REGLE`, `REVOQUE`         |
| `adequacy_ack`                           | True when the order is outside the investor profile and the client accepted it |
| `sent_at`, `allocated_at`, `settled_at`  | The timestamp trail required by section 5.6                                    |
| `settlement_date`                        | Trade date plus three business days                                            |
| `operation_id`                           | Filled when status becomes `REGLE`. That operation is the DVP booking.         |

On `RECU` for a buy, a `quantity_block` reserves the estimated cash (gross + fees). On a sell, it reserves the shares. Reservation is released on `REVOQUE`, on an unfilled expiry, or when the booking happens.

### 9.2 `order_fill`

One row per execution. `quantity`, `price`, `executed_at`. The average price on the confirmation is `sum(quantity × price) / sum(quantity)`. Fees are computed once, on the total, from `fee_grid` (brokerage, BVMAC, depositary, VAT).

### 9.3 `auction`, `auction_bid`

| Table         | Key columns                                                                                                                                                                                                                                                                                                                               |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `auction`     | `code` (`ADJ-2026-BTA26-41`), `instrument_id`, `auction_date`, `value_date`, `offered_amount`, `bid_unit` (1,000,000), `status` (`COLLECTE`, `SOUMISE`, `ALLOUEE`, `REGLEE`), `marginal_rate`, `weighted_rate`, `fill_ratio`, `submitted_by`, `transmitted_by`. Transmission requires middle office, and `transmitted_by ≠ submitted_by`. |
| `auction_bid` | `auction_id`, `securities_account_id`, `nominal`, `rate`, `channel`, `received_at`, `refused_reason` nullable, `served_nominal`, `operation_id`                                                                                                                                                                                           |

At bid entry the cash block is `price(nominal, rate) + fees`, using the BTA convention on `debt_terms`. A bid that does not fit in available cash is stored with `refused_reason` and creates no block (the S-07 case).

Allocation is a pure function of the bids and the imported result:

```text
rate better than marginal → served = nominal
rate equal to marginal    → pro rata, or by received_at, rounded to bid_unit
                            with largest remainder
rate worse than marginal → served = 0
```

The method (`PRORATA` or `ARRIVEE`) is stored on `auction` so the result can be replayed. Settlement creates one booked operation per served bid and releases the unused block. The house bid pays no commission to BEKO.

### 9.4 IPO

`ipo` and `ipo_subscription` reuse the same shape as an auction (order book, scale-back ratio, allocation) and the same booking function. They are Phase 2 tables and can wait until the first listing BEKO participates in. They are not required to explain the prototype.

---

## 10. Funds and mandates

A fund is a client of a special kind plus a securities account, not a parallel ledger. Subscriptions and redemptions are ordinary operations (`SOUSCRIPTION` / `VENTE` on the fund unit, or the fund itself buying bonds). That is what keeps "client assets never sit in BEKO's own account" true for the fund as well.

### `fund`

| Column                                                                              | Notes                                               |
| ----------------------------------------------------------------------------------- | --------------------------------------------------- |
| `code`, `name`, `legal_form`                                                        | `FCP` or `SICAV`                                    |
| `securities_account_id`                                                             | The fund's own custody account                      |
| `unit_instrument_id`                                                                | The instrument of type `OPCVM` that clients hold    |
| `management_fee_rate`, `depositary_fee_rate`, `performance_fee_rate`, `hurdle_rate` |                                                     |
| `units_outstanding`                                                                 | Updated only by a booked subscription or redemption |

### `nav_run`

| Column                                                                   | Notes                                                                         |
| ------------------------------------------------------------------------ | ----------------------------------------------------------------------------- |
| `fund_id`, `nav_date`                                                    | Unique                                                                        |
| `gross_assets`, `accrued_fees`, `other_liabilities`, `net_assets`, `nav` | `nav = (gross_assets − accrued_fees − other_liabilities) / units_outstanding` |
| `status`                                                                 | `CALCULEE`, `VALIDEE`, `PUBLIEE`                                              |
| `calculated_by`, `validated_by`                                          | `validated_by ≠ calculated_by`, and the validator has the middle-office role  |
| `previous_nav_id`                                                        |                                                                               |

### `nav_line`

The holdings that produced the NAV: `instrument_id`, `quantity`, `price`, `clean_value`, `accrued`, `weight`. Frozen when status becomes `VALIDEE`.

### `fund_limit`, `fund_limit_result`

Limits from the prospectus and from regulation: minimum public CEMAC securities, maximum single private issuer, minimum cash, maximum borrowing, maximum sensitivity. `fund_limit_result` stores the computed value and `OK`, `NEAR` or `BREACH` for that `nav_run`. A `BREACH` inserts an `aml_alert`-style row addressed to the manager and the RCCI (the cash-ratio case).

### `fund_order`

Client subscription or redemption of units. `securities_account_id` (the unitholder), `side`, `units` or `amount`, `nav_run_id` once executed, `operation_id`. Orders received before the cut-off (12:00) execute at that day's NAV, which is unknown at order time.

### `mandate`, `model_portfolio`, `model_line`

| Table                | Notes                                                                                                    |
| -------------------- | -------------------------------------------------------------------------------------------------------- |
| `mandate`            | `securities_account_id` unique, `profile` (`PRUDENT`, `EQUILIBRE`, …), `signed_on`, `model_portfolio_id` |
| `model_portfolio`    | `code`, `name`                                                                                           |
| `model_line`         | `asset_class`, `target_weight`. Weights of one portfolio sum to 1.                                       |
| `rebalance_proposal` | `mandate_id`, `as_of`, `status` (`DRAFT`, `SENT`)                                                        |
| `rebalance_line`     | `side`, `instrument_id`, `quantity`, `amount`, `operation_id` nullable                                   |

"Transmettre les ordres" creates one `operation` per line, in `SAISIE`, which then follows N1/N2 like any other order. The proposal itself does not move a position.

---

## 11. Pricing and the simulator

### `curve`, `curve_point`, `curve_fit`

| Table         | Notes                                                                                                                                                                                                                                                                            |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `curve`       | `code` (`CEMAC-GOVT`), `currency_code`, `jurisdiction_id`                                                                                                                                                                                                                        |
| `curve_point` | `curve_id`, `as_of`, `tenor_years`, `rate`, `weight`, `included`, `source`, `instrument_id` nullable. Unique per curve, date and tenor. Editing a point of a date that was already published creates a new draft; it does not overwrite the published fit.                       |
| `curve_fit`   | `curve_id`, `as_of`, `model` (`NS`, `NSS`), `beta0`, `beta1`, `beta2`, `lambda`, `beta3` nullable, `lambda2` nullable, `residual_bp`, `converged`, `status` (`DRAFT`, `SUBMITTED`, `PUBLISHED`), `fitted_by`, `published_by`. Publisher is middle office and is not `fitted_by`. |

The Python service receives the included points and the model name, and returns the betas as decimal strings. Spring stores them. An abnormal jump versus the previous published fit (`|Δβ0| > 0.0025`, `|Δβ1| > 0.0050`, `|Δλ| > 0.6`) sets a warning that must be acknowledged before submit. Those thresholds are rows in `formula`, not constants.

### `valuation`

One row per instrument per `curve_fit`: clean price, dirty price, accrued, yield, macaulay duration, sensitivity, convexity, market price, gap, `price_retained` (`MARKET` or `MODEL`), `formula_version_id`. Publishing the curve also publishes the valuations of that fit. A retained model price is a decision (`retained_by`, `retained_at`), used afterwards as the `market_price` of source `MODEL`.

### `simulation`

Stores a simulator run so it can be turned into a subscription (section 5.11). Inputs (instrument or free terms, nominal, rate, dates, fee rate, tax rate, formula versions) and outputs (price, accrued, commission, total, yield, schedule). `converted_operation_id` is filled when the back office promotes it. A simulation never reserves cash and never posts.

The acceptance tests of section 6.7 (accrued 331,233 ; BTA paid 9,797,778 ; yields 6.90 / 6.97 / 6.99) are automated tests against `formula_version`, not sample rows.

---

## 12. Reporting, reconciliation, compliance, documents

### 12.1 Reports

| Table               | Notes                                                                                                                                                                                                                                        |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `report_definition` | `regulator` (`COSUMAF`, `BEAC`, `CAA`, `DEPOTAIRE`, `DGI`), `code`, `frequency`, `due_rule`, `content_kind`                                                                                                                                  |
| `report_schedule`   | `definition_id`, `active`, `next_due_on`                                                                                                                                                                                                     |
| `report_run`        | `definition_id`, `period_label`, `as_of`, `due_on`, `status` (`A_PRODUIRE`, `GENERE`, `VALIDE`, `TRANSMIS`), `generated_by`, `validated_by`, `transmitted_at`, `ack_reference`. Validator is RCCI or middle office and is not the generator. |
| `report_artifact`   | `report_run_id` unique, `content_hash` (SHA-256), `content` (CLOB or file pointer), `formula_version_ids`, `snapshot_date`. Written once. No update grant.                                                                                   |

Regeneration recomputes from `position_snapshot` of `as_of` and from the stored formula versions, hashes the canonical content, and shows it next to `content_hash`. It does not insert a second artifact for a transmitted run.

Client statements are `report_run` rows with regulator `CLIENT` and a `securities_account_id`. The same freeze rules apply.

Tax certificates (IFU) are one `report_run` per client per year, produced from `cash_movement` of component `TAX` and from coupons.

### 12.2 Reconciliation

| Table                     | Notes                                                                                                                                                                                                                                                             |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `external_statement`      | `source` (`DEPOTAIRE`, `BANQUE`), `party_id`, `statement_date`, `file_hash`                                                                                                                                                                                       |
| `external_statement_line` | Instrument or cash amount as the outside party reports it                                                                                                                                                                                                         |
| `recon_break`             | `snapshot_date`, `securities_account_id` or instrument total, `our_quantity`, `their_quantity`, `opened_on`, `resolved_on`, `resolution`. Age is `today − opened_on`. A break older than the configured threshold (3 business days in the prototype) is an alert. |

Phase 2 imports files. Phase 3 replaces the file with the depository's own channel. The tables stay.

### 12.3 Compliance

| Table               | Notes                                                                                                                                                         |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `alert_rule`        | `code`, `description`, `parameters` (JSON: thresholds, windows), `active`, `valid_from`. Unusual amount, splitting, dormant-then-active, sensitive operation. |
| `alert`             | `rule_id`, `client_id`, `operation_id` nullable, `severity`, `status` (`OPEN`, `IN_REVIEW`, `CLOSED`), `opened_on`, `assignee_id`                             |
| `alert_note`        | Append-only analysis notes                                                                                                                                    |
| `suspicious_report` | The declaration to ANIF (or CENTIF later). `alert_id`, `reference`, `filed_on`, `filed_by`, `artifact_id`                                                     |
| `insider`           | Person, issuer, `known_since`, `known_until`. Phase 2. Market-abuse scenarios read this list.                                                                 |

Screening runs at client creation and on a schedule, writing `screening_hit`. An open hit of status `CONFIRMED` blocks new outgoing operations.

### 12.4 Documents

| Table           | Notes                                                                                                                                    |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `document`      | `code`, `kind` (`CNI`, `STATUTS`, `ORDRE_SIGNE`, `RELEVE`, `AVIS`, `FACTURE`, `IFU`), `sha256`, `storage_path`, `issued_on`, `immutable` |
| `document_link` | `document_id`, `owner_type` (`CLIENT`, `ACCOUNT`, `OPERATION`, `REPORT`), `owner_id`                                                     |

Issued statements, invoices, trade confirmations and reports are `immutable = true`: the file is written once and the storage volume rejects overwrite. Retention is at least 10 years for accounting documents (NFR-07), confirmed by the RCCI before go-live.

---

## 13. Integration, extranet, batch

### `integration_outbox` (local database)

Written in the booking transaction. `event_type` (`POSITION_CHANGED`, `CASH_CHANGED`, `DOCUMENT_ISSUED`, `REPORT_PUBLISHED`), `payload`, `created_at`, `sent_at`. The replicator reads unsent rows in order and upserts the online copy. A crash retries the same row; upsert is idempotent on the business key.

Payloads for a client contain only that client's accounts. Compliance notes, other clients, and the firm's ledger never enter the outbox.

### `client_request` (online database, copied inward)

| Column                               | Notes                                                                                |
| ------------------------------------ | ------------------------------------------------------------------------------------ |
| `idempotency_key`                    | Unique. The extranet sends it; a replayed form does not create two orders.           |
| `client_id`, `securities_account_id` | Checked against the logged-in client. A client cannot name someone else's account.   |
| `kind`                               | `ORDRE`, `SOUSCRIPTION_ADJ`, `SOUSCRIPTION_OPCVM`, `RACHAT`, `VIREMENT`, `TRANSFERT` |
| `payload`                            | The order terms                                                                      |
| `status`                             | `RECU`, `PRIS_EN_CHARGE`, `TRANSFORME`, `REJETE`                                     |
| `operation_id`                       | Filled on the local side once the back office has created the operation              |

The online application is the only writer of this table. The local application only updates `status` and `operation_id` through the inbox processor.

### `batch_run`

`job_code` (`COUPON`, `REDEMPTION`, `CUSTODY_FEE`, `SNAPSHOT`, `CURVE`, `RECON`, `SCREENING`, `REPLICATION`), `started_at`, `finished_at`, `status`, `rows_ok`, `rows_failed`, `message`. A failed coupon job restarts from the last committed operation because each booking has its own idempotency key (`COUPON:{instrument}:{value_date}:{account}`). It does not re-credit a coupon that already booked.

### End-of-day order

```text
1. Import prices, build and (after human publish) store the curve
2. Value positions
3. Coupons and redemptions whose flow_date is today
4. Write position_snapshot and cash_snapshot
5. NAV, if a fund values that day
6. Reconciliation import, if a file arrived
7. Outbox drain
```

Custody fees and statements are scheduled jobs on their own calendar, not part of every evening.

---

## 14. Indexes and volume

At today's size every table is small. Indexes exist for the access paths the screens actually use:

| Access                                       | Index                                                                                                  |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Client search by name, code, document number | `client (code)`, function index on name, `identity_document (number)`                                  |
| Positions of an account                      | unique `position (securities_account_id, instrument_id)`                                               |
| Statement lines                              | `cash_movement (cash_account_id, value_date)`, `security_movement (securities_account_id, value_date)` |
| Approval inbox                               | `operation (status, created_at)`                                                                       |
| As-of report                                 | unique `position_snapshot (snapshot_date, securities_account_id, instrument_id)`                       |
| Audit by user and day                        | `audit_event (actor_id, at)`                                                                           |

`security_movement`, `cash_movement`, `journal_line`, `audit_event` and `position_snapshot` are partitioned by year when they pass a few million rows, not on day one. The specification asks for this only if volume requires it (TEC-02).

Oracle Transparent Data Encryption for the tablespace, encrypted RMAN backups, and a quarterly restore test are part of the design (TEC-02, SEC-05). Details and the risk list are in `docs/SECURITY.md`.

---

## 15. What is built in which phase

| Phase                       | Tables that must exist                                                                                                                                                                                    | Specification                                              |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| **1 — Custody**             | Sections 5, 6 and 7 of this document, plus `simulation`, `document`, `alert`, `screening_hit`, client `report_run`                                                                                        | FON-01 to FON-05, FON-11, FON-13 (base), FON-14 statements |
| **2 — Markets and clients** | `market_order`, `order_fill`, `auction`, `auction_bid`, `fund`, `nav_run`, `mandate`, `curve`, `valuation`, `invoice`, `report_artifact`, `client_request`, `integration_outbox`                          | FON-06 to FON-10, FON-12, FON-14 regulatory, FON-15        |
| **3 — Connections**         | No new core tables. `external_statement` gains a channel. Mobile-money payments are `cash_movement` with a new `channel`. UEMOA is new rows in `jurisdiction`, `market`, `tax_rate`, `business_calendar`. | TEC-05                                                     |

Phase 1 tables are designed with the Phase 2 foreign keys already on them (`operation.client_request_id`, `operation.formula_version_id`), so Phase 2 does not rewrite the ledger.

---

## 16. Traceability to the specification

| Requirement                    | Design answer                                                                                                                                                                 |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| FON-01 Dashboard               | Aggregates of `cash_snapshot` and `position_snapshot` for the selected date. Debit cash raises an alert.                                                                      |
| FON-02 Reference data          | Section 6. Dated fees, taxes, prices, documents.                                                                                                                              |
| FON-03 Accounts and positions  | Section 7.1 and 7.4. Available = total − blocks. CMP rule in the booking function.                                                                                            |
| FON-04 Operations              | Section 7.2, 7.3 and 8. Reversal, never delete.                                                                                                                               |
| FON-05 Account keeping         | `holding_mode`, holder register = `position_snapshot` for one instrument, `recon_break`                                                                                       |
| FON-06 Orders                  | Section 9.1. DVP = one operation at settlement.                                                                                                                               |
| FON-07 Auctions                | Section 9.3. House bid is uncommissioned.                                                                                                                                     |
| FON-08 Accounting              | Section 7.6. Three ledgers, schemes as data, gap-free invoice numbers, credit notes.                                                                                          |
| FON-09 Asset management        | Section 10. The fund is an account, not a second ledger.                                                                                                                      |
| FON-10 Pricing                 | Section 11. Python calculates, Spring stores, four eyes on publish.                                                                                                           |
| FON-11 Simulator               | `simulation` + `formula_version`. Section 6.7 is the test suite.                                                                                                              |
| FON-12 Extranet                | Section 13. Reads the replica. Writes only `client_request`.                                                                                                                  |
| FON-13 AML                     | Section 12.3.                                                                                                                                                                 |
| FON-14 Reporting               | Section 12.1. Hash of a frozen artifact.                                                                                                                                      |
| FON-15 Documents               | Section 12.4.                                                                                                                                                                 |
| REG-10, REG-11, REG-12, REG-13 | `tax_rate`, snapshots + hash, `owner_kind` + `ledger`, `jurisdiction`                                                                                                         |
| TEC-02, TEC-03                 | Same relational model on SQL Server or Oracle. Application-level replication either way. Oracle is answered as a justified alternative if BEKO keeps SQL Server (section 19). |
| SEC-01 to SEC-05               | Keycloak and 2FA, `user_scope`, `audit_event`, `data_change`, no delete grants, TLS and TDE                                                                                   |

---

## 17. Decisions still open with BEKO

| Point                                    | Lean of this design until BEKO answers                                                                                               |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| BTA rate convention (section 6.3)        | Both `PRECOMPTE` and `IN_FINE` exist on `debt_terms`. The default row is `PRECOMPTE`, which matches the worked example of 9,797,778. |
| Where the online server lives            | A hoster in the sub-region is acceptable if the contract keeps data inside an agreed country. The replica contents do not change.    |
| SQL Server or Oracle (TEC-02)            | Stay on SQL Server if that is the engine BEKO already operates. Oracle only if DSI confirms TEC-02 is mandatory. Section 19.         |
| Physical table and column language       | French identifiers in SQL Server (`docs/NOMENCLATURE_BDD.md`). English names in this document are logical only.                      |
| Oracle Enterprise Edition and Data Guard | Not in the base. On SQL Server the equivalent later option is Always On availability groups.                                         |
| GoldenGate                               | Not in the base. The outbox is the replication.                                                                                      |
| Real fee rates, VAT, withholding         | Empty `fee_grid` and `tax_rate` rows are a go-live checklist, not guesses in code. The 0.50% and 19.25% figures are test data.       |
| Batch N2 policy                          | Coupons and snapshots need a written middle-office authorisation for unattended N2. Without it, the morning inbox holds them.        |

---

## 18. The current Microsoft database, and how data moves

Two decisions are easy to mix up. They are independent.

| Decision | Question                                                       | Answer                                                                                                                 |
| -------- | -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Engine   | SQL Server or Oracle?                                          | Prefer the engine BEKO already runs.                                                                                   |
| Model    | Keep their current tables, or use the tables in this document? | Use the tables in this document. Their current tables are the source of a migration, not the design of the new system. |

The specification itself replaced an earlier SQL Server option with Oracle (TEC-02). That line was written before this design knew BEKO's live system is Microsoft. Changing engine is a licence, skills and backup decision. It does not make the new tables look like the old ones. The old system is the thing section 1 of the specification says is fragmented.

### 18.1 Stay on SQL Server

Stay, unless BEKO's DSI says the Oracle sentence in TEC-02 is non-negotiable.

SQL Server already covers what this design uses: decimal money, constraints, sequences, row-level locks, encryption at rest, encrypted backups, and a second copy for the extranet. The Oracle-only products the specification worries about (Enterprise Edition, Data Guard, GoldenGate) are not in the base design, so paying to acquire them buys nothing the application needs.

In the bid, TEC-02 is answered as a justified alternative: same model, SQL Server, Oracle priced as an option. That is an honest answer. Answering "conforme" while installing Oracle next to a working SQL Server estate is the expensive reading of one sentence.

What changes in the scripts, and nowhere else:

| In this document                             | On SQL Server                                                             |
| -------------------------------------------- | ------------------------------------------------------------------------- |
| `NUMBER(20,2)`, `NUMBER(12,8)`               | `decimal(20,2)`, `decimal(12,8)`                                          |
| Identity columns                             | `bigint identity`                                                         |
| `TIMESTAMP WITH TIME ZONE`                   | `datetimeoffset`                                                          |
| `CLOB`                                       | `nvarchar(max)`                                                           |
| Check constraints, unique keys, foreign keys | The same                                                                  |
| No `DELETE` grant on the ledger              | The same, as a permission                                                 |
| RMAN                                         | SQL Server backups, including the log, copied off site                    |
| Names                                        | French `snake_case` per `docs/NOMENCLATURE_BDD.md`. Unquoted identifiers. |

Spring talks to either engine through the same code. The booking transaction does not mention the vendor.

### 18.2 Do not copy their current tables

A column-by-column copy would carry over the gaps the new system exists to close: no four-eyes, positions edited in place, client cash mixed with the firm's, tax rates in code or in spreadsheets, reports that cannot be rebuilt. Those are the defects sections 5 and 6 forbid.

Their tables are read once, transformed, and loaded into the new model. After go-live they are a closed archive. The new application never writes to them.

We do not have that schema yet. Nothing in the project files describes it, and section 3 of the specification leaves the current tools as "to be completed". No mapping can be written until BEKO hands over the inventory below.

### 18.3 What to ask BEKO for

One read-only extract, plus a one-hour session with the person who actually enters operations.

| Item                                                                                                       | Why                                                                                      |
| ---------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| Engine and version (SQL Server, Azure SQL, or something else)                                              | Confirms the "stay" recommendation                                                       |
| Who administers it, and where backups go                                                                   | Tells us whether the skill already exists in Douala                                      |
| A script of tables, columns, keys and row counts                                                           | The source side of the mapping                                                           |
| Which tables staff still trust, and which they correct in Excel                                            | Avoids migrating a table nobody believes                                                 |
| A client, an account, a position and a cash balance that match the depository and the bank on a named date | The reconciliation target for the trial load                                             |
| How far back history must come (opening balances only, or every past operation)                            | The specification asks for history. Volume and quality decide whether that is realistic. |

Opening balances on a cut-over date, plus documents and KYC, are enough to run the new system. Full history is better when the old rows are complete and dated. Inventing movements to force an old balance to match is not acceptable: the load would no longer reconcile to the depository.

### 18.4 The mapping, once the extract exists

Each source column gets one line:

```text
source table.column  →  target table.column
transform            (type, unit, sign, code translation)
rule                 (what happens if the value is missing or contradicts another table)
owner                (BEKO business or us)
```

Typical reshaping, which is why the target has more tables than a typical legacy custody database:

| What the old database often stores as    | Where it goes here                                                                                                                                    |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| One wide client row                      | `client`, `client_person` or `client_company`, `identity_document`, `related_person`                                                                  |
| A position with a quantity someone typed | `position` rebuilt from loaded movements, or from an opening `security_movement` of type migration                                                    |
| A cash figure on the account             | An opening `cash_movement`, then `cash_balance`                                                                                                       |
| A status overwritten in place            | `operation` plus `approval_step` plus `operation_event`. Old rows arrive as already `COMPTABILISEE`, with `channel = MIGRATION` and no fake approver. |
| Fees and tax buried in a formula         | `fee_grid` and `tax_rate` as of the cut-over date                                                                                                     |

The loader writes through the same rules as a booking wherever it can. An opening position is one inbound movement per account and instrument, dated the cut-over day, so that snapshots and CMP still have a source. It does not `INSERT` straight into `position`.

### 18.5 Cut-over

The specification (section 9.1) already requires this sequence. The engine does not change it.

1. Load a copy into a staging schema on the new database. Staging is not the live model.
2. Run the mapping. Produce an exception file for every row that breaks a rule in section 2 (missing KYC, negative client cash, unknown instrument, quantity that does not match the depository).
3. BEKO corrects the source or accepts an explicit exception. The load is re-runnable.
4. Compare: migrated positions against the depository statement, migrated cash against the bank, client by client.
5. Run at least one month-end in parallel. The same coupon, the same fee and the same statement come out of both systems.
6. Cut over on a dated snapshot. From that morning, only the new application posts. The Microsoft database, if the engine itself moved, stays readable and is no longer written.

---

## 19. What this document is not

The prototype in `prototype/` demonstrates the behaviour with sample data in the browser. It does not contain these tables, and reloading the page resets it.

This design has not been applied to a database yet. The next build step is the Phase 1 schema (sections 5 to 7) on SQL Server, the booking transaction with the section 6.7 tests around it, and the four-eyes check, before any screen is connected. The migration mapping waits on the extract described in section 18.3.
