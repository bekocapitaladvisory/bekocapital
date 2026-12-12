/**
 * Recette bout en bout vague D via l'API en cours d'exécution (auth + cookies comme le navigateur).
 * Usage : API démarrée, séance ouverte, comptes beko.recette.bo / beko.recette.mo actifs.
 *
 *   npx tsx --env-file=.env scripts/recette-e2e-vague-d.mts
 *
 * Les scénarios créent des données réelles en base (préfixe E2E dans les libellés / noms de fichiers).
 */
const BASE = process.env.E2E_BASE_URL ?? 'http://127.0.0.1:3000';
const BO_LOGIN = process.env.E2E_BO_LOGIN ?? 'beko.recette.bo';
const BO_MDP = process.env.E2E_BO_MDP ?? 'Recette-BO-2026!zq';
const MO_LOGIN = process.env.E2E_MO_LOGIN ?? 'beko.recette.mo';
const MO_MDP = process.env.E2E_MO_MDP ?? process.env.E2E_MO_MDP_PROV ?? 'Recette-MO-E2E-2026!zq';
const MO_MDP_PROV = process.env.E2E_MO_MDP_PROV;

const COOKIE = 'beko_session';

type Json = Record<string, unknown>;

class Client {
  jar = new Map<string, string>();
  label: string;

  constructor(label: string) {
    this.label = label;
  }

  private absorb(res: Response) {
    for (const c of res.headers.getSetCookie?.() ?? []) {
      const [pair] = c.split(';');
      const eq = pair.indexOf('=');
      if (eq > 0) this.jar.set(pair.slice(0, eq).trim(), pair.slice(eq + 1));
    }
  }

  cookieHeader() {
    return [...this.jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
  }

  async req(method: string, path: string, body?: unknown): Promise<{ status: number; json: Json }> {
    const headers: Record<string, string> = { Accept: 'application/json' };
    const c = this.cookieHeader();
    if (c) headers.Cookie = c;
    let payload: string | undefined;
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      payload = JSON.stringify(body);
    }
    const res = await fetch(`${BASE}${path}`, { method, headers, body: payload });
    this.absorb(res);
    let json: Json = {};
    const t = await res.text();
    if (t) {
      try {
        json = JSON.parse(t) as Json;
      } catch {
        json = { brut: t };
      }
    }
    return { status: res.status, json };
  }

  async login(login: string, motDePasse: string) {
    const r = await this.req('POST', '/api/auth/connexion', { login, motDePasse });
    if (r.status !== 200) throw new Error(`${this.label} connexion ${r.status} : ${JSON.stringify(r.json)}`);
    if (r.json.doitChangerMotDePasse && MO_MDP_PROV) {
      const c = await this.req('POST', '/api/auth/changement-mot-de-passe', { ancien: MO_MDP_PROV, nouveau: MO_MDP });
      if (c.status !== 200) throw new Error(`${this.label} changement mot de passe ${c.status}`);
    }
    return r.json;
  }
}

function ok(cond: boolean, msg: string) {
  if (!cond) throw new Error(msg);
}

function step(n: number, titre: string) {
  console.log(`\n── ${n}. ${titre}`);
}

