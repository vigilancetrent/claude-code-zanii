import { Dialog, Text } from '@anthropic/ink';
import React from 'react';
import { Select } from '../../components/CustomSelect/index.js';
import type { ToolUseContext } from '../../Tool.js';
import type { LimitDecision } from './enforce.js';
import { formatLimitValue, raisedLimitValue, type SessionLimitHit } from './limits.js';

type Props = {
  hit: SessionLimitHit;
  message: string;
  onDecision: (decision: LimitDecision) => void;
};

export function SessionLimitDialog({ hit, message, onDecision }: Props): React.ReactNode {
  const raisedTo = formatLimitValue(hit.name, raisedLimitValue(hit.limit, hit.current));
  return (
    <Dialog title="Session limit reached" onCancel={() => onDecision('stop')}>
      <Text>{message}</Text>
      <Select
        options={[
          { value: 'stop', label: 'Stop here' },
          { value: 'raise', label: `Raise this limit to ${raisedTo} for this session and continue` },
          { value: 'remove', label: 'Remove this limit for this session and continue' },
        ]}
        onChange={value => onDecision(value as LimitDecision)}
      />
    </Dialog>
  );
}

export function askUserAboutSessionLimit(
  hit: SessionLimitHit,
  message: string,
  toolUseContext: ToolUseContext,
): Promise<LimitDecision> {
  const setToolJSX = toolUseContext.setToolJSX;
  if (!setToolJSX) return Promise.resolve('stop');
  const signal = toolUseContext.abortController.signal;
  return new Promise<LimitDecision>(resolve => {
    const finish = (decision: LimitDecision): void => {
      signal.removeEventListener('abort', onAbort);
      setToolJSX(null);
      resolve(decision);
    };
    const onAbort = (): void => finish('stop');
    if (signal.aborted) {
      resolve('stop');
      return;
    }
    signal.addEventListener('abort', onAbort, { once: true });
    setToolJSX({
      jsx: <SessionLimitDialog hit={hit} message={message} onDecision={finish} />,
      shouldHidePromptInput: true,
    });
  });
}
