import { Injectable } from '@nestjs/common';
import { DirtyRegistry } from './debounce';

/** Registre « dirty » partagé (singleton NestJS) entre le listener event-driven et le cron. */
@Injectable()
export class TemporalDirtyRegistry extends DirtyRegistry {}
