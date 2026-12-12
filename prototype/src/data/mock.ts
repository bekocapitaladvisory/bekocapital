export type InstrumentType = 'OTA' | 'BTA' | 'OBL' | 'ACT' | 'OPCVM';

export interface Instrument {
  id: string;
  isin: string;
  label: string;
  short: string;
  type: InstrumentType;
  issuer: string;
  country: string;
  market: 'BEAC' | 'BVMAC';
  /** Debt: clean price in % of nominal. Shares / funds: price per unit in XAF. */
  price: number;
  status: 'Actif' | 'Suspendu' | 'Échu';
  rate?: number;
  frequency?: 1 | 2 | 4;
  issueDate?: string;
  lastCoupon?: string;
  nextCoupon?: string;
  maturity?: string;
  basis?: 'Exact/365' | 'Exact/360' | '30/360';
  weeks?: number;
  amortization?: 'In fine' | 'Constant' | 'Constant avec différé';
  priceSource: string;
}

export const INSTRUMENTS: Instrument[] = [
  {
    id: 'OTA-CM-2031', isin: 'CM0000031017', label: 'OTA Cameroun 6,50 % 2026-2031', short: 'OTA CM 6,50 % 2031',
    type: 'OTA', issuer: 'État du Cameroun', country: 'Cameroun', market: 'BEAC', price: 98.0, status: 'Actif',
    rate: 0.065, frequency: 1, issueDate: '2026-03-15', lastCoupon: '2026-03-15', nextCoupon: '2027-03-15',
    maturity: '2031-03-15', basis: 'Exact/365', amortization: 'In fine', priceSource: 'Adjudication BEAC 15/03/2026',
  },
  {
    id: 'OTA-CM-2029', isin: 'CM0000029011', label: 'OTA Cameroun 5,75 % 2024-2029', short: 'OTA CM 5,75 % 2029',
    type: 'OTA', issuer: 'État du Cameroun', country: 'Cameroun', market: 'BEAC', price: 99.4, status: 'Actif',
    rate: 0.0575, frequency: 2, issueDate: '2024-11-20', lastCoupon: '2026-05-20', nextCoupon: '2026-11-20',
    maturity: '2029-11-20', basis: 'Exact/365', amortization: 'In fine', priceSource: 'Cotation BVMAC 05/10/2026',
  },
  {
    id: 'OTA-GA-2028', isin: 'GA0000028014', label: 'OTA Gabon 6,25 % 2023-2028', short: 'OTA GA 6,25 % 2028',
    type: 'OTA', issuer: 'République Gabonaise', country: 'Gabon', market: 'BEAC', price: 97.6, status: 'Actif',
    rate: 0.0625, frequency: 1, issueDate: '2023-10-28', lastCoupon: '2025-10-28', nextCoupon: '2026-10-28',
    maturity: '2028-10-28', basis: 'Exact/365', amortization: 'In fine', priceSource: 'Prix théorique (courbe)',
  },
  {
    id: 'OTA-CG-2027', isin: 'CG0000027019', label: 'OTA Congo 6,00 % 2024-2027', short: 'OTA CG 6,00 % 2027',
    type: 'OTA', issuer: 'République du Congo', country: 'Congo', market: 'BEAC', price: 96.9, status: 'Actif',
    rate: 0.06, frequency: 1, issueDate: '2024-10-15', lastCoupon: '2025-10-15', nextCoupon: '2026-10-15',
    maturity: '2027-10-15', basis: 'Exact/365', amortization: 'In fine', priceSource: 'Prix théorique (courbe)',
  },
  {
    id: 'BTA-CM-26S', isin: 'CM0000B26012', label: 'BTA Cameroun 26 semaines · éch. 30/12/2026', short: 'BTA CM 26 sem.',
    type: 'BTA', issuer: 'État du Cameroun', country: 'Cameroun', market: 'BEAC', price: 98.98, status: 'Actif',
    rate: 0.04, issueDate: '2026-07-01', maturity: '2026-12-30', basis: 'Exact/360', weeks: 26,
    priceSource: 'Adjudication BEAC 01/07/2026',
  },
  {
    id: 'BTA-CM-52S', isin: 'CM0000B52018', label: 'BTA Cameroun 52 semaines · éch. 07/04/2027', short: 'BTA CM 52 sem.',
    type: 'BTA', issuer: 'État du Cameroun', country: 'Cameroun', market: 'BEAC', price: 97.8, status: 'Actif',
    rate: 0.045, issueDate: '2026-04-08', maturity: '2027-04-07', basis: 'Exact/360', weeks: 52,
    priceSource: 'Adjudication BEAC 08/04/2026',
  },
  {
    id: 'OBL-CDL-2030', isin: 'CM0000EO3015', label: 'EO Ciments du Littoral 7,00 % 2025-2030', short: 'EO CDL 7,00 % 2030',
    type: 'OBL', issuer: 'Ciments du Littoral SA', country: 'Cameroun', market: 'BVMAC', price: 100.5, status: 'Actif',
    rate: 0.07, frequency: 1, issueDate: '2025-12-10', lastCoupon: '2025-12-10', nextCoupon: '2026-12-10',
    maturity: '2030-12-10', basis: 'Exact/365', amortization: 'Constant avec différé', priceSource: 'Cotation BVMAC 05/10/2026',
  },
  {
    id: 'ACT-PDL', isin: 'CM0000PDL013', label: 'Palmeraies du Littoral (PDL)', short: 'PDL',
    type: 'ACT', issuer: 'Palmeraies du Littoral SA', country: 'Cameroun', market: 'BVMAC', price: 44_800, status: 'Actif',
    priceSource: 'Cotation BVMAC 05/10/2026',
  },
  {
    id: 'ACT-CDS', isin: 'CM0000CDS010', label: 'Ciments de la Sanaga (CDS)', short: 'CDS',
    type: 'ACT', issuer: 'Ciments de la Sanaga SA', country: 'Cameroun', market: 'BVMAC', price: 19_750, status: 'Actif',
    priceSource: 'Cotation BVMAC 05/10/2026',
  },
  {
    id: 'OPCVM-BKT', isin: 'CM000FCPBKT1', label: 'FCP Beko Trésor', short: 'FCP Beko Trésor',
    type: 'OPCVM', issuer: 'BEKO Capital Advisory', country: 'Cameroun', market: 'BVMAC', price: 11_245, status: 'Actif',
    priceSource: 'VL du 05/10/2026',
  },
  {
    id: 'BTA-CM-13S', isin: 'CM0000B13015', label: 'BTA Cameroun 13 semaines · éch. 02/07/2026', short: 'BTA CM 13 sem.',
    type: 'BTA', issuer: 'État du Cameroun', country: 'Cameroun', market: 'BEAC', price: 100, status: 'Échu',
    rate: 0.0375, issueDate: '2026-04-02', maturity: '2026-07-02', basis: 'Exact/360', weeks: 13,
    priceSource: 'Remboursé',
  },
];

