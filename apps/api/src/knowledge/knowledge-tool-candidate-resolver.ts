import { bashTool } from '../tools/bash';
import { stopTool } from '../tools/stop';
import { Inject, Injectable } from '@nestjs/common';

import { type Db } from '../db/tenant-db.service';
import {
  InstanceConfigService,
  type InstanceConfigReader,
} from '../instance-config/instance-config.service';
import { toolRegistry } from '../tools/registry';
import { matchesCodeOwnedToolId } from '../tools/tool-id';
import { type TurnToolCandidate } from '../tools/turn-tool-catalog';
import { type Tool } from '../tools/types';

export type KnowledgeToolCandidateResolverInput = {
  /** The already-open accepted-turn transaction; never opened here. */
  readonly tx: Db;
  /** Trusted authenticated owner identity from the accepted Run. */
  readonly ownerUserId: string;
  readonly allowedToolRules: ReadonlyArray<string>;
  /** Testable/static code-owned inventory; defaults to the immutable registry. */
  readonly codeOwnedTools?: Iterable<Tool>;
};

export type KnowledgeToolCandidateResolverPort = Pick<
  KnowledgeToolCandidateResolver,
  'resolve'
>;

/**
 * Resolves the static code-owned tool catalog at Run acceptance. `stop` is
 * offered only when the operator also allowlists `bash`.
 */
@Injectable()
export class KnowledgeToolCandidateResolver {
  constructor(
    @Inject(InstanceConfigService)
    _instanceConfig: InstanceConfigReader,
  ) {}

  resolve(
    input: KnowledgeToolCandidateResolverInput,
  ): Promise<Array<TurnToolCandidate>> {
    const tools = [...(input.codeOwnedTools ?? toolRegistry().values())].filter(
      (tool) => this.admitsHostCapability(tool, input.allowedToolRules),
    );

    return Promise.resolve(
      tools.map((tool) => ({
        source: { type: 'code_owned' as const },
        state: 'available' as const,
        tool,
      })),
    );
  }

  /**
   * Every native tool is advertised: startup refuses a configuration that
   * allowlists one without a reachable `machines.default` (host-as-machine D3),
   * so a bare path always has a current Machine to resolve on and the catalog
   * is the same on every worker of one configuration. `machines.local` differs
   * per worker and never affects advertisement, so no worker advertises a
   * different catalog for the same config.
   *
   * `stop` is advertised with `bash`: it ends the jobs a host `bash` call
   * starts, so it is offered exactly when the operator allowlists `bash`.
   */
  private admitsHostCapability(
    tool: Tool,
    allowedToolRules: ReadonlyArray<string>,
  ): boolean {
    if (tool.id === stopTool.id)
      return matchesCodeOwnedToolId(bashTool.id, allowedToolRules);

    return true;
  }

}
