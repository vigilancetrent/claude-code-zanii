import { apiMigrationReference } from './apiMigration'
import { asyncStorageReference } from './asyncStorage'
import { autosaveReference } from './autosave'
import { bookingConflictsReference } from './bookingConflicts'
import { calculatorReference } from './calculator'
import { chatChannelReference } from './chatChannel'
import { configLanguageReference } from './configLanguage'
import { fileShareReference } from './fileShare'
import { frameDecoderReference } from './frameDecoder'
import { hiddenUnitsReference } from './hiddenUnits'
import { incrementalBuildReference } from './incrementalBuild'
import { incrementalSpecReference } from './incrementalSpec'
import { jobQueueReference } from './jobQueue'
import { linkedBugsReference } from './linkedBugs'
import { memoryLeakReference } from './memoryLeak'
import { noisyLogsReference } from './noisyLogs'
import { orderedMapReference } from './orderedMap'
import { pluginApiReference } from './pluginApi'
import { priceHistoryReference } from './priceHistory'
import { pricingRefactorReference } from './pricingRefactor'
import { queryBuilderReference } from './queryBuilder'
import { reportExportReference } from './reportExport'
import { seatBillingReference } from './seatBilling'
import { shiftPayReference } from './shiftPay'
import { snapshotPruneReference } from './snapshotPrune'
import { specFeatureReference } from './specFeature'
import { staleCacheReference } from './staleCache'
import { stockDriftReference } from './stockDrift'
import { storeMigrationReference } from './storeMigration'
import { teamAccessReference } from './teamAccess'
import { transferLocksReference } from './transferLocks'
import { tripSettlementReference } from './tripSettlement'
import type { Reference } from './types'
import { wholeMinutesReference } from './wholeMinutes'
import { zoneScheduleReference } from './zoneSchedule'

export const REFERENCES: Record<string, Reference> = {
  'hard-expression-language': calculatorReference,
  'hard-hidden-units-bug': hiddenUnitsReference,
  'hard-job-queue': jobQueueReference,
  'hard-incremental-spec': incrementalSpecReference,
  'hard-memory-leak': memoryLeakReference,
  'hard-refactor-plugin-api': pluginApiReference,
  'hard-stock-drift': stockDriftReference,
  'hard-stale-cache': staleCacheReference,
  'hard-pricing-refactor': pricingRefactorReference,
  'hard-async-storage': asyncStorageReference,
  'hard-transfer-locks': transferLocksReference,
  'hard-ordered-map': orderedMapReference,
  'hard-autosave': autosaveReference,
  'hard-file-share': fileShareReference,
  'hard-team-access': teamAccessReference,
  'hard-query-builder': queryBuilderReference,
  'hard-report-export': reportExportReference,
  'hard-seat-billing': seatBillingReference,
  'hard-shift-pay': shiftPayReference,
  'hard-snapshot-prune': snapshotPruneReference,
  'hard-config-language': configLanguageReference,
  'hard-frame-decoder': frameDecoderReference,
  'hard-booking-conflicts': bookingConflictsReference,
  'hard-price-history': priceHistoryReference,
  'hard-zone-schedule': zoneScheduleReference,
  'hard-trip-settlement': tripSettlementReference,
  'hard-store-migration': storeMigrationReference,
  'hard-chat-channel': chatChannelReference,
  'hard-incremental-build': incrementalBuildReference,
  'hard-whole-minutes': wholeMinutesReference,
  'long-linked-bugs': linkedBugsReference,
  'long-api-migration': apiMigrationReference,
  'long-noisy-logs': noisyLogsReference,
  'long-spec-feature': specFeatureReference,
}