export type Segment = 'Retail' | 'Institutionnel';
export type KycStatus = 'Validé' | 'Incomplet' | 'Expire bientôt' | 'Expiré';

export interface Client {
  id: string;
  kind: 'PP' | 'PM';
  name: string;
  segment: Segment;
  category: string;
  city: string;
  kyc: KycStatus;
  idDoc: string;
  idExpiry: string;
  risk: 'Faible' | 'Moyen' | 'Élevé';
  pep: boolean;
  advisor: string;
  since: string;
  phone: string;
  email: string;
  taxResidence: string;
  extra: Record<string, string>;
}

export const CLIENTS: Client[] = [
  {
    id: 'C001', kind: 'PP', name: 'Mme NGO BASSONG Hélène', segment: 'Retail', category: 'Client', city: 'Douala',
    kyc: 'Validé', idDoc: 'CNI 113 482 907', idExpiry: '2028-02-11', risk: 'Faible', pep: false, advisor: 'Marie Atangana',
    since: '2022-06-14', phone: '+237 699 41 22 78', email: 'h.ngobassong@email.cm', taxResidence: 'Cameroun',
    extra: { Profession: 'Pharmacienne', 'Source des fonds': 'Revenus professionnels', 'Profil investisseur': 'Prudent · horizon 5 ans' },
  },
  {
    id: 'C002', kind: 'PP', name: 'M. KAMGA Jean-Pierre', segment: 'Retail', category: 'Client', city: 'Yaoundé',
    kyc: 'Expire bientôt', idDoc: 'Passeport AA0 912 334', idExpiry: '2026-10-21', risk: 'Moyen', pep: false, advisor: 'Jean Essomba',
    since: '2023-01-09', phone: '+237 677 10 45 90', email: 'jp.kamga@email.cm', taxResidence: 'Cameroun',
    extra: { Profession: 'Commerçant import-export', 'Source des fonds': 'Bénéfices commerciaux', 'Profil investisseur': 'Équilibré · horizon 3 ans' },
  },
  {
    id: 'C003', kind: 'PM', name: 'Caisse de Prévoyance des Agents (CPA)', segment: 'Institutionnel', category: 'Client', city: 'Yaoundé',
    kyc: 'Validé', idDoc: 'RCCM RC/YAO/2009/B/1187', idExpiry: '2027-06-30', risk: 'Faible', pep: false, advisor: 'Marie Atangana',
    since: '2021-09-01', phone: '+237 222 23 19 00', email: 'tresorerie@cpa-cm.org', taxResidence: 'Cameroun',
    extra: { 'Forme juridique': 'Établissement public', 'N° contribuable': 'M090912345678K', 'Signataires': '2 signatures conjointes > 500 M XAF' },
  },
  {
    id: 'C004', kind: 'PM', name: 'Assurances Mutuelles du Golfe SA', segment: 'Institutionnel', category: 'Client', city: 'Douala',
    kyc: 'Validé', idDoc: 'RCCM RC/DLA/2004/B/0532', idExpiry: '2027-03-31', risk: 'Faible', pep: false, advisor: 'Jean Essomba',
    since: '2021-11-22', phone: '+237 233 42 87 10', email: 'placements@amg-assur.cm', taxResidence: 'Cameroun',
    extra: { 'Forme juridique': 'Société anonyme', 'N° contribuable': 'M040412398765P', 'Bénéficiaires effectifs': '3 identifiés' },
  },
  {
    id: 'C005', kind: 'PM', name: 'Mutuelle des Enseignants du Centre', segment: 'Institutionnel', category: 'Client', city: 'Yaoundé',
    kyc: 'Validé', idDoc: 'Récépissé association n° 0112/RDA/J06', idExpiry: '2027-12-31', risk: 'Faible', pep: false, advisor: 'Marie Atangana',
    since: '2022-02-03', phone: '+237 222 20 55 41', email: 'finance@mec-cm.org', taxResidence: 'Cameroun',
    extra: { 'Forme juridique': 'Mutuelle', 'Signataires': 'Président + Trésorier' },
  },
  {
    id: 'C006', kind: 'PP', name: 'M. ABENA ONDOUA Patrice', segment: 'Retail', category: 'Client', city: 'Yaoundé',
    kyc: 'Validé', idDoc: 'CNI 109 773 215', idExpiry: '2029-05-02', risk: 'Élevé', pep: true, advisor: 'Jean Essomba',
    since: '2024-04-18', phone: '+237 690 88 12 03', email: 'p.abena@email.cm', taxResidence: 'Cameroun',
    extra: { Profession: 'Ancien directeur général (secteur public)', 'Source des fonds': 'Patrimoine et pensions', 'Revue PPE': 'Annuelle · prochaine 18/04/2027' },
  },
  {
    id: 'C007', kind: 'PM', name: 'Société Agro-Industrielle du Moungo SA', segment: 'Institutionnel', category: 'Client', city: 'Nkongsamba',
    kyc: 'Validé', idDoc: 'RCCM RC/NKS/2011/B/0041', idExpiry: '2027-01-15', risk: 'Moyen', pep: false, advisor: 'Marie Atangana',
    since: '2023-07-11', phone: '+237 233 49 30 12', email: 'daf@saim-cm.com', taxResidence: 'Cameroun',
    extra: { 'Forme juridique': 'Société anonyme', 'N° contribuable': 'M071112309876Q' },
  },
  {
    id: 'C008', kind: 'PP', name: 'Mlle FOTSO Laure (mineure)', segment: 'Retail', category: 'Client', city: 'Bafoussam',
    kyc: 'Incomplet', idDoc: 'Acte de naissance n° 2011/0457', idExpiry: '2099-12-31', risk: 'Faible', pep: false, advisor: 'Jean Essomba',
    since: '2026-10-02', phone: '+237 675 33 90 18', email: 'famille.fotso@email.cm', taxResidence: 'Cameroun',
    extra: { 'Représentant légal': 'M. FOTSO Bernard (père)', 'Pièce manquante': 'CNI du représentant légal' },
  },
];

