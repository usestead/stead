import {
  Controller,
  Delete,
  Get,
  Inject,
  NotFoundException,
  Param,
  ParseUUIDPipe,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCookieAuth,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';

import { CurrentUser } from '../auth/auth-context';
import { OwnerMcpGrants } from '../credential-store/mcp-grants';
import {
  OwnerMcpGrantDisconnectResponse,
  OwnerMcpGrantListResponse,
  toOwnerMcpGrantResponse,
} from './dto/owner-mcp-grant.dto';
import {
  disconnectOwnerGrant,
  type OwnerGrantDisconnectDeps,
} from './owner-grants/owner-grant-disconnect';

export const OWNER_GRANT_DISCONNECT_DEPS = Symbol(
  'OWNER_GRANT_DISCONNECT_DEPS',
);

// The owner is ALWAYS `@CurrentUser()`: no route parameter, query, or body
// field names a user. A grant id of another owner reads as an unknown id (T8).
@ApiTags('mcp-oauth')
@ApiBearerAuth('bearer')
@ApiCookieAuth('cookie')
@Controller('api/v1/me/mcp/grants')
export class OwnerMcpGrantsController {
  constructor(
    @Inject(OwnerMcpGrants)
    private readonly grants: Pick<OwnerMcpGrants, 'list'>,
    @Inject(OWNER_GRANT_DISCONNECT_DEPS)
    private readonly disconnectDeps: OwnerGrantDisconnectDeps,
  ) {}

  @Get()
  @ApiOperation({ operationId: 'listOwnerMcpGrants' })
  @ApiOkResponse({ type: OwnerMcpGrantListResponse })
  @ApiUnauthorizedResponse()
  async list(
    @CurrentUser() userId: string,
  ): Promise<OwnerMcpGrantListResponse> {
    const grants = await this.grants.list(userId);

    return { grants: grants.map(toOwnerMcpGrantResponse) };
  }

  @Delete(':id')
  @ApiOperation({ operationId: 'disconnectOwnerMcpGrant' })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOkResponse({ type: OwnerMcpGrantDisconnectResponse })
  @ApiUnauthorizedResponse()
  @ApiNotFoundResponse({ description: 'The caller has no grant with this id.' })
  async disconnect(
    @CurrentUser() userId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<OwnerMcpGrantDisconnectResponse> {
    const result = await disconnectOwnerGrant(this.disconnectDeps, userId, id);

    if (result === undefined) throw new NotFoundException();

    return { revocation: result.revocation };
  }
}
