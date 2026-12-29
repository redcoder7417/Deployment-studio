import { deriveLogicalName } from '../metadata/metadata.normalizer.js';

const MAX_DIFF_LINES = 600;

function pickComponentSummary(comp) {
  if (!comp) return null;
  return {
    fullName: comp.fullName,
    logicalName: comp.logicalName || deriveLogicalName(comp.metadataType, comp.fullName),
    apiVersion: comp.apiVersion ?? null,
    status: comp.status || null,
    namespacePrefix: comp.namespacePrefix ?? null,
    lastModifiedDate: comp.lastModifiedDate || null,
    lastModifiedBy: comp.lastModifiedBy || null,
    tableEnumOrId: comp.tableEnumOrId || null,
    hasXml: Boolean(comp.hasXml),
    xmlChecksum: comp.xmlChecksum || null,
  };
}

function getMatchKey(metadataType, comp) {
  if (metadataType === 'Flow') {
    return (comp.logicalName || deriveLogicalName('Flow', comp.fullName)).toLowerCase();
  }
  return comp.fullName.toLowerCase();
}

/**
 * Compares normalized component inventories for a single metadata type
 * between a source org and a target org.
 */
export function compareTypeInventories({
  metadataType,
  sourceComponents = [],
  targetComponents = [],
}) {
  const sourceByKey = new Map();
  for (const comp of sourceComponents) {
    if (comp.inventoryState === 'Deleted') continue;
    sourceByKey.set(getMatchKey(metadataType, comp), comp);
  }

  const targetByKey = new Map();
  for (const comp of targetComponents) {
    if (comp.inventoryState === 'Deleted') continue;
    targetByKey.set(getMatchKey(metadataType, comp), comp);
  }

  const allKeys = Array.from(
    new Set([...sourceByKey.keys(), ...targetByKey.keys()])
  );

  const items = [];

  for (const key of allKeys) {
    const src = sourceByKey.get(key) || null;
    const tgt = targetByKey.get(key) || null;

    if (src && !tgt) {
      items.push({
        metadataType,
        fullName: src.fullName,
        logicalName: src.logicalName || deriveLogicalName(metadataType, src.fullName),
        changeType: 'Added',
        comparisonBasis: 'presence',
        sourceExists: true,
        targetExists: false,
        source: pickComponentSummary(src),
        target: null,
        diffReasons: ['Component exists in source org only'],
        changeSummary: 'New in source org; missing in target org',
      });
      continue;
    }

    if (!src && tgt) {
      items.push({
        metadataType,
        fullName: tgt.fullName,
        logicalName: tgt.logicalName || deriveLogicalName(metadataType, tgt.fullName),
        changeType: 'Deleted',
        comparisonBasis: 'presence',
        sourceExists: false,
        targetExists: true,
        source: null,
        target: pickComponentSummary(tgt),
        diffReasons: ['Component exists in target org only (missing in source org)'],
        changeSummary: 'Missing in source org; present in target org',
      });
      continue;
    }

    // Both exist — compare XML checksums if available, else compare normalized metadata attributes
    const diffReasons = [];
    let comparisonBasis = 'normalized_metadata';
    let changeType = 'Unchanged';

    if (src.xmlChecksum && tgt.xmlChecksum) {
      comparisonBasis = 'xml_checksum';
      if (src.xmlChecksum !== tgt.xmlChecksum) {
        changeType = 'Modified';
        diffReasons.push('Retrieved metadata XML checksums differ');
      }
    }

    if (src.fullName !== tgt.fullName) {
      changeType = 'Modified';
      if (metadataType === 'Flow') {
        diffReasons.push(`Active Flow version differs (${src.fullName} vs ${tgt.fullName})`);
      } else {
        diffReasons.push(`API name casing differs (${src.fullName} vs ${tgt.fullName})`);
      }
    }

    if ((src.apiVersion ?? null) !== (tgt.apiVersion ?? null)) {
      changeType = 'Modified';
      diffReasons.push(
        `API version differs (${src.apiVersion ?? 'unknown'} vs ${tgt.apiVersion ?? 'unknown'})`
      );
    }

    if ((src.status || 'Available') !== (tgt.status || 'Available')) {
      changeType = 'Modified';
      diffReasons.push(`Status differs (${src.status} vs ${tgt.status})`);
    }

    if ((src.namespacePrefix ?? null) !== (tgt.namespacePrefix ?? null)) {
      changeType = 'Modified';
      diffReasons.push(
        `Namespace differs (${src.namespacePrefix || 'none'} vs ${tgt.namespacePrefix || 'none'})`
      );
    }

    if ((src.tableEnumOrId || null) !== (tgt.tableEnumOrId || null)) {
      changeType = 'Modified';
      diffReasons.push(
        `Trigger object differs (${src.tableEnumOrId || '—'} vs ${tgt.tableEnumOrId || '—'})`
      );
    }

    // If XML checksums weren't both present and no structural delta was found,
    // check lastModifiedDate to flag likely modifications without claiming XML certainty.
    if (
      comparisonBasis === 'normalized_metadata' &&
      src.lastModifiedDate &&
      tgt.lastModifiedDate &&
      src.lastModifiedDate !== tgt.lastModifiedDate
    ) {
      changeType = 'Modified';
      diffReasons.push(
        'Last modified timestamp differs (inspect component XML to confirm content diff)'
      );
    }

    const changeSummary =
      changeType === 'Unchanged'
        ? comparisonBasis === 'xml_checksum'
          ? 'Identical metadata XML'
          : 'Normalized metadata attributes match'
        : diffReasons[0];

    items.push({
      metadataType,
      fullName: src.fullName,
      logicalName: src.logicalName || deriveLogicalName(metadataType, src.fullName),
      changeType,
      comparisonBasis,
      sourceExists: true,
      targetExists: true,
      source: pickComponentSummary(src),
      target: pickComponentSummary(tgt),
      diffReasons,
      changeSummary,
    });
  }

  return items.sort((a, b) => a.fullName.localeCompare(b.fullName));
}

