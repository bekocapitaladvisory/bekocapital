import { readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { requete, sql } from '../../src/db.js';
import * as doc from '../../src/documents/documents.js';
import { ErreurMetier } from '../../src/erreurs.js';
import type { Auteur } from '../../src/noyau/auteur.js';
import type { Lecteur } from '../../src/portefeuille/visibilite.js';
import { baseDisponible, dansTransactionAnnulee, fermerPool, poolEssai } from './base.js';
import { depotEssai, FICHIERS, idTypeDocument, joindre } from './pieces.js';

async function porteur(tx: sql.Transaction, profil: string): Promise<Auteur> {
  const login = `essai.${profil.toLowerCase()}.doc`;
  const r = await requete(tx).input('login', sql.NVarChar(128), login).input('p', sql.NVarChar(32), profil).query(`
    DELETE FROM securite.utilisateur_profil WHERE id_utilisateur IN (SELECT id FROM securite.utilisateur WHERE login = @login);
    DELETE FROM securite.utilisateur WHERE login = @login;
    DECLARE @ins TABLE (id BIGINT);
    INSERT INTO securite.utilisateur (login, nom, cree_par) OUTPUT INSERTED.id INTO @ins VALUES (@login, N'Essai', N'essai');
    INSERT INTO securite.utilisateur_profil (id_utilisateur, id_profil, date_debut, cree_par)
    SELECT i.id, p.id, CAST(GETDATE() AS DATE), N'essai' FROM @ins i CROSS JOIN securite.profil p WHERE p.code = @p;
    SELECT CAST(id AS INT) AS id FROM @ins`);
  return { id: Number(r.recordset[0]!.id), login };
}

const lecteurDe = (a: Auteur, voitSensibles = true): Lecteur => ({ idUtilisateur: a.id!, voitSensibles });

async function erreur(promesse: Promise<unknown>) {
  try {
    await promesse;
  } catch (e) {
    if (e instanceof ErreurMetier) return e.code;
    throw e;
  }
  return null;
}

/**
 * Message du trigger d'archivage pour une instruction sur un document posé dans la même transaction (variable @id),
 * retiré d'abord si demandé. Le trigger condamne la transaction : chaque refus a la sienne.
 */
async function refusTrigger(instruction: string, retire = false) {
  const tx = new sql.Transaction(await poolEssai());
  await tx.begin();
  try {
    await requete(tx).query(`
      DECLARE @ins TABLE (id BIGINT);
      INSERT INTO referentiel.document (type_entite, id_entite, nom_fichier, cree_par) OUTPUT INSERTED.id INTO @ins
      SELECT N'TIERS', MIN(id), N'essai.pdf', N'essai' FROM referentiel.tiers;
      DECLARE @id BIGINT = (SELECT id FROM @ins);
      ${retire ? `UPDATE referentiel.document SET retire_le = SYSUTCDATETIME(), retire_par = (SELECT MIN(id) FROM securite.utilisateur),
                    motif_retrait = N'Retrait pour l''essai du trigger' WHERE id = @id;` : ''}
      ${instruction};`);
    return null;
  } catch (e) {
    return (e as Error).message;
  } finally {
    await tx.rollback().catch(() => undefined);
  }
}

/** Un client personne physique actif, avec un compte titre ouvert. */
async function clientPP(tx: sql.Transaction) {
  const r = await requete(tx).query(`
    SELECT TOP 1 CAST(c.id AS INT) AS id, CAST(c.id_tiers AS INT) AS idTiers, CAST(ct.id AS INT) AS idCompte
    FROM referentiel.client c JOIN referentiel.tiers t ON t.id = c.id_tiers
    JOIN tenue.compte_titre ct ON ct.id_client = c.id AND ct.statut = N'OPERATIONNEL'
    WHERE t.type_tiers = N'PP' AND c.statut = N'ACTIF' AND ISNULL(ct.compte_sensible, 0) = 0
    ORDER BY c.id`);
  return r.recordset[0] as { id: number; idTiers: number; idCompte: number } | undefined;
}

describe.skipIf(!baseDisponible)('vague C — pièces jointes et dossier client', () => {
  const depot = depotEssai();
  afterAll(async () => {
    depot.vider();
    await fermerPool();
  });

  it('dépôt, liste, lecture vérifiée par empreinte, retrait motivé ; refus de format, de contenu et de taille', () =>
    dansTransactionAnnulee(async (tx) => {
      const bo = await porteur(tx, 'BACK_OFFICE');
      const l = lecteurDe(bo);
      const c = await clientPP(tx);
      if (!c) return;

      const { id } = await joindre(tx, bo, l, depot, 'COMPTE_TITRE', c.idCompte, 'DOC_3');
      const liste = await doc.listerDocuments(tx, l, 'COMPTE_TITRE', c.idCompte);
      expect(liste[0]).toMatchObject({ id, typeEntite: 'COMPTE_TITRE', idEntite: c.idCompte, nom: 'doc_3.pdf', typeMime: 'application/pdf',
        taille: FICHIERS.pdf.length, retireLe: null, atlantis: false });

      const f = await doc.lireFichier(tx, bo, l, depot, id);
      expect(f.contenu.equals(FICHIERS.pdf)).toBe(true);
      const audit = await requete(tx).input('id', sql.BigInt, id).query(`
        SELECT action FROM securite.evenement_audit WHERE entite = N'referentiel.document' AND id_entite = @id ORDER BY id`);
      expect(audit.recordset.map((a) => a.action)).toEqual(['DOCUMENT_DEPOSE', 'DOCUMENT_TELECHARGE']);

      // Fichier remplacé dans le dépôt : la lecture le détecte.
      const chemin = (await requete(tx).input('id', sql.BigInt, id).query(`SELECT chemin_fichier AS c FROM referentiel.document WHERE id = @id`)).recordset[0]!.c as string;
      writeFileSync(join(depot.racine, chemin), Buffer.from('%PDF-1.4 altéré'));
      expect(await erreur(doc.lireFichier(tx, bo, l, depot, id))).toBe('FICHIER_ALTERE');

      const meta = (nomFichier: string) => doc.metaDepot.parse({ typeEntite: 'CLIENT', idEntite: c.id, nomFichier });
      expect(await erreur(doc.deposer(tx, bo, l, depot, meta('virus.exe'), FICHIERS.pdf))).toBe('FORMAT_REFUSE');
      expect(await erreur(doc.deposer(tx, bo, l, depot, meta('faux.pdf'), FICHIERS.png))).toBe('FICHIER_INVALIDE');
      expect(await erreur(doc.deposer(tx, bo, l, depot, meta('vide.pdf'), Buffer.alloc(0)))).toBe('FICHIER_VIDE');
      expect(await erreur(doc.deposer(tx, bo, l, depot, meta('gros.pdf'), Buffer.concat([FICHIERS.pdf, Buffer.alloc(depot.tailleMax)]))))
        .toBe('FICHIER_TROP_GROS');
      expect(await erreur(doc.deposer(tx, bo, l, { ...depot }, { ...meta('a.pdf'), typeEntite: 'CLIENT', idEntite: 999_999_999 }, FICHIERS.pdf)))
        .toBe('ENTITE_INCONNUE');
      expect(await erreur(doc.deposer(tx, bo, l, depot, { ...meta('a.pdf'), dateDocument: '2026-05-01', dateFinValidite: '2026-01-01' }, FICHIERS.pdf)))
        .toBe('VALIDITE_INCOHERENTE');

      expect(await erreur(doc.retirer(tx, bo, l, id, 'court'))).toBe('MOTIF_REQUIS');
      await doc.retirer(tx, bo, l, id, 'Pièce déposée sur le mauvais compte.');
      expect(await erreur(doc.retirer(tx, bo, l, id, 'Pièce déposée sur le mauvais compte.'))).toBe('DOCUMENT_RETIRE');
      expect((await doc.listerDocuments(tx, l, 'COMPTE_TITRE', c.idCompte)).find((d) => d.id === id)).toMatchObject({
        motifRetrait: 'Pièce déposée sur le mauvais compte.', retirePar: 'Essai',
      });
    }));

  it('correction : nouvelle version liée à la précédente, retirée ; même fichier ou nouveau ; pièce d’un autre', () =>
    dansTransactionAnnulee(async (tx) => {
      const bo = await porteur(tx, 'BACK_OFFICE');
      const mo = await porteur(tx, 'MIDDLE_OFFICE');
      const c = await clientPP(tx);
      if (!c) return;
      const cni = await idTypeDocument(tx, 'DOC_1');
      const { id } = await joindre(tx, bo, lecteurDe(bo), depot, 'CLIENT', c.id, 'DOC_1', { dateFinValidite: '2020-06-30' });
      const corrige = (m: Record<string, unknown>) => doc.metaRemplacement.parse({ idTypeDocument: cni, dateFinValidite: '2031-06-30', ...m });

      expect(await erreur(doc.remplacer(tx, bo, lecteurDe(bo), depot, id, corrige({ motif: 'date' }), null, false))).toBe('MOTIF_REQUIS');
      expect(await erreur(doc.remplacer(tx, mo, lecteurDe(mo), depot, id, corrige({ motif: 'Date d’expiration mal saisie' }), null, false)))
        .toBe('REMPLACEMENT_INTERDIT');

      // Seules les informations changent : la nouvelle version reprend le fichier.
      const v2 = await doc.remplacer(tx, bo, lecteurDe(bo), depot, id, corrige({ motif: 'Date d’expiration mal saisie' }), null, false);
      const lignes = await doc.listerDocuments(tx, lecteurDe(bo), 'CLIENT', c.id);
      const ancien = lignes.find((d) => d.id === id)!;
      const nouveau = lignes.find((d) => d.id === v2.id)!;
      expect(ancien.motifRetrait).toBe('Remplacé par une version corrigée : Date d’expiration mal saisie');
      expect(nouveau).toMatchObject({ idPrecedent: id, dateFinValidite: '2031-06-30', nom: ancien.nom, taille: ancien.taille, retireLe: null });
      expect((await doc.lireFichier(tx, bo, lecteurDe(bo), depot, v2.id)).contenu.equals(FICHIERS.pdf)).toBe(true);
      expect((await doc.dossierClient(tx, lecteurDe(bo), c.id, true)).pieces.find((p) => p.idTypeDocument === cni))
        .toMatchObject({ etat: 'PRESENTE', idDocument: v2.id });

      // Mauvais fichier : la pièce d'un autre se remplace avec le droit de retrait.
      const v3 = await doc.remplacer(tx, mo, lecteurDe(mo), depot, v2.id,
        corrige({ nomFichier: 'cni-recto-verso.png', motif: 'Mauvais scan, recto seul' }), FICHIERS.png, true);
      expect((await doc.lireFichier(tx, mo, lecteurDe(mo), depot, v3.id)).contenu.equals(FICHIERS.png)).toBe(true);
      expect(await erreur(doc.remplacer(tx, bo, lecteurDe(bo), depot, v2.id, corrige({ motif: 'Encore une correction' }), null, true)))
        .toBe('DOCUMENT_RETIRE');
      const audit = await requete(tx).input('id', sql.BigInt, v3.id).query(`
        SELECT action FROM securite.evenement_audit WHERE entite = N'referentiel.document' AND id_entite = @id AND action = N'DOCUMENT_REMPLACE'`);
      expect(audit.recordset.length).toBe(1);
    }));

  it('un document ne se supprime ni ne se modifie, retiré ou non', async () => {
    expect(await refusTrigger(`DELETE FROM referentiel.document WHERE id = @id`)).toMatch(/ne se supprime pas/);
    expect(await refusTrigger(`UPDATE referentiel.document SET nom_fichier = N'autre.jpg' WHERE id = @id`)).toMatch(/ne se modifie pas/);
    expect(await refusTrigger(`UPDATE referentiel.document SET retire_le = NULL, retire_par = NULL, motif_retrait = NULL WHERE id = @id`, true))
      .toMatch(/ne se modifie pas/);
  });

  it('dossier client : pièces exigées, péremption, retrait ; visibilité des comptes sensibles', () =>
    dansTransactionAnnulee(async (tx) => {
      const bo = await porteur(tx, 'BACK_OFFICE');
      const l = lecteurDe(bo);
      const c = await clientPP(tx);
      if (!c) return;
      // Repartir d'un dossier sans pièce pour ce client.
      await requete(tx).input('c', sql.BigInt, c.id).input('t', sql.BigInt, c.idTiers).query(`
        UPDATE referentiel.document SET retire_le = SYSUTCDATETIME(), retire_par = (SELECT MIN(id) FROM securite.utilisateur),
               motif_retrait = N'Remise à zéro de l''essai', modifie_le = SYSUTCDATETIME(), modifie_par = N'essai'
        WHERE retire_le IS NULL AND ((type_entite = N'CLIENT' AND id_entite = @c) OR (type_entite = N'TIERS' AND id_entite = @t)
           OR (type_entite = N'COMPTE_TITRE' AND id_entite IN (SELECT id FROM tenue.compte_titre WHERE id_client = @c))
           OR (type_entite = N'DEMANDE_OUVERTURE' AND id_entite IN (SELECT id FROM tenue.demande_ouverture_compte WHERE id_client = @c)))`);

      let dossier = await doc.dossierClient(tx, l, c.id, true);
      expect(dossier.pieces.map((p) => p.etat)).toEqual(['MANQUANTE', 'MANQUANTE', 'MANQUANTE']);
      expect(dossier.manquants).toEqual(expect.arrayContaining(['Pièce manquante : CNI', 'Pièce manquante : Signature']));

      await joindre(tx, bo, l, depot, 'TIERS', c.idTiers, 'DOC_1', { dateFinValidite: '2020-01-31' });
      await joindre(tx, bo, l, depot, 'COMPTE_TITRE', c.idCompte, 'DOC_3', { format: 'png' });
      const photo = await joindre(tx, bo, l, depot, 'CLIENT', c.id, 'DOC_4', { format: 'jpg' });
      dossier = await doc.dossierClient(tx, l, c.id, true);
      expect(dossier.manquants).toContain('Pièce expirée : CNI (le 31/01/2020)');
      expect(dossier.manquants.filter((m) => m.startsWith('Pièce manquante'))).toEqual([]);
      expect(dossier.documents!.find((d) => d.typeDocument === 'Signature')?.rattachement).toMatch(/\w+/);

      await joindre(tx, bo, l, depot, 'CLIENT', c.id, 'DOC_1', { dateFinValidite: '2035-12-31' });
      await doc.retirer(tx, bo, l, photo.id, 'Photo floue, remplacée par une nouvelle.');
      dossier = await doc.dossierClient(tx, l, c.id, true);
      expect(dossier.pieces.find((p) => p.libelle === 'CNI')).toMatchObject({ etat: 'PRESENTE', finValidite: '2035-12-31' });
      expect(dossier.manquants).toContain("Pièce manquante : Photo d'identité");
      expect((await doc.dossierClient(tx, l, c.id, false)).documents).toBeNull();

      // Compte sensible : ses pièces, celles de son client et le dossier sont masqués à qui ne voit pas les comptes sensibles.
      await requete(tx).input('id', sql.BigInt, c.idCompte).query(`UPDATE tenue.compte_titre SET compte_sensible = 1 WHERE id = @id`);
      const restreint = lecteurDe(bo, false);
      expect(await erreur(doc.listerDocuments(tx, restreint, 'COMPTE_TITRE', c.idCompte))).toBe('ENTITE_INCONNUE');
      expect(await erreur(doc.listerDocuments(tx, restreint, 'TIERS', c.idTiers))).toBe('ENTITE_INCONNUE');
      expect(await erreur(doc.dossierClient(tx, restreint, c.id, true))).toBe('ENTITE_INCONNUE');
      expect(await erreur(doc.lireFichier(tx, bo, restreint, depot, photo.id))).toBe('ENTITE_INCONNUE');
    }));

  it('pièces exigées : ajout, doublon refusé, obligation levée puis rétablie', () =>
    dansTransactionAnnulee(async (tx) => {
      const adm = await porteur(tx, 'ADMIN_SYSTEME');
      const kyc = await idTypeDocument(tx, 'KYC_1');
      const { id } = await doc.ajouterExigence(tx, adm, doc.saisieExigence.parse({ idTypeDocument: kyc, typePersonne: 'PM' }));
      expect(await erreur(doc.ajouterExigence(tx, adm, doc.saisieExigence.parse({ idTypeDocument: kyc, typePersonne: 'PM' }))))
        .toBe('EXIGENCE_EXISTANTE');
      expect(await erreur(doc.ajouterExigence(tx, adm, doc.saisieExigence.parse({ idTypeDocument: kyc, typeCompte: 'INCONNU' }))))
        .toBe('VALEUR_INCONNUE');
      const pm = { typePersonne: 'PM' as const, typesCompte: ['PERSONNE_MORALE'], idClient: 0 };
      const libelle = (await doc.listerExigences(tx)).find((x) => x.id === id)!.typeDocument;
      expect((await doc.piecesExigees(tx, pm, '2026-01-01')).map((p) => p.libelle)).toContain(libelle);
      await doc.changerExigence(tx, adm, id, false);
      expect((await doc.piecesExigees(tx, pm, '2026-01-01')).map((p) => p.libelle)).not.toContain(libelle);
      expect(await erreur(doc.changerExigence(tx, adm, 999_999_999, true))).toBe('EXIGENCE_INCONNUE');
    }));

  it('le dépôt jetable ne garde que les fichiers écrits par les essais', () => {
    expect(readdirSync(depot.racine).every((n) => n === 'pieces')).toBe(true);
  });
});
