# G2.0 — 09 · Feature Management

`GrowthFeatureFlagsPanel` — onglet `growth-flags`. LECTURE SEULE.

## API
- `/admin/growth/flags` → snapshot `{ flag: boolean }`

## Contenu
- Bandeau d'avertissement : **toutes les actions de bascule sont désactivées** dans l'UI.
- **Table des flags** : flag, description, consommateur, **état (ON/OFF)**, badge shadow,
  bouton « Basculer » **désactivé** (`cursor-not-allowed`, titre « Désactivé (RBAC/MFA) »).

## Sécurité
Conforme à la contrainte : « tous les boutons dangereux doivent être désactivés ». Les
mutations de flags passent obligatoirement par le backend (RBAC + MFA), jamais par cette
interface. Table : recherche/tri/pagination/export/états.
