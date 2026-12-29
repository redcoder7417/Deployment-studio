/**
 * DS-010 Dependency Graph & Topological Layering Engine.
 *
 * Transforms persisted DS-009 dependency edges into:
 * - Normalized graph nodes & edges preserving Verified / Inferred / Unknown confidence
 * - Circular dependency detection via Tarjan's Strongly Connected Components (SCC)
 * - Ordered deployment layers via Kahn's longest-path topological layering on the condensed DAG
 *   (in deployment order, target prerequisites appear in earlier layers than dependents)
 */

function makeNodeId(metadataType, fullName) {
  return `${metadataType}::${String(fullName || '').trim().toLowerCase()}`;
}

/**
 * Tarjan's algorithm to detect Strongly Connected Components (cycles).
 * Returns SCCs with >1 node (actual cycles).
 */
function findStronglyConnectedComponents(nodeIds, adjMap) {
  let index = 0;
  const indices = new Map();
  const lowlink = new Map();
  const stack = [];
  const onStack = new Set();
  const sccs = [];

  function strongConnect(v) {
    indices.set(v, index);
    lowlink.set(v, index);
    index += 1;
    stack.push(v);
    onStack.add(v);

    const neighbors = adjMap.get(v) || [];
    for (const w of neighbors) {
      if (!indices.has(w)) {
        strongConnect(w);
        lowlink.set(v, Math.min(lowlink.get(v), lowlink.get(w)));
      } else if (onStack.has(w)) {
        lowlink.set(v, Math.min(lowlink.get(v), indices.get(w)));
      }
    }

    if (lowlink.get(v) === indices.get(v)) {
      const component = [];
      let w;
      do {
        w = stack.pop();
        onStack.delete(w);
        component.push(w);
      } while (w !== v);
      sccs.push(component);
    }
  }

  for (const id of nodeIds) {
    if (!indices.has(id)) {
      strongConnect(id);
    }
  }

  return sccs;
}

/**
 * Builds a complete dependency graph, cycle report, and ordered deployment layers
 * from a persisted DS-009 dependency analysis object.
 */
