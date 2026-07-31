import { Injectable, Logger, NotFoundException } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { Repository, DataSource } from "typeorm";
import { UserAlert } from "./entities/user-alert.entity";
import { EmailService } from "../email/email.service";
import { Optional } from "@nestjs/common";
import { EventEmitter2 } from "@nestjs/event-emitter";
import { emitGrowth } from "../../common/growth-events";

@Injectable()
export class UserAlertsService {
  private readonly logger = new Logger(UserAlertsService.name);

  constructor(
    @InjectRepository(UserAlert)
    private readonly alertsRepo: Repository<UserAlert>,
    private readonly emailService: EmailService,
    private readonly dataSource: DataSource,
    // G1.0 — bus neutre Growth (fire-and-forget, optionnel)
    @Optional()
    private readonly eventEmitter?: EventEmitter2,
  ) {}

  async findByUser(userId: string): Promise<UserAlert[]> {
    return this.alertsRepo.find({ where: { userId }, order: { createdAt: "DESC" } });
  }

  async create(userId: string, dto: { categoryIds: string[]; frequency?: string; label?: string; keyword?: string }): Promise<UserAlert> {
    const alert = this.alertsRepo.create({
      userId,
      categoryIds: dto.categoryIds,
      frequency: dto.frequency || "daily",
      label: dto.label || null,
      keyword: (dto.keyword || "").trim() || null,
      isActive: true,
      lastSentAt: null,
    });
    return this.alertsRepo.save(alert);
  }

  async update(id: string, userId: string, dto: { categoryIds?: string[]; frequency?: string; label?: string; isActive?: boolean; keyword?: string }): Promise<UserAlert> {
    const alert = await this.alertsRepo.findOne({ where: { id, userId } });
    if (!alert) throw new NotFoundException("Alerte introuvable");
    Object.assign(alert, dto);
    return this.alertsRepo.save(alert);
  }

  async delete(id: string, userId: string): Promise<void> {
    const alert = await this.alertsRepo.findOne({ where: { id, userId } });
    if (!alert) throw new NotFoundException("Alerte introuvable");
    await this.alertsRepo.remove(alert);
  }

  async processAlerts(): Promise<void> {
    this.logger.log("Processing user alerts...");
    const now = new Date();
    const alerts = await this.alertsRepo.find({ where: { isActive: true }, relations: ["user"] });

    for (const alert of alerts) {
      try {
        if (alert.lastSentAt) {
          const hours = (now.getTime() - alert.lastSentAt.getTime()) / 3600000;
          if (alert.frequency === "daily" && hours < 23) continue;
          if (alert.frequency === "weekly" && hours < 167) continue;
        }
        const kw = (alert.keyword || "").trim();
        // Si un mot-clé est saisi : recherche "keyword-driven" sur le TITRE OU la DESCRIPTION,
        // toutes catégories confondues (le filtre catégories est alors ignoré).
        // Sinon : filtrage par catégories (comportement historique).
        let whereMatch: string;
        const params: any[] = [];
        if (kw) {
          params.push("%" + kw + "%");
          whereMatch = "(l.title ILIKE $1 OR l.description ILIKE $1)";
        } else {
          if (!alert.categoryIds?.length) continue;
          const ph = alert.categoryIds.map((_, i) => "$" + (i + 1)).join(", ");
          params.push(...alert.categoryIds);
          whereMatch = "l.category_id IN (" + ph + ")";
        }
        const lots = await this.dataSource.query(
          "SELECT l.id, l.title, l.slug, l.current_price, l.starting_price, l.ends_at, l.bid_count, l.image_url, l.status, l.location_city, l.location_governorate, c.name_fr as category_name FROM mazadtn.lots l LEFT JOIN mazadtn.categories c ON c.id = l.category_id JOIN mazadtn.sales s ON s.id = l.sale_id WHERE " + whereMatch + " AND l.deleted_at IS NULL AND s.deleted_at IS NULL AND s.status IN ('upcoming', 'active') AND l.status IN ('active', 'upcoming') AND (l.ends_at IS NULL OR l.ends_at > NOW()) ORDER BY l.created_at DESC LIMIT 20",
          params,
        );

        if (!lots.length) continue;
        const user = alert.user;
        if (!user?.email) continue;

        const firstName = user.firstName || user.email.split("@")[0];
        await this.sendAlertEmail(user.email, firstName, lots, alert);
        alert.lastSentAt = now;
        await this.alertsRepo.save(alert);
        this.logger.log("Alert sent to " + user.email);
        // G1.0 — Événement Growth (SHADOW, fire-and-forget)
        emitGrowth(this.eventEmitter, 'user_alert.matched', { userId: alert.userId, alertId: alert.id, lotsCount: lots.length, keyword: (alert.keyword || null) }, alert.userId ?? null);
      } catch (err) {
        this.logger.error("Alert error for " + alert.id + ": " + err.message);
      }
    }
  }

