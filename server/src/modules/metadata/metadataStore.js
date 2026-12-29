import crypto from 'node:crypto';
import { getDatabase } from '../../config/database.js';
import {
  computeXmlChecksum,
  deriveLogicalName,
} from './metadata.normalizer.js';

const inFlightInventories = new Map();

function mapInventoryRow(row, xmlChecksum = null) {
  return {
    id: row.id,
    name: row.name,
    fullName: row.full_name,
    logicalName: row.logical_name,
    type: row.metadata_type,
    metadataType: row.metadata_type,
    source: row.source,
    toolingId: row.tooling_id || null,
    salesforceId: row.salesforce_id || null,
    namespacePrefix: row.namespace_prefix || null,
    apiVersion:
      row.api_version !== null && row.api_version !== undefined
        ? Number(row.api_version)
        : null,
    lastModifiedDate: row.last_modified_date || null,
    lastModifiedBy: row.last_modified_by || null,
    createdDate: row.created_date || null,
    createdBy: row.created_by || null,
    manageableState: row.manageable_state || null,
    tableEnumOrId: row.table_enum_or_id || null,
    fileName: row.file_name || null,
    status: row.status || 'Available',
    inventoryState: row.inventory_state || 'Active',
    hasXml: Boolean(row.has_xml),
    xmlChecksum,
    firstSeenAt: row.first_seen_at,
    lastSeenAt: row.last_seen_at,
    deletedAt: row.deleted_at || null,
  };
}

function mapSyncHistoryRow(row) {
  let warnings = [];
  if (row.warnings_json) {
    try {
      warnings = JSON.parse(row.warnings_json);
    } catch {
      warnings = [];
    }
  }
  return {
    syncId: row.sync_id,
    organizationId: row.organization_id,
    metadataType: row.metadata_type,
    syncMode: row.sync_mode,
    source: row.source || null,
    status: row.status,
    totalActive: row.total_active,
    addedCount: row.added_count,
    updatedCount: row.updated_count,
    deletedCount: row.deleted_count,
    unchangedCount: row.unchanged_count,
    warnings,
    errorMessage: row.error_message || null,
    startedAt: row.started_at,
    completedAt: row.completed_at || null,
  };
}

export async function getCachedMetadataTypes(orgId) {
  const db = getDatabase();
  const row = db
    .prepare(
      'SELECT retrieved_at, types_json FROM metadata_type_discovery WHERE organization_id = ?'
    )
    .get(orgId);

  if (!row) return null;

  try {
    const parsed = JSON.parse(row.types_json);
    if (Array.isArray(parsed)) {
      // Legacy v1 cache format without catalogVersion
      return {
        retrievedAt: row.retrieved_at,
        catalogVersion: null,
        types: parsed,
      };
    }
    return {
      retrievedAt: row.retrieved_at,
      catalogVersion: parsed?.catalogVersion || null,
      types: Array.isArray(parsed?.types) ? parsed.types : [],
    };
  } catch {
    return null;
  }
}

export async function saveCachedMetadataTypes(orgId, payload) {
  const db = getDatabase();
  db.prepare(
    `INSERT INTO metadata_type_discovery (organization_id, retrieved_at, types_json)
     VALUES (?, ?, ?)
     ON CONFLICT(organization_id) DO UPDATE SET
       retrieved_at = excluded.retrieved_at,
       types_json = excluded.types_json`
  ).run(
    orgId,
    payload.retrievedAt,
    JSON.stringify({
      catalogVersion: payload.catalogVersion || null,
      types: payload.types || [],
    })
  );
}

export async function getLastSuccessfulSync(orgId, metadataType) {
  const db = getDatabase();
  const row = db
    .prepare(
      `SELECT * FROM metadata_sync_history
       WHERE organization_id = ? AND metadata_type = ? AND status != 'Failed'
       ORDER BY completed_at DESC
       LIMIT 1`
    )
    .get(orgId, metadataType);

  return row ? mapSyncHistoryRow(row) : null;
}

