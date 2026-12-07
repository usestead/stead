import {
  contribute,
  defineFeature,
  LOCATOR_IDENTITY_POINT,
  LOCATOR_READER_POINT,
  SEARCH_ADAPTER_POINT,
} from '../sdk';
import { skillSearchAdapter } from './search/grep-skill-adapter';
import { SKILL_LOCATOR_IDENTITY } from './reading/skill-locator';
import { executeSkill } from './reading/skill-reader';

/** `skill://`: the skill catalog and package files, read through `read`. */
export const skillsFeature = defineFeature({
  id: 'skills',
  dependsOn: ['tools'],
  contributes: [
    contribute(SEARCH_ADAPTER_POINT, skillSearchAdapter),
    contribute(LOCATOR_IDENTITY_POINT, SKILL_LOCATOR_IDENTITY),
    contribute(LOCATOR_READER_POINT, {
      identity: SKILL_LOCATOR_IDENTITY,
      read: executeSkill,
    }),
  ],
});
