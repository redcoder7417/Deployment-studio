import JSZip from 'jszip';

function escapeXml(val) {
  return String(val ?? '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function columnLetter(colIndexZeroBased) {
  let num = colIndexZeroBased + 1;
  let str = '';
  while (num > 0) {
    const rem = (num - 1) % 26;
    str = String.fromCharCode(65 + rem) + str;
    num = Math.floor((num - 1) / 26);
  }
  return str;
}

function sanitizeSheetName(raw, usedNames) {
  let clean = String(raw || 'Sheet')
    .replace(/[:\\/?*\[\]]/g, '_')
    .trim()
    .slice(0, 31);
  if (!clean) clean = 'Metadata';
  let candidate = clean;
  let counter = 2;
  while (usedNames.has(candidate.toLowerCase())) {
    const suffix = `_${counter}`;
    candidate = `${clean.slice(0, 31 - suffix.length)}${suffix}`;
    counter += 1;
  }
  usedNames.add(candidate.toLowerCase());
  return candidate;
}

function buildWorksheetXml(headers, rows) {
  const allRows = [headers, ...rows];
  const colWidths = headers.map((h, i) => {
    let maxLen = String(h || '').length;
    for (const r of rows.slice(0, 100)) {
      const len = String(r[i] ?? '').length;
      if (len > maxLen) maxLen = len;
    }
    return Math.min(Math.max(maxLen + 3, 12), 54);
  });

  const colsXml = colWidths
    .map(
      (w, idx) =>
        `<col min="${idx + 1}" max="${idx + 1}" width="${w}" customWidth="1"/>`
    )
    .join('');

  const rowsXml = allRows
    .map((cells, rowIdx) => {
      const rowNum = rowIdx + 1;
      const styleId = rowIdx === 0 ? '1' : '0';
      const cellsXml = cells
        .map((value, colIdx) => {
          const ref = `${columnLetter(colIdx)}${rowNum}`;
          if (typeof value === 'number' && Number.isFinite(value)) {
            return `<c r="${ref}" s="${styleId}"><v>${value}</v></c>`;
          }
          return `<c r="${ref}" t="inlineStr" s="${styleId}"><is><t xml:space="preserve">${escapeXml(
            value
          )}</t></is></c>`;
        })
        .join('');
      return `<row r="${rowNum}">${cellsXml}</row>`;
    })
    .join('');

  return [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">',
    `<cols>${colsXml}</cols>`,
    `<sheetData>${rowsXml}</sheetData>`,
    '</worksheet>',
  ].join('');
}

const STYLES_XML = [
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
  '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">',
  '<fonts count="2">',
  '<font><sz val="10"/><name val="Calibri"/></font>',
  '<font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>',
  '</fonts>',
  '<fills count="3">',
  '<fill><patternFill patternType="none"/></fill>',
  '<fill><patternFill patternType="gray125"/></fill>',
  '<fill><patternFill patternType="solid"><fgColor rgb="FF172B4D"/></patternFill></fill>',
  '</fills>',
  '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>',
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>',
  '<cellXfs count="2">',
  '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>',
  '<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>',
  '</cellXfs>',
  '</styleSheet>',
].join('');

/**
 * Generates a genuine multi-worksheet OpenXML .xlsx workbook buffer
 * containing Summary, Component Results, and per-Metadata-Type sheets
 * reflecting actual Salesforce deployment/validation results.
 */
export async function generateDeploymentWorkbookBuffer(jobs = []) {
  const usedNames = new Set();
  const sheets = [];

  // 1. Summary Worksheet
  const summaryHeaders = [
    'Job ID',
    'Salesforce Async ID',
    'Deployment Name',
    'Package Name',
    'Operation',
    'Source Org',
    'Target Org',
    'Components',
    'Deployed',
    'Errors',
    'Deployment Status',
    'Validation Status',
    'Test Level',
    'Initiated By',
    'Started At',
    'Completed At',
    'Error Summary',
  ];

  const summaryRows = jobs.map((j) => [
    j.jobId,
    j.sfAsyncId || '',
    j.deploymentName,
    j.packageName || 'Ad-hoc',
    j.checkOnly ? 'Check-Only Validation' : 'Deployment',
    j.sourceOrg?.name || '',
    j.targetOrg?.name || '',
    Number(j.componentCount || 0),
    Number(j.componentsDeployed || 0),
    Number(j.componentsErrors || 0),
    j.deploymentStatus || j.status,
    j.validationStatus || '',
    j.testLevel || '',
    j.initiatedBy || '',
    j.startedAt || '',
    j.completedAt || '',
    j.errorMessage || '',
  ]);

  sheets.push({
    name: sanitizeSheetName('Summary', usedNames),
    xml: buildWorksheetXml(summaryHeaders, summaryRows),
  });

  // 2. Collect component-level results across jobs & group by metadataType
  const componentHeaders = [
    'Job ID',
    'Salesforce Async ID',
    'Deployment Name',
    'Source Org',
    'Target Org',
    'Metadata Type',
    'Component API Name',
    'File Name',
    'Outcome',
    'Validation Status',
    'Deployment Status',
    'Remarks / Error',
    'Deployment Date',
  ];

  const allComponentRows = [];
  const rowsByMetadataType = new Map();

  for (const j of jobs) {
    const successes = j.details?.componentSuccesses || [];
    const failures = j.details?.componentFailures || [];
    const seenKeys = new Set();

    const addComponentRow = (type, fullName, fileName, outcome, remarks) => {
      const cleanType = type || 'Metadata';
      const cleanName = fullName || fileName || 'Unknown';
      const row = [
        j.jobId,
        j.sfAsyncId || '',
        j.deploymentName,
        j.sourceOrg?.name || '',
        j.targetOrg?.name || '',
        cleanType,
        cleanName,
        fileName || '',
        outcome,
        j.validationStatus || '',
        j.deploymentStatus || j.status,
        remarks || '',
        j.completedAt || j.startedAt || '',
      ];
      allComponentRows.push(row);
      if (!rowsByMetadataType.has(cleanType)) {
        rowsByMetadataType.set(cleanType, []);
      }
      rowsByMetadataType.get(cleanType).push(row);
    };

    for (const f of failures) {
      const key = `${f.componentType || ''}::${f.fullName || f.fileName || ''}`;
      seenKeys.add(key);
      addComponentRow(
        f.componentType,
        f.fullName,
        f.fileName,
        f.problemType || 'Failed',
        f.problem || ''
      );
    }

    for (const s of successes) {
      if (s.fullName === 'package.xml') continue;
      const key = `${s.componentType || ''}::${s.fullName || s.fileName || ''}`;
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);
      addComponentRow(
        s.componentType,
        s.fullName,
        s.fileName,
        s.created ? 'Created' : s.changed ? 'Updated' : s.deleted ? 'Deleted' : 'Processed',
        ''
      );
    }

    // Fallback to declared package components if job hasn't completed yet
    if (failures.length === 0 && successes.length === 0) {
      for (const comp of j.components || []) {
        addComponentRow(
          comp.metadataType,
          comp.fullName,
          '',
          j.status || 'Queued',
          j.errorMessage || ''
        );
      }
    }
  }

  sheets.push({
    name: sanitizeSheetName('Component Results', usedNames),
    xml: buildWorksheetXml(componentHeaders, allComponentRows),
  });

  for (const [metadataType, typeRows] of Array.from(rowsByMetadataType.entries()).sort((a, b) =>
    a[0].localeCompare(b[0])
  )) {
    sheets.push({
      name: sanitizeSheetName(metadataType, usedNames),
      xml: buildWorksheetXml(componentHeaders, typeRows),
    });
  }

  // Package into OpenXML ZIP archive
  const zip = new JSZip();

  const contentTypesOverrides = sheets
    .map(
      (_s, idx) =>
        `<Override PartName="/xl/worksheets/sheet${idx + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`
    )
    .join('');

  zip.file(
    '[Content_Types].xml',
    [
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">',
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>',
      '<Default Extension="xml" ContentType="application/xml"/>',
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>',
      '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>',
      contentTypesOverrides,
      '</Types>',
    ].join('')
  );

  zip.file(
    '_rels/.rels',
    [
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">',
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>',
      '</Relationships>',
    ].join('')
  );

  const sheetDefs = sheets
    .map(
      (s, idx) =>
        `<sheet name="${escapeXml(s.name)}" sheetId="${idx + 1}" r:id="rId${idx + 1}"/>`
    )
    .join('');

  zip.file(
    'xl/workbook.xml',
    [
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
      '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">',
      `<sheets>${sheetDefs}</sheets>`,
      '</workbook>',
    ].join('')
  );

  const sheetRels = sheets
    .map(
      (_s, idx) =>
        `<Relationship Id="rId${idx + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${idx + 1}.xml"/>`
    )
    .join('');

  zip.file(
    'xl/_rels/workbook.xml.rels',
    [
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">',
      sheetRels,
      `<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`,
      '</Relationships>',
    ].join('')
  );

  zip.file('xl/styles.xml', STYLES_XML);

  sheets.forEach((s, idx) => {
    zip.file(`xl/worksheets/sheet${idx + 1}.xml`, s.xml);
  });

  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}
