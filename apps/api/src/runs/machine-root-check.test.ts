import { compileToolPermissionMap, OWNER_ROUTE } from '../tools/permissions';
import { boundMachineRoot, rootDetachReason } from './machine-root-check';

describe('boundMachineRoot', () => {
  it('names one place for each spelling of a root', () => {
    const place = { path: '/srv/my-app', locator: 'machine://devl/srv/my-app' };

    expect(boundMachineRoot('machine://devl/srv/my-app', 'devl')).toEqual(
      place,
    );
    expect(boundMachineRoot('machine://devl/srv/my%2Dapp', 'devl')).toEqual(
      place,
    );
    // A root from before Machine locators.
    expect(boundMachineRoot('/srv/my-app', 'devl')).toEqual(place);
  });

  it.each([
    'machine://other/srv',
    'srv/app',
    '//srv/app',
    '',
    'machine://devl',
  ])('names no place on the Machine for %j', (root) => {
    expect(boundMachineRoot(root, 'devl')).toBeUndefined();
  });
});

describe('rootDetachReason', () => {
  const reason = (root: string, literal?: string) => {
    const bound = boundMachineRoot(root, 'devl');

    if (bound === undefined) throw new Error('The root names no place.');

    return rootDetachReason(
      {
        root,
        mode: OWNER_ROUTE,
        toolAllowlist: ['enter_workspace'],
        permissionPolicy: compileToolPermissionMap(
          {
            enter_workspace: {
              allow: true,
              ...(literal !== undefined && {
                reject: [{ field: 'path', literal }],
              }),
            },
          },
          'root-check-test',
        ),
      },
      bound,
    );
  };

  it('keeps a root that no rule rejects', () => {
    expect(reason('machine://devl/srv/my%2Dapp')).toBeUndefined();
    expect(reason('machine://devl/srv/my%2Dapp', '/other')).toBeUndefined();
  });

  it.each([
    ['its canonical locator', 'machine://devl/srv/my-app'],
    ['the text that the Chat stores', 'my%2Dapp'],
  ])('rejects a rule that matches %s', (_, literal) => {
    expect(reason('machine://devl/srv/my%2Dapp', literal)).toBe(
      'permission_rejected',
    );
  });

  it('rejects a rule that matches the bare path only', () => {
    const bound = boundMachineRoot('machine://devl/srv/app', 'devl');

    if (bound === undefined) throw new Error('The root names no place.');

    expect(
      rootDetachReason(
        {
          root: 'machine://devl/srv/app',
          mode: OWNER_ROUTE,
          toolAllowlist: ['enter_workspace'],
          permissionPolicy: compileToolPermissionMap(
            {
              enter_workspace: {
                allow: true,
                reject: [{ field: 'path', regex: '^/srv/app$' }],
              },
            },
            'root-check-test',
          ),
        },
        bound,
      ),
    ).toBe('permission_rejected');
  });
});
