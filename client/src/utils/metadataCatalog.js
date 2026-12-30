export const CORE_METADATA_NAMES = [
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

export const FULL_METADATA_CATALOG = [
  // 1. Data Model & Schema
  { name: 'CustomObject', label: 'Custom & Standard Objects', category: 'Data Model & Schema', isCore: true },
  { name: 'CustomField', label: 'Custom Fields', category: 'Data Model & Schema', isCore: true },
  { name: 'GlobalValueSet', label: 'Global Value Sets', category: 'Data Model & Schema' },
  { name: 'StandardValueSet', label: 'Standard Value Sets', category: 'Data Model & Schema' },
  { name: 'RecordType', label: 'Record Types', category: 'Data Model & Schema' },
  { name: 'FieldSet', label: 'Field Sets', category: 'Data Model & Schema' },
  { name: 'CompactLayout', label: 'Compact Layouts', category: 'Data Model & Schema' },
  { name: 'ListView', label: 'List Views', category: 'Data Model & Schema' },
  { name: 'WebLink', label: 'Custom Buttons & Links (WebLinks)', category: 'Data Model & Schema' },
  { name: 'BusinessProcess', label: 'Business Processes', category: 'Data Model & Schema' },
  { name: 'Index', label: 'Custom Indexes', category: 'Data Model & Schema' },
  { name: 'SharingReason', label: 'Apex Sharing Reasons', category: 'Data Model & Schema' },
  { name: 'ExternalDataSource', label: 'External Data Sources', category: 'Data Model & Schema' },
  { name: 'ExternalServiceRegistration', label: 'External Service Registrations', category: 'Data Model & Schema' },

  // 2. Automation & Process Logic
  { name: 'Flow', label: 'Flows', category: 'Automation & Process Logic', isCore: true },
  { name: 'FlowDefinition', label: 'Flow Definitions', category: 'Automation & Process Logic' },
  { name: 'ValidationRule', label: 'Validation Rules', category: 'Automation & Process Logic', isCore: true },
  { name: 'ApprovalProcess', label: 'Approval Processes', category: 'Automation & Process Logic' },
  { name: 'AssignmentRules', label: 'Assignment Rules', category: 'Automation & Process Logic' },
  { name: 'AssignmentRule', label: 'Assignment Rule Entries', category: 'Automation & Process Logic' },
  { name: 'AutoResponseRules', label: 'Auto-Response Rules', category: 'Automation & Process Logic' },
  { name: 'AutoResponseRule', label: 'Auto-Response Rule Entries', category: 'Automation & Process Logic' },
  { name: 'EscalationRules', label: 'Escalation Rules', category: 'Automation & Process Logic' },
  { name: 'EscalationRule', label: 'Escalation Rule Entries', category: 'Automation & Process Logic' },
  { name: 'Workflow', label: 'Workflows', category: 'Automation & Process Logic' },
  { name: 'WorkflowRule', label: 'Workflow Rules', category: 'Automation & Process Logic' },
  { name: 'WorkflowFieldUpdate', label: 'Workflow Field Updates', category: 'Automation & Process Logic' },
  { name: 'WorkflowAlert', label: 'Workflow Email Alerts', category: 'Automation & Process Logic' },
  { name: 'WorkflowOutboundMessage', label: 'Workflow Outbound Messages', category: 'Automation & Process Logic' },
  { name: 'DuplicateRule', label: 'Duplicate Rules', category: 'Automation & Process Logic' },
  { name: 'MatchingRule', label: 'Matching Rules', category: 'Automation & Process Logic' },
  { name: 'EntitlementProcess', label: 'Entitlement Processes', category: 'Automation & Process Logic' },
  { name: 'MilestoneType', label: 'Milestone Types', category: 'Automation & Process Logic' },
  { name: 'QueueRoutingConfig', label: 'Omni-Channel Queue Routing Configs', category: 'Automation & Process Logic' },
  { name: 'ServiceChannel', label: 'Service Channels', category: 'Automation & Process Logic' },
  { name: 'ServicePresenceStatus', label: 'Presence Statuses', category: 'Automation & Process Logic' },
  { name: 'PresenceUserConfig', label: 'Presence Configurations', category: 'Automation & Process Logic' },
  { name: 'PresenceDeclineReason', label: 'Presence Decline Reasons', category: 'Automation & Process Logic' },
  { name: 'Skill', label: 'Omni-Channel Skills', category: 'Automation & Process Logic' },

  // 3. Apex & Custom Code
  { name: 'ApexClass', label: 'Apex Classes', category: 'Apex & Custom Code', isCore: true },
  { name: 'ApexTrigger', label: 'Apex Triggers', category: 'Apex & Custom Code', isCore: true },
  { name: 'ApexTestSuite', label: 'Apex Test Suites', category: 'Apex & Custom Code' },
  { name: 'ApexEmailNotifications', label: 'Apex Email Notifications', category: 'Apex & Custom Code' },

  // 4. User Interface & Presentation
  { name: 'LightningComponentBundle', label: 'Lightning Web Components (LWC)', category: 'User Interface & Presentation', isCore: true },
  { name: 'AuraDefinitionBundle', label: 'Aura Components', category: 'User Interface & Presentation', isCore: true },
  { name: 'FlexiPage', label: 'Lightning Pages (FlexiPages)', category: 'User Interface & Presentation', isCore: true },
  { name: 'Layout', label: 'Page Layouts', category: 'User Interface & Presentation', isCore: true },
  { name: 'ApexPage', label: 'Visualforce Pages', category: 'User Interface & Presentation' },
  { name: 'ApexComponent', label: 'Visualforce Components', category: 'User Interface & Presentation' },
  { name: 'CustomTab', label: 'Custom Tabs', category: 'User Interface & Presentation' },
  { name: 'CustomApplication', label: 'Custom Applications', category: 'User Interface & Presentation' },
  { name: 'AppMenu', label: 'App Menus', category: 'User Interface & Presentation' },
  { name: 'QuickAction', label: 'Quick Actions', category: 'User Interface & Presentation' },
  { name: 'PathAssistant', label: 'Path Assistants', category: 'User Interface & Presentation' },
  { name: 'AnimationRule', label: 'Animation Rules', category: 'User Interface & Presentation' },
  { name: 'StaticResource', label: 'Static Resources', category: 'User Interface & Presentation' },
  { name: 'ContentAsset', label: 'Content Assets', category: 'User Interface & Presentation' },

  // 5. Security, Access & Sharing
  { name: 'Profile', label: 'Profiles', category: 'Security, Access & Sharing', isCore: true },
  { name: 'PermissionSet', label: 'Permission Sets', category: 'Security, Access & Sharing', isCore: true },
  { name: 'PermissionSetGroup', label: 'Permission Set Groups', category: 'Security, Access & Sharing' },
  { name: 'MutingPermissionSet', label: 'Muting Permission Sets', category: 'Security, Access & Sharing' },
  { name: 'Role', label: 'Roles', category: 'Security, Access & Sharing' },
  { name: 'Group', label: 'Public Groups', category: 'Security, Access & Sharing' },
  { name: 'Queue', label: 'Queues', category: 'Security, Access & Sharing' },
  { name: 'SharingRules', label: 'Sharing Rules', category: 'Security, Access & Sharing' },
  { name: 'SharingOwnerRule', label: 'Sharing Owner Rules', category: 'Security, Access & Sharing' },
  { name: 'SharingCriteriaRule', label: 'Sharing Criteria Rules', category: 'Security, Access & Sharing' },
  { name: 'SharingGuestRule', label: 'Sharing Guest Rules', category: 'Security, Access & Sharing' },
  { name: 'SharingSet', label: 'Sharing Sets', category: 'Security, Access & Sharing' },
  { name: 'CustomPermission', label: 'Custom Permissions', category: 'Security, Access & Sharing' },
  { name: 'SessionSettings', label: 'Session Settings', category: 'Security, Access & Sharing' },
  { name: 'SecuritySettings', label: 'Security Settings', category: 'Security, Access & Sharing' },
  { name: 'TransactionSecurityPolicy', label: 'Transaction Security Policies', category: 'Security, Access & Sharing' },

  // 6. Custom Configuration & Translation
  { name: 'CustomMetadata', label: 'Custom Metadata Records (__mdt)', category: 'Custom Configuration & Translation' },
  { name: 'CustomLabels', label: 'Custom Labels File', category: 'Custom Configuration & Translation' },
  { name: 'CustomLabel', label: 'Custom Labels', category: 'Custom Configuration & Translation' },
  { name: 'Translations', label: 'Translations', category: 'Custom Configuration & Translation' },
  { name: 'CustomObjectTranslation', label: 'Custom Object Translations', category: 'Custom Configuration & Translation' },
  { name: 'Settings', label: 'Org Settings', category: 'Custom Configuration & Translation' },

  // 7. Reports, Dashboards & Analytics
  { name: 'Report', label: 'Reports', category: 'Reports, Dashboards & Analytics' },
  { name: 'ReportType', label: 'Custom Report Types', category: 'Reports, Dashboards & Analytics' },
  { name: 'Dashboard', label: 'Dashboards', category: 'Reports, Dashboards & Analytics' },
  { name: 'AnalyticSnapshot', label: 'Reporting Snapshots', category: 'Reports, Dashboards & Analytics' },
  { name: 'WaveApplication', label: 'CRM Analytics Applications', category: 'Reports, Dashboards & Analytics' },
  { name: 'WaveDashboard', label: 'CRM Analytics Dashboards', category: 'Reports, Dashboards & Analytics' },
  { name: 'WaveDataflow', label: 'CRM Analytics Dataflows', category: 'Reports, Dashboards & Analytics' },
  { name: 'WaveDataset', label: 'CRM Analytics Datasets', category: 'Reports, Dashboards & Analytics' },
  { name: 'WaveLens', label: 'CRM Analytics Lenses', category: 'Reports, Dashboards & Analytics' },
  { name: 'WaveRecipe', label: 'CRM Analytics Recipes', category: 'Reports, Dashboards & Analytics' },
  { name: 'AnalyticsDashboard', label: 'Tableau Next Dashboards', category: 'Reports, Dashboards & Analytics' },
  { name: 'AnalyticsVisualization', label: 'Tableau Next Visualizations', category: 'Reports, Dashboards & Analytics' },
  { name: 'AnalyticsWorkspace', label: 'Tableau Next Workspaces', category: 'Reports, Dashboards & Analytics' },

  // 8. Integration, Auth & Sites
  { name: 'ConnectedApp', label: 'Connected Apps', category: 'Integration, Auth & Sites' },
  { name: 'ExternalClientApplication', label: 'External Client Applications', category: 'Integration, Auth & Sites' },
  { name: 'NamedCredential', label: 'Named Credentials', category: 'Integration, Auth & Sites' },
  { name: 'ExternalCredential', label: 'External Credentials', category: 'Integration, Auth & Sites' },
  { name: 'RemoteSiteSetting', label: 'Remote Site Settings', category: 'Integration, Auth & Sites' },
  { name: 'CorsWhitelistOrigin', label: 'CORS Allowed Origins', category: 'Integration, Auth & Sites' },
  { name: 'CspTrustedSite', label: 'CSP Trusted Sites', category: 'Integration, Auth & Sites' },
  { name: 'Certificate', label: 'Certificates', category: 'Integration, Auth & Sites' },
  { name: 'SamlSsoConfig', label: 'SAML SSO Configs', category: 'Integration, Auth & Sites' },
  { name: 'AuthProvider', label: 'Auth Providers', category: 'Integration, Auth & Sites' },
  { name: 'PlatformEventChannel', label: 'Platform Event Channels', category: 'Integration, Auth & Sites' },
  { name: 'PlatformEventChannelMember', label: 'Platform Event Channel Members', category: 'Integration, Auth & Sites' },
  { name: 'CustomSite', label: 'Salesforce Sites', category: 'Integration, Auth & Sites' },
  { name: 'ExperienceBundle', label: 'Experience Bundles', category: 'Integration, Auth & Sites' },
  { name: 'Network', label: 'Experience Cloud Networks', category: 'Integration, Auth & Sites' },

  // 9. Email, Chatter & AI / Agentforce
  { name: 'EmailTemplate', label: 'Email Templates', category: 'Email, Chatter & AI / Agentforce' },
  { name: 'EmailServicesFunction', label: 'Email Services', category: 'Email, Chatter & AI / Agentforce' },
  { name: 'Letterhead', label: 'Letterheads', category: 'Email, Chatter & AI / Agentforce' },
  { name: 'Bot', label: 'Einstein Bots', category: 'Email, Chatter & AI / Agentforce' },
  { name: 'BotVersion', label: 'Bot Versions', category: 'Email, Chatter & AI / Agentforce' },
  { name: 'GenAiPlanner', label: 'Agentforce Planners', category: 'Email, Chatter & AI / Agentforce' },
  { name: 'GenAiPlugin', label: 'Agentforce Topics / Plugins', category: 'Email, Chatter & AI / Agentforce' },
  { name: 'GenAiFunction', label: 'Agentforce Actions / Functions', category: 'Email, Chatter & AI / Agentforce' },
  { name: 'GenAiPromptTemplate', label: 'Agentforce Prompt Templates', category: 'Email, Chatter & AI / Agentforce' },
];

export function groupMetadataTypesByCategory(types = FULL_METADATA_CATALOG) {
  const groups = new Map();
  for (const item of types) {
    const category = item.category || 'Other Org Metadata';
    if (!groups.has(category)) {
      groups.set(category, []);
    }
    groups.get(category).push(item);
  }
  return Array.from(groups.entries()).map(([category, items]) => ({
    category,
    items,
  }));
}
