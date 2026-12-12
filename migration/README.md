# Atlantis SGI → BEKO database (local)

Confidential: the Atlantis backup in `docs/` must not be committed or published (`*.bak` is in the root `.gitignore`). `output/` is not versioned either: it holds account numbers, balances and client documents.

## What is here

| Path | Role |
|------|------|
| `docker-compose.yml` | Local SQL Server (`localhost,14333`, user `sa`; the dev-only password is in this file). `../docs` is mounted read-only as `/backup`. |
| `restore.sh`, `restore.sql` | Restore an Atlantis backup. |
| `run-inventory.sh`, `inventory.sql` | Catalogue of the Atlantis database: tables, columns, foreign keys (`output/inventory-by-rows.txt`, `all-columns.txt`, `all-fks.txt`). |
| `ddl/v2/` | Schema of the BEKO database (`Beko`, 191 tables), its checks and its tests. See `ddl/v2/README.md`. |
| `etl/` | Load of `Beko` from Atlantis, with end-of-load controls. See `etl/README.md`. |
| `reconciliation.sql`, `run-reconciliation.sh` | Read-only reconciliation of Atlantis cash balances and securities positions (`docs/RAPPROCHEMENT_ATLANTIS.md`). |
| `mapping/build-coverage-matrix.mjs` | Checks that every Atlantis table and every captured form field has a home in the model (`docs/MODELE_DONNEES_V2.md` §11). |
| `form-harvest/` | Playwright tool that captured the Atlantis forms. The captures are in `output/form-harvest/manual/`; the tool is only needed to capture again. |

## Databases

| Database | Content |
|----------|---------|
| `AtlantisBeko` | The reference Atlantis backup, read-only. Today: the backup of 23 November 2026. Every script reads it unless `ATLANTIS_DB` names another database. |
| `Beko` | The new database, rebuilt and loaded from `AtlantisBeko`. |

## Usual commands

```bash
cd migration
docker compose up -d            # wait until healthy (~1 min)

./restore.sh                    # restores docs/BD_ATLANTIS_SGI_V2_BEKO_23-11-2026.bak into AtlantisBeko
./run-inventory.sh              # catalogue of AtlantisBeko
./etl/run.sh --rebuild          # drops Beko, recreates it (ddl/v2), loads it, runs the controls → output/reprise.txt
node etl/export-documents.mjs   # photos, signatures and ID documents → output/documents/
./ddl/v2/test.sh                # tests of the rules carried by the schema; keeps no data

node ddl/v2/check-ddl.mjs               # model document ↔ DDL
./etl/colonnes.sh                       # Atlantis columns: loaded / technical / not placed
node mapping/build-coverage-matrix.mjs  # coverage of Atlantis tables and captured fields
./run-reconciliation.sh                 # Atlantis balances and positions → output/reconciliation.txt
```

The first line of `output/reprise.txt` names the source database and the date of the backup it holds.

## When BEKO sends a new backup

1. Put the `.bak` in `docs/` (a single-file backup).
2. To compare before switching: `./restore.sh <file.bak> AtlantisBeko_<date>`, then `ATLANTIS_DB=AtlantisBeko_<date> ./etl/run.sh --rebuild`. The same variable applies to `run-inventory.sh`, `run-reconciliation.sh`, `etl/colonnes.sh` and `etl/export-documents.mjs`. Pass it inline; do not leave it exported.
3. To make it the reference: `./restore.sh <file.bak>` replaces `AtlantisBeko`. Then run the usual commands above.

The backups of 7 October and 19 November 2026 and their databases were removed on 23 November 2026. Their load reports and reconciliations are kept in `output/` (`reprise_20261007.txt`, `reprise_20261119.txt`, `reconciliation_20261007.txt`, `reconciliation_20261119.txt`).
