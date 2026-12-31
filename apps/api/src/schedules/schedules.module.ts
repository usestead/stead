import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module';
import { SchedulesService } from './owner/schedules.service';
import { SchedulesController } from './schedules.controller';

@Module({
  imports: [AuthModule],
  controllers: [SchedulesController],
  providers: [SchedulesService],
})
export class SchedulesModule {}
