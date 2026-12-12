# BEKO CAPITAL ADVISORY — Security risks and controls

**System:** Custody, brokerage back office, and asset-management platform  
**Source:** *Cahier des charges* v2.0 (17 September 2026)  
**Audience:** Direction, DSI, RCCI, project team, vendors  
**Classification:** Internal — restricted  
**Version:** 1.0  
**Date:** 27 September 2026

This document records the security risks that must be designed for from Phase 1. It is a defensive control list, not an attack guide.

---

## 1. What this system is

BEKO CAPITAL ADVISORY S.A. is a COSUMAF-licensed brokerage firm (*société de bourse*) in Douala. It is not a retail bank. It keeps client securities (OTA, BTA, bonds, shares, fund units), books cash and title movements, and later offers a client extranet.

The software will be the firm’s **system of record** for:

- client identity and KYC files
- securities accounts and cash balances
- trades, coupons, redemptions, fees, and transfers
- statements, tax certificates, and regulatory reports
- (Phase 2) orders, auctions, funds, and the public client site

About **22.3 billion XAF** is already under custody. A quiet error or a stolen session can move other people’s assets. The main danger is not a defaced website. It is an untraceable change to a position, a transfer, or a report.

---

## 2. Design principles

These rules come from the specification (SEC, REG, TEC) and must not be weakened for convenience.

| Principle | Meaning |
|---|---|
| One writer | Only the internal application posts cash and securities. The extranet never writes the ledger. |
| Four eyes | The person who enters a sensitive action cannot be the only one who approves it. |
| Segregation of assets | Client holdings and the firm’s own holdings never mix (REG-12). |
| Least privilege | Rights are by role, function, and client segment. Admin cannot book trades. |
| Least data online | The public server holds only what a client needs to see. |
| Nothing is deleted | Wrong bookings are reversed by a traced contra-entry. |
| As-of truth | A past regulatory report can be regenerated identically (REG-11). |
| Append-only audit | Who did what, when, before/after. Logs are not editable by bookers. |
| Parametric rules | Tax, VAT, withholding, and formulas live in dated tables, never in hard-coded values (REG-10). |

---

## 3. Risk register

Priorities:

- **P0** — can move money or titles, or destroy the audit trail
- **P1** — required for a safe Phase 1 launch
- **P2** — required when the extranet, payments, or external interfaces go live

### 3.1 Someone moves client assets

| ID | Risk | Priority | What to watch | Control |
|---|---|---|---|---|
| R-01 | Withdrawal or external transfer without a real order and N2 approval | P0 | Cash out, title transfer to another custodian | Dual control; signed order on file; extranet creates a *request* only |
| R-02 | Sale or transfer of pledged / blocked quantity | P0 | Available qty = total − blocked | Hard block at booking; no override without a traced waiver |
| R-03 | Client assets booked on the house account (or the reverse) | P0 | Account category, REG-12 | Separate charts of accounts; posting rules refuse cross-booking |
| R-04 | Delete a validated trade instead of reversing it | P0 | Missing history | Delete disabled after N1; only contra-entry |
| R-05 | End-of-day job posts twice after a crash | P0 | Double coupon, double fee | Idempotent jobs; restart from last committed key; no re-run without a guard |
| R-06 | Extranet order applied as if already approved | P0 | Direct write from DMZ | Inbound queue; same maker-checker as a clerk |

### 3.2 Maker and checker are the same person

| ID | Risk | Priority | What to watch | Control |
|---|---|---|---|---|
| R-07 | User A books, then approves as User B | P0 | Shared passwords, leftover sessions | Named accounts only; no shared “backoffice” login; session binding |
| R-08 | Admin can change rights *and* book trades | P0 | Super-user | Admin profile has no operation entry (spec §4) |
| R-09 | N2 is a rubber stamp | P1 | Thresholds set so high that nothing is checked | Parametric thresholds; sample review by RCCI |
| R-10 | Sensitive static data changed without dual control | P0 | Client IBAN, fee grid, VAT, formula, instrument day-count | Same four-eyes as a cash withdrawal |

A changed **client bank account** or **fee rate** is as dangerous as a fake trade.

### 3.3 Stolen or weak logins

