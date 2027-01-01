import type { EvalTask } from '../tasks'
import { apiMigration } from './apiMigration'
import { linkedBugs } from './linkedBugs'
import { noisyLogs } from './noisyLogs'
import { specFeature } from './specFeature'

export const LONG_TASKS: EvalTask[] = [
  linkedBugs,
  apiMigration,
  noisyLogs,
  specFeature,
]
