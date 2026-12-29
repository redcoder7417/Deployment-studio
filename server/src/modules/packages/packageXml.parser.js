import { XMLParser } from 'fast-xml-parser';
import { toArray } from '../../integrations/salesforce/salesforceXml.service.js';
import { AppError } from '../../utils/AppError.js';
import {
  validateApiVersion,
  validatePackageComponents,
} from './package.validator.js';

const packageXmlParser = new XMLParser({
  ignoreAttributes: false,
  removeNSPrefix: true,
  parseTagValue: false,
  trimValues: true,
  processEntities: false,
});

/**
 * Parses and structurally validates a Salesforce package.xml string.
 */
export function parsePackageXml(xmlContent) {
  if (!xmlContent || typeof xmlContent !== 'string' || !xmlContent.trim()) {
    throw new AppError(
      'package.xml content is required.',
      400,
      'INVALID_PACKAGE_XML'
    );
  }

  let parsed;
  try {
    parsed = packageXmlParser.parse(xmlContent);
  } catch {
    throw new AppError(
      'Malformed XML syntax in package.xml.',
      400,
      'INVALID_PACKAGE_XML'
    );
  }

  const pkg = parsed?.Package;
  if (!pkg || typeof pkg !== 'object') {
    throw new AppError(
      'Missing root <Package> element in package.xml.',
      400,
      'INVALID_PACKAGE_XML'
    );
  }

  const apiVersion = validateApiVersion(pkg.version);
  const typeBlocks = toArray(pkg.types);

  if (typeBlocks.length === 0) {
    throw new AppError(
      'package.xml must contain at least one <types> block.',
      400,
      'EMPTY_PACKAGE'
    );
  }

  const rawComponents = [];
  for (const block of typeBlocks) {
    const metadataType = block?.name;
    const members = toArray(block?.members);

    if (!metadataType || typeof metadataType !== 'string') {
      throw new AppError(
        'Each <types> block in package.xml must specify a <name>.',
        400,
        'INVALID_PACKAGE_XML'
      );
    }

    if (members.length === 0) {
      throw new AppError(
        `<types> block for "${metadataType}" has no <members>.`,
        400,
        'INVALID_PACKAGE_XML'
      );
    }

    for (const member of members) {
      if (String(member).trim() === '*') {
        throw new AppError(
          `Wildcard "*" member in "${metadataType}" is not supported for deterministic package imports; list explicit component names.`,
          400,
          'WILDCARD_NOT_SUPPORTED'
        );
      }
      rawComponents.push({
        metadataType: metadataType.trim(),
        fullName: String(member).trim(),
      });
    }
  }

  const { components, duplicatesRemoved } =
    validatePackageComponents(rawComponents);

  return {
    apiVersion,
    components,
    duplicatesRemoved,
  };
}
