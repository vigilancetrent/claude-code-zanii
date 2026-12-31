import type { EvalTask } from '../tasks'
import { asyncStorage } from './asyncStorage'
import { autosave } from './autosave'
import { bookingConflicts } from './bookingConflicts'
import { chatChannel } from './chatChannel'
import { configLanguage } from './configLanguage'
import { fileShare } from './fileShare'
import { frameDecoder } from './frameDecoder'
import { incrementalBuild } from './incrementalBuild'
import { orderedMap } from './orderedMap'
import { priceHistory } from './priceHistory'
import { pricingRefactor } from './pricingRefactor'
import { queryBuilder } from './queryBuilder'
import { reportExport } from './reportExport'
import { seatBilling } from './seatBilling'
import { shiftPay } from './shiftPay'
import { snapshotPrune } from './snapshotPrune'
import { staleCache } from './staleCache'
import { stockDrift } from './stockDrift'
import { storeMigration } from './storeMigration'
import { teamAccess } from './teamAccess'
import { transferLocks } from './transferLocks'
import { tripSettlement } from './tripSettlement'
import { wholeMinutes } from './wholeMinutes'
import { zoneSchedule } from './zoneSchedule'

export const PROJECT_TASKS: EvalTask[] = [
  stockDrift,
  staleCache,
  pricingRefactor,
  asyncStorage,
  transferLocks,
  orderedMap,
  autosave,
  fileShare,
  teamAccess,
  queryBuilder,
  reportExport,
  seatBilling,
  shiftPay,
  snapshotPrune,
  configLanguage,
  frameDecoder,
  bookingConflicts,
  priceHistory,
  zoneSchedule,
  tripSettlement,
  storeMigration,
  chatChannel,
  incrementalBuild,
  wholeMinutes,
]
