export const METADATA_CATALOG_VERSION = '2026-12-30-v3';

export const METADATA_CATEGORIES = [
  'Data Model & Schema',
  'Automation & Process Logic',
  'Apex & Custom Code',
  'User Interface & Presentation',
  'Security, Access & Sharing',
  'Custom Configuration & Translation',
  'Reports, Dashboards & Analytics',
  'Integration, Auth & Sites',
  'Email, Chatter & AI / Agentforce',
];

export const CORE_METADATA_TYPE_NAMES = [
  'ApexClass',
  'ApexTrigger',
  'LightningComponentBundle',
  'AuraDefinitionBundle',
  'CustomObject',
  'CustomField',
  'ValidationRule',
  'Flow',
  'PermissionSet',
  'Profile',
  'Layout',
  'FlexiPage',
];

const entry = (
  name,
  label,
  category,
  {
    isCore = false,
    directoryName = null,
    inFolder = false,
    folderType = null,
    parentType = null,
    toolingSObject = null,
    toolingFields = [],
  } = {}
) => ({
  name,
  label,
  category,
  primarySource: toolingSObject ? 'Metadata API + Tooling API' : 'Metadata API',
  toolingSObject,
  toolingFields,
  directoryName,
  inFolder,
  folderType,
  parentType,
  retrievable: true,
  isCore,
});