| ID | Risk | Priority | What to watch | Control |
|---|---|---|---|---|
| R-11 | Phished staff or client password | P0 | Extranet transfer request, staff booking | 2FA mandatory on extranet and privileged staff (SEC-01) |
| R-12 | SMS-only 2FA on high-value clients | P2 | SIM swap | Offer TOTP / app as well as SMS; step-up on transfers |
| R-13 | Sessions that never expire | P1 | Shared office PC | Idle timeout; absolute timeout; logout on all devices |
| R-14 | Account lockout missing or abusive | P1 | Brute force, or denial of service against all clients | Lock after N failures; unlock by procedure, not by public email alone |
| R-15 | Password reset with a single factor | P1 | Inbox takeover | Reset requires 2FA or in-branch / back-office confirmation |
| R-16 | Staff access from unmanaged devices | P1 | Home Wi-Fi, personal laptop | VPN for internal app; no production data on personal machines |

Treat a client who can **request a transfer** like internet banking, not like a newsletter login.

### 3.4 The online server knows too much

Architecture: a strong machine on the internal network is the **only source of truth**. A lighter machine on the internet serves the extranet. The usual failure is that the replica becomes a second full database.

| ID | Risk | Priority | What to watch | Control |
|---|---|---|---|---|
| R-17 | Full KYC, PEP, SAR drafts, or house positions copied to the DMZ | P0 | Replica contents | Minimise and mask; no AML case files online |
| R-18 | Bidirectional table replication | P0 | TEC-03 violation | Outbound replica only; inbound = message queue of requests |
| R-19 | Compromised extranet host alters or replays the order queue | P0 | Queue integrity | Signed messages; idempotency keys; replay window; process only after internal checks |
| R-20 | Statements, IFU, ID scans stored in clear on the public host | P1 | File store | Encrypt at rest; short-lived links; prefer generate-on-request from inside |
| R-21 | Client sees a stale balance; an order is still accepted | P1 | Replication lag | Check available cash/titles on the **local** system at integration time, not on the replica |

If the extranet box is taken, the attacker should get **that client’s masked view**, not the firm’s full book.

### 3.5 Insiders

In custody, staff risk is usually larger than anonymous attackers.

| ID | Risk | Priority | What to watch | Control |
|---|---|---|---|---|
| R-22 | Clerk browses politicians, PEPs, or large accounts | P1 | Need-to-know | Rights by client segment; log **views** of sensitive files |
| R-23 | Full client list exported to Excel | P1 | Unlogged export | Export permission separate; every export in the audit log |
| R-24 | Ghost client, internal transfer, then user deleted | P0 | Orphan flows | Cannot delete a user who posted; disable only; keep the identity |
| R-25 | Developers with a production dump on a laptop | P1 | Copies of IDs and holdings | Masked non-prod data; break-glass only; time-limited |
| R-26 | Vendor with standing production access | P1 | Permanent VPN / DBA login | Named, ticketed, recorded access; no standing admin for the builder |

### 3.6 Fake or incomplete identity (KYC / LBC-FT)

| ID | Risk | Priority | What to watch | Control |
|---|---|---|---|---|
| R-27 | Account opened while KYC is pending | P0 | FON-03 | Hard block on open until KYC is complete and validated |
| R-28 | Expired ID ignored | P1 | Alerts unused | Block **new outflows** when KYC is expired |
| R-29 | Sanctions / PEP screening skipped (accents, extra spaces, director vs company) | P1 | FON-13 | Normalise names; screen client *and* beneficial owners / directors |
| R-30 | Screening only at onboarding | P1 | Lists change | Periodic re-screening |
| R-31 | Beneficial owners changed with no new screening | P1 | Legal person file | Change of UBO = new KYC event |
| R-32 | Documents uploaded but never verified | P1 | False comfort | Status “received” ≠ “validated” |

A fake client is how stolen or laundered money enters a clean brokerage.

### 3.7 Numbers that lie

| ID | Risk | Priority | What to watch | Control |
|---|---|---|---|---|
| R-33 | Floating-point amounts (`number` in JavaScript) | P0 | Drift vs recette 6.7 | Decimal types only for money; forbid float in ledger paths |
| R-34 | Formula or VAT changed without versioning or dual control | P0 | FON-11, REG-10 | Versioned formula engine; four-eyes; 6.7 test pack must pass before activation |
| R-35 | Tax rule of country A applied to country B | P1 | Multi-jurisdiction | Dated, country-scoped parameter tables |
| R-36 | Rounding that systematically favours the house | P1 | Fees, coupons | Published rounding rule per currency (XAF: no decimals by default) |
| R-37 | Manual price typed as if it were an official source | P1 | FON-10 | Manual price = validated source; audit of author and date |
| R-38 | Regenerated old report no longer matches what was sent | P0 | REG-11 | Store parameters + formula version used at issue time |

