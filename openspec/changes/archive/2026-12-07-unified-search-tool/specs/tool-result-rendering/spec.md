## RENAMED Requirements

- FROM: `### Requirement: A grep page groups consecutive passages under one file line`
- TO: `### Requirement: A search page groups the passages of each corpus item under one locator line`

- FROM: `### Requirement: A grep passage cut at the inline bound names the artifact`
- TO: `### Requirement: A search passage cut at the inline bound names the artifact`

- FROM: `### Requirement: The grep remainder line names the next files`
- TO: `### Requirement: The search remainder line names the next corpus items`

- FROM: `### Requirement: Ranked grep records preserve run boundaries`
- TO: `### Requirement: Ranked search records preserve run boundaries`

- FROM: `### Requirement: A grep ranking failure renders one framing line`
- TO: `### Requirement: A search ranking failure renders one framing line`

## MODIFIED Requirements

### Requirement: One rendering function produces every model-facing tool result

The system MUST render each tool result a model receives through one rendering function. The input
of that function MUST be the tool result object: a success object, or a failure object with its
type, message, and locators. Replay MUST rebuild the failure object from the stored outcome, error
text, and rejected locator. The function MUST produce the live result, the replayed result of a
later turn, and the kept result of a Continue Run. A call that the AI SDK refused before Stead ran
it is the one exception. The SDK makes its live result, and `turn-replay` defines its replay. A tool MUST NOT bypass the function.

#### Scenario: Live and replayed renderings agree

- **WHEN** a tool result is rendered live and the same stored part is replayed in a later turn
- **THEN** the payload text of the replayed result equals the live rendering
- **AND** the replayed result has the output type of the live result, with no frame around it

#### Scenario: A tool without a text shape renders as JSON

- **WHEN** a tool without a text shape returns a result
- **THEN** the live result, the Continue result, and the replayed result carry the JSON rendering as a JSON output

#### Scenario: A failure renders as JSON with its type

- **WHEN** a `bash` call fails with `command_failed` and its message contains `</tool-result>`
- **THEN** the live rendering is the JSON failure object with `type: "command_failed"` and the tag escaped
- **AND** the replayed rendering is the same JSON rebuilt from the stored outcome and error text

#### Scenario: A media reference survives the rendering

- **WHEN** the model reads a PNG file live, and the part replays in a later turn
- **THEN** both renderings carry the JSON image text and the image reference the step composer attaches
- **AND** the native JSON rendering keeps the SDK output type `text`

### Requirement: Results that carry content render as text

The function that renders results MUST render a `read`, `edit`, `write`, `search`, `bash`,
or `web_search` success, and a stored `grep` success, as plain text. An image, PDF, or skill-catalog result
MUST keep its JSON form. A file `read`, an `edit`, and a `write` MUST
begin with one header line. A `search` text opens with its notice when it
carries one, or with its first `## <locator>` line. A file read and an `edit`
MUST render their `content` lines after the header and the attribution lines.

#### Scenario: A file read renders as text

- **WHEN** the model reads `src/app.ts:12-40` of a 216-line file
- **THEN** the result starts with `src/app.ts:L11-41 of 216 lines`
- **AND** the numbered lines follow with no JSON quotes

#### Scenario: An image read keeps JSON

- **WHEN** the model reads a PNG file
- **THEN** the result is the JSON image result with no `display` key

#### Scenario: A Machine variant renders the same way

- **WHEN** `read` runs on a Machine locator
- **THEN** the render is the text shape with the Machine locator in the header

#### Scenario: A search page opens with its notice

- **WHEN** a `search` result carries a Knowledge notice
- **THEN** the text starts with that notice, before the first `## <locator>` line

#### Scenario: A web search renders as text

- **WHEN** a `web_search` call returns three results
- **THEN** the model receives the text shape of `web_search` with no JSON quotes

### Requirement: Source lines use one prefix grammar

