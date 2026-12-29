import { XMLParser } from 'fast-xml-parser';
import { toArray } from '../../integrations/salesforce/salesforceXml.service.js';

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  removeNSPrefix: true,
  parseTagValue: false,
  trimValues: true,
  processEntities: false,
});

const APEX_BUILTIN_TOKENS = new Set([
  'System', 'Database', 'Test', 'Schema', 'Limits', 'UserInfo', 'Auth',
  'RestContext', 'RestRequest', 'RestResponse', 'Http', 'HttpRequest',
  'HttpResponse', 'JSON', 'EncodingUtil', 'Crypto', 'Blob', 'String',
  'Integer', 'Long', 'Double', 'Decimal', 'Boolean', 'Date', 'Datetime',
  'Time', 'Id', 'Object', 'List', 'Set', 'Map', 'Exception', 'Math',
  'Pattern', 'Matcher', 'PageReference', 'ApexPages', 'Messaging',
  'Trigger', 'EventBus', 'FeatureManagement', 'Type', 'URL', 'Queueable',
  'Batchable', 'Schedulable', 'Future', 'AuraEnabled', 'InvocableMethod',
  'IsTest', 'TestVisible', 'Account', 'Contact', 'Opportunity', 'Lead',
  'Case', 'Task', 'Event', 'User', 'Profile', 'PermissionSet', 'Group',
  'SObject', 'RecordType', 'Note', 'Attachment', 'ContentVersion',
  'ContentDocumentLink', 'AsyncApexJob', 'CronTrigger',
]);

function stripApexCommentsAndStrings(code) {
  return String(code || '')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/\/\/[^\n]*/g, ' ');
}

function makeEdge(sourceType, sourceName, targetType, targetName, confidence, detectionMethod, evidence) {
  return {
    sourceType,
    sourceName,
    targetType,
    targetName,
    confidence,
    detectionMethod,
    evidence,
  };
}

/**
 * Parses static dependencies from ApexClass or ApexTrigger source code.
 */