export interface Position {
  instrumentId: string;
  /** Debt: nominal in XAF. Shares / funds: number of units. */
  qty: number;
  blocked: number;
  /** Debt: % of nominal. Shares / funds: XAF per unit. */
  cmp: number;
}

export interface Account {
  id: string;
  clientId: string;
  label: string;
  type: 'Individuel' | 'Joint' | 'Mineur' | 'Institutionnel' | 'Compte propre';
  status: 'Actif' | 'Bloqué' | 'En attente KYC';
  opened: string;
  cash: number;
  bank: string;
  positions: Position[];
}

export const HOUSE_ACCOUNT_ID = 'CP-BEKO-01';

export const ACCOUNTS: Account[] = [
  {
    id: 'CT-0001-01', clientId: 'C001', label: 'Compte-titres principal', type: 'Individuel', status: 'Actif', opened: '2022-06-14',
    cash: 17_850_000, bank: 'Afriland First Bank · CM21 10005 00001 0432187651 23',
    positions: [
      { instrumentId: 'OTA-CM-2031', qty: 20_000_000, blocked: 0, cmp: 98.0 },
      { instrumentId: 'BTA-CM-26S', qty: 10_000_000, blocked: 0, cmp: 98.98 },
      { instrumentId: 'ACT-CDS', qty: 150, blocked: 0, cmp: 18_200 },
      { instrumentId: 'OPCVM-BKT', qty: 400, blocked: 0, cmp: 10_950 },
    ],
  },
  {
    id: 'CT-0002-01', clientId: 'C002', label: 'Compte-titres', type: 'Individuel', status: 'Actif', opened: '2023-01-09',
    cash: 2_140_000, bank: 'SGBC · CM21 10003 00100 0512907744 61',
    positions: [
      { instrumentId: 'OTA-CG-2027', qty: 50_000_000, blocked: 20_000_000, cmp: 97.0 },
      { instrumentId: 'ACT-PDL', qty: 300, blocked: 0, cmp: 41_000 },
    ],
  },
  {
    id: 'CT-0003-01', clientId: 'C003', label: 'Portefeuille réserves techniques', type: 'Institutionnel', status: 'Actif', opened: '2021-09-01',
    cash: 412_350_000, bank: 'BICEC · CM21 10001 06800 0031100458 07',
    positions: [
      { instrumentId: 'OTA-CM-2031', qty: 5_500_000_000, blocked: 0, cmp: 97.95 },
      { instrumentId: 'OTA-CM-2029', qty: 2_500_000_000, blocked: 0, cmp: 99.1 },
      { instrumentId: 'BTA-CM-52S', qty: 1_500_000_000, blocked: 0, cmp: 97.7 },
      { instrumentId: 'OTA-GA-2028', qty: 1_000_000_000, blocked: 0, cmp: 97.2 },
    ],
  },
  {
    id: 'CT-0004-01', clientId: 'C004', label: 'Placements réglementés', type: 'Institutionnel', status: 'Actif', opened: '2021-11-22',
    cash: 186_900_000, bank: 'Société Commerciale de Banque · CM21 10002 00015 0098273410 55',
    positions: [
      { instrumentId: 'OTA-CM-2029', qty: 2_000_000_000, blocked: 0, cmp: 99.0 },
      { instrumentId: 'OTA-CG-2027', qty: 1_200_000_000, blocked: 0, cmp: 96.5 },
      { instrumentId: 'OBL-CDL-2030', qty: 1_500_000_000, blocked: 0, cmp: 100.0 },
      { instrumentId: 'ACT-PDL', qty: 12_000, blocked: 0, cmp: 42_500 },
      { instrumentId: 'BTA-CM-26S', qty: 1_000_000_000, blocked: 0, cmp: 98.9 },
    ],
  },
  {
    id: 'CT-0005-01', clientId: 'C005', label: 'Fonds mutualiste', type: 'Institutionnel', status: 'Actif', opened: '2022-02-03',
    cash: 95_400_000, bank: 'Afriland First Bank · CM21 10005 00002 0761234098 44',
    positions: [
      { instrumentId: 'OTA-CM-2031', qty: 2_000_000_000, blocked: 0, cmp: 98.1 },
      { instrumentId: 'OTA-GA-2028', qty: 800_000_000, blocked: 0, cmp: 97.4 },
      { instrumentId: 'BTA-CM-52S', qty: 900_000_000, blocked: 0, cmp: 97.8 },
      { instrumentId: 'OPCVM-BKT', qty: 20_000, blocked: 0, cmp: 10_800 },
    ],
  },
  {
    id: 'CT-0006-01', clientId: 'C006', label: 'Compte-titres', type: 'Individuel', status: 'Actif', opened: '2024-04-18',
    cash: 48_300_000, bank: 'Ecobank · CM21 10029 00001 0140098723 18',
    positions: [
      { instrumentId: 'OTA-CM-2029', qty: 300_000_000, blocked: 0, cmp: 99.2 },
      { instrumentId: 'OBL-CDL-2030', qty: 200_000_000, blocked: 0, cmp: 100.0 },
    ],
  },
  {
    id: 'CT-0007-01', clientId: 'C007', label: 'Trésorerie excédentaire', type: 'Institutionnel', status: 'Actif', opened: '2023-07-11',
    cash: -5_640_800, bank: 'BICEC · CM21 10001 06810 0034401987 92',
    positions: [
      { instrumentId: 'OTA-CM-2031', qty: 400_000_000, blocked: 100_000_000, cmp: 98.0 },
      { instrumentId: 'BTA-CM-26S', qty: 250_000_000, blocked: 0, cmp: 98.9 },
    ],
  },
  {
    id: 'CT-0008-01', clientId: 'C008', label: 'Compte mineur', type: 'Mineur', status: 'En attente KYC', opened: '2026-10-02',
    cash: 0, bank: '—',
    positions: [],
  },
  {
    id: HOUSE_ACCOUNT_ID, clientId: 'BEKO', label: 'Compte propre BEKO Capital Advisory', type: 'Compte propre', status: 'Actif', opened: '2021-03-01',
    cash: 350_000_000, bank: 'BICEC · compte de fonds propres',
    positions: [{ instrumentId: 'BTA-CM-52S', qty: 500_000_000, blocked: 0, cmp: 97.75 }],
  },
];

