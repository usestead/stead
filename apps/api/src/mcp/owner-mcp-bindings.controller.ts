import {
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCookieAuth,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';

import { CurrentUser } from '../auth/auth-context';
import {
  OwnerMcpBindingListResponse,
  toOwnerMcpBindingResponse,
} from './dto/owner-mcp-binding.dto';
import {
  ConfirmOwnerMcpBindingRequest,
  OwnerMcpLoginFailure,
} from './dto/owner-mcp-login.dto';
import {
  confirmBinding,
  type OwnerBindingDeps,
} from './owner-logins/owner-binding';

export const OWNER_BINDING_DEPS = Symbol('OWNER_BINDING_DEPS');

// The owner is ALWAYS `@CurrentUser()`: no route parameter or body field
// names a user, a Machine, or a root. A binding of another owner is not found (T8).
@ApiTags('mcp-oauth')
@ApiBearerAuth('bearer')
@ApiCookieAuth('cookie')
@Controller('api/v1/me/mcp/bindings')
export class OwnerMcpBindingsController {
  constructor(
    @Inject(OWNER_BINDING_DEPS)
    private readonly deps: OwnerBindingDeps,
  ) {}

  @Get()
  @ApiOperation({
    operationId: 'listOwnerMcpBindings',
    description:
      'Lists the grant bindings of the caller with the state of their grants. It sends no request to a server.',
  })
  @ApiOkResponse({ type: OwnerMcpBindingListResponse })
  @ApiUnauthorizedResponse()
  async list(
    @CurrentUser() userId: string,
  ): Promise<OwnerMcpBindingListResponse> {
    const rows = await this.deps.bindings.list(userId);
    const grants = await this.deps.grants.list(userId);

    return {
      bindings: rows.map((row) => toOwnerMcpBindingResponse(row, grants)),
    };
  }

  @Post()
  @HttpCode(204)
  @ApiOperation({
    operationId: 'confirmOwnerMcpBinding',
    description:
      'Confirms the use of a standing owner grant for one Workspace entry of a Chat. The Machine and the root come from the Chat, and the entry is read again.',
  })
  @ApiNoContentResponse()
  @ApiNotFoundResponse({
    description:
      'The caller has no such Chat, or its Workspace has no OAuth entry of that name.',
  })
  @ApiBadRequestResponse({ description: 'The request is malformed.' })
  @ApiConflictResponse({ type: OwnerMcpLoginFailure })
  @ApiUnauthorizedResponse()
  async confirm(
    @CurrentUser() userId: string,
    @Body() body: ConfirmOwnerMcpBindingRequest,
  ): Promise<void> {
    const result = await confirmBinding(this.deps, userId, {
      chatId: body.chatId,
      root: body.root,
      serverName: body.server,
      resource: body.resource,
      issuer: body.issuer,
      digest: { digest: body.digest, keyId: body.digestKeyId },
    });

    if (result === 'not_found') throw new NotFoundException();

    if (result !== 'confirmed') throw new ConflictException({ reason: result });
  }

  @Delete(':id')
  @HttpCode(204)
  @ApiOperation({
    operationId: 'disconnectOwnerMcpBinding',
    description:
      'Deletes a grant binding and the pending logins of its target, resource, and issuer.',
  })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiNoContentResponse()
  @ApiBadRequestResponse({ description: 'Malformed binding id' })
  @ApiNotFoundResponse({
    description: 'The caller has no binding with this id.',
  })
  @ApiUnauthorizedResponse()
  async disconnect(
    @CurrentUser() userId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    if (!(await this.deps.bindings.disconnect(userId, id))) {
      throw new NotFoundException();
    }
  }
}
