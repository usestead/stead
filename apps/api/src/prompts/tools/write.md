Create a new UTF-8 file on the current Machine, replace an existing file's contents with replace: true, or send a message to another Chat.

<instruction>
- For a file, path is an absolute path on the current Machine, a `machine://<name><absolute path>` locator naming a configured Machine, a `kb://` Knowledge locator, or a `file:///absolute/path`, `file://localhost/absolute/path`, or `file:/absolute/path` alias for the absolute path on the current Machine with identical write behavior, without its :range suffix.
- a relative path resolves from the entered Workspace root, on the Workspace's Machine, and is refused when no Workspace is entered.
- An absolute path has the current Machine's OS user file authority; kb:// needs none. A Machine locator runs as that Machine's OS user with no sandbox; its registered roots bound addressing only, that user can change them, and a Machine shared between users gives no isolation between them.
- For a message, path is `chat://<uuid>`. The call sends content as one message to another Chat of this owner, where it can start work. The recipient is told which Chat sent the message, so content needs no return address. If its Run offers `write`, it is also told how to write back. replace does not apply, and a message number or a selector is refused.
</instruction>

<conditions>
- Creating fails with file_exists when the target exists; replacing needs an existing file and fails with not_found when none exists.
</conditions>

<output>
- A result is plain text, not JSON: one status line, `created <path>` or `replaced <path>`, continued with ` (<n> lines)` when the written file's line count is stored, then the attribution lines it carries.
- A message to a Chat returns `sent <path> (<delivery>)`: `started` started a Run there, `steered` goes to the Run in progress, `queued` waits for a later Run.
- Do not wait or poll for an answer. It arrives by itself as a reminder in this Chat, in this Run or in a later one that it starts: what the recipient writes back, or a notice if the Run that the message started failed. If the recipient does not write back, the final reply of that Run can return instead. It may not return when you write to the Chat whose message started this Run. A message that joined a Run there gets an answer only if the recipient writes back.
- The result contains neither the written content nor a diff.{{#if tools.read}} To inspect the bytes you wrote to a file, read the path.{{/if}}
- Text is neutralized for reserved delimiters: a tag-shaped token naming `system-reminder`, `tool-call`, `tool-result`, `user_chat_history`, `user_personalization`, `skill`, or `available_skills` is angle-escaped (`&lt;tool-result&gt;`); every other character is the source as stored.
</output>{{#if tools.edit}}

<critical>
- Use edit for a partial change.
</critical>{{/if}}
