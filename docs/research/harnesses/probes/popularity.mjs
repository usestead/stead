// Ranks the harness reference notes by GitHub stars. Needs an authenticated `gh`.
// Writes popularity-result.json and rewrites the table in ../popularity.md.
// Run oxfmt on the page afterwards.
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const notes = path.resolve(import.meta.dirname, "..");
const resultFile = path.join(import.meta.dirname, "popularity-result.json");
const pageFile = path.join(notes, "popularity.md");

// Repositories that are not the product's source code. Unlisted notes are `source`.
const kinds = {
  "elai.md": "archive", // abandoned experiment, repository no longer resolves
  "antigravity-cli.md": "partial", // Python SDK for the closed agent
  "claude-code.md": "partial", // plugins, mods, examples, changelog
  "command-code.md": "partial", // mods registry
  "delta.md": "partial", // Claude Code plugin for the proprietary app
  "devin-fusion-cli.md": "tracker", // installer and release automation
  "github-copilot-cli.md": "tracker", // readme, changelog, installer
  "muse-code.md": "partial", // protocol, SDK clients, cookbook
  "traycer.md": "partial", // clients and protocol, closed Host
};

function frontmatter(text, key) {
  const value = new RegExp(`^${key}:\\s*(.+)$`, "m").exec(text)?.[1].trim();
  return value?.replace(/^"(.*)"$/, "$1") ?? null;
}

function readNotes() {
  const index = readFileSync(path.join(notes, "index.md"), "utf8");
  const ranks = new Map(
    [...index.matchAll(/^(\d+)\. \[[^\]]*\]\(\.\/([^)#]+\.md)\)/gm)].map(
      (match) => [match[2], Number(match[1])],
    ),
  );
  return readdirSync(notes)
    .filter((file) => file.endsWith(".md") && file !== "index.md")
    .filter((file) => file !== "popularity.md")
    .map((file) => {
      const text = readFileSync(path.join(notes, file), "utf8");
      const resource = frontmatter(text, "resource") ?? "";
      const repository = /^https:\/\/github\.com\/([^/]+\/[^/#?]+)/.exec(
        resource,
      )?.[1];
      return {
        file,
        title: frontmatter(text, "title"),
        resource,
        repository: repository ?? null,
        relevanceRank: ranks.get(file) ?? null,
        kind: repository ? (kinds[file] ?? "source") : null,
      };
    });
}

function queryBatch(batch) {
  const fields =
    "nameWithOwner stargazerCount forkCount createdAt pushedAt isArchived licenseInfo { spdxId }";
  const aliases = batch.map((note, i) => {
    const [owner, name] = note.repository.split("/");
    return `r${i}: repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(name)}) { ${fields} }`;
  });
  // `gh` exits non-zero when any alias fails but still prints the partial data.
  const run = spawnSync(
    "gh",
    ["api", "graphql", "-f", `query=query { ${aliases.join("\n")} }`],
    { encoding: "utf8" },
  );
  if (!run.stdout) throw new Error(run.stderr);
  const { data, errors = [] } = JSON.parse(run.stdout);
  if (!data) throw new Error(run.stdout);
  return batch.map((note, i) => {
    const found = data[`r${i}`];
    if (!found) {
      const error = errors.find((entry) => entry.path?.[0] === `r${i}`);
      return { ...note, error: error?.message ?? "no data returned" };
    }
    const { nameWithOwner, licenseInfo, ...counts } = found;
    return {
      ...note,
      nameWithOwner,
      ...counts,
      license: licenseInfo?.spdxId ?? null,
    };
  });
}

// Repositories known to be gone. Any other failure must fail the run.
const KNOWN_UNRESOLVED = new Set(["DITlieD/ELAI-archive"]);

function refresh() {
  const all = readNotes();
  const hosted = all.filter((note) => note.repository);
  const entries = all.filter((note) => !note.repository);
  for (let start = 0; start < hosted.length; start += 40) {
    entries.push(...queryBatch(hosted.slice(start, start + 40)));
  }
  entries.sort(
    (a, b) =>
      (b.stargazerCount ?? -1) - (a.stargazerCount ?? -1) ||
      a.title.localeCompare(b.title, "en"),
  );
  const observed = new Date().toISOString().slice(0, 10);
  writeFileSync(
    resultFile,
    `${JSON.stringify({ observed, entries }, null, 2)}\n`,
  );
  // An unresolved repository drops out of the table and shifts every rank below it.
  const failed = entries.filter(
    (entry) => entry.error && !KNOWN_UNRESOLVED.has(entry.repository),
  );
  if (failed.length > 0) {
    console.error(
      `unresolved: ${failed.map((entry) => entry.repository).join(", ")}`,
    );
    process.exitCode = 1;
  }
  return entries.filter((entry) => entry.stargazerCount !== undefined);
}

const link = (entry) =>
  `[${entry.title.replaceAll("|", "\\|")}](./${entry.file})`;

function writeTable(starred) {
  const rows = starred.map(
    (entry, i) =>
      `| ${i + 1} | ${link(entry)} | [${entry.nameWithOwner}](https://github.com/${entry.nameWithOwner}) | ${entry.stargazerCount} | ${entry.createdAt.slice(0, 10)} | ${entry.pushedAt.slice(0, 10)} | ${entry.kind} | ${entry.relevanceRank ?? "none"} |`,
  );
  const table = [
    "| Rank | Harness | Repository | Stars | Created | Last push | Kind | Relevance rank |",
    "| ---: | --- | --- | ---: | --- | --- | --- | ---: |",
    ...rows,
  ].join("\n");
  const page = readFileSync(pageFile, "utf8");
  writeFileSync(
    pageFile,
    page.replace(/(## Ranking\n\n)[\s\S]*?(\n\n## )/, `$1${table}$2`),
  );
}

writeTable(refresh());
