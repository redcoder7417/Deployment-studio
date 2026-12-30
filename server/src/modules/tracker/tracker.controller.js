import { listDeploymentJobs } from '../deployments/deployment.store.js';
import { generateDeploymentWorkbookBuffer } from './xlsxWorkbook.generator.js';

function escapeCsvCell(value) {
  const str = String(value ?? '');
  if (str.includes(',') || str.includes('"') || str.includes('\n')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export async function exportTrackerExcelHandler(req, res, next) {
  try {
    const jobs = await listDeploymentJobs({
      operationType: req.query.operationType || null,
      status: req.query.status || null,
      targetOrgId: req.query.targetOrgId || null,
      search: req.query.search || null,
      limit: 200,
    });

    const format = req.query.format === 'csv' ? 'csv' : 'xlsx';
    const stamp = new Date().toISOString().slice(0, 10);

    if (format === 'csv') {
      const headers = [
        'Job ID',
        'Salesforce Async ID',
        'Deployment Title',
        'Source Org',
        'Target Org',
        'Component Count',
        'Deployment Status',
        'Validation Status',
        'Initiated By',
        'Started At',
        'Completed At',
        'Error Summary',
      ];
      const lines = [
        headers.join(','),
        ...jobs.map((j) =>
          [
            j.jobId,
            j.sfAsyncId || '',
            j.deploymentName,
            j.sourceOrg?.name || '',
            j.targetOrg?.name || '',
            j.componentCount,
            j.deploymentStatus || j.status,
            j.validationStatus || '',
            j.initiatedBy || '',
            j.startedAt || '',
            j.completedAt || '',
            j.errorMessage || '',
          ]
            .map(escapeCsvCell)
            .join(',')
        ),
      ];
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="deploy-studio-tracker-${stamp}.csv"`
      );
      res.send(lines.join('\n'));
      return;
    }

    const buffer = await generateDeploymentWorkbookBuffer(jobs);
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="deploy-studio-tracker-${stamp}.xlsx"`
    );
    res.send(buffer);
  } catch (error) {
    next(error);
  }
}
