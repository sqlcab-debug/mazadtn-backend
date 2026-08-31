# ADR-010 — AI Generation Storage
Accepté. Tables additives `growth_ai_generation` (audit/tokens/coût/fingerprint, sans PII) + `growth_marketing_content_draft` (contenu+status DRAFT/APPROVED/REJECTED/INVALID). Fingerprint sha256(lot+prompt+langue+canal+type) pour dédup/cache ; regenerate = nouvelle ligne (jamais d'écrasement silencieux). Motif : traçabilité + maîtrise des coûts.
