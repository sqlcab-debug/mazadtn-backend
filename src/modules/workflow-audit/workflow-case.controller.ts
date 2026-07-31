import { Body, Controller, ForbiddenException, Get, Param, ParseUUIDPipe, Post, Query, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../security/guards/roles.guard';
import { Roles, UserRole } from '../security/decorators/roles.decorator';
import { WorkflowCaseService } from './workflow-case.service';
import { CaseActionDto, CaseCommentDto } from './dto/case-action.dto';

/**
 * API de traitement humain des anomalies (Sprint V4-A). Commandes EXPLICITES (aucun PATCH générique).
 * Gaté par WORKFLOW_AUDIT_CASE_MANAGEMENT_ENABLED (OFF → 403). READ-ONLY métier : n'écrit que
 * dans workflow_audit_findings/actions/comments. Le périmètre huissier/superviseur est vérifié serveur.
 */
@Controller()
@UseGuards(JwtAuthGuard, RolesGuard)
export class WorkflowCaseController {
  constructor(private readonly svc: WorkflowCaseService) {}

  private assertEnabled() {
    if (!this.svc.isEnabled()) throw new ForbiddenException('Traitement des anomalies désactivé (WORKFLOW_AUDIT_CASE_MANAGEMENT_ENABLED=false).');
  }

  // ── Commandes ADMIN ──
  @Post('admin/workflow-audit/findings/:id/assign')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  assign(@Param('id', new ParseUUIDPipe()) id: string, @Body() dto: CaseActionDto, @Req() req: any) {
    this.assertEnabled(); return this.svc.transition('ASSIGN', id, dto, req.user);
  }
  @Post('admin/workflow-audit/findings/:id/start-review')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  startReview(@Param('id', new ParseUUIDPipe()) id: string, @Body() dto: CaseActionDto, @Req() req: any) {
    this.assertEnabled(); return this.svc.transition('START_REVIEW', id, dto, req.user);
  }
  @Post('admin/workflow-audit/findings/:id/resolve')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  resolve(@Param('id', new ParseUUIDPipe()) id: string, @Body() dto: CaseActionDto, @Req() req: any) {
    this.assertEnabled(); return this.svc.transition('APPROVE_RESOLUTION', id, dto, req.user);
  }
  @Post('admin/workflow-audit/findings/:id/reject-resolution')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  reject(@Param('id', new ParseUUIDPipe()) id: string, @Body() dto: CaseActionDto, @Req() req: any) {
    this.assertEnabled(); return this.svc.transition('REJECT_RESOLUTION', id, dto, req.user);
  }
  @Post('admin/workflow-audit/findings/:id/dismiss')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  dismiss(@Param('id', new ParseUUIDPipe()) id: string, @Body() dto: CaseActionDto, @Req() req: any) {
    this.assertEnabled(); return this.svc.transition('DISMISS', id, dto, req.user);
  }
  @Post('admin/workflow-audit/findings/:id/reopen')
  @Roles(UserRole.SUPER_ADMIN)
  reopen(@Param('id', new ParseUUIDPipe()) id: string, @Body() dto: CaseActionDto, @Req() req: any) {
    this.assertEnabled(); return this.svc.transition('REOPEN', id, dto, req.user);
  }
  @Get('admin/workflow-audit/case/dashboard')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  dashboard() { this.assertEnabled(); return this.svc.statusCounts(); }

  // Picker d'assignation (paginé/recherchable, filtré par rôle attendu)
  @Get('admin/workflow-audit/assignable-users')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  assignableUsers(@Query('ownerType') ownerType: string, @Query('search') search?: string, @Query('limit') limit?: string) {
    this.assertEnabled(); return this.svc.assignableUsers(ownerType, search, Number(limit) || 20);
  }

  // Findings du responsable connecté (JWT + rôle + périmètre serveur)
  @Get('workflow-audit/my-findings')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.SUPERVISOR, UserRole.BAILIFF)
  myFindings(@Req() req: any, @Query('status') status?: string, @Query('limit') limit?: string) {
    this.assertEnabled(); return this.svc.myFindings(req.user, { status, limit: Number(limit) || 50 });
  }

  // ── Commandes RESPONSABLE (admin + superviseur + huissier ; périmètre vérifié serveur) ──
  @Post('workflow-audit/findings/:id/take-ownership')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.SUPERVISOR, UserRole.BAILIFF)
  take(@Param('id', new ParseUUIDPipe()) id: string, @Body() dto: CaseActionDto, @Req() req: any) {
    this.assertEnabled(); return this.svc.transition('TAKE_OWNERSHIP', id, dto, req.user);
  }
  @Post('workflow-audit/findings/:id/start')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.SUPERVISOR, UserRole.BAILIFF)
  start(@Param('id', new ParseUUIDPipe()) id: string, @Body() dto: CaseActionDto, @Req() req: any) {
    this.assertEnabled(); return this.svc.transition('START_WORK', id, dto, req.user);
  }
  @Post('workflow-audit/findings/:id/request-correction')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.SUPERVISOR, UserRole.BAILIFF)
  requestCorrection(@Param('id', new ParseUUIDPipe()) id: string, @Body() dto: CaseActionDto, @Req() req: any) {
    this.assertEnabled(); return this.svc.transition('REQUEST_CORRECTION', id, dto, req.user);
  }
  @Post('workflow-audit/findings/:id/submit-review')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.SUPERVISOR, UserRole.BAILIFF)
  submitReview(@Param('id', new ParseUUIDPipe()) id: string, @Body() dto: CaseActionDto, @Req() req: any) {
    this.assertEnabled(); return this.svc.transition('SUBMIT_FOR_REVIEW', id, dto, req.user);
  }
  @Post('workflow-audit/findings/:id/comment')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.SUPERVISOR, UserRole.BAILIFF)
  comment(@Param('id', new ParseUUIDPipe()) id: string, @Body() dto: CaseCommentDto, @Req() req: any) {
    this.assertEnabled(); return this.svc.addComment(id, dto, req.user);
  }

  // ── Lecture (timeline + commentaires) ──
  @Get('workflow-audit/findings/:id/case')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.SUPERVISOR, UserRole.BAILIFF)
  caseDetail(@Param('id', new ParseUUIDPipe()) id: string, @Req() req: any) {
    this.assertEnabled(); return this.svc.getFindingScoped(id, req.user);
  }

  @Get('workflow-audit/findings/:id/actions')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.SUPERVISOR, UserRole.BAILIFF)
  actions(@Param('id', new ParseUUIDPipe()) id: string) { this.assertEnabled(); return this.svc.listActions(id); }
  @Get('workflow-audit/findings/:id/comments')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.SUPERVISOR, UserRole.BAILIFF)
  comments(@Param('id', new ParseUUIDPipe()) id: string) { this.assertEnabled(); return this.svc.listComments(id); }
}
