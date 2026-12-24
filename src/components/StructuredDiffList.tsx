import type { StructuredPatchHunk } from 'diff';
import * as React from 'react';
import { Box, NoSelect, Text } from '@anthropic/ink';
import { intersperse } from '../utils/array.js';
import { StructuredDiff } from './StructuredDiff.js';

type Props = {
  hunks: StructuredPatchHunk[];
  dim: boolean;
  width: number;
  filePath: string;
  firstLine: string | null;
  fileContent?: string;
};

export const MAX_RENDERED_HUNKS = 50;

export function limitHunksForDisplay(hunks: StructuredPatchHunk[]): {
  shown: StructuredPatchHunk[];
  hiddenCount: number;
} {
  return { shown: hunks.slice(0, MAX_RENDERED_HUNKS), hiddenCount: Math.max(0, hunks.length - MAX_RENDERED_HUNKS) };
}

export function StructuredDiffList({ hunks, dim, width, filePath, firstLine, fileContent }: Props): React.ReactNode {
  const { shown, hiddenCount } = limitHunksForDisplay(hunks);
  const rendered = intersperse(
    shown.map(hunk => (
      <Box flexDirection="column" key={hunk.newStart}>
        <StructuredDiff
          patch={hunk}
          dim={dim}
          width={width}
          filePath={filePath}
          firstLine={firstLine}
          fileContent={fileContent}
        />
      </Box>
    )),
    i => (
      <NoSelect fromLeftEdge key={`ellipsis-${i}`}>
        <Text dimColor>...</Text>
      </NoSelect>
    ),
  );
  if (hiddenCount === 0) return rendered;
  return (
    <>
      {rendered}
      <Text dimColor>
        ... {hiddenCount} more {hiddenCount === 1 ? 'hunk' : 'hunks'} not shown
      </Text>
    </>
  );
}