export type Role = 'BO' | 'MO' | 'RCCI';

export interface User {
  id: string;
  name: string;
  initials: string;
  role: Role;
  roleLabel: string;
}

export const USERS: User[] = [
  { id: 'u1', name: 'Marie Atangana', initials: 'MA', role: 'BO', roleLabel: 'Back office · Conservation' },
  { id: 'u2', name: 'Jean Essomba', initials: 'JE', role: 'BO', roleLabel: 'Back office · Conservation' },
  { id: 'u3', name: 'Paul Mbarga', initials: 'PM', role: 'MO', roleLabel: 'Middle office · Contrôle' },
  { id: 'u4', name: 'Esther Njoya', initials: 'EN', role: 'RCCI', roleLabel: 'Conformité · RCCI' },
];

export type OpType = 'SOUSCRIPTION' | 'VENTE' | 'VERSEMENT' | 'RETRAIT' | 'RACHAT_OPCVM' | 'FRAIS';
export type OpStatus = 'DEMANDE_CLIENT' | 'SAISIE' | 'VALIDEE_N1' | 'COMPTABILISEE' | 'REJETEE';

export interface HistoryEntry {
  at: string;
  who: string;
  action: string;
}

export interface Operation {
  id: string;
  type: OpType;
  accountId: string;
  instrumentId?: string;
  qty?: number;
  price?: number;
  accrued?: number;
  commissionHT?: number;
  tva?: number;
  /** Absolute cash impact in XAF. */
  amount: number;
  tradeDate: string;
  valueDate: string;
  status: OpStatus;
  origin: 'INTRANET' | 'EXTRANET';
  createdBy: string;
  n1By?: string;
  n2By?: string;
  rejectReason?: string;
  comment?: string;
  history: HistoryEntry[];
}