/**
 * Computes a bounded line-level diff between two XML/source strings using LCS.
 */
export function computeLineDiff(sourceText = '', targetText = '') {
  const norm = (str) => String(str || '').replace(/\r\n/g, '\n');
  const srcLines = norm(sourceText).split('\n');
  const tgtLines = norm(targetText).split('\n');

  const truncated =
    srcLines.length > MAX_DIFF_LINES || tgtLines.length > MAX_DIFF_LINES;

  const a = srcLines.slice(0, MAX_DIFF_LINES);
  const b = tgtLines.slice(0, MAX_DIFF_LINES);

  const m = a.length;
  const n = b.length;

  // Classic DP LCS table (bounded at 600x600 max -> <= 360k cells, ~2ms in V8)
  const dp = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));

  for (let i = m - 1; i >= 0; i -= 1) {
    for (let j = n - 1; j >= 0; j -= 1) {
      if (a[i] === b[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
      }
    }
  }

  const lines = [];
  let i = 0;
  let j = 0;
  let addedLines = 0;
  let removedLines = 0;
  let unchangedLines = 0;

  while (i < m && j < n) {
    if (a[i] === b[j]) {
      lines.push({
        type: 'context',
        sourceLine: i + 1,
        targetLine: j + 1,
        text: a[i],
      });
      unchangedLines += 1;
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      lines.push({
        type: 'add',
        sourceLine: i + 1,
        targetLine: null,
        text: a[i],
      });
      addedLines += 1;
      i += 1;
    } else {
      lines.push({
        type: 'remove',
        sourceLine: null,
        targetLine: j + 1,
        text: b[j],
      });
      removedLines += 1;
      j += 1;
    }
  }

  while (i < m) {
    lines.push({
      type: 'add',
      sourceLine: i + 1,
      targetLine: null,
      text: a[i],
    });
    addedLines += 1;
    i += 1;
  }

  while (j < n) {
    lines.push({
      type: 'remove',
      sourceLine: null,
      targetLine: j + 1,
      text: b[j],
    });
    removedLines += 1;
    j += 1;
  }

  return {
    identical: addedLines === 0 && removedLines === 0 && !truncated,
    truncated,
    stats: {
      addedLines,
      removedLines,
      unchangedLines,
      sourceTotalLines: srcLines.length,
      targetTotalLines: tgtLines.length,
    },
    lines,
  };
}
