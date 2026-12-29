export const MOCK_METADATA_COMPONENTS = [
  // Apex Classes
  {
    id: 'md-ac-01',
    apiName: 'AccountTriggerHandler',
    label: 'AccountTriggerHandler',
    type: 'Apex Classes',
    apiVersion: '65.0',
    lastModifiedBy: 'E. Vance',
    lastModifiedDate: '2026-12-15 17:40',
    status: 'Active',
  },
  {
    id: 'md-ac-02',
    apiName: 'BillingSyncService',
    label: 'BillingSyncService',
    type: 'Apex Classes',
    apiVersion: '65.0',
    lastModifiedBy: 'M. Patel',
    lastModifiedDate: '2026-12-14 14:22',
    status: 'Active',
  },
  {
    id: 'md-ac-03',
    apiName: 'OrderPricingCalculator',
    label: 'OrderPricingCalculator',
    type: 'Apex Classes',
    apiVersion: '65.0',
    lastModifiedBy: 'R. Chen',
    lastModifiedDate: '2026-12-11 11:05',
    status: 'Active',
  },
  // Apex Triggers
  {
    id: 'md-at-01',
    apiName: 'AccountBeforeInsertTrigger',
    label: 'AccountBeforeInsertTrigger',
    type: 'Apex Triggers',
    apiVersion: '65.0',
    lastModifiedBy: 'E. Vance',
    lastModifiedDate: '2026-12-15 17:45',
    status: 'Active',
  },
  // Custom Objects
  {
    id: 'md-co-01',
    apiName: 'Invoice__c',
    label: 'Invoice',
    type: 'Custom Objects',
    apiVersion: '65.0',
    lastModifiedBy: 'M. Patel',
    lastModifiedDate: '2026-12-14 13:10',
    status: 'Deployed',
  },
  // Custom Fields
  {
    id: 'md-cf-01',
    apiName: 'Account.Customer_Segment__c',
    label: 'Customer Segment',
    type: 'Custom Fields',
    apiVersion: '65.0',
    lastModifiedBy: 'E. Vance',
    lastModifiedDate: '2026-12-15 16:50',
    status: 'Active',
  },
  // Flows
  {
    id: 'md-fl-01',
    apiName: 'Opportunity_Closed_Won_Notification',
    label: 'Opportunity Closed Won Notification',
    type: 'Flows',
    apiVersion: '65.0',
    lastModifiedBy: 'R. Chen',
    lastModifiedDate: '2026-12-15 11:30',
    status: 'Active',
  },
  // Permission Sets
  {
    id: 'md-ps-01',
    apiName: 'Deploy_Studio_Admin_PS',
    label: 'Deploy Studio Admin',
    type: 'Permission Sets',
    apiVersion: '65.0',
    lastModifiedBy: 'K. Okafor',
    lastModifiedDate: '2026-12-14 17:00',
    status: 'Active',
  },
];

export const MOCK_NOTIFICATIONS = [
  {
    id: 'notif-1',
    title: 'Validation completed for Q4 Billing Release',
    detail: '42 components validated cleanly against Production Org (Demo).',
    time: '18m ago',
    type: 'success',
  },
  {
    id: 'notif-2',
    title: 'Apex test failure in Hotfix deployment',
    detail: 'OpportunityStageTriggerTest reported 1 assertion failure in UAT (Demo).',
    time: '3h ago',
    type: 'warning',
  },
  {
    id: 'notif-3',
    title: 'QA Integration Sandbox token expired',
    detail: 'Re-authentication placeholder state marked Disconnected (Demo).',
    time: '2d ago',
    type: 'info',
  },
];
