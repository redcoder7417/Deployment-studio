import {
  getWorkspaceSettings,
  updateWorkspaceSettings,
} from './settings.store.js';

export async function getSettingsHandler(_req, res, next) {
  try {
    const settings = await getWorkspaceSettings();
    res.json({ success: true, data: settings });
  } catch (error) {
    next(error);
  }
}

export async function updateSettingsHandler(req, res, next) {
  try {
    const updated = await updateWorkspaceSettings(req.body || {});
    res.json({ success: true, data: updated });
  } catch (error) {
    next(error);
  }
}
