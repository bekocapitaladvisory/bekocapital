# BEKO's requirements in plain language — Sections 5 and 6

**Source:** *Cahier des charges* v2.0, BEKO CAPITAL ADVISORY S.A. (17 September 2026)
**Covers:** Section 5 (what the software must do) and Section 6 (how it must calculate)
**Audience:** anyone on the project who is not a capital-markets specialist
**Companion:** the clickable prototype in `prototype/`; each part below says where to see it

---

## Before you start: five ideas that explain everything else

**1. BEKO is not a bank.** It is a *société de bourse* (brokerage firm) licensed by COSUMAF, the Central African capital-markets regulator. It buys and sells securities for clients, keeps them safe (custody), and manages investment funds. It does not lend money.

**2. Clients have two "pockets" at BEKO.**
- A **securities account** (*compte-titres*) holds what they own: government bonds, shares, fund units.
- A **cash account** (*compte espèces*) holds the money waiting to be invested, or coming back from coupons and sales.

Most operations touch both pockets at once. Buying a bond adds bonds and removes cash. The spec calls this the "double impact titres + espèces".

**3. The client's assets are not BEKO's assets.** The software must keep client money and securities strictly separate from BEKO's own (REG-12). If BEKO went bankrupt, the clients' holdings must be untouched and identifiable.

**4. "Four eyes": the person who enters something cannot approve it.** Every sensitive operation goes through:

```text
Entry (back office) → automatic checks → Level 1 approval (back office)
  → Level 2 approval (middle office, a different person) → booked → client notice
```

Nothing moves positions or the accounts until the second approval.

**5. Nothing is ever deleted.** A mistake is corrected by a visible counter-entry (*contre-passation*), never by erasing the original. Every action records who did it and when.

### Words you will see constantly

| Term | Plain meaning |
|---|---|
| **OTA** | Government bond (*Obligation du Trésor Assimilable*), 2 to 10+ years, pays interest (a coupon) once or twice a year |
| **BTA** | Treasury bill (*Bon du Trésor Assimilable*), under 1 year, no coupon: you pay less than face value and get face value back |
| **Nominal** | The face value of a bond: the amount repaid at the end |
| **Coupon** | The interest a bond pays, as a percentage of nominal |
| **Coupon couru** (accrued interest) | Interest earned since the last coupon date but not yet paid |
| **Décote** (discount) | How far below nominal you pay; 2% discount on 10M means you pay 9.8M |
| **CMP** | Weighted average cost of a holding (*coût moyen pondéré*) |
| **OPCVM / FCP / SICAV** | Investment funds; many clients pool money and a manager invests it |
| **VL** (NAV) | Value of one fund unit (*valeur liquidative*) |
| **DVP** | Delivery versus payment: securities and cash change hands at the same moment |
| **BVMAC** | The regional stock exchange (Central Africa) |
| **BEAC** | The regional central bank; runs the government bond auctions |
| **CAA** | Cameroon's public-debt office |
| **KYC / LBC-FT** | Know your customer / anti-money laundering and counter-terrorist financing |
| **PPE** (PEP) | Politically exposed person, a client needing extra scrutiny |
| **RCCI** | BEKO's compliance and internal control officer |
| **P1 / P2 / P3** | Phase 1 (needed at launch), Phase 2, Phase 3 (later) |

### The people in the demo

| Person | Role | What they do in the prototype |
|---|---|---|
| Marie Atangana | Back office | Enters operations, Level 1 approval |
| Jean Essomba | Back office | Same as Marie, useful to show a second enterer |
| Paul Mbarga | Middle office | Level 2 approval, publishes the curve and the NAV |
| Esther Njoya | Compliance (RCCI) | Validates regulatory reports, reviews alerts |

---

# Section 5 — What the software must do

## 5.1 Home page and dashboard (FON-01, P1)

**In plain words:** the first screen shows how much BEKO holds in total for all clients, split into cash, shares, bonds and bills, plus what needs attention today.

