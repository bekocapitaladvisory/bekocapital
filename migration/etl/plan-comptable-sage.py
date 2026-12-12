#!/usr/bin/env python3
"""Écrit le bloc #plan de etl/45_plan_comptable_beko.sql à partir de l'export « Liste des comptes » de Sage.

Usage : python3 etl/plan-comptable-sage.py [fichier.xlsx]
Par défaut : docs/PLAN COMPTABLE OHADA BEKO.xlsx. Bibliothèque standard seulement.
Le fichier attendu a une feuille, un en-tête « Type | N°compte | Intitulé du compte | Nature de compte »,
puis une ligne par compte.
"""
import re
import sys
import zipfile
import xml.etree.ElementTree as ET
from pathlib import Path

RACINE = Path(__file__).resolve().parent.parent
SOURCE = Path(sys.argv[1]) if len(sys.argv) > 1 else RACINE.parent / 'docs' / 'PLAN COMPTABLE OHADA BEKO.xlsx'
CIBLE = RACINE / 'etl' / '45_plan_comptable_beko.sql'
DEBUT, FIN = '-- DÉBUT DU PLAN GÉNÉRÉ', '-- FIN DU PLAN GÉNÉRÉ'
NS = '{http://schemas.openxmlformats.org/spreadsheetml/2006/main}'
EN_TETE = ['Type', 'N°compte', 'Intitulé du compte', 'Nature de compte']


def lignes(xlsx):
    z = zipfile.ZipFile(xlsx)
    partages = []
    if 'xl/sharedStrings.xml' in z.namelist():
        partages = [''.join(t.text or '' for t in si.iter(NS + 't')) for si in ET.fromstring(z.read('xl/sharedStrings.xml'))]
    feuilles = [n for n in z.namelist() if re.fullmatch(r'xl/worksheets/sheet\d+\.xml', n)]
    if len(feuilles) != 1:
        sys.exit(f'Une seule feuille attendue, {len(feuilles)} trouvées.')
    for r in ET.fromstring(z.read(feuilles[0])).iter(NS + 'row'):
        valeurs = {}
        for c in r:
            col = re.match(r'[A-Z]+', c.get('r')).group(0)
            v = c.find(NS + 'v')
            if v is not None:
                valeurs[col] = partages[int(v.text)] if c.get('t') == 's' else v.text
            elif c.find(NS + 'is') is not None:
                valeurs[col] = ''.join(t.text or '' for t in c.find(NS + 'is').iter(NS + 't'))
        yield [valeurs.get(col, '').strip() for col in 'ABCD']


def sql(texte):
    return "N'" + texte.replace("'", "''") + "'"


comptes, apres_en_tete = [], False
for l in lignes(SOURCE):
    if l == EN_TETE:
        apres_en_tete = True
        continue
    if not apres_en_tete or not any(l):
        continue
    type_sage, numero, libelle, nature = l
    if not re.fullmatch(r'\d+', numero) or type_sage not in ('Total', 'Détail') or not libelle or not nature:
        sys.exit(f'Ligne inattendue : {l}')
    comptes.append((numero, type_sage, libelle, nature))

if not apres_en_tete:
    sys.exit("En-tête « Type | N°compte | Intitulé du compte | Nature de compte » introuvable.")
numeros = [c[0] for c in comptes]
if len(set(numeros)) != len(numeros):
    sys.exit('Deux comptes portent le même numéro.')

bloc = [DEBUT, f'-- {len(comptes)} comptes, lus dans {SOURCE.name}.']
for i in range(0, len(comptes), 500):
    paquet = comptes[i:i + 500]
    bloc.append('INSERT #plan (numero, type_sage, libelle, nature_sage) VALUES')
    bloc += [f"  ({sql(n)}, {sql(t)}, {sql(l)}, {sql(na)})" + (';' if j == len(paquet) - 1 else ',')
             for j, (n, t, l, na) in enumerate(paquet)]
bloc.append(FIN)

script = CIBLE.read_text(encoding='utf-8')
a, b = script.index(DEBUT), script.index(FIN) + len(FIN)
CIBLE.write_text(script[:a] + '\n'.join(bloc) + script[b:], encoding='utf-8')
print(f'{len(comptes)} comptes écrits dans {CIBLE.relative_to(RACINE.parent)}.')
