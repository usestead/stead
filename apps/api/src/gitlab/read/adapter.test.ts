import { parseGitlabUrl } from '../api/url';
import { createGitlabAdapter } from './adapter';

const adapter = createGitlabAdapter({ id: 'gitlab', use: 'gitlab' });
const BLOB = new URL('https://gitlab.com/g/p/-/blob/main/a.ts');

describe('createGitlabAdapter', () => {
  it('claims by the URL alone', () => {
    expect(adapter.route).toBe('native');
    expect(adapter.match(BLOB)).toBe(true);
    expect(adapter.match(new URL('https://gitlab.com/g'))).toBe(false);
  });

  it('addresses lines of a file only, in the forms GitLab reads', () => {
    expect(adapter.lineAddressed?.(BLOB)).toBe(true);
    expect(
      adapter.lineAddressed?.(new URL('https://gitlab.com/g/p/-/tree/main')),
    ).toBe(false);
    expect(
      ['L10', 'L10-20', 'L10-L20', 'l10', 'L10C5', 'readme'].filter((anchor) =>
        adapter.lineAnchor?.test(anchor),
      ),
    ).toEqual(['L10', 'L10-20', 'L10-L20']);
  });

  it('never yields a path part that leaves the project or the tree', () => {
    const parts = ['.', '..', '%2e%2e', '%2F', 'a%2F..', '-', 'blob', 'g', ''];

    const paths = [1, 2, 3, 4].reduce(
      (found) =>
        found.flatMap((path) => parts.map((part) => `${path}/${part}`)),
      ['https://gitlab.com/g/p'],
    );

    const escaped = paths.filter((path) => {
      const target = parseGitlabUrl(new URL(path));

      return (
        target !== undefined &&
        [target.project, ...('segments' in target ? target.segments : [])].some(
          (part) => part.split('/').some((piece) => /^\.{0,2}$/u.test(piece)),
        )
      );
    });

    expect(paths).toHaveLength(6561);
    expect(escaped).toEqual([]);
  });
});