async function main() {
  const ts = Date.now();
  const bo = new Client('BO');
  const mo = new Client('MO');

  step(1, 'Connexion back office et middle office');
  await bo.login(BO_LOGIN, BO_MDP);
  if (MO_MDP_PROV) await mo.login(MO_LOGIN, MO_MDP_PROV);
  else await mo.login(MO_LOGIN, MO_MDP);
  console.log('   OK');

  step(2, 'Séance ouverte');
  const seance = await bo.req('GET', '/api/seances/courante');
  ok(seance.status === 200, `seance ${seance.status}`);
  const ouverte = seance.json.ouverte as { id: number; dateSeance: string } | null;
  ok(Boolean(ouverte?.id), 'Aucune séance ouverte : ouvrez une séance avant la recette E2E (RGM-015).');
  const dateSeance = ouverte!.dateSeance;
  console.log(`   Séance du ${dateSeance} (id ${ouverte!.id})`);

  step(3, 'Lecture — compteurs et formats vague D');
  const lectures = [
    '/api/souscriptions/compteurs',
    '/api/transferts/compteurs',
    '/api/negociations/dossiers/compteurs',
    '/api/negociations/compteurs?marche=GRE_A_GRE',
    '/api/nantissements/compteurs',
    '/api/successions/compteurs',
    '/api/imports/cours/format',
    '/api/imports/especes/format',
    '/api/rapprochements/format',
  ];
  for (const p of lectures) {
    const r = await bo.req('GET', p);
    ok(r.status === 200, `${p} → ${r.status}`);
  }
  console.log(`   ${lectures.length} endpoints OK`);

  step(4, 'Marché primaire : ouverture, ligne, validation MO');
  const titres = await bo.req('GET', '/api/souscriptions/titres');
  ok(titres.status === 200, 'titres');
  const listeTitres = (Array.isArray(titres.json) ? titres.json : []) as { id: number; code: string; ouverte?: string | null }[];
  let idTitre: number;
  let codeTitre: string;
  const libre = listeTitres.find((t) => !t.ouverte);
  if (libre) {
    idTitre = libre.id;
    codeTitre = libre.code;
  } else if (listeTitres.length) {
    idTitre = listeTitres[0]!.id;
    codeTitre = listeTitres[0]!.code;
  } else {
    const t2 = await bo.req('GET', '/api/titres?type=ACT&page=1');
    const lignes = (t2.json.lignes ?? []) as { id: number; code: string }[];
    ok(lignes.length > 0, 'Aucun titre pour ouvrir une souscription');
    idTitre = lignes[0]!.id;
    codeTitre = lignes[0]!.code;
  }

  const ouv = await bo.req('POST', '/api/souscriptions', {
    idTitre,
    prixUnitaire: 10_000,
    dateValeur: dateSeance,
    libelle: `E2E souscription ${ts}`,
  });
  let sid = Number((ouv.json as Json).id ?? 0);
  if (ouv.status === 409) {
    console.log('   Souscription déjà ouverte sur ce titre — réutilisation');
    const s = await bo.req('GET', '/api/souscriptions?onglet=OUVERTE&page=1');
    const l = (s.json.lignes ?? []) as { id: number; idTitre: number; prixUnitaire: number }[];
    const hit =
      l.find((x) => x.idTitre === idTitre)
      ?? l.find((x) => x.prixUnitaire <= 50_000)
      ?? l[0];
    ok(hit?.id, 'Impossible de trouver une souscription ouverte');
    sid = hit!.id;
  } else {
    ok(ouv.status === 201, `ouverture ${ouv.status} ${JSON.stringify(ouv.json)}`);
    sid = Number((ouv.json as Json).id);
  }

  const comptes = await bo.req('GET', '/api/souscriptions/comptes?recherche=CCPP');
  ok(comptes.status === 200, 'comptes');
  const compteList = (Array.isArray(comptes.json) ? comptes.json : comptes.json.lignes ?? []) as {
    idCompteTitre: number; numero: string; provision?: number;
  }[];
  ok(compteList.length > 0, 'Aucun compte saisissable');
  const compte = [...compteList].sort((a, b) => (b.provision ?? 0) - (a.provision ?? 0))[0]!;
  /** En recette Atlantis les soldes sont souvent à 0 : on valide le circuit sans mouvement espèces. */
  const saisieLigne = {
    idCompteTitre: compte.idCompteTitre,
    quantite: 1,
    prix: null,
    tauxDecote: null,
    tauxSurcote: null,
    tauxPrecompte: null,
    tauxDecoteMarche: null,
    interetsCourus: null,
    sansFluxFinancier: true,
  };

  const est = await bo.req('POST', `/api/souscriptions/${sid}/estimation`, saisieLigne);
  ok(est.status === 200, `estimation ${est.status} ${JSON.stringify(est.json)}`);

  const ligne = await bo.req('POST', `/api/souscriptions/${sid}/lignes`, saisieLigne);
  ok(ligne.status === 201, `ligne ${ligne.status} ${JSON.stringify(ligne.json)}`);
  const idLigne = Number(ligne.json.id);
  console.log(`   Ligne ${ligne.json.numero ?? idLigne} sur ${compte.numero}`);

  const refus = await bo.req('POST', `/api/souscriptions/lignes/${idLigne}/valider`, {});
  ok(refus.status === 400 || refus.status === 403, 'L’auteur ne doit pas pouvoir valider sa ligne (ALR-011)');

  const val = await mo.req('POST', `/api/souscriptions/lignes/${idLigne}/valider`, {});
  ok(val.status === 200, `validation MO ${val.status} ${JSON.stringify(val.json)}`);
  const fiche = await bo.req('GET', `/api/souscriptions/lignes/${idLigne}`);
  const statutLigne = ((fiche.json as Json).ligne as Json | undefined)?.statut ?? (fiche.json as Json).statut;
  ok(fiche.status === 200 && statutLigne === 'VALIDEE', `Fiche ligne validée (statut ${String(statutLigne)})`);

  step(5, 'Import des cours FLX-007');
  const coursT = await bo.req('GET', '/api/titres?type=ACT&page=1');
  const ct = ((coursT.json.lignes ?? []) as { code: string; estCote?: boolean }[]).find((x) => x.estCote);
  ok(ct?.code, 'Titre coté introuvable');
  const contenuCours = `code_titre;cours_ouverture;cours_haut;cours_bas;cours_cloture\n${ct!.code};1000;1100;900;1050\n`;
  const impCours = await bo.req('POST', '/api/imports/cours', {
    nomFichier: `e2e-cours-${ts}.csv`,
    contenu: contenuCours,
  });
  ok(impCours.status === 200 || impCours.status === 201, `import cours ${impCours.status} ${JSON.stringify(impCours.json)}`);
  console.log(`   Lot ${(impCours.json as Json).reference} · ${(impCours.json as Json).acceptees} acceptée(s)`);

  step(6, 'Import mouvements espèces FLX-017');
  const impEsp = await bo.req('POST', '/api/imports/especes', {
    nomFichier: `e2e-especes-${ts}.csv`,
    contenu: `compte;type_mouvement;montant;mode_reglement;numero_piece;libelle\n${compte.numero};APL;25000;ESP;E2E-${ts};Apport recette E2E\n`,
  });
  ok(impEsp.status === 200 || impEsp.status === 201, `import espèces ${impEsp.status}`);
  console.log(`   Lot ${(impEsp.json as Json).reference} · en attente de validation guichet`);

  step(7, 'Transfert interne (si deux comptes avec titres)');
  const c1 = compte;
  const pos = await bo.req('GET', `/api/transferts/comptes/${c1.idCompteTitre}/positions`);
  const positions = (Array.isArray(pos.json) ? pos.json : []) as { idTitre: number; titre: string; quantite: number }[];
  const c2 = compteList.find((c) => c.idCompteTitre !== c1.idCompteTitre);
  if (positions.length > 0 && c2 && positions[0]!.quantite >= 2) {
    const tr = await bo.req('POST', '/api/transferts', {
      type: 'INTERNE',
      libelle: `E2E transfert interne ${ts}`,
      reference: null,
      idCompteSource: c1.idCompteTitre,
      idCompteDestination: c2.idCompteTitre,
      idSocieteExterne: null,
      lignes: [{ idTitre: positions[0]!.idTitre, quantite: 1, cours: null, fraisSdb: 0, fraisDepositaire: 0, referenceDepositaire: null }],
    });
    ok(tr.status === 201, `transfert ${tr.status} ${JSON.stringify(tr.json)}`);
    const idTr = Number(tr.json.id);
    const valTr = await mo.req('POST', `/api/transferts/${idTr}/valider`, {});
    if (valTr.status === 200) console.log(`   Transfert ${tr.json.numero ?? idTr} validé`);
    else console.log(`   Transfert saisi id ${idTr} (validation : ${valTr.status})`);
  } else {
    console.log('   Ignoré : pas assez de titres sur deux comptes pour un transfert interne minimal');
  }

  console.log('\n✓ Recette E2E vague D terminée avec succès.');
  console.log(`  Ligne de souscription à contrôler dans l’intranet : /bourse/souscriptions?vue=lignes&fiche=${idLigne}`);
}

main().catch((e) => {
  console.error('\n✗ Recette E2E échouée :', e instanceof Error ? e.message : e);
  process.exit(1);
});