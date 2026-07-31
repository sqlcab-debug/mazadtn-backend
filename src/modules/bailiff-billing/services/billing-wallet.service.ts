/**
 * BillingWalletService — portefeuille huissier + registre append-only.
 *
 * - ensureWallet: crée le wallet de l'huissier s'il n'existe pas (idempotent).
 * - recordTransaction: enregistre un mouvement immuable + met à jour les soldes,
 *   de façon idempotente (idempotency_key unique). Ne lève jamais (best-effort).
 */
import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { BailiffWalletTransactionType } from '../enums/billing.enums';

export interface WalletTxInput {
  bailiffId: string;
  bailiffOfficeId?: string | null;
  transactionType: BailiffWalletTransactionType;
  amount: number; // positif = crédit available ; les types de blocage gèrent pending/blocked
  invoiceId?: string | null;
  paymentId?: string | null;
  description?: string | null;
  idempotencyKey: string;
}

@Injectable()
export class BillingWalletService {
  private readonly logger = new Logger(BillingWalletService.name);

  constructor(
    @InjectDataSource()
    private readonly dataSource: DataSource,
  ) {}

  /** Crée (si absent) et retourne l'id du wallet de l'huissier. */
  async ensureWallet(bailiffId: string, bailiffOfficeId: string | null = null): Promise<string> {
    const existing = await this.dataSource.query(
      `SELECT id FROM mazadtn.bailiff_wallets WHERE bailiff_id = $1 LIMIT 1`,
      [bailiffId],
    );
    if (existing?.length) return String(existing[0].id);
    // INSERT idempotent grâce à l'index unique (bailiff_id) ; en cas de course, on relit.
    const inserted = await this.dataSource.query(
      `INSERT INTO mazadtn.bailiff_wallets (bailiff_id, bailiff_office_id)
       VALUES ($1, $2)
       ON CONFLICT (bailiff_id) DO NOTHING
       RETURNING id`,
      [bailiffId, bailiffOfficeId],
    );
    if (inserted?.length) return String(inserted[0].id);
    const reread = await this.dataSource.query(
      `SELECT id FROM mazadtn.bailiff_wallets WHERE bailiff_id = $1 LIMIT 1`,
      [bailiffId],
    );
    return String(reread[0].id);
  }

  /**
   * Enregistre un mouvement de portefeuille (idempotent) et met à jour les soldes.
   * Best-effort : en cas d'erreur, log + retourne false sans propager.
   */
  async recordTransaction(input: WalletTxInput): Promise<boolean> {
    try {
      const walletId = await this.ensureWallet(input.bailiffId, input.bailiffOfficeId ?? null);

      // idempotence : si la clé existe déjà, no-op
      const dup = await this.dataSource.query(
        `SELECT 1 FROM mazadtn.bailiff_wallet_transactions WHERE idempotency_key = $1 LIMIT 1`,
        [input.idempotencyKey],
      );
      if (dup?.length) {
        this.logger.debug(`wallet tx already recorded: ${input.idempotencyKey}`);
        return false;
      }

      const isCredit = this.isCredit(input.transactionType);
      const delta = isCredit ? Math.abs(input.amount) : -Math.abs(input.amount);

      await this.dataSource.transaction(async (mgr) => {
        const wrows = await mgr.query(
          `SELECT available_balance, total_earned, total_paid_out
           FROM mazadtn.bailiff_wallets WHERE id = $1 FOR UPDATE`,
          [walletId],
        );
        const before = num(wrows?.[0]?.available_balance, 0);
        const after = round3(before + delta);
        const earnedInc = input.transactionType === BailiffWalletTransactionType.INVOICE_CREATED
          ? Math.abs(input.amount) : 0;
        const paidOutInc = input.transactionType === BailiffWalletTransactionType.PAYOUT_SENT
          ? Math.abs(input.amount) : 0;

        await mgr.query(
          `INSERT INTO mazadtn.bailiff_wallet_transactions
             (wallet_id, bailiff_id, invoice_id, payment_id, transaction_type, amount,
              balance_before, balance_after, description, idempotency_key)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
           ON CONFLICT (idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING`,
          [
            walletId, input.bailiffId, input.invoiceId ?? null, input.paymentId ?? null,
            input.transactionType, Math.abs(input.amount), before, after,
            input.description ?? null, input.idempotencyKey,
          ],
        );

        await mgr.query(
          `UPDATE mazadtn.bailiff_wallets
           SET available_balance = $2,
               total_earned   = total_earned   + $3,
               total_paid_out = total_paid_out + $4,
               updated_at = NOW()
           WHERE id = $1`,
          [walletId, after, earnedInc, paidOutInc],
        );
      });
      return true;
    } catch (e: any) {
      this.logger.warn(`recordTransaction error (non-fatal): ${e?.message}`);
      return false;
    }
  }

  private isCredit(t: BailiffWalletTransactionType): boolean {
    return (
      t === BailiffWalletTransactionType.INVOICE_CREATED ||
      t === BailiffWalletTransactionType.PAYMENT_RECEIVED ||
      t === BailiffWalletTransactionType.REFUND ||
      t === BailiffWalletTransactionType.UNBLOCKED_AMOUNT
    );
  }
}

function num(v: any, dflt: number): number {
  const n = typeof v === 'string' ? parseFloat(v) : v;
  return Number.isFinite(n) ? n : dflt;
}
function round3(n: number): number {
  return Math.round((n + Number.EPSILON) * 1000) / 1000;
}
