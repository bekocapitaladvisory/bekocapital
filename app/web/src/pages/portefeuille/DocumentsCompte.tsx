import { FileText, Repeat2 } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import {
  apercuDocumentCompte, messageErreur, MODES_MANDAT, tirerDocumentCompte,
  type DocumentCompte, type EnteteEdition, type ModeleDocumentCompte, type TarifCompte,
} from '../../api';
import {
  dateLongue, devise, DocArticles, DocChamps, DocChiffres, DocSection, DocSignatures, DocumentOfficiel, faitLe,
  identiteSociete, villeSociete, type Article, type Signataire,
} from '../../components/DocumentOfficiel';
import { Apercu, useEnteteEdition } from '../../components/Impression';
import MenuChoix from '../../components/MenuChoix';
import { nombre } from '../../format';

/**
 * Documents édités depuis le dossier du compte (EXF-135). Le texte des articles est un projet à valider par la
 * conformité de BEKO (Q-52) ; les données viennent de l'API à la date d'édition.
 */

export const TITRES: Record<ModeleDocumentCompte, string> = {
  AVIS_OUVERTURE: 'Avis d’ouverture de compte',
  CONVENTION_COMPTE: 'Convention de compte titres',
  CONVENTION_MANDAT: 'Convention de mandat de gestion',
  ATTESTATION_COMPTE: 'Attestation de compte titres',
};

type Choix = ModeleDocumentCompte | 'ATTESTATION_CLOTURE';

const CATALOGUE: Record<Choix, { libelle: string; groupe: string; description: string }> = {
  AVIS_OUVERTURE: { libelle: TITRES.AVIS_OUVERTURE, groupe: 'Ouverture', description: 'Confirmation adressée au titulaire' },
  CONVENTION_COMPTE: { libelle: TITRES.CONVENTION_COMPTE, groupe: 'Ouverture', description: 'Contrat de tenue de compte, à signer' },
  CONVENTION_MANDAT: { libelle: TITRES.CONVENTION_MANDAT, groupe: 'Ouverture', description: 'Gestion sous mandat ou privée, à signer' },
  ATTESTATION_COMPTE: { libelle: TITRES.ATTESTATION_COMPTE, groupe: 'Attestations', description: 'Titulaire, compte et avoirs à date' },
  ATTESTATION_CLOTURE: { libelle: 'Attestation de clôture', groupe: 'Attestations', description: 'Clôture et solde du compte' },
};

/** Documents qu'un compte permet d'éditer, selon son état et son mode de gestion. */
export function modelesDisponibles(c: { statut: string; modeGestion: string | null }): Choix[] {
  if (c.statut === 'CLOTURE') return ['AVIS_OUVERTURE', 'CONVENTION_COMPTE', 'ATTESTATION_CLOTURE'];
  return [
    'AVIS_OUVERTURE', 'CONVENTION_COMPTE',
    ...(c.modeGestion && MODES_MANDAT.includes(c.modeGestion) ? (['CONVENTION_MANDAT'] as const) : []),
    'ATTESTATION_COMPTE',
  ];
}

/** Bouton « Documents » : la liste des documents éditables du compte. */
export function MenuDocumentsCompte({ compte, choisir, classe = 'btn' }: {
  compte: { statut: string; modeGestion: string | null };
  choisir: (m: Choix) => void;
  classe?: string;
}) {
  return (
    <MenuChoix
      classe={classe}
      declencheur={<><FileText /> Documents</>}
      titre="Avis, conventions et attestations du compte"
      options={modelesDisponibles(compte).map((m) => ({ valeur: m, ...CATALOGUE[m] }))}
      choisir={(v) => choisir(v as Choix)}
    />
  );
}

