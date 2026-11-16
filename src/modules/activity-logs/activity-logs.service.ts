import { Injectable } from '@nestjs/common';
import { InjectRepository, InjectDataSource } from '@nestjs/typeorm';
import { Repository, DataSource } from 'typeorm';
import { ActivityLog } from './entities/activity-log.entity';

const UUID_RE =
  /[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/g;

@Injectable()
export class ActivityLogsService {
  constructor(
    @InjectRepository(ActivityLog)
    private readonly activityLogsRepository: Repository<ActivityLog>,
    @InjectDataSource()
    private readonly dataSource: DataSource,
  ) {}

  async findAll(): Promise<ActivityLog[]> {
    const logs = await this.activityLogsRepository.find({
      order: { createdAt: 'DESC' },
      take: 200,
    });
    // Affichage lisible : remplace les codes (UUID) par des libellés humains
    // (nom d'utilisateur / enchérisseur / huissier, N° de lot, titre de vente).
    // Best-effort : n'impacte jamais la réponse en cas d'erreur.
    try {
      await this.humanizeLabels(logs);
    } catch {
      /* best-effort */
    }
    return logs;
  }

  /**
   * Résout les UUID présents dans `details` (et l'acteur) vers des libellés lisibles :
   *  - utilisateur  → « Prénom Nom » (sinon partie locale de l'email)
   *  - lot          → « N°<lot_number> » (sinon titre / référence)
   *  - vente        → titre de la vente
   *  - legal_review → titre de la vente associée (pour « review=<uuid> »)
   */
  private async humanizeLabels(logs: ActivityLog[]): Promise<void> {
    const ids = new Set<string>();
    const collect = (v?: string | null) => {
      if (!v) return;
      const m = String(v).match(UUID_RE);
      if (m) m.forEach((x) => ids.add(x.toLowerCase()));
    };
    for (const l of logs) {
      collect(l.details);
      collect(l.entityId as any);
      const meta: any = l.metadata || {};
      collect(meta.actorId);
      collect(meta.bailiffId);
    }
    if (!ids.size) return;
    const arr = [...ids];
    const label = new Map<string, string>();
    const setIfAbsent = (id: string, v?: string | null) => {
      const k = String(id).toLowerCase();
      if (v && !label.has(k)) label.set(k, v);
    };

    // Utilisateurs (enchérisseurs / huissiers / acteurs)
    const users = await this.dataSource
      .query(
        `SELECT id::text id,
                NULLIF(TRIM(CONCAT(COALESCE(first_name,''),' ',COALESCE(last_name,''))),'') nm,
                email
           FROM mazadtn.users WHERE id = ANY($1::uuid[])`,
        [arr],
      )
      .catch(() => []);
    for (const u of users)
      setIfAbsent(u.id, u.nm || (u.email ? String(u.email).split('@')[0] : null));

    // Lots → N° de lot (le texte dit déjà « lot », on ne remet pas le mot)
    const lots = await this.dataSource
      .query(
        `SELECT id::text id, lot_number, reference, title
           FROM mazadtn.lots WHERE id = ANY($1::uuid[])`,
        [arr],
      )
      .catch(() => []);
    for (const lo of lots)
      setIfAbsent(
        lo.id,
        lo.lot_number
          ? `N°${lo.lot_number}`
          : lo.reference || lo.title || null,
      );

    // Ventes → titre
    const sales = await this.dataSource
      .query(
        `SELECT id::text id, title FROM mazadtn.sales WHERE id = ANY($1::uuid[])`,
        [arr],
      )
      .catch(() => []);
    for (const s of sales) setIfAbsent(s.id, s.title);

    // Révisions juridiques → titre de la vente (pour « review=<uuid> »)
    const reviews = await this.dataSource
      .query(
        `SELECT r.id::text id, s.title
           FROM mazadtn.legal_reviews r
           LEFT JOIN mazadtn.sales s ON s.id = r.sale_id
          WHERE r.id = ANY($1::uuid[])`,
        [arr],
      )
      .catch(() => []);
    for (const r of reviews) setIfAbsent(r.id, r.title);

    if (!label.size) return;

    for (const l of logs) {
      if (l.details) {
        l.details = l.details.replace(
          UUID_RE,
          (m) => label.get(m.toLowerCase()) || m,
        );
      }
      // Acteur : si le nom manque, tenter de le résoudre (metadata.actorId / email).
      if (!l.userName) {
        const meta: any = l.metadata || {};
        const actorId = String(meta.actorId || meta.bailiffId || '').toLowerCase();
        if (actorId && label.has(actorId)) {
          l.userName = label.get(actorId) as any;
        } else if (l.userEmail) {
          l.userName = String(l.userEmail).split('@')[0] as any;
        }
      }
    }
  }

  async create(data: Partial<ActivityLog>): Promise<ActivityLog> {
    const entity = new ActivityLog();
    entity.action = data.action || (null as any);
    entity.entity = data.entity || (null as any);
    entity.entityId = (data.entityId || (data as any).entity_id || null) as any;
    entity.userEmail = (data.userEmail || (data as any).user_email || null) as any;
    entity.userName = (data.userName || (data as any).user_name || null) as any;
    entity.details = data.details || (null as any);
    entity.metadata = data.metadata || null;

    return this.activityLogsRepository.save(entity);
  }
}
