# G1.3 — 05 · Feedback (squelette)

> **Objet** : poser le **squelette** de collecte de feedback. En G1.3 : écriture **si
> disponible**, **pas** encore de boucle d'apprentissage automatique.

## 1. Types (liste blanche)

`viewed`, `clicked`, `ignored`, `saved`, `bid_started`, `bid_placed`, `converted`.

## 2. Endpoint

`POST /api/growth/recommendations/feedback` — **gated** (`activation.enabled`), **sanitizé**,
**sans PII**. Corps : `{ feedbackType, lotId?, saleId?, exposureId?, context? }`.

- Décodage best-effort du JWT → `user_id` (ou null pour anonyme).
- `feedbackType` hors liste blanche → **400**.
- Les ids non-UUID sont **ignorés** (mis à null) — défense en profondeur.
- Écrit dans `growth_recommendation_feedback` (`shadow=true`).

## 3. Invariants

- **Gaté** : si `activation` OFF → `{ recorded:false }`, aucune écriture.
- **Aucune PII** : uniquement des identifiants (UUID validés) + un type + un contexte court.
- **Pas d'apprentissage** : aucune modification des poids ni des scores en G1.3. Les données
  serviront à une **boucle future** (hors périmètre).
- **Ne casse rien** : une écriture en échec → `{ recorded:false }`, jamais d'exception 500.

## 4. Observabilité

`FeedbackService.getStats()` → `{ recorded, rejected }`. Dashboard :
`GET /api/admin/growth/recommendations/activation/feedback` (agrégat par type) → **taux de
feedback shadow**.

## 5. Suite (hors G1.3)

Corréler feedback ↔ expositions (`exposure_id`) pour mesurer le CTR shadow, puis — plus tard —
alimenter un ré-ordonnancement ou un scorer ML (via le token `RECOMMENDATION_SCORER`).
