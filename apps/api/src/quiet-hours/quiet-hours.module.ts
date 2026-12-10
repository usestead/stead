import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module';
import { QuietHoursController } from './quiet-hours.controller';
import { QuietHoursService } from './window/quiet-hours.service';

@Module({
  imports: [AuthModule],
  controllers: [QuietHoursController],
  providers: [QuietHoursService],
})
export class QuietHoursModule {}
