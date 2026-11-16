import { Module } from '@nestjs/common';
import { ContentTranslationHistoryService } from './content-translation-history.service';

/**
 * PHASE 8B-1/8B-2 — Traçabilité des traductions de contenu.
 *
 * Fournit `ContentTranslationHistoryService` (écriture atomique
 * content_translation_history + miroir activity_logs). Le service n'utilise que
 * le `DataSource` global (déjà fourni par TypeOrmModule.forRoot), donc aucun
 * `forFeature` n'est requis ici. Importé par LotsModule et SalesModule.
 */
@Module({
  providers: [ContentTranslationHistoryService],
  exports: [ContentTranslationHistoryService],
})
export class ContentTranslationModule {}
