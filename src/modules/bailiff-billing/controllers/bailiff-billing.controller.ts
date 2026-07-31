/**
 * BailiffBillingController — endpoints LECTURE pour l'huissier (scoping strict).
 * Un huissier ne voit QUE ses propres factures (bailiff_id = req.user.sub).
 *
 * - /config : statut feature-flag (toujours accessible, pour piloter l'onglet UI)
 * - autres routes : gated par BillingExposedGuard (404 si OFF ou SHADOW)
 */
import {
  Controller,
  Get,
  Param,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { RolesGuard } from '../../security/guards/roles.guard';
import { Roles, UserRole } from '../../security/decorators/roles.decorator';
import { BillingService } from '../services/billing.service';
import { BillingPdfService } from '../services/billing-pdf.service';
import { BillingConfigService } from '../services/billing-config.service';
import { BillingExposedGuard } from '../guards/billing-enabled.guard';
import { ListInvoicesQueryDto } from '../dto/billing.dto';

function uid(req: any): string {
  return String(req?.user?.sub || req?.user?.id || '');
}

@Controller('bailiff/billing')
@UseGuards(RolesGuard)
@Roles(UserRole.BAILIFF) // RolesGuard mappe huissier/auctioneer → BAILIFF
export class BailiffBillingController {
  constructor(
    private readonly billing: BillingService,
    private readonly pdf: BillingPdfService,
    private readonly config: BillingConfigService,
  ) {}

  /** Statut du module pour l'UI (affiche/masque l'onglet Facturation). */
  @Get('config')
  getConfig() {
    return { enabled: this.config.enabled, exposedToBailiff: this.config.exposedToBailiff };
  }

  @Get('summary')
  @UseGuards(BillingExposedGuard)
  summary(@Req() req: any) {
    return this.billing.summaryForBailiff(uid(req));
  }

  @Get('invoices')
  @UseGuards(BillingExposedGuard)
  invoices(@Req() req: any, @Query() q: ListInvoicesQueryDto) {
    return this.billing.listForBailiff(uid(req), { status: q.status, type: q.type });
  }

  @Get('invoices/:id')
  @UseGuards(BillingExposedGuard)
  invoice(@Req() req: any, @Param('id') id: string) {
    return this.billing.getForBailiff(uid(req), id);
  }

  @Get('invoices/:id/pdf')
  @UseGuards(BillingExposedGuard)
  async invoicePdf(@Req() req: any, @Param('id') id: string, @Res() res: any) {
    await this.billing.getForBailiff(uid(req), id); // garantit l'appartenance (403 sinon)
    const result = await this.pdf.generateAndStore(id);
    if (!result) {
      res.status(404).json({ message: 'Facture introuvable.' });
      return;
    }
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${id}.pdf"`);
    res.send(result.buffer);
  }

  @Get('wallet')
  @UseGuards(BillingExposedGuard)
  wallet(@Req() req: any) {
    return this.billing.getWalletForBailiff(uid(req));
  }

  @Get('wallet/transactions')
  @UseGuards(BillingExposedGuard)
  walletTransactions(@Req() req: any) {
    return this.billing.getWalletTransactions(uid(req));
  }
}
