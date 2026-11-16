# PREPROD — 07 · Data Policy (§33-§38)

## Options (§33)
A. **Fixtures** contrôlées · B. **dataset anonymisé** dérivé prod (si pipeline homologué) · C. **synthétique** réaliste. Jamais de copie **brute** PII PROD (§33/§47).

## Anonymisation (§34/§35)
Réutiliser `scripts/anonymize-nonprod.js` (fail-closed ; impossible à exécuter destructivement sur PROD). Après import anonymisé : email/tél fictifs, noms/adresses masqués, tokens/RIB/secrets de paiement **supprimés/neutralisés**, **sinks d'envoi OFF**.

## Aucun contact client réel (§36)
PREPROD : email **OFF**, SMS **OFF**, push **OFF** (sauf sink de test explicitement isolé).

## Seed pour la représentativité temporelle (§37/§38)
Dataset permettant : ventes/lots actifs, vues, favoris, inscriptions, enchérisseurs, enchères, outcomes — **sans PII réelle**. Cible **≥ 60 lots** (raisonnable) pour observer plusieurs checkpoints. **Ne prétend pas** représenter PROD statistiquement (§38).

## État actuel
Aucun PREPROD → **aucune donnée chargée** dans cette phase. Politique appliquée à la création.
