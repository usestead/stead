import type { z } from 'zod';

import {
  isFatalAdapterFailure,
  omissionNote,
  parseJsonBody,
  primaryFailure,
  type WebAdapterOutcome,
  type WebFetchFailure,
} from '../../web/web-adapter-kit';
import type { GitlabClient } from '../api/client';

export const PAGE_SIZE = 100;

const PARSE_FAILURE: WebFetchFailure = {
  type: 'parse',
  message: 'The GitLab response was not valid.',
};

type Loaded<T> =
  | { readonly kind: 'ok'; readonly value: T }
  | { readonly kind: 'failed'; readonly failure: WebFetchFailure };

/**
 * One read of one GitLab page. Its first request decides whether the adapter
 * renders at all; a later failure leaves an omission note, and a call-ending
 * one stops every later request.
 */
export class GitlabReadSession {
  readonly notes: Array<string> = [];
  private halted: WebFetchFailure | undefined;

  constructor(readonly client: GitlabClient) {}

  /** A `GET` whose JSON body must match `schema`. */
  async json<T>(path: string, schema: z.ZodType<T>): Promise<Loaded<T>> {
    const result = await this.text(path);

    if (result.kind === 'failed') return result;
    const value = parseJsonBody(result.value, schema);

    return value === undefined
      ? { kind: 'failed', failure: PARSE_FAILURE }
      : { kind: 'ok', value };
  }

  async text(path: string): Promise<Loaded<string>> {
    if (this.halted !== undefined) {
      return { kind: 'failed', failure: this.halted };
    }

    const result = await this.client.get(path);

    return result.kind === 'ok' ? { kind: 'ok', value: result.body } : result;
  }

  graphql: GitlabClient['graphql'] = (query, variables, schema) =>
    this.halted === undefined
      ? this.client.graphql(query, variables, schema)
      : Promise.resolve({ kind: 'failed', failure: this.halted });

  /** Notes a section that did not arrive. */
  omit(section: string, failure: WebFetchFailure = PARSE_FAILURE): void {
    this.notes.push(omissionNote(section, failure));

    if (isFatalAdapterFailure(failure)) this.halted = failure;
  }

  /** The pages of a list until a short one or `limit` items. */
  async pages<T>(
    section: string,
    path: string,
    schema: z.ZodType<ReadonlyArray<T>>,
    limit: number,
  ): Promise<ReadonlyArray<T>> {
    const items: Array<T> = [];
    const separator = path.includes('?') ? '&' : '?';

    for (let page = 1; items.length < limit; page += 1) {
      const loaded = await this.json(
        `${path}${separator}per_page=${PAGE_SIZE}&page=${page}`,
        schema,
      );

      if (loaded.kind === 'failed') {
        this.omit(section, loaded.failure);
        break;
      }

      items.push(...loaded.value);

      if (loaded.value.length < PAGE_SIZE) break;
    }

    return items;
  }

  finish(content: string): WebAdapterOutcome {
    if (this.halted !== undefined && this.halted.type !== 'call_timeout') {
      return primaryFailure(this.halted);
    }

    return {
      kind: 'rendered',
      content,
      mediaType: 'text/markdown',
      notes: this.notes,
    };
  }
}

/** The path of a project below `/api/v4`. */
export function projectApi(project: string): string {
  return `/projects/${encodeURIComponent(project)}`;
}

/** `Label: value` lines, without the fields that have no value. */
export function fieldLines(
  fields: ReadonlyArray<readonly [string, string | null | undefined]>,
): Array<string> {
  return fields.flatMap(([label, value]) =>
    value === null || value === undefined || value === ''
      ? []
      : [`${label}: ${value}`],
  );
}

export function bodyText(text: string | null, fallback: string): string {
  return (text ?? '').replaceAll(/\r\n?/gu, '\n').trim() || fallback;
}
