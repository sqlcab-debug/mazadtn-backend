import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Request,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { Throttle } from '@nestjs/throttler';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../security/guards/roles.guard';
import { Roles, UserRole } from '../security/decorators/roles.decorator';
import { PaymentsService } from './payments.service';

// ── Routes admin ─────────────────────────────────────────────────────────────

@Controller('payments')
export class PaymentsController {
  constructor(private readonly paymentsService: PaymentsService) {}

  // ── Buyer routes (JWT only) ────────────────────────────────────────────────

  /** GET /payments/my — paiements de l'acheteur connecté */
  @UseGuards(JwtAuthGuard)
  @Get('my')
  getMyPayments(@Request() req: any) {
    return this.paymentsService.findByUser(req.user.id || req.user.sub);
  }

  /** GET /payments/my/:id — détail d'un paiement acheteur */
  @UseGuards(JwtAuthGuard)
  @Get('my/:id')
  getMyPayment(@Param('id') id: string, @Request() req: any) {
    return this.paymentsService.findOneForUser(
      id,
      req.user.id || req.user.sub,
    );
  }

  /** GET /payments/my/:id/pdf — bordereau acheteur (PDF) du paiement de l'acheteur connecté */
  @UseGuards(JwtAuthGuard)
  @Get('my/:id/pdf')
  async getMyPaymentPdf(
    @Param('id') id: string,
    @Request() req: any,
    @Res() res: Response,
  ) {
    const userId = req.user.id || req.user.sub;
    const { buffer, filename } = await this.paymentsService.buildAvisPdf(id, userId);
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Content-Length': String(buffer.length),
    });
    res.end(buffer);
  }

  /** GET /payments/my-invoice/pdf — facture acheteur GROUPÉE (tous ses lots) en PDF */
  @UseGuards(JwtAuthGuard)
  @Get('my-invoice/pdf')
  async getMyGroupedInvoicePdf(@Request() req: any, @Res() res: Response) {
    const userId = req.user.id || req.user.sub;
    const { buffer, filename } = await this.paymentsService.buildBuyerInvoicePdf(userId);
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Content-Length': String(buffer.length),
    });
    res.end(buffer);
  }

  /** POST /payments/my/:id/process — l'acheteur soumet son paiement */
  @UseGuards(JwtAuthGuard)
  @Throttle({ default: { ttl: 60_000, limit: 5 } })   // M2: max 5 payment attempts/min
  @Post('my/:id/process')
  processPayment(
    @Param('id') id: string,
    @Request() req: any,
    @Body() body: { paymentMethod: string; transactionRef?: string; notes?: string },
  ) {
    return this.paymentsService.processPayment(
      id,
      req.user.id || req.user.sub,
      body,
    );
  }

  // ── Admin routes ──────────────────────────────────────────────────────────

  /** GET /payments — liste tous les paiements */
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Get()
  findAll(@Query('status') status?: string) {
    if (status) return this.paymentsService.findByStatus(status as any);
    return this.paymentsService.findAll();
  }

  /** GET /payments/summary — totaux */
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Get('summary')
  getSummary() {
    return this.paymentsService.getSummary();
  }

  /** GET /payments/admin/dunning — vue « Impayés & Défauts » (impayés/défauts/suspendus/cautions). */
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Get('admin/dunning')
  getDunningOverview() {
    return this.paymentsService.getAdminDunningOverview();
  }

  /** GET /payments/admin/buyer-invoices — impayés regroupés par acheteur (facture groupée) */
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Get('admin/buyer-invoices')
  getBuyerInvoiceSummaries() {
    return this.paymentsService.getBuyerInvoiceSummaries();
  }

  /** PATCH /payments/buyer/:userId/pay — VALIDE en 1 clic tous les lots non réglés d'un acheteur */
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Patch('buyer/:userId/pay')
  payBuyerInvoice(
    @Param('userId') userId: string,
    @Body() body: { paymentMethod?: string; notes?: string },
  ) {
    return this.paymentsService.payBuyerInvoice(userId, body);
  }

  /** POST /payments/sync */
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Post('sync')
  sync() {
    return this.paymentsService.syncFromSoldLots();
  }

  /** GET /payments/:id */
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.paymentsService.findOne(id);
  }

  /** PATCH /payments/:id/pay */
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Patch(':id/pay')
  markAsPaid(
    @Param('id') id: string,
    @Body() body: { paymentMethod?: string; notes?: string },
  ) {
    return this.paymentsService.markAsPaid(id, body);
  }

  /** PATCH /payments/:id/overdue */
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Patch(':id/overdue')
  markAsOverdue(@Param('id') id: string) {
    return this.paymentsService.markAsOverdue(id);
  }

  /** PATCH /payments/:id/notes */
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Patch(':id/notes')
  updateNotes(@Param('id') id: string, @Body() body: { notes: string }) {
    return this.paymentsService.updateNotes(id, body.notes);
  }

  /** POST /payments/:id/relance */
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Post(':id/relance')
  sendRelance(@Param('id') id: string) {
    return this.paymentsService.sendRelance(id);
  }
}
