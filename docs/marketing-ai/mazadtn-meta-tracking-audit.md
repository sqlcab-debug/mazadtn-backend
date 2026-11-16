# Audit tracking MazadTN pour Meta Ads (pilote X-ADV 750)

**Date : 2026-09-08 · READ-ONLY · Aucun code modifié · Aucun déploiement · Aucune campagne · Aucun budget**
KPI principal visé : **COST_PER_BIDDER**. Verrous `CAMPAIGN_EXECUTION_ENABLED` / `AD_SPEND_ENABLED` = **FALSE**.

> ⚠️ **Prix de réserve (52 000 TND) = CONFIDENTIEL.** Voir §10 : il est actuellement **exposé par l'API publique** (à corriger). Il n'est **pas** envoyé aux analytics/Pixel.

---

## 1. État actuel (preuves)
Le socle tracking existe déjà (frontend base44), config-driven et non bloquant :
- `src/lib/metaPixel.js` — Pixel Meta (init/track/PageView), **inerte sans `VITE_META_PIXEL_ID`**, chargement `async`, `track()` en try/catch (jamais bloquant).
- `src/lib/ga4.js` — GA4 (gtag), **inerte sans `VITE_GA4_MEASUREMENT_ID`**, Consent Mode v2, **filtre PII** (`gaEvent` supprime email/phone/name/token/iban/card/address…), `page_location` **sans query** (pas d'UTM/PII en clair).
- `src/lib/utm.js` — capture **first-touch** des 5 UTM → `localStorage.mzd_utm` (aucune PII, aucun réseau) + `getUtmForApi()`.
- `src/lib/consent.js` (+ `CookieBanner`, tests) — consentement RGPD ; Pixel/GA4 ne s'initialisent **que sous consentement** (`hasMarketingConsent` / `hasAnalyticsConsent`).
- `src/App.jsx` `AnalyticsTracker` — init consent-gated + `PageView`/`page_view` + mapping route→funnel à chaque navigation SPA.

## 2. Meta Pixel actuel
- `VITE_META_PIXEL_ID` **est injecté au build** (`buildspec-fe-cockpit-v2.yml` → `META_PIXEL_ID="4039478093018713"`). Le Pixel **se charge et émet donc en prod**, mais cet ID est le **placeholder faux / compte Meta bloqué** (cf. [[meta-pixel-deployed]]) → les événements partent dans le vide.
- **Événements Pixel réellement câblés** (tous **sans PII**) :
  | Event | Fichier | Déclencheur |
  |---|---|---|
  | `PageView` | App.jsx | chaque route (consent marketing) |
  | `ViewContent` | LotDetail.jsx:414 | page lot — `content_ids=[uuid]`, `content_name`, `value=currentBid` (pas de réserve) |
  | `CompleteRegistration` | RegisterPage.jsx:285 | inscription terminée — `content_name=accountType` |
  | `AddToCart` | BidPanel.jsx:399 | **après confirmation backend** de l'enchère — `value/currency`, pas au clic |
- `META_PIXEL_STATUS = PLACEHOLDER`.

## 3. GA4 actuel
- Code complet et propre, **mais `VITE_GA4_MEASUREMENT_ID` n'est PAS injecté** au build → **GA4 totalement inerte en prod**.
- Funnel prévu : `view_home/catalogue/lot/auction`, `sign_up_complete`, `bid_placed`, `purchase`… `login` **défini mais jamais appelé**.
- `GA4_STATUS = ABSENT` (prêt à activer via un Measurement ID).

## 4. Événements existants vs modèle cible

| Événement cible | Pixel | GA4 | Statut |
|---|---|---|---|
| ViewContent (page lot) | ✅ | ✅ view_lot | OK (GA4 inerte) |
| CompleteRegistration | ✅ | ✅ sign_up_complete | OK |
| Login | ❌ | ⚠️ défini non appelé | **GAP** |
| AuctionParticipation (1ʳᵉ participation vente) | ❌ | ❌ | **GAP** |
| **FirstBid** (1ʳᵉ enchère, backend-confirmée) | ❌ | ❌ | **GAP (critique KPI)** |
| BidPlaced | ✅ (AddToCart) | ✅ bid_placed | OK (backend-confirmé) mais nom standard |
| AuctionWon (adjudication) | ❌ | ❌ | **GAP** (côté serveur → CAPI, §12) |

## 5. Gaps
1. **`FirstBid` absent** — on ne distingue pas 1ʳᵉ enchère vs suivantes → `COST_PER_FIRST_BID` non calculable. *(critique)*
2. **`AuctionWon` absent** — adjudication décidée **côté serveur** → non captable de façon fiable par le Pixel navigateur (→ CAPI).
3. **`Login` / `AuctionParticipation` absents.**
4. **Attribution UTM incomplète** — les UTM vont dans `page_views` (niveau **visiteur** anonyme) mais **ne sont pas rattachés à `user`/`bid`** côté serveur → `COST_PER_BIDDER` pas attribuable bout-en-bout.
5. **Pas de vrai Pixel ID** (placeholder) ni de **GA4 Measurement ID**.
6. **CAPI absente** (server-side) → pertes dues aux ad-blockers, surtout sur les events serveur (FirstBid/AuctionWon).
7. **P0 SÉCURITÉ** — le **prix de réserve est exposé par l'API publique** (§10).

## 6. Architecture recommandée
- Garder le socle existant (metaPixel/ga4/utm/consent) — il est bon et fail-safe. **Ne pas dépendre du Pixel** pour le fonctionnement des enchères (déjà le cas).
- Ajouter les events manquants (`Login`, `AuctionParticipation`, `FirstBid`, `AuctionWon`) comme **custom events** Pixel + GA4, tous **PII-free**.
- Attribution serveur : rattacher l'UTM (`mzd_utm`) au compte à l'inscription et aux enchères → table d'attribution (module marketing isolé, cf. `zeely-pilot-audit.md`), **sans toucher au cœur transactionnel**.
- `AuctionWon` (et idéalement `FirstBid`/`BidPlaced`) via **Meta Conversions API** côté backend, avec `event_id` de déduplication.

## 7. Modèle d'événements (données autorisées uniquement)
| Event | Type | Données autorisées | Déclencheur |
|---|---|---|---|
| ViewContent | standard | lot_id, category, auction_id | page lot |
| CompleteRegistration | standard | account_type | inscription confirmée (backend) |
| Login | custom | method | login confirmé |
| AuctionParticipation | custom | auction_id | 1ʳᵉ participation à une vente |
| **FirstBid** | custom | lot_id, auction_id, value, currency | **backend confirme la 1ʳᵉ enchère acceptée** (jamais au clic) |
| BidPlaced | custom | lot_id, value, currency | enchère acceptée (backend) |
| AuctionWon | custom | lot_id, auction_id, value, currency | adjudication (server-side → CAPI) |

**Interdit dans TOUT event** : email, téléphone, nom/prénom, adresse, **prix de réserve**, token/JWT, user_id interne exploitable. (Le filtre GA4 le fait déjà ; à répliquer côté Pixel/CAPI.)

## 8. Attribution UTM
- Campagne : `utm_source=meta&utm_medium=paid_social&utm_campaign=xadv750_pilot` ; créatifs `utm_content=product_a|opportunity_b|urgency_c` (+ `utm_term` supporté).
- **Survie du parcours** (recommandé) : `mzd_utm` first-touch en **localStorage** (déjà là) **+** rattachement **serveur** : à l'inscription → stocker l'attribution sur le `user` ; à l'enchère → journaliser l'attribution du `bid` (via user ou `visitor_id`). Ne PAS dépendre de l'URL après navigation.
- Jointure funnel : `visitor_id` (cookie `mzd_vid`) relie `page_views` (UTM) → inscription → enchères.

## 9. RGPD / consentement
- Pixel + GA4 **chargés uniquement sous consentement** (`consent.js` + Consent Mode v2, `ad_storage/ad_user_data/ad_personalization = denied` par défaut).
- UTM capturés sans consentement = acceptable (5 champs non personnels, aucun réseau, aucun cookie tiers).
- À vérifier avant prod pub : état par défaut de la bannière (opt-in vs opt-out) conforme au marché visé.

## 10. Sécurité — ⚠️ FINDING P0 : prix de réserve exposé
- Les événements analytics/Pixel/GA4 **ne contiennent AUCUNE PII** ni le prix de réserve (vérifié) ✅.
- **MAIS** `GET /api/lots/by/:slug` (endpoint **public**) renvoie `reservePrice` en clair (ex. `"52000.000"` pour le X-ADV). `findActive`/`/lots/:id` exposent aussi l'entité `lot` avec `reservePrice`. → **N'importe quel visiteur peut lire le prix de réserve dans l'onglet réseau.** C'est une **fuite de confidentialité** (mine l'enchère : les enchérisseurs pourraient connaître la réserve).
- **Correctif recommandé (backend, hors périmètre de cet audit)** : **retirer `reservePrice`** (et tout champ confidentiel) de la sérialisation des endpoints **publics** ; ne le renvoyer qu'à admin/superviseur/propriétaire. À traiter **avant** d'envoyer du trafic payant.
- Bundle frontend : `VITE_*` ne contient que des valeurs publiques (Pixel ID public, API URL) — pas de secret. ✅

## 11. Performance
Déjà conforme : Pixel/GA4 en `async`, `track()`/`gaEvent()` en try/catch (erreur analytics ≠ erreur métier), enchères indépendantes du Pixel, aucun appel marketing bloquant. Si `facebook.com`/GA4 bloqués (ad-blocker) → l'app et les enchères fonctionnent normalement. ✅ (À conserver pour les nouveaux events + CAPI async côté serveur.)

## 12. Recommandation Conversions API (CAPI)
- **Recommandée = OUI**, mais **pas maintenant**. Priorité aux events **confirmés serveur** : `FirstBid`, `BidPlaced`, `AuctionWon` (surtout `AuctionWon`, purement serveur).
- Comparaison :
  | | Pixel navigateur seul | Pixel + CAPI |
  |---|---|---|
  | Top funnel (PageView/ViewContent/Registration) | suffisant | idem |
  | Events serveur (FirstBid/AuctionWon) | perdus si ad-blocker / pas côté navigateur | **fiables** |
  | Déduplication | — | via **`event_id`** commun navigateur+serveur |
- Règle : même `event_id` envoyé par le Pixel et la CAPI → Meta déduplique (évite double conversion).

## 13. Plan d'implémentation (aucune ligne écrite ici — pilote)
1. **P0** : retirer `reservePrice` des endpoints publics (backend). 
2. Injecter un **vrai `VITE_META_PIXEL_ID`** + un **`VITE_GA4_MEASUREMENT_ID`** (variables build ; valeurs fournies par l'humain).
3. Ajouter events manquants (`Login`, `AuctionParticipation`, `FirstBid`, `AuctionWon`) Pixel + GA4, PII-free, sur **confirmation backend**.
4. Attribution serveur UTM→user/bid (module marketing isolé).
5. (Plus tard) CAPI + `event_id` pour FirstBid/AuctionWon.
6. Générer les 3 URLs UTM + campagne Meta en **PAUSED** (aucune dépense).

## 14. Tests nécessaires
- Meta **Test Events** / **Pixel Helper** : PageView/ViewContent/CompleteRegistration/FirstBid émis, **sans PII**, `event_id` présent.
- Vérifier `reservePrice` **absent** des réponses publiques après correctif + absent de tout event.
- Consentement : refus → aucun script Meta/GA4 chargé ; acceptation → chargés.
- Attribution : UTM landing → conservé jusqu'à l'enchère (localStorage + serveur).
- Ad-blocker actif : enchères OK, aucune erreur métier.
- GA4 DebugView : lot_view/registration/first_bid/bid_placed/auction_won.

## 15. Rollback
- Tout est **flag/ID-driven** : retirer `VITE_META_PIXEL_ID` / `VITE_GA4_MEASUREMENT_ID` du build → Pixel + GA4 **redeviennent inertes** (aucun code à retirer). Les nouveaux events sont no-op sans ID.
- Correctif reserve = déploiement backend standard (rollback = task-def précédente).
- Aucune dépendance des enchères au tracking → un rollback tracking n'impacte jamais le métier.

---

## Verdict
```
META_PIXEL_STATUS               = PLACEHOLDER   (ID 4039478093018713 injecté mais faux/bloqué → remplacer)
GA4_STATUS                      = ABSENT        (code prêt/inerte ; VITE_GA4_MEASUREMENT_ID non fourni)
UTM_ATTRIBUTION_STATUS          = PARTIAL       (first-touch localStorage + page_views visiteur ; PAS joint user/bid serveur)
FIRST_BID_TRACKING_STATUS       = PARTIAL       (enchères trackées backend-confirmé, mais AUCUN event FirstBid distinct)
CAPI_RECOMMENDED                = YES           (FirstBid/BidPlaced/AuctionWon server-side + dedup event_id ; plus tard)
PII_EXPOSURE_DETECTED           = YES           (⚠️ prix de réserve exposé par l'API publique /lots ; PAS dans analytics)
TRACKING_IMPLEMENTATION_REQUIRED = YES          (Login/AuctionParticipation/FirstBid/AuctionWon + attribution serveur + vrais IDs + CAPI)
PRODUCTION_CHANGE_REQUIRED      = YES           (P0 reserve + IDs + events + attribution — RIEN fait ici, tout en attente)

CAMPAIGN_EXECUTION_ENABLED = FALSE
AD_SPEND_ENABLED           = FALSE
```

**STOP.** Aucun code modifié, aucun composant déployé, aucune campagne Meta créée, aucun compte publicitaire connecté, aucun budget dépensé. En attente de validation.
