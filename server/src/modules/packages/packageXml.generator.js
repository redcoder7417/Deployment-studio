import JSZip from 'jszip';
import env from '../../config/env.js';
import { escapeXml } from '../../integrations/salesforce/salesforceXml.service.js';

function buildTypeBlocks(components = []) {
  const grouped = new Map();

  for (const item of components) {
    if (!item?.metadataType || !item?.fullName) continue;
    if (!grouped.has(item.metadataType)) {
      grouped.set(item.metadataType, []);
    }
    grouped.get(item.metadataType).push(item.fullName);
  }

  const sortedTypes = Array.from(grouped.keys()).sort((a, b) =>
    a.localeCompare(b)
  );

  const typesSummary = [];
  const typeBlocks = [];

  for (const metadataType of sortedTypes) {
    const members = Array.from(new Set(grouped.get(metadataType))).sort((a, b) =>
      a.localeCompare(b)
    );

    typesSummary.push({
      metadataType,
      count: members.length,
    });

    const memberLines = members
      .map((name) => `        <members>${escapeXml(name)}</members>`)
      .join('\n');

    typeBlocks.push(
      [
        '    <types>',
        memberLines,
        `        <name>${escapeXml(metadataType)}</name>`,
        '    </types>',
      ].join('\n')
    );
  }

  return { typesSummary, typeBlocks };
}

/**
 * Generates a valid Salesforce Metadata API package.xml manifest
 * with deterministic grouping and alphabetical sorting.
 */
export function generatePackageXml({ components = [], apiVersion = env.sfApiVersion }) {
  const { typesSummary, typeBlocks } = buildTypeBlocks(components);

  const packageXml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<Package xmlns="http://soap.sforce.com/2006/04/metadata">',
    ...typeBlocks,
    `    <version>${escapeXml(apiVersion)}</version>`,
    '</Package>',
  ].join('\n');

  return {
    packageXml,
    typesSummary,
  };
}

/**
 * Phase 4.3: Generates destructiveChanges.xml / destructiveChangesPost.xml for Metadata API deletions.
 */
export function generateDestructiveChangesXml({ components = [] }) {
  const { typesSummary, typeBlocks } = buildTypeBlocks(components);
  const destructiveChangesXml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<Package xmlns="http://soap.sforce.com/2006/04/metadata">',
    ...typeBlocks,
    '</Package>',
  ].join('\n');

  return {
    destructiveChangesXml,
    typesSummary,
  };
}

export async function buildDestructiveChangesZipBase64({
  components = [],
  apiVersion = env.sfApiVersion,
  placement = 'pre',
} = {}) {
  const emptyManifest = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<Package xmlns="http://soap.sforce.com/2006/04/metadata">',
    `    <version>${escapeXml(apiVersion)}</version>`,
    '</Package>',
  ].join('\n');

  const { destructiveChangesXml, typesSummary } = generateDestructiveChangesXml({
    components,
  });

  const destructiveFileName =
    placement === 'post' ? 'destructiveChangesPost.xml' : 'destructiveChanges.xml';

  const zip = new JSZip();
  zip.file('package.xml', emptyManifest);
  zip.file(destructiveFileName, destructiveChangesXml);
  const zipFileBase64 = await zip.generateAsync({ type: 'base64' });

  return {
    zipFileBase64,
    packageXml: emptyManifest,
    destructiveChangesXml,
    destructiveFileName,
    typesSummary,
  };
}