export const SUPPORTED_METADATA_TYPES = [
  // 1. Data Model & Schema
  entry('CustomObject', 'Custom & Standard Objects', 'Data Model & Schema', { isCore: true, directoryName: 'objects' }),
  entry('CustomField', 'Custom Fields', 'Data Model & Schema', { isCore: true, directoryName: 'objects', parentType: 'CustomObject' }),
  entry('GlobalValueSet', 'Global Value Sets', 'Data Model & Schema', { directoryName: 'globalValueSets' }),
  entry('StandardValueSet', 'Standard Value Sets', 'Data Model & Schema', { directoryName: 'standardValueSets' }),
  entry('RecordType', 'Record Types', 'Data Model & Schema', { directoryName: 'objects', parentType: 'CustomObject' }),
  entry('FieldSet', 'Field Sets', 'Data Model & Schema', { directoryName: 'objects', parentType: 'CustomObject' }),
  entry('CompactLayout', 'Compact Layouts', 'Data Model & Schema', { directoryName: 'objects', parentType: 'CustomObject' }),
  entry('ListView', 'List Views', 'Data Model & Schema', { directoryName: 'objects', parentType: 'CustomObject' }),
  entry('WebLink', 'Custom Buttons & Links (WebLinks)', 'Data Model & Schema', { directoryName: 'objects', parentType: 'CustomObject' }),
  entry('BusinessProcess', 'Business Processes', 'Data Model & Schema', { directoryName: 'objects', parentType: 'CustomObject' }),
  entry('Index', 'Custom Indexes', 'Data Model & Schema', { directoryName: 'objects', parentType: 'CustomObject' }),
  entry('SharingReason', 'Apex Sharing Reasons', 'Data Model & Schema', { directoryName: 'objects', parentType: 'CustomObject' }),
  entry('ExternalDataSource', 'External Data Sources', 'Data Model & Schema', { directoryName: 'dataSources' }),
  entry('ExternalServiceRegistration', 'External Service Registrations', 'Data Model & Schema', { directoryName: 'externalServiceRegistrations' }),

  // 2. Automation & Process Logic
  entry('Flow', 'Flows', 'Automation & Process Logic', { isCore: true, directoryName: 'flows' }),
  entry('FlowDefinition', 'Flow Definitions', 'Automation & Process Logic', { directoryName: 'flowDefinitions' }),
  entry('ValidationRule', 'Validation Rules', 'Automation & Process Logic', { isCore: true, directoryName: 'objects', parentType: 'CustomObject' }),
  entry('ApprovalProcess', 'Approval Processes', 'Automation & Process Logic', { directoryName: 'approvalProcesses' }),
  entry('AssignmentRules', 'Assignment Rules', 'Automation & Process Logic', { directoryName: 'assignmentRules' }),
  entry('AssignmentRule', 'Assignment Rule Entries', 'Automation & Process Logic', { directoryName: 'assignmentRules', parentType: 'AssignmentRules' }),
  entry('AutoResponseRules', 'Auto-Response Rules', 'Automation & Process Logic', { directoryName: 'autoResponseRules' }),
  entry('AutoResponseRule', 'Auto-Response Rule Entries', 'Automation & Process Logic', { directoryName: 'autoResponseRules', parentType: 'AutoResponseRules' }),
  entry('EscalationRules', 'Escalation Rules', 'Automation & Process Logic', { directoryName: 'escalationRules' }),
  entry('EscalationRule', 'Escalation Rule Entries', 'Automation & Process Logic', { directoryName: 'escalationRules', parentType: 'EscalationRules' }),
  entry('Workflow', 'Workflows', 'Automation & Process Logic', { directoryName: 'workflows' }),
  entry('WorkflowRule', 'Workflow Rules', 'Automation & Process Logic', { directoryName: 'workflows', parentType: 'Workflow' }),
  entry('WorkflowFieldUpdate', 'Workflow Field Updates', 'Automation & Process Logic', { directoryName: 'workflows', parentType: 'Workflow' }),
  entry('WorkflowAlert', 'Workflow Email Alerts', 'Automation & Process Logic', { directoryName: 'workflows', parentType: 'Workflow' }),
  entry('WorkflowOutboundMessage', 'Workflow Outbound Messages', 'Automation & Process Logic', { directoryName: 'workflows', parentType: 'Workflow' }),
  entry('DuplicateRule', 'Duplicate Rules', 'Automation & Process Logic', { directoryName: 'duplicateRules' }),
  entry('MatchingRule', 'Matching Rules', 'Automation & Process Logic', { directoryName: 'matchingRules' }),
  entry('EntitlementProcess', 'Entitlement Processes', 'Automation & Process Logic', { directoryName: 'entitlementProcesses' }),
  entry('MilestoneType', 'Milestone Types', 'Automation & Process Logic', { directoryName: 'milestoneTypes' }),
  entry('QueueRoutingConfig', 'Omni-Channel Queue Routing Configs', 'Automation & Process Logic', { directoryName: 'queueRoutingConfigs' }),
  entry('ServiceChannel', 'Service Channels', 'Automation & Process Logic', { directoryName: 'serviceChannels' }),
  entry('ServicePresenceStatus', 'Presence Statuses', 'Automation & Process Logic', { directoryName: 'servicePresenceStatuses' }),
  entry('PresenceUserConfig', 'Presence Configurations', 'Automation & Process Logic', { directoryName: 'presenceUserConfigs' }),
  entry('PresenceDeclineReason', 'Presence Decline Reasons', 'Automation & Process Logic', { directoryName: 'presenceDeclineReasons' }),
  entry('Skill', 'Omni-Channel Skills', 'Automation & Process Logic', { directoryName: 'skills' }),

  // 3. Apex & Custom Code
  entry('ApexClass', 'Apex Classes', 'Apex & Custom Code', {
    isCore: true,
    directoryName: 'classes',
    toolingSObject: 'ApexClass',
    toolingFields: ['Id', 'Name', 'ApiVersion', 'Status', 'NamespacePrefix', 'LastModifiedDate', 'CreatedDate'],
  }),
  entry('ApexTrigger', 'Apex Triggers', 'Apex & Custom Code', {
    isCore: true,
    directoryName: 'triggers',
    toolingSObject: 'ApexTrigger',
    toolingFields: ['Id', 'Name', 'TableEnumOrId', 'Status', 'ApiVersion', 'NamespacePrefix', 'LastModifiedDate', 'CreatedDate'],
  }),
  entry('ApexTestSuite', 'Apex Test Suites', 'Apex & Custom Code', { directoryName: 'testSuites' }),
  entry('ApexEmailNotifications', 'Apex Email Notifications', 'Apex & Custom Code', { directoryName: 'apexEmailNotifications' }),

  // 4. User Interface & Presentation
  entry('LightningComponentBundle', 'Lightning Web Components (LWC)', 'User Interface & Presentation', { isCore: true, directoryName: 'lwc' }),
  entry('AuraDefinitionBundle', 'Aura Components', 'User Interface & Presentation', { isCore: true, directoryName: 'aura' }),
  entry('FlexiPage', 'Lightning Pages (FlexiPages)', 'User Interface & Presentation', { isCore: true, directoryName: 'flexipages' }),
  entry('Layout', 'Page Layouts', 'User Interface & Presentation', { isCore: true, directoryName: 'layouts' }),
  entry('ApexPage', 'Visualforce Pages', 'User Interface & Presentation', { directoryName: 'pages' }),
  entry('ApexComponent', 'Visualforce Components', 'User Interface & Presentation', { directoryName: 'components' }),
  entry('CustomTab', 'Custom Tabs', 'User Interface & Presentation', { directoryName: 'tabs' }),
  entry('CustomApplication', 'Custom Applications', 'User Interface & Presentation', { directoryName: 'applications' }),
  entry('AppMenu', 'App Menus', 'User Interface & Presentation', { directoryName: 'appMenus' }),
  entry('QuickAction', 'Quick Actions', 'User Interface & Presentation', { directoryName: 'quickActions' }),
  entry('PathAssistant', 'Path Assistants', 'User Interface & Presentation', { directoryName: 'pathAssistants' }),
  entry('AnimationRule', 'Animation Rules', 'User Interface & Presentation', { directoryName: 'animationRules' }),
  entry('StaticResource', 'Static Resources', 'User Interface & Presentation', { directoryName: 'staticresources' }),
  entry('ContentAsset', 'Content Assets', 'User Interface & Presentation', { directoryName: 'contentassets' }),

  // 5. Security, Access & Sharing
  entry('Profile', 'Profiles', 'Security, Access & Sharing', { isCore: true, directoryName: 'profiles' }),
  entry('PermissionSet', 'Permission Sets', 'Security, Access & Sharing', { isCore: true, directoryName: 'permissionsets' }),
  entry('PermissionSetGroup', 'Permission Set Groups', 'Security, Access & Sharing', { directoryName: 'permissionsetgroups' }),
  entry('MutingPermissionSet', 'Muting Permission Sets', 'Security, Access & Sharing', { directoryName: 'mutingpermissionsets' }),
  entry('Role', 'Roles', 'Security, Access & Sharing', { directoryName: 'roles' }),
  entry('Group', 'Public Groups', 'Security, Access & Sharing', { directoryName: 'groups' }),
  entry('Queue', 'Queues', 'Security, Access & Sharing', { directoryName: 'queues' }),
  entry('SharingRules', 'Sharing Rules', 'Security, Access & Sharing', { directoryName: 'sharingRules' }),
  entry('SharingOwnerRule', 'Sharing Owner Rules', 'Security, Access & Sharing', { directoryName: 'sharingRules', parentType: 'SharingRules' }),
  entry('SharingCriteriaRule', 'Sharing Criteria Rules', 'Security, Access & Sharing', { directoryName: 'sharingRules', parentType: 'SharingRules' }),
  entry('SharingGuestRule', 'Sharing Guest Rules', 'Security, Access & Sharing', { directoryName: 'sharingRules', parentType: 'SharingRules' }),
  entry('SharingSet', 'Sharing Sets', 'Security, Access & Sharing', { directoryName: 'sharingSets' }),
  entry('CustomPermission', 'Custom Permissions', 'Security, Access & Sharing', { directoryName: 'customPermissions' }),
  entry('SessionSettings', 'Session Settings', 'Security, Access & Sharing', { directoryName: 'settings', parentType: 'Settings' }),
  entry('SecuritySettings', 'Security Settings', 'Security, Access & Sharing', { directoryName: 'settings', parentType: 'Settings' }),
  entry('TransactionSecurityPolicy', 'Transaction Security Policies', 'Security, Access & Sharing', { directoryName: 'transactionSecurityPolicies' }),

  // 6. Custom Configuration & Translation
  entry('CustomMetadata', 'Custom Metadata Records (__mdt)', 'Custom Configuration & Translation', { directoryName: 'customMetadata' }),
  entry('CustomLabels', 'Custom Labels File', 'Custom Configuration & Translation', { directoryName: 'labels' }),
  entry('CustomLabel', 'Custom Labels', 'Custom Configuration & Translation', { directoryName: 'labels', parentType: 'CustomLabels' }),
  entry('Translations', 'Translations', 'Custom Configuration & Translation', { directoryName: 'translations' }),
  entry('CustomObjectTranslation', 'Custom Object Translations', 'Custom Configuration & Translation', { directoryName: 'objectTranslations' }),
  entry('Settings', 'Org Settings', 'Custom Configuration & Translation', { directoryName: 'settings' }),

  // 7. Reports, Dashboards & Analytics
  entry('Report', 'Reports', 'Reports, Dashboards & Analytics', { directoryName: 'reports', inFolder: true, folderType: 'ReportFolder' }),
  entry('ReportType', 'Custom Report Types', 'Reports, Dashboards & Analytics', { directoryName: 'reportTypes' }),
  entry('Dashboard', 'Dashboards', 'Reports, Dashboards & Analytics', { directoryName: 'dashboards', inFolder: true, folderType: 'DashboardFolder' }),
  entry('AnalyticSnapshot', 'Reporting Snapshots', 'Reports, Dashboards & Analytics', { directoryName: 'analyticSnapshots' }),
  entry('WaveApplication', 'CRM Analytics Applications', 'Reports, Dashboards & Analytics', { directoryName: 'wave' }),
  entry('WaveDashboard', 'CRM Analytics Dashboards', 'Reports, Dashboards & Analytics', { directoryName: 'wave' }),
  entry('WaveDataflow', 'CRM Analytics Dataflows', 'Reports, Dashboards & Analytics', { directoryName: 'wave' }),
  entry('WaveDataset', 'CRM Analytics Datasets', 'Reports, Dashboards & Analytics', { directoryName: 'wave' }),
  entry('WaveLens', 'CRM Analytics Lenses', 'Reports, Dashboards & Analytics', { directoryName: 'wave' }),
  entry('WaveRecipe', 'CRM Analytics Recipes', 'Reports, Dashboards & Analytics', { directoryName: 'wave' }),
  entry('AnalyticsDashboard', 'Tableau Next Dashboards', 'Reports, Dashboards & Analytics', { directoryName: 'analyticsDashboards' }),
  entry('AnalyticsVisualization', 'Tableau Next Visualizations', 'Reports, Dashboards & Analytics', { directoryName: 'analyticsVisualizations' }),
  entry('AnalyticsWorkspace', 'Tableau Next Workspaces', 'Reports, Dashboards & Analytics', { directoryName: 'analyticsWorkspaces' }),

  // 8. Integration, Auth & Sites
  entry('ConnectedApp', 'Connected Apps', 'Integration, Auth & Sites', { directoryName: 'connectedApps' }),
  entry('ExternalClientApplication', 'External Client Applications', 'Integration, Auth & Sites', { directoryName: 'externalClientApps' }),
  entry('NamedCredential', 'Named Credentials', 'Integration, Auth & Sites', { directoryName: 'namedCredentials' }),
  entry('ExternalCredential', 'External Credentials', 'Integration, Auth & Sites', { directoryName: 'externalCredentials' }),
  entry('RemoteSiteSetting', 'Remote Site Settings', 'Integration, Auth & Sites', { directoryName: 'remoteSiteSettings' }),
  entry('CorsWhitelistOrigin', 'CORS Allowed Origins', 'Integration, Auth & Sites', { directoryName: 'corsWhitelistOrigins' }),
  entry('CspTrustedSite', 'CSP Trusted Sites', 'Integration, Auth & Sites', { directoryName: 'cspTrustedSites' }),
  entry('Certificate', 'Certificates', 'Integration, Auth & Sites', { directoryName: 'certs' }),
  entry('SamlSsoConfig', 'SAML SSO Configs', 'Integration, Auth & Sites', { directoryName: 'samlssoconfigs' }),
  entry('AuthProvider', 'Auth Providers', 'Integration, Auth & Sites', { directoryName: 'authproviders' }),
  entry('PlatformEventChannel', 'Platform Event Channels', 'Integration, Auth & Sites', { directoryName: 'platformEventChannels' }),
  entry('PlatformEventChannelMember', 'Platform Event Channel Members', 'Integration, Auth & Sites', { directoryName: 'platformEventChannelMembers' }),
  entry('CustomSite', 'Salesforce Sites', 'Integration, Auth & Sites', { directoryName: 'sites' }),
  entry('ExperienceBundle', 'Experience Bundles', 'Integration, Auth & Sites', { directoryName: 'experiences' }),
  entry('Network', 'Experience Cloud Networks', 'Integration, Auth & Sites', { directoryName: 'networks' }),

  // 9. Email, Chatter & AI / Agentforce
  entry('EmailTemplate', 'Email Templates', 'Email, Chatter & AI / Agentforce', { directoryName: 'email', inFolder: true, folderType: 'EmailFolder' }),
  entry('EmailServicesFunction', 'Email Services', 'Email, Chatter & AI / Agentforce', { directoryName: 'emailservices' }),
  entry('Letterhead', 'Letterheads', 'Email, Chatter & AI / Agentforce', { directoryName: 'letterhead' }),
  entry('Bot', 'Einstein Bots', 'Email, Chatter & AI / Agentforce', { directoryName: 'bots' }),
  entry('BotVersion', 'Bot Versions', 'Email, Chatter & AI / Agentforce', { directoryName: 'bots', parentType: 'Bot' }),
  entry('GenAiPlanner', 'Agentforce Planners', 'Email, Chatter & AI / Agentforce', { directoryName: 'genAiPlanners' }),
  entry('GenAiPlugin', 'Agentforce Topics / Plugins', 'Email, Chatter & AI / Agentforce', { directoryName: 'genAiPlugins' }),
  entry('GenAiFunction', 'Agentforce Actions / Functions', 'Email, Chatter & AI / Agentforce', { directoryName: 'genAiFunctions' }),
  entry('GenAiPromptTemplate', 'Agentforce Prompt Templates', 'Email, Chatter & AI / Agentforce', { directoryName: 'genAiPromptTemplates' }),
];

