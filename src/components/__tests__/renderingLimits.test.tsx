import { describe, expect, test } from 'bun:test';
import { marked, type Tokens } from 'marked';
import * as React from 'react';
import { stringWidth } from '@anthropic/ink';
import { renderToString } from '../../utils/staticRender.js';
import { MarkdownTable } from '../MarkdownTable.js';
import { limitHunksForDisplay, MAX_RENDERED_HUNKS } from '../StructuredDiffList.js';

describe('limitHunksForDisplay', () => {
  test('caps rendered hunks and counts the rest', () => {
    const hunks = Array.from({ length: MAX_RENDERED_HUNKS + 7 }, (_, i) => ({
      oldStart: i,
      oldLines: 1,
      newStart: i,
      newLines: 1,
      lines: ['+a'],
    }));
    const { shown, hiddenCount } = limitHunksForDisplay(hunks);
    expect(shown.length).toBe(MAX_RENDERED_HUNKS);
    expect(hiddenCount).toBe(7);
  });
});

describe('MarkdownTable', () => {
  test('borders stay aligned when a cell contains a tab', async () => {
    const token = marked.lexer('| a | b |\n|---|---|\n| x\ty | 中文 |\n')[0] as Tokens.Table;
    const out = await renderToString(<MarkdownTable token={token} highlight={null} forceWidth={80} />, 80);
    const rows = out.split('\n').filter(line => line.trim().length > 0);
    const widths = new Set(rows.map(line => stringWidth(line.replace(/\t/g, ' '.repeat(8)).trimEnd())));
    expect(widths.size).toBe(1);
  });
});
