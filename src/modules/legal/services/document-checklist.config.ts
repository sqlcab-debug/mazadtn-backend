import { Injectable } from '@nestjs/common';

/**
 * ÉTAPE 3A — Double activation de la checklist documentaire (deux flags INDÉPENDANTS).
 *
 *   BAILIFF_DOCUMENT_CHECKLIST_ENABLED  → la checklist est visible/utilisable (lecture + revue).
 *   BAILIFF_DOCUMENT_BLOCKING_ENABLED   → le blocage de la validation juridique est armé.
 *
 * Comportement combiné :
 *   Checklist OFF                → onglet Documents actuel conservé, aucun endpoint « checklist » actif.
 *   Checklist ON + Blocking OFF  → checklist visible/utilisable, AUCUNE validation bloquée.
 *   Checklist ON + Blocking ON   → blocage possible pour les seules exigences approved+active+
 *                                  required+blocking applicables au dossier.
 *
 * DÉFAUT : les deux flags sont **OFF** (contrairement à d'autres flags huissier qui défaultent
 * ON). Un environnement sans variable ne peut donc JAMAIS activer la checklist ni le blocage.
 */
@Injectable()
export class DocumentChecklistConfig {
  private on(v: string | undefined): boolean {
    return String(v ?? 'false').toLowerCase() === 'true';
  }

  get checklistEnabled(): boolean {
    return this.on(process.env.BAILIFF_DOCUMENT_CHECKLIST_ENABLED);
  }

  /** Le blocage n'a d'effet que si la checklist est également activée. */
  get blockingEnabled(): boolean {
    return this.checklistEnabled && this.on(process.env.BAILIFF_DOCUMENT_BLOCKING_ENABLED);
  }
}