Each numbered source line MUST render as `N: text`, with `N` the one-based source line. A `search`
matched line MUST render as `*N: text`. The renderer MUST NOT use another prefix form. A `raw`
read MUST render its content without prefixes.

#### Scenario: A search window marks its match

- **WHEN** line 58 matches and line 59 is its context
- **THEN** the passage renders `*58: <text>` then `59: <text>`

#### Scenario: A raw read has no prefixes

- **WHEN** the model reads `notes.md:raw:3-4`
- **THEN** the two lines render verbatim after the header

### Requirement: Attribution fields render as lines after the header

After the header, a file `read`, an `edit`, and a `write` MUST render one `<field>: <value>` line
for each attribution field the result carries. A directory listing MUST render those lines after
its content. A `search` page MUST render its `notice` first, as `notice: <notice>`, and MUST NOT
render it as an attribution line.

#### Scenario: A web read carries its attribution

- **WHEN** the model reads `https://example.test/doc` and the publisher served Markdown
- **THEN** the header is followed by `finalUrl: …` and `method: negotiated`

#### Scenario: The header is not part of the stored content

- **WHEN** a web read renders with a header and attribution lines
- **THEN** the stored `content` carries no header and no attribution line

### Requirement: Framing values render on one line

These stored values MUST render on one line, and one line break in such a
value MUST become one space:

- the `read` header and continuation paths,
- the mutation locator that opens an `edit` or `write` rendering,
- a `search` `## <locator>` header,
- each locator of a `search` `[ignored …]` line, and the locator of a `search`
  `[not searched to the end: …]` line,
- each attribution value and each `notes` entry,
- the truncation notice of a `read` or `edit` result.

The Knowledge `notice` of a `search` result MUST NOT fold its line breaks.

#### Scenario: A path with a line break renders on one line

- **WHEN** a stored `read` part carries a path of `a\nb.ts` and is truncated
- **THEN** the header and the continuation line carry `a b.ts` on one line
- **AND** the path adds no unprefixed line

#### Scenario: A search file line stays one line

- **WHEN** a stored `search` passage locator carries the path `a\nb.ts`
- **THEN** its `## a b.ts` line carries one space in place of the break
- **AND** the path adds no unprefixed line

#### Scenario: A mutation path stays on its status line

- **WHEN** a stored `write` part carries the path `a\nb.ts`
- **THEN** its `created a b.ts` line carries one space in place of the break

#### Scenario: A cap notice with a line break stays one line

- **WHEN** a stored `read` or `edit` part carries a `truncationNotice` with a line break
- **THEN** the notice renders on one line with one space in place of the break

#### Scenario: A search report locator stays on its line

- **WHEN** a stored `search` result carries `unfinishedFile` with the path `a\nb.log`
- **THEN** the text carries `[not searched to the end: a b.log]` on one line

### Requirement: A search page groups the passages of each corpus item under one locator line

A `search` text MUST render each run of consecutive passages of one corpus item under
one `## <locator>` line. That line MUST hold the corpus item locator and no line
range. A corpus item with a `title` MUST add one space, `—`, one space, and the title after the locator.
Unless protected-key replacement changes the locator, for a file, Knowledge, skill, or artifact item,
`<locator>:<start>-<end>` from a rendered line number MUST be a valid `read` argument.
A Chat passage MUST instead render one line before its excerpt with its full message
locator, its role, and its timestamp, as `@ chat://<id>/<seq>:L<a>-<b> <role> <timestamp>`.
One blank line MUST separate the passages under one line. A
capped twentieth passage MUST end with `[more passages in this <kind>; read it
to see them]`, where `<kind>` is `file` for a `file`, `knowledge`, or `skill` item, `Chat`, or `artifact`. Notices MUST render first,
the Knowledge notice before the untrusted-history notice.
For ranked output, explicit run boundaries MUST determine the headings.
Adjacent ranked runs of the same corpus item MUST NOT merge.

After the passages, the text MUST render the lines below in this order. Each
line renders only when it applies:

