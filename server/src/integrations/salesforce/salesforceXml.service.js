import path from 'node:path';
import { XMLParser } from 'fast-xml-parser';
import JSZip from 'jszip';
import env from '../../config/env.js';
import { AppError } from '../../utils/AppError.js';

const HARD_MAX_ZIP_FILES = 10000;
const HARD_MAX_ZIP_BYTES = 200 * 1024 * 1024; // 200 MB safety ceiling

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  removeNSPrefix: true,
  parseTagValue: false,
  trimValues: true,
  processEntities: false,
});

/**
 * Escapes XML special characters to prevent malformed SOAP or XML injection.
 */
export function escapeXml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Wraps a Metadata API body element in a SOAP 1.1 Envelope with SessionHeader.
 */
function buildMetadataSoapEnvelope(sessionId, bodyXml) {
  if (!sessionId) {
    throw new AppError('Missing Salesforce session token.', 401, 'INVALID_SF_TOKEN');
  }

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:met="http://soap.sforce.com/2006/04/metadata">',
    '  <soapenv:Header>',
    '    <met:SessionHeader>',
    `      <met:sessionId>${escapeXml(sessionId)}</met:sessionId>`,
    '    </met:SessionHeader>',
    '  </soapenv:Header>',
    '  <soapenv:Body>',
    bodyXml,
    '  </soapenv:Body>',
    '</soapenv:Envelope>',
  ].join('\n');
}

export function buildDescribeMetadataSoap(sessionId, apiVersion) {
  const body = `    <met:describeMetadata>\n      <met:asOfVersion>${escapeXml(apiVersion)}</met:asOfVersion>\n    </met:describeMetadata>`;
  return buildMetadataSoapEnvelope(sessionId, body);
}

export function buildListMetadataSoap(sessionId, queries, apiVersion) {
  const queriesXml = queries
    .map((q) => {
      const folderLine = q.folder
        ? `\n        <met:folder>${escapeXml(q.folder)}</met:folder>`
        : '';
      return `      <met:queries>\n        <met:type>${escapeXml(q.type)}</met:type>${folderLine}\n      </met:queries>`;
    })
    .join('\n');

  const body = [
    '    <met:listMetadata>',
    queriesXml,
    `      <met:asOfVersion>${escapeXml(apiVersion)}</met:asOfVersion>`,
    '    </met:listMetadata>',
  ].join('\n');

  return buildMetadataSoapEnvelope(sessionId, body);
}

export function buildRetrieveSoap(sessionId, apiVersion, metadataType, fullNames) {
  const membersXml = fullNames
    .map((name) => `            <met:members>${escapeXml(name)}</met:members>`)
    .join('\n');

  const body = [
    '    <met:retrieve>',
    '      <met:retrieveRequest>',
    `        <met:apiVersion>${escapeXml(apiVersion)}</met:apiVersion>`,
    '        <met:singlePackage>true</met:singlePackage>',
    '        <met:unpackaged>',
    '          <met:types>',
    membersXml,
    `            <met:name>${escapeXml(metadataType)}</met:name>`,
    '          </met:types>',
    `          <met:version>${escapeXml(apiVersion)}</met:version>`,
    '        </met:unpackaged>',
    '      </met:retrieveRequest>',
    '    </met:retrieve>',
  ].join('\n');

  return buildMetadataSoapEnvelope(sessionId, body);
}

export function buildCheckRetrieveStatusSoap(
  sessionId,
  asyncProcessId,
  includeZip = true
) {
  const body = [
    '    <met:checkRetrieveStatus>',
    `      <met:asyncProcessId>${escapeXml(asyncProcessId)}</met:asyncProcessId>`,
    `      <met:includeZip>${includeZip ? 'true' : 'false'}</met:includeZip>`,
    '    </met:checkRetrieveStatus>',
  ].join('\n');

  return buildMetadataSoapEnvelope(sessionId, body);
}

/**
 * Builds a multi-type retrieve() SOAP envelope for assembling a deployable ZIP package.
 */
