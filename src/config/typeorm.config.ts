import { TypeOrmModuleOptions } from '@nestjs/typeorm';
import { Category } from '../modules/categories/entities/category.entity';
import { Lot } from '../modules/lots/entities/lot.entity';
import { User } from '../modules/users/entities/user.entity';
import { AppSetting } from '../modules/settings/entities/app-setting.entity';
import { ActivityLog } from '../modules/activity-logs/entities/activity-log.entity';
import { Bid } from '../modules/bids/entities/bid.entity';
import { Sale } from '../modules/sales/entities/sale.entity';

// P0-6 — Hardcoded production credentials removed. In production the runtime
// fail-fast lives in validateDatabaseConfig() (called from main.ts); these
// dev-only defaults are non-sensitive (localhost / empty password).
export const typeOrmConfig: TypeOrmModuleOptions = {
  type: 'postgres',
  host: process.env.DB_HOST || 'localhost',
  port: parseInt(process.env.DB_PORT || '5432', 10),
  username: process.env.DB_USER || 'postgres',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'mazadtn',
  schema: process.env.DB_SCHEMA || 'mazadtn',
  entities: [Category, Lot, User, AppSetting, ActivityLog, Bid, Sale],
  synchronize: false,
  logging: true,
};