export function buildDependencyGraph(analysis) {
  if (!analysis) {
    throw new Error('Dependency analysis record is required to build a graph.');
  }

  const rootComponents = analysis.rootComponents || [];
  const rawEdges = analysis.edges || [];

  const nodesMap = new Map();

  const ensureNode = (
    metadataType,
    fullName,
    {
      isRoot = false,
      inPackage = false,
      existsInTargetOrg = null,
      missingStatus = null,
    } = {}
  ) => {
    const id = makeNodeId(metadataType, fullName);
    const existing = nodesMap.get(id);
    if (existing) {
      if (isRoot) existing.isRoot = true;
      if (inPackage) {
        existing.inPackage = true;
        existing.missingStatus = 'In Package';
      }
      if (
        existsInTargetOrg !== null &&
        existing.existsInTargetOrg === null
      ) {
        existing.existsInTargetOrg = existsInTargetOrg;
      }
      if (!existing.missingStatus && missingStatus) {
        existing.missingStatus = missingStatus;
      }
      return existing;
    }

    const node = {
      id,
      metadataType,
      fullName,
      isRoot,
      inPackage,
      existsInTargetOrg,
      missingStatus:
        missingStatus || (inPackage ? 'In Package' : 'In Target Org'),
      dependsOnCount: 0,
      usedByCount: 0,
      inCycle: false,
      cycleGroupId: null,
      deploymentLayer: null,
    };
    nodesMap.set(id, node);
    return node;
  };

  for (const root of rootComponents) {
    ensureNode(root.metadataType, root.fullName, {
      isRoot: true,
      inPackage: true,
      missingStatus: 'In Package',
    });
  }

  const graphEdges = [];
  const edgeDedup = new Set();

  for (const edge of rawEdges) {
    const sourceNode = ensureNode(edge.sourceType, edge.sourceName);
    const isUnknownTarget =
      edge.targetType === 'Unknown' || edge.confidence === 'Unknown';

    const targetNode = ensureNode(edge.targetType, edge.targetName, {
      inPackage: Boolean(edge.inPackage),
      existsInTargetOrg:
        edge.existsInTargetOrg === undefined ? null : edge.existsInTargetOrg,
      missingStatus: edge.missingStatus || (isUnknownTarget ? 'Unverified' : 'Missing'),
    });

    if (sourceNode.id === targetNode.id) {
      continue;
    }

    const edgeKey = `${sourceNode.id}->${targetNode.id}`;
    if (edgeDedup.has(edgeKey)) continue;
    edgeDedup.add(edgeKey);

    sourceNode.dependsOnCount += 1;
    targetNode.usedByCount += 1;

    graphEdges.push({
      id: edge.id || edgeKey,
      sourceId: sourceNode.id,
      targetId: targetNode.id,
      sourceType: edge.sourceType,
      sourceName: edge.sourceName,
      targetType: edge.targetType,
      targetName: edge.targetName,
      confidence: edge.confidence,
      detectionMethod: edge.detectionMethod,
      evidence: edge.evidence || '',
      inPackage: Boolean(edge.inPackage),
      existsInTargetOrg:
        edge.existsInTargetOrg === undefined ? null : edge.existsInTargetOrg,
      missingStatus: edge.missingStatus,
      isUnknown: isUnknownTarget,
      inCycle: false,
      cycleGroupId: null,
    });
  }

  // Filter real (non-Unknown) component nodes for cycle detection & deployment ordering
  const realNodeIds = Array.from(nodesMap.values())
    .filter((n) => n.metadataType !== 'Unknown')
    .map((n) => n.id);

  // Adjacency for cycle detection: source -> target (dependency direction)
  const depAdj = new Map();
  for (const id of realNodeIds) depAdj.set(id, []);
  for (const e of graphEdges) {
    if (e.isUnknown) continue;
    if (depAdj.has(e.sourceId) && depAdj.has(e.targetId)) {
      depAdj.get(e.sourceId).push(e.targetId);
    }
  }

  // 1. Detect circular dependencies via Tarjan SCC
  const rawSccs = findStronglyConnectedComponents(realNodeIds, depAdj);
  const nodeToSccId = new Map();
  const sccNodesMap = new Map();
  const cycles = [];

  rawSccs.forEach((componentIds, idx) => {
    const sccId = `scc-${idx}`;
    sccNodesMap.set(sccId, componentIds);
    for (const nodeId of componentIds) {
      nodeToSccId.set(nodeId, sccId);
    }

    if (componentIds.length > 1) {
      const cycleId = `cycle-${cycles.length + 1}`;
      const cycleSet = new Set(componentIds);

      for (const nodeId of componentIds) {
        const node = nodesMap.get(nodeId);
        if (node) {
          node.inCycle = true;
          node.cycleGroupId = cycleId;
        }
      }

      const cycleEdgeIds = [];
      for (const e of graphEdges) {
        if (cycleSet.has(e.sourceId) && cycleSet.has(e.targetId)) {
          e.inCycle = true;
          e.cycleGroupId = cycleId;
          cycleEdgeIds.push(e.id);
        }
      }

      const compSummaries = componentIds
        .map((id) => nodesMap.get(id))
        .filter(Boolean)
        .sort((a, b) => a.fullName.localeCompare(b.fullName))
        .map((n) => ({
          id: n.id,
          metadataType: n.metadataType,
          fullName: n.fullName,
          missingStatus: n.missingStatus,
        }));

      cycles.push({
        cycleId,
        nodeIds: componentIds,
        edgeIds: cycleEdgeIds,
        components: compSummaries,
        description: `Mutual dependency cycle involving ${compSummaries
          .map((c) => `${c.metadataType}:${c.fullName}`)
          .join(' ↔ ')}`,
        recommendation:
          'Deploy cyclic components together in a single Salesforce Metadata API package, or refactor shared references into an independent class/interface.',
      });
    }
  });

  // 2. Build condensed DAG in DEPLOYMENT PREREQUISITE order:
  // If `source` depends on `target`, `target` MUST deploy before `source` (edge: scc(target) -> scc(source)).
  const sccPrereqOut = new Map();
  const sccInDegree = new Map();
  for (const sccId of sccNodesMap.keys()) {
    sccPrereqOut.set(sccId, new Set());
    sccInDegree.set(sccId, 0);
  }

  for (const e of graphEdges) {
    if (e.isUnknown) continue;
    const srcScc = nodeToSccId.get(e.sourceId);
    const tgtScc = nodeToSccId.get(e.targetId);
    if (!srcScc || !tgtScc || srcScc === tgtScc) continue;

    // Prerequisite `tgtScc` -> dependent `srcScc`
    if (!sccPrereqOut.get(tgtScc).has(srcScc)) {
      sccPrereqOut.get(tgtScc).add(srcScc);
      sccInDegree.set(srcScc, sccInDegree.get(srcScc) + 1);
    }
  }

  // 3. Kahn's topological layering (longest path depth from prerequisite roots)
  const sccLayer = new Map();
  const queue = [];

  for (const [sccId, deg] of sccInDegree.entries()) {
    if (deg === 0) {
      sccLayer.set(sccId, 1);
      queue.push(sccId);
    }
  }

  while (queue.length > 0) {
    const curr = queue.shift();
    const currLayer = sccLayer.get(curr) || 1;
    for (const nextScc of sccPrereqOut.get(curr) || []) {
      const candidateLayer = currLayer + 1;
      if ((sccLayer.get(nextScc) || 0) < candidateLayer) {
        sccLayer.set(nextScc, candidateLayer);
      }
      const nextDeg = sccInDegree.get(nextScc) - 1;
      sccInDegree.set(nextScc, nextDeg);
      if (nextDeg === 0) {
        queue.push(nextScc);
      }
    }
  }

  // Group nodes into ordered deployment layers
  const layerBuckets = new Map();
  for (const [sccId, memberIds] of sccNodesMap.entries()) {
    const layerNum = sccLayer.get(sccId) || 1;
    if (!layerBuckets.has(layerNum)) {
      layerBuckets.set(layerNum, []);
    }
    for (const nodeId of memberIds) {
      const node = nodesMap.get(nodeId);
      if (node) {
        node.deploymentLayer = layerNum;
        layerBuckets.get(layerNum).push(node);
      }
    }
  }

  const maxLayer = layerBuckets.size > 0 ? Math.max(...layerBuckets.keys()) : 0;
  const deploymentLayers = Array.from(layerBuckets.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([layer, layerNodes]) => {
      const sortedNodes = [...layerNodes].sort(
        (a, b) =>
          a.metadataType.localeCompare(b.metadataType) ||
          a.fullName.localeCompare(b.fullName)
      );
      const hasCycle = sortedNodes.some((n) => n.inCycle);
      const missingCount = sortedNodes.filter(
        (n) => !n.inPackage && n.missingStatus === 'Missing'
      ).length;

      let roleLabel = 'Dependent Components';
      if (layer === 1 && maxLayer > 1) {
        roleLabel = 'Foundation Prerequisites (Deploy First)';
      } else if (layer === 1 && maxLayer === 1) {
        roleLabel = 'Standalone / Parallel Components';
      } else if (layer === maxLayer) {
        roleLabel = 'Top-Level Consumers (Deploy Last)';
      } else {
        roleLabel = `Intermediate Layer ${layer}`;
      }

      return {
        layer,
        label: `Layer ${layer}`,
        role: roleLabel,
        hasCycle,
        missingCount,
        components: sortedNodes,
      };
    });

  const nodes = Array.from(nodesMap.values()).sort((a, b) => {
    const la = a.deploymentLayer ?? Number.MAX_SAFE_INTEGER;
    const lb = b.deploymentLayer ?? Number.MAX_SAFE_INTEGER;
    if (la !== lb) return la - lb;
    return (
      a.metadataType.localeCompare(b.metadataType) ||
      a.fullName.localeCompare(b.fullName)
    );
  });

  const unknownNodes = nodes.filter((n) => n.metadataType === 'Unknown');

  return {
    analysisId: analysis.analysisId,
    packageId: analysis.packageId || null,
    packageName: analysis.packageName || null,
    sourceOrg: analysis.sourceOrg,
    targetOrg: analysis.targetOrg || null,
    status: analysis.status,
    warnings: analysis.warnings || [],
    createdAt: analysis.createdAt,
    summary: {
      totalNodes: realNodeIds.length,
      unknownPlaceholderNodes: unknownNodes.length,
      totalEdges: graphEdges.length,
      verifiedEdges: graphEdges.filter((e) => e.confidence === 'Verified').length,
      inferredEdges: graphEdges.filter((e) => e.confidence === 'Inferred').length,
      unknownEdges: graphEdges.filter((e) => e.confidence === 'Unknown').length,
      cycleCount: cycles.length,
      layerCount: deploymentLayers.length,
      missingFromPackageCount: nodes.filter(
        (n) => n.metadataType !== 'Unknown' && !n.inPackage && n.missingStatus !== 'Unverified'
      ).length,
    },
    nodes,
    edges: graphEdges,
    cycles,
    deploymentLayers,
  };
}
