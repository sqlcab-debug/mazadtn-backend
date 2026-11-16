# Audit — Campagne pilote Zeely / Meta pour le lot X-ADV 750

**Date : 2026-09-08 · READ-ONLY · Aucune campagne lancée · Aucun budget dépensé · Prod non modifiée**
Lot cible : `https://www.mazadtn.com/lot/xadv-750-re9eq` (id `02f43d14-c1f9-4593-b9f6-7e78f5ba2ef2`)

> Ce document est un **audit de faisabilité + plan de pilote**. Rien n'est déployé, rien n'est publié, aucun secret n'est écrit. Les deux verrous `CAMPAIGN_EXECUTION_ENABLED` et `AD_SPEND_ENABLED` restent **FALSE**.

---

## 1. Possibilités réelles de Zeely (avec preuves)

Zeely (`zeely.ai`, apps iOS/Android + web) est une **app AI marketing pour PME/e-commerce** : génération de créatifs, mini-sites, et lancement/gestion de pubs Meta **depuis l'app**.

| Capacité recherchée | Disponible ? | Preuve |
|---|---|---|
| API REST publique | **NON** | Aucune trace de doc développeur / endpoints (WebFetch du guide officiel : *"No evidence of public REST API, API keys, OAuth, or webhooks"*) |
| Documentation API | **NON** | Recherche : résultats = App Store / Google Play / blog produit, aucune doc dev |
| OAuth | **NON** | idem |
| Webhooks | **NON** | idem |
| Intégration Meta Ads | **OUI (dans l'app, manuel)** | *"Zeely integrates directly with Meta ad platforms so you can launch and manage campaigns for Facebook and Instagram"* ; *"your ad budget goes to Zeely account and then transferred to Meta ad account"* (l'utilisateur connecte **son propre** compte Meta) |
| Import depuis une URL / catalogue | **OUI (dans l'app)** | Shopify/WooCommerce/custom : Zeely importe produit + médias ; sinon saisie manuelle |
| Export des créatifs | **OUI** | *"use Zeely ad platforms output on TikTok, Google Ads, YouTube… by exporting or downloading your creatives"* |
| Automatisation navigateur | **Déconseillé / non supporté** | Aucune API → seule option « programmatique » serait piloter l'app (ToS risqués, fragile, non fiable). **Non retenu.** |

**Conclusion Zeely : outil 100 % MANUEL (dans l'app).** Utile pour **générer/exporter des créatifs**, mais **impossible à piloter par code** (ni créer un projet/campagne, ni importer une URL, ni lire les perfs via API).

Sources : [zeely.ai — guide complet](https://zeely.ai/blog/zeely-explained-in-a-complete-guide/) · [Zeely App Store](https://apps.apple.com/us/app/zeely-ai-marketing-platform/id1586861768) · [Zeely Google Play](https://play.google.com/store/apps/details?id=app.zeely.android)

## 2. APIs disponibles

- **Zeely : AUCUNE API.** (voir §1)
- **Meta Marketing API : OUI** — vraie API développeur (Graph API). Hiérarchie `Business Manager → Ad Account → Campaign → Ad Set → Ad` + **Insights API** (reporting) + **AdRules** (règles d'optimisation). Permet, par code : créer campagne/ad set/ad (y compris en statut **PAUSED**, sans dépense), définir le ciblage, attacher un créatif, lire les métriques.
  - Auth : **system user** dans Business Manager + **token** (scopes `ads_management` pour l'écriture, `ads_read`/`read_insights` pour la lecture) + **App développeur** + **Business verification** + **revue publicitaire** avant diffusion.
  - Sources : [Meta — Ads Insights API](https://developers.facebook.com/documentation/ads-commerce/marketing-api/insights) · [Guide Meta Marketing API 2026](https://adlibrary.com/posts/meta-marketing-api-guide-2026)
- **MazadTN : OUI (interne, lecture publique)** — `GET /api/lots/by/:slug` fournit les données réelles du lot ; `page_views` (déjà nettoyé des bots) sert de base à l'attribution funnel.

## 3. Limitations

- Zeely n'est **pas automatisable** : chaque étape (import, créatifs, audience, connexion Meta, budget, lancement) se fait **à la main dans l'app**.
- Meta : l'automatisation **écrit** des objets mais **ne peut pas décider de dépenser** — il faut un humain (autorisation budget), la **revue pub** Meta, et une **Business verification** valide.
- **Meta Pixel MazadTN actuellement FAUX / en pause** (cf. [[meta-pixel-deployed]]) → sans vrai Pixel, l'attribution Meta (LP Views, conversions) est incomplète. **Prérequis** : provisionner un vrai Pixel ID pour un pilote sérieux.
- Fenêtre de vente **serrée** : le lot clôture le **16/09/2026 10:00** (dans ~8 jours). Un pilote payant devrait tourner **avant** cette date, sinon la landing enverra vers un lot terminé.
- Aucun token / compte Meta n'est fourni ici → toute exécution est bloquée côté humain.

## 4. Architecture recommandée (module ISOLÉ — cœur MazadTN intact)

Aucune modification du cœur transactionnel. Si on industrialise, **module séparé** avec abstraction provider (MazadTN ne dépend jamais de Zeely) :

```
marketing/
  campaigns/     # définition de campagne (data/JSON), pas de logique métier enchère
  tracking/      # génération UTM + capture des params sur la landing
  analytics/     # funnel + KPIs (COST_PER_BIDDER) — lit page_views + users + bids
  providers/
    zeely/       # ZeelyProvider : NO-OP programmatique + helpers "assist manuel"
                 #   (prépare URL + copie + images à coller dans l'app ; import d'un export CSV de perfs)
    meta/        # MetaProvider : Meta Marketing API (create PAUSED, insights, rules)
```

```
MarketingProvider (interface)
   ├── ZeelyProvider   → surtout manuel (pas d'API) : sortie = brief + créatifs à charger dans l'app
   └── MetaProvider    → Meta Marketing API (préparation en PAUSED, lecture insights)
```

Principe : `campaigns/` + `tracking/` + `analytics/` sont **provider-agnostiques**. Un flag `CAMPAIGN_EXECUTION_ENABLED`/`AD_SPEND_ENABLED` (fail-closed, même mécanisme que Growth) garde toute écriture/dépense **OFF** par défaut.

## 5. Sécurité des identifiants

- **`.env` local NON versionné** — vérifié : `.gitignore` couvre `.env` / `.env.*` dans les deux repos (backend garde seulement `.env.example`).
- Variables prévues (uniquement si le mécanisme est officiellement supporté) :
  ```
  # Zeely : PAS d'API → ZEELY_API_KEY N/A (aucune clé n'existe). Laisser vide/absent.
  ZEELY_API_KEY=
  META_ACCESS_TOKEN=        # system-user token Meta (jamais commité)
  META_AD_ACCOUNT_ID=       # act_XXXXXXXX
  META_PIXEL_ID=            # vrai Pixel (celui actuel est faux/en pause)
  ```
- **Jamais** de mot de passe Facebook / Meta / Zeely — ni demandé, ni stocké, ni loggé. La connexion Meta se fait **par l'humain** (OAuth Meta officiel côté Business Manager), pas par saisie de mot de passe.
- Aucun secret dans Git / TS / scripts / doc / logs.

## 6. Stratégie campagne — X-ADV 750 (données RÉELLES MazadTN, rien d'inventé)

Source : `GET /api/lots/by/xadv-750-re9eq` (2026-09-08).

| Donnée | Valeur réelle |
|---|---|
| Titre | Honda **X-ADV 750** |
| Année | **2021** |
| Kilométrage | **24 500 km** |
| État | **excellent** ; « Bien entretenue + carte grise tunisienne disponible » |
| Localisation | **Zarzis, Médenine** |
| Prix de départ | **48 000 TND** |
| Pas d'enchère | 1 000 TND |
| Prix de réserve | 52 000 TND — **CONFIDENTIEL, NE PAS afficher dans les pubs** |
| Statut | active · **clôture 16/09/2026 10:00** |
| Traction | 34 vues · **0 enchère** |
| Vente | « Vente Véhicules & Motos » |

⚠️ Ne pas mettre dans les créatifs : le prix de réserve, ni le **numéro perso du vendeur** (présent dans la description) — le trafic doit aller vers **la page du lot**, MazadTN restant l'intermédiaire.

**3 angles créatifs (copie prête, à charger dans Zeely ou Meta) :**

- **A — PRODUIT** : « Honda X-ADV 750 (2021, 24 500 km, excellent état) aux enchères en Tunisie. Enchère de départ 48 000 TND — à Zarzis. »
- **B — OPPORTUNITÉ** : « Découvrez le X-ADV 750 proposé aux enchères sur MazadTN. Carte grise tunisienne, papiers en règle. Placez votre enchère. »
- **C — URGENCE** : « X-ADV 750 aux enchères — participez **avant la clôture du 16/09**. Enchérissez sur MazadTN. »

## 7. Tracking (UTM)

Landing : `https://www.mazadtn.com/lot/xadv-750-re9eq`
(⚠️ à vérifier avant lancement : que l'URL **slug** résout bien la fiche lot ; sinon utiliser l'URL canonique UUID `…/lot/02f43d14-c1f9-4593-b9f6-7e78f5ba2ef2`.)

Convention : `utm_source=meta&utm_medium=paid_social&utm_campaign=xadv750_pilot&utm_content=<creative_id>`

| Angle | URL de tracking |
|---|---|
| A | `…/lot/xadv-750-re9eq?utm_source=meta&utm_medium=paid_social&utm_campaign=xadv750_pilot&utm_content=A_produit` |
| B | `…/lot/xadv-750-re9eq?utm_source=meta&utm_medium=paid_social&utm_campaign=xadv750_pilot&utm_content=B_opportunite` |
| C | `…/lot/xadv-750-re9eq?utm_source=meta&utm_medium=paid_social&utm_campaign=xadv750_pilot&utm_content=C_urgence` |

Capture : le module `tracking/` lit les `utm_*` à l'arrivée sur la landing, les rattache au `visitor_id` (déjà présent, cookie `mzd_vid`), puis suit visitor → signup → auth → participation → enchère.

## 8. KPIs — funnel & mesure

Funnel : **Impression → clic pub → visite lot → inscription → authentification → participation → première enchère → enchérisseur gagnant.**

| KPI | Source |
|---|---|
| CTR, CPC, CPM, Landing Page Views | Meta Insights API |
| Signup Conversion Rate, Cost Per Signup | Meta (dépense) ÷ inscriptions attribuées (UTM→visitor→`users`) |
| Bidder Conversion Rate, **COST_PER_BIDDER** | dépense ÷ nb d'enchérisseurs uniques attribués (`bids`/`sale_registrations`) |
| Number of Bids, Cost Per First Bid | `bids` attribués |
| Revenue/Commission attribuable | commission MazadTN sur lots issus du trafic campagne |

**KPI PRINCIPAL = `COST_PER_BIDDER`** (pas les impressions/likes/clics). Objectif du pilote : mesurer combien coûte l'acquisition d'**un enchérisseur réel**.

## 9. Estimation du travail

| Bloc | Charge |
|---|---|
| Générateur UTM + capture landing (`tracking/`) | ~0,5 j |
| Attribution funnel + KPIs `COST_PER_BIDDER` (`analytics/`) | ~1,5–2 j (dépend d'un vrai Pixel + tables bids/registrations) |
| `MetaProvider` (create PAUSED + Insights, fail-closed) | ~2–3 j |
| `ZeelyProvider` (assist manuel : brief + export/import perfs CSV) | ~0,5 j |
| Créatifs (copie prête ; visuels à produire dans Zeely) | manuel |
| **Total industrialisation** | **~5–6 j** (module isolé, hors cœur) |
| **Pilote « à la main » (sans code)** | **~0,5 j** : créatifs Zeely + campagne Meta PAUSED + UTM |

## 10. Étapes nécessitant une action HUMAINE (obligatoire)

1. Fournir/valider : **App Meta développeur**, **Business verification**, **system-user token** (scopes ads), **Ad Account ID**, **vrai Pixel ID**. Aucun mot de passe — OAuth Meta officiel.
2. Décider et **autoriser le budget** (≤ 150 TND pilote / 500 TND global) — bascule des flags à `true` (hors de cet audit).
3. Connexion du compte Meta dans **Zeely** (si Zeely est utilisé pour les créatifs/diffusion) — dans l'app.
4. **Revue publicitaire Meta** (validation par Meta avant diffusion).
5. Vérifier la **landing** (résolution slug + affichage lot + 200) et la fenêtre de clôture (16/09).
6. Validation finale du plan (ce document) avant toute exécution.

---

## Verdict

```
ZEELY_INTEGRATION_FEASIBLE = NO      (aucune API/OAuth/webhook ; usage MANUEL dans l'app + export créatifs seulement)
META_AUTOMATION_FEASIBLE   = PARTIAL (Marketing API OK par code : create PAUSED + Insights + rules ;
                                      MAIS nécessite App+token+Business verification+revue pub + humain pour la dépense)
MAZADTN_CODE_CHANGE_REQUIRED = NO    (cœur transactionnel intact ; module marketing ISOLÉ optionnel si industrialisation)
CAMPAIGN_READY_FOR_REVIEW  = YES     (angles A/B/C sur données réelles, UTM, funnel, KPIs COST_PER_BIDDER prêts)
CAMPAIGN_EXECUTION_ENABLED = FALSE
AD_SPEND_ENABLED           = FALSE
```

**STOP.** Rien n'est déployé, aucune pub lancée, aucun budget engagé. En attente de validation humaine.
