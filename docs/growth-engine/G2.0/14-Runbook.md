# G2.0 — 14 · Runbook

## 1. État déployé

- Admin : `admin.mazadtn.com` — image `mazadtn/prod/admin:exploitation-f12c-20260709-1327`,
  task-def `mazadtn-prod-admin:134`, service **1/1 stable**.
- Section **Growth** visible dans la sidebar admin (12 sous-menus). Lecture seule, shadow.
- www / apex : **inchangés**.

## 2. Accéder au Growth Control Center

1. Se connecter sur `https://admin.mazadtn.com/admin` (rôle ADMIN/SUPER_ADMIN).
2. Menu latéral → section **Growth** → choisir un sous-menu (Overview, Event Wiring, …).
3. Chaque page se charge depuis les APIs backend ; bouton **Rafraîchir** pour recharger.

> Comme le Growth Engine est **OFF/shadow** en prod, la plupart des pages affichent des
> **états vides** (« Aucune donnée — moteur OFF »). C'est normal et honnête. Pour voir des
> données, activer les flags en **pré-prod** (cf. runbooks G1.x) puis rafraîchir.

## 3. Redéployer le frontend admin

```bash
# 1) Zipper la source (exclut node_modules/dist/.git/*.bak) → S3
#    (voir le script Python du sprint) → s3://mazadtn-build-temp-814383264208/admin-src.zip
# 2) Build admin via CodeBuild (réutilise le projet backend avec overrides)
aws codebuild start-build --project-name mazadtn-f0-backend-build --region eu-west-3 \
  --source-location-override mazadtn-build-temp-814383264208/admin-src.zip \
  --buildspec-override buildspec-admin.yml
# 3) Tag écrit dans s3://.../admin-tag.txt → déployer
python deploy_td.py mazadtn-prod-admin mazadtn-prod-admin <tag>
aws ecs wait services-stable --cluster mazadtn-prod-cluster --services mazadtn-prod-admin --region eu-west-3
# 4) Invalider l'index CloudFront (⚠ MSYS_NO_PATHCONV sous Git-Bash)
MSYS_NO_PATHCONV=1 aws cloudfront create-invalidation --distribution-id E2HYH692MTPULH \
  --paths "/index.html" "/admin" --region us-east-1
```

## 4. Vérifier une mise en ligne

```bash
JS=$(curl -s https://admin.mazadtn.com/index.html | grep -oE "/assets/index-[^\"']+\.js" | head -1)
curl -s "https://admin.mazadtn.com${JS}" | grep -o "Growth Control Center" | head -1   # présent = live
curl -s -o /dev/null -w "%{http_code}\n" https://www.mazadtn.com/                        # 200, www intact
```

## 5. Ajouter une page Growth

1. Créer `src/components/admin/growth/GrowthXPanel.jsx` (réutiliser `_kit.jsx`).
2. Ajouter l'item dans `SECTIONS` (section `growth`) de `AdminSidebar.jsx`.
3. Ajouter l'entrée dans `GROWTH_PANELS` de `AdminContentPanel.jsx`.
4. Lint + build + redéployer (§3).
