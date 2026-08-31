# ADR-007 — AI Data Privacy Boundary
Accepté. Aucune PII n'atteint l'IA : allowlist `buildSafeLotContext` + `scrubText` (masquage email/tel/IP/IBAN/URL, retrait HTML, bornage). `SafeLotMarketingContext` = faits produit + agrégats non nominatifs uniquement. Description = donnée (défense prompt-injection). Motif : RGPD + minimisation.
