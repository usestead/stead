import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import {
  createModelPromptLoader,
  PROMPT_CONTEXT_PATHS,
} from '../instance-config/prompt-loader';

// Quiet hours are wellbeing data for the web client only (quiet-hours spec:
// "Quiet hours never reach model context"). These tests fail the moment a
// prompt path for them is added.
describe('quiet hours stay out of the prompt template context', () => {
  it('declares no quiet-hours path in the renderable vocabulary', () => {
    expect(
      PROMPT_CONTEXT_PATHS.filter((contextPath) => /quiet/iu.test(contextPath)),
    ).toEqual([]);
  });

  it.each([
    '{{user.quietHours.startMinute}}',
    '{{user.quietHours.endMinute}}',
    '{{#if user.quietHours}}x{{/if}}',
    '{{quietHours.startMinute}}',
    '{{#if quietHours}}x{{/if}}',
  ])('rejects a template that references %s at boot', (template) => {
    const dir = mkdtempSync(path.join(tmpdir(), 'stead-quiet-hours-'));
    const defaultPromptPath = path.join(dir, 'packaged', 'chat-default.md');
    mkdirSync(path.dirname(defaultPromptPath), { recursive: true });
    writeFileSync(defaultPromptPath, `base ${template}`);

    expect(() =>
      createModelPromptLoader({
        configPath: path.join(dir, 'config', 'stead.config.json'),
        defaultPromptPath,
      }).resolve({ id: 'model-id' }),
    ).toThrow(/unsupported prompt construct/u);
  });
});
