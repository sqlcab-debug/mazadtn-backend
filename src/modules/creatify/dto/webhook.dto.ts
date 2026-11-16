import { IsOptional, IsString, Length } from 'class-validator';

/**
 * Payload webhook Creatify (link_to_videos).
 * ⚠️ Creatify NE DOCUMENTE PAS de signature/HMAC de webhook → ce payload est traité comme
 * NON FIABLE : seul `id` sert à corréler le job ; l'état réel est ensuite re-lu via un
 * GET authentifié /link_to_videos/{id} (voir CreatifyService.syncFromProvider).
 * Le contrôleur applique un ValidationPipe tolérant (forbidNonWhitelisted:false) car
 * Creatify peut ajouter des champs ; on ne veut pas rejeter un webhook légitime.
 */
export class CreatifyWebhookDto {
  @IsString()
  @Length(1, 120)
  id!: string;

  @IsOptional()
  @IsString()
  status?: string;

  @IsOptional()
  @IsString()
  failed_reason?: string;

  @IsOptional()
  @IsString()
  video_output?: string;

  @IsOptional()
  @IsString()
  video_thumbnail?: string;
}
