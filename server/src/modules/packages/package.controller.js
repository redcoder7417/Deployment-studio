import { syncUserDataToAdminServer } from '../../services/adminAuthClient.js';
import {
  buildPackageFromComparison,
  buildPackageManifest,
  editSavedPackage,
  exportSavedPackage,
  getPackageBuilderConfig,
  getSavedPackage,
  getSavedPackageVersions,
  importPackageFromXml,
  listSavedPackages,
  removeSavedPackage,
  restoreSavedPackageVersion,
  saveNewPackage,
  validatePackageStructure,
} from './package.service.js';

export function getPackageConfigHandler(_req, res) {
  res.json({
    success: true,
    data: getPackageBuilderConfig(),
  });
}

export function buildManifestHandler(req, res, next) {
  try {
    const result = buildPackageManifest(req.body);
    res.json({
      success: true,
      data: result,
    });
  } catch (error) {
    next(error);
  }
}

export async function buildFromComparisonHandler(req, res, next) {
  try {
    const result = await buildPackageFromComparison(req.body);
    res.json({
      success: true,
      data: result,
    });
  } catch (error) {
    next(error);
  }
}

export async function listPackagesHandler(req, res, next) {
  try {
    const packages = await listSavedPackages({ limit: req.query.limit || 50 });
    res.json({
      success: true,
      data: packages,
    });
  } catch (error) {
    next(error);
  }
}

export async function createPackageHandler(req, res, next) {
  try {
    const pkg = await saveNewPackage(req.body);
    syncUserDataToAdminServer({
      userId: req.user?.userId,
      entityType: 'package',
      entityId: pkg.packageId,
      title: `${pkg.name} (v${pkg.currentVersion})`,
      payload: { componentCount: pkg.componentCount, apiVersion: pkg.apiVersion },
    });
    res.status(201).json({
      success: true,
      data: pkg,
    });
  } catch (error) {
    next(error);
  }
}

export async function getPackageHandler(req, res, next) {
  try {
    const version = req.query.version ? Number(req.query.version) : null;
    const pkg = await getSavedPackage(req.params.packageId, version);
    res.json({
      success: true,
      data: pkg,
    });
  } catch (error) {
    next(error);
  }
}

export async function updatePackageHandler(req, res, next) {
  try {
    const pkg = await editSavedPackage(req.params.packageId, req.body);
    syncUserDataToAdminServer({
      userId: req.user?.userId,
      entityType: 'package',
      entityId: pkg.packageId,
      title: `${pkg.name} (v${pkg.currentVersion})`,
      payload: { componentCount: pkg.componentCount, apiVersion: pkg.apiVersion },
    });
    res.json({
      success: true,
      data: pkg,
    });
  } catch (error) {
    next(error);
  }
}

export async function deletePackageHandler(req, res, next) {
  try {
    const result = await removeSavedPackage(req.params.packageId);
    res.json({
      success: true,
      data: result,
    });
  } catch (error) {
    next(error);
  }
}

export async function listPackageVersionsHandler(req, res, next) {
  try {
    const versions = await getSavedPackageVersions(req.params.packageId);
    res.json({
      success: true,
      data: versions,
    });
  } catch (error) {
    next(error);
  }
}

export async function restorePackageVersionHandler(req, res, next) {
  try {
    const pkg = await restoreSavedPackageVersion(
      req.params.packageId,
      req.params.versionNumber
    );
    res.json({
      success: true,
      data: pkg,
    });
  } catch (error) {
    next(error);
  }
}

export async function importPackageHandler(req, res, next) {
  try {
    const result = await importPackageFromXml(req.body);
    res.status(result.saved ? 201 : 200).json({
      success: true,
      data: result,
    });
  } catch (error) {
    next(error);
  }
}

export async function validatePackageHandler(req, res, next) {
  try {
    const result = await validatePackageStructure(req.body);
    res.json({
      success: true,
      data: result,
    });
  } catch (error) {
    next(error);
  }
}

export async function exportPackageHandler(req, res, next) {
  try {
    const exported = await exportSavedPackage(req.params.packageId, {
      format: req.query.format || 'xml',
      version: req.query.version || null,
    });
    res.setHeader('Content-Type', exported.contentType);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${exported.fileName}"`
    );
    res.send(exported.content);
  } catch (error) {
    next(error);
  }
}