If someone can change a coupon formula or Nelson-Siegel parameters without a trace, they can move valuations and fees.

### 3.8 Reconciliation gaps

Daily breaks against the **central depository** and **banks** are a security control, not only an operations task.

| ID | Risk | Priority | What to watch | Control |
|---|---|---|---|---|
| R-39 | Breaks age for days with no owner | P1 | FON-05 | Ageing dashboard; SLA; alert on the home screen |
| R-40 | “Force match” without a reason | P0 | Silent write-off | Mandatory comment; dual control; remains in audit |
| R-41 | Depository / bank file accepted without integrity check | P2 | TEC-05 | Checksum / known format; reject incomplete files |
| R-42 | User adjusts a position only to hide a break | P0 | Manual position patch | No raw position edit; only an operation with a workflow |

If BEKO’s books and the depository disagree, titles may already have moved.

### 3.9 Web and API abuse

The specification requires OWASP-minded design (SEC-06). On this product these are money defects, not “IT hygiene.”

| ID | Risk | Priority | What to watch | Control |
|---|---|---|---|---|
| R-43 | Client A sees client B’s portfolio via a guessed account id | P0 | IDOR | Authorise on *session user + rights + segment*, never on the id in the URL alone |
| R-44 | PDF statement or ID scan reachable without login | P0 | Direct object reference | Auth on every file; no guessable paths |
| R-45 | Injection that dumps clients or updates a quantity | P0 | API / SQL | Bind variables; least-privilege DB accounts |
| R-46 | Cross-site request that confirms a transfer | P1 | Session cookie | Anti-CSRF; re-authenticate on cash-out |
| R-47 | “Passport” upload that is malware for back office | P1 | FON-15 | Type/size checks; store outside the web root; scan; never execute |
| R-48 | Script in a client name shown on a statement or in messaging | P1 | XSS | Encode output; treat names as data |

Every API call must answer: **this user, this role, this client segment, this account.**

### 3.10 Audit log that can be edited

| ID | Risk | Priority | What to watch | Control |
|---|---|---|---|---|
| R-49 | App admin can delete or edit logs | P0 | SEC-04 | Append-only store; Oracle unified audit; bookers have no DELETE |
| R-50 | No before/after on client and instrument changes | P1 | SEC-03 | History table with old/new values |
| R-51 | Exports and report downloads not logged | P1 | Data leak | Log every export and mass print |
| R-52 | Unreliable clocks | P1 | Dispute | NTP; timestamps in a single timezone policy |
| R-53 | Audit disabled in production “for performance” | P0 | Silent period | Config change itself is audited and dual-controlled |

Without an honest log, the firm cannot defend itself before COSUMAF or a court.

### 3.11 Email, SMS, and later payments

| ID | Risk | Priority | What to watch | Control |
|---|---|---|---|---|
| R-54 | Statement sent to the wrong address | P2 | FON-14 | Confirm channel on the client file; log the recipient |
| R-55 | Fake “BEKO” message harvesting the extranet password | P2 | Clients | Staff never ask for passwords; publish the only real URL |
| R-56 | Mobile Money callback accepted without verification | P3 | Fake top-up, then withdrawal | Signed callbacks; reconcile to the operator; credit only after check |
| R-57 | Client PDFs left on staff laptops | P1 | Downloads | Watermark; short retention on workstations |

### 3.12 Availability and resilience

| ID | Risk | Priority | What to watch | Control |
|---|---|---|---|---|
| R-58 | Extranet down on auction day | P2 | NFR-02 | Announced maintenance; degraded read-only mode |
| R-59 | Coupon EOD fails and nobody notices | P1 | Clients calling | Job supervision; alert on the dashboard |
| R-60 | Ransomware on the local Oracle | P0 | Source of truth | Off-site RMAN; quarterly restore test (TEC-02) |
| R-61 | Internet cut, then duplicate orders on reconnect | P1 | TEC-03 | Idempotency keys; replay without double booking |
| R-62 | Backups that have never been restored | P0 | Paper continuity | Documented restore drill |

