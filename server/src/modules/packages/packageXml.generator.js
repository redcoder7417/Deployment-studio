import env from '../../config/env.js';
import { escapeXml } from '../../integrations/salesforce/salesforceXml.service.js';

/**
 * Generates a valid Salesforce Metadata API package.xml manifest
 * with deterministic grouping and alphabetical sorting.
 */
export function generatePackageXml({ components = [], apiVersion = env.sfApiVersion }) {
  const grouped = new Map();

  for (const item of components) {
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
