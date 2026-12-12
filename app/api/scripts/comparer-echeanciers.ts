/**
 * Compare les tableaux d'amortissement repris d'Atlantis à ceux que génère l'application (RGM-083), obligation par
 * obligation : dates, intérêts et capital à 1 franc près, titres amortis. Lecture seule.
 *   npm run comparer-echeanciers -w app/api
 */
import { chargerConfig } from '../src/config.js';
import { ouvrirPool, requete } from '../src/db.js';
import { calculerEcheancier } from '../src/referentiel/amortissement.js';

const pool = await ouvrirPool(chargerConfig());
const t = await requete(pool).query(`
  SELECT t.id, t.code, o.mode_amortissement m, o.periodicite p, o.base_generation_tableau b, o.base_calcul_interets bc,
         o.type_differe td, o.repartition_amortissement ra, o.nombre_periodes np, o.nombre_differes nd,
         o.taux_brut tb, CONVERT(CHAR(10), o.date_jouissance, 23) dj, CONVERT(CHAR(10), o.date_echeance, 23) de, o.montant_emis me, t.valeur_nominale vn, o.type_coupon tc
  FROM referentiel.titre t JOIN referentiel.titre_obligataire o ON o.id_titre = t.id
  WHERE EXISTS (SELECT 1 FROM referentiel.titre_tableau_amortissement x WHERE x.id_titre = t.id)`);
const e = await requete(pool).query(`
  SELECT x.id_titre, e.numero, CONVERT(CHAR(10), e.date_echeance, 23) d, e.interets i, e.capital_rembourse cr, e.titres_amortis ta
  FROM referentiel.titre_tableau_amortissement x JOIN referentiel.titre_echeancier e ON e.id_tableau_amortissement = x.id ORDER BY e.numero`);
const parTitre = new Map<number, typeof e.recordset>();
for (const l of e.recordset) parTitre.set(l.id_titre, [...(parTitre.get(l.id_titre) ?? []), l]);

const bilan: Record<string, { ok: number; ko: string[] }> = {};
for (const x of t.recordset) {
  const cle = `${x.m} ${x.p} ${x.b}`;
  const b = (bilan[cle] ??= { ok: 0, ko: [] });
  const atl = parTitre.get(x.id)!;
  let gen;
  try {
    gen = calculerEcheancier({
      modeAmortissement: x.m, periodicite: x.p, baseCalcul: x.bc, nombrePeriodes: x.np, nombreDifferes: x.nd,
      typeDiffere: x.td, repartition: x.ra ?? 'NOMINAL',
      tauxBrut: Number(x.tb), dateJouissance: x.dj, montantEmis: Number(x.me), valeurNominale: Number(x.vn), typeCoupon: x.tc,
    });
  } catch (err) {
    b.ko.push(`${x.code}: ${(err as Error).message} ${JSON.stringify((err as { details?: unknown }).details ?? '')}`);
    continue;
  }
  const ecarts: string[] = [];
  if (gen.length !== atl.length) ecarts.push(`${gen.length} vs ${atl.length} échéances`);
  for (let k = 0; k < Math.min(gen.length, atl.length); k++) {
    const g = gen[k]!, a = atl[k]!;
    if (g.dateEcheance !== a.d) ecarts.push(`#${k + 1} date ${g.dateEcheance}≠${a.d}`);
    if (Math.abs(g.interets - Number(a.i)) > 1) ecarts.push(`#${k + 1} int ${g.interets}≠${Number(a.i)}`);
    if (Math.abs(g.capitalRembourse - Number(a.cr)) > 1) ecarts.push(`#${k + 1} cap ${g.capitalRembourse}≠${Number(a.cr)}`);
    if (Math.abs(g.titresAmortis - Number(a.ta)) > 0) ecarts.push(`#${k + 1} tit ${g.titresAmortis}≠${Number(a.ta)}`);
  }
  if (gen.at(-1)?.dateEcheance !== x.de) ecarts.push(`fin ${gen.at(-1)?.dateEcheance}≠échéance ${x.de}`);
  if (ecarts.length) b.ko.push(`${x.code}: ${ecarts.slice(0, 4).join(' ; ')}${ecarts.length > 4 ? ` (+${ecarts.length - 4})` : ''}`);
  else b.ok++;
}
let ok = 0, n = 0;
for (const [cle, b] of Object.entries(bilan).sort()) {
  ok += b.ok; n += b.ok + b.ko.length;
  console.log(`${cle}: ${b.ok}/${b.ok + b.ko.length}`);
  for (const k of b.ko) console.log(`   ${k}`);
}
console.log(`TOTAL ${ok}/${n}`);
await pool.close();