  /**
   * Envoi de TEST ciblé d'un digest d'alerte vers UNE seule adresse (admin).
   * Réutilise `sendAlertEmail` → email identique à une vraie alerte, avec les
   * liens `/lot/<uuid>` corrigés. Ne modifie aucune alerte existante, n'envoie
   * qu'au destinataire fourni. Si aucune catégorie fournie, prend les
   * catégories ayant le plus de lots actifs/à venir.
   */
  async sendTestAlert(
    email: string,
    categoryIds?: string[],
    label?: string,
    keyword?: string,
  ): Promise<{ sent: boolean; lotsCount: number; categories: number }> {
    const kw = (keyword || "").trim();
    // Miroir EXACT du comportement réel (processAlerts) : si un mot-clé est fourni,
    // on cherche dans le TITRE OU la DESCRIPTION, toutes catégories confondues.
    let lots: any[];
    let catsCount = 0;
    if (kw) {
      lots = await this.dataSource.query(
        "SELECT l.id, l.title, l.slug, l.current_price, l.starting_price, l.ends_at, l.bid_count, l.image_url, l.status, l.location_city, l.location_governorate, c.name_fr as category_name FROM mazadtn.lots l LEFT JOIN mazadtn.categories c ON c.id = l.category_id JOIN mazadtn.sales s ON s.id = l.sale_id WHERE (l.title ILIKE $1 OR l.description ILIKE $1) AND l.deleted_at IS NULL AND s.deleted_at IS NULL AND s.status IN ('upcoming', 'active') AND l.status IN ('active','upcoming') AND (l.ends_at IS NULL OR l.ends_at > NOW()) ORDER BY l.created_at DESC LIMIT 20",
        ["%" + kw + "%"],
      );
    } else {
      let cats = (categoryIds || []).map(String).filter(Boolean);
      if (!cats.length) {
        const rows = await this.dataSource.query(
          "SELECT category_id, COUNT(*)::int AS c FROM mazadtn.lots WHERE status IN ('active','upcoming') AND category_id IS NOT NULL GROUP BY category_id ORDER BY c DESC LIMIT 5",
        );
        cats = rows.map((r: any) => String(r.category_id));
      }
      if (!cats.length) return { sent: false, lotsCount: 0, categories: 0 };
      catsCount = cats.length;
      const ph = cats.map((_, i) => "$" + (i + 1)).join(", ");
      lots = await this.dataSource.query(
        "SELECT l.id, l.title, l.slug, l.current_price, l.starting_price, l.ends_at, l.bid_count, l.image_url, l.status, l.location_city, l.location_governorate, c.name_fr as category_name FROM mazadtn.lots l LEFT JOIN mazadtn.categories c ON c.id = l.category_id JOIN mazadtn.sales s ON s.id = l.sale_id WHERE l.category_id IN (" + ph + ") AND l.deleted_at IS NULL AND s.deleted_at IS NULL AND s.status IN ('upcoming', 'active') AND l.status IN ('active','upcoming') AND (l.ends_at IS NULL OR l.ends_at > NOW()) ORDER BY l.created_at DESC LIMIT 20",
        [...cats],
      );
    }
    if (!lots.length) return { sent: false, lotsCount: 0, categories: catsCount };
    const firstName = email.split("@")[0];
    await this.sendAlertEmail(email, firstName, lots, { label: label || kw || "Test", categoryIds: [] } as any);
    this.logger.log("Test alert sent to " + email + " (" + lots.length + " lots)");
    return { sent: true, lotsCount: lots.length, categories: catsCount };
  }

