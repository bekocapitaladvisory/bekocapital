-- Reprise Atlantis → Beko : contrôle de départ.
-- La reprise se fait sur une base Beko neuve (./ddl/v2/drop.sh puis ./ddl/v2/apply.sh) : les mouvements sont
-- en ajout seul, ils ne se purgent pas. Ce script arrête la reprise si la base contient déjà des données.
USE Beko;

SET NOCOUNT ON;

DECLARE @deja AS NVARCHAR (400) = N'';

IF EXISTS (SELECT 1
           FROM   referentiel.liste_valeur)
  SET @deja += N' referentiel.liste_valeur';

IF EXISTS (SELECT 1
           FROM   referentiel.tiers)
  SET @deja += N' referentiel.tiers';

IF EXISTS (SELECT 1
           FROM   referentiel.titre)
  SET @deja += N' referentiel.titre';

IF EXISTS (SELECT 1
           FROM   tenue.seance)
  SET @deja += N' tenue.seance';

IF EXISTS (SELECT 1
           FROM   tenue.compte_titre)
  SET @deja += N' tenue.compte_titre';

IF EXISTS (SELECT 1
           FROM   tenue.operation)
  SET @deja += N' tenue.operation';

IF EXISTS (SELECT 1
           FROM   securite.utilisateur)
  SET @deja += N' securite.utilisateur';

IF @deja <> N''
  BEGIN
    RAISERROR (N'La base Beko contient déjà des données (%s). Repartir d''une base neuve : ./ddl/v2/drop.sh puis ./ddl/v2/apply.sh.', 16, 1, @deja);
    RETURN;
  END

IF DB_ID(N'AtlantisBeko') IS NULL
  BEGIN
    RAISERROR (N'La base AtlantisBeko n''est pas restaurée sur cette instance (migration/restore.sh).', 16, 1);
    RETURN;
  END

IF NOT EXISTS (SELECT 1
               FROM   referentiel.devise
               WHERE  code_iso = N'XAF'
                      AND devise_systeme = 1)
   OR NOT EXISTS (SELECT 1
                  FROM   referentiel.type_operation
                  WHERE  code = N'REGUL_REPRISE')
  BEGIN
    RAISERROR (N'Données techniques absentes (devise XAF, type REGUL_REPRISE) : appliquer ddl/v2/90_donnees_techniques.sql.', 16, 1);
    RETURN;
  END

PRINT N'Base Beko neuve, base AtlantisBeko présente : la reprise peut commencer.';