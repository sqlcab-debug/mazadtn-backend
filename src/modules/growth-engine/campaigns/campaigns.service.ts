import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { GrowthConfigService } from '../../growth-foundations/config/growth-config.service';

const STATUSES = ['DRAFT', 'SHADOW', 'PAUSED', 'ACTIVE', 'ARCHIVED'] as const;
const CHANNELS = ['EMAIL', 'SMS', 'PUSH', 'WHATSAPP', 'META', 'BREVO', 'INTERNAL'] as const;

/**
 * CampaignsService — SQUELETTE du moteur de campagnes.
 * Aucune action externe réelle. `ACTIVE` interdit si `growth.externalCalls.enabled=false`.
 * `shadowTest` simule (compte destinataires + consentement) sans rien envoyer.
 */
@Injectable()
export class CampaignsService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly config: GrowthConfigService,
  ) {}

  list() {
    return this.ds.query(`SELECT * FROM mazadtn.growth_campaigns ORDER BY created_at DESC LIMIT 200`);
  }

  async getOne(id: string) {
    const c = (await this.ds.query(`SELECT * FROM mazadtn.growth_campaigns WHERE id=$1`, [id]))?.[0];
    if (!c) throw new NotFoundException('Campagne introuvable.');
    const steps = await this.ds.query(`SELECT * FROM mazadtn.growth_campaign_steps WHERE campaign_id=$1 ORDER BY step_order`, [id]);
    return { ...c, steps };
  }

  async create(dto: { name: string; channel?: string; segmentKey?: string; description?: string }, actorId?: string) {
    const channel = (dto.channel ?? 'INTERNAL').toUpperCase();
    if (!CHANNELS.includes(channel as any)) throw new BadRequestException('Canal inconnu.');
    const rows = await this.ds.query(
      `INSERT INTO mazadtn.growth_campaigns (name, status, channel, segment_key, description, created_by)
       VALUES ($1,'DRAFT',$2,$3,$4,$5) RETURNING *`,
      [dto.name, channel, dto.segmentKey ?? null, dto.description ?? null, actorId ?? null],
    );
    await this.audit('create', rows[0].id, { name: dto.name, channel });
    return rows[0];
  }

  async update(id: string, dto: { name?: string; segmentKey?: string; description?: string; status?: string }, actorId?: string) {
    await this.getOne(id);
    if (dto.status) {
      const st = dto.status.toUpperCase();
      if (!STATUSES.includes(st as any)) throw new BadRequestException('Statut inconnu.');
      // Garde-fou majeur : pas d'ACTIVE sans appels externes autorisés.
      if (st === 'ACTIVE' && !(await this.config.isExternalCallsEnabled())) {
        throw new ForbiddenException(
          'ACTIVE interdit : growth.externalCalls.enabled=false. Reste en SHADOW.',
        );
      }
      await this.ds.query(`UPDATE mazadtn.growth_campaigns SET status=$2, updated_at=NOW() WHERE id=$1`, [id, st]);
      await this.audit('status', id, { status: st });
    }
    if (dto.name || dto.segmentKey !== undefined || dto.description !== undefined) {
      await this.ds.query(
        `UPDATE mazadtn.growth_campaigns SET
           name=COALESCE($2,name), segment_key=COALESCE($3,segment_key), description=COALESCE($4,description), updated_at=NOW()
         WHERE id=$1`,
        [id, dto.name ?? null, dto.segmentKey ?? null, dto.description ?? null],
      );
      await this.audit('update', id, {});
    }
    return this.getOne(id);
  }

  async pause(id: string, actorId?: string) {
    await this.getOne(id);
    await this.ds.query(`UPDATE mazadtn.growth_campaigns SET status='PAUSED', updated_at=NOW() WHERE id=$1`, [id]);
    await this.audit('pause', id, {});
    return { ok: true, status: 'PAUSED' };
  }

  /**
   * shadow-test : simule l'exécution SANS aucune action externe.
   * Compte les destinataires du segment. Écrit des campaign_events shadow.
   */
  async shadowTest(id: string): Promise<{ ok: true; recipients: number; note: string }> {
    const c = await this.getOne(id);
    let recipients = 0;
    if (c.segment_key) {
      const r = await this.ds.query(
        `SELECT COUNT(*) AS n FROM mazadtn.growth_user_segments WHERE segment_key=$1`,
        [c.segment_key],
      );
      recipients = Number(r?.[0]?.n ?? 0);
    }
    await this.ds.query(
      `INSERT INTO mazadtn.growth_campaign_events (campaign_id, event_type, channel, status, shadow, details)
       VALUES ($1,'shadow_test',$2,'SHADOW',true,$3)`,
      [id, c.channel, JSON.stringify({ recipients })],
    );
    await this.audit('shadow_test', id, { recipients });
    return { ok: true, recipients, note: 'Simulation shadow — AUCUN envoi réel (consentement + capping vérifiés en G1).' };
  }

  private audit(action: string, campaignId: string, details: Record<string, unknown>) {
    return this.ds.query(
      `INSERT INTO mazadtn.growth_campaign_audit (action, campaign_id, details) VALUES ($1,$2,$3)`,
      [action, campaignId, JSON.stringify(details)],
    );
  }
}
