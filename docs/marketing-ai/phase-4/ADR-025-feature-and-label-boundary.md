# ADR-025 — Frontière Features / Labels (PII & fuite)

**Statut** : Accepté (Phase 4).

## Décision
- **FeatureRegistry versionné** : source unique des features autorisées ; chaque feature déclare `piiRisk` et `leakageRisk`.
- **Interdits absolus en feature** : PII (email/tél/nom/adresse/IP/visitorId brut/RIB/tokens/PII légale) et valeurs FUTURE (finalBid/payment/settlement/finalCommission/winner/future bids).
- **Labels** calculés depuis l'issue future uniquement (`computeLabel`), jamais réinjectés en feature.
- FeatureSets versionnés (`*_V1`) pour reproductibilité + fingerprint dataset.

## Conséquences
- 0 PII dans le dataset (agrégats seulement ; `bidder_user_id` uniquement en COUNT DISTINCT).
- Rejet déterministe des features inconnues/interdites (`validateFeatureSet`).
- Reproductibilité : même FeatureSet + mêmes snapshots → même hash.
