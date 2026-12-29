import { describe, it, expect } from 'vitest';
import {
  buildSideBySideRows,
  collapseUnchangedRows,
  tokenizeXmlLine,
} from './diffUtils';

describe('diffUtils', () => {
  it('aligns context, add, and remove lines side-by-side', () => {
    const rows = buildSideBySideRows([
      { type: 'context', sourceLine: 1, targetLine: 1, text: '<ApexClass>' },
      { type: 'add', sourceLine: 2, targetLine: null, text: '  <apiVersion>62.0</apiVersion>' },
      { type: 'remove', sourceLine: null, targetLine: 2, text: '  <apiVersion>61.0</apiVersion>' },
      { type: 'context', sourceLine: 3, targetLine: 3, text: '</ApexClass>' },
    ]);

    expect(rows).toHaveLength(3);
    expect(rows[0].change).toBe('context');
    expect(rows[1].change).toBe('modified');
    expect(rows[1].left.lineNumber).toBe(2);
    expect(rows[1].left.marker).toBe('+');
    expect(rows[1].right.lineNumber).toBe(2);
    expect(rows[1].right.marker).toBe('-');
  });

  it('collapses long unchanged sections when onlyChanges is enabled', () => {
    const lines = Array.from({ length: 12 }, (_, idx) => ({
      kind: 'line',
      change: idx === 6 ? 'modified' : 'context',
    }));

    const collapsed = collapseUnchangedRows(lines, {
      onlyChanges: true,
      contextLines: 1,
    });

    const collapsedBlocks = collapsed.filter((r) => r.kind === 'collapsed');
    expect(collapsedBlocks).toHaveLength(2);
    expect(collapsedBlocks[0].hiddenCount).toBe(5); // lines 0..4
    expect(collapsedBlocks[1].hiddenCount).toBe(4); // lines 8..11
  });

  it('tokenizes XML tags, attributes, strings, and comments safely', () => {
    const tokens = tokenizeXmlLine('  <field name="Status__c"><!-- active --></field>');
    expect(tokens.some((t) => t.type === 'tag' && t.value === '<field')).toBe(true);
    expect(tokens.some((t) => t.type === 'attr' && t.value === 'name')).toBe(true);
    expect(tokens.some((t) => t.type === 'string' && t.value === '"Status__c"')).toBe(true);
    expect(tokens.some((t) => t.type === 'comment')).toBe(true);
  });
});
