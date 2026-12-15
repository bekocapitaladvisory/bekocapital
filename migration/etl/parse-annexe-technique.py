#!/usr/bin/env python3
"""Génère le bloc SQL de chargement depuis l'extrait texte de l'annexe technique BEKO (25 nov. 2026)."""
from __future__ import annotations

import json
import re
import sys
import unicodedata
from pathlib import Path

AUTEUR = "annexe_technique_20261125"
DATE_DEBUT = "2026-11-25"
ROOT = Path(__file__).resolve().parents[2]
EXTRACT = ROOT / "migration/output/annexe_technique_extract.txt"
OUT_SQL = Path(__file__).resolve().parent / "46_annexe_technique_beko.sql"

CRITICITES = ("Bloquante", "Critique", "Majeure", "Information")
PROFILS = {
    "BO": "BACK_OFFICE",
    "MO": "MIDDLE_OFFICE",
    "RCCI": "CONFORMITE",
    "CPT": "COMPTABILITE",
    "DG": "DIRECTION",
    "INF": "EQUIPE_INFORMATIQUE",
    "GES": "GERANT",
    "CLI": "CLIENT",
    "FO": "FRONT_OFFICE",
}


def esc(s: str) -> str:
    return s.replace("'", "''")


def sans_ligatures(s: str) -> str:
    return s.replace("ﬁ", "fi").replace("ﬂ", "fl").replace("ﬀ", "ff")


def code_famille(libelle: str) -> str:
    ascii_ = unicodedata.normalize("NFKD", libelle).encode("ascii", "ignore").decode()
    return re.sub(r"[^A-Z0-9]+", "_", ascii_.upper()).strip("_")[:64]


def _section(text: str, start_pat: str, end_pat: str) -> str:
    sm = re.search(start_pat, text)
    em = re.search(end_pat, text[sm.start() :]) if sm else None
    if not sm or not em:
        raise SystemExit(f"Section introuvable : {start_pat!r} … {end_pat!r}")
    return text[sm.start() : sm.start() + em.start()]


def parse_alr(text: str) -> tuple[list[dict], list[tuple[str, str, int]]]:
    """Règles ALR et familles (code, libellé, ordre) : chaque règle appartient au § 2.4.n qui la précède."""
    chunk = sans_ligatures(_section(text, r"2\.4 Catalogue des déclencheurs", r"2\.5 Écran de con.+guration des alertes"))
    familles: list[tuple[str, str, int]] = []
    famille_courante = "GENERAL"
    raw: list[tuple[str, str, str]] = []
    cur_code = cur_text = None
    for line in chunk.split("\n"):
        line = line.strip()
        m = re.match(r"^2\.4\.(\d+)\s+(.+)$", line)
        if m:
            if cur_code:
                raw.append((cur_code, famille_courante, cur_text or ""))
                cur_code = cur_text = None
            famille_courante = code_famille(m.group(2))
            familles.append((famille_courante, m.group(2).strip(), int(m.group(1))))
            continue
        if not line or line.startswith("Réf.") or line.startswith("---"):
            continue
        m = re.match(r"^(ALR-\d{3})\s+(.*)", line)
        if m:
            if cur_code:
                raw.append((cur_code, famille_courante, cur_text or ""))
            cur_code, cur_text = m.group(1), m.group(2).strip()
        elif cur_code and not line.startswith("Annexe technique"):
            cur_text = f"{cur_text} {line}".strip()
    if cur_code:
        raw.append((cur_code, famille_courante, cur_text or ""))

    rows: list[dict] = []
    for code, famille, rest in raw:
        crit = next((c for c in CRITICITES if re.search(rf"\b{c}\b", rest)), "Information")
        profils = [PROFILS[k] for k in PROFILS if re.search(rf"\b{k}\b", rest)]
        effet = "Aucun"
        if re.search(r"\bRefus\b", rest):
            effet = "Refus"
        elif "Validation" in rest:
            effet = "Validation renforcée"
        elif "bloqu" in rest.lower():
            effet = "Bloqué"
        nature = "SURVEILLANCE"
        if crit == "Bloquante":
            nature = "CONTROLE_BLOQUANT"
        elif "échéance" in rest.lower() or "Echéance" in rest:
            nature = "ECHEANCE"
        libelle = rest
        for c in CRITICITES:
            idx = libelle.find(c)
            if idx > 20:
                libelle = libelle[:idx].strip(" ,;")
                break
        libelle = re.sub(r"\s+", " ", libelle)[:255]
        rows.append(
            {
                "code": code,
                "famille": famille[:64],
                "libelle": libelle,
                "condition": rest[:3500],
                "criticite": crit.upper(),
                "nature": nature,
                "effet": effet[:128],
                "bloquant": 1 if crit == "Bloquante" else 0,
                "profils": profils,
            }
        )
    return rows, familles