### 3.13 Data residency and vendors

| ID | Risk | Priority | What to watch | Control |
|---|---|---|---|---|
| R-63 | Extranet host outside the zone with no contract or encryption | P1 | REG-07 | Known location; TLS; written DPA |
| R-64 | Support vendor holds a full production copy | P1 | Off-site leak | Masked extracts; no standing copy |
| R-65 | Test and production clients mixed | P1 | Fake KYC in prod / real IDs in test | Separate environments (TEC-04) |
| R-66 | Data kept forever on a USB key | P2 | NFR-07 | Retention (≥ 10 years for accounting pieces, to confirm); controlled purge |

---

## 4. Highest-impact scenarios

Design and recette must include these stories. They are the cases that close a firm.

| Scenario | Why it matters | Primary controls |
|---|---|---|
| Stolen extranet password + transfer request | Client cash leaves | 2FA, step-up, request-only, N2, IBAN dual control |
| Insider ghost client + internal transfer | Looks real until audit | KYC gate, segment rights, no user delete, view logs |
| Formula or VAT change without dual control | Systematic wrong billing | Versioned engine, four-eyes, pack 6.7 |
| Replica database is a full clone | One DMZ breach = full book + IDs | Minimise replica; no bidirectional sync |
| Double EOD posting | Clients overpaid; books fail recette | Idempotent jobs; restart keys |
| Tampered audit | The firm cannot prove what happened | Append-only logs; split duties |
| Force-matched depository break | Theft hidden as “ops noise” | Dual control; ageing; no raw position edit |

---

## 5. Mapping to the specification

| Spec id | Security expectation |
|---|---|
| SEC-01 | Strong password + 2FA on extranet and sensitive profiles |
| SEC-02 | Rights by role, function, and client segment; periodic access review |
| SEC-03 | Timestamp and user on every operation; before/after on master data |
| SEC-04 | Complete, unalterable journal: logins, operations, sensitive changes, exports |
| SEC-05 | TLS in transit; encryption at rest (TDE and backup encryption on Oracle) |
| SEC-06 | OWASP-minded sessions (expiry, logout); no trust of client input |
| SEC-07 | Independent penetration test before go-live, then yearly (Phase 2) |
| SEC-08 | National data-protection rules; GDPR-inspired good practice |
| REG-10 | Tax and withholding in dated tables, never hard-coded |
| REG-11 | Past regulatory states reproducible identically |
| REG-12 | Strict segregation of client vs house assets |
| TEC-03 | Local Oracle is the only source of truth; inbound = queue, not DB sync |
| TEC-02 | RMAN, off-site copy, quarterly restore, unified audit |
| FON-03 | No account open without validated KYC; no close with leftover balances |
| FON-04 | Status workflow; no delete of a validated operation |
| FON-13 | Screening, risk class, alerts, SAR file |

---

## 6. Phase 1 checklist (must be true before launch)

Use this as a recette gate. If an item is false, Phase 1 is not ready.

### Access and duties

- [ ] Every user has a named account; there is no shared functional login
- [ ] Admin cannot enter or approve securities or cash operations
- [ ] Bookers cannot grant or change rights
- [ ] Maker and checker cannot be the same user on the same operation
- [ ] IBAN, fee grid, VAT, and formula changes use four-eyes
- [ ] 2FA is on for privileged staff (extranet 2FA is Phase 2 but design it now)
- [ ] Idle and absolute session timeouts are enabled

### Ledger integrity

- [ ] Only the internal application writes positions and cash
- [ ] Available quantity cannot go below zero; blocked quantity cannot be sold
- [ ] Client and house accounts cannot be cross-posted
- [ ] Validated operations can only be reversed, never deleted
- [ ] Money is stored and computed as decimals, never as binary floats
- [ ] Formula versions are dated; pack 6.7 passes before a version is activated
- [ ] Debit cash balance blocks new outflows unless a traced waiver is approved

### KYC and data

- [ ] Account opening is blocked until KYC is complete and validated
- [ ] Expired KYC blocks new outflows
- [ ] Sanctions / PEP screening runs on onboarding (periodic run can follow)
- [ ] Sensitive views (PEP, large account, ID images) are logged

### Audit and recovery

- [ ] Audit is append-only; bookers have no delete on logs
- [ ] Before/after is stored on client and instrument changes
- [ ] Every export is logged
- [ ] RMAN backup exists off-site; a restore has been tested
- [ ] EOD jobs are idempotent and supervised on the dashboard

