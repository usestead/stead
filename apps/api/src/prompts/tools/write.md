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
- Files return plain text: `created <path>` or `replaced <path>`, followed by ` (<n> lines)` when the line count is stored, then any attribution lines.
- Chats return `sent <path> (<delivery>)`: `started` started a Run there, `steered` goes to the Run in progress, `queued` waits for a later Run. `sent` confirms the send, not completion of the requested work.
- Do not wait or poll. Report the delivery without promising an answer or a follow-up. Any answer arrives as a reminder in this Chat, in this Run or a later one. If the message joined a Run, only an explicit write back can answer it.
- If the message started a Run, you may get a notice if it fails. On success, the final reply can return if the recipient does not write back. Do not count on a final reply when writing to the Chat whose message started this Run.
- The result contains neither the written content nor a diff.{{#if tools.read}} To inspect the bytes you wrote to a file, read the path.{{/if}}
- Text is neutralized for reserved delimiters: a tag-shaped token naming `system-reminder`, `tool-call`, `tool-result`, `user_chat_history`, `user_personalization`, `skill`, or `available_skills` is angle-escaped (`&lt;tool-result&gt;`); every other character is the source as stored.
</output>{{#if tools.edit}}

<critical>
- Use edit for a partial file change.
</critical>{{/if}}
