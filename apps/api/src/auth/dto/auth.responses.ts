import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  PASSWORD_RULE_FAILURES,
  type PasswordRuleFailure,
} from '../../db/schema';
import { PublicUserResponse } from '../../users/public-user.response';
import { DEVICE_TYPES } from '../sessions/session-device';

export class DeviceSummaryResponse {
  @ApiProperty({ type: String, nullable: true })
  browser!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Major version only.',
  })
  browserVersion!: string | null;

  @ApiProperty({ type: String, nullable: true })
  os!: string | null;

  @ApiProperty({ type: String, nullable: true })
  osVersion!: string | null;

  @ApiProperty({ enum: DEVICE_TYPES, nullable: true })
  deviceType!: (typeof DEVICE_TYPES)[number] | null;
}

export class CurrentUserResponse extends PublicUserResponse {
  @ApiProperty({
    description: 'Whether the current user can access Administration.',
  })
  canAccessAdministration!: boolean;
}

export class SessionResponse {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  // Present-but-nullable: required in the response, value may be null (not omittable).
  @ApiProperty({ type: String, nullable: true })
  userAgent!: string | null;

  @ApiProperty({ type: String, nullable: true })
  ip!: string | null;

  @ApiProperty({ format: 'date-time' })
  createdAt!: Date;

  @ApiProperty({ format: 'date-time' })
  lastSeenAt!: Date;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  activityAt!: Date | null;

  @ApiProperty({ type: String, nullable: true })
  activityIp!: string | null;

  @ApiProperty({ type: String, nullable: true })
  activityUserAgent!: string | null;

  @ApiProperty({
    type: () => DeviceSummaryResponse,
    nullable: true,
    description: 'Summary of `userAgent`; null when no browser or OS is known.',
  })
  device!: DeviceSummaryResponse | null;

  @ApiProperty({
    type: () => DeviceSummaryResponse,
    nullable: true,
    description: 'Summary of `activityUserAgent`.',
  })
  activityDevice!: DeviceSummaryResponse | null;

  @ApiProperty({
    enum: PASSWORD_RULE_FAILURES,
    nullable: true,
    description:
      'The password rule that the sign-in password failed, or null when it met every rule.',
  })
  passwordCheck!: PasswordRuleFailure | null;

  @ApiProperty({ format: 'date-time' })
  expires!: Date;

  @ApiProperty()
  current!: boolean;
}

export class AuthTokenResponse {
  @ApiProperty({
    description:
      'Opaque bearer token. Stored server-side only as a SHA-256 hash.',
  })
  token!: string;

  @ApiProperty({ type: () => PublicUserResponse })
  user!: PublicUserResponse;

  @ApiProperty({ type: () => SessionResponse })
  session!: SessionResponse;
}

export class SessionsResponse {
  @ApiProperty({ type: () => [SessionResponse] })
  sessions!: Array<SessionResponse>;
}

export class SessionRevocationResponse {
  @ApiProperty()
  revokedCount!: number;
}

export class PasswordErrorResponse {
  @ApiProperty({ enum: [400] })
  statusCode!: 400;

  @ApiProperty({
    oneOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }],
    description:
      'A message, or the list of messages of a request validation failure.',
  })
  message!: string | Array<string>;

  @ApiPropertyOptional({
    enum: PASSWORD_RULE_FAILURES.map((failure) => `password_${failure}`),
    description: 'Present only when a password rule failed.',
  })
  code?: `password_${PasswordRuleFailure}`;
}