export const OP_LABEL: Record<OpType, string> = {
  SOUSCRIPTION: 'Souscription / achat',
  VENTE: 'Vente / cession',
  VERSEMENT: 'Versement client',
  RETRAIT: 'Retrait / virement client',
  RACHAT_OPCVM: 'Rachat de parts OPCVM',
  FRAIS: 'Prélèvement de frais',
};

export const STATUS_LABEL: Record<OpStatus, string> = {
  DEMANDE_CLIENT: 'Demande client',
  SAISIE: 'Saisie · attente N1',
  VALIDEE_N1: 'Validée N1 · attente N2',
  COMPTABILISEE: 'Validée N2 · comptabilisée',
  REJETEE: 'Rejetée',
};

export const SEED_OPERATIONS: Operation[] = [
  {
    id: 'OP-2026-001842', type: 'SOUSCRIPTION', accountId: 'CT-0001-01', instrumentId: 'OTA-CM-2031',
    qty: 10_000_000, price: 98.0, accrued: 368_630, commissionHT: 49_000, tva: 9_433, amount: 10_227_063,
    tradeDate: '2026-10-06', valueDate: '2026-10-08', status: 'SAISIE', origin: 'INTRANET', createdBy: 'u1',
    history: [{ at: '06/10/2026 09:12', who: 'Marie Atangana', action: 'Saisie de l’opération' }],
  },
  {
    id: 'OP-2026-001839', type: 'RETRAIT', accountId: 'CT-0002-01', amount: 1_500_000,
    tradeDate: '2026-10-05', valueDate: '2026-10-06', status: 'VALIDEE_N1', origin: 'INTRANET', createdBy: 'u2', n1By: 'u1',
    comment: 'Ordre de virement signé, reçu le 05/10/2026',
    history: [
      { at: '05/10/2026 15:41', who: 'Jean Essomba', action: 'Saisie de l’opération' },
      { at: '05/10/2026 16:05', who: 'Marie Atangana', action: 'Validation N1' },
    ],
  },
  {
    id: 'OP-2026-001844', type: 'RACHAT_OPCVM', accountId: 'CT-0001-01', instrumentId: 'OPCVM-BKT', qty: 100, price: 11_245,
    amount: 1_124_500, tradeDate: '2026-10-06', valueDate: '2026-10-07', status: 'DEMANDE_CLIENT', origin: 'EXTRANET', createdBy: 'CLIENT',
    history: [{ at: '06/10/2026 08:47', who: 'Mme NGO BASSONG (extranet)', action: 'Demande de rachat · authentifiée 2FA' }],
  },
  {
    id: 'OP-2026-001845', type: 'SOUSCRIPTION', accountId: 'CT-0007-01', instrumentId: 'BTA-CM-52S',
    qty: 200_000_000, price: 97.8, accrued: 0, commissionHT: 978_000, tva: 188_265, amount: 196_766_265,
    tradeDate: '2026-10-06', valueDate: '2026-10-08', status: 'SAISIE', origin: 'INTRANET', createdBy: 'u2',
    comment: 'Saisie sous réserve · demande de dérogation transmise à la direction',
    history: [
      { at: '06/10/2026 10:03', who: 'Jean Essomba', action: 'Saisie de l’opération' },
      { at: '06/10/2026 10:04', who: 'Système', action: 'Contrôle bloquant : provision espèces insuffisante' },
    ],
  },
  {
    id: 'OP-2026-001830', type: 'VERSEMENT', accountId: 'CT-0001-01', amount: 5_000_000,
    tradeDate: '2026-09-28', valueDate: '2026-09-28', status: 'COMPTABILISEE', origin: 'INTRANET', createdBy: 'u1', n1By: 'u2', n2By: 'u3',
    comment: 'Avis de crédit Afriland n° 88213',
    history: [
      { at: '28/09/2026 09:02', who: 'Marie Atangana', action: 'Saisie de l’opération' },
      { at: '28/09/2026 09:30', who: 'Jean Essomba', action: 'Validation N1' },
      { at: '28/09/2026 11:14', who: 'Paul Mbarga', action: 'Validation N2 · comptabilisation' },
    ],
  },
  {
    id: 'OP-2026-001812', type: 'SOUSCRIPTION', accountId: 'CT-0001-01', instrumentId: 'BTA-CM-26S',
    qty: 10_000_000, price: 98.98, accrued: 0, commissionHT: 49_490, tva: 9_527, amount: 9_957_017,
    tradeDate: '2026-07-01', valueDate: '2026-07-01', status: 'COMPTABILISEE', origin: 'INTRANET', createdBy: 'u1', n1By: 'u2', n2By: 'u3',
    history: [
      { at: '01/07/2026 08:55', who: 'Marie Atangana', action: 'Saisie de l’opération' },
      { at: '01/07/2026 09:20', who: 'Jean Essomba', action: 'Validation N1' },
      { at: '01/07/2026 10:02', who: 'Paul Mbarga', action: 'Validation N2 · comptabilisation' },
    ],
  },
  {
    id: 'OP-2026-001790', type: 'RETRAIT', accountId: 'CT-0006-01', amount: 25_000_000,
    tradeDate: '2026-09-15', valueDate: '2026-09-16', status: 'REJETEE', origin: 'INTRANET', createdBy: 'u2', n1By: 'u1',
    rejectReason: 'Compte bancaire bénéficiaire différent du RIB enregistré. Nouveau RIB à valider en double contrôle.',
    history: [
      { at: '15/09/2026 14:10', who: 'Jean Essomba', action: 'Saisie de l’opération' },
      { at: '15/09/2026 14:32', who: 'Marie Atangana', action: 'Validation N1' },
      { at: '15/09/2026 16:48', who: 'Paul Mbarga', action: 'Rejet N2' },
    ],
  },
];

