import { z } from 'zod';

const countSchema = z.object({ count: z.number().int() });

/** Without `retried: false` GitLab also counts each job that ran again. */
export const PIPELINE_FIELDS = `status
  passed: jobs(retried: false, statuses: [SUCCESS]) { count }
  failed: jobs(retried: false, statuses: [FAILED], first: 100) { count nodes { name allowFailure } }
  pending: jobs(retried: false, statuses: [CREATED, WAITING_FOR_RESOURCE, PREPARING, WAITING_FOR_CALLBACK, PENDING, RUNNING, SCHEDULED]) { count }
  canceled: jobs(retried: false, statuses: [CANCELING, CANCELED]) { count }
  manual: jobs(retried: false, statuses: [MANUAL]) { count }
  skipped: jobs(retried: false, statuses: [SKIPPED]) { count }`;

export const pipelineSchema = z.object({
  status: z.string(),
  passed: countSchema,
  failed: countSchema.extend({
    nodes: z.array(
      z.object({ name: z.string().nullable(), allowFailure: z.boolean() }),
    ),
  }),
  pending: countSchema,
  canceled: countSchema,
  manual: countSchema,
  skipped: countSchema,
});

export type GitlabPipeline = z.infer<typeof pipelineSchema>;

/** The `Checks` value of a merge request's head pipeline. */
export function checksLine(
  pipeline: GitlabPipeline | null | undefined,
): string {
  if (pipeline === undefined) return 'unavailable';

  if (pipeline === null) return 'none';

  const { failed } = pipeline;
  const allowed = failed.nodes.filter((job) => job.allowFailure);
  const broken = failed.nodes.filter((job) => !job.allowFailure);

  return [
    pipeline.status.toLowerCase(),
    counted(pipeline.passed.count, 'passed'),
    counted(broken.length, 'failed', broken),
    counted(allowed.length, 'allowed to fail', allowed),
    counted(failed.count - failed.nodes.length, 'failed and not listed'),
    counted(pipeline.pending.count, 'pending'),
    counted(pipeline.canceled.count, 'canceled'),
    counted(pipeline.manual.count, 'manual'),
    counted(pipeline.skipped.count, 'skipped'),
  ]
    .filter((part) => part !== '')
    .join(', ');
}

function counted(
  count: number,
  label: string,
  jobs: ReadonlyArray<{ readonly name: string | null }> = [],
): string {
  if (count <= 0) return '';
  const names = jobs.map(({ name }) => name ?? 'unnamed').join(', ');

  return names === '' ? `${count} ${label}` : `${count} ${label} (${names})`;
}
