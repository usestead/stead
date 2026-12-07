import { loadPackagedTemplate } from '../../../prompts/template-engine';

const renderNotice = loadPackagedTemplate<Record<string, never>>(
  __dirname,
  'untrusted-history-notice',
);

export const UNTRUSTED_HISTORY_NOTICE = renderNotice({});
