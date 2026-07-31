# G1.1 — 04 · Frequency Capping

> **Objet** : jamais plus de X alertes par **heure / jour / semaine / mois**. Configurable.

## 1. Fenêtres et caps par défaut

| Fenêtre | Cap par défaut | Source de surcharge |
|---------|----------------|---------------------|
| `hour` | 3 | constante |
| `day` | 8 | `growth_preferences.frequency_cap_daily` |
| `week` | 25 | `growth_preferences.frequency_cap_weekly` |
| `month` | 80 | constante |

Constantes : `DEFAULT_FREQUENCY_CAPS`. Les préférences utilisateur (`growth_preferences`,
créées en G0.3) surchargent daily/weekly si présentes.

## 2. Compteurs par bucket

Table `growth_alert_frequency (user_id, window, bucket_key, count)`. `bucket_key`
déterministe (UTC) :
- `hour` → `YYYYMMDDHH`
- `day` → `YYYYMMDD`
- `week` → `YYYY'W'WW` (numéro de semaine sur l'année)
- `month` → `YYYYMM`

## 3. Décision (`check`) puis incrément (`increment`)

- `check(userId, now)` → `{ allowed, exceeded[], counts }` **sans** incrémenter (lecture seule).
  `allowed = false` si une fenêtre a atteint son cap.
- `increment(userId, now)` → upsert `+1` sur les **4** fenêtres (après un match `MATCHED`).

Un match bloqué par le consentement **ou** par la fréquence **n'incrémente pas** les
compteurs. L'idempotence (pré-check) garantit qu'un recalcul ne re-consomme aucune fréquence.

## 4. Rôle en mode SHADOW

Même sans envoi, on **simule le rythme réel** : les compteurs permettent d'observer
combien d'alertes *auraient* été émises et lesquelles *auraient* été plafonnées — donnée
clé pour calibrer les caps avant d'activer les canaux.

## 5. Robustesse

Toutes les requêtes en try/catch : une erreur de lecture retombe sur `count = 0`
(non bloquant) ; l'upsert échoué est ignoré (shadow). Jamais d'exception vers le métier.
