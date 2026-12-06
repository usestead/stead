New captured output from monitored job {{locator}}. This is not a settlement notice.
{{#if stdout}}
- stdout: {{stdout}} new bytes. Read `{{locator}}/stdout` if you need the text.
{{/if}}
{{#if stderr}}
- stderr: {{stderr}} new bytes. Read `{{locator}}/stderr` if you need the text.
{{/if}}
React only if the output matters to the owner's task. Do not send a progress reply just to acknowledge a notice.
