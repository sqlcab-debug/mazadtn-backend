import { Injectable, Logger, BadRequestException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { SettingsService } from '../../settings/settings.service';
import { CrmService, CrmActor } from '../crm.service';

/**
 * CRM → Brevo (Sendinblue) — synchronisation des contacts.
 *
 * 100 % ADDITIF et ISOLÉ : lit `crm_client_profiles` JOIN `users` (lecture seule)
 * et pousse les contacts vers l'espace Brevo du client via l'API Contacts v3
 * (`POST /v3/contacts`, updateEnabled=true → upsert idempotent).
 *
 * Config stockée dans `app_settings` (même magasin que la conf Brevo SMTP) :
 *   - brevo_api_key       : clé API v3 (saisie via l'UI admin, jamais en clair)
 *   - brevo_folder_id     : dossier « MazadTN »
 *   - brevo_list_buyers   : id liste « MazadTN - Acheteurs »
 *   - brevo_list_sellers  : id liste « MazadTN - Vendeurs »
 *   - brevo_last_sync     : horodatage + bilan de la dernière synchro
 *
 * Périmètre synchronisé : tous les profils NON blacklistés ayant un email.
 * Répartition en 2 listes : BUYER→Acheteurs, SELLER→Vendeurs, BOTH→les deux.
 */
@Injectable()
export class CrmBrevoService {
  private readonly logger = new Logger('CrmBrevo');
  private static readonly BASE = 'https://api.brevo.com/v3';

  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly settings: SettingsService,
    private readonly crm: CrmService,
  ) {}

  // ───────────────────────── Config ─────────────────────────
  /**
   * PALIER 2.8 — synchro CRM→Brevo autorisée ? (fail-closed, parsing strict).
   *  BREVO_SYNC_ENABLED : 'true' → autorisée ; 'false'/invalide → interdite ;
   *  absent → défaut par environnement (prod = true pour ne rien casser, false ailleurs).
   */
  private isBrevoSyncEnabled(): boolean {
    const raw = process.env.BREVO_SYNC_ENABLED;
    if (raw === 'true') return true;
    if (raw === 'false') return false;
    if (raw != null && String(raw).trim() !== '') {
      this.logger.warn(`BREVO_SYNC_ENABLED invalide ("${raw}") → false (fail-closed)`);
      return false;
    }
    // Absent → FAIL-CLOSED (false) tant que la clé n'est pas migrée vers Secrets Manager
    // (spec Palier 2.8/2.9). La synchro Brevo doit être activée EXPLICITEMENT.
    return false;
  }

  /**
   * PALIER 2.8 — clé Brevo lue en PRIORITÉ depuis l'environnement (Secrets Manager
   * → BREVO_API_KEY), avec repli DB temporaire (app_settings) le temps de la migration.
   * Ne journalise JAMAIS la valeur.
   */
  private async getApiKey(): Promise<string | null> {
    const env = process.env.BREVO_API_KEY?.trim();
    if (env) return env;
    const s = await this.settings.get('brevo_api_key');
    const v = s?.value?.trim();
    return v ? v : null;
  }

  async setApiKey(key: string): Promise<{ ok: boolean; account?: string }> {
    const k = (key || '').trim();
    if (k.length < 20 || !k.startsWith('xkeysib-')) {
      throw new BadRequestException(
        'Clé API Brevo invalide (elle doit commencer par « xkeysib- »).',
      );
    }
    // Valide la clé auprès de Brevo avant de l'enregistrer.
    const res = await this.rawApi('GET', '/account', undefined, k);
    if (!res.ok) {
      throw new BadRequestException(
        `Clé refusée par Brevo (HTTP ${res.status}). Vérifie la clé API v3.`,
      );
    }
    await this.settings.set('brevo_api_key', k);
    const account = res.json?.email || res.json?.companyName || undefined;
    if (account) await this.settings.set('brevo_account', String(account));
    return { ok: true, account };
  }

  async status() {
    const key = await this.getApiKey();
    const buyers = (await this.settings.get('brevo_list_buyers'))?.value || null;
    const sellers = (await this.settings.get('brevo_list_sellers'))?.value || null;
    const lastSync = (await this.settings.get('brevo_last_sync'))?.value || null;
    // Nombre de contacts éligibles (pour affichage avant synchro).
    let eligible = 0;
    try {
      const r = await this.ds.query(this.ELIGIBLE_COUNT_SQL);
      eligible = Number(r?.[0]?.c ?? 0);
    } catch {
      /* non bloquant */
    }
    return {
      configured: !!key,
      account: key ? (await this.settings.get('brevo_account'))?.value || null : null,
      listBuyers: buyers,
      listSellers: sellers,
      lastSync,
      eligible,
    };
  }

  // ───────────────────────── API Brevo ─────────────────────────
  /** Appel HTTP brut (clé passée explicitement, utilisé pour valider une clé). */
  private async rawApi(
    method: string,
    path: string,
    body: any | undefined,
    apiKey: string,
  ) {
    const res = await fetch(`${CrmBrevoService.BASE}${path}`, {
      method,
      headers: {
        'api-key': apiKey,
        'content-type': 'application/json',
        accept: 'application/json',
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json: any = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      /* réponse non-JSON */
    }
    return { ok: res.ok, status: res.status, json, text };
  }

  /** Appel API avec la clé stockée. */
  private async api(method: string, path: string, body?: any) {
    const key = await this.getApiKey();
    if (!key) throw new BadRequestException('Clé API Brevo non configurée.');
    return this.rawApi(method, path, body, key);
  }

  // ─────────────── Setup idempotent : dossier + listes + attributs ───────────────
  private async ensureSetup(): Promise<{ buyers: number; sellers: number }> {
    // 1) Dossier « MazadTN »
    let folderId = Number((await this.settings.get('brevo_folder_id'))?.value) || 0;
    if (!folderId) {
      const created = await this.api('POST', '/contacts/folders', { name: 'MazadTN' });
      if (created.ok && created.json?.id) {
        folderId = created.json.id;
      } else {
        const list = await this.api('GET', '/contacts/folders?limit=50&offset=0');
        folderId = list.json?.folders?.find((f: any) => f.name === 'MazadTN')?.id || 0;
      }
      if (folderId) await this.settings.set('brevo_folder_id', String(folderId));
    }
    if (!folderId) {
      throw new BadRequestException('Impossible de créer/trouver le dossier Brevo « MazadTN ».');
    }

    // 2) Listes
    const buyers = await this.ensureList('MazadTN - Acheteurs', 'brevo_list_buyers', folderId);
    const sellers = await this.ensureList('MazadTN - Vendeurs', 'brevo_list_sellers', folderId);

    // 3) Attributs personnalisés (créés une fois ; 400 si déjà présents → ignoré)
    await this.ensureAttributes();

    return { buyers, sellers };
  }

  private async ensureList(
    name: string,
    settingKey: string,
    folderId: number,
  ): Promise<number> {
    const existing = Number((await this.settings.get(settingKey))?.value) || 0;
    if (existing) return existing;
    const created = await this.api('POST', '/contacts/lists', { name, folderId });
    let id = created.json?.id || 0;
    if (!id) {
      // Déjà créée : on la retrouve dans le dossier.
      const ls = await this.api('GET', `/contacts/folders/${folderId}/lists?limit=50&offset=0`);
      id = ls.json?.lists?.find((l: any) => l.name === name)?.id || 0;
    }
    if (!id) throw new BadRequestException(`Impossible de créer/trouver la liste Brevo « ${name} ».`);
    await this.settings.set(settingKey, String(id));
    return id;
  }

  private async ensureAttributes() {
    // FIRSTNAME / LASTNAME existent par défaut dans Brevo. On stocke le
    // téléphone dans un attribut texte PHONE (et NON le champ réservé SMS, qui
    // exige un E.164 unique et ferait échouer les contacts en doublon/placeholder).
    const attrs: Array<[string, string]> = [
      ['PHONE', 'text'],
      ['CRM_REFERENCE', 'text'],
      ['CRM_TYPE', 'text'],
      ['CRM_STATUS', 'text'],
      ['CRM_RISK', 'text'],
      ['CITY', 'text'],
      ['LOYALTY_SCORE', 'float'],
      ['TRUST_SCORE', 'float'],
      ['TOTAL_SPENT', 'float'],
      ['TOTAL_BIDS', 'float'],
      ['TOTAL_WON', 'float'],
      ['LAST_ACTIVITY', 'date'],
    ];
    for (const [attrName, type] of attrs) {
      try {
        await this.api('POST', `/contacts/attributes/normal/${attrName}`, { type });
      } catch {
        /* déjà existant → ignoré */
      }
    }
  }

  // ───────────────────────── Synchronisation ─────────────────────────
  private readonly ELIGIBLE_COUNT_SQL = `
    SELECT COUNT(*) AS c
      FROM mazadtn.crm_client_profiles p
      JOIN mazadtn.users u ON u.id = p.user_id
     WHERE p.is_blacklisted = false
       AND COALESCE(p.customer_status,'') <> 'BLACKLIST'
       AND u.email IS NOT NULL AND btrim(u.email) <> ''`;

  private readonly SELECT_SQL = `
    SELECT p.crm_reference, p.profile_type, p.customer_status, p.risk_level,
           p.loyalty_score, p.trust_score, p.total_spent, p.total_bids, p.total_won_lots,
           p.last_activity_at,
           u.email, u.first_name, u.last_name, u.city,
           COALESCE(u.phone_mobile, u.phone) AS phone
      FROM mazadtn.crm_client_profiles p
      JOIN mazadtn.users u ON u.id = p.user_id
     WHERE p.is_blacklisted = false
       AND COALESCE(p.customer_status,'') <> 'BLACKLIST'
       AND u.email IS NOT NULL AND btrim(u.email) <> ''
     ORDER BY p.last_activity_at DESC NULLS LAST`;

  async syncCrm(actor: CrmActor): Promise<{
    total: number;
    synced: number;
    errors: number;
    enrolled: number;
    enrollTotal: number;
    listBuyers: number;
    listSellers: number;
    sample: string[];
  }> {
    // PALIER 2.8 — kill-switch : aucune interaction API Brevo si la synchro est désactivée.
    if (!this.isBrevoSyncEnabled()) {
      this.logger.warn('Synchro Brevo SKIPPED (BREVO_SYNC_DISABLED) — aucun appel API.');
      return { total: 0, synced: 0, errors: 0, enrolled: 0, enrollTotal: 0, listBuyers: 0, listSellers: 0, sample: ['SKIPPED — BREVO_SYNC_DISABLED'] };
    }
    // 1) Enrôler / rafraîchir TOUS les acheteurs & vendeurs de la plateforme
    //    (crée le profil CRM manquant + recalcule les scores) → garantit que la
    //    synchro Brevo couvre l'intégralité des acheteurs/vendeurs, pas seulement
    //    ceux déjà présents dans le CRM.
    let enrolled = 0;
    let enrollTotal = 0;
    try {
      const r = await this.crm.syncAll(actor);
      enrolled = r?.processed ?? 0;
      enrollTotal = r?.total ?? 0;
      this.logger.log(`Brevo sync : enrôlement CRM préalable ${enrolled}/${enrollTotal}.`);
    } catch (e: any) {
      this.logger.warn(`Brevo sync : enrôlement CRM préalable échoué (${e?.message}).`);
    }

    // 2) Préparer l'espace Brevo (dossier + listes + attributs)
    const { buyers, sellers } = await this.ensureSetup();

    // 3) Pousser tous les profils non blacklistés avec email
    const rows: any[] = await this.ds.query(this.SELECT_SQL);

    let synced = 0;
    let errors = 0;
    const sample: string[] = [];

    for (const r of rows) {
      const type = String(r.profile_type || 'BUYER').toUpperCase();
      const listIds =
        type === 'SELLER' ? [sellers] : type === 'BOTH' ? [buyers, sellers] : [buyers];

      const attributes: Record<string, any> = {
        FIRSTNAME: r.first_name || '',
        LASTNAME: r.last_name || '',
        CRM_REFERENCE: r.crm_reference || '',
        CRM_TYPE: type,
        CRM_STATUS: r.customer_status || '',
        CRM_RISK: r.risk_level || '',
        CITY: r.city || '',
        LOYALTY_SCORE: Number(r.loyalty_score) || 0,
        TRUST_SCORE: Number(r.trust_score) || 0,
        TOTAL_SPENT: Number(r.total_spent) || 0,
        TOTAL_BIDS: Number(r.total_bids) || 0,
        TOTAL_WON: Number(r.total_won_lots) || 0,
      };
      if (r.last_activity_at) {
        attributes.LAST_ACTIVITY = new Date(r.last_activity_at).toISOString().slice(0, 10);
      }
      const phone = this.normalizePhone(r.phone);
      if (phone) attributes.PHONE = phone;

      try {
        const res = await this.api('POST', '/contacts', {
          email: String(r.email).trim().toLowerCase(),
          attributes,
          listIds,
          updateEnabled: true,
        });
        if (res.ok) {
          synced++;
        } else {
          errors++;
          if (sample.length < 8) {
            sample.push(`${r.email} → HTTP ${res.status} ${(res.text || '').slice(0, 100)}`);
          }
        }
      } catch (e: any) {
        errors++;
        if (sample.length < 8) sample.push(`${r.email} → ${e?.message || 'erreur réseau'}`);
      }
    }

    const stamp = new Date().toISOString();
    await this.settings.set(
      'brevo_last_sync',
      `${stamp} · ${synced} synchronisés / ${errors} erreurs sur ${rows.length}`,
    );

    this.logger.log(
      `Synchro Brevo : ${synced} OK / ${errors} erreurs sur ${rows.length} contacts.`,
    );
    return {
      total: rows.length,
      synced,
      errors,
      enrolled,
      enrollTotal,
      listBuyers: buyers,
      listSellers: sellers,
      sample,
    };
  }

  /** Normalise un numéro TN vers le format E.164 attendu par Brevo (+216…). */
  private normalizePhone(raw: any): string | null {
    if (!raw) return null;
    let s = String(raw).replace(/[\s.\-()]/g, '');
    if (!s) return null;
    if (s.startsWith('+')) return /^\+\d{8,15}$/.test(s) ? s : null;
    if (s.startsWith('00')) s = '+' + s.slice(2);
    else if (/^\d{8}$/.test(s)) s = '+216' + s; // 8 chiffres → numéro tunisien
    else if (/^216\d{8}$/.test(s)) s = '+' + s;
    else return null;
    return /^\+\d{8,15}$/.test(s) ? s : null;
  }
}
