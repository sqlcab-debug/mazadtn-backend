import { ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import * as bcrypt from 'bcrypt';
import * as crypto from 'crypto';
import { User } from '../users/entities/user.entity';
import { CrmService } from '../crm/crm.service';
import { EmailService } from '../email/email.service';
import { LeadImportDto } from './dto/lead-import.dto';

export interface LeadResult {
  email: string;
  name?: string;
  status:
    | 'created'
    | 'would_create'
    | 'skipped_existing'
    | 'invalid'
    | 'failed';
  invited?: boolean;
  error?: string;
}

export interface LeadImportReport {
  dryRun: boolean;
  source: string;
  sendInvites: boolean;
  totals: {
    received: number;
    created: number;
    wouldCreate: number;
    skippedExisting: number;
    invalid: number;
    failed: number;
    invited: number;
  };
  results: LeadResult[];
}

/**
 * Import de leads (ex. Facebook Lead Ads) → provisionne un COMPTE en attente
 * d'activation + enrôle dans le CRM (Brevo).
 *
 * GARDE-FOUS :
 *  - Gaté par `LEAD_IMPORT_ENABLED` (défaut OFF → 403). Rien ne s'exécute tant
 *    que le flag n'est pas activé au déploiement.
 *  - `dryRun` par DÉFAUT true côté contrôleur : simulation sans écriture.
 *  - Dé-doublonnage strict par e-mail (jamais d'écrasement d'un compte existant).
 *  - Compte créé en `status='pending_email'` + mot de passe ALÉATOIRE inutilisable ;
 *    l'utilisateur définit lui-même son mot de passe via l'e-mail d'activation
 *    (réutilise le flux /reset-password → e-mail vérifié + compte activé).
 *  - `acquisition_source` trace la provenance (RGPD / filtrage ultérieur).
 */
@Injectable()
export class LeadImportService {
  private readonly logger = new Logger(LeadImportService.name);

  constructor(
    @InjectRepository(User) private readonly usersRepo: Repository<User>,
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly crm: CrmService,
    private readonly email: EmailService,
  ) {}

  isEnabled(): boolean {
    return (
      String(process.env.LEAD_IMPORT_ENABLED || '').trim().toLowerCase() ===
      'true'
    );
  }

  private normalizeEmail(e: unknown): string {
    return String(e || '').trim().toLowerCase();
  }

  private isValidEmail(e: string): boolean {
    // Volontairement simple/robuste (pas de RFC complète).
    return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e) && e.length <= 255;
  }

  private normalizePhone(p: unknown): string | null {
    let s = String(p || '').trim();
    if (!s) return null;
    s = s.replace(/^p\s*:\s*/i, ''); // retire le préfixe "p:" de l'export FB
    s = s.replace(/[^\d+]/g, ''); // garde chiffres + '+'
    if (s.indexOf('+') > 0) s = s.replace(/\+/g, ''); // '+' seulement en tête
    return s.length >= 6 ? s.slice(0, 30) : null;
  }

  private splitName(full: unknown): { first: string; last: string } {
    const parts = String(full || '')
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    if (parts.length === 0) return { first: '', last: '' };
    if (parts.length === 1) return { first: parts[0], last: '' };
    return { first: parts[0], last: parts.slice(1).join(' ') };
  }

  async importLeads(
    dto: LeadImportDto,
    actor: { id?: string; email?: string } | null,
  ): Promise<LeadImportReport> {
    if (!this.isEnabled()) {
      throw new ForbiddenException(
        "L'import de leads est désactivé (LEAD_IMPORT_ENABLED=false).",
      );
    }

    const dryRun = dto.dryRun !== false; // défaut true (sécurité)
    const sendInvites = dto.sendInvites === true && !dryRun;
    const source = (dto.source || 'facebook_lead').slice(0, 40);
    const leads = Array.isArray(dto.leads) ? dto.leads : [];

    const totals = {
      received: leads.length,
      created: 0,
      wouldCreate: 0,
      skippedExisting: 0,
      invalid: 0,
      failed: 0,
      invited: 0,
    };
    const results: LeadResult[] = [];

    // Dé-doublonnage intra-lot (même e-mail deux fois dans le fichier).
    const seenInBatch = new Set<string>();

    for (const raw of leads) {
      const email = this.normalizeEmail(raw?.email);
      const name = String(raw?.fullName || '').trim();

      if (!email || !this.isValidEmail(email)) {
        totals.invalid++;
        results.push({ email: String(raw?.email || ''), status: 'invalid' });
        continue;
      }
      if (seenInBatch.has(email)) {
        totals.skippedExisting++;
        results.push({ email, name, status: 'skipped_existing' });
        continue;
      }
      seenInBatch.add(email);

      // Dé-doublonnage vs base : jamais écraser un compte existant.
      const existing = (
        await this.dataSource.query(
          `SELECT id FROM mazadtn.users WHERE lower(email) = $1 LIMIT 1`,
          [email],
        )
      )?.[0];
      if (existing) {
        totals.skippedExisting++;
        results.push({ email, name, status: 'skipped_existing' });
        continue;
      }

      if (dryRun) {
        totals.wouldCreate++;
        results.push({ email, name, status: 'would_create' });
        continue;
      }

      try {
        const { first, last } = this.splitName(name);
        const phone = this.normalizePhone(raw?.phone);
        // Mot de passe aléatoire INUTILISABLE (jamais communiqué). L'utilisateur
        // définira le sien via l'e-mail d'activation (lien /reset-password).
        const randomPwd = crypto.randomBytes(24).toString('hex');
        const passwordHash = await bcrypt.hash(randomPwd, 12);
        const activationToken = crypto.randomBytes(32).toString('hex'); // 64 car. (>=32)
        const activationExpires = new Date(Date.now() + 7 * 24 * 3600 * 1000); // 7 j

        const user = this.usersRepo.create({
          email,
          passwordHash,
          firstName: first || null,
          lastName: last || null,
          fullName: name || email,
          phone,
          role: 'buyer',
          status: 'pending_email',
          isEmailVerified: false,
          acquisitionSource: source,
          passwordResetToken: activationToken,
          passwordResetExpires: activationExpires,
        } as any);
        const saved: any = await this.usersRepo.save(user as any);
        totals.created++;

        // CRM — enrôlement (non bloquant : n'altère jamais la création).
        await this.crm.autoEnroll(saved?.id).catch((e) =>
          this.logger.warn(`autoEnroll lead ${email} échoué: ${e?.message}`),
        );

        // Invitation d'activation (uniquement hors dry-run + si demandé).
        if (sendInvites) {
          const sent = await this.email
            .sendLeadActivationEmail({
              email,
              name: name || email,
              token: activationToken,
            })
            .catch((e) => {
              this.logger.warn(`invite lead ${email} échouée: ${e?.message}`);
              return { success: false } as any;
            });
          if (sent?.success) totals.invited++;
        }

        results.push({
          email,
          name,
          status: 'created',
          invited: sendInvites,
        });
      } catch (e: any) {
        totals.failed++;
        results.push({ email, name, status: 'failed', error: e?.message });
        this.logger.error(`import lead ${email} échoué: ${e?.message}`);
      }
    }

    // Audit (best-effort, non bloquant).
    // Un dry-run (simulation) ne crée aucun compte → on ne le journalise PAS comme
    // un import réel (évite les faux « Import de prospects » en double dans l'activité).
    try {
      if (dryRun) {
        this.logger.log(`[LeadImport] dry-run non journalisé (simulation) source=${source}`);
      } else {
      await this.dataSource.query(
        `INSERT INTO mazadtn.activity_logs (action, entity, actor_role, category, severity, snapshot_after)
         VALUES ('lead_import', 'users', 'admin', 'crm', 'INFO', $1::jsonb)`,
        [
          JSON.stringify({
            actor: actor?.email || actor?.id || null,
            dryRun,
            source,
            sendInvites,
            totals,
          }),
        ],
      );
      }
    } catch {
      /* audit non critique */
    }

    this.logger.log(
      `[LeadImport] dryRun=${dryRun} source=${source} reçus=${totals.received} créés=${totals.created} simulés=${totals.wouldCreate} doublons=${totals.skippedExisting} invalides=${totals.invalid} échecs=${totals.failed} invités=${totals.invited}`,
    );

    return { dryRun, source, sendInvites, totals, results };
  }
}