export interface StaticMovement {
  date: string;
  accountId: string;
  label: string;
  cash: number;
}

export const PAST_MOVEMENTS: StaticMovement[] = [
  { date: '2026-03-15', accountId: 'CT-0001-01', label: 'Coupon OTA CM 6,50 % 2031 · net IRCM 16,5 %', cash: 0 },
  { date: '2026-07-02', accountId: 'CT-0001-01', label: 'Remboursement BTA CM 13 sem.', cash: 10_000_000 },
  { date: '2026-06-30', accountId: 'CT-0001-01', label: 'Droits de garde T2 2026 (TTC)', cash: -35_775 },
  { date: '2026-05-20', accountId: 'CT-0003-01', label: 'Coupon OTA CM 5,75 % 2029 · net IRCM', cash: 60_016_000 },
];

export interface Break {
  id: string;
  kind: 'Titres' | 'Espèces';
  counterpart: string;
  label: string;
  diff: string;
  since: string;
}

export const BREAKS: Break[] = [
  { id: 'SUS-0412', kind: 'Titres', counterpart: 'Dépositaire central', label: 'OTA GA 6,25 % 2028 · CT-0005-01', diff: '−20 000 000 nominal', since: '2026-10-02' },
  { id: 'SUS-0415', kind: 'Espèces', counterpart: 'BICEC', label: 'Virement non identifié', diff: '+3 250 000 XAF', since: '2026-10-05' },
];

export const DOCUMENTS = [
  { id: 'D1', date: '2026-10-01', label: 'Relevé de portefeuille · septembre 2026', type: 'Relevé' },
  { id: 'D2', date: '2026-09-28', label: 'Avis de crédit · versement 5 000 000 XAF', type: 'Avis' },
  { id: 'D3', date: '2026-07-01', label: 'Avis d’opéré · souscription BTA CM 26 sem.', type: 'Avis d’opéré' },
  { id: 'D4', date: '2026-06-30', label: 'Facture droits de garde · T2 2026', type: 'Facture' },
  { id: 'D5', date: '2026-03-16', label: 'Avis de coupon · OTA CM 6,50 % 2031', type: 'Avis de coupon' },
  { id: 'D6', date: '2026-02-15', label: 'Imprimé fiscal unique (IFU) · 2025', type: 'IFU' },
];