const TYPE_MAP = new Map(
  SUPPORTED_METADATA_TYPES.map((typeConfig) => [typeConfig.name, typeConfig])
);

const FOLDER_TYPE_OVERRIDES = {
  EmailTemplate: 'EmailFolder',
  Report: 'ReportFolder',
  Dashboard: 'DashboardFolder',
  Document: 'DocumentFolder',
};

export function resolveFolderTypeName(metadataType) {
  return FOLDER_TYPE_OVERRIDES[metadataType] || `${metadataType}Folder`;
}

export function getMetadataTypeConfig(typeName) {
  return TYPE_MAP.get(typeName) || null;
}

export function resolveDynamicMetadataTypeConfig(typeName, sfInfo = null) {
  const known = TYPE_MAP.get(typeName);
  if (known) return known;

  const readableLabel = String(typeName)
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .trim();

  return {
    name: typeName,
    label: readableLabel,
    category: 'Other Org Metadata',
    primarySource: 'Metadata API',
    toolingSObject: null,
    toolingFields: [],
    directoryName: sfInfo?.directoryName || null,
    inFolder: Boolean(sfInfo?.inFolder),
    folderType: sfInfo?.inFolder ? resolveFolderTypeName(typeName) : null,
    parentType: null,
    retrievable: true,
    isCore: false,
  };
}

