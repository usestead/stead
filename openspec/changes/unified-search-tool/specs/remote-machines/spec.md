## MODIFIED Requirements

### Requirement: Host-path wording in tool capabilities names the current Machine

This rule covers `native-file-tools`, `search-tool`, `bash-execution`, `workspace-entry`, `instruction-files`, `prompt-imports`, and `repositories`. There, "host path" and "local path" for a tool argument mean a path on the current Machine. "Native host", "native executor", and "trusted host executor" MUST mean the current Machine through its daemon. "Local executor" means the `machines.local` Machine.

#### Scenario: A host path argument resolves on the current Machine

- **WHEN** `prompt-imports` resolves an absolute host target in a Chat bound to `machine://gpu/srv/app`
- **THEN** the target resolves on `gpu`

#### Scenario: A missing executor condition means no local Machine

- **WHEN** a scenario in those capabilities states that the process has no `tools.nativeExecutorId`
- **THEN** it holds for a process that has no `machines.local`