export async function getCachedInventory(
  orgId,
  metadataType,
  { includeDeleted = false, objectName = null } = {}
) {
  const db = getDatabase();
  const historyKey = objectName ? `${metadataType}::${objectName}` : metadataType;
  const lastSync = await getLastSuccessfulSync(orgId, historyKey);
  if (!lastSync) return null;

  const stateClause = includeDeleted ? '' : "AND i.inventory_state = 'Active'";
  const objectClause = objectName ? 'AND LOWER(i.table_enum_or_id) = LOWER(?)' : '';
  const queryParams = objectName
    ? [orgId, metadataType, objectName]
    : [orgId, metadataType];

  const rows = db
    .prepare(
      `SELECT i.*, x.xml_sha256
       FROM metadata_inventory i
       LEFT JOIN metadata_xml_cache x ON x.id = i.id
       WHERE i.organization_id = ? AND i.metadata_type = ? ${objectClause} ${stateClause}
       ORDER BY i.full_name ASC`
    )
    .all(...queryParams);

  const components = rows.map((row) =>
    mapInventoryRow(row, row.xml_sha256 || null)
  );
  const activeCount = components.filter(
    (c) => c.inventoryState === 'Active'
  ).length;
  const deletedCount = components.filter(
    (c) => c.inventoryState === 'Deleted'
  ).length;

  return {
    organizationId: orgId,
    metadataType,
    objectName: objectName || null,
    source: lastSync.source || 'Metadata API',
    count: activeCount,
    deletedCount,
    retrievedAt: lastSync.completedAt || lastSync.startedAt,
    syncId: lastSync.syncId,
    syncMode: lastSync.syncMode,
    warnings: lastSync.warnings || [],
    components,
  };
}

function hasComponentChanged(existingRow, incoming) {
  return (
    (existingRow.last_modified_date || null) !==
      (incoming.lastModifiedDate || null) ||
    (existingRow.salesforce_id || null) !== (incoming.salesforceId || null) ||
    (existingRow.tooling_id || null) !== (incoming.toolingId || null) ||
    (existingRow.status || 'Available') !== (incoming.status || 'Available') ||
    (existingRow.api_version ?? null) !== (incoming.apiVersion ?? null) ||
    (existingRow.source || 'Metadata API') !==
      (incoming.source || 'Metadata API')
  );
}

/**
 * Atomically reconciles a live Metadata API inventory snapshot against stored rows,
 * recording added, updated, deleted, and unchanged counts in metadata_sync_history.
 */