- Non-empty warnings MUST render as one `[warnings: …]` line.
- A `ranking` field of `unavailable` MUST render one
  `[ranking unavailable; walk order]` line.
- An `ignored` field MUST render as one line of at most 2,000 code units. That
  line reads `[ignored <count> <noun>: <locators>; a scope that names one
  searches it]`. `<noun>` is `directory` for a count of one and `directories`
  in other cases. `<locators>` holds the first `ignored.locators` that fit in
  the line. A comma and one space separate two locators.
- When the count is larger than the rendered locators, `(+<rest> more)` MUST
  follow them after one space. When no locator fits, `(+<rest> more)` MUST
  follow the colon after one space. When `ignored.atLeast` is `true`,
  `<count>` MUST read `<count> or more` and the rest MUST read
  `(+<rest> or more)`.
- An `unfinishedFile` field MUST render as
  `[not searched to the end: <locator>]`.
- Each scope whose outcome is `indexed`, `stopped`, `degraded`, or `unavailable` MUST
  render one `[scope <scope>: <outcome>]` line, in scope order. An
  `unavailable` outcome MUST add its reason, as `[scope <scope>: unavailable
  (<reason>)]`. An `indexed` outcome MUST read `[scope <scope>: indexed; a
  missing match does not prove absence]`.
- A query search with no corpus item MUST render the fixed line that
  `search-tool` defines.
- The remainder line MUST follow them. The artifact notice line MUST follow
  the remainder line.

#### Scenario: Two passages in one file share a header

- **WHEN** `src/app.ts` gives passages `:3-7` and `:40-42` in one scope
- **THEN** the text has one `## src/app.ts` line and the two passages, with a blank line between them

#### Scenario: A Chat passage names its message

- **WHEN** a Chat corpus item holds passages from messages 7 and 12
- **THEN** each excerpt follows its own `@ chat://<id>/7:L…` or `@ chat://<id>/12:L…` line with the role and the timestamp

#### Scenario: An indexed Chat scope warns in the text

- **WHEN** a literal pattern search over `chat://` finds no Chat
- **THEN** the text carries `[scope chat://: indexed; a missing match does not prove absence]`

#### Scenario: Overlapping scopes repeat the file line

- **WHEN** scopes `src/**` and `src/app.ts` both give passages of `src/app.ts`
- **THEN** each run of passages of a scope has its own `## src/app.ts` line, in scope order

#### Scenario: Warnings render as one line

- **WHEN** the walk skipped 3 binary files and stopped at the call deadline
- **THEN** the text carries `[warnings: 3 binary, 1 deadline]`

#### Scenario: A failed rank call follows the warnings

- **WHEN** the walk skips 3 binary files, excludes 2 directories, and the result carries `ranking: "unavailable"`
- **THEN** the text carries `[warnings: 3 binary]`, then `[ranking unavailable; walk order]`, then the `[ignored …]` line
- **AND** the file blocks keep walk order

#### Scenario: A capped file is marked

- **WHEN** one file holds 25 passages and the result carries its first 20
- **THEN** the twentieth passage ends with `[more passages in this file; read it to see them]`

#### Scenario: Excluded directories render after the warnings

- **WHEN** `ignored` has count 7 and five locators `/r/a`, `/r/b`, `/r/c`, `/r/d`, and `/r/e`
- **THEN** the text carries `[ignored 7 directories: /r/a, /r/b, /r/c, /r/d, /r/e (+2 more); a scope that names one searches it]`
- **AND** that line comes after the `[warnings: …]` line and before the remainder line

#### Scenario: One excluded directory takes the singular

- **WHEN** `ignored` has count 1 and the locator `/r/node_modules`
- **THEN** the text carries `[ignored 1 directory: /r/node_modules; a scope that names one searches it]`

#### Scenario: A lower-bound count is marked

