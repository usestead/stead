import { z } from 'zod';
import {
  artifactNotice,
  RESULT_TRUNCATE_CHARS,
} from '@workspace/runtime-safety';
import { loadPackagedToolDescription } from '../../prompts/tool-descriptions';
import { loadPackagedTemplate } from '../../prompts/template-engine';
import { artifactFindings } from '../artifacts/findings';
import { artifactLinePieceCount } from '../artifacts/lines';
import { storeSinglePartArtifact } from '../artifacts/spill';
import {
  globAdmission,
  globScopes,
  scopesSchema,
  validGlobPattern,
} from './scopes';
import { prepareGlobRank, rankGlob, type GlobRankLane } from './rank';
import { entryLine, globWalk, type GlobWalk } from './walk';
import type { Tool, ToolContext, ToolResult } from '../types';

const inputSchema = z.strictObject({
  pattern: z
    .string()
    .refine(
      validGlobPattern,
      'Use one relative glob pattern of at most 512 UTF-8 bytes.',
    ),
  scopes: scopesSchema,
  limit: z.number().int().min(1).max(20).optional(),
  objective: z.string().min(1).max(2000).optional(),
});

type GlobInput = z.infer<typeof inputSchema>;

const resultSchema = z.object({
  lines: z.array(z.string()),
  stop: z.string().optional(),
  omitted: z.number().optional(),
  continuation: z.string().optional(),
  rankingUnavailable: z.literal(true).optional(),
});

type GlobResultView = z.infer<typeof resultSchema>;

const render = loadPackagedTemplate<
  GlobResultView & { readonly empty: boolean }
>(__dirname, 'glob-result');

export const globTool: Tool<GlobInput> = {
  id: 'glob',
  description: loadPackagedToolDescription('glob'),
  classification: 'read_only',
  inputSchema,
  admission: globAdmission,
  spill: 'tool',
  placement: () => 'machine',
  execute: async (context, input) => {
    const scopes = globScopes(input, context);

    if ('status' in scopes) return scopes;

    const lane = await prepareGlobRank(context);

    return finishGlob(
      context,
      await globWalk(context, scopes, input.pattern),
      input,
      lane,
    );
  },
  renderText: (result) => {
    const view = resultSchema.safeParse(result);

    return result.status === 'success' && view.success
      ? renderView(view.data)
      : undefined;
  },
};

function renderView(view: GlobResultView): string {
  return render({
    ...view,
    empty:
      view.stop === undefined &&
      view.lines.length === 0 &&
      view.omitted === undefined &&
      view.continuation === undefined,
  });
}

function artifactPrefix(
  view: GlobResultView,
  limit: number,
  trailer: (
    count: number,
    next: number,
  ) => Pick<GlobResultView, 'continuation' | 'omitted'>,
): GlobResultView {
  const lines: Array<string> = [];
  let next = 1;
  let fit = { ...view, ...trailer(0, next), lines: [...lines] };

  for (const line of view.lines.slice(0, limit)) {
    lines.push(line);
    next += artifactLinePieceCount(line);

    const candidate = {
      ...view,
      ...trailer(lines.length, next),
      lines: [...lines],
    };

    if (renderView(candidate).length > RESULT_TRUNCATE_CHARS) break;
    fit = candidate;
  }

  return fit;
}

async function finishGlob(
  context: ToolContext,
  walk: GlobWalk,
  request: GlobInput,
  lane: GlobRankLane | undefined,
): Promise<ToolResult> {
  const limit = request.limit ?? 20;
  const lines = walk.entries.map(entryLine);
  const view = { lines, stop: walk.stop };

  if (
    lines.length <= limit &&
    renderView(view).length <= RESULT_TRUNCATE_CHARS
  ) {
    return { status: 'success', ...view, complete: walk.stop === undefined };
  }

  const { entries, rankingUnavailable } = await rankGlob(
    context,
    request,
    walk.entries,
    lane,
  );

  return spillGlob(
    context,
    { lines: entries.map(entryLine), stop: walk.stop, rankingUnavailable },
    entries,
    limit,
  );
}

async function spillGlob(
  context: ToolContext,
  view: GlobResultView,
  entries: GlobWalk['entries'],
  limit: number,
): Promise<ToolResult> {
  const complete = view.stop === undefined;

  const written = await storeSinglePartArtifact(context, 'glob', {
    contentType: 'text/plain',
    content: view.lines.join('\n'),
    findings: globFindings(entries),
    complete,
  });

  const head = artifactPrefix(view, limit, (count, nextLine) =>
    written === undefined
      ? { omitted: view.lines.length - count }
      : {
          continuation: artifactNotice(
            [{ locator: written.locator, lines: written.lineCount }],
            {
              continueWith: { locator: written.locator, next: nextLine },
            },
          ),
        },
  );

  return {
    status: 'success',
    complete,
    ...head,
    ...(written !== undefined && { artifact: written.locator }),
  };
}

function globFindings(entries: GlobWalk['entries']) {
  let next = 1;

  return artifactFindings(
    entries.map((entry) => {
      const start = next;
      next += artifactLinePieceCount(entryLine(entry));

      return {
        locators: [entry.locator],
        rule: 'allow_only',
        start,
        end: next - 1,
      };
    }),
  );
}
