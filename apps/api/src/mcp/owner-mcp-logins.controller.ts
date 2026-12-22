import {
  Body,
  Controller,
  Header,
  HttpCode,
  Inject,
  Logger,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiCookieAuth,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';

import { CurrentUser } from '../auth/auth-context';
import {
  CompleteOwnerMcpLoginRequest,
  CompleteOwnerMcpLoginResponse,
  ConnectOwnerMcpServerRequest,
  OwnerMcpConnectResponse,
  OwnerMcpLoginFailure,
  toOwnerMcpConnectResponse,
} from './dto/owner-mcp-login.dto';
import { McpOAuthError } from './oauth/oauth-failure';
import {
  connectBinding,
  connectChatEntry,
  connectDeclaration,
  type OwnerLoginRouteDeps,
} from './owner-logins/owner-connect';
import {
  completeOwnerLogin,
  type OwnerConnectOffer,
} from './owner-logins/owner-login';

export const OWNER_CONNECT_DEPS = Symbol('OWNER_CONNECT_DEPS');

const logger = new Logger('OwnerMcpLogins');

/** A failure names its closed reason only: never a URL, a host, or a body. */
function failure(error: unknown): never {
  if (!(error instanceof McpOAuthError)) throw error;

  logger.warn(`An owner MCP login failed: ${error.reason}.`);

  if (error.reason === 'login_not_found') {
    throw new NotFoundException({ reason: error.reason });
  }

  throw new UnprocessableEntityException({ reason: error.reason });
}

function offered(
  offer: OwnerConnectOffer | undefined,
): OwnerMcpConnectResponse {
  if (offer === undefined) throw new NotFoundException();

  return toOwnerMcpConnectResponse(offer);
}

// The owner is ALWAYS `@CurrentUser()`: no route parameter or body field
// names a user, a Machine, or a root. A login of another owner is not found (T8).
@ApiTags('mcp-oauth')
@ApiBearerAuth('bearer')
@ApiCookieAuth('cookie')
@Controller('api/v1')
export class OwnerMcpLoginsController {
  constructor(
    @Inject(OWNER_CONNECT_DEPS)
    private readonly deps: OwnerLoginRouteDeps,
  ) {}

  @Post('me/mcp/connect')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    operationId: 'connectOwnerMcpServer',
    description:
      'Starts an owner login for a Workspace entry of a Chat. The Machine and the root come from the Chat.',
  })
  @ApiOkResponse({ type: OwnerMcpConnectResponse })
  @ApiBadRequestResponse({ description: 'The request is malformed.' })
  @ApiUnprocessableEntityResponse({ type: OwnerMcpLoginFailure })
  @ApiNotFoundResponse({
    description:
      'The caller has no such Chat, or its Workspace has no OAuth entry of that name.',
  })
  @ApiUnauthorizedResponse()
  async connect(
    @CurrentUser() userId: string,
    @Body() body: ConnectOwnerMcpServerRequest,
  ): Promise<OwnerMcpConnectResponse> {
    try {
      return offered(
        await connectChatEntry(this.deps, userId, {
          chatId: body.chatId,
          serverName: body.server,
        }),
      );
    } catch (error) {
      return failure(error);
    }
  }

  @Post('me/mcp/bindings/:id/connect')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    operationId: 'connectOwnerMcpBinding',
    description:
      'Starts an owner login for the entry of a grant binding, read from its Machine and root.',
  })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOkResponse({ type: OwnerMcpConnectResponse })
  @ApiBadRequestResponse({ description: 'The request is malformed.' })
  @ApiUnprocessableEntityResponse({ type: OwnerMcpLoginFailure })
  @ApiNotFoundResponse({
    description: 'The caller has no such binding, or its entry is gone.',
  })
  @ApiUnauthorizedResponse()
  async connectBinding(
    @CurrentUser() userId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<OwnerMcpConnectResponse> {
    try {
      return offered(await connectBinding(this.deps, userId, id));
    } catch (error) {
      return failure(error);
    }
  }

  @Post('me/mcp/servers/:id/connect')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    operationId: 'connectOwnerMcpDeclaration',
    description: 'Starts an owner login for an `oauth` declaration.',
  })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOkResponse({ type: OwnerMcpConnectResponse })
  @ApiBadRequestResponse({ description: 'The request is malformed.' })
  @ApiUnprocessableEntityResponse({ type: OwnerMcpLoginFailure })
  @ApiNotFoundResponse({
    description: 'The caller has no `oauth` declaration with this id.',
  })
  @ApiUnauthorizedResponse()
  async connectDeclaration(
    @CurrentUser() userId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<OwnerMcpConnectResponse> {
    try {
      return offered(await connectDeclaration(this.deps, userId, id));
    } catch (error) {
      return failure(error);
    }
  }

  @Post('mcp/oauth/complete')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    operationId: 'completeOwnerMcpLogin',
    description:
      'Completes an owner login from the callback page, under the identity of the session.',
  })
  @ApiOkResponse({ type: CompleteOwnerMcpLoginResponse })
  @ApiBadRequestResponse({ description: 'The request is malformed.' })
  @ApiUnprocessableEntityResponse({ type: OwnerMcpLoginFailure })
  @ApiNotFoundResponse({
    type: OwnerMcpLoginFailure,
    description: 'No login of the caller matches the state.',
  })
  @ApiUnauthorizedResponse()
  async complete(
    @CurrentUser() userId: string,
    @Body() body: CompleteOwnerMcpLoginRequest,
  ): Promise<CompleteOwnerMcpLoginResponse> {
    try {
      const result = await completeOwnerLogin(this.deps.login, userId, {
        code: body.code,
        state: body.state,
        ...(body.iss !== undefined && { iss: body.iss }),
        ...(body.segment !== undefined && { segment: body.segment }),
      });

      return { serverName: result.serverName, chatId: result.chatId ?? null };
    } catch (error) {
      return failure(error);
    }
  }
}