/**
 * Generates transparent Salesforce Metadata API warnings when Profiles or
 * Permission Sets are inspected, retrieved, or packaged.
 */
export function buildProfilePermissionWarnings(input) {
  const types = new Set();
  if (typeof input === 'string' && input.trim()) {
    types.add(input.trim());
  } else if (Array.isArray(input)) {
    for (const item of input) {
      const t =
        typeof item === 'string'
          ? item.trim()
          : String(item?.metadataType || item?.type || '').trim();
      if (t) types.add(t);
    }
  }

  const warnings = [];
  if (types.has('Profile')) {
    const hasNonPermissionMembers = Array.from(types).some(
      (t) =>
        t !== 'Profile' &&
        t !== 'PermissionSet' &&
        t !== 'PermissionSetGroup' &&
        t !== 'MutingPermissionSet'
    );
    warnings.push(
      hasNonPermissionMembers
        ? 'Profile warning: Salesforce Metadata API returns retrieved Profile XML containing only permissions for the objects, fields, Apex classes, tabs, and other components included in the same package/retrieve manifest. Permissions for components outside this manifest are omitted.'
        : 'Profile warning: Salesforce Metadata API returns retrieved Profile XML depending on the other package contents in the same retrieve manifest. Retrieving a Profile alone without accompanying Objects, Fields, Apex, or Tabs omits those component permissions from the retrieved XML.'
    );
  }

  if (types.has('PermissionSet') || types.has('PermissionSetGroup')) {
    warnings.push(
      'Permission Set warning: PermissionSet and PermissionSetGroup metadata reference target objects, custom fields, Apex classes, Flows, and custom permissions—verify referenced components exist in the target org or are included in the same package.'
    );
  }

  return warnings;
}