### Environments

- [ ] Development, recette, and production are separate
- [ ] Production data is not copied to laptops or test in clear
- [ ] Application DB accounts have minimum privileges

---

## 7. Phase 2 and 3 additions

Do not postpone the *design*, even if the feature is later.

| When | Extra controls |
|---|---|
| Extranet (FON-12) | 2FA, lockout, request-only orders, least-data replica, IDOR tests on every account API |
| Hybrid replica (TEC-03) | No GoldenGate two-way tables; signed inbound queue; lag handled at booking time |
| Orders and auctions | Provision check on the local ledger; timestamp of receipt; no silent re-send |
| Email / SMS statements | Confirmed channel; archive of what was sent and to whom |
| Bank and depository files | Integrity check; break ageing; no force-match without dual control |
| Mobile Money (P3) | Signed callbacks; credit only after reconciliation; withdrawal still four-eyes |
| Independent pentest (SEC-07) | Before extranet production, then yearly |

---

## 8. Roles versus dangerous rights

| Profile | May do | Must not do |
|---|---|---|
| System admin | Rights, referentials, formula *drafts* | Book or approve trades |
| Back office | Enter operations, N1 | N2 on own entry; change rights; edit raw positions |
| Middle office | N2, reject with reason | Change fee grids alone; grant admin |
| Compliance / RCCI | See all, manage alerts | Book client trades |
| Direction | Dashboards, waivers | Day-to-day posting |
| Auditor | Read-only, full audit | Any write |
| Client (extranet) | Own accounts, create *requests* | Approve, see other clients, see house book |
| Developer / vendor | Recette, masked data | Standing production write access |

---

## 9. What must be logged

Minimum events (SEC-03, SEC-04):

- Login, logout, failed login, 2FA failure, lockout, password change
- Every operation: create, N1, N2, reject, reverse, with user and timestamp
- Changes to clients, instruments, IBANs, fees, VAT, formulas (old / new)
- KYC validate / expire; screening hits
- Views of PEP files, ID images, and large-account dossiers
- Exports, mass statement runs, report downloads
- Force-match of a reconciliation break
- Break-glass / vendor access
- EOD job start, commit, fail, restart

Logs keep legal retention (accounting pieces: at least 10 years, to confirm with RCCI).

---

## 10. Recette security cases (plain language)

1. Clerk enters a withdrawal; the same clerk cannot approve it.  
2. Client cash is negative; a new outflow is refused without a director waiver.  
3. KYC incomplete: account does not open.  
4. ID expired: new transfer is refused.  
5. User tries to sell pledged quantity: refused.  
6. User tries to post client bonds onto the house account: refused.  
7. Validated buy cannot be deleted; only a linked reverse exists.  
8. Coupon job is killed halfway and restarted: clients are credited once.  
9. Formula version B fails pack 6.7: it cannot be activated.  
10. User A must not open user B’s account by changing the id in the address bar.  
11. Export of the client list appears in the audit with user and time.  
12. Admin account cannot open the operation-entry screen.

---

## 11. Open decisions that affect security

These are still open in the cahier des charges and change the residual risk.

| Question | Why it matters |
|---|---|
| Extranet hosted in an internal DMZ or at an external hoster? | Who can seize the replica; data residency |
| Oracle Standard Edition vs Enterprise (TDE, Data Guard)? | Encryption at rest and PRA |
| Replication by application API vs GoldenGate? | Two-way sync risk and cost |
| Default BTA rate convention? | Wrong cash if the engine is ambiguous |
| Volumes (users, operations/day)? | Session, lockout, and job sizing |
| 2FA channel for clients (SMS, email, app)? | SIM-swap vs usability |

---

## 12. Related documents

- *Cahier des charges — Logiciel SDB & Asset Management*, BEKO CAPITAL ADVISORY S.A., v2.0, 17 September 2026  
  Sections 2 (REG), 4 (profiles), 5.13 (LBC-FT), 7.3 (hybrid), 8.1 (SEC)

---

## 13. Document control

| Version | Date | Author | Change |
|---|---|---|---|
| 1.0 | 27 September 2026 | Project documentation | First issue from the v2.0 specification |

Next review: after architecture choice (stack, hosting, Oracle edition) and before Phase 1 recette.