def parse_flx(text: str) -> list[dict]:
    chunk = _section(text, r"FLX-001 Fichier", r"3\.3 Conventions communes")
    seen: set[str] = set()
    rows: list[dict] = []
    for line in chunk.split("\n"):
        m = re.match(
            r"^(FLX-\d{3})\s+(.+?)\s+(BVMAC|BRVM|Place|Prestataire|Interne|BEAC|UMOA|Dépositaire|Banques|Agences|Émetteur|Sociétés|Fournisseur|COSUMAF|AMF|Administration|Logiciel|Clients|Régulateur|CAA|ANIF|Dépositaire,)(.*)$",
            line.strip(),
        )
        if not m:
            m2 = re.match(r"^(FLX-\d{3})\s+(.+)$", line.strip())
            if not m2:
                continue
            code = m2.group(1)
            rest = m2.group(2)
            interlocuteur = ""
            sens = "IMPORT"
            freq = ""
            prio = ""
            if "Émis" in rest:
                sens = "EXPORT"
            elif "Reçu" in rest:
                sens = "IMPORT"
            pr = re.search(r"\bP([123])\b", rest)
            if pr:
                prio = f"P{pr.group(1)}"
            ref = re.search(r"(EXI-\d{3}|EXF-\d{3})", rest)
            libelle = rest.split(" Reçu")[0].split(" Émis")[0].strip()
        else:
            code = m.group(1)
            libelle = m.group(2).strip()
            interlocuteur = (m.group(3) + (m.group(4) or "")).strip().rstrip(",")
            rest = m.group(4) or ""
            sens = "EXPORT" if "Émis" in rest else "IMPORT"
            prio_m = re.search(r"\bP([123])\b", rest)
            prio = f"P{prio_m.group(1)}" if prio_m else ""
            freq = rest.split("Reçu")[-1].split("Émis")[-1].split("EXI")[0].strip() if rest else ""
        if code in seen:
            continue
        seen.add(code)
        rows.append(
            {
                "code": code,
                "libelle": libelle[:255],
                "interlocuteur": (interlocuteur or "")[:128],
                "sens": sens,
                "frequence": (freq or "")[:64],
                "priorite": prio,
            }
        )
    rows.sort(key=lambda r: r["code"])
    return rows


MODES = [
    ("NP", "Nominatif pur", 0, "Émetteur", 0, None),
    ("NA", "Nominatif administré", 1, "Émetteur, reproduit par la société", 1, None),
    ("PO", "Au porteur", 1, "Société", 1, None),
    ("TPI", "Au porteur identifiable", 1, "Société", 1, None),
    ("REG", "Titre non coté, registre tenu par la société", 1, "Société", 1, None),
    ("PHY", "Titre physique en cours de dématérialisation", 0, "Société", 0, None),
    ("HCO", "Hors conservation, teneur de compte tiers", 0, "Tiers", 0, None),
]

SEGR = [
    ("CP", "Compte propre", 1),
    ("CCL", "Compte de la clientèle", 1),
    ("IND", "Comptes individualisés", 1),
    ("NEG", "Compte de négociation", 1),
    ("INDISPO", "Titres indisponibles", 1),
    ("ATT", "Comptes d'attente", 1),
    ("EMT", "Comptes de l'émetteur", 1),
]