export function parseApexDependencies(
  sourceType,
  sourceName,
  apexCode,
  knownApexClassMap = new Map()
) {
  if (!apexCode || typeof apexCode !== 'string') return [];

  const edges = [];
  const cleaned = stripApexCommentsAndStrings(apexCode);

  // Trigger target SObject: trigger Name on Object__c (...)
  if (sourceType === 'ApexTrigger') {
    const triggerMatch = cleaned.match(/\btrigger\s+[A-Za-z_]\w*\s+on\s+([A-Za-z_]\w*)/i);
    if (triggerMatch?.[1]?.endsWith('__c')) {
      edges.push(
        makeEdge(
          sourceType,
          sourceName,
          'CustomObject',
          triggerMatch[1],
          'Verified',
          'Apex Static Analysis',
          `Trigger declaration "on ${triggerMatch[1]}"`
        )
      );
    }
  }

  // System.Label.My_Label
  const labelRegex = /\bSystem\.Label\.([A-Za-z_]\w*)/g;
  let match;
  while ((match = labelRegex.exec(cleaned)) !== null) {
    edges.push(
      makeEdge(
        sourceType,
        sourceName,
        'CustomLabel',
        match[1],
        'Verified',
        'Apex Static Analysis',
        `Referenced via System.Label.${match[1]}`
      )
    );
  }

  // FeatureManagement.checkPermission('Perm_Name')
  const permRegex = /FeatureManagement\.checkPermission\s*\(\s*['"]([A-Za-z_]\w*)['"]\s*\)/g;
  while ((match = permRegex.exec(apexCode)) !== null) {
    edges.push(
      makeEdge(
        sourceType,
        sourceName,
        'CustomPermission',
        match[1],
        'Verified',
        'Apex Static Analysis',
        `Checked via FeatureManagement.checkPermission('${match[1]}')`
      )
    );
  }

  // Flow.Interview.My_Flow
  const flowRegex = /\bFlow\.Interview\.([A-Za-z_]\w*)/g;
  while ((match = flowRegex.exec(cleaned)) !== null) {
    edges.push(
      makeEdge(
        sourceType,
        sourceName,
        'Flow',
        match[1],
        'Verified',
        'Apex Static Analysis',
        `Invoked via Flow.Interview.${match[1]}`
      )
    );
  }

  // Custom Metadata Types (__mdt)
  const mdtRegex = /\b([A-Za-z_]\w*__mdt)\b/g;
  while ((match = mdtRegex.exec(cleaned)) !== null) {
    edges.push(
      makeEdge(
        sourceType,
        sourceName,
        'CustomObject',
        match[1],
        'Inferred',
        'Apex Static Analysis',
        `Custom Metadata Type reference ${match[1]}`
      )
    );
  }

  // Custom Objects (__c) and Object.Field__c
  const objFieldRegex = /\b([A-Za-z_]\w*(?:__c)?)\.([A-Za-z_]\w*__c)\b/g;
  const seenFields = new Set();
  while ((match = objFieldRegex.exec(cleaned)) !== null) {
    const obj = match[1];
    const field = match[2];
    // Only treat PascalCase or __c prefixes as SObject names (skip lowercase variable.Field__c unless resolved)
    if (obj.endsWith('__c') || /^[A-Z]/.test(obj)) {
      const fullField = `${obj}.${field}`;
      if (!seenFields.has(fullField)) {
        seenFields.add(fullField);
        edges.push(
          makeEdge(
            sourceType,
            sourceName,
            'CustomField',
            fullField,
            'Inferred',
            'Apex Static Analysis',
            `Field reference ${fullField} in Apex`
          )
        );
      }
      if (obj.endsWith('__c')) {
        edges.push(
          makeEdge(
            sourceType,
            sourceName,
            'CustomObject',
            obj,
            'Inferred',
            'Apex Static Analysis',
            `Custom object reference ${obj} in Apex`
          )
        );
      }
    }
  }

  // Inline SOQL field extraction: [SELECT Id, Custom_Field__c FROM Custom_Obj__c ...]
  const soqlRegex = /\[\s*SELECT\s+([\s\S]*?)\s+FROM\s+([A-Za-z_]\w*)/gi;
  while ((match = soqlRegex.exec(cleaned)) !== null) {
    const selectClause = match[1];
    const fromObj = match[2];
    const customFields = selectClause.match(/\b([A-Za-z_]\w*__c)\b/g) || [];
    for (const fld of customFields) {
      if (fld.toLowerCase() === fromObj.toLowerCase()) continue;
      edges.push(
        makeEdge(
          sourceType,
          sourceName,
          'CustomField',
          `${fromObj}.${fld}`,
          'Inferred',
          'Apex Static Analysis',
          `SOQL SELECT field "${fld}" on ${fromObj}`
        )
      );
    }
  }

  // Constructor field assignments: new Custom_Obj__c(Field__c = ...)
  const ctorRegex = /\bnew\s+([A-Za-z_]\w*__c)\s*\(([^)]*)\)/g;
  while ((match = ctorRegex.exec(cleaned)) !== null) {
    const objName = match[1];
    const argsBlock = match[2];
    const assignedFields = argsBlock.match(/\b([A-Za-z_]\w*__c)\s*=/g) || [];
    for (const rawFld of assignedFields) {
      const fld = rawFld.replace(/\s*=$/, '');
      edges.push(
        makeEdge(
          sourceType,
          sourceName,
          'CustomField',
          `${objName}.${fld}`,
          'Inferred',
          'Apex Static Analysis',
          `Constructor assignment "${objName}.${fld}"`
        )
      );
    }
  }

  // Standalone CustomObject__c references (e.g., List<Invoice__c>, SELECT ... FROM Invoice__c)
  const objRegex = /\b([A-Z][A-Za-z0-9_]*__c)\b/g;
  while ((match = objRegex.exec(cleaned)) !== null) {
    edges.push(
      makeEdge(
        sourceType,
        sourceName,
        'CustomObject',
        match[1],
        'Inferred',
        'Apex Static Analysis',
        `Custom object token ${match[1]} in Apex`
      )
    );
  }

  // ApexClass references matched against known org Apex classes
  if (knownApexClassMap.size > 0) {
    const identRegex = /\b([A-Z][A-Za-z0-9_]{2,})\b/g;
    while ((match = identRegex.exec(cleaned)) !== null) {
      const token = match[1];
      if (
        token === sourceName ||
        APEX_BUILTIN_TOKENS.has(token) ||
        token.endsWith('__c') ||
        token.endsWith('__mdt')
      ) {
        continue;
      }
      const matchedClass = knownApexClassMap.get(token.toLowerCase());
      if (matchedClass && matchedClass !== sourceName) {
        edges.push(
          makeEdge(
            sourceType,
            sourceName,
            'ApexClass',
            matchedClass,
            'Inferred',
            'Apex Static Analysis',
            `Identifier "${matchedClass}" matched against org ApexClass inventory`
          )
        );
      }
    }
  }

  return edges;
}

/**
 * Parses dependencies from Salesforce Flow XML.
 */
export function parseFlowDependencies(flowFullName, flowXml) {
  if (!flowXml || typeof flowXml !== 'string') return [];

  let parsed;
  try {
    parsed = xmlParser.parse(flowXml);
  } catch {
    return [];
  }

  const flow = parsed?.Flow;
  if (!flow) return [];

  const edges = [];

  // Subflows
  for (const sub of toArray(flow.subflows)) {
    if (sub?.flowName) {
      edges.push(
        makeEdge(
          'Flow',
          flowFullName,
          'Flow',
          sub.flowName,
          'Verified',
          'Flow XML Parser',
          `<subflows><flowName>${sub.flowName}</flowName>`
        )
      );
    }
  }

  // Action Calls (Invocable Apex & Email Alerts)
  for (const act of toArray(flow.actionCalls)) {
    if (!act?.actionName) continue;
    if (act.actionType === 'apex') {
      edges.push(
        makeEdge(
          'Flow',
          flowFullName,
          'ApexClass',
          act.actionName,
          'Verified',
          'Flow XML Parser',
          `<actionCalls> Apex action "${act.actionName}"`
        )
      );
    } else if (act.actionType === 'emailAlert') {
      edges.push(
        makeEdge(
          'Flow',
          flowFullName,
          'WorkflowAlert',
          act.actionName,
          'Verified',
          'Flow XML Parser',
          `<actionCalls> emailAlert "${act.actionName}"`
        )
      );
    }
  }

  // Start trigger object
  const startObject = flow.start?.object;
  if (startObject && String(startObject).endsWith('__c')) {
    edges.push(
      makeEdge(
        'Flow',
        flowFullName,
        'CustomObject',
        startObject,
        'Verified',
        'Flow XML Parser',
        `<start><object>${startObject}</object>`
      )
    );
  }

  // Record Lookups / Creates / Updates / Deletes
  for (const section of [
    'recordLookups',
    'recordCreates',
    'recordUpdates',
    'recordDeletes',
  ]) {
    for (const node of toArray(flow[section])) {
      const obj = node?.object;
      if (obj && String(obj).endsWith('__c')) {
        edges.push(
          makeEdge(
            'Flow',
            flowFullName,
            'CustomObject',
            obj,
            'Verified',
            'Flow XML Parser',
            `<${section}><object>${obj}</object>`
          )
        );
      }

      if (obj) {
        const fieldRefs = [
          ...toArray(node.filters).map((f) => f?.field),
          ...toArray(node.inputAssignments).map((a) => a?.field),
          ...toArray(node.queriedFields),
        ].filter(Boolean);

        for (const field of fieldRefs) {
          if (String(field).endsWith('__c')) {
            edges.push(
              makeEdge(
                'Flow',
                flowFullName,
                'CustomField',
                `${obj}.${field}`,
                'Verified',
                'Flow XML Parser',
                `<${section}> field "${obj}.${field}"`
              )
            );
          }
        }
      }
    }
  }

  // Formula / text references to $Label.Name and $Permission.Name
  const labelRegex = /\$Label\.([A-Za-z_]\w*)/g;
  let m;
  while ((m = labelRegex.exec(flowXml)) !== null) {
    edges.push(
      makeEdge(
        'Flow',
        flowFullName,
        'CustomLabel',
        m[1],
        'Verified',
        'Flow XML Parser',
        `Formula/element reference $Label.${m[1]}`
      )
    );
  }

  const permRegex = /\$Permission\.([A-Za-z_]\w*)/g;
  while ((m = permRegex.exec(flowXml)) !== null) {
    edges.push(
      makeEdge(
        'Flow',
        flowFullName,
        'CustomPermission',
        m[1],
        'Verified',
        'Flow XML Parser',
        `Formula/element reference $Permission.${m[1]}`
      )
    );
  }

  return edges;
}

/**
 * Parses @salesforce/* module imports from Lightning Web Component JS/XML files.
 */
export function parseLwcDependencies(bundleName, sourceText) {
  if (!sourceText || typeof sourceText !== 'string') return [];
  const edges = [];

  const apexImportRegex = /@salesforce\/apex\/([A-Za-z_]\w*)\./g;
  let m;
  while ((m = apexImportRegex.exec(sourceText)) !== null) {
    edges.push(
      makeEdge(
        'LightningComponentBundle',
        bundleName,
        'ApexClass',
        m[1],
        'Verified',
        'LWC Import Parser',
        `Imported @salesforce/apex/${m[1]}`
      )
    );
  }

  const schemaRegex = /@salesforce\/schema\/([A-Za-z_]\w*)(?:\.([A-Za-z_]\w*))?/g;
  while ((m = schemaRegex.exec(sourceText)) !== null) {
    const obj = m[1];
    const field = m[2];
    if (obj.endsWith('__c')) {
      edges.push(
        makeEdge(
          'LightningComponentBundle',
          bundleName,
          'CustomObject',
          obj,
          'Verified',
          'LWC Import Parser',
          `Imported @salesforce/schema/${obj}`
        )
      );
    }
    if (field && field.endsWith('__c')) {
      edges.push(
        makeEdge(
          'LightningComponentBundle',
          bundleName,
          'CustomField',
          `${obj}.${field}`,
          'Verified',
          'LWC Import Parser',
          `Imported @salesforce/schema/${obj}.${field}`
        )
      );
    }
  }

  const labelRegex = /@salesforce\/label\/c\.([A-Za-z_]\w*)/g;
  while ((m = labelRegex.exec(sourceText)) !== null) {
    edges.push(
      makeEdge(
        'LightningComponentBundle',
        bundleName,
        'CustomLabel',
        m[1],
        'Verified',
        'LWC Import Parser',
        `Imported @salesforce/label/c.${m[1]}`
      )
    );
  }

  const permRegex = /@salesforce\/customPermission\/([A-Za-z_]\w*)/g;
  while ((m = permRegex.exec(sourceText)) !== null) {
    edges.push(
      makeEdge(
        'LightningComponentBundle',
        bundleName,
        'CustomPermission',
        m[1],
        'Verified',
        'LWC Import Parser',
        `Imported @salesforce/customPermission/${m[1]}`
      )
    );
  }

  return edges;
}

/**
 * Parses FlowDefinition XML to link it to its active or base Flow version.
 */
export function parseFlowDefinitionDependencies(flowDefFullName, flowDefXml) {
  if (!flowDefXml || typeof flowDefXml !== 'string') return [];

  let parsed;
  try {
    parsed = xmlParser.parse(flowDefXml);
  } catch {
    return [];
  }

  const def = parsed?.FlowDefinition;
  if (!def) return [];

  const activeVer = Number.parseInt(String(def.activeVersionNumber || ''), 10);
  if (Number.isFinite(activeVer) && activeVer > 0) {
    return [
      makeEdge(
        'FlowDefinition',
        flowDefFullName,
        'Flow',
        `${flowDefFullName}-${activeVer}`,
        'Verified',
        'FlowDefinition XML Parser',
        `<activeVersionNumber>${activeVer}</activeVersionNumber>`
      ),
    ];
  }

  return [
    makeEdge(
      'FlowDefinition',
      flowDefFullName,
      'Flow',
      flowDefFullName,
      'Inferred',
      'FlowDefinition XML Parser',
      `FlowDefinition targets Flow "${flowDefFullName}" (no active version number)`
    ),
  ];
}

/**
 * Parses dependencies from PermissionSet or Profile XML.
 */
export function parsePermissionDependencies(sourceType, sourceName, xmlText) {
  if (!xmlText || typeof xmlText !== 'string') return [];

  let parsed;
  try {
    parsed = xmlParser.parse(xmlText);
  } catch {
    return [];
  }

  const root = parsed?.PermissionSet || parsed?.Profile;
  if (!root) return [];

  const edges = [];

  for (const cls of toArray(root.classAccesses)) {
    if (cls?.apexClass) {
      edges.push(
        makeEdge(
          sourceType,
          sourceName,
          'ApexClass',
          cls.apexClass,
          'Verified',
          'PermissionSet XML Parser',
          `<classAccesses><apexClass>${cls.apexClass}</apexClass>`
        )
      );
    }
  }

  for (const page of toArray(root.pageAccesses)) {
    if (page?.apexPage) {
      edges.push(
        makeEdge(
          sourceType,
          sourceName,
          'ApexPage',
          page.apexPage,
          'Verified',
          'PermissionSet XML Parser',
          `<pageAccesses><apexPage>${page.apexPage}</apexPage>`
        )
      );
    }
  }

  for (const flow of toArray(root.flowAccesses)) {
    if (flow?.flow) {
      edges.push(
        makeEdge(
          sourceType,
          sourceName,
          'Flow',
          flow.flow,
          'Verified',
          'PermissionSet XML Parser',
          `<flowAccesses><flow>${flow.flow}</flow>`
        )
      );
    }
  }

  for (const perm of toArray(root.customPermissions)) {
    if (perm?.name) {
      edges.push(
        makeEdge(
          sourceType,
          sourceName,
          'CustomPermission',
          perm.name,
          'Verified',
          'PermissionSet XML Parser',
          `<customPermissions><name>${perm.name}</name>`
        )
      );
    }
  }

  for (const objPerm of toArray(root.objectPermissions)) {
    if (objPerm?.object && String(objPerm.object).endsWith('__c')) {
      edges.push(
        makeEdge(
          sourceType,
          sourceName,
          'CustomObject',
          objPerm.object,
          'Verified',
          'PermissionSet XML Parser',
          `<objectPermissions><object>${objPerm.object}</object>`
        )
      );
    }
  }

  for (const fldPerm of toArray(root.fieldPermissions)) {
    if (fldPerm?.field && String(fldPerm.field).includes('__c')) {
      edges.push(
        makeEdge(
          sourceType,
          sourceName,
          'CustomField',
          fldPerm.field,
          'Verified',
          'PermissionSet XML Parser',
          `<fieldPermissions><field>${fldPerm.field}</field>`
        )
      );
    }
  }

  for (const appVis of toArray(root.applicationVisibilities)) {
    if (appVis?.application && !String(appVis.application).startsWith('standard__')) {
      edges.push(
        makeEdge(
          sourceType,
          sourceName,
          'CustomApplication',
          appVis.application,
          'Inferred',
          'PermissionSet XML Parser',
          `<applicationVisibilities><application>${appVis.application}</application>`
        )
      );
    }
  }

  return edges;
}

/**
 * Parses structural & relationship dependencies for CustomField, ValidationRule,
 * CustomObject, Layout, and FlexiPage metadata.
 */
export function parseSchemaAndUiDependencies(sourceType, sourceName, xmlText) {
  const edges = [];

  // Structural parent object for Object.Child names (CustomField, ValidationRule, RecordType, ListView, CompactLayout, FieldSet)
  if (
    [
      'CustomField',
      'ValidationRule',
      'RecordType',
      'ListView',
      'CompactLayout',
      'FieldSet',
      'WebLink',
      'Index',
      'SharingReason',
      'BusinessProcess',
    ].includes(sourceType) &&
    sourceName.includes('.')
  ) {
    const parentObj = sourceName.split('.')[0];
    if (parentObj.endsWith('__c')) {
      edges.push(
        makeEdge(
          sourceType,
          sourceName,
          'CustomObject',
          parentObj,
          'Verified',
          'XML Parser',
          `Parent custom object "${parentObj}"`
        )
      );
    }
  }

  if (!xmlText || typeof xmlText !== 'string') return edges;

  let parsed;
  try {
    parsed = xmlParser.parse(xmlText);
  } catch {
    return edges;
  }

  // CustomObject / CustomField XML
  const customObj = parsed?.CustomObject;
  if (customObj) {
    for (const fld of toArray(customObj.fields)) {
      if (fld?.referenceTo && String(fld.referenceTo).endsWith('__c')) {
        edges.push(
          makeEdge(
            sourceType,
            sourceName,
            'CustomObject',
            fld.referenceTo,
            'Verified',
            'XML Parser',
            `<referenceTo>${fld.referenceTo}</referenceTo>`
          )
        );
      }
    }
  }

  const customField = parsed?.CustomField;
  if (customField?.referenceTo && String(customField.referenceTo).endsWith('__c')) {
    edges.push(
      makeEdge(
        sourceType,
        sourceName,
        'CustomObject',
        customField.referenceTo,
        'Verified',
        'XML Parser',
        `<referenceTo>${customField.referenceTo}</referenceTo>`
      )
    );
  }

  // FlexiPage XML (LWC & Flows embedded on Lightning Pages)
  const flexiPage = parsed?.FlexiPage;
  if (flexiPage) {
    for (const region of toArray(flexiPage.flexiPageRegions)) {
      for (const itemInst of toArray(region.itemInstances)) {
        const compName = itemInst?.componentInstance?.componentName;
        if (compName && String(compName).startsWith('c:')) {
          const lwcName = String(compName).slice(2);
          edges.push(
            makeEdge(
              sourceType,
              sourceName,
              'LightningComponentBundle',
              lwcName,
              'Inferred',
              'XML Parser',
              `<componentName>${compName}</componentName>`
            )
          );
        }
      }
    }
  }

  // Formula field references (__c tokens inside <formula> or <errorConditionFormula>)
  const formulaMatches = xmlText.match(/<(?:formula|errorConditionFormula)>([\s\S]*?)<\/(?:formula|errorConditionFormula)>/g) || [];
  for (const block of formulaMatches) {
    const fieldTokens = block.match(/\b([A-Za-z_]\w*__c)\b/g) || [];
    const parentObj = sourceName.includes('.') ? sourceName.split('.')[0] : null;
    for (const tok of fieldTokens) {
      if (parentObj) {
        edges.push(
          makeEdge(
            sourceType,
            sourceName,
            'CustomField',
            `${parentObj}.${tok}`,
            'Inferred',
            'XML Parser',
            `Formula references custom field ${tok}`
          )
        );
      }
    }
  }

  return edges;
}
