/**
 * Source test for the one cross-owner read of reports (assistant-reports
 * design D5): one file sets its marker, and it sets it transaction-local.
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const SRC = path.resolve(__dirname, '..');
const MARKER = 'app.reports_administration';
const SETTER = /set_config\(\s*'app\.reports_administration'[^)]*\)/g;

const sources = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
  .filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts'))
  .map((file) => ({
    file: file.split(path.sep).join('/'),
    text: readFileSync(path.join(SRC, file), 'utf8'),
  }));

it('only the policy and ReportsService name the Administration marker', () => {
  // Any spelling counts, such as SET LOCAL or a name held in a constant.
  expect(
    sources
      .filter(({ text }) => text.includes(MARKER))
      .map(({ file }) => file)
      .toSorted(),
  ).toEqual(['db/schema/reports.ts', 'reports/listing/reports.service.ts']);
});

it('ReportsService sets the marker once, transaction-local', () => {
  expect(
    sources.flatMap(({ text }) =>
      Array.from(text.matchAll(SETTER), ([setting]) => setting),
    ),
  ).toEqual(["set_config('app.reports_administration', '1', true)"]);
});
