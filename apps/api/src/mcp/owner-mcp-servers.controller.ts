import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';

import { CurrentUser } from '../auth/auth-context';
import type {
  OwnerMcpServers,
  OwnerServerInput,
  OwnerServerSaved,
} from '../credential-store/mcp-grants';
import {
  OwnerMcpServerFailure,
  OwnerMcpServerListResponse,
  OwnerMcpServerResponse,
  SaveOwnerMcpServerRequest,
  toOwnerMcpServerResponse,
} from './dto/owner-mcp-server.dto';
import {
  admitDeclaration,
  type OwnerServerDeclarationDeps,
  type OwnerServerRefusal,
} from './owner-servers/owner-server-declaration';

export const OWNER_SERVER_DEPS = Symbol('OWNER_SERVER_DEPS');

export type OwnerServerRouteDeps = OwnerServerDeclarationDeps & {
  readonly servers: Pick<
    OwnerMcpServers,
    'list' | 'create' | 'update' | 'delete'
  >;
};

function inputOf(body: SaveOwnerMcpServerRequest): OwnerServerInput {
  return {
    name: body.name,
    url: body.url,
    mode: body.mode,
    ...(body.header !== undefined && {
      header: {
        name: body.header.name,
        ...(body.header.value !== undefined && { value: body.header.value }),
      },
    }),
  };
}

/** A saved row, or the closed reason of a refusal; another owner's id is not found. */
function saved(
  result: OwnerServerSaved | { readonly failure: OwnerServerRefusal },
): OwnerMcpServerResponse {
  if ('row' in result) return toOwnerMcpServerResponse(result.row);

  if (result.failure === 'not_found') throw new NotFoundException();

  throw new UnprocessableEntityException({ reason: result.failure });
}

// The owner is ALWAYS `@CurrentUser()`: no route parameter or body field
// names a user. A declaration of another owner is not found (T8, T19).
@ApiTags('mcp-oauth')
@ApiBearerAuth('bearer')
@ApiCookieAuth('cookie')
@Controller('api/v1/me/mcp/servers')
export class OwnerMcpServersController {
  constructor(
    @Inject(OWNER_SERVER_DEPS)
    private readonly deps: OwnerServerRouteDeps,
  ) {}

  @Get()
  @ApiOperation({ operationId: 'listOwnerMcpServers' })
  @ApiOkResponse({ type: OwnerMcpServerListResponse })
  @ApiUnauthorizedResponse()
  async list(
    @CurrentUser() userId: string,
  ): Promise<OwnerMcpServerListResponse> {
    const rows = await this.deps.servers.list(userId);

    return { servers: rows.map(toOwnerMcpServerResponse) };
  }

  @Post()
  @ApiOperation({
    operationId: 'createOwnerMcpServer',
    description:
      'Declares a remote MCP server for the caller. A header value is stored write-only.',
  })
  @ApiCreatedResponse({ type: OwnerMcpServerResponse })
  @ApiBadRequestResponse({ description: 'The request is malformed.' })
  @ApiUnprocessableEntityResponse({ type: OwnerMcpServerFailure })
  @ApiUnauthorizedResponse()
  async create(
    @CurrentUser() userId: string,
    @Body() body: SaveOwnerMcpServerRequest,
  ): Promise<OwnerMcpServerResponse> {
    const input = inputOf(body);
    const failure = admitDeclaration(this.deps, input);

    return saved(
      failure === undefined
        ? await this.deps.servers.create(userId, input)
        : { failure },
    );
  }

  @Put(':id')
  @ApiOperation({
    operationId: 'updateOwnerMcpServer',
    description:
      'Replaces a declaration of the caller. A changed origin or header name needs a new header value.',
  })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOkResponse({ type: OwnerMcpServerResponse })
  @ApiBadRequestResponse({ description: 'The request is malformed.' })
  @ApiNotFoundResponse({ description: 'The caller has no such declaration.' })
  @ApiUnprocessableEntityResponse({ type: OwnerMcpServerFailure })
  @ApiUnauthorizedResponse()
  async update(
    @CurrentUser() userId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: SaveOwnerMcpServerRequest,
  ): Promise<OwnerMcpServerResponse> {
    const input = inputOf(body);
    const failure = admitDeclaration(this.deps, input);

    return saved(
      failure === undefined
        ? await this.deps.servers.update(userId, id, input)
        : { failure },
    );
  }

  @Delete(':id')
  @HttpCode(204)
  @ApiOperation({
    operationId: 'deleteOwnerMcpServer',
    description:
      'Deletes a declaration of the caller and its header value. A grant stays.',
  })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiNoContentResponse()
  @ApiBadRequestResponse({ description: 'Malformed declaration id' })
  @ApiNotFoundResponse({ description: 'The caller has no such declaration.' })
  @ApiUnauthorizedResponse()
  async delete(
    @CurrentUser() userId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    if (!(await this.deps.servers.delete(userId, id))) {
      throw new NotFoundException();
    }
  }
}
