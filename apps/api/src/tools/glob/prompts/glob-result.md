{{#if empty}}No matching paths.{{/if}}{{#each lines}}{{#unless @first}}
{{/unless}}{{this}}{{/each}}{{#if stop}}
[walk incomplete: {{stop}}; narrow the scope before trying again]{{/if}}{{#if rankingUnavailable}}
[ranking unavailable; canonical order]{{/if}}{{#if omitted}}
[left out: {{omitted}} paths; full result not stored]{{/if}}{{#if continuation}}
{{continuation}}{{/if}}
