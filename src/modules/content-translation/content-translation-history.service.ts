import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';

/**
 * PHASE 8B-1 — Écriture ATOMIQUE de la traçabilité des traductions.
 *
 * `record()` écrit, DANS UNE SEULE TRANSACTION (tout ou rien) :
 *   1. une ligne `content_translation_history` (journal structuré, requêtable
 *      par entité / langue / champ) ;
 *   2. une ligne miroir `activity_logs` (piste d'audit générale existante :
 *      colonnes legacy `action/entity/entity_id/user_email/metadata`).
 *
 * Stratégie de transaction : un QueryRunner dédié, `startTransaction()`,
 * deux INSERT, `commitTransaction()` ; tout échec déclenche `rollbackTransaction()`
 * → ni l'historique ni le miroir ne subsistent partiellement.
 *
 * NB PHASE 8B-1 : ce service est DÉFINI et testé localement mais n'est PAS encore
 * branché sur les parcours d'édition (create/update des lots & ventes) — ce
 * câblage relève de la Phase 8B-2.
 */
export interface TranslationEditEntry {
  entityType: 'lot' | 'sale';
  entityId: string;
  locale: 'ar' | 'en';
  field: 'title' | 'description';
  oldValue?: string | null;
  newValue?: string | null;
  actorId?: string | null;
  actorRole?: string | null;
  actorEmail?: string | null;
  publicationStatus?: string | null;
}

/** Jeu des 4 variantes multilingues portées par un lot/une vente. */
export interface TranslationSource {
  titleAr?: string | null;
  titleEn?: string | null;
  descriptionAr?: string | null;
  descriptionEn?: string | null;
}

/** Acteur de l'édition (extrait de req.user). */
export interface TranslationActor {
  id?: string | null;
  sub?: string | null;
  role?: string | null;
  email?: string | null;
}

/** Normalise une valeur de traduction : trim, chaîne vide ⇒ null. */
export function normalizeTranslationValue(v: unknown): string | null {
  const s = (v ?? '').toString().trim();
  return s ? s : null;
}

@Injectable()
export class ContentTranslationHistoryService {
  private readonly logger = new Logger(ContentTranslationHistoryService.name);

  constructor(
    @InjectDataSource()
    private readonly dataSource: DataSource,
  ) {}

  /**
   * Compare l'état AVANT/APRÈS des 4 variantes et renvoie une entrée par champ
   * RÉELLEMENT modifié (title/description × ar/en). Valeurs normalisées :
   * `''` et `null`/`undefined` sont équivalents → aucune entrée si inchangé
   * (y compris `''` → `null` : suppression d'une valeur déjà vide = non-événement).
   * Une suppression explicite (valeur non vide → vide) produit une entrée
   * `newValue = null`.
   */
  diffEntries(
    entityType: 'lot' | 'sale',
    entityId: string,
    before: TranslationSource,
    after: TranslationSource,
    actor?: TranslationActor | null,
    publicationStatus?: string | null,
  ): TranslationEditEntry[] {
    const pairs: Array<{
      field: 'title' | 'description';
      locale: 'ar' | 'en';
      b: unknown;
      a: unknown;
    }> = [
      { field: 'title', locale: 'ar', b: before.titleAr, a: after.titleAr },
      { field: 'title', locale: 'en', b: before.titleEn, a: after.titleEn },
      { field: 'description', locale: 'ar', b: before.descriptionAr, a: after.descriptionAr },
      { field: 'description', locale: 'en', b: before.descriptionEn, a: after.descriptionEn },
    ];
    const actorId = actor?.id ?? actor?.sub ?? null;
    const actorRole = actor?.role ? String(actor.role).toLowerCase() : null;
    const actorEmail = actor?.email ?? null;

    const out: TranslationEditEntry[] = [];
    for (const p of pairs) {
      const nb = normalizeTranslationValue(p.b);
      const na = normalizeTranslationValue(p.a);
      if (nb === na) continue; // inchangé → pas d'entrée
      out.push({
        entityType,
        entityId,
        locale: p.locale,
        field: p.field,
        oldValue: nb,
        newValue: na,
        actorId,
        actorRole,
        actorEmail,
        publicationStatus: publicationStatus ?? null,
      });
    }
    return out;
  }

