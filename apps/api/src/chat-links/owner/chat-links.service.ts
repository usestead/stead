import {
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';

import { ChatsRepository } from '../../chats/chats-repository';
import type { ChatLink } from '../../db/schema';
import {
  TenantDbService,
  bindOwnerRunner,
  type TenantRunner,
} from '../../db/tenant-db.service';
import { configuredCredentials } from '../../instance-config/configured-credentials';
import {
  InstanceConfigService,
  type InstanceConfigReader,
} from '../../instance-config/instance-config.service';
import { retryRunTransaction } from '../../runs/run-transaction';
import { TOOL_PERMISSION_POLICY } from '../../tools/permission-policy.module';
import type { CompiledPolicy } from '../../tools/permissions';
import type { ToolContext } from '../../tools/types';
import { createApiFetch } from '../../web/api-fetch';
import { ChatLinkStore } from '../chat-link-store';
import { parseChatLinkTarget } from '../chat-link-target';
import type { ChatLinkResponse } from '../dto/chat-links.dto';
import {
  LinkStatusWindow,
  readLinkStatuses,
  statusFailureLog,
  type LinkStatusDeps,
} from './link-status';

type Scope = { readonly chatId: string; readonly ownerUserId: string };

const refusals = {
  invalid_path: () =>
    new UnprocessableEntityException({
      statusCode: 422,
      message:
        'Only a GitHub pull request or GitLab merge request URL can be linked.',
      code: 'invalid_path',
    }),
  limit: () =>
    new ConflictException({
      statusCode: 409,
      message: 'A Chat holds at most 50 links.',
      code: 'limit',
    }),
  archived: () =>
    new ConflictException({
      statusCode: 409,
      message: 'An archived Chat cannot change its links.',
      code: 'archived',
    }),
  not_found: () => new NotFoundException('Chat or link not found'),
};

function toResponse(
  link: ChatLink,
  status: ChatLinkResponse['status'] = null,
): ChatLinkResponse {
  return {
    id: link.id,
    url: link.url,
    number: Number(link.url.split('/').at(-1)),
    origin: link.origin,
    createdAt: link.createdAt,
    status,
  };
}

/**
 * The owner's links of a Chat. Every read and write runs in the owner's
 * tenant scope, so a Chat of another owner is not found. Pull request status
 * is read after the rows load and the transaction ends (chat-links D5).
 */
@Injectable()
export class ChatLinksService {
  private readonly window = new LinkStatusWindow();
  private readonly logger = new Logger(ChatLinksService.name);

  constructor(
    @Inject(TenantDbService)
    private readonly tenantDb: TenantRunner,
    @Inject(InstanceConfigService)
    private readonly config: InstanceConfigReader & {
      productUserAgent: string;
    },
    @Inject(TOOL_PERMISSION_POLICY)
    private readonly policy: CompiledPolicy,
  ) {}

  async list(scope: Scope): Promise<Array<ChatLinkResponse>> {
    const links = await retryRunTransaction(() =>
      this.tenantDb.runAs(scope.ownerUserId, async (tx) =>
        (await new ChatsRepository(tx).findById(
          scope.chatId,
          scope.ownerUserId,
        )) === undefined
          ? undefined
          : new ChatLinkStore(tx).list(scope),
      ),
    );

    if (links === undefined) throw refusals.not_found();

    const statuses = await this.window.statuses(scope.chatId, links, () =>
      readLinkStatuses(this.context(scope), links, this.statusDeps()),
    );

    return links.map((link) => {
      const status = statuses.get(link.id);

      return toResponse(
        link,
        status === undefined
          ? null
          : {
              title: status.title,
              state: status.state,
              isDraft: status.isDraft,
              additions: status.additions,
              deletions: status.deletions,
              ci: status.ci,
            },
      );
    });
  }

  /** Adds a link as the owner; `created` is false for a link the Chat has. */
  async add(
    scope: Scope,
    url: string,
  ): Promise<{ created: boolean; link: ChatLinkResponse }> {
    const target = parseChatLinkTarget(url);

    if (target === undefined) throw refusals.invalid_path();

    const result = await retryRunTransaction(() =>
      this.tenantDb.runAs(scope.ownerUserId, (tx) =>
        new ChatLinkStore(tx).add(scope, target, {
          origin: 'owner',
          runId: null,
        }),
      ),
    );

    if (!('link' in result)) throw refusals[result.status]();

    return {
      created: result.status === 'created',
      link: toResponse(result.link),
    };
  }

  async remove(scope: Scope, linkId: string): Promise<void> {
    const result = await retryRunTransaction(() =>
      this.tenantDb.runAs(scope.ownerUserId, (tx) =>
        new ChatLinkStore(tx).removeById(scope, linkId),
      ),
    );

    if (!('link' in result)) throw refusals[result.status]();
  }

  private statusDeps(): LinkStatusDeps {
    const { github, tools } = this.config.config;

    return {
      githubToken: github.token,
      gitlab: tools.webAdapters.find((adapter) => adapter.use === 'gitlab'),
      readOffered: tools.allowed.includes('read'),
      userAgent: this.config.productUserAgent,
      permissionPolicy: this.policy,
      createFetch: createApiFetch,
      onFailure: (failure, admitted, forge) =>
        this.logger.warn(statusFailureLog(failure, admitted, forge)),
    };
  }

  /** An ownerless context for the Chat, as the monitor source builds one. */
  private context(scope: Scope): ToolContext {
    return {
      chatId: scope.chatId,
      userId: scope.ownerUserId,
      ownerDb: bindOwnerRunner(this.tenantDb, scope.ownerUserId),
      configuredCredentials: configuredCredentials(this.config.config),
      permissionPolicy: this.policy,
    };
  }
}
