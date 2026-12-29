/**
 * Pairs unified diff lines into side-by-side rows where:
 * - left represents Source Org lines
 * - right represents Target Org lines
 * Consecutive add/remove runs are aligned line-by-line cleanly.
 */
export function buildSideBySideRows(lines = []) {
  const rows = [];
  let idx = 0;

  while (idx < lines.length) {
    const line = lines[idx];

    if (line.type === 'context') {
      rows.push({
        kind: 'line',
        change: 'context',
        left: { lineNumber: line.sourceLine, text: line.text, marker: ' ' },
        right: { lineNumber: line.targetLine, text: line.text, marker: ' ' },
      });
      idx += 1;
      continue;
    }

    // Collect contiguous add/remove hunk
    const adds = [];
    const removes = [];
    while (idx < lines.length && lines[idx].type !== 'context') {
      if (lines[idx].type === 'add') {
        adds.push(lines[idx]);
      } else if (lines[idx].type === 'remove') {
        removes.push(lines[idx]);
      }
      idx += 1;
    }

    const maxLen = Math.max(adds.length, removes.length);
    for (let k = 0; k < maxLen; k += 1) {
      const addLine = adds[k] || null;
      const remLine = removes[k] || null;
      rows.push({
        kind: 'line',
        change:
          addLine && remLine ? 'modified' : addLine ? 'add' : 'remove',
        left: addLine
          ? { lineNumber: addLine.sourceLine, text: addLine.text, marker: '+' }
          : null,
        right: remLine
          ? { lineNumber: remLine.targetLine, text: remLine.text, marker: '-' }
          : null,
      });
    }
  }

  return rows;
}

/**
 * Collapses long stretches of unchanged context rows when `onlyChanges` is true,
 * keeping `contextLines` around each changed block.
 */
export function collapseUnchangedRows(
  rows = [],
  { onlyChanges = false, contextLines = 3, expandedBlocks = new Set() } = {}
) {
  if (!onlyChanges || rows.length === 0) {
    return rows.map((row, index) => ({ ...row, originalIndex: index }));
  }

  const isChanged = rows.map((r) => r.change !== 'context');
  const keep = new Array(rows.length).fill(false);

  for (let i = 0; i < rows.length; i += 1) {
    if (!isChanged[i]) continue;
    const start = Math.max(0, i - contextLines);
    const end = Math.min(rows.length - 1, i + contextLines);
    for (let j = start; j <= end; j += 1) {
      keep[j] = true;
    }
  }

  // If there are zero changes at all, keep the first few lines visible rather than hiding everything
  if (!isChanged.some(Boolean)) {
    return rows.map((row, index) => ({ ...row, originalIndex: index }));
  }

  const result = [];
  let i = 0;
  while (i < rows.length) {
    if (keep[i]) {
      result.push({ ...rows[i], originalIndex: i });
      i += 1;
      continue;
    }

    const start = i;
    while (i < rows.length && !keep[i]) {
      i += 1;
    }
    const end = i - 1;
    const blockId = `${start}-${end}`;

    if (expandedBlocks.has(blockId)) {
      for (let j = start; j <= end; j += 1) {
        result.push({ ...rows[j], originalIndex: j });
      }
    } else {
      result.push({
        kind: 'collapsed',
        blockId,
        hiddenCount: end - start + 1,
        startIndex: start,
        endIndex: end,
      });
    }
  }

  return result;
}

/**
 * Tokenizes a single XML or Apex line for safe React rendering without dangerouslySetInnerHTML.
 */
export function tokenizeXmlLine(line = '') {
  if (!line) return [{ type: 'text', value: '' }];

  const tokens = [];
  const regex =
    /(<!--.*?-->|<\/?[A-Za-z_][\w:.-]*|\/>|>|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|[A-Za-z_][\w:.-]*(?==))/g;

  let lastIndex = 0;
  let match;

  while ((match = regex.exec(line)) !== null) {
    if (match.index > lastIndex) {
      tokens.push({
        type: 'text',
        value: line.slice(lastIndex, match.index),
      });
    }

    const val = match[0];
    let type = 'text';
    if (val.startsWith('<!--')) {
      type = 'comment';
    } else if (val.startsWith('<')) {
      type = 'tag';
    } else if (val === '>' || val === '/>') {
      type = 'tag';
    } else if (val.startsWith('"') || val.startsWith("'")) {
      type = 'string';
    } else {
      type = 'attr';
    }

    tokens.push({ type, value: val });
    lastIndex = regex.lastIndex;
  }

  if (lastIndex < line.length) {
    tokens.push({ type: 'text', value: line.slice(lastIndex) });
  }

  return tokens;
}
