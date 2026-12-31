import { chatsFeature } from './chats/chats.feature';
import type { Feature } from './features/feature';
import { githubFeature } from './github/github.feature';
import { gitlabFeature } from './gitlab/gitlab.feature';
import { jobsFeature } from './jobs/jobs.feature';
import { knowledgeFeature } from './knowledge/knowledge.feature';
import { mediaFeature } from './media/media.feature';
import { projectsFeature } from './projects/projects.feature';
import { skillsFeature } from './skills/skills.feature';
import { sshFeature } from './ssh/ssh.feature';
import { globFeature } from './tools/glob.feature';
import { toolsFeature } from './tools/tools.feature';
import { webSearchFeature } from './tools/web-search.feature';
import { webFeature } from './web/web.feature';

/** The built-in features. The order of those that contribute tools is the
 * advertised tool order; the locator features contribute none. */
export const BUILT_IN_FEATURES: ReadonlyArray<Feature> = [
  toolsFeature,
  globFeature,
  // Before web: match order is behavior, and the forge adapters claim their
  // URLs ahead of every adapter the web feature contributes.
  githubFeature,
  gitlabFeature,
  webFeature,
  knowledgeFeature,
  webSearchFeature,
  chatsFeature,
  jobsFeature,
  mediaFeature,
  projectsFeature,
  skillsFeature,
  sshFeature,
];