def gen_sql(alr: list[dict], familles: list[tuple[str, str, int]], flx: list[dict]) -> str:
    lines = [
        "-- Chargement annexe technique BEKO (alertes ALR, flux FLX, modes DET) — généré par parse-annexe-technique.py",
        "USE Beko;",
        "SET NOCOUNT ON;",
        "SET XACT_ABORT ON;",
        "",
        "BEGIN TRANSACTION;",
        "",
        "-- Domaines de listes",
        "INSERT referentiel.liste_domaine (code_domaine, libelle) ",
        "SELECT v.code_domaine, v.libelle FROM (VALUES",
        " (N'CRITICITE_ALERTE', N'Criticité d''une alerte'),",
        " (N'FAMILLE_ALERTE', N'Famille du catalogue d''alertes'),",
        " (N'NATURE_ALERTE', N'Nature d''une règle d''alerte'),",
        " (N'MODE_DETENTION', N'Mode de détention des titres'),",
        " (N'NIVEAU_SEGREGATION', N'Niveau de ségrégation chez le dépositaire'),",
        " (N'PRIORITE_FLUX', N'Priorité d''un flux de fichier')",
        ") v(code_domaine, libelle)",
        "WHERE NOT EXISTS (SELECT 1 FROM referentiel.liste_domaine d WHERE d.code_domaine = v.code_domaine);",
        "",
    ]

    for dom, vals in [
        (
            "CRITICITE_ALERTE",
            [("BLOQUANTE", "Bloquante", 1), ("CRITIQUE", "Critique", 2), ("MAJEURE", "Majeure", 3), ("INFORMATION", "Information", 4)],
        ),
        (
            "NATURE_ALERTE",
            [
                ("CONTROLE_BLOQUANT", "Contrôle bloquant", 1),
                ("CONTROLE_DEROGEABLE", "Contrôle dérogeable", 2),
                ("SURVEILLANCE", "Surveillance", 3),
                ("ECHEANCE", "Échéance", 4),
            ],
        ),
        ("PRIORITE_FLUX", [("P1", "Indispensable", 1), ("P2", "Court terme", 2), ("P3", "Évolution", 3)]),
    ]:
        for code, lib, ordre in vals:
            lines.append(
                f"IF NOT EXISTS (SELECT 1 FROM referentiel.liste_valeur WHERE code_domaine=N'{dom}' AND code=N'{esc(code)}') "
                f"INSERT referentiel.liste_valeur (code_domaine,code,libelle,ordre,actif,cree_par) "
                f"VALUES (N'{dom}',N'{esc(code)}',N'{esc(lib)}',{ordre},1,N'{AUTEUR}');"
            )

    lines.append("")
    lines.append("-- Modes de détention (DET-010)")
    for code, lib, cons, reg, dg, _dep in MODES:
        lines.append(
            f"IF NOT EXISTS (SELECT 1 FROM referentiel.mode_detention WHERE code=N'{code}') "
            f"INSERT referentiel.mode_detention (code,libelle,conserve_par_societe,registre_tenu_par,droits_de_garde,code_depositaire,cree_par) "
            f"VALUES (N'{code}',N'{esc(lib)}',{cons},N'{esc(reg)}',{dg},NULL,N'{AUTEUR}');"
        )
        lines.append(
            f"IF NOT EXISTS (SELECT 1 FROM referentiel.liste_valeur WHERE code_domaine=N'MODE_DETENTION' AND code=N'{code}') "
            f"INSERT referentiel.liste_valeur (code_domaine,code,libelle,ordre,actif,cree_par) "
            f"VALUES (N'MODE_DETENTION',N'{code}',N'{esc(lib)}',"
            f"{['NP','NA','PO','TPI','REG','PHY','HCO'].index(code)+1},1,N'{AUTEUR}');"
        )

    lines.append("")
    lines.append("-- Niveaux de ségrégation (DET-006)")
    for code, lib, ordre in SEGR:
        lines.append(
            f"IF NOT EXISTS (SELECT 1 FROM referentiel.liste_valeur WHERE code_domaine=N'NIVEAU_SEGREGATION' AND code=N'{code}') "
            f"INSERT referentiel.liste_valeur (code_domaine,code,libelle,ordre,actif,cree_par) "
            f"VALUES (N'NIVEAU_SEGREGATION',N'{code}',N'{esc(lib)}',{ordre},1,N'{AUTEUR}');"
        )

    lines.append("")
    lines.append("-- Familles d'alertes (annexe § 2.4.1 à 2.4.16)")
    for fam, lib, ordre in familles:
        lines.append(
            f"IF NOT EXISTS (SELECT 1 FROM referentiel.liste_valeur WHERE code_domaine=N'FAMILLE_ALERTE' AND code=N'{esc(fam)}') "
            f"INSERT referentiel.liste_valeur (code_domaine,code,libelle,ordre,actif,cree_par) "
            f"VALUES (N'FAMILLE_ALERTE',N'{esc(fam)}',N'{esc(lib)}',{ordre},1,N'{AUTEUR}');"
        )
        lines.append(
            f"UPDATE referentiel.liste_valeur SET libelle=N'{esc(lib)}', ordre={ordre} "
            f"WHERE code_domaine=N'FAMILLE_ALERTE' AND code=N'{esc(fam)}' AND (libelle<>N'{esc(lib)}' OR ordre<>{ordre});"
        )

    lines.append("")
    lines.append("-- Catalogue ALR (version 1)")
    for r in alr:
        param = json.dumps({"source": "Annexe technique 25/11/2026"}, ensure_ascii=False)
        lines.append(
            f"IF NOT EXISTS (SELECT 1 FROM referentiel.alerte_regle WHERE code=N'{r['code']}' AND version=1) "
            f"INSERT referentiel.alerte_regle (code,libelle,famille,nature,condition_texte,criticite,effet,bloquant,version,"
            f"date_debut,actif,parametres,cree_par) VALUES ("
            f"N'{r['code']}',N'{esc(r['libelle'])}',N'{esc(r['famille'])}',N'{r['nature']}',N'{esc(r['condition'])}',"
            f"N'{r['criticite']}',N'{esc(r['effet'])}',{r['bloquant']},1,'{DATE_DEBUT}',1,N'{esc(param)}',N'{AUTEUR}');"
        )

    lines.append("")
    lines.append("-- Rattachement des règles déjà chargées à leur famille (les premiers chargements les mettaient toutes dans la dernière)")
    lines.append("UPDATE r SET famille = v.famille, modifie_le = SYSUTCDATETIME(), modifie_par = N'" + AUTEUR + "'")
    lines.append("FROM referentiel.alerte_regle r JOIN (VALUES")
    lines.append(",\n".join(f" (N'{r['code']}', N'{esc(r['famille'])}')" for r in alr))
    lines.append(") v(code, famille) ON v.code = r.code")
    lines.append("WHERE r.famille <> v.famille;")

    lines.append("")
    lines.append("-- Destinataires par défaut (profils BEKO)")
    for r in alr:
        if not r["profils"]:
            continue
        for p in r["profils"]:
            lines.append(
                f"IF EXISTS (SELECT 1 FROM referentiel.alerte_regle WHERE code=N'{r['code']}' AND version=1) "
                f"AND EXISTS (SELECT 1 FROM securite.profil WHERE code=N'{p}') "
                f"AND NOT EXISTS (SELECT 1 FROM referentiel.alerte_regle_destinataire d "
                f"JOIN referentiel.alerte_regle r ON r.id=d.id_alerte_regle "
                f"WHERE r.code=N'{r['code']}' AND r.version=1 AND d.code_profil=N'{p}') "
                f"INSERT referentiel.alerte_regle_destinataire (id_alerte_regle,code_profil,cree_par) "
                f"SELECT r.id,N'{p}',N'{AUTEUR}' FROM referentiel.alerte_regle r WHERE r.code=N'{r['code']}' AND r.version=1;"
            )

    lines.append("")
    lines.append("-- Flux FLX et formats de fichier")
    for f in flx:
        type_flux = re.sub(r"[^A-Z0-9_]", "_", f["libelle"].upper())[:64]
        desc = f"{f['interlocuteur']} — {f['frequence']}".strip(" —")
        lines.append(
            f"IF NOT EXISTS (SELECT 1 FROM echange.flux_referentiel WHERE code=N'{f['code']}') "
            f"INSERT echange.flux_referentiel (code,libelle,interlocuteur,sens,frequence,priorite,actif,cree_par) "
            f"VALUES (N'{f['code']}',N'{esc(f['libelle'])}',N'{esc(f['interlocuteur'])}',N'{f['sens']}',"
            f"NULLIF(N'{esc(f['frequence'])}',''),NULLIF(N'{f['priorite']}',''),1,N'{AUTEUR}');"
        )
        lines.append(
            f"IF NOT EXISTS (SELECT 1 FROM echange.format_fichier WHERE code=N'{f['code']}') "
            f"INSERT echange.format_fichier (code,type_flux,sens,description,version,cree_par) "
            f"VALUES (N'{f['code']}',N'{esc(type_flux)}',N'{'IMPORT' if f['sens']=='IMPORT' else 'EXPORT'}',"
            f"N'{esc(desc)}',N'1.0',N'{AUTEUR}');"
        )
        lines.append(
            f"UPDATE echange.flux_referentiel SET id_format_fichier = (SELECT id FROM echange.format_fichier WHERE code=N'{f['code']}') "
            f"WHERE code=N'{f['code']}' AND id_format_fichier IS NULL;"
        )

    lines.append("")
    lines.append("-- Scénarios LAB-FT paramétrés (annexe §2.4.12)")
    scenarios = [
        ("LABFT_SEUIL_DECLARATIF", "Seuil déclaratif espèces", "MONTANT_INHABITUEL", 5_000_000, None, None, None),
        ("LABFT_FRACTIONNEMENT_5J", "Fractionnement sur 5 jours", "FRACTIONNEMENT", 5_000_000, None, 5, 3),
        ("LABFT_REACTIVATION_DORMANT", "Réactivation compte dormant", "COMPTE_INACTIF_REACTIVE", None, None, 730, 1),
        ("LABFT_FILTRAGE_SANCTIONS", "Correspondance liste sanctions", "OPERATION_SENSIBLE", None, None, None, None),
    ]
    for code, lib, typ, montant, cpt, jours, nb in scenarios:
        param = None
        if code == "LABFT_FILTRAGE_SANCTIONS":
            param = json.dumps({"seuil_similarite_pct": 85}, ensure_ascii=False)
        mp = f"N'{esc(param)}'" if param else "NULL"
        ms = str(montant) if montant is not None else "NULL"
        pj = str(jours) if jours is not None else "NULL"
        pn = str(nb) if nb is not None else "NULL"
        lines.append(
            f"IF NOT EXISTS (SELECT 1 FROM conformite.scenario_alerte WHERE code=N'{code}' AND date_debut='{DATE_DEBUT}') "
            f"INSERT conformite.scenario_alerte (code,libelle,type_scenario,montant_seuil,periode_jours,nombre_operations,"
            f"parametres,date_debut,actif,cree_par) VALUES ("
            f"N'{code}',N'{esc(lib)}',N'{typ}',{ms},{pj},{pn},{mp},'{DATE_DEBUT}',1,N'{AUTEUR}');"
        )

    lines.append("")
    lines.append("-- Seuils de validation hiérarchique ARB-08 (ALR-014, ALR-015)")
    lines.extend(
        [
            f"IF NOT EXISTS (SELECT 1 FROM referentiel.regle_gestion WHERE code_regle=N'VALIDATION_HIERARCHIQUE_N1' AND date_debut='{DATE_DEBUT}') "
            f"INSERT referentiel.regle_gestion (code_regle,entite,critere,date_debut,cree_par) "
            f"VALUES (N'VALIDATION_HIERARCHIQUE_N1',N'OPERATION',N'Montant > 50 000 000 XAF','{DATE_DEBUT}',N'{AUTEUR}');",
            f"IF NOT EXISTS (SELECT 1 FROM referentiel.regle_gestion WHERE code_regle=N'VALIDATION_HIERARCHIQUE_DG' AND date_debut='{DATE_DEBUT}') "
            f"INSERT referentiel.regle_gestion (code_regle,entite,critere,date_debut,cree_par) "
            f"VALUES (N'VALIDATION_HIERARCHIQUE_DG',N'OPERATION',N'Montant > 250 000 000 XAF','{DATE_DEBUT}',N'{AUTEUR}');",
            "",
            "COMMIT TRANSACTION;",
            "GO",
            "",
            f"DECLARE @alr INT=(SELECT COUNT(*) FROM referentiel.alerte_regle WHERE cree_par=N'{AUTEUR}');",
            f"DECLARE @flx INT=(SELECT COUNT(*) FROM echange.flux_referentiel WHERE cree_par=N'{AUTEUR}');",
            f"DECLARE @det INT=(SELECT COUNT(*) FROM referentiel.mode_detention WHERE cree_par=N'{AUTEUR}');",
            "PRINT CONCAT(N'Annexe technique : ', @alr, N' règles ALR, ', @flx, N' flux FLX, ', @det, N' modes de détention.');",
        ]
    )
    return "\n".join(lines)


def main() -> None:
    text = EXTRACT.read_text(encoding="utf-8")
    alr, familles = parse_alr(text)
    flx = parse_flx(text)
    if len(alr) < 140:
        print(f"Attention : seulement {len(alr)} règles ALR extraites.", file=sys.stderr)
    if len(familles) != 16:
        print(f"Attention : {len(familles)} familles d'alertes extraites au lieu de 16.", file=sys.stderr)
    if len(flx) < 30:
        print(f"Attention : seulement {len(flx)} flux FLX extraits.", file=sys.stderr)
    header = (
        "-- 46_annexe_technique_beko.sql — Annexe du 25 novembre 2026 (Q-17, Q-24, Q-33).\n"
        "-- Ne pas modifier le bloc généré : relancer parse-annexe-technique.py après mise à jour du PDF.\n\n"
    )
    OUT_SQL.write_text(header + gen_sql(alr, familles, flx), encoding="utf-8")
    print(f"Écrit {OUT_SQL.name} : {len(alr)} ALR en {len(familles)} familles, {len(flx)} FLX.")


if __name__ == "__main__":
    main()