- **WHEN** `ignored` has count 1,000, five locators, and `atLeast: true`
- **THEN** the line starts with `[ignored 1000 or more directories:`
- **AND** the locators end with `(+995 or more)`

#### Scenario: An unfinished file is named

- **WHEN** the result carries `unfinishedFile` `/var/log/big.log`
- **THEN** the text carries `[not searched to the end: /var/log/big.log]`

#### Scenario: An unavailable scope is named

- **WHEN** a pattern search names `chat://` and `machine://laptop/notes`, and that Machine is unreachable
- **THEN** the text carries `[scope machine://laptop/notes: unavailable (machine_unavailable)]`

#### Scenario: A Chat corpus item shows its title

- **WHEN** a query search returns the Chat `chat://<id>` titled `Endesa tariffs`
- **THEN** its heading line is `## chat://<id> — Endesa tariffs`

### Requirement: Tool result payloads are neutralized by the reserved-name rule

The rendering function MUST pass each rendering through one neutralizer. The neutralizer gets a
text rendering as a whole, and each object key and string value of a JSON rendering. The neutralizer MUST
angle-escape each tag-shaped token that names a reserved delimiter of `instance-config`, in any
position, case, or spelling. It MUST NOT alter any other character. The system MUST NOT apply
another neutralization to a tool result on any path.

#### Scenario: Source markup survives

- **WHEN** a read result contains `</div>` with no opening tag in the window
- **THEN** the model receives `</div>` unchanged

#### Scenario: A reserved delimiter is escaped

- **WHEN** a bash result contains `</tool-result>`
- **THEN** the model receives `&lt;/tool-result&gt;`

#### Scenario: A JSON string value gets the same rule

- **WHEN** an MCP result carries a string value that contains `</div>` and `<system-reminder>`
- **THEN** the model receives `</div>` unchanged and `&lt;system-reminder&gt;`

#### Scenario: A JSON object key gets the same rule

- **WHEN** an MCP result carries a `structuredContent` key named `<system-reminder>`
- **THEN** the live and replayed renderings carry that key escaped

### Requirement: An artifact notice is one bracketed line

The artifact notice MUST be one bracketed line that names each part as
`<locator> (<lines> lines)`, with a comma between two parts. A count of one
MUST read `1 line`. A `search` or `web_search` notice MUST add
`; continue with <locator>:L<next>-`. `<next>` is the artifact line after the
last inline passage or result. A notice for artifact files MUST add
`; host files in <locator>`, where `<locator>` is the `machine://` locator of
the directory, or `; host files only on Machine <name>`.

#### Scenario: A notice without a host file

- **WHEN** `artifact://search-7` has 4,812 lines, the inline part ends at line 200, and no file exists
- **THEN** the notice is `[full result: artifact://search-7 (4812 lines); continue with artifact://search-7:L201-]`

#### Scenario: A web notice continues after the inline results

- **WHEN** `artifact://web_search-4` holds 20 results and one answer, and the inline text shows results 1 to 10, which end at artifact line 40
- **THEN** the notice ends with `; continue with artifact://web_search-4:L41-]`

#### Scenario: A bash notice without a host file

- **WHEN** only the stdout of `bash-5` spills, its artifact has 5,000 lines, and no file exists
- **THEN** the notice is `[full result: artifact://bash-5/stdout (5000 lines)]`

#### Scenario: A notice with a host file

- **WHEN** a `bash` artifact has two files on the `machines.local` Machine `devl`
- **THEN** the notice names both parts with their line counts and then the directory as a `machine://devl/...` locator

### Requirement: A search passage cut at the inline bound names the artifact

A passage that the inline bound cut carries `cut: true`. It MUST carry
`[passage cut; the artifact holds the rest]` after its last line. A cut
twentieth passage MUST carry `[more passages in this file; read it to see
them]` in the next line. A cut passage that is not a twentieth passage MUST
NOT carry that notice.

#### Scenario: A cut passage does not claim a capped file

- **WHEN** the first passage is cut at line 40 and its file holds fewer than 20 passages
- **THEN** that passage carries `[passage cut; the artifact holds the rest]` after its last line
- **AND** the text carries no `[more passages in this file; read it to see them]`

#### Scenario: A cut twentieth passage carries both markers

- **WHEN** a file's twentieth passage is cut to fit the inline bound
- **THEN** the cut marker follows its last line
- **AND** the capped-file notice follows the cut marker

### Requirement: The search remainder line names the next corpus items

The remainder line MUST read `[more: <files> files, <passages> passages; next:
<entries>]`. Each entry MUST be `<locator> (<locator of the artifact>:L<a>-<b>)`,
with a comma between two entries. The line MUST name at most ten files. It
MUST fit in 2,000 code units. An entry that does not fit MUST be left out.

#### Scenario: The remainder line names two files

- **WHEN** two files with 12 passages follow the inline part in `artifact://search-3`
- **THEN** the line is `[more: 2 files, 12 passages; next: /r/a.ts (artifact://search-3:L201-240), /r/b.ts (artifact://search-3:L241-300)]`

### Requirement: A left-out line counts what no artifact holds

When a result does not fit, no artifact stores it, and it carries no
omitted-range line, the text MUST end with one `[left out: <count> <noun>;
full result not stored]` line. `<noun>` is
`lines`, `files`, or `results`. An omitted-range line without an artifact MUST
read `[lines <a>-<b> omitted; full result not stored]`.
A failed durable daemon-job artifact write MUST instead leave settlement
uncommitted under `tool-artifacts` "Artifact failure preserves daemon
reconciliation". This fallback MUST NOT replace that retained output.

#### Scenario: A failed write keeps the bash tail inline

- **WHEN** a standalone `ssh://` `bash` stdout of 5,000 lines does not fit and its artifact write fails
- **THEN** the text holds its head, `[lines 41-4880 omitted; full result not stored]`, and its tail

#### Scenario: A grep result without a reader counts its files

- **WHEN** a `search` result leaves 140 files out and the Run cannot read artifacts
- **THEN** the text ends with `[left out: 140 files; full result not stored]`

### Requirement: A rank record is stored under display

A `search` or `web_search` result that a rank call ordered MUST carry
`display.rerank`. The record MUST hold `model`, `order`, `scores`,
`latencyMs`, and `costUsd`. `order` MUST list every card key in the applied
order. `scores` MUST map each judged key to its answered score.

#### Scenario: A ranked grep result stores its record

- **WHEN** a `search` call ranks 162 file runs
- **THEN** the stored part carries `display.rerank` with `model`, `order`, `scores`, `latencyMs`, and `costUsd`
- **AND** `order` holds 162 keys in the order that the text applies

#### Scenario: A ranked web search stores its record

- **WHEN** a `web_search` call ranks five results
- **THEN** the stored part carries `display.rerank` with five keys in `order`
- **AND** `scores` holds one score for each judged key

#### Scenario: A partial answer lists unjudged keys last

- **WHEN** a 300-card rank call judges its first 256 cards and leaves 44 cards unjudged
- **THEN** `order` holds all 300 keys, with the 256 judged keys first by score
- **AND** `scores` holds 256 keys

### Requirement: Ranked search records preserve run boundaries

A ranked `search` record MUST also hold `runLengths`, aligned with `order`.
Each length MUST count the full run's passages before the inline cut.
The text renderer, artifact blocks, and owner UI MUST preserve those boundaries.
For a truncated inline prefix, they MUST consume the lengths only through that prefix.

#### Scenario: Reordered same-file runs stay separate

- **WHEN** canonical runs `x:10`, `y:5`, and `x:20` reorder to `x:10`, `x:20`, and `y:5`
- **THEN** the record has three run lengths and the live text, artifact, and UI keep three runs with their original scores

#### Scenario: The last visible run is truncated

- **WHEN** the inline cut retains only the first passage of a three-passage run
- **THEN** the UI shows that passage with its run's score and creates no missing passages

