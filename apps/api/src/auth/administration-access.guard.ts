import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
} from '@nestjs/common';

import {
  InstanceConfigService,
  type InstanceConfigReader,
} from '../instance-config/instance-config.service';
import type { SteadConfig } from '../instance-config/stead-config';
import { getAuthContext, type AuthenticatedRequest } from './auth-context';

export function canAccessAdministration(
  config: Pick<SteadConfig, 'adminUserIds'>,
  userId: string,
): boolean {
  return config.adminUserIds.includes(userId);
}

@Injectable()
export class AdministrationAccessGuard implements CanActivate {
  constructor(
    @Inject(InstanceConfigService)
    private readonly instanceConfig: InstanceConfigReader,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const { userId } = getAuthContext(request);

    if (!canAccessAdministration(this.instanceConfig.config, userId)) {
      throw new ForbiddenException('Administration access is required');
    }

    return true;
  }
}
