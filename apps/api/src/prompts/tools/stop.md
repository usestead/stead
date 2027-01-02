Stop background jobs{{#if tools.task}} or subagents{{/if}} and report how each one ended.

<instruction>
`jobs`: 1 to 16 job locators such as `job://bash-4`, each of a job in this Chat. Every job must exist in this Chat, or the whole call fails with `not_found` and stops nothing. A running job gets a stop request from you, and the call waits up to 5 seconds for all of them to settle. A job that already settled keeps its state.{{#if tools.task}}

`jobs` also takes the locator of a subagent of this Chat, such as `chat://<uuid>`, under the same rules. Its Run ends. Background jobs that it started continue, and you cannot stop them from here. A Run that the owner started there continues, because it is the owner's work.{{/if}}
</instruction>

<output>
JSON: `jobs`, one entry per locator in the input order: `job`, `state` (`running`, `succeeded`, `failed`, `cancelled`, `timed_out`, or `lost`), and `stopped_by` when a stop ended the job. A job that still shows `running` has a recorded stop request and ends once its worker proves the stop; you get a notice when it settles. Do not poll it.{{#if tools.task}}
`subagents`, when you named one: `subagent`, `state` (`running`, `completed`, `failed`, `cancelled`, or `expired`), and `owner_at_work` when the owner's own Run continues. A stopped subagent sends no reply and no notice. `write` to it to give it other work.{{/if}}
</output>

<critical>
A stop targets the job's managed process group. Detached descendants that leave that group are outside its termination proof. Only stop work that you or the user no longer need.
</critical>
