// Pure dependency graph, cycle/depth validator, and topological evaluator
// for field-to-variable assignments (supports up to MAX_VAR_NESTING_DEPTH levels).

export const MAX_VAR_NESTING_DEPTH = 5;

export function normalizeVarName(name) {
  return typeof name === "string" ? name.trim() : "";
}

export function extractVarRefs(segments) {
  if (!Array.isArray(segments) || segments.length === 0) return [];
  const seen = new Set();
  const refs = [];
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    if (!seg || seg.type !== "variable") continue;
    const name = normalizeVarName(seg.value);
    if (name && !seen.has(name)) {
      seen.add(name);
      refs.push(name);
    }
  }
  return refs;
}

/**
 * Builds a single-writer producer map from collected field nodes.
 * Each node: { ownerKey, smartConfig: { segments, assignToVar } }
 */
export function buildProducerMap(nodes, validVarNames = null) {
  const producers = Object.create(null);
  const duplicates = [];

  if (!Array.isArray(nodes)) return { producers, duplicates };

  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    if (!node || !node.smartConfig) continue;
    const targetVar = normalizeVarName(node.smartConfig.assignToVar);
    if (!targetVar) continue;
    if (validVarNames && !validVarNames.has(targetVar)) continue;

    if (Object.prototype.hasOwnProperty.call(producers, targetVar)) {
      duplicates.push({ varName: targetVar, ownerKey: node.ownerKey });
      continue;
    }

    const segments = Array.isArray(node.smartConfig.segments) ? node.smartConfig.segments : [];
    producers[targetVar] = {
      varName: targetVar,
      ownerKey: node.ownerKey,
      segments,
      refs: extractVarRefs(segments),
    };
  }

  return { producers, duplicates };
}

/**
 * Deterministic O(V + E) graph analysis:
 * - Base (non-produced) variable has nesting depth 0.
 * - Derived variable produced by a field has depth = 1 + max(depth(ref) for ref in refs).
 * - Valid graphs must be acyclic and have depth <= maxDepth for every derived variable.
 */
export function analyzeVarGraph(producers, maxDepth = MAX_VAR_NESTING_DEPTH) {
  const names = Object.keys(producers || {});
  const state = Object.create(null); // 0/undef = unvisited, 1 = visiting, 2 = visited
  const depths = Object.create(null);
  const cycleVars = new Set();
  const exceededVars = new Set();
  const topoOrder = [];
  const stack = [];
  let firstCyclePath = null;

  function dfs(varName) {
    if (!Object.prototype.hasOwnProperty.call(producers, varName)) {
      return 0;
    }
    if (state[varName] === 2) {
      return depths[varName];
    }
    if (state[varName] === 1) {
      const startIdx = stack.indexOf(varName);
      const cycleSlice = startIdx >= 0 ? stack.slice(startIdx).concat(varName) : [varName, varName];
      if (!firstCyclePath) firstCyclePath = cycleSlice;
      for (let i = 0; i < cycleSlice.length; i++) {
        cycleVars.add(cycleSlice[i]);
      }
      return Infinity;
    }

    state[varName] = 1;
    stack.push(varName);

    const prod = producers[varName];
    const refs = (prod && prod.refs) || [];
    let maxChildDepth = 0;
    let hitCycle = false;

    for (let i = 0; i < refs.length; i++) {
      const refName = refs[i];
      if (refName === varName) {
        hitCycle = true;
        cycleVars.add(varName);
        if (!firstCyclePath) firstCyclePath = [varName, varName];
        continue;
      }
      const childDepth = dfs(refName);
      if (childDepth === Infinity) {
        hitCycle = true;
      } else if (childDepth > maxChildDepth) {
        maxChildDepth = childDepth;
      }
    }

    stack.pop();
    state[varName] = 2;

    if (hitCycle) {
      depths[varName] = Infinity;
      cycleVars.add(varName);
      return Infinity;
    }

    const depth = maxChildDepth + 1;
    depths[varName] = depth;
    if (depth > maxDepth) {
      exceededVars.add(varName);
    } else {
      topoOrder.push(varName);
    }
    return depth;
  }

  for (let i = 0; i < names.length; i++) {
    dfs(names[i]);
  }

  let maxFiniteDepth = 0;
  for (let i = 0; i < names.length; i++) {
    const d = depths[names[i]];
    if (typeof d === "number" && isFinite(d) && d > maxFiniteDepth) {
      maxFiniteDepth = d;
    }
  }

  return {
    depths,
    cycleVars,
    exceededVars,
    topoOrder,
    maxDepth: maxFiniteDepth,
    firstCyclePath,
    ok: cycleVars.size === 0 && exceededVars.size === 0,
  };
}

/**
 * Validates a proposed edit to a field's `assignToVar` and/or `segments`
 * BEFORE mutating live editor state.
 */
