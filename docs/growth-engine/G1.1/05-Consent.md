# G1.1 — 05 · Consentement

> **Objet** : aucune alerte ne peut être marquée éligible sans **consentement** du canal.
> En SHADOW, la décision est calculée et journalisée — jamais suivie d'un envoi.

## 1. Deux niveaux de contrôle

`AlertConsentService.check(userId, channel)` → `{ allowed, reason }` :
1. **Opt-in RGPD** du canal via `ConsentService.hasConsent(userId, channel)` (socle G0.3,
   table `growth_marketing_consents`, historique immuable, IP/UA hachés). `email/sms/whatsapp/push`.
2. **Préférence de canal** utilisateur (`growth_alert_channels`, défaut = activé). Un canal
   explicitement désactivé bloque même si l'opt-in RGPD existe.

`allowed = opt-in RGPD ET canal non désactivé`. Sinon `reason ∈ { no_user,
no_consent_<canal>, channel_disabled_<canal> }`.

## 2. Effet sur le match

- `allowed = false` → match écrit avec `status = BLOCKED_CONSENT` (visible au dashboard),
  fréquence **non** consommée. Aucune donnée personnelle dans le match (ids uniquement).
- `allowed = true` → poursuite (fréquence, planification).

## 3. Chaîne de vérifications (Phase 8)

Le moteur vérifie, dans l'ordre : **Consentement** → **Canal** → **(Opt-in)** →
**Fréquence** → **Préférences** (caps daily/weekly issus de `growth_preferences`) →
**Segment** (pour les règles de segment). Toute étape KO → match bloqué, jamais d'envoi.

## 4. Verrou dur global

Même avec tous les consentements, **aucun** envoi n'est possible en G1.1 :
`growth.externalCalls.enabled` = OFF et `growth.alerts.enabled` = OFF. Le consentement
prépare l'activation **future** des canaux, pas leur usage en G1.1.

## 5. RGPD

- Consentement séparé par canal, révocable, historisé (immuable).
- Aucune IP brute / aucun email en clair (hachage SHA-256 côté ConsentService).
- Les tables d'alertes ne stockent que des **identifiants** (jamais nom/email/téléphone).
