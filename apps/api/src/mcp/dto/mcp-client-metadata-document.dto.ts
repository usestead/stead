import { ApiProperty } from '@nestjs/swagger';

/** The client metadata document of the installation (OAuth Client ID Metadata Document). */
export class McpClientMetadataDocumentResponse {
  @ApiProperty({
    format: 'uri',
    description: 'The URL of this document, which is the client id.',
  })
  client_id!: string;

  @ApiProperty()
  client_name!: string;

  @ApiProperty({ type: [String], description: 'The callback URI only.' })
  redirect_uris!: Array<string>;

  @ApiProperty({ type: [String] })
  grant_types!: Array<string>;

  @ApiProperty({ type: [String] })
  response_types!: Array<string>;

  @ApiProperty({ enum: ['none'] })
  token_endpoint_auth_method!: 'none';

  @ApiProperty({ enum: ['web'] })
  application_type!: 'web';
}