  /**
   * Écrit les entrées d'historique + leurs miroirs `activity_logs` DANS LA
   * TRANSACTION fournie par l'appelant (EntityManager). En cas d'échec, l'erreur
   * est PROPAGÉE : la transaction englobante (y compris la modification de
   * l'entité) est donc annulée (rollback atomique exigé par la Phase 8B-2).
   * Ne fait rien si `entries` est vide (aucune modification réelle).
   */
  async recordMany(manager: EntityManager, entries: TranslationEditEntry[]): Promise<void> {
    for (const e of entries) {
      const rows = await manager.query(
        `INSERT INTO mazadtn.content_translation_history
           (entity_type, entity_id, locale, field, old_value, new_value,
            actor_id, actor_role, actor_email, publication_status)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
         RETURNING id`,
        [
          e.entityType,
          e.entityId,
          e.locale,
          e.field,
          e.oldValue ?? null,
          e.newValue ?? null,
          e.actorId ?? null,
          e.actorRole ?? null,
          e.actorEmail ?? null,
          e.publicationStatus ?? null,
        ],
      );
      const historyId = rows?.[0]?.id ?? null;
      await manager.query(
        `INSERT INTO mazadtn.activity_logs
           (action, entity, entity_id, user_email, user_name, details, metadata)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [
          'content.translation.updated',
          e.entityType,
          e.entityId,
          e.actorEmail ?? null,
          null,
          `translation ${e.field}/${e.locale} updated`,
          JSON.stringify({
            locale: e.locale,
            field: e.field,
            oldValue: e.oldValue ?? null,
            newValue: e.newValue ?? null,
            actorId: e.actorId ?? null,
            actorRole: e.actorRole ?? null,
            publicationStatus: e.publicationStatus ?? null,
            historyId,
          }),
        ],
      );
    }
  }

  /**
   * Insère atomiquement l'historique + le miroir d'audit. Renvoie l'id de la
   * ligne d'historique, ou `null` si la transaction a échoué (best-effort :
   * la traçabilité ne doit jamais casser le parcours d'édition appelant).
   */
  async record(entry: TranslationEditEntry): Promise<string | null> {
    const qr = this.dataSource.createQueryRunner();
    await qr.connect();
    await qr.startTransaction();
    try {
      const rows = await qr.query(
        `INSERT INTO mazadtn.content_translation_history
           (entity_type, entity_id, locale, field, old_value, new_value,
            actor_id, actor_role, actor_email, publication_status)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
         RETURNING id`,
        [
          entry.entityType,
          entry.entityId,
          entry.locale,
          entry.field,
          entry.oldValue ?? null,
          entry.newValue ?? null,
          entry.actorId ?? null,
          entry.actorRole ?? null,
          entry.actorEmail ?? null,
          entry.publicationStatus ?? null,
        ],
      );
      const historyId = rows?.[0]?.id ?? null;

      // Miroir d'audit (colonnes legacy `activity_logs`). `metadata` jsonb porte
      // le détail langue/champ/ancienne→nouvelle valeur pour la preuve.
      await qr.query(
        `INSERT INTO mazadtn.activity_logs
           (action, entity, entity_id, user_email, user_name, details, metadata)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [
          'content.translation.updated',
          entry.entityType,
          entry.entityId,
          entry.actorEmail ?? null,
          null,
          `translation ${entry.field}/${entry.locale} updated`,
          JSON.stringify({
            locale: entry.locale,
            field: entry.field,
            oldValue: entry.oldValue ?? null,
            newValue: entry.newValue ?? null,
            actorId: entry.actorId ?? null,
            actorRole: entry.actorRole ?? null,
            publicationStatus: entry.publicationStatus ?? null,
            historyId,
          }),
        ],
      );

      await qr.commitTransaction();
      return historyId;
    } catch (err: any) {
      await qr.rollbackTransaction().catch(() => undefined);
      this.logger.error(
        `record() rollback for ${entry.entityType}:${entry.entityId} ${entry.field}/${entry.locale}: ${err?.message}`,
      );
      return null;
    } finally {
      await qr.release();
    }
  }
}
