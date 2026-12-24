import React, { useEffect, useState } from 'react';
import figures from 'figures';
import { type KeyboardEvent, Box, Byline, Dialog, KeyboardShortcutHint, Text } from '@anthropic/ink';
import type { FinishedAgentEntry } from '../../tasks/LocalAgentTask/finishedAgentHistory.js';
import { asAgentId } from '../../types/ids.js';
import type { Message } from '../../types/message.js';
import { getAssistantMessageText, getUserMessageText } from '../../utils/messages.js';
import { formatDuration } from '../../utils/format.js';
import { getAgentTranscript } from '../../utils/sessionStorage.js';
import { useKeybindings } from '../../keybindings/useKeybinding.js';

const VISIBLE_LINES = 20;

type Props = {
  entry: FinishedAgentEntry;
  onBack: () => void;
};

type TranscriptState = { kind: 'loading' } | { kind: 'missing' } | { kind: 'loaded'; lines: string[] };

function toolUseNames(message: Message): string[] {
  const content = message.type === 'assistant' ? message.message?.content : undefined;
  if (!Array.isArray(content)) return [];
  return (content as Array<{ type: string; name?: string }>)
    .filter(block => block.type === 'tool_use')
    .map(block => `  [tool] ${block.name ?? 'unknown'}`);
}

export function transcriptLines(messages: readonly Message[]): string[] {
  const lines: string[] = [];
  for (const message of messages) {
    const userText = getUserMessageText(message);
    if (userText) lines.push(...`> ${userText}`.split('\n'));
    const assistantText = getAssistantMessageText(message);
    if (assistantText) lines.push(...assistantText.split('\n'));
    lines.push(...toolUseNames(message));
  }
  return lines;
}

export function FinishedAgentTranscriptDialog({ entry, onBack }: Props): React.ReactNode {
  const [transcript, setTranscript] = useState<TranscriptState>({ kind: 'loading' });
  const [scrollOffset, setScrollOffset] = useState(0);

  useEffect(() => {
    let cancelled = false;
    getAgentTranscript(asAgentId(entry.agentId))
      .then(result => {
        if (cancelled) return;
        setTranscript(result ? { kind: 'loaded', lines: transcriptLines(result.messages) } : { kind: 'missing' });
      })
      .catch(() => {
        if (!cancelled) setTranscript({ kind: 'missing' });
      });
    return () => {
      cancelled = true;
    };
  }, [entry.agentId]);

  const lines = transcript.kind === 'loaded' ? transcript.lines : [];
  const maxOffset = Math.max(0, lines.length - VISIBLE_LINES);

  const handleKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'left') {
      e.preventDefault();
      onBack();
    } else if (e.key === 'up') {
      e.preventDefault();
      setScrollOffset(prev => Math.max(0, prev - 1));
    } else if (e.key === 'down') {
      e.preventDefault();
      setScrollOffset(prev => Math.min(maxOffset, prev + 1));
    }
  };

  return (
    <Box flexDirection="column" tabIndex={0} autoFocus onKeyDown={handleKeyDown}>
      <Dialog
        title={entry.label}
        subtitle={<Text dimColor>{entry.status}</Text>}
        onCancel={onBack}
        color="background"
        inputGuide={() => (
          <Byline>
            <KeyboardShortcutHint shortcut="↑/↓" action="scroll" />
            <KeyboardShortcutHint shortcut="←/Esc" action="back" />
          </Byline>
        )}
      >
        {transcript.kind === 'loading' && <Text dimColor>Loading transcript…</Text>}
        {transcript.kind === 'missing' && <Text dimColor>No transcript was saved for this agent.</Text>}
        {transcript.kind === 'loaded' && (
          <Box flexDirection="column">
            {lines.slice(scrollOffset, scrollOffset + VISIBLE_LINES).map((line, index) => (
              <Text key={scrollOffset + index} wrap="truncate-end">
                {line || ' '}
              </Text>
            ))}
          </Box>
        )}
      </Dialog>
    </Box>
  );
}

type HistoryProps = {
  entries: readonly FinishedAgentEntry[];
  onBack: () => void;
};

export function FinishedAgentHistoryDialog({ entries, onBack }: HistoryProps): React.ReactNode {
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [openEntry, setOpenEntry] = useState<FinishedAgentEntry | null>(null);

  useKeybindings(
    {
      'confirm:previous': () => setSelectedIndex(prev => Math.max(0, prev - 1)),
      'confirm:next': () => setSelectedIndex(prev => Math.min(entries.length - 1, prev + 1)),
      'confirm:yes': () => {
        const entry = entries[selectedIndex];
        if (entry) setOpenEntry(entry);
      },
    },
    { context: 'Confirmation', isActive: openEntry === null },
  );

  if (openEntry) {
    return <FinishedAgentTranscriptDialog entry={openEntry} onBack={() => setOpenEntry(null)} />;
  }

  const handleKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'left') {
      e.preventDefault();
      onBack();
    }
  };

  return (
    <Box flexDirection="column" tabIndex={0} autoFocus onKeyDown={handleKeyDown}>
      <Dialog
        title="Earlier in this session"
        subtitle={<Text dimColor>{entries.length} finished agents</Text>}
        onCancel={onBack}
        color="background"
        inputGuide={() => (
          <Byline>
            <KeyboardShortcutHint shortcut="Enter" action="view transcript" />
            <KeyboardShortcutHint shortcut="←/Esc" action="back" />
          </Byline>
        )}
      >
        <Box flexDirection="column">
          {entries.map((entry, index) => (
            <Text key={entry.id} color={index === selectedIndex ? 'suggestion' : undefined} wrap="truncate-end">
              {index === selectedIndex ? `${figures.pointer} ` : '  '}
              {entry.label}{' '}
              <Text dimColor>
                ({entry.status}, {formatDuration(entry.endTime - entry.startTime)})
              </Text>
            </Text>
          ))}
        </Box>
      </Dialog>
    </Box>
  );
}
