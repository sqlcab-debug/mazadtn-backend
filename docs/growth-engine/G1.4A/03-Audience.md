# G1.4A — 03 · Audience Engine

> **Objet** : ciblage **déterministe** des sujets. Un sujet correspond à une expérience s'il
> matche au moins une règle d'audience (ou aucune règle = tout le monde).

## 1. Types d'audience (Phase 4)

| Type | Correspondance |
|------|----------------|
| `all` | toujours |
| `new_users` | `ctx.isNewUser` |
| `active_buyers` | `ctx.isBuyer` |
| `active_sellers` | `ctx.isSeller` |
| `anonymous` | pas d'`userId` |
| `segment` | `ctx.segments` contient `config.segmentKey` |
| `country` | `ctx.country` = `config.country` (ou ∈ `config.countries`) |
| `language` | idem `config.language` / `config.languages` |
| `device` | idem `config.device` / `config.devices` |
| `region` | idem `config.region` / `config.regions` |

Égalités **insensibles à la casse** ; support d'une valeur unique ou d'une liste.

## 2. Contexte du sujet (`SubjectContext`)

`{ userId?, anonId?, isNewUser?, isBuyer?, isSeller?, country?, language?, device?, region?,
segments? }`. Fourni par le consommateur. Aucun accès métier requis par la plateforme.

## 3. Combinaison des règles

Plusieurs règles = **OR** (le sujet matche s'il satisfait **au moins une**). Aucune règle =
audience `all` (pas de restriction).

## 4. Déterminisme

`AudienceService` est **pur** (aucune I/O). Même contexte + mêmes règles → même résultat →
testable et reproductible. C'est un préalable au split de trafic (cf. `04`).

## 5. Intégration avec les segments (G1.2A)

Le type `segment` consomme les segments d'intérêt (`interest.*`) ou tout segment fourni dans
`ctx.segments`. La plateforme n'impose aucune source — le consommateur passe les segments
qu'il connaît (ex. depuis l'Interest Graph).
