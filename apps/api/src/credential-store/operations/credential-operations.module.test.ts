import {
  CredentialCommandModule,
  CredentialMaintenanceModule,
  credentialCommandModuleFor,
} from './credential-operations.module';

describe('credentialCommandModuleFor', () => {
  it.each([
    [['status'], CredentialMaintenanceModule],
    [['disconnect', 'x'], CredentialMaintenanceModule],
    [['rotate-keys', '--purge-missing'], CredentialMaintenanceModule],
    [
      ['rotate-keys', '--purge-missing', '--confirm'],
      CredentialMaintenanceModule,
    ],
    [['rotate-keys'], CredentialCommandModule],
    [['rotate-keys', '--confirm'], CredentialCommandModule],
    [['import', 'x'], CredentialCommandModule],
    [['login', 'x'], CredentialCommandModule],
  ])('boots %j with the matching module', (argv, expected) => {
    expect(credentialCommandModuleFor(argv)).toBe(expected);
  });
});
