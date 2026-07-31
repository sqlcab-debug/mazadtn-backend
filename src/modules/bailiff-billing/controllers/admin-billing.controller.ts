/**
 * AdminBillingController — endpoints d'administration de la facturation.
 * ADMIN / SUPER_ADMIN / SUPERVISOR. Mutations protégées par MFA.
 * Gated par BillingEnabledGuard (accessible en SHADOW pour validation interne).
 */
import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { RolesGuard } from '../../security/guards/roles.guard';
import { Roles, UserRole } from '../../security/decorators/roles.decorator';
import { MfaEnforcementGuard } from '../../security/guards/mfa-enforcement.guard';
import { BillingService } from '../services/billing.service';
import { BillingEnabledGuard } from '../guards/billing-enabled.guard';
import {
  CancelInvoiceDto,
  CreateFeeRuleDto,
  ListInvoicesQueryDto,
  ManualInvoiceDto,
  RecordPaymentDto,
} from '../dto/billing.dto';

@Controller('admin/billing')
@UseGuards(RolesGuard, BillingEnabledGuard)
@Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.SUPERVISOR)
export class AdminBillingController {
  constructor(private readonly billing: BillingService) {}

  @Get('invoices')
  list(@Query() q: ListInvoicesQueryDto) {
    return this.billing.adminList({ status: q.status, type: q.type, bailiffId: q.bailiffId });
  }

  @Get('invoices/:id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.billing.adminGet(id);
  }

  @Get('payments')
  payments(@Query() q: ListInvoicesQueryDto) {
    return this.billing.listPayments({ bailiffId: q.bailiffId });
  }

  @Get('wallets')
  wallets() {
    return this.billing.listWallets();
  }

  @Get('fee-rules')
  feeRules() {
    return this.billing.listFeeRules();
  }

  @Post('fee-rules')
  @UseGuards(MfaEnforcementGuard)
  createFeeRule(@Body() dto: CreateFeeRuleDto, @Req() req: any) {
    return this.billing.createFeeRule(dto, req.user);
  }

  @Post('invoices/:id/payments')
  @UseGuards(MfaEnforcementGuard)
  recordPayment(@Param('id', ParseUUIDPipe) id: string, @Body() dto: RecordPaymentDto, @Req() req: any) {
    return this.billing.recordPayment(id, dto, req.user);
  }

  @Post('invoices/:id/mark-paid')
  @UseGuards(MfaEnforcementGuard)
  async markPaid(@Param('id', ParseUUIDPipe) id: string, @Req() req: any) {
    const inv = await this.billing.adminGet(id);
    // règle le restant dû en un seul paiement
    return this.billing.recordPayment(id, { amount: Number(inv.total_amount), method: 'INTERNAL_SETTLEMENT' }, req.user);
  }

  @Post('invoices/:id/cancel')
  @UseGuards(MfaEnforcementGuard)
  cancel(@Param('id', ParseUUIDPipe) id: string, @Body() dto: CancelInvoiceDto, @Req() req: any) {
    return this.billing.cancelInvoice(id, dto.reason, req.user);
  }

  @Post('manual-invoice')
  @UseGuards(MfaEnforcementGuard)
  manualInvoice(@Body() dto: ManualInvoiceDto, @Req() req: any) {
    return this.billing.createManualInvoice(dto, req.user);
  }

  @Post('seed-fee-rules')
  @UseGuards(MfaEnforcementGuard)
  seed(@Req() req: any) {
    return this.billing.seedDefaultFeeRules(req?.user?.sub ?? null).then((n) => ({ seeded: n }));
  }
}