**What must be on it:**
- Total cash, total securities value, and grand total, in XAF.
- A donut chart and a table by asset class. **They must show the same numbers with the same precision, adding up to exactly 100%.** BEKO's current tool doesn't.
- Upcoming coupons and bond repayments, by date.
- Alerts: operations waiting for approval, reconciliation gaps, compliance alerts, negative cash balances.
- Filters (date, client, account, segment, currency) and PDF/Excel export.

**The important fix:** BEKO's current dashboard shows a cash balance of −5,640,800 XAF without complaint. A client should never be overdrawn. The new system must raise an alert, and block any new withdrawal from that account unless management grants an exception.

**Example:** Paul opens the dashboard at 8 a.m. He sees 22.3 bn XAF in custody, 4 operations waiting for him, and a red alert: one company client (SAIM) has a negative cash balance.

**In the prototype:** *Tableau de bord* (`/app`).

---

## 5.2 Reference data (FON-02, P1)

"Reference data" (*référentiels*) is the master information everything else relies on: who the clients are, what the securities are, who the partners are.

### Clients

Two kinds of client, with different information:
- **Individuals:** name, date of birth, nationality, ID document with expiry date, profession, source of funds, PEP status.
- **Companies:** legal name, registration number (RCCM), tax number, legal representatives, **who really owns the company** (beneficial owners), and authorised signatories with spending limits.

Extra settings per client: client type (individual, institutional, fund), account type (single, joint, minor…), special fee terms, and how they receive statements.

**Added by the spec:** an **investor profile questionnaire** (risk tolerance, investment horizon, review date). It is used later to check that a client isn't buying something unsuitable.

**Example:** Mme Ngo's passport expires in 45 days. The system warns the back office now, so the file is updated before her account gets blocked.

### Securities (instruments)

Each security has an identifier (ISIN), an issuer, a market and a type (OTA, BTA, share, fund…). Bonds carry extra details:
- Nominal, coupon rate, coupon frequency (yearly, half-yearly, quarterly).
- Issue, start and maturity dates.
- **Repayment style:** all at the end (*in fine*), in equal slices (*constant*), or in slices after a grace period (*avec différé*). The system generates the full repayment schedule.
- **Day-count basis** (Exact/365, Exact/360, 30/360…), which decides how interest is counted. It must be stored per security, never hard-coded.

Every price is kept in history, with its source and who entered it.

### Partners and settings

Central depository, settlement banks, issuers, stock exchanges, public-holiday calendars per country, exchange rates, and **fee grids** (brokerage, custody, subscription, VAT by country).

**In the prototype:** *Clients & comptes*, *Instruments financiers*.

---

## 5.3 Securities accounts and positions (FON-03, P1)

**In plain words:** how accounts are opened and closed, and what the system shows for each holding.

**Opening and closing rules:**
- One client can have several securities accounts, each linked to one or more cash accounts.
- **An account cannot be opened until the KYC file is complete and approved.**
- **An account cannot be closed while it still holds securities or cash.**

**What each holding (position) shows:**

| Figure | Plain meaning |
|---|---|
| Available quantity | What the client can sell now: total minus anything blocked |
| Blocked quantity | Pledged as collateral, reserved for a pending order, or frozen |
| CMP | Average purchase price. Recalculated on each purchase, unchanged on a sale |
| Value | Quantity × latest price (or the model price from the pricing module) |
| Accrued interest | Interest earned on a bond up to today |
| Unrealised gain/loss | Value − (quantity × CMP): profit or loss if sold today |

**Example:** Mme Ngo holds 200 CDS shares. 50 are reserved by a sell order. Her available quantity is 150, so she cannot place a second order to sell 200.

**In the prototype:** open any client, *Positions* tab.

---

## 5.4 Securities and cash operations (FON-04, P1)

**In plain words:** the list of every kind of event that changes a client's holdings or cash, and the checks that must pass first.

Each operation has a trade date, a value date (when it actually takes effect), a status (entered → approved L1 → approved L2 → booked, or cancelled), and **automatically generates its accounting entries**.

