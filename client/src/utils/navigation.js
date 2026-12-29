import {
  LayoutDashboard,
  Building2,
  FolderSearch,
  GitCompareArrows,
  PackagePlus,
  Network,
  ShieldAlert,
  Rocket,
  Activity,
  ClipboardCheck,
  Bot,
  History,
  Settings,
} from 'lucide-react';

export const SIDEBAR_GROUPS = [
  {
    id: 'overview',
    label: 'Overview',
    items: [
      {
        id: 'dashboard',
        label: 'Dashboard',
        path: '/dashboard',
        icon: LayoutDashboard,
        pageTitle: 'Dashboard',
        breadcrumb: ['Deploy Studio', 'Dashboard'],
      },
    ],
  },
  {
    id: 'environments',
    label: 'Environments & Metadata',
    items: [
      {
        id: 'organizations',
        label: 'Organization Management',
        path: '/organizations',
        icon: Building2,
        pageTitle: 'Organizations',
        breadcrumb: ['Deploy Studio', 'Environments', 'Organizations'],
      },
      {
        id: 'metadata-explorer',
        label: 'Metadata Explorer',
        path: '/metadata-explorer',
        icon: FolderSearch,
        pageTitle: 'Metadata Explorer',
        breadcrumb: ['Deploy Studio', 'Environments', 'Metadata Explorer'],
      },
      {
        id: 'org-comparison',
        label: 'Org Comparison',
        path: '/org-comparison',
        icon: GitCompareArrows,
        pageTitle: 'Org Comparison',
        breadcrumb: ['Deploy Studio', 'Environments', 'Org Comparison'],
      },
    ],
  },
  {
    id: 'release-planning',
    label: 'Release Engineering',
    items: [
      {
        id: 'package-builder',
        label: 'Package Builder',
        path: '/package-builder',
        icon: PackagePlus,
        pageTitle: 'Package Builder',
        breadcrumb: ['Deploy Studio', 'Release Engineering', 'Package Builder'],
      },
      {
        id: 'dependency-analysis',
        label: 'Dependency Analysis',
        path: '/dependency-analysis',
        icon: Network,
        pageTitle: 'Dependency Analysis',
        breadcrumb: ['Deploy Studio', 'Release Engineering', 'Dependency Analysis'],
      },
      {
        id: 'risk-validation',
        label: 'Risk & Validation',
        path: '/risk-validation',
        icon: ShieldAlert,
        pageTitle: 'Risk & Validation',
        breadcrumb: ['Deploy Studio', 'Release Engineering', 'Risk & Validation'],
      },
    ],
  },
  {
    id: 'execution',
    label: 'Execution & Tracking',
    items: [
      {
        id: 'deployments',
        label: 'Deployments',
        path: '/deployments',
        icon: Rocket,
        pageTitle: 'Deployments',
        breadcrumb: ['Deploy Studio', 'Execution', 'Deployments'],
      },
      {
        id: 'process-monitor',
        label: 'Process Monitor',
        path: '/process-monitor',
        icon: Activity,
        pageTitle: 'Process Monitor',
        breadcrumb: ['Deploy Studio', 'Execution', 'Process Monitor'],
      },
      {
        id: 'deployment-tracker',
        label: 'Deployment Tracker',
        path: '/deployment-tracker',
        icon: ClipboardCheck,
        pageTitle: 'Deployment Tracker',
        breadcrumb: ['Deploy Studio', 'Execution', 'Deployment Tracker'],
      },
      {
        id: 'deployment-history',
        label: 'Deployment History',
        path: '/deployment-history',
        icon: History,
        pageTitle: 'Deployment History',
        breadcrumb: ['Deploy Studio', 'Execution', 'Deployment History'],
      },
    ],
  },
  {
    id: 'intelligence',
    label: 'Intelligence & System',
    items: [
      {
        id: 'ai-assistant',
        label: 'AI Assistant',
        path: '/ai-assistant',
        icon: Bot,
        pageTitle: 'AI Assistant',
        breadcrumb: ['Deploy Studio', 'Intelligence', 'AI Assistant'],
      },
      {
        id: 'settings',
        label: 'Settings',
        path: '/settings',
        icon: Settings,
        pageTitle: 'Settings',
        breadcrumb: ['Deploy Studio', 'System', 'Settings'],
      },
    ],
  },
];

export const ALL_NAV_ITEMS = SIDEBAR_GROUPS.flatMap((group) => group.items);

export function getRouteMeta(pathname) {
  if (pathname === '/') {
    return ALL_NAV_ITEMS[0];
  }
  const match = ALL_NAV_ITEMS.find((item) => item.path === pathname);
  return (
    match || {
      id: 'unknown',
      label: 'Deploy Studio',
      path: pathname,
      pageTitle: 'Deploy Studio',
      breadcrumb: ['Deploy Studio'],
    }
  );
}