export function validateFieldBinding(
  nodes,
  targetOwnerKey,
  candidateAssignVar,
  candidateSegments,
  validVarNames = null,
  maxDepth = MAX_VAR_NESTING_DEPTH
) {
  const assignVar = normalizeVarName(candidateAssignVar);
  const segs = Array.isArray(candidateSegments) ? candidateSegments : [];

  if (assignVar && validVarNames && !validVarNames.has(assignVar)) {
    return {
      valid: false,
      code: "missing_var",
      message: `变量「${assignVar}」不存在`,
      depth: 0,
    };
  }

  // Build candidate producer map replacing only targetOwnerKey's binding
  const producers = Object.create(null);
  let targetIncluded = false;

  if (Array.isArray(nodes)) {
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i];
      if (!node) continue;
      if (node.ownerKey === targetOwnerKey) {
        targetIncluded = true;
        if (!assignVar) continue;
        if (Object.prototype.hasOwnProperty.call(producers, assignVar)) {
          return {
            valid: false,
            code: "already_bound",
            message: `变量「${assignVar}」已被其他字段绑定`,
            depth: 0,
          };
        }
        producers[assignVar] = {
          varName: assignVar,
          ownerKey: targetOwnerKey,
          segments: segs,
          refs: extractVarRefs(segs),
        };
      } else if (node.smartConfig) {
        const otherVar = normalizeVarName(node.smartConfig.assignToVar);
        if (!otherVar) continue;
        if (validVarNames && !validVarNames.has(otherVar)) continue;
        if (otherVar === assignVar) {
          return {
            valid: false,
            code: "already_bound",
            message: `变量「${assignVar}」已被其他字段绑定`,
            depth: 0,
          };
        }
        if (!Object.prototype.hasOwnProperty.call(producers, otherVar)) {
          const otherSegs = Array.isArray(node.smartConfig.segments) ? node.smartConfig.segments : [];
          producers[otherVar] = {
            varName: otherVar,
            ownerKey: node.ownerKey,
            segments: otherSegs,
            refs: extractVarRefs(otherSegs),
          };
        }
      }
    }
  }

  if (!targetIncluded && assignVar) {
    if (Object.prototype.hasOwnProperty.call(producers, assignVar)) {
      return {
        valid: false,
        code: "already_bound",
        message: `变量「${assignVar}」已被其他字段绑定`,
        depth: 0,
      };
    }
    producers[assignVar] = {
      varName: assignVar,
      ownerKey: targetOwnerKey,
      segments: segs,
      refs: extractVarRefs(segs),
    };
  }

  if (assignVar) {
    const refs = extractVarRefs(segs);
    if (refs.includes(assignVar)) {
      return {
        valid: false,
        code: "self_cycle",
        message: `不能引用自身所赋值的变量「${assignVar}」（会形成循环引用）`,
        depth: Infinity,
      };
    }
  }

  const analysis = analyzeVarGraph(producers, maxDepth);
  if (analysis.cycleVars.size > 0) {
    const pathText = analysis.firstCyclePath ? analysis.firstCyclePath.join(" → ") : "";
    return {
      valid: false,
      code: "cycle",
      message: pathText ? `检测到变量循环引用（${pathText}），已阻止绑定` : "检测到变量循环引用，已阻止绑定",
      depth: Infinity,
      analysis,
    };
  }

  if (analysis.exceededVars.size > 0) {
    return {
      valid: false,
      code: "max_depth",
      message: `变量嵌套层级超过上限（最多支持 ${maxDepth} 级，当前将达到 ${analysis.maxDepth} 级）`,
      depth: analysis.maxDepth,
      analysis,
    };
  }

  return {
    valid: true,
    code: "ok",
    message: "",
    depth: assignVar ? analysis.depths[assignVar] || 1 : 0,
    analysis,
  };
}

/**
 * Evaluates all derived variables in safe topological order (non-recursive).
 * Any invalid/cyclic/>maxDepth entries (e.g., from manually edited .lblt files)
 * are skipped safely and fall back to their base values.
 */
export function evaluateVariables(producers, baseValues, evalNonVarSegment, maxDepth = MAX_VAR_NESTING_DEPTH) {
  const effectiveVars = Object.create(null);
  const derivedVars = Object.create(null);

  if (baseValues) {
    const baseKeys = Object.keys(baseValues);
    for (let i = 0; i < baseKeys.length; i++) {
      const k = baseKeys[i];
      effectiveVars[k] = baseValues[k] == null ? "" : String(baseValues[k]);
    }
  }

  const analysis = analyzeVarGraph(producers, maxDepth);
  const order = analysis.topoOrder;

  for (let i = 0; i < order.length; i++) {
    const varName = order[i];
    const prod = producers[varName];
    if (!prod) continue;
    const segs = prod.segments || [];
    let acc = "";
    for (let s = 0; s < segs.length; s++) {
      const seg = segs[s];
      if (!seg) continue;
      if (seg.type === "variable") {
        const refName = normalizeVarName(seg.value);
        if (!refName) continue;
        acc += Object.prototype.hasOwnProperty.call(effectiveVars, refName) ? effectiveVars[refName] : refName;
      } else {
        const part = evalNonVarSegment ? evalNonVarSegment(seg) : "";
        acc += part == null ? "" : String(part);
      }
    }
    derivedVars[varName] = acc;
    effectiveVars[varName] = acc;
  }

  return {
    effectiveVars,
    derivedVars,
    analysis,
  };
}