| Operation | What triggers it | Effect on securities | Effect on cash |
|---|---|---|---|
| Subscription / purchase | Back office enters it | + quantity, CMP recalculated | Debit of the total amount |
| Sale | Same | − quantity, CMP unchanged | Credit net of fees; gain or loss recorded |
| Bond repayment | Automatic, from the schedule | Holding reduced or closed | Credit of capital repaid |
| Coupon payment | Automatic, on the coupon date | None | Credit of coupon **after tax withheld** |
| Internal transfer | Between two BEKO accounts | Moves from one to the other | None, except fees |
| External transfer | To or from another custodian | Pending, then completed | Possible fees |
| Pledge / block | Approved request | Quantity becomes blocked | None |
| Dividend, split, rights | Corporate event entered or imported | Depends on the event | Depends; tax withheld |
| Client deposit | Bank credit advice | — | Credit |
| Withdrawal / transfer to client | Signed transfer order | — | Debit, **only if there is enough cash** |
| Fee collection | Custody fees, commissions | — | Debit, VAT collected |

**Checks that block an entry:**
- Zero or negative quantity or amount.
- Invalid dates: value date before trade date, or a weekend or public holiday.
- Not enough securities or cash.
- Security matured or suspended.
- Account blocked or closed, or the client's KYC expired.

**Cancelling:** a booked operation can only be undone by a traced reversal, never by deletion.

**Example:** Marie enters a 25 M XAF withdrawal for a client who only has 18 M. The screen refuses it before she can even send it for approval.

**In the prototype:** *Nouvelle opération*, then *Corbeille de validation* (the approval inbox).

---

## 5.5 Dematerialisation and account keeping (FON-05, P1)

"Dematerialised" means securities exist only as entries in accounts, not as paper certificates.

**What it requires:**
- Three legal holding modes: *nominatif pur* (registered directly with the issuer), *nominatif administré* (registered, but managed by BEKO) and *porteur* (bearer).
- **A register of holders for each security, available at any past date.** Example: "who held OTA 2031 on 30 June?"
- **Daily reconciliation.** BEKO's positions must match the central depository's records, and its cash must match the bank statements. Any gap (*suspens*) is tracked with its age until it's resolved.
- Importing the depository's statements: files in Phase 2, automatic link in Phase 3.
- Converting remaining paper certificates into account entries, with a control workflow.
- Meeting the CAA's formats and deadlines for Cameroonian government securities.

**Example:** the depository says CPA holds 400 M of BTA; BEKO's books say 395 M. A gap of 5 M opens on the reconciliation screen and turns red after 3 days if nobody explains it.

**In the prototype:** *Rapprochements*.

---

## 5.6 Stock-exchange orders (FON-06, P2)

**In plain words:** how a client's buy or sell order on the BVMAC is received, checked, sent, executed and settled.

**Order types:**
- **Market** (*au marché*): buy or sell at whatever price is available.
- **Limit** (*à cours limité*): no worse than a given price.
- **Best limit** (*à la meilleure limite*): at the best price currently showing.

**How long an order lasts:** today only, until a date, or until cancelled.