  private buildLotHtml(lot: any): string {
    const price = parseFloat(lot.current_price || lot.starting_price || 0);
    const priceStr = price.toLocaleString("fr-TN", { minimumFractionDigits: 3 });
    const isActive = lot.status === "active";
    const statusLabel = isActive ? "En cours" : "A venir";
    const statusColor = isActive ? "#16a34a" : "#2563eb";
    const statusBg = isActive ? "#dcfce7" : "#dbeafe";
    // La page lot (/lot/:id) attend l'UUID (ParseUUIDPipe) — pas le slug, sinon
    // l'email mène à une page d'erreur. On lie donc toujours par lot.id.
    const lotUrl = "https://mazadtn.com/lot/" + lot.id;
    const img = lot.image_url ? "<img src=" + lot.image_url + " alt=" + lot.title + " style=width:100%;height:180px;object-fit:cover;>" : "";
    const loc = lot.location_city ? "<p style=margin:0 0 8px;font-size:12px;color:#64748b;>" + lot.location_city + (lot.location_governorate ? " (" + lot.location_governorate + ")" : "") + "</p>" : "";
    return "<div style=border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;margin-bottom:16px;>" + img + "<div style=padding:16px;><div style=display:flex;justify-content:space-between;margin-bottom:8px;><span style=font-size:11px;color:#64748b;>" + (lot.category_name || "") + "</span><span style=font-size:11px;font-weight:700;color:" + statusColor + ";background:" + statusBg + ";padding:2px 8px;border-radius:20px;>" + statusLabel + "</span></div><h3 style=margin:0 0 8px;font-size:15px;font-weight:700;color:#1e293b;>" + lot.title + "</h3>" + loc + "<div style=display:flex;align-items:center;justify-content:space-between;margin-top:12px;><div><span style=font-size:20px;font-weight:900;color:#1e3a8a;>" + priceStr + "</span><span style=font-size:12px;color:#94a3b8;margin-left:4px;>TND</span></div><a href=" + lotUrl + " style=background:#1d4ed8;color:#fff;padding:8px 16px;border-radius:8px;text-decoration:none;font-size:13px;font-weight:600;>Voir le lot</a></div></div></div>";
  }

  private async sendAlertEmail(email: string, firstName: string, lots: any[], alert: UserAlert): Promise<void> {
    const lotsHtml = lots.map(l => this.buildLotHtml(l)).join("");
    const labelText = alert.label ? " - " + alert.label : "";
    const count = lots.length;
    const html = "<!DOCTYPE html><html lang=fr><head><meta charset=UTF-8></head><body style=margin:0;padding:0;background:#f1f5f9;font-family:Arial,sans-serif;><div style=max-width:600px;margin:30px auto;background:#fff;border-radius:16px;overflow:hidden;box-shadow:0 4px 20px rgba(0,0,0,0.08);><div style=background:linear-gradient(135deg,#1e3a8a,#1d4ed8);padding:24px 32px;><div style=color:#fff;font-size:22px;font-weight:900;>MazadTN</div><div style=color:#93c5fd;font-size:12px;>Encheres en ligne - Tunisie</div></div><div style=padding:28px 32px;><div style=background:#eff6ff;border:2px solid #bfdbfe;border-radius:12px;padding:16px 20px;margin-bottom:24px;><div style=font-weight:800;color:#1e3a8a;font-size:15px;>Votre alerte" + labelText + "</div><div style=color:#3b82f6;font-size:12px;margin-top:4px;>" + count + " lot" + (count > 1 ? "s" : "") + " correspond" + (count > 1 ? "ent" : "") + " a vos criteres</div></div><p style=color:#1e293b;font-size:14px;margin:0 0 20px;>Bonjour <strong>" + firstName + "</strong>,</p><p style=color:#475569;font-size:14px;margin:0 0 24px;>Voici les lots correspondant a votre alerte. Encherissez avant la cloture !</p>" + lotsHtml + "<div style=text-align:center;margin-top:24px;><a href=https://mazadtn.com/catalogue style=background:#1d4ed8;color:#fff;padding:12px 28px;border-radius:10px;text-decoration:none;font-size:14px;font-weight:700;display:inline-block;>Voir tous les lots</a></div><hr style=border:none;border-top:1px solid #e2e8f0;margin:28px 0 16px;><p style=color:#94a3b8;font-size:11px;text-align:center;margin:0;>Vous recevez cet email car vous avez configure une alerte sur MazadTN.<br><a href=https://mazadtn.com/dashboard style=color:#64748b;>Gerer mes alertes</a></p></div></div></body></html>";
    await this.emailService.send({
      to: email,
      subject: count + " lot" + (count > 1 ? "s" : "") + " correspondent a votre alerte - MazadTN",
      html,
      fromAccount: "alerts",
    });
  }
}
