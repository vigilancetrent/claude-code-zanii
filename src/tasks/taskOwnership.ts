type OwnershipRecord = {
  type: string
  agentId?: string
  parentAgentId?: string
}

const MAX_OWNERSHIP_DEPTH = 32

function getTaskCreator(task: OwnershipRecord): string | undefined {
  return task.type === 'local_agent' ? task.parentAgentId : task.agentId
}

export function isTaskOwnedByAgent(
  tasks: Record<string, OwnershipRecord>,
  task: OwnershipRecord,
  callerAgentId: string | undefined,
): boolean {
  if (!callerAgentId) return true
  let creator = getTaskCreator(task)
  for (let depth = 0; creator && depth < MAX_OWNERSHIP_DEPTH; depth++) {
    if (creator === callerAgentId) return true
    const creatorTask = tasks[creator]
    creator = creatorTask ? getTaskCreator(creatorTask) : undefined
  }
  return false
}
