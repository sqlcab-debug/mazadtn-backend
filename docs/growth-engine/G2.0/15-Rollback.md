# G2.0 — 15 · Rollback

> Ajout 100 % additif (nouvelle section + panels). Rollback simple et sûr.

## 1. Rollback binaire (image admin N-1)

```bash
python deploy_td.py mazadtn-prod-admin mazadtn-prod-admin exploitation-f12c-20260708-0937  # image précédente
aws ecs wait services-stable --cluster mazadtn-prod-cluster --services mazadtn-prod-admin --region eu-west-3
MSYS_NO_PATHCONV=1 aws cloudfront create-invalidation --distribution-id E2HYH692MTPULH --paths "/index.html" "/admin" --region us-east-1
```
Ou pointer sur la task-def antérieure :
```bash
aws ecs update-service --cluster mazadtn-prod-cluster --service mazadtn-prod-admin \
  --task-definition mazadtn-prod-admin:133 --force-new-deployment --region eu-west-3
```

## 2. Rollback code (retirer le module Growth)

100 % additif — retirer :
1. La section `growth` de `SECTIONS` dans `AdminSidebar.jsx`.
2. Les imports + `GROWTH_PANELS` dans `AdminContentPanel.jsx`.
3. (Optionnel) le dossier `src/components/admin/growth/`.

Restaure l'admin pré-G2.0 sans effet de bord (aucune page métier n'a été modifiée).

## 3. Impact

- **Aucune donnée** à purger (le frontend ne stocke rien ; il lit les APIs).
- **Aucun impact backend** (le frontend ne fait qu'appeler des GET existants).
- **www / apex** : jamais modifiés (déploiement admin uniquement).

## 4. Vérification post-rollback

```bash
curl -s https://admin.mazadtn.com/index.html | grep -o "Growth Control Center" | head -1  # absent = rollback OK
curl -s -o /dev/null -w "%{http_code}\n" https://admin.mazadtn.com/admin                    # 200
curl -s -o /dev/null -w "%{http_code}\n" https://www.mazadtn.com/                            # 200
```
