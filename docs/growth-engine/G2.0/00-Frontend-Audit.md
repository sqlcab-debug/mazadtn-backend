# G2.0 — 00 · Audit Frontend

> **Objet** : cartographier l'admin frontend existant AVANT d'ajouter le Growth Control
> Center, pour respecter exactement le design, le routing et les conventions.

## 1. Stack

- **React 18 + Vite 6**, JavaScript **JSX** (pas de TS), Tailwind CSS 3.
- Router : **react-router-dom 6** (routes globales). Admin = **navigation par onglets**
  (state `currentTab`), pas de sous-routes.
- Icônes : **lucide-react**. UI : composants shadcn-style (`src/components/ui/*`), util `cn`.
- Charts : recharts (dispo). Data : fetch manuel via `adminApi` (les panels admin
  n'utilisent PAS react-query, bien que la dép existe).
- Projet : `mazadtn-base44/mazadtn`. Build admin : `VITE_APP_MODE=admin`.

## 2. Architecture admin

| Élément | Fichier | Rôle |
|---------|---------|------|
| Page admin | `src/pages/Admin.jsx` | Layout (sidebar + topbar + contenu), garde hôte + rôle |
| Sidebar | `src/components/admin/AdminSidebar.jsx` | Menu par **SECTIONS** (groupes → items `{key,label,icon}`) |
| Topbar | `src/components/admin/AdminTopbar.jsx` | Recherche + notif + user + thème |
| Dispatch | `src/components/admin/AdminContentPanel.jsx` | `if (currentTab === 'x') return <XPanel/>` |
| Panels | `src/components/admin/*Panel.jsx` (+ `security/`, `crm/`) | Une page = un composant |

Navigation : `AdminSidebar` émet `onChange(tabKey)` → `Admin.jsx` met à jour `currentTab` →
`AdminContentPanel` rend le panel correspondant.

## 3. Client API

- `@/lib/adminApi` : `adminApi.get/post/patch/delete/raw`, token extrait de localStorage,
  `ApiError` typé, base `VITE_API_URL || /api`.
- **Le frontend n'appelle jamais la base** — uniquement les APIs backend.

## 4. Conventions de style (relevées sur les panels Sécurité 7.x, lecture seule)

- Conteneurs : `rounded-2xl border border-slate-200 bg-white shadow-sm`.
- Textes : `text-slate-900 / text-slate-500`. Header : titre `text-2xl font-bold` + bouton
  Rafraîchir. Bandeaux d'erreur `border-red-200 bg-red-50`.
- Tables : `<table class="w-full text-sm">`, en-têtes `text-slate-400`, lignes
  `border-b border-slate-50`. Badges `px-2 py-0.5 rounded-md border text-[11px]`.
- Chargement : `Chargement…` ; vide : `Aucune …`. Icônes lucide.
- Dark mode : stratégie `class` (Tailwind). J'ajoute des variantes `dark:` sans casser le
  light (les panels existants sont light-first).

## 5. Composants réutilisables identifiés

Cartes KPI (dashboard), tables, badges, boutons refresh — dupliqués dans plusieurs panels.
→ **Décision** : créer un **kit partagé** `src/components/admin/growth/_kit.jsx` (KpiCard,
PanelHeader, DataTable, StateBlock, Card, exportCsv/xls) pour cohérence et DRY.

## 6. Sécurité (existant, préservé)

`Admin.jsx` : garde hôte (`admin.mazadtn.com`) + rôle (`admin/super_admin/…`) + redirection.
Les APIs Growth sont déjà protégées **ADMIN/SUPER_ADMIN + MFA** côté backend. Le frontend
n'ajoute aucune permission — il présente seulement les données autorisées.

## 7. Décisions G2.0

1. **Nouvelle section « Growth »** dans `SECTIONS` (12 sous-menus), style identique.
2. **12 panels** `src/components/admin/growth/*` branchés sur les APIs `/admin/growth/*`.
3. **Kit partagé** pour KPI/tables/états/export.
4. **Lecture seule** : aucune mutation ; les boutons dangereux sont désactivés.
5. **Aucune modification** des pages métier (Ventes/Paiements/CRM/Homepage) ni du routing.

**Conclusion** : ajout 100 % additif, isolé sous la section Growth. Aucun risque de
régression sur l'existant.
