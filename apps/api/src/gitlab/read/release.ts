import { z } from 'zod';

import {
  primaryFailure,
  type WebAdapterOutcome,
} from '../../web/web-adapter-kit';
import type { GitlabReleaseTarget } from '../api/url';
import {
  bodyText,
  fieldLines,
  projectApi,
  type GitlabReadSession,
} from './session';

const LISTED_RELEASES = 30;

const releaseSchema = z.object({
  tag_name: z.string(),
  name: z.string().nullable(),
  description: z.string().nullable(),
  created_at: z.string().nullable(),
  released_at: z.string().nullable(),
  upcoming_release: z.boolean().optional(),
  author: z.object({ username: z.string() }).nullish(),
  assets: z.object({
    links: z.array(z.object({ name: z.string(), url: z.string() })).optional(),
    sources: z
      .array(z.object({ format: z.string(), url: z.string() }))
      .optional(),
  }),
  _links: z.object({ self: z.string().optional() }).optional(),
});

type Release = z.infer<typeof releaseSchema>;

export async function readRelease(
  target: GitlabReleaseTarget,
  session: GitlabReadSession,
): Promise<WebAdapterOutcome> {
  const base = `${projectApi(target.project)}/releases`;

  if (target.kind === 'release') {
    const loaded = await session.json(
      `${base}/${encodeURIComponent(target.tag)}`,
      releaseSchema,
    );

    return loaded.kind === 'failed'
      ? primaryFailure(loaded.failure)
      : session.finish(renderRelease(loaded.value, '#'));
  }

  // GitLab's own "latest" endpoint answers with a redirect, which the client
  // does not follow. The list starts with the newest release.
  const latest = target.kind === 'latest-release';

  const loaded = await session.json(
    `${base}?per_page=${latest ? 1 : LISTED_RELEASES}`,
    z.array(releaseSchema),
  );

  if (loaded.kind === 'failed') return primaryFailure(loaded.failure);

  if (loaded.value.length === 0) return { kind: 'failed', failure: 'empty' };

  return session.finish(
    latest
      ? renderRelease(loaded.value[0], '#')
      : [
          `# Releases of ${target.project}`,
          ...loaded.value.map((release) => renderRelease(release, '##')),
        ].join('\n\n'),
  );
}

function renderRelease(release: Release, heading: '#' | '##'): string {
  const { links = [], sources = [] } = release.assets;

  const assets = [
    ...links,
    ...sources.map(({ format, url }) => ({ name: `Source (${format})`, url })),
  ];

  return [
    `${heading} Release ${release.tag_name}`,
    '',
    ...fieldLines([
      ['Name', release.name],
      ['Upcoming', release.upcoming_release === true ? 'yes' : undefined],
      ['Author', release.author?.username],
      ['Created', release.created_at],
      ['Released', release.released_at],
      ['URL', release._links?.self],
    ]),
    '',
    `${heading}# Assets (${assets.length})`,
    ...assets.map(({ name, url }) => `- ${name}: ${url}`),
    '',
    `${heading}# Notes`,
    '',
    bodyText(release.description, 'No release notes.'),
  ].join('\n');
}