**What must happen:**
1. **Checks before sending.** Does the client have the cash (to buy) or the shares (to sell)? Is the product suitable for their investor profile? If not, the client must acknowledge the warning.
2. **Timestamps at every step:** received, sent to the exchange, executed, allocated.
3. **A trade confirmation** (*avis d'opéré*) for the client, and a **settlement slip** (DVP).
4. **Failed settlements are tracked.** Example: the buyer's cash never arrived on day+3.

**Example:** Mme Ngo orders 50 CDS shares at most 19,800 from the extranet. The session fills 40 at 19,750 and 10 at 19,800, an average of 19,760. Her confirmation shows brokerage, exchange and depository fees plus VAT, for a net debit of 998,604 XAF.

**In the prototype:** *Ordres de bourse* (`/app/ordres`).

---

## 5.7 Primary market and auctions (FON-07, P2)

**In plain words:** when the government issues new OTAs or BTAs, the BEAC runs an auction. BEKO collects its clients' bids, sends one combined bid, then shares out what it wins.

**The four steps:**
1. **Collect** client bids (amount + the rate or price they offer). The client's cash is reserved immediately.
2. **Prepare the combined bid** (*soumission globale*), grouped by rate, and send it to the BEAC after middle-office approval.
3. **Import the results and allocate automatically.** The BEAC accepts bids up to a cut-off rate:
   - Bids better than the cut-off get everything.
   - Bids at exactly the cut-off share what's left, pro rata or by arrival order, rounded.
   - Bids worse than the cut-off get nothing.
4. **Refund the unused reserved cash** and send each client a subscription notice.

It also covers stock-market listings (IPOs): taking orders, scaling them back when oversubscribed, and allocating.

**Example:** cut-off rate 4.10%. CPA bid at 4.00% and gets its full 400 M. AMG bid 180 M at 4.10% and gets 57%, about 103 M. MEC bid at 4.15% and gets nothing, so all its reserved cash comes back.

**In the prototype:** *Adjudications OTA/BTA* (IPOs not built).

---

## 5.8 Accounting and billing (FON-08, P2)

**In plain words:** every operation creates its own accounting entries automatically, and BEKO bills its fees.

**Accounting:**
- **Posting rules** (*schémas comptables*) are set up per operation type, following SYSCOHADA (the accounting standard for the OHADA zone). Example: "a client purchase debits account X and credits account Y". They are settings, not program code.
- **Client accounting is kept apart from BEKO's own accounting.** This is the separation rule again.
- Journals, trial balance, general ledger, cash balances.
- Export files for BEKO's existing accounting software (later, a direct link).

**Billing:**
- Automatic invoices for custody fees and commissions, with VAT.
- **Invoice numbers must be continuous, with no gaps.** Tax inspectors check this.
- An issued invoice is never edited. A mistake is fixed with a **credit note** (*avoir*).

**Example:** at quarter end, the system bills custody fees to all 7 clients. Mme Ngo's calculation gives 9,564 XAF, below the 30,000 minimum, so she is billed 30,000 + 19.25% VAT = 35,775 XAF. SAIM has no cash, so its fee is left outstanding instead of making its balance negative.

**In the prototype:** *Comptabilité & facturation*.

---

## 5.9 Asset management (FON-09, P2)

**In plain words:** BEKO also runs investment funds and manages some clients' portfolios on their behalf.

### Funds (FCP, SICAV)

- **Calculate the NAV.** Value everything the fund owns, subtract its fees and debts, divide by the number of units.
- **Subscriptions and redemptions:** investors buy or sell units at the next NAV, a price nobody knows when they place the order.
- **Fees:** management fee, depositary fee, and possibly a performance fee above a target return.
- **Legal and prospectus limits, with alerts.** Examples: at least 60% in CEMAC government securities, at most 15% with any single private issuer, a minimum cash buffer.

### Discretionary mandates

A client signs a mandate and BEKO invests for them according to a **model portfolio** (e.g. "Prudent": 50% bonds, 40% bills, 5% funds, 5% cash).

When the real portfolio drifts too far from the model, the system **proposes rebalancing trades**. Those trades then go through the normal approval process.

Reports go to fund investors and to the fund's depositary, with performance figures.

**Example:** the FCP Beko Trésor NAV is 11,246.75 XAF, up 3.94% since January. Its cash is only 1.03% against a 2% minimum, so an alert goes to the manager and to compliance.

**In the prototype:** *Gestion d'actifs* (two tabs: fund and mandates).

---

## 5.10 Pricing (FON-10, P2)

**In plain words:** many CEMAC bonds rarely trade, so there's no reliable market price. The system must estimate a fair price from a yield curve.

**What it requires:**
- **Price sources:** BVMAC and BRVM quotes, auction results, and manual entries (which must be approved).
- **A daily yield curve** built with the Nelson-Siegel model (see 6.5), optionally the Svensson extension. The curve says "what interest rate does the market demand for 1 year, 3 years, 10 years?"
- **For each bond:** fair price, price with and without accrued interest, yield, duration, sensitivity and convexity (see 6.4).
- **Model pricing for illiquid bonds** (mark-to-model), with an alert when the market price and the model price are too far apart.
- **Full history** of prices and curve parameters, with who and when.

**Example:** OTA Gabon hasn't traded for weeks. The system prices it from the Cameroon curve plus a risk premium for Gabon. When a quote for OTA 2031 arrives 2.2 points below the model price, the system flags it for review.

**In the prototype:** *Pricing & courbe*.

---

## 5.11 OTA/BTA investment simulator (FON-11, P1)

**In plain words:** before buying, a client or adviser can see exactly what they'll pay, what they'll receive and when, and the return.

| Inputs | Outputs |
|---|---|
| Security (from the list, or typed in), nominal, quantity, discount or price, coupon rate, dates, BTA weeks, brokerage rate, VAT, tax | Price to pay, accrued interest, BTA discount interest, commission before and after VAT, total, schedule of future payments, simple yield, YTM, IRR |

**Also required:**
- **Side-by-side comparison** of several securities or rate scenarios.
- **Formulas, day-count bases and rates must be editable by a business administrator without a developer**, through a versioned formula engine.
- PDF simulation sheet with BEKO's letterhead, Excel export.
- A simplified version on the client extranet.
- **A saved simulation can be turned straight into a subscription order.**

**Example:** a client asks "if I put 10 M into a 26-week BTA at 4%, what do I pay?" Answer: 9,797,778 XAF now, 10,000,000 XAF back in 26 weeks.

**In the prototype:** *Simulateur OTA / BTA* (both BTA rate conventions available).

---

## 5.12 Client extranet (FON-12, P2)

**In plain words:** a secure website where clients see their portfolio and send requests.

- **Access:** a dedicated web address, **two-factor login** (SMS, e-mail or app), locked after repeated failures.
- **Dashboard and portfolio:** the same figures as 5.1, limited to the client's own accounts.
- **History:** securities and cash movements, filterable, downloadable.
- **Documents:** statements, trade confirmations, coupon notices, tax certificates (IFU), invoices.
- **Requests:** stock orders, OTA/BTA and fund subscriptions, redemptions, transfers. **All of them go through BEKO's internal approval**; a client cannot move money directly.
- Simplified simulator, secure messaging, e-mail/SMS notifications.
- Later (P3): top up the account via Mobile Money.
- Works on phones, in French and English.

**Example:** M. Kamga logs in on his phone, sees his OTA coupon arrived yesterday, and asks to reinvest it in the next BTA auction. Marie sees the request in her inbox the next morning.

**In the prototype:** *Extranet* (the client-side view).

---

## 5.13 Compliance and anti-money laundering (FON-13, P1)

**In plain words:** BEKO must know who its clients are, spot suspicious activity, and report it.

- **Screen clients and their beneficial owners** against sanctions and PEP lists, at onboarding and then regularly.
- **Rate each client's risk** (low, medium, high) and review files more often for higher risk.
- **Configurable alert rules:**
  - Unusually large amounts.
  - Splitting one large amount into many small ones to stay under thresholds.
  - Dormant accounts suddenly reactivated.
  - Sensitive operations.
- **Investigation files**, and generation of **suspicious activity reports** to ANIF (CEMAC) or CENTIF (UEMOA).
- **Market abuse detection** and an **insider register** (people with inside information).

**Example:** a PEP client asks to withdraw 25 M XAF to a bank account never used before. An alert opens; Esther investigates before the money moves.

**In the prototype:** *Conformité LBC-FT* (market abuse and insider register not built).

---

## 5.14 Reporting and statements (FON-14)

### Client statements (P1)

A portfolio statement for any period (month, quarter, year) showing:
- The overall position and split by asset class.
- Each holding with quantity, CMP, price, accrued interest and value.
- The period's transactions.

Generated as PDF automatically, also Excel/CSV. Printed in bulk; sent by secure e-mail in P3.

### Internal reports (P1–P2)

- Positions by security, for risk control.
- Coupon and repayment calendar.
- Journals for accounting.
- Compliance lists (sensitive operations, dormant accounts, expired KYC).
- Unresolved reconciliation gaps and their age.

### Regulatory reports (P2)

- Periodic reports to COSUMAF, BEAC, the central depository and CAA (later AMF-UMOA and BCEAO).
- Tax returns (withholding tax, VAT) and each client's annual tax certificate (IFU).
- **Scheduled automatic sending, with the regulator's acknowledgement of receipt archived.**

**Key rule (REG-11):** any report must be regenerable at a past date **identically**. If COSUMAF asks in 2028 "show us the Q2 2026 report", the system must produce exactly what was sent. That is why each report is frozen with a digital fingerprint.

**In the prototype:** *Reporting réglementaire*; client statements under each client's *Relevés* tab.

---

## 5.15 Documents and archiving (FON-15, P2)

**In plain words:** BEKO's paperwork goes digital.

- Scan documents and attach them to clients, accounts and operations (ID cards, signed orders, company statutes).
- **Issued documents are archived unchangeable** for the legal retention period (at least 10 years for accounting records).
- Full-text search, with access controlled by role.

**In the prototype:** partly; the *Documents* tab on each client.

---

# Section 6 — How the software must calculate

## The rule for all of Section 6

Every formula must sit in a **versioned formula engine**. A business administrator (not a developer) can change a rate or a day-count basis. Each change becomes a new version, tested against reference cases before going live.

Why it matters:
- Tax rates and market conventions change.
- BEKO must be able to prove which formula version produced any past number.

The figures below come from the spec's own test cases (6.7). They are the acceptance tests the software must pass.

---

## 6.1 How much the client pays to subscribe

```text
Total to pay  = Subscription price + Accrued interest + Brokerage commission incl. VAT

Subscription price  = Nominal × (1 − Discount)
Commission incl. VAT = Commission excl. VAT + VAT
VAT                 = Commission excl. VAT × VAT rate (set per country)
```

**Worked example (spec test case):** a client buys 10,000,000 XAF nominal of an OTA at a 2% discount, with 0.5% brokerage and 19.25% VAT.

| Step | Calculation | Amount (XAF) |
|---|---|---|
| Subscription price | 10,000,000 × (1 − 2%) | 9,800,000 |
| Accrued interest | see 6.2 | 331,233 |
| Commission excl. VAT | 0.5% × 9,800,000 | 49,000 |
| VAT | 49,000 × 19.25% | 9,432.50 |
| **Total to pay** | 9,800,000 + 331,233 + 58,432.50 | **10,189,665** (rounded) |

**A correction the spec makes:** BEKO's old document called this "amount to receive from the client". It is what the client **pays**. For a **sale**, the formula reverses:

```text
Net to receive (sale) = Sale price + Accrued interest − Commission incl. VAT − Taxes
```

---

## 6.2 Accrued interest (OTA and bonds)

**Why it exists:** a bond pays its coupon once a year (or twice). If you buy halfway through the year, the seller has "earned" half a year of interest, so you pay it to them. You get it back in full on the next coupon date.

```text
Accrued interest = Nominal × Coupon rate × (Days since last coupon / Basis)
Basis = 365 or 366 for OTAs, 360 for BTAs
```

**Worked example:** 10,000,000 nominal, 6.5% coupon, last coupon 15 March 2026, purchase value date 17 September 2026, which is 186 days.

10,000,000 × 6.5% × 186 / 365 = **331,233 XAF**

**The rule:** the basis (365/366/360) must be stored on each security, not hard-coded in the program.

---

## 6.3 BTA discount interest (*intérêt précompté*)

**Why it's different:** a BTA pays no coupon. The interest is taken off the price up front: you pay less now and receive the full nominal at maturity.

```text
Discount interest = Nominal × Rate × (Days / 360)
Days              = 7 × number of weeks
Amount paid       = Nominal − Discount interest
```

**Worked example:** 10,000,000 nominal, 4%, 26 weeks (182 days).

- Discount interest = 10,000,000 × 4% × 182 / 360 = **202,222 XAF**
- Amount paid = **9,797,778 XAF**, and the client receives 10,000,000 in 26 weeks.

**An open question for BEKO:** if the BEAC quotes the rate as an *in fine* rate instead of a discount rate, the price is `Nominal / (1 + Rate × Days / 360)`, which gives a slightly different result. The simulator must offer both until BEKO confirms which is standard.

---

## 6.4 Bond price, yield and risk measures

### Price

A bond's fair price is the sum of all future payments, each discounted to today's value:

```text
Price = C/(1+r)¹ + C/(1+r)² + … + C/(1+r)ⁿ + F/(1+r)ⁿ
C = coupon, r = required yield, n = years to maturity, F = nominal
```

In plain words: money received later is worth less than money today, so each future payment is "shrunk" by the yield.

The spec adds what the basic formula misses: partial years, half-yearly or quarterly coupons, and bonds repaid in slices. It also defines:

```text
Price with accrued interest (dirty) = Price without accrued interest (clean) + Accrued interest
```

### Yield to maturity (IRR)

The **yield** is the single interest rate that makes the price formula equal to what you actually pay. It's the bond's real annual return if held to maturity.

There is no direct formula, so the computer guesses and refines. It must use Newton-Raphson, falling back to bisection, accurate to 10⁻⁸. The spec also corrects a missing exponent in BEKO's old document.

| Measure | Formula | Spec example (10,000 nominal, 6.5% coupon, price 9,800, 5 years) |
|---|---|---|
| **Exact yield** (the main figure) | Solved numerically | **6.99%** |
| Approximate yield (secondary) | [C + (F − P)/t] / [(F + P)/2] | 6.97% |
| Simple yield | Coupon + Discount / Years left | 6.5% + 2%/5 = **6.90%** |

**The rule:** the software must show the exact yield first. The approximation is only a secondary indicator.

### Risk measures (added by the spec)

| Measure | Plain meaning |
|---|---|
| **Macaulay duration** | The average time, in years, until you get your money back, weighted by the size of each payment |
| **Sensitivity** = Duration / (1 + r) | How much the price falls, in %, if rates rise by 1 point. Sensitivity 4 means −4% for +1% in rates |
| **Convexity** | A correction for big rate moves; the price-rate relationship is a curve, not a straight line |

**Why BEKO cares:** a fund manager needs to know "if rates rise 1%, how much does my fund lose?" The fund's sensitivity limit (5.9) relies on this.

---

## 6.5 The yield curve: the Nelson-Siegel model

**The problem:** the market gives a few observed rates: 3.8% for 3 months, 5.4% for 2 years, 7.3% for 10 years. To price any bond, you need a rate for **every** maturity in between.

**The solution:** draw a smooth curve through the observed points. Nelson-Siegel is a standard formula, used by many central banks, for that curve:

```text
R(τ) = β0 + β1 × [(1 − e^(−τ/λ)) / (τ/λ)] + β2 × [(1 − e^(−τ/λ)) / (τ/λ) − e^(−τ/λ)]
τ = maturity in years
```

Only four numbers shape the whole curve:

| Parameter | What it controls | In plain words |
|---|---|---|
| **β0** | Long-term level | Where the curve ends up for very long maturities |
| **β1** | Slope | How much lower (or higher) short-term rates are |
| **β2** | Curvature | A hump in the middle (β2 > 0) or a dip (β2 < 0) |
| **λ** | Position | Where the hump or bend sits along the maturities |

**What the software must do:**
- Find the four numbers that make the curve pass **as close as possible** to the observed rates (weighted least squares; more reliable rates count more).
- Optionally use **Svensson**, which adds a second hump for oddly shaped curves.
- **Check the result:**
  - Did the calculation converge?
  - How far are the points from the curve?
  - Alert if a parameter jumps abnormally compared with yesterday, which usually means a typing error in a rate.
- Show the curve and the points on a chart, and keep the history of parameters.

**Example:** someone types 9.30% instead of 7.30% for the 10-year rate. The curve bends upward, β0 jumps by 12 points, and the system shows a warning before anyone can publish it.

---

## 6.6 Other calculation rules

**Average cost (CMP) after a purchase:**

```text
New CMP = (Quantity held × Old CMP + Quantity bought × Purchase price + Capitalised fees)
          / (Quantity held + Quantity bought)
```

Example: 150 shares at 18,200, then buy 50 at 19,760 → (150 × 18,200 + 50 × 19,760) / 200 = **18,590**. A sale leaves the CMP unchanged.

**Unrealised gain or loss:**

```text
Unrealised gain/loss = Quantity × (Current price − CMP)
```

**Custody fees:**

```text
Custody fee = max(Holdings value × Rate × Days / Days in year ; Minimum fee)
```

Example: 37.9 M XAF × 0.10% × 92/365 = 9,564, below the 30,000 minimum, so 30,000 is billed.

These are all settings, not code:
- The holdings basis: average holdings over the period, or holdings on one date.
- The billing frequency: monthly, quarterly, half-yearly or yearly.

**Net coupon:**

```text
Net coupon = Gross coupon × (1 − Withholding tax rate)
```

Example: gross coupon 650,000 with 16.5% withholding tax (IRCM), so net 542,750 XAF.

**Rounding:** set per currency. XAF has no decimals by default.

---

## 6.7 Reference test cases (acceptance criteria)

These are the numbers the finished software **must** reproduce before BEKO accepts it. They are effectively the exam.

| Test | Expected result |
|---|---|
| OTA accrued interest (10 M, 6.5%, 186 days, basis 365) | 331,233 XAF |
| Subscription price (10 M, 2% discount) | 9,800,000 XAF |
| Commission incl. VAT (0.5%, VAT 19.25%) | 58,432.50 XAF |
| Total to pay | 10,189,665 XAF |
| BTA discount interest (10 M, 4%, 26 weeks) | 202,222 XAF; amount paid 9,797,778 XAF |
| Simple yield (6.5% coupon, 2% discount, 5 years) | 6.90% |
| Approximate yield (C 650, F 10,000, P 9,800, 5 years) | 6.97% |
| Exact yield (same, annual coupons) | 6.99% |

The spec notes the 0.5% brokerage and 19.25% VAT are illustrative. BEKO will confirm the real rates at launch.

---

# How it all fits together: one example from start to finish

Mme Ngo, a retail client, invests in a 26-week BTA:

1. **Onboarding (5.2, 5.3, 5.13).** Her ID and KYC are approved and she passes screening. Her accounts open.
2. **Deposit (5.4).** She transfers 10 M XAF; Marie records the bank credit and Paul approves it.
3. **Simulation (5.11, 6.3).** On the extranet (5.12) she simulates 5 M nominal at 4.05% and sees what she'll pay.
4. **Auction (5.7).** She bids; the cash is reserved. BEKO sends one combined bid; she is fully served; her notice arrives.
5. **Booking (5.4, 5.8).** The operation books automatically, with entries in the client ledger, separate from BEKO's own.
6. **Valuation (5.10, 6.4).** Every day the BTA is valued; her dashboard and statements show it (5.1, 5.14).
7. **Fees (5.8, 6.6).** At quarter end she gets a custody-fee invoice, collected from her cash.
8. **Maturity (5.4).** In 26 weeks the BTA repays automatically; her cash is credited.
9. **Reporting (5.14).** The holding appears in the CAA register and the COSUMAF quarterly report. Both can be regenerated identically years later.

At every step: four-eyes approval, a timestamped trail, and no deletion.

---

# Where each part is in the prototype

| Spec section | Screen in the prototype | Status |
|---|---|---|
| 5.1 Dashboard | Tableau de bord | Built |
| 5.2 Reference data | Clients & comptes, Instruments financiers | Built |
| 5.3 Accounts and positions | Client page → Positions | Built |
| 5.4 Operations | Nouvelle opération, Corbeille de validation | Built |
| 5.5 Account keeping | Rapprochements | Built (paper conversion not shown) |
| 5.6 Stock orders | Ordres de bourse | Built |
| 5.7 Auctions | Adjudications OTA/BTA | Built (IPOs not shown) |
| 5.8 Accounting and billing | Comptabilité & facturation | Built |
| 5.9 Asset management | Gestion d'actifs | Built |
| 5.10 Pricing | Pricing & courbe | Built |
| 5.11 Simulator | Simulateur OTA / BTA | Built |
| 5.12 Extranet | Extranet | Built |
| 5.13 Compliance | Conformité LBC-FT | Built (market abuse and insider register not shown) |
| 5.14 Reporting | Reporting réglementaire, client Relevés tab | Built |
| 5.15 Documents | Client Documents tab | Partly |
| 6.1–6.7 Formulas | Simulator and Pricing; calculations follow 6.7 | Built (the editable formula engine itself is not in the prototype) |

The prototype uses sample data and resets when the page is reloaded. It shows how the system will behave; it is not the production system.
