# G3.0 — 00 · Audit (avant activation INTERNAL_ONLY)

**Sprint** : G3.0 — Internal-Only Activation
**Date** : 2026-07-09
**Nature** : **PREMIÈRE ACTIVATION RÉELLE** du Growth Engine, **strictement limitée aux comptes
internes**. Le public continue à voir **exactement** le site actuel.

---

## 1. Objectif & garantie de sûreté

Activer le moteur (flags ON) mais faire en sorte que **seuls** ADMIN / SUPER_ADMIN /
INTERNAL_TESTER / whitelist voient les recommandations. **La sûreté est garantie par
construction**, pas par une simple convention.

### Chaîne de décision (tracée dans le code)

`GET /api/growth/placements/homepage` (public, décode le JWT s'il est présent)
→ `PlacementService.resolve('homepage.recommended', ctx)` :
1. **GATE** : `growth.enabled` && `growth.placements.enabled` — sinon `disabled`.
2. **FeatureDecision.decide('homepage_recommended', ctx)** :
   - `growth.enabled` && `growth.experiments.enabled` — sinon `control`.
   - expérience `homepage_recommended` en `running` — sinon `control`.
   - **`isInternalTester(ctx)` → treatment** (bypass whitelist G2.3), **sinon** split de trafic.
   - trafic **0 %** → `out_of_traffic` → **control** (`enabled=false`).
3. Si `decision.enabled === false` → `resolve()` renvoie **`disabled:true, items:[]`**
   (`placement.service.ts:139-144`). **Le fallback catalogue n'est JAMAIS atteint** pour un
   utilisateur non-interne (le fallback est calculé **après** `decision.enabled` — ligne 164).

**Conclusion** : un visiteur public/anonyme (trafic 0 %, non-interne) reçoit **toujours**
`disabled / items:[]` → le composant Homepage rend `null` → **site identique**. Seul un interne
obtient `treatment` → recommandations.

## 2. Composants audités

| Composant | État | Vérification |
|-----------|------|--------------|
| **FeatureDecision** | ✅ | Gate flags + expérience running + bypass whitelist (G2.3) + split déterministe |
| **Whitelist** | ⚠️→✅ | `isInternalTester` couvre `internal_tester` + liste `growth.internalTesters`. **G3.0 ÉTEND** à `admin` + `super_admin` (exigence sprint) |
| **Homepage** | ✅ | `<GrowthPlacementSafe placementKey="homepage.recommended">` monté (G2.2), rend `null` si `disabled` ; token bearer envoyé si présent |
| **Placement Engine** | ✅ | `resolve()` : gate→FeatureDecision→Reco→fallback ; `disabled` avant fallback pour non-internes |
| **Recommendation Core** | ✅ | `recommend()/recommendAnonymous()` gated `growth.enabled && growth.recommendations.enabled` |
| **Telemetry** | ✅ | `growth_placement_telemetry` + endpoint public fire-and-forget (ignoré si OFF) |
| **Dashboard** | ✅ | Control Center G2.0 + Homepage Perso G2.2 + Production Readiness G2.3 |

## 3. Surface publique du site (exhaustif)

Le bundle **www** appelle **uniquement** `/growth/placements/*` (homepage/category/sale/search
/telemetry). Il **n'appelle jamais** `/me/recommendations`, `/me/interests`, `/me/alerts`.
→ **La seule surface de reco sur le site est le placement homepage**, qui renvoie `disabled` aux
non-internes. **Aucune autre exposition site.**

> Note : `/me/recommendations` (authentifié, non-admin) renverrait des données si appelé
> directement une fois `recommendations.enabled` ON — mais **aucun code du site ne l'appelle** →
> **aucune exposition sur le site**. C'est une API destinée (à terme) à tous les utilisateurs, pas
> un affichage. Hors périmètre de la contrainte « le public ne voit rien **sur le site** ».

## 4. Flags à basculer (activation INTERNAL_ONLY)

| Flag (`app_settings`) | Cible | Pourquoi |
|-----------------------|-------|----------|
| `growth.enabled` | **true** | Master switch |
| `growth.placements.enabled` | **true** | Placement Engine résout |
| `growth.recommendations.enabled` | **true** | Reco Core renvoie des items |
| `growth.interests.enabled` | **true** | Interest Graph alimente le scoring |
| `growth.experiments.enabled` | **true** | **Requis** — sinon FeatureDecision court-circuite (`platform_off`) et même les internes n'ont rien |

**Expérience** : `homepage_recommended` → `status='running'`, `traffic_percent=0` (INTERNAL_ONLY).

## 5. Flags qui RESTENT OFF (sûreté)

| Flag | Reste | Raison |
|------|-------|--------|
| `growth.alerts.enabled` | **OFF** | Aucun envoi d'email/notification (Smart Alerts inerte) |
| `growth.seoEngine.enabled` | **OFF** | Aucun impact SEO |
| `growth.monitorOnly` | **true** (défaut) | Aucune action externe (email/CRM/analytics) — ne gate pas le chemin placement/reco |
| `growth.externalCalls` | **OFF** | Aucun appel externe réel |

## 6. Rollback (instantané)

N'importe lequel de ces leviers coupe l'affichage en **≤ 5 s** (cache flags), **sans
redéploiement** :
1. `growth.enabled` → false (kill-switch global) ;
2. `homepage_recommended` → `paused` / trafic 0 % ;
3. Guard rail / rollback auto de la plateforme d'expérimentation (G1.4A).

## 7. Verdict d'audit

**Prêt pour l'activation INTERNAL_ONLY.** La seule modification de code requise est l'extension de
`isInternalTester` aux rôles `admin`/`super_admin`. Tout le reste est déjà en place. La garantie
« le public ne voit rien » est **structurelle** et sera **vérifiée en direct** (requête anonyme →
`disabled:true`) après activation.
