import {
  Controller,
  Get,
  Header,
  Inject,
  NotFoundException,
} from '@nestjs/common';
import {
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';

import { Public } from '../auth/public.decorator';
import {
  InstanceConfigService,
  type InstanceConfigReader,
} from '../instance-config/instance-config.service';
import { McpClientMetadataDocumentResponse } from './dto/mcp-client-metadata-document.dto';
import { buildClientDocument } from './oauth/client-document';

export const MCP_WEB_ORIGIN = Symbol('MCP_WEB_ORIGIN');

/**
 * The client metadata document an authorization server fetches. It is
 * public by design and holds no secret and no owner data. The web origin
 * serves it at `/oauth/mcp/client.json`; the API owns its content and builds
 * it from the first `WEB_ORIGIN` entry, never from a request header.
 */
@ApiTags('mcp-oauth')
@Controller('api/v1/oauth/mcp')
export class McpOAuthController {
  constructor(
    @Inject(InstanceConfigService)
    private readonly instanceConfig: InstanceConfigReader,
    @Inject(MCP_WEB_ORIGIN)
    private readonly webOrigin: string,
  ) {}

  @Public()
  @Get('client.json')
  @Header('Cache-Control', 'public, max-age=300')
  @ApiOperation({ operationId: 'getMcpClientMetadataDocument' })
  @ApiOkResponse({ type: McpClientMetadataDocumentResponse })
  @ApiNotFoundResponse({
    description: 'The operator turned the client metadata document off.',
  })
  getClientMetadataDocument(): McpClientMetadataDocumentResponse {
    if (!this.instanceConfig.config.mcpOAuth.clientMetadataDocument) {
      throw new NotFoundException();
    }

    return buildClientDocument(this.webOrigin);
  }
}
