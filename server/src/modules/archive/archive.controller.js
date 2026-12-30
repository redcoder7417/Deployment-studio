import fs from 'node:fs';
import {
  getArchiveDownloadInfo,
  inspectArchiveForRestore,
  listDeploymentArchives,
  prepareBackupArchiveBeforeReset,
  resetDeploymentHistory,
  restoreBackupFromArchive,
} from './archive.service.js';

export async function prepareBackupHandler(req, res, next) {
  try {
    const data = await prepareBackupArchiveBeforeReset(req.body || {});
    res.status(201).json({ success: true, data });
  } catch (error) {
    next(error);
  }
}

export async function listArchivesHandler(_req, res, next) {
  try {
    const data = await listDeploymentArchives();
    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
}

export async function resetHistoryHandler(req, res, next) {
  try {
    const data = await resetDeploymentHistory(req.body || {});
    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
}

export async function downloadArchiveHandler(req, res, next) {
  try {
    const info = await getArchiveDownloadInfo(req.params.archiveId);
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${info.fileName}"`
    );
    fs.createReadStream(info.archivePath).pipe(res);
  } catch (error) {
    next(error);
  }
}

export async function inspectArchiveHandler(req, res, next) {
  try {
    const data = await inspectArchiveForRestore({
      archiveId: req.params.archiveId,
    });
    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
}

export async function inspectUploadedArchiveHandler(req, res, next) {
  try {
    const data = await inspectArchiveForRestore({
      archiveId: req.body?.archiveId || null,
      archiveBase64: req.body?.archiveBase64 || null,
    });
    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
}

export async function restoreFromArchiveHandler(req, res, next) {
  try {
    const result = await restoreBackupFromArchive(req.body || {});
    res.status(result.rollbackJob ? 201 : 200).json({
      success: true,
      data: result,
    });
  } catch (error) {
    next(error);
  }
}
