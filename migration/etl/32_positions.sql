-- Reprise Atlantis → Beko, passe 3 : positions titres et soldes espèces.
-- Aucune lecture d'Atlantis : ces deux tables sont le résultat des mouvements Beko (RGM-105). Les chiffres
-- d'Atlantis ne sont pas copiés ; ils servent seulement de contrôle (90_controles.sql).
--
-- Le prix de revient (cmp, cout_acquisition) est calculé ensuite par 33_prix_revient.sql.
USE Beko;

SET NOCOUNT ON;

SET XACT_ABORT ON;

BEGIN TRANSACTION;

-- Une ligne par compte et par titre ayant au moins un mouvement.
INSERT tenue.position (
  id_compte_titre,
  id_titre,
  quantite,
  quantite_disponible,
  quantite_nantie
)
SELECT   m.id_compte_titre,
         m.id_titre,
         SUM(CASE m.sens WHEN N'CREDIT' THEN m.quantite ELSE -m.quantite END),
         SUM(CASE m.sens WHEN N'CREDIT' THEN m.quantite ELSE -m.quantite END) - ISNULL((SELECT SUM(b.quantite_bloquee)
                                                                                        FROM   tenue.blocage_quantite AS b
                                                                                        WHERE  b.id_compte_titre = m.id_compte_titre
                                                                                               AND b.id_titre = m.id_titre
                                                                                               AND b.actif = 1), 0),
         0
FROM     tenue.mouvement_titre AS m
GROUP BY m.id_compte_titre, m.id_titre;

-- Une ligne par compte espèces, même sans mouvement.
INSERT tenue.solde_especes (
  id_compte_especes,
  solde,
  montant_disponible,
  montant_bloque
)
SELECT ce.id,
       s.solde,
       s.solde - b.bloque,
       b.bloque
FROM   tenue.compte_especes AS ce
       CROSS APPLY (SELECT ISNULL(SUM(CASE m.sens WHEN N'CREDIT' THEN m.montant ELSE -m.montant END), 0) AS solde
                    FROM   tenue.mouvement_especes AS m
                    WHERE  m.id_compte_especes = ce.id) AS s
       CROSS APPLY (SELECT ISNULL(SUM(k.montant_bloque), 0) AS bloque
                    FROM   tenue.blocage_especes AS k
                    WHERE  k.id_compte_especes = ce.id
                           AND k.actif = 1) AS b;

COMMIT TRANSACTION;

SELECT (SELECT COUNT(*)
        FROM   tenue.position) AS positions,
       (SELECT COUNT(*)
        FROM   tenue.position
        WHERE  quantite <> 0) AS positions_non_nulles,
       (SELECT COUNT(*)
        FROM   tenue.position
        WHERE  quantite < 0) AS positions_negatives,
       (SELECT COUNT(*)
        FROM   tenue.solde_especes) AS soldes,
       (SELECT COUNT(*)
        FROM   tenue.solde_especes
        WHERE  solde < 0) AS soldes_negatifs,
       (SELECT COUNT(*)
        FROM   tenue.solde_especes
        WHERE  montant_bloque <> 0) AS comptes_avec_blocage;