export function buildRetrieveManifestSoap(sessionId, apiVersion, components = []) {
  const grouped = new Map();
  for (const comp of components) {
    if (!comp?.metadataType || !comp?.fullName) continue;
    if (!grouped.has(comp.metadataType)) grouped.set(comp.metadataType, []);
    grouped.get(comp.metadataType).push(comp.fullName);
  }

  const typesXml = Array.from(grouped.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([metadataType, names]) => {
      const members = Array.from(new Set(names))
        .sort()
        .map((n) => `            <met:members>${escapeXml(n)}</met:members>`)
        .join('\n');
      return [
        '          <met:types>',
        members,
        `            <met:name>${escapeXml(metadataType)}</met:name>`,
        '          </met:types>',
      ].join('\n');
    })
    .join('\n');

  const body = [
    '    <met:retrieve>',
    '      <met:retrieveRequest>',
    `        <met:apiVersion>${escapeXml(apiVersion)}</met:apiVersion>`,
    '        <met:singlePackage>true</met:singlePackage>',
    '        <met:unpackaged>',
    typesXml,
    `          <met:version>${escapeXml(apiVersion)}</met:version>`,
    '        </met:unpackaged>',
    '      </met:retrieveRequest>',
    '    </met:retrieve>',
  ].join('\n');

  return buildMetadataSoapEnvelope(sessionId, body);
}

/**
 * Builds a Metadata API deploy() SOAP envelope.
 * DeployOptions elements are ordered per Salesforce Metadata API WSDL.
 */
export function buildDeploySoap(
  sessionId,
  base64Zip,
  {
    checkOnly = true,
    rollbackOnError = true,
    singlePackage = true,
    ignoreWarnings = false,
    allowMissingFiles = false,
    autoUpdatePackage = false,
    purgeOnDelete = false,
    testLevel = 'NoTestRun',
    runTests = [],
  } = {}
) {
  const runTestsXml = Array.isArray(runTests)
    ? runTests
        .filter(Boolean)
        .map((t) => `        <met:runTests>${escapeXml(t)}</met:runTests>`)
        .join('\n')
    : '';

  const optionsLines = [
    `        <met:allowMissingFiles>${allowMissingFiles ? 'true' : 'false'}</met:allowMissingFiles>`,
    `        <met:autoUpdatePackage>${autoUpdatePackage ? 'true' : 'false'}</met:autoUpdatePackage>`,
    `        <met:checkOnly>${checkOnly ? 'true' : 'false'}</met:checkOnly>`,
    `        <met:ignoreWarnings>${ignoreWarnings ? 'true' : 'false'}</met:ignoreWarnings>`,
    '        <met:performRetrieve>false</met:performRetrieve>',
    `        <met:purgeOnDelete>${purgeOnDelete ? 'true' : 'false'}</met:purgeOnDelete>`,
    `        <met:rollbackOnError>${rollbackOnError ? 'true' : 'false'}</met:rollbackOnError>`,
    ...(runTestsXml ? [runTestsXml] : []),
    `        <met:singlePackage>${singlePackage ? 'true' : 'false'}</met:singlePackage>`,
    `        <met:testLevel>${escapeXml(testLevel)}</met:testLevel>`,
  ];

  const body = [
    '    <met:deploy>',
    `      <met:ZipFile>${base64Zip}</met:ZipFile>`,
    '      <met:DeployOptions>',
    ...optionsLines,
    '      </met:DeployOptions>',
    '    </met:deploy>',
  ].join('\n');

  return buildMetadataSoapEnvelope(sessionId, body);
}

export function buildCheckDeployStatusSoap(
  sessionId,
  asyncProcessId,
  includeDetails = true
) {
  const body = [
    '    <met:checkDeployStatus>',
    `      <met:asyncProcessId>${escapeXml(asyncProcessId)}</met:asyncProcessId>`,
    `      <met:includeDetails>${includeDetails ? 'true' : 'false'}</met:includeDetails>`,
    '    </met:checkDeployStatus>',
  ].join('\n');

  return buildMetadataSoapEnvelope(sessionId, body);
}