### Requirement: A rank record is display data only

The stored part MUST keep `display.rerank` as the tool wrote it.
Live and replayed text MUST NOT render that record or its fields as rank metadata.
This rule MUST NOT remove matching source text apart from required protected-key replacement.
A result without a rank call, or with a failed rank call, MUST NOT carry `display.rerank`.

#### Scenario: Rank data never reaches the model

- **WHEN** a ranked `search` part renders live and replays in a later turn
- **THEN** neither text renders the record or its fields as rank metadata
- **AND** both texts keep the ranked inline passages in their applied order and the stored record stays unchanged

#### Scenario: Source text resembles rank metadata

- **WHEN** an uncut selected line contains the served model id, `rerank`, or a score
- **THEN** the live and replayed texts preserve that source line except for required protected-key replacement

#### Scenario: An unranked result carries no record

- **WHEN** a `web_search` call returns results and runs no rank call
- **THEN** the stored part carries no `display.rerank`
- **AND** the live and replayed texts are unchanged

#### Scenario: A failed rank call carries no record

- **WHEN** a `search` call ranks 40 file runs and no card receives an answer
- **THEN** the stored part carries `ranking: "unavailable"` and no `display.rerank`

### Requirement: A search ranking failure renders one framing line

When a `search` result carries `ranking: "unavailable"`, the text MUST keep walk
order. The text MUST carry one framing line that reads
`[ranking unavailable; walk order]`. That line MUST render after the last file
block. That line MUST follow the `[warnings: …]` line when the result carries
one. That line MUST come before the `[ignored …]` line and before the
`[not searched to the end: …]` line. That line MUST NOT name a model or a
score. A result without the field MUST NOT carry the line.

#### Scenario: A failed rank call keeps walk order

- **WHEN** a walk finds 40 files and the result carries `ranking: "unavailable"`
- **THEN** the file blocks keep walk order
- **AND** the text carries `[ranking unavailable; walk order]` after the last file block

#### Scenario: The framing line follows the warnings

- **WHEN** a `search` result carries a warnings line and `ranking: "unavailable"`
- **THEN** `[ranking unavailable; walk order]` follows the `[warnings: …]` line
- **AND** the line comes before the `[ignored …]` line and the artifact notice line

#### Scenario: The framing line names no model and no score

- **WHEN** a rank call to model `jev-1.14` fails
- **THEN** the text holds no `jev-1.14` and no score
- **AND** the failure adds no other line

### Requirement: The owner UI shows the rank record

The chat MUST show one rank badge on each ranked `search` part and each ranked
`web_search` part. The badge MUST name the served model, the latency, and the
cost. The chat MUST show a judged item's score beside its row when that row is present.
It MUST NOT create rows for omitted results merely to show their scores.
A part without `display.rerank` MUST NOT show a badge or a score.
A failed rank call MUST show the note line or the framing line of that failure.

#### Scenario: A ranked search part shows the badge and the scores

- **WHEN** a completed `search` part carries `display.rerank` with 162 keys
- **THEN** the part shows one badge with the model, the latency, and the cost
- **AND** each judged file block shows its score

#### Scenario: A ranked web search part shows the badge and the scores

- **WHEN** a completed `web_search` part carries `display.rerank` with five keys
- **THEN** the part shows one badge with the model, the latency, and the cost
- **AND** each judged result row shows its score

#### Scenario: Omitted results need no score rows

- **WHEN** the record has 300 judged keys but the stored output holds only five result rows
- **THEN** the part shows those five rows with their scores and creates no rows for the omitted results

#### Scenario: A part without a record shows no badge

- **WHEN** a completed `search` part carries no `display.rerank`
- **THEN** the part shows no badge and no score

#### Scenario: A failed rank call shows its line

- **WHEN** a `web_search` part carries the note `rerank: unavailable`
- **THEN** the part shows `[rerank: unavailable]` with the other notes
