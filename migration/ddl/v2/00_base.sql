-- BEKO — DDL version 2 (docs/MODELE_DONNEES_V2.md)
-- Base et schémas. La base Atlantis restaurée (AtlantisBeko) n'est jamais modifiée.
USE master;


GO
IF DB_ID(N'Beko') IS NULL
  CREATE DATABASE Beko;


GO
USE Beko;


GO
IF SCHEMA_ID(N'referentiel') IS NULL
  EXECUTE ('CREATE SCHEMA referentiel');

IF SCHEMA_ID(N'tenue') IS NULL
  EXECUTE ('CREATE SCHEMA tenue');

IF SCHEMA_ID(N'marche') IS NULL
  EXECUTE ('CREATE SCHEMA marche');

IF SCHEMA_ID(N'compta') IS NULL
  EXECUTE ('CREATE SCHEMA compta');

IF SCHEMA_ID(N'conformite') IS NULL
  EXECUTE ('CREATE SCHEMA conformite');

IF SCHEMA_ID(N'valorisation') IS NULL
  EXECUTE ('CREATE SCHEMA valorisation');

IF SCHEMA_ID(N'gestion') IS NULL
  EXECUTE ('CREATE SCHEMA gestion');

IF SCHEMA_ID(N'reporting') IS NULL
  EXECUTE ('CREATE SCHEMA reporting');

IF SCHEMA_ID(N'securite') IS NULL
  EXECUTE ('CREATE SCHEMA securite');

IF SCHEMA_ID(N'echange') IS NULL
  EXECUTE ('CREATE SCHEMA echange');

IF SCHEMA_ID(N'extranet') IS NULL
  EXECUTE ('CREATE SCHEMA extranet');

IF SCHEMA_ID(N'staging') IS NULL
  EXECUTE ('CREATE SCHEMA staging');