export function buildCancelDeploySoap(sessionId, asyncProcessId) {
  const body = [
    '    <met:cancelDeploy>',
    `      <met:String>${escapeXml(asyncProcessId)}</met:String>`,
    '    </met:cancelDeploy>',
  ].join('\n');

  return buildMetadataSoapEnvelope(sessionId, body);
}

export function buildDeployRecentValidationSoap(sessionId, validationId) {
  const body = [
    '    <met:deployRecentValidation>',
    `      <met:validationId>${escapeXml(validationId)}</met:validationId>`,
    '    </met:deployRecentValidation>',
  ].join('\n');

  return buildMetadataSoapEnvelope(sessionId, body);
}

export function toArray(value) {
  if (value === undefined || value === null || value === '') return [];
  return Array.isArray(value) ? value : [value];
}

function classifySoapFault(faultCode = '', faultString = '') {
  const upperCode = String(faultCode).toUpperCase();
  const upperMsg = String(faultString).toUpperCase();

  if (
    upperCode.includes('INVALID_SESSION_ID') ||
    upperMsg.includes('INVALID_SESSION_ID') ||
    upperMsg.includes('SESSION EXPIRED')
  ) {
    return new AppError(
      'Salesforce session expired or is invalid.',
      401,
      'INVALID_SF_TOKEN'
    );
  }

  if (
    upperCode.includes('INSUFFICIENT_ACCESS') ||
    upperMsg.includes('INSUFFICIENT_ACCESS') ||
    upperMsg.includes('API_DISABLED_FOR_ORG') ||
    upperMsg.includes('PERMISSION')
  ) {
    return new AppError(
      `Insufficient Salesforce permissions: ${faultString}`,
      403,
      'SF_INSUFFICIENT_PERMISSIONS'
    );
  }

  if (
    upperCode.includes('REQUEST_LIMIT_EXCEEDED') ||
    upperMsg.includes('REQUEST_LIMIT_EXCEEDED')
  ) {
    return new AppError(
      'Salesforce API request limit exceeded. Please try again later.',
      429,
      'SF_RATE_LIMIT'
    );
  }

  if (
    upperCode.includes('UNKNOWN_EXCEPTION') ||
    upperMsg.includes('UNKNOWN TYPE') ||
    upperMsg.includes('INVALID_TYPE')
  ) {
    return new AppError(
      `Unsupported or invalid Salesforce metadata type: ${faultString}`,
      400,
      'UNSUPPORTED_METADATA_TYPE'
    );
  }

  return new AppError(
    faultString || 'Salesforce Metadata API SOAP fault.',
    502,
    'SF_SOAP_FAULT'
  );
}

/**
 * Parses a Metadata API SOAP XML response, handles SOAP Faults safely,
 * and returns the inner response payload object.
 */
export function parseMetadataSoapResponse(xmlText, responseTagName) {
  if (!xmlText || typeof xmlText !== 'string') {
    throw new AppError(
      'Empty or invalid response from Salesforce Metadata API.',
      502,
      'SF_INVALID_RESPONSE'
    );
  }

  let parsed;
  try {
    parsed = xmlParser.parse(xmlText);
  } catch {
    throw new AppError(
      'Failed to parse Salesforce Metadata API XML response.',
      502,
      'SF_INVALID_XML'
    );
  }

  const envelope = parsed?.Envelope;
  const body = envelope?.Body;
  if (!body) {
    throw new AppError(
      'Malformed SOAP Envelope returned by Salesforce Metadata API.',
      502,
      'SF_INVALID_RESPONSE'
    );
  }

  if (body.Fault) {
    const faultCode = body.Fault.faultcode || '';
    const faultString = body.Fault.faultstring || 'Salesforce SOAP Fault';
    throw classifySoapFault(faultCode, faultString);
  }

  const responseNode = body[responseTagName];
  if (responseNode === undefined || responseNode === null) {
    throw new AppError(
      `Missing ${responseTagName} in Salesforce Metadata API response.`,
      502,
      'SF_INVALID_RESPONSE'
    );
  }

  // Self-closing tag (e.g. <listMetadataResponse/>) parses as empty string
  if (responseNode === '') {
    return null;
  }

  return responseNode.result ?? null;
}

