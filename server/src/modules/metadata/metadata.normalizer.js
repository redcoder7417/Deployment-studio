import crypto from 'node:crypto';

/**
 * Builds a deterministic identifier for a metadata component.
 */
export function buildStableComponentId(organizationId, metadataType, fullName) {
  return `${organizationId}::${metadataType}::${fullName}`;
}

/**
 * Derives a logical component name across versions (e.g., Flow "Lead_Routing-4" -> "Lead_Routing").
 */
export function deriveLogicalName(metadataType, fullName) {
  if (!fullName) return '';
  if (metadataType === 'Flow') {
    return String(fullName).replace(/-\d+$/, '');
  }
  return String(fullName);
}

/**
 * Computes a normalized SHA-256 checksum for retrieved XML/source content.
 */
export function computeXmlChecksum(xml, metaXml = null) {
  if (!xml && !metaXml) return null;
  const normalize = (str) =>
    String(str || '')
      .replace(/\r\n/g, '\n')
      .trimEnd();
  const combined = `${normalize(xml)}\n---META---\n${normalize(metaXml)}`;
  return crypto.createHash('sha256').update(combined, 'utf8').digest('hex');
}

/**
 * Normalizes a Salesforce Metadata API FileProperties entry and merges
 * optional Tooling API supplementary attributes without fabricating values.
 */
export function normalizeMetadataComponent({
  organizationId,
  metadataType,
  metadataItem,
  toolingRecord = null,
  hasXml = false,
  inventoryState = 'Active',
  firstSeenAt = null,
  lastSeenAt = null,
  deletedAt = null,
}) {
  const fullName = metadataItem.fullName;
  const source = toolingRecord
    ? 'Metadata API + Tooling API'
    : 'Metadata API';

  const apiVersionRaw = toolingRecord?.ApiVersion ?? null;
  const apiVersion =
    apiVersionRaw !== null && apiVersionRaw !== undefined
      ? Number(apiVersionRaw)
      : null;

  return {
    id: buildStableComponentId(organizationId, metadataType, fullName),
    name: toolingRecord?.Name || fullName,
    fullName,
    logicalName: deriveLogicalName(metadataType, fullName),
    type: metadataType,
    metadataType,
    source,
    toolingId: toolingRecord?.Id || null,
    salesforceId: metadataItem.id || null,
    namespacePrefix:
      metadataItem.namespacePrefix ?? toolingRecord?.NamespacePrefix ?? null,
    apiVersion: Number.isFinite(apiVersion) ? apiVersion : null,
    lastModifiedDate:
      metadataItem.lastModifiedDate ||
      toolingRecord?.LastModifiedDate ||
      null,
    lastModifiedBy: metadataItem.lastModifiedByName || null,
    createdDate:
      metadataItem.createdDate ||
      toolingRecord?.CreatedDate ||
      null,
    createdBy: metadataItem.createdByName || null,
    manageableState: metadataItem.manageableState || null,
    tableEnumOrId: toolingRecord?.TableEnumOrId || null,
    fileName: metadataItem.fileName || null,
    status: toolingRecord?.Status || 'Available',
    inventoryState,
    hasXml: Boolean(hasXml),
    firstSeenAt,
    lastSeenAt,
    deletedAt,
  };
}

export function normalizeMetadataInventory({
  organizationId,
  metadataType,
  metadataItems = [],
  toolingRecordsByFullName = {},
  xmlKeysSet = new Set(),
}) {
  return metadataItems
    .filter((item) => Boolean(item?.fullName))
    .map((item) => {
      const toolingRecord =
        toolingRecordsByFullName[item.fullName] || null;
      const stableId = buildStableComponentId(
        organizationId,
        metadataType,
        item.fullName
      );
      return normalizeMetadataComponent({
        organizationId,
        metadataType,
        metadataItem: item,
        toolingRecord,
        hasXml: xmlKeysSet.has(stableId),
      });
    })
    .sort((a, b) => a.fullName.localeCompare(b.fullName));
}
