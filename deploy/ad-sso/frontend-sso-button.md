# Bouton frontend « Se connecter (Windows/SSO) » — édits prêts (dépôt frontend)

À appliquer dans `mazadtn-base44/mazadtn` (www) et, si voulu, `Login.jsx` (admin). Gaté par
`VITE_AD_SSO_ENABLED`. Aucun champ mot de passe. Le navigateur (poste du domaine, FQDN en
zone Intranet) répond automatiquement au `401 Negotiate`.

## 1. `src/lib/AuthContext.jsx` — ajouter `loginWithSso` (à côté de `loginWithAd`)
```js
// SSO Windows (Kerberos/SPNEGO) : le navigateur fait la négociation ; aucun mot de passe.
async function loginWithSso() {
  const res = await fetch(`${API_BASE}/auth/sso`, {
    method: 'GET',
    credentials: 'include',          // indispensable pour que le navigateur envoie Negotiate
    headers: { 'Accept': 'application/json' },
  });
  if (!res.ok) {
    const msg = res.status === 401 ? 'Authentification Windows requise'
              : res.status === 403 ? 'Accès refusé (compte inactif ou hors groupe autorisé)'
              : 'Échec SSO';
    throw new Error(msg);
  }
  const data = await res.json();
  return setSession(normalizeAuthResult(data));   // stocke le JWT comme loginWithAd
}
// … exposer loginWithSso dans la value du Provider, à côté de loginWithAd.
```

## 2. `src/components/auth/AuthModal.jsx` — bouton sur l'écran de login
```jsx
{import.meta.env.VITE_AD_SSO_ENABLED === 'true' && (
  <button
    type="button"
    onClick={async () => {
      try { setBusy(true); await loginWithSso(); onClose?.(); }
      catch (e) { setError(e.message || 'Échec SSO'); }
      finally { setBusy(false); }
    }}
    className="w-full mt-2 inline-flex items-center justify-center gap-2 border border-slate-300 rounded-xl py-2.5 text-sm font-semibold hover:bg-slate-50"
  >
    {/* icône Windows optionnelle */}
    Se connecter (Windows / SSO)
  </button>
)}
```

## 3. Build (args Vite)
Ajouter `VITE_AD_SSO_ENABLED=true` aux build-args DEV (conserver TOUS les autres args
existants de `build37e.sh` : modal, i18n AR/EN, cockpits, `VITE_API_URL=/api`).
Rollback : `VITE_AD_SSO_ENABLED=false` (rebuild) → bouton masqué.
</content>