export async function upsertInventorySnapshot(
  orgId,
  metadataType,
  {
    components = [],
    syncMode = 'full',
    source = 'Metadata API',
    warnings = [],
    startedAt = new Date().toISOString(),
    retrievedAt = new Date().toISOString(),
    objectName = null,
  }
) {
  const db = getDatabase();
  const syncId = `sync-${crypto.randomUUID()}`;
  const historyKey = objectName ? `${metadataType}::${objectName}` : metadataType;

  const existingRows = objectName
    ? db
        .prepare(
          'SELECT * FROM metadata_inventory WHERE organization_id = ? AND metadata_type = ? AND LOWER(table_enum_or_id) = LOWER(?)'
        )
        .all(orgId, metadataType, objectName)
    : db
        .prepare(
          'SELECT * FROM metadata_inventory WHERE organization_id = ? AND metadata_type = ?'
        )
        .all(orgId, metadataType);

  const existingById = new Map(existingRows.map((r) => [r.id, r]));
  const incomingIds = new Set(components.map((c) => c.id));

  let addedCount = 0;
  let updatedCount = 0;
  let unchangedCount = 0;
  let deletedCount = 0;

  const upsertStmt = db.prepare(`
    INSERT INTO metadata_inventory (
      id, organization_id, metadata_type, full_name, logical_name, name, source,
      tooling_id, salesforce_id, namespace_prefix, api_version,
      last_modified_date, last_modified_by, created_date, created_by, manageable_state, table_enum_or_id,
      file_name, status, inventory_state, has_xml, first_seen_at, last_seen_at, deleted_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Active', ?, ?, ?, NULL)
    ON CONFLICT(id) DO UPDATE SET
      logical_name = excluded.logical_name,
      name = excluded.name,
      source = excluded.source,
      tooling_id = excluded.tooling_id,
      salesforce_id = excluded.salesforce_id,
      namespace_prefix = excluded.namespace_prefix,
      api_version = excluded.api_version,
      last_modified_date = excluded.last_modified_date,
      last_modified_by = excluded.last_modified_by,
      created_date = COALESCE(excluded.created_date, metadata_inventory.created_date),
      created_by = COALESCE(excluded.created_by, metadata_inventory.created_by),
      manageable_state = excluded.manageable_state,
      table_enum_or_id = excluded.table_enum_or_id,
      file_name = excluded.file_name,
      status = excluded.status,
      inventory_state = 'Active',
      has_xml = CASE WHEN metadata_inventory.has_xml = 1 OR excluded.has_xml = 1 THEN 1 ELSE 0 END,
      last_seen_at = excluded.last_seen_at,
      deleted_at = NULL
  `);

  const markDeletedStmt = db.prepare(`
    UPDATE metadata_inventory
    SET inventory_state = 'Deleted', deleted_at = ?
    WHERE id = ?
  `);

  const insertHistoryStmt = db.prepare(`
    INSERT INTO metadata_sync_history (
      sync_id, organization_id, metadata_type, sync_mode, source, status,
      total_active, added_count, updated_count, deleted_count, unchanged_count,
      warnings_json, error_message, started_at, completed_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)
  `);

  db.exec('BEGIN');
  try {
    for (const comp of components) {
      const prev = existingById.get(comp.id);
      if (!prev || prev.inventory_state === 'Deleted') {
        addedCount += 1;
      } else if (hasComponentChanged(prev, comp)) {
        updatedCount += 1;
      } else {
        unchangedCount += 1;
      }

      const firstSeen = prev?.first_seen_at || retrievedAt;
      upsertStmt.run(
        comp.id,
        orgId,
        metadataType,
        comp.fullName,
        comp.logicalName || deriveLogicalName(metadataType, comp.fullName),
        comp.name,
        comp.source || source,
        comp.toolingId || null,
        comp.salesforceId || null,
        comp.namespacePrefix || null,
        comp.apiVersion ?? null,
        comp.lastModifiedDate || null,
        comp.lastModifiedBy || null,
        comp.createdDate || null,
        comp.createdBy || null,
        comp.manageableState || null,
        comp.tableEnumOrId || null,
        comp.fileName || null,
        comp.status || 'Available',
        comp.hasXml ? 1 : 0,
        firstSeen,
        retrievedAt
      );
    }

    // Mark previously Active components that disappeared from Salesforce as Deleted
    for (const prev of existingRows) {
      if (prev.inventory_state === 'Active' && !incomingIds.has(prev.id)) {
        deletedCount += 1;
        markDeletedStmt.run(retrievedAt, prev.id);
      }
    }

    const historyStatus =
      warnings.length > 0 ? 'Completed with Warnings' : 'Succeeded';

    insertHistoryStmt.run(
      syncId,
      orgId,
      historyKey,
      syncMode,
      source,
      historyStatus,
      components.length,
      addedCount,
      updatedCount,
      deletedCount,
      unchangedCount,
      JSON.stringify(warnings),
      startedAt,
      retrievedAt
    );

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  return {
    syncId,
    syncMode,
    addedCount,
    updatedCount,
    deletedCount,
    unchangedCount,
    totalActive: components.length,
  };
}

export async function saveCachedInventory(orgId, metadataType, payload) {
  return upsertInventorySnapshot(orgId, metadataType, {
    components: payload.components || [],
    syncMode: payload.syncMode || 'full',
    source: payload.source || 'Metadata API',
    warnings: payload.warnings || [],
    retrievedAt: payload.retrievedAt || new Date().toISOString(),
  });
}

export async function recordFailedSync(
  orgId,
  metadataType,
  {
    syncMode = 'full',
    errorMessage,
    startedAt = new Date().toISOString(),
    objectName = null,
  }
) {
  const db = getDatabase();
  const syncId = `sync-${crypto.randomUUID()}`;
  const completedAt = new Date().toISOString();
  const historyKey = objectName ? `${metadataType}::${objectName}` : metadataType;

  db.prepare(
    `INSERT INTO metadata_sync_history (
      sync_id, organization_id, metadata_type, sync_mode, source, status,
      total_active, added_count, updated_count, deleted_count, unchanged_count,
      warnings_json, error_message, started_at, completed_at
    ) VALUES (?, ?, ?, ?, NULL, 'Failed', 0, 0, 0, 0, 0, '[]', ?, ?, ?)`
  ).run(syncId, orgId, historyKey, syncMode, errorMessage, startedAt, completedAt);

  return syncId;
}

export async function getSyncHistory(
  orgId,
  { metadataType = null, limit = 25 } = {}
) {
  const db = getDatabase();
  const safeLimit = Math.min(Math.max(Number(limit) || 25, 1), 100);

  const rows = metadataType
    ? db
        .prepare(
          `SELECT * FROM metadata_sync_history
           WHERE organization_id = ? AND metadata_type = ?
           ORDER BY started_at DESC
           LIMIT ?`
        )
        .all(orgId, metadataType, safeLimit)
    : db
        .prepare(
          `SELECT * FROM metadata_sync_history
           WHERE organization_id = ?
           ORDER BY started_at DESC
           LIMIT ?`
        )
        .all(orgId, safeLimit);

  return rows.map(mapSyncHistoryRow);
}

/**
 * Looks up a component in stored org inventory using exact match,
 * case-insensitive fallback, or logicalName match (for versioned Flows).
 */
export async function findInventoryComponentMatches(
  orgId,
  metadataType,
  fullName
) {
  const db = getDatabase();
  const logicalName = deriveLogicalName(metadataType, fullName);

  const rows = db
    .prepare(
      `SELECT i.*, x.xml_sha256
       FROM metadata_inventory i
       LEFT JOIN metadata_xml_cache x ON x.id = i.id
       WHERE i.organization_id = ?
         AND i.metadata_type = ?
         AND (
           LOWER(i.full_name) = LOWER(?)
           OR LOWER(i.logical_name) = LOWER(?)
         )
       ORDER BY i.inventory_state ASC, i.last_seen_at DESC`
    )
    .all(orgId, metadataType, fullName, logicalName);

  const mapped = rows.map((r) => mapInventoryRow(r, r.xml_sha256 || null));

  const exactActive = mapped.find(
    (c) => c.fullName === fullName && c.inventoryState === 'Active'
  );
  const exactDeleted = mapped.find(
    (c) => c.fullName === fullName && c.inventoryState === 'Deleted'
  );
  const caseInsensitiveActive = mapped.find(
    (c) =>
      c.fullName.toLowerCase() === fullName.toLowerCase() &&
      c.inventoryState === 'Active'
  );
  const logicalActive = mapped.find(
    (c) =>
      c.logicalName.toLowerCase() === logicalName.toLowerCase() &&
      c.inventoryState === 'Active'
  );

  return {
    exactActive: exactActive || null,
    exactDeleted: exactDeleted || null,
    caseInsensitiveActive: caseInsensitiveActive || null,
    logicalActive: logicalActive || null,
  };
}

export async function getComponentXmlCache(orgId, metadataType, fullName) {
  const db = getDatabase();
  const id = `${orgId}::${metadataType}::${fullName}`;
  const row = db
    .prepare('SELECT * FROM metadata_xml_cache WHERE id = ?')
    .get(id);

  if (!row) return null;

  let files = [];
  if (row.files_json) {
    try {
      files = JSON.parse(row.files_json);
    } catch {
      files = [];
    }
  }

  return {
    retrievedAt: row.retrieved_at,
    primaryFileName: row.primary_file_name,
    xml: row.xml_content,
    metaXml: row.meta_xml_content || null,
    xmlChecksum: row.xml_sha256 || null,
    files,
  };
}

export async function getXmlKeysForOrgType(orgId, metadataType) {
  const db = getDatabase();
  const rows = db
    .prepare(
      'SELECT id FROM metadata_xml_cache WHERE organization_id = ? AND metadata_type = ?'
    )
    .all(orgId, metadataType);

  return new Set(rows.map((r) => r.id));
}

export async function saveComponentXmlEntries(orgId, metadataType, entries) {
  if (!entries || entries.length === 0) return;

  const db = getDatabase();
  const upsertXmlStmt = db.prepare(`
    INSERT INTO metadata_xml_cache (
      id, organization_id, metadata_type, full_name,
      primary_file_name, xml_content, meta_xml_content, xml_sha256, files_json, retrieved_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      primary_file_name = excluded.primary_file_name,
      xml_content = excluded.xml_content,
      meta_xml_content = excluded.meta_xml_content,
      xml_sha256 = excluded.xml_sha256,
      files_json = excluded.files_json,
      retrieved_at = excluded.retrieved_at
  `);

  const markHasXmlStmt = db.prepare(
    'UPDATE metadata_inventory SET has_xml = 1 WHERE id = ?'
  );

  db.exec('BEGIN');
  try {
    for (const entry of entries) {
      const id = `${orgId}::${metadataType}::${entry.fullName}`;
      const sha = computeXmlChecksum(entry.xml, entry.metaXml);
      upsertXmlStmt.run(
        id,
        orgId,
        metadataType,
        entry.fullName,
        entry.primaryFileName || null,
        entry.xml || null,
        entry.metaXml || null,
        sha,
        JSON.stringify(entry.files || []),
        entry.retrievedAt
      );
      markHasXmlStmt.run(id);
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

/**
 * Deduplicates simultaneous identical inventory requests for the same org + type.
 */
export function runWithInventoryDedup(orgId, metadataType, taskFn) {
  const key = `${orgId}::${metadataType}`;
  if (inFlightInventories.has(key)) {
    return inFlightInventories.get(key);
  }

  const promise = Promise.resolve()
    .then(taskFn)
    .finally(() => {
      inFlightInventories.delete(key);
    });

  inFlightInventories.set(key, promise);
  return promise;
}
