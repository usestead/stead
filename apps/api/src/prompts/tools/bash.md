Run a shell command as the target Machine's OS user via non-interactive `bash -c`. Do not assume the owner's interactive aliases or shell setup are present. If a command needs an environment activation, run both in the same call.

<instruction>
- Set the directory of a command with `cwd`, not with a `cd` in `command`: in an entered Workspace give no `cwd` or one relative to its root, and with no Workspace give an absolute `cwd`. Use a literal existing directory; `~` and `$` are not expanded.
- Omitted and relative paths use the Workspace root or, outside a Workspace, the current Machine's default directory. `..` can leave the root. Bare absolute paths address the current Machine. Use `machine://<name><absolute path>` to select a configured Machine.
- Each call starts fresh. `env` adds variables but cannot override managed keys. Output is bounded per stream (32,000 units on a remote Machine, the operator's byte limit on the host and standalone SSH). A proven timeout returns `timed_out` with partial output.
- On a configured Machine, a command that outlasts the foreground bound moves to the background and keeps running. `async: true` starts the command as a background job on any configured Machine and returns its `job://` locator immediately. `unlimited: true` removes the job lifetime only when the operator permits it; you cannot set a duration.
- An enabled `ssh://[user@]host[:port]/<absolute path>` `cwd` runs Bash as the remote login user. Omit `async` and `unlimited` even when false: standalone SSH is foreground-only. If asked for a background job there, explain the limit; do not run or suggest a detached command as a substitute. Only the supplied `env` entries are exported. Keys must match `[A-Za-z_][A-Za-z0-9_]*`; values are data. A lost connection before completion reports `outcome_unknown` and is never replayed.
</instruction>

<output>
- A result is plain text, not JSON: one status header `exit <code>`, continued with `, <seconds> s` (one decimal) when the producer measured the command's wall time, then stdout verbatim, then `[stderr]` and the stderr when it is non-empty; `(no output)` when both streams are empty.
- A long stream shows its first and last lines around `[lines <a>-<b> omitted; …]`. The ending says `[full result: …]` or `full result not stored`.{{#if tools.read}} Use the `read` range in the omission notice to inspect `artifact://bash-<n>/stdout` or `artifact://bash-<n>/stderr`.{{/if}} A stored artifact cannot recover bytes cut at the stream bound.
- `[output cut at the bound]` marks output a stream bound cut, before the artifact notice; a stream that only the inline preview shortened carries no marker. A result stored before this shape renders `exit <code>` with no time.
- A failed command's `command_failed` result carries this same text in its message, with the non-zero exit code; a `timed_out` message starts with `timed out` and names the measured elapsed time in seconds, and names no exit code because the command never exited.
- A backgrounded result has no exit header: it says the command continues as a job. You get a notice when it settles. Do not poll it.{{#if tools.wait}} Use `wait` to wait for job settlement.{{/if}}{{#if tools.stop}} Use `stop` to end a job.{{/if}} The owner sees each job under the `i` you gave its call, and may name a job that way.{{#if tools.read}} `read` of `job://` lists this Chat's jobs with that intent, to find the locator.{{/if}}
- Text is neutralized for reserved delimiters: a tag-shaped token naming `system-reminder`, `tool-call`, `tool-result`, `user_chat_history`, `user_personalization`, `skill`, or `available_skills` is angle-escaped (`&lt;tool-result&gt;`); every other character is the output as produced, `</div>` included.
</output>

<critical>
Alpha Machine authority, not tenant isolation. A Machine command runs as that Machine's OS user with no sandbox: its registered roots bound addressing only and can be changed by that user, and a Machine shared between users gives no isolation between them. An `ssh://` command runs on the remote host as its login user, through the SSH identity of the instance, and every Stead user whose permissions allow it has the same remote authority: no function isolates Stead users on that host.
{{#if tools.edit}}Prefer `edit` for small exact replacements.{{/if}}
</critical>

{{#if tools.monitor}}Use `monitor: true` with `async: true` on a configured Machine to start the job and watch from byte zero. A monitored start does not replace the ordinary settlement notice. {{/if}}A denied or unreservable monitor prevents the command from starting.