/**
 * Validates that a ZIP entry path is strictly relative and free of traversal.
 */
function assertSafeZipEntryPath(entryName) {
  if (!entryName || typeof entryName !== 'string') {
    throw new AppError('Invalid ZIP entry filename.', 502, 'INVALID_ZIP_ARCHIVE');
  }
  if (entryName.includes('\0')) {
    throw new AppError(
      'Unsafe null byte detected in ZIP entry.',
      502,
      'INVALID_ZIP_ARCHIVE'
    );
  }
  if (entryName.startsWith('/') || entryName.startsWith('\\')) {
    throw new AppError(
      'Absolute path detected in ZIP archive.',
      502,
      'INVALID_ZIP_ARCHIVE'
    );
  }

  const normalized = path.posix.normalize(entryName.replace(/\\/g, '/'));
  if (
    entryName.split(/[\\/]/).includes('..') ||
    normalized === '..' ||
    normalized.startsWith('../') ||
    normalized.includes('/../') ||
    /^[a-zA-Z]:/.test(normalized)
  ) {
    throw new AppError(
      `Path traversal detected in ZIP archive entry: ${entryName}`,
      502,
      'INVALID_ZIP_ARCHIVE'
    );
  }

  return normalized;
}

/**
 * Safely extracts text files from a base64-encoded Salesforce Metadata retrieve ZIP.
 * Enforces configurable limits bounded by safe hard ceilings and blocks path traversal.
 */
export async function extractSafeZipArchive(
  base64Zip,
  {
    maxFiles = env.retrieveMaxZipFiles,
    maxUncompressedBytes = env.retrieveMaxZipBytes,
  } = {}
) {
  if (!base64Zip || typeof base64Zip !== 'string') {
    throw new AppError(
      'Salesforce retrieve response did not include a ZIP archive.',
      502,
      'INVALID_ZIP_ARCHIVE'
    );
  }

  const effectiveMaxFiles = Math.min(
    Math.max(Number(maxFiles) || env.retrieveMaxZipFiles || 2000, 1),
    HARD_MAX_ZIP_FILES
  );
  const effectiveMaxBytes = Math.min(
    Math.max(
      Number(maxUncompressedBytes) || env.retrieveMaxZipBytes || 75 * 1024 * 1024,
      1024
    ),
    HARD_MAX_ZIP_BYTES
  );

  let zip;
  try {
    const buffer = Buffer.from(base64Zip, 'base64');
    zip = await JSZip.loadAsync(buffer);
  } catch {
    throw new AppError(
      'Failed to read Salesforce metadata ZIP archive.',
      502,
      'INVALID_ZIP_ARCHIVE'
    );
  }

  const entries = Object.values(zip.files).filter((entry) => !entry.dir);
  if (entries.length > effectiveMaxFiles) {
    throw new AppError(
      `Retrieved archive exceeded maximum file limit (${effectiveMaxFiles}).`,
      502,
      'INVALID_ZIP_ARCHIVE'
    );
  }

  const files = [];
  let totalBytes = 0;

  for (const entry of entries) {
    const rawEntryName = entry.unsafeOriginalName || entry.name;
    const safePath = assertSafeZipEntryPath(rawEntryName);
    const contentBuffer = await entry.async('nodebuffer');
    totalBytes += contentBuffer.byteLength;

    if (totalBytes > effectiveMaxBytes) {
      throw new AppError(
        `Retrieved metadata archive exceeded maximum uncompressed size limit (${effectiveMaxBytes} bytes).`,
        502,
        'INVALID_ZIP_ARCHIVE'
      );
    }

    files.push({
      fileName: safePath,
      content: contentBuffer.toString('utf8'),
      sizeBytes: contentBuffer.byteLength,
    });
  }

  return { files, totalBytes };
}