export function DocumentCompteApercu({ idCompte, modele, fermer }: { idCompte: number; modele: ModeleDocumentCompte; fermer: () => void }) {
  const entete = useEnteteEdition();
  const [d, setD] = useState<DocumentCompte | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);

  useEffect(() => {
    apercuDocumentCompte(idCompte, modele).then(setD, (e) => setErreur(messageErreur(e)));
  }, [idCompte, modele]);

  const tirer = async () => {
    try {
      setD(await tirerDocumentCompte(idCompte, modele));
    } catch (e) {
      setErreur(messageErreur(e));
      throw e;
    }
  };

  const Rendu = RENDUS[modele];
  return (
    <Apercu
      titre={d ? `${TITRES[modele]} · ${d.compte.numero}` : TITRES[modele]}
      sousTitre={
        d?.duplicata
          ? <><Repeat2 size={14} /> Déjà tiré {d.exemplaire - 1} fois : ce tirage sera un duplicata.</>
          : 'Premier tirage : l’original. Chaque impression est inscrite à l’historique du compte.'
      }
      fermer={fermer}
      messageVide={erreur ?? 'Chargement…'}
      avantImpression={tirer}
      feuille={d && entete && <Rendu d={d} e={entete} />}
    />
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Éléments communs

type Rendu = (p: { d: DocumentCompte; e: EnteteEdition }) => ReactNode;

const feminin = (d: DocumentCompte) => ['Madame', 'Mademoiselle'].includes(d.titulaire.civilite ?? '');
const estPM = (d: DocumentCompte) => d.titulaire.typePersonne === 'PM';

/** « Monsieur Brice Patrick BEUMO JAZE », ou la raison sociale. */
function designation(d: DocumentCompte) {
  const t = d.titulaire;
  if (estPM(d) || !t.nomFamille) return t.nom ?? d.compte.intitule ?? '—';
  return [t.civilite, t.prenom, t.nomFamille].filter(Boolean).join(' ');
}

const salutation = (d: DocumentCompte) => (estPM(d) || !d.titulaire.civilite ? 'Madame, Monsieur' : feminin(d) ? 'Madame' : 'Monsieur');

const adresse = (d: DocumentCompte) => d.titulaire.adresses[0]?.lignes ?? [];

const PERIODICITES: Record<string, string> = {
  A_L_EXECUTION: 'À chaque opération', ANNUELLE: 'Annuelle', SEMESTRIELLE: 'Semestrielle', TRIMESTRIELLE: 'Trimestrielle', MENSUELLE: 'Mensuelle',
};

const ENVOI_AVIS: Record<string, string> = {
  EXTRANET: 'dans votre espace client en ligne',
  EMAIL: 'par courrier électronique',
};

function tarif(t: TarifCompte['tranches'][number], monnaie: string) {
  const borne = (v: number) => `${nombre(v)} ${devise(monnaie)}`;
  const valeur = t.taux != null ? (t.taux === 0 ? 'Exonéré' : `${nombre(t.taux, 4)} %`) : t.frais != null ? (t.frais === 0 ? 'Exonéré' : borne(t.frais)) : '—';
  const limites = [t.fraisMin && `minimum ${borne(t.fraisMin)}`, t.fraisMax && `maximum ${borne(t.fraisMax)}`].filter(Boolean).join(', ');
  const tranche = t.montantMax != null
    ? `De ${borne(t.montantMin ?? 0)} à ${borne(t.montantMax)}`
    : t.montantMin ? `Au-delà de ${borne(t.montantMin)}` : null;
  return { valeur, limites, tranche };
}

function Tarifs({ tarifs, devise: code }: { tarifs: TarifCompte[]; devise: string }) {
  if (!tarifs.length) return <p className="doc-note">Aucune condition tarifaire n’est en vigueur à la date d’édition.</p>;
  return (
    <table className="doc-table">
      <thead>
        <tr><th>Prestation</th><th>Périodicité</th><th className="num">Taux ou montant</th></tr>
      </thead>
      <tbody>
        {tarifs.flatMap((t) => t.tranches.map((tr, i) => {
          const v = tarif(tr, code);
          return (
            <tr key={`${t.code}-${i}`}>
              <td>
                {i === 0 ? t.libelle : ''}
                {v.tranche && <span className="secondaire">{v.tranche}</span>}
                {i === 0 && t.niveau !== 'STANDARD' && <span className="secondaire">Conditions particulières</span>}
              </td>
              <td>{i === 0 && t.periodicite ? PERIODICITES[t.periodicite] ?? t.periodicite : ''}</td>
              <td className="num">{v.valeur}{v.limites && <span className="secondaire">{v.limites}</span>}</td>
            </tr>
          );
        }))}
      </tbody>
    </table>
  );
}

function Positions({ d }: { d: DocumentCompte }) {
  if (!d.positions.length) return <p>Le compte ne présente aucune position en titres à cette date.</p>;
  const nantis = d.positions.some((p) => p.nantie > 0);
  return (
    <table className="doc-table">
      <thead>
        <tr>
          <th>Désignation</th><th>Code ISIN</th><th>Nature</th><th className="num">Nominal</th><th className="num">Quantité</th>
          {nantis && <th className="num">Dont nantis</th>}
        </tr>
      </thead>
      <tbody>
        {d.positions.map((p) => (
          <tr key={p.code}>
            <td>{p.libelle}{p.code !== p.libelle && <span className="secondaire">{p.code}</span>}</td>
            <td className="mono">{p.isin ?? '—'}</td>
            <td>{p.typeTitre ?? '—'}</td>
            <td className="num">{p.nominal ? `${nombre(p.nominal)} ${devise(d.compte.devise)}` : '—'}</td>
            <td className="num"><strong>{nombre(p.quantite, 4)}</strong></td>
            {nantis && <td className="num">{p.nantie ? nombre(p.nantie, 4) : '—'}</td>}
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr><td colSpan={nantis ? 6 : 5}>{d.positions.length} ligne{d.positions.length > 1 ? 's' : ''} de titres</td></tr>
      </tfoot>
    </table>
  );
}

const ciApres = (noms: string[]) => `ci-après ${noms.map((n) => `« ${n} »`).join(' ou ')}`;

function Parties({ d, e, societe, titulaire }: { d: DocumentCompte; e: EnteteEdition; societe: string[]; titulaire: string }) {
  const t = d.titulaire;
  const ne = feminin(d) ? 'Née' : 'Né';
  const piece = t.piece?.numero
    ? `${t.piece.type ?? 'Pièce d’identité'} n° ${t.piece.numero}${t.piece.dateDelivrance ? ` délivrée le ${dateLongue(t.piece.dateDelivrance)}` : ''}${t.piece.etabliePar ? ` par ${t.piece.etabliePar}` : ''}`
    : null;
  return (
    <div className="doc-parties">
      <div className="doc-partie">
        <h4>Entre</h4>
        <div className="nom">{e.raisonSociale}</div>
        <p>{identiteSociete(e)}</p>
        {e.adresse && <p>Siège : {e.adresse}</p>}
        <p>Représentée par ………………………………, dûment habilité(e).</p>
        <p className="designation">{ciApres(societe)}</p>
      </div>
      <div className="doc-et">&amp;</div>
      <div className="doc-partie">
        <h4>Et {titulaire}</h4>
        <div className="nom">{designation(d)}</div>
        {estPM(d) ? (
          <>
            <p>{[t.formeJuridique, t.rccm && `RCCM ${t.rccm}`, t.niu && `NIU ${t.niu}`].filter(Boolean).join(', ') || '—'}</p>
            {adresse(d).length > 0 && <p>Siège : {adresse(d).join(', ')}</p>}
            <p>Représentée par ………………………………, dûment habilité(e).</p>
          </>
        ) : (
          <>
            {(t.dateNaissance || t.lieuNaissance) && (
              <p>{ne}{t.dateNaissance ? ` le ${dateLongue(t.dateNaissance)}` : ''}{t.lieuNaissance ? ` à ${t.lieuNaissance}` : ''}{t.nationalite ? `, de nationalité ${t.nationalite}` : ''}</p>
            )}
            {piece && <p>{piece}</p>}
            {adresse(d).length > 0 && <p>Demeurant {adresse(d).join(', ')}</p>}
          </>
        )}
        {t.numeroClient && <p>Client n° {t.numeroClient}</p>}
        <p className="designation">{ciApres([titulaire])}</p>
      </div>
    </div>
  );
}

const cotitulaires = (d: DocumentCompte) => d.intervenants.filter((i) => /COTITULAIRE/i.test(i.role));
const mandataires = (d: DocumentCompte) => d.intervenants.filter((i) => /MANDATAIRE|PROCURATION|SIGNATAIRE/i.test(i.role));

const EN_LETTRES: Record<number, string> = { 2: 'deux', 3: 'trois', 4: 'quatre', 5: 'cinq', 6: 'six' };

const juridiction = (e: EnteteEdition) => (villeSociete(e) ? `de ${villeSociete(e)}` : 'du lieu du siège de la Société');

function droitApplicable(e: EnteteEdition): Article {
  return {
    titre: 'Droit applicable et juridiction',
    corps: (
      <p>
        La présente convention est soumise au droit camerounais, aux Actes uniformes de l’OHADA et à la réglementation du
        marché financier de l’Afrique centrale. À défaut d’accord amiable, tout litige relatif à son interprétation ou à son
        exécution relève des juridictions compétentes {juridiction(e)}.
      </p>
    ),
  };
}

function risques(partie: string): Article {
  return {
    titre: 'Risques',
    corps: (
      <p>
        {partie} reconnaît être informé que la valeur des instruments financiers varie à la hausse comme à la baisse selon
        l’évolution des marchés, que les performances passées ne préjugent pas des performances futures et qu’il peut subir
        une perte en capital. La liquidité de certains titres peut être limitée. La Société est tenue d’une obligation de
        moyens et non de résultat.
      </p>
    ),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Avis d'ouverture de compte

const AvisOuverture: Rendu = ({ d, e }) => {
  const c = d.compte;
  const g = d.gestionnaire;
  const envoi = (c.modeEnvoiAvis && ENVOI_AVIS[c.modeEnvoiAvis]) ?? 'par courrier ou à notre agence';
  return (
    <DocumentOfficiel entete={e} nature="Avis" titre="Ouverture de votre compte titres" reference={d.reference} date={d.dateEdition} duplicata={d.duplicata}>
      <div className="doc-courrier">
        <div className="doc-destinataire">
          <strong>{designation(d)}</strong>
          {adresse(d).map((l) => <div key={l}>{l}</div>)}
        </div>
        <p className="doc-objet"><span>Objet :</span> ouverture du compte titres n° {c.numero}</p>
        <p>{salutation(d)},</p>
        <p>
          Nous avons le plaisir de vous confirmer l’ouverture de votre compte titres dans les livres de {e.raisonSociale},
          le {dateLongue(c.dateOuverture)}. Il est associé à un compte espèces qui reçoit vos versements, le règlement de vos
          opérations et les revenus de vos titres.
        </p>
        <DocChiffres items={[
          ['Compte titres', c.numero],
          ['Compte espèces', c.compteEspeces],
          ['Client', d.titulaire.numeroClient],
          ['Ouvert le', c.dateOuverture && dateLongue(c.dateOuverture)],
        ]} />
        <DocChamps colonnes={3} champs={[
          ['Intitulé', c.intitule],
          ['Type de compte', c.typeCompte],
          ['Catégorie', c.categorie],
          ['Mode de gestion', c.modeGestionLibelle],
          ['Devise', devise(c.devise)],
          ['Agence', c.agence],
        ]} />
        <DocSection titre="Votre interlocuteur">
          {g ? (
            <p>
              <strong>{g.nom}</strong>{g.fonction ? `, ${g.fonction}` : ''}, suit votre compte et répond à vos questions
              {g.email || g.telephone ? ` (${[g.telephone, g.email].filter(Boolean).join(' · ')})` : ''}.
            </p>
          ) : (
            <p>Notre équipe se tient à votre disposition{e.telephones ? ` au ${e.telephones}` : ''}{e.email ? ` ou à ${e.email}` : ''}.</p>
          )}
        </DocSection>
        <DocSection titre="Le suivi de votre compte">
          <p>
            Chaque opération exécutée donne lieu à un avis d’opéré, et vous recevez périodiquement le relevé de votre portefeuille.
            Ces documents vous sont adressés {envoi}. Nous vous invitons à les vérifier dès réception et à nous signaler sans
            délai toute anomalie.
          </p>
          <p>
            Pensez à nous informer de tout changement de vos coordonnées ou de votre situation, et à nous remettre une pièce
            d’identité en cours de validité à l’échéance de la précédente.
          </p>
        </DocSection>
        <DocSection titre="Vos conditions tarifaires">
          <Tarifs tarifs={d.tarifs} devise={c.devise} />
        </DocSection>
        <p style={{ marginTop: '6mm' }}>
          Nous vous remercions de votre confiance et vous prions d’agréer, {salutation(d)}, l’expression de nos salutations distinguées.
        </p>
        <DocSignatures lieuDate={faitLe(e, d.dateEdition)} signataires={[{ qualite: `Pour ${e.raisonSociale}`, nom: g?.nom }]} />
      </div>
    </DocumentOfficiel>
  );
};

// ---------------------------------------------------------------------------------------------------------------
// Convention de compte titres

const ConventionCompte: Rendu = ({ d, e }) => {
  const c = d.compte;
  const cot = cotitulaires(d);
  const mand = mandataires(d);
  const sousMandat = c.modeGestion != null && MODES_MANDAT.includes(c.modeGestion);
  const envoi = (c.modeEnvoiAvis && ENVOI_AVIS[c.modeEnvoiAvis]?.replace('votre', 'son')) ?? 'par courrier, par courrier électronique ou à l’agence';

  const articles: Article[] = [
    {
      titre: 'Objet',
      corps: (
        <p>
          La présente convention définit les conditions dans lesquelles la Société ouvre au nom du Titulaire un compte titres
          et un compte espèces associé, en assure la tenue et la conservation, et reçoit, transmet et exécute ses ordres sur
          les marchés financiers. Les conditions tarifaires figurant en annexe en font partie intégrante.
        </p>
      ),
    },
    {
      titre: 'Comptes ouverts',
      corps: (
        <>
          <DocChamps colonnes={3} champs={[
            ['Compte titres', <span className="mono">{c.numero}</span>],
            ['Compte espèces', c.compteEspeces && <span className="mono">{c.compteEspeces}</span>],
            ['Ouvert le', c.dateOuverture && dateLongue(c.dateOuverture)],
            ['Intitulé', c.intitule],
            ['Type de compte', c.typeCompte],
            ['Mode de gestion', c.modeGestionLibelle],
            ['Mode de détention', c.modeDetention],
            ['Devise', devise(c.devise)],
            ['Convention n°', c.numeroConvention],
          ]} />
          <p style={{ marginTop: '2.5mm' }}>
            Le compte titres enregistre les instruments financiers détenus par le Titulaire. Le compte espèces enregistre les
            versements et retraits, le règlement des opérations, les revenus encaissés et les frais ; il ne peut présenter un
            solde débiteur sans l’autorisation écrite et préalable de la Société.
          </p>
          {cot.length > 0 && (
            <p>
              Le compte est ouvert conjointement avec {cot.map((x) => x.nom).join(', ')}. Chaque cotitulaire peut le faire
              fonctionner sous sa seule signature ; les cotitulaires sont tenus solidairement de toute somme due à la Société.
            </p>
          )}
        </>
      ),
    },
    {
      titre: 'Conservation des titres',
      corps: (
        <p>
          Les titres du Titulaire sont inscrits en compte dans les livres de la Société, qui les conserve et en assure
          l’inscription auprès du dépositaire central. Ils demeurent la propriété exclusive du Titulaire, sont distincts des
          avoirs propres de la Société et ne peuvent être utilisés par elle pour son propre compte. La Société encaisse les
          dividendes, coupons et remboursements, traite les opérations sur titres et en porte le produit au compte espèces.
        </p>
      ),
    },
    {
      titre: 'Transmission et exécution des ordres',
      corps: (
        <>
          {sousMandat && (
            <p>
              Le compte est géré sous mandat : les ordres sont décidés par la Société dans les conditions de la convention de
              mandat de gestion conclue entre les parties. Le présent article s’applique aux ordres que le Titulaire
              viendrait à transmettre avec l’accord de la Société.
            </p>
          )}
          <p>
            Le Titulaire transmet ses ordres à l’agence, par écrit, par courrier électronique, par téléphone ou, lorsqu’il y a
            accès, depuis son espace client en ligne. Tout ordre précise le sens, le titre, la quantité, la limite de prix
            éventuelle et la durée de validité. Les ordres passés par téléphone peuvent être enregistrés, ce que le Titulaire accepte.
          </p>
          <p>
            La Société horodate les ordres, les transmet au marché dans l’ordre de leur réception et les exécute au mieux des
            intérêts du Titulaire, selon les règles du marché. Elle peut refuser un ordre incomplet, imprécis, non couvert ou
            contraire à la réglementation ; elle en informe alors le Titulaire.
          </p>
        </>
      ),
    },
    {
      titre: 'Couverture des ordres',
      corps: (
        <p>
          Tout ordre d’achat doit être couvert, lors de sa transmission, par un solde disponible suffisant au compte espèces,
          frais compris ; tout ordre de vente, par des titres disponibles. Le montant ou la quantité correspondant est réservé
          jusqu’à l’exécution, l’expiration ou l’annulation de l’ordre.
        </p>
      ),
    },
    {
      titre: 'Information du Titulaire',
      corps: (
        <p>
          Chaque opération exécutée donne lieu à un avis d’opéré. La Société adresse en outre au Titulaire, au moins une fois
          par trimestre, un relevé de son portefeuille et de son compte espèces. Ces documents lui sont transmis {envoi}. Le
          Titulaire dispose de trente (30) jours à compter de leur réception pour formuler toute contestation ; passé ce délai,
          les opérations sont réputées approuvées, sauf erreur matérielle.
        </p>
      ),
    },
    {
      titre: 'Conditions tarifaires',
      corps: (
        <p>
          Les services sont rémunérés selon les conditions tarifaires figurant en annexe, prélevées sur le compte espèces.
          {c.comptePersonnel && ' Le compte, ouvert à un membre du personnel de la Société, est exonéré de droits de garde.'} Toute
          modification est portée à la connaissance du Titulaire au moins trente (30) jours avant son entrée en vigueur ; à
          défaut de résiliation dans ce délai, elle est réputée acceptée. Les impôts et taxes, ainsi que les frais facturés par
          le marché et le dépositaire central, s’ajoutent le cas échéant.
        </p>
      ),
    },
    {
      titre: 'Connaissance du client et origine des fonds',
      corps: (
        <>
          <p>
            Le Titulaire certifie l’exactitude des informations et des pièces remises à l’ouverture et s’engage à signaler sans
            délai tout changement de sa situation : coordonnées, situation professionnelle ou financière, capacité juridique.
            {d.titulaire.piece?.dateExpiration && ` La pièce d’identité produite expire le ${dateLongue(d.titulaire.piece.dateExpiration)} ; il en remet le renouvellement à l’échéance.`}
          </p>
          <p>
            En application de la réglementation de la CEMAC relative à la lutte contre le blanchiment des capitaux et le
            financement du terrorisme, la Société peut demander tout justificatif de l’origine des fonds et de l’objet d’une
            opération. Elle peut suspendre ou refuser une opération dont la justification n’est pas apportée et procède aux
            déclarations prévues par la loi.
          </p>
        </>
      ),
    },
    risques('Le Titulaire'),
    {
      titre: 'Procuration',
      corps: (
        <>
          <p>
            Le Titulaire peut donner procuration à un tiers pour faire fonctionner son compte, par acte écrit remis à la Société,
            qui peut exiger les pièces d’identité du mandataire. La procuration prend fin par sa révocation notifiée par écrit, la
            renonciation du mandataire ou le décès du Titulaire.
          </p>
          {mand.length > 0 && <p>Mandataire(s) enregistré(s) à la date de la présente : {mand.map((x) => x.nom).join(', ')}.</p>}
        </>
      ),
    },
    {
      titre: 'Secret professionnel et données personnelles',
      corps: (
        <p>
          La Société est tenue au secret professionnel. Les informations concernant le Titulaire ne sont communiquées qu’aux
          autorités habilitées par la loi, aux prestataires intervenant dans l’exécution des opérations, ou avec son accord. Ses
          données personnelles sont traitées pour la gestion de la relation, l’exécution des opérations et le respect des
          obligations légales ; il dispose d’un droit d’accès et de rectification auprès de la Société.
        </p>
      ),
    },
    {
      titre: 'Responsabilité',
      corps: (
        <p>
          La Société répond des fautes commises dans l’exécution de ses obligations. Elle n’est pas responsable des
          conséquences d’un cas de force majeure, d’une interruption du marché ou des systèmes de règlement-livraison, ni de
          l’exécution d’instructions émanant en apparence du Titulaire ou de son mandataire.
        </p>
      ),
    },
    {
      titre: 'Durée, résiliation et clôture',
      corps: (
        <p>
          La présente convention est conclue pour une durée indéterminée. Le Titulaire peut y mettre fin à tout moment par
          écrit ; la Société, par écrit et moyennant un préavis de trente (30) jours, sauf manquement grave du Titulaire ou
          exigence réglementaire. La résiliation entraîne la clôture des comptes après le dénouement des opérations en cours :
          les titres sont transférés vers l’établissement désigné par le Titulaire ou, à sa demande, vendus, et le solde espèces
          lui est restitué {d.bancaires.length ? 'par virement sur son compte bancaire de règlement' : 'par virement sur le compte bancaire qu’il désigne'},
          déduction faite des sommes dues. Une attestation de clôture lui est remise.
        </p>
      ),
    },
    {
      titre: 'Réclamations',
      corps: (
        <p>
          Toute réclamation est adressée par écrit à la Société{e.email ? ` (${e.email})` : ''}, qui en accuse réception et y
          répond dans les meilleurs délais. À défaut de réponse satisfaisante, le Titulaire peut saisir l’autorité de
          régulation du marché financier de l’Afrique centrale (COSUMAF).
        </p>
      ),
    },
    droitApplicable(e),
  ];

  const signataires: Signataire[] = [
    { qualite: estPM(d) ? 'Pour le Titulaire' : 'Le Titulaire', nom: designation(d), mention: 'Lu et approuvé, bon pour accord' },
    ...cot.map((x) => ({ qualite: 'Le cotitulaire', nom: x.nom, mention: 'Lu et approuvé, bon pour accord' })),
    { qualite: `Pour ${e.raisonSociale}`, nom: 'Nom et qualité du signataire' },
  ];

  return (
    <DocumentOfficiel
      entete={e} nature="Convention" titre="Convention de compte titres" sousTitre="Ouverture et tenue d’un compte titres et du compte espèces associé"
      reference={d.reference} date={d.dateEdition} duplicata={d.duplicata} paraphe
    >
      <Parties d={d} e={e} societe={['la Société']} titulaire="le Titulaire" />
      <p style={{ margin: '5mm 0 0' }}>Il a été convenu ce qui suit.</p>
      <DocArticles articles={articles} />
      <DocSignatures lieuDate={faitLe(e, d.dateEdition)} note={`en ${EN_LETTRES[signataires.length] ?? signataires.length} exemplaires originaux`} signataires={signataires} />
      <DocSection titre="Annexe 1 · Conditions tarifaires applicables" saut>
        <p className="doc-note">Conditions en vigueur au {dateLongue(d.dateEdition)} pour le compte {c.numero}, hors taxes.</p>
        <Tarifs tarifs={d.tarifs} devise={c.devise} />
      </DocSection>
      {d.bancaires.length > 0 && (
        <DocSection titre="Annexe 2 · Comptes bancaires de règlement">
          <table className="doc-table">
            <thead><tr><th>Banque</th><th>Agence</th><th>Numéro de compte</th><th>IBAN</th></tr></thead>
            <tbody>
              {d.bancaires.map((b, i) => (
                <tr key={i}><td>{b.banque ?? '—'}</td><td>{b.agence ?? '—'}</td><td className="mono">{b.numero ?? '—'}</td><td className="mono">{b.iban ?? '—'}</td></tr>
              ))}
            </tbody>
          </table>
        </DocSection>
      )}
    </DocumentOfficiel>
  );
};

// ---------------------------------------------------------------------------------------------------------------
// Convention de mandat de gestion

const ConventionMandat: Rendu = ({ d, e }) => {
  const c = d.compte;
  const p = d.profil;
  const gsm = d.tarifs.find((t) => t.code === 'COM_GSM');
  const tauxGsm = gsm?.tranches[0] ? tarif(gsm.tranches[0], c.devise).valeur : null;
  const marche = e.marche ? `admises sur ${e.marche}` : 'admises sur le marché financier de l’Afrique centrale';

  const articles: Article[] = [
    {
      titre: 'Objet',
      corps: (
        <p>
          Le Mandant donne mandat à la Société, qui l’accepte, de gérer en son nom et pour son compte, de manière
          discrétionnaire, les instruments financiers et les liquidités inscrits au compte titres n° <strong>{c.numero}</strong> et
          au compte espèces associé{c.compteEspeces ? ` n° ${c.compteEspeces}` : ''}, dans le respect de l’orientation de gestion
          définie ci-après. Le mandat complète la convention de compte titres conclue entre les parties, qui demeure applicable.
        </p>
      ),
    },
    {
      titre: 'Avoirs gérés',
      corps: (
        <p>
          Le mandat porte sur l’ensemble des avoirs inscrits au compte à la date de sa signature, dont l’état figure en annexe,
          ainsi que sur les versements ultérieurs du Mandant et les revenus de ces avoirs. Le Mandant peut effectuer des apports
          ou demander des retraits ; un retrait est exécuté dans le délai nécessaire à la cession des actifs correspondants.
        </p>
      ),
    },
    {
      titre: 'Orientation de gestion',
      corps: (
        <>
          {p?.profil ? (
            <DocChamps colonnes={3} champs={[
              ['Profil retenu', <strong>{d.mandat.profil ?? p.profil}</strong>],
              ['Horizon de placement', p.horizon],
              ['Objectif', p.objectif],
              ['Tolérance au risque', p.aversionRisque],
              ['Connaissance des marchés', p.connaissance],
              ['Placements envisagés', p.placements],
              ['Profil évalué le', p.dateEvaluation && dateLongue(p.dateEvaluation)],
            ]} />
          ) : (
            <div className="doc-encart">
              Le profil d’investissement du Mandant n’est pas renseigné : il doit être évalué et reporté ici avant la signature.
            </div>
          )}
          <p style={{ marginTop: '2.5mm' }}>
            Cette orientation résulte de l’évaluation par la Société de la situation financière, des connaissances, de
            l’expérience et des objectifs du Mandant. Celui-ci informe la Société de tout changement susceptible de la modifier ;
            toute modification de l’orientation fait l’objet d’un avenant écrit.
          </p>
        </>
      ),
    },
    {
      titre: 'Univers d’investissement',
      corps: (
        <p>
          La Société peut investir en actions et obligations {marche}, en titres publics émis par les États de la CEMAC, en parts
          ou actions d’organismes de placement collectif agréés, et conserver des liquidités. Elle ne recourt ni à l’effet de
          levier, ni à l’emprunt de titres, ni aux instruments dérivés, et respecte une diversification adaptée au profil retenu.
        </p>
      ),
    },
    {
      titre: 'Engagements de la Société',
      corps: (
        <ul>
          <li>Agir avec diligence et loyauté, dans l’intérêt exclusif du Mandant et dans le respect de l’orientation de gestion.</li>
          <li>Prévenir les conflits d’intérêts et, lorsqu’ils ne peuvent être évités, en informer le Mandant.</li>
          <li>Ne réaliser aucune opération dans le seul but de générer des commissions.</li>
          <li>Conserver la trace de chaque décision de gestion et de chaque ordre passé pour le compte du Mandant.</li>
        </ul>
      ),
    },
    {
      titre: 'Engagements du Mandant',
      corps: (
        <p>
          Pendant la durée du mandat, le Mandant s’interdit de passer lui-même des ordres sur le compte géré, sauf accord de la
          Société, et l’informe préalablement de tout nantissement, transfert ou retrait significatif. Il lui communique toute
          information utile à la gestion, notamment les changements de sa situation financière ou de ses objectifs.
        </p>
      ),
    },
    {
      titre: 'Compte rendu de gestion',
      corps: (
        <p>
          La Société adresse au Mandant, au moins une fois par trimestre, un relevé de gestion présentant la composition et la
          valorisation du portefeuille, les opérations réalisées, la performance de la période et les frais prélevés. Elle
          l’informe sans délai de toute baisse significative de la valeur du portefeuille depuis le dernier relevé.
        </p>
      ),
    },
    {
      titre: 'Rémunération',
      corps: (
        <p>
          En contrepartie de sa gestion, la Société perçoit une commission de gestion
          {tauxGsm ? <> au taux annuel de <strong>{tauxGsm}</strong></> : ' selon le barème en vigueur'}
          {gsm?.periodicite ? `, de périodicité ${(PERIODICITES[gsm.periodicite] ?? gsm.periodicite).toLowerCase()}` : ''}, prélevée sur
          le compte espèces dans les conditions du barème de la Société. Les frais de courtage et de conservation prévus par la
          convention de compte titres s’appliquent par ailleurs.
        </p>
      ),
    },
    risques('Le Mandant'),
    {
      titre: 'Durée et résiliation',
      corps: (
        <p>
          Le mandat prend effet à sa signature{d.mandat.debut ? ` (enregistré le ${dateLongue(d.mandat.debut)})` : ''} pour une durée
          d’un (1) an, renouvelable par tacite reconduction. Chaque partie peut y mettre fin à tout moment par écrit : la
          résiliation prend effet à sa réception lorsqu’elle émane du Mandant, trente (30) jours après sa réception lorsqu’elle
          émane de la Société. La Société dénoue les opérations en cours et adresse au Mandant un relevé de gestion arrêté à la
          date d’effet ; la commission de gestion est due au prorata de la période écoulée.
        </p>
      ),
    },
    droitApplicable(e),
  ];

  return (
    <DocumentOfficiel
      entete={e} nature="Convention" titre="Convention de mandat de gestion" sousTitre="Gestion discrétionnaire d’un portefeuille de valeurs mobilières"
      reference={d.reference} date={d.dateEdition} duplicata={d.duplicata} paraphe
    >
      <Parties d={d} e={e} societe={['la Société', 'le Mandataire']} titulaire="le Mandant" />
      <p style={{ margin: '5mm 0 0' }}>Il a été convenu ce qui suit.</p>
      <DocArticles articles={articles} />
      <DocSignatures
        lieuDate={faitLe(e, d.dateEdition)} note="en deux exemplaires originaux"
        signataires={[
          { qualite: 'Le Mandant', nom: designation(d), mention: 'Lu et approuvé, bon pour mandat de gestion' },
          { qualite: `Pour ${e.raisonSociale}`, nom: 'Nom et qualité du signataire', mention: 'Bon pour acceptation du mandat' },
        ]}
      />
      <DocSection titre={`Annexe · Portefeuille au ${dateLongue(d.dateEdition)}`} saut>
        <p className="doc-note">Avoirs inscrits au compte {c.numero} à la date d’édition, remis en gestion au titre du présent mandat.</p>
        <Positions d={d} />
      </DocSection>
    </DocumentOfficiel>
  );
};

// ---------------------------------------------------------------------------------------------------------------
// Attestation de compte titres

const AttestationCompte: Rendu = ({ d, e }) => {
  const c = d.compte;
  return (
    <DocumentOfficiel entete={e} nature="Attestation" titre="Attestation de compte titres" reference={d.reference} date={d.dateEdition} duplicata={d.duplicata}>
      <p>
        {e.raisonSociale}, {identiteSociete(e)}, atteste que <strong>{designation(d)}</strong>
        {d.titulaire.numeroClient ? `, client n° ${d.titulaire.numeroClient},` : ''} est titulaire dans ses livres du compte
        titres désigné ci-dessous et que ce compte enregistre, à la date du {dateLongue(d.dateEdition)}, les titres suivants.
      </p>
      <DocChiffres items={[
        ['Compte titres', c.numero],
        ['Ouvert le', c.dateOuverture && dateLongue(c.dateOuverture)],
        ['Type de compte', c.typeCompte],
        ['État', c.statut === 'SUSPENDU' ? 'Suspendu' : 'En activité'],
      ]} />
      <DocSection titre="Titres inscrits au compte">
        <Positions d={d} />
      </DocSection>
      <p style={{ marginTop: '5mm' }}>
        Les titres sont conservés par {e.raisonSociale} et inscrits en compte auprès du dépositaire central.
        {d.positions.some((p) => p.nantie > 0) && ' Les titres nantis sont indisponibles jusqu’à la mainlevée du nantissement.'}
      </p>
      <p>La présente attestation est délivrée à la demande de l’intéressé pour servir et valoir ce que de droit.</p>
      <DocSignatures lieuDate={faitLe(e, d.dateEdition)} signataires={[{ qualite: `Pour ${e.raisonSociale}`, nom: 'Signature et cachet' }]} />
    </DocumentOfficiel>
  );
};

const RENDUS: Record<ModeleDocumentCompte, Rendu> = {
  AVIS_OUVERTURE: AvisOuverture,
  CONVENTION_COMPTE: ConventionCompte,
  CONVENTION_MANDAT: ConventionMandat,
  ATTESTATION_COMPTE: AttestationCompte,
};
