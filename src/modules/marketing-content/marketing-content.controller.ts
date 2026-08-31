import {
  Body, Controller, Get, Param, Post, Req, UseGuards,
} from '@nestjs/common';
import { ArrayMaxSize, IsArray, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { MarketingContentService } from './marketing-content.service';
import type { AILanguage, MarketingChannel } from '../ai-provider/ai-provider.types';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../security/guards/roles.guard';
import { Roles, UserRole } from '../security/decorators/roles.decorator';

class LangDto {
  @IsOptional() @IsIn(['fr', 'ar', 'en']) language?: AILanguage;
}
class GenerateContentDto {
  @IsArray() @ArrayMaxSize(6) @IsIn(['facebook', 'instagram', 'tiktok', 'linkedin', 'seo', 'email'], { each: true })
  channels!: MarketingChannel[];
  @IsOptional() @IsIn(['fr', 'ar', 'en']) language?: AILanguage;
  @IsOptional() @IsInt() @Min(1) @Max(3) variants?: number;
  @IsOptional() @IsString() @MaxLength(80) angle?: string;
}
class RejectDto {
  @IsOptional() @IsString() @MaxLength(500) reason?: string;
}

/**
 * AI Marketing Assistant — endpoints ADMIN (RBAC). Génère/analyse/score UNIQUEMENT.
 * Ne publie RIEN, ne dépense RIEN. Rate-limit via ProxyThrottlerGuard global + feature flag.
 */
@Controller('admin/growth/ai')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
export class MarketingContentController {
  constructor(private readonly svc: MarketingContentService) {}

  @Post('lots/:id/analyze')
  analyze(@Req() req: any, @Param('id') id: string, @Body() b: LangDto) {
    return this.svc.analyzeLot(id, b?.language || 'fr', req.user?.sub);
  }

  @Post('lots/:id/content')
  content(@Req() req: any, @Param('id') id: string, @Body() b: GenerateContentDto) {
    return this.svc.generateContent(
      id, { channels: b.channels, language: b.language || 'fr', variants: b.variants, angle: b.angle }, req.user?.sub,
    );
  }

  @Post('lots/:id/video-script')
  video(@Req() req: any, @Param('id') id: string, @Body() b: LangDto) {
    return this.svc.generateVideoScript(id, b?.language || 'fr', req.user?.sub);
  }

  @Get('lots/:id/generations')
  generations(@Param('id') id: string) {
    return this.svc.listGenerations(id);
  }

  @Get('lots/:id/drafts')
  drafts(@Param('id') id: string) {
    return this.svc.listDrafts(id);
  }

  @Get('lots/:id/readiness')
  readiness(@Param('id') id: string) {
    return this.svc.getReadiness(id);
  }

  @Post('drafts/:id/approve')
  approve(@Req() req: any, @Param('id') id: string) {
    return this.svc.approveDraft(id, req.user?.sub);
  }

  @Post('drafts/:id/reject')
  reject(@Req() req: any, @Param('id') id: string, @Body() b: RejectDto) {
    return this.svc.rejectDraft(id, b?.reason || '', req.user?.sub);
  }
}
