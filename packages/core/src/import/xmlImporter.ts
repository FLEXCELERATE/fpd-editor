/**
 * XML importer for VDI 3682 Formalized Process Description files, in the two
 * shapes that are around: the HSU schema (which the exporter writes) and an
 * older one that names source and target on the flow itself.
 */

import { dict } from '../utils';
import { FLOW_TYPES, STATE_TYPES } from '../models/fpdModel';
import type { FlowType, StateType } from '../models/fpdModel';
import { ProcessModel, createProcessModel } from '../models/processModel';
import { exportText } from '../export/textExporter';
import { isElementId } from '../parser/syntax';
import { isAmlContent } from '../aml/amlImporter';
import { XmlElement, parseXml, findChild, findChildren, findAll, findFirst } from '../xml/miniXml';

// ---------------------------------------------------------------------------
// Parsing helpers
// ---------------------------------------------------------------------------

/** The state type an attribute names; a product when it names none. */
function stateTypeOf(value: string): StateType {
    return STATE_TYPES.find((t) => t === value) ?? 'product';
}

/** The flow type an attribute names; a plain flow when it names none. */
function flowTypeOf(value: string): FlowType {
    return FLOW_TYPES.find((t) => t === value) ?? 'flow';
}

function parseIdentification(elem: XmlElement): {
    uniqueId: string;
    longName: string;
    shortName: string | undefined;
} {
    const ident = findChild(elem, 'identification');
    if (!ident) {
        return { uniqueId: '', longName: '', shortName: undefined };
    }
    const uniqueId = ident.attrs['uniqueIdent'] ?? '';
    const longName = ident.attrs['longName'] ?? uniqueId;
    const shortName = ident.attrs['shortName'];
    return { uniqueId, longName, shortName };
}

// ---------------------------------------------------------------------------
// Legacy format parser
// ---------------------------------------------------------------------------

function parseXmlLegacy(root: XmlElement): ProcessModel {
    const model = createProcessModel();

    // Extract title from system limit
    const systemLimit = findFirst(root, 'systemLimit');
    if (systemLimit) {
        const ident = findChild(systemLimit, 'identification');
        if (ident) {
            model.title = ident.attrs['longName'] ?? 'Untitled Process';
        }
    }

    // Parse states: find all <state> inside <states> containers
    const statesContainers = findAll(root, 'states');
    for (const container of statesContainers) {
        for (const stateElem of findChildren(container, 'state')) {
            const stateTypeStr = stateElem.attrs['stateType'] ?? 'product';
            const stateType = stateTypeOf(stateTypeStr);
            const { uniqueId, longName, shortName } = parseIdentification(stateElem);
            if (!uniqueId) continue;
            model.states.push({
                id: uniqueId,
                stateType,
                identification: { uniqueIdent: uniqueId, longName, shortName },
                label: longName,
            });
        }
    }

    // Parse process operators
    const poContainers = findAll(root, 'processOperators');
    for (const container of poContainers) {
        for (const poElem of findChildren(container, 'processOperator')) {
            const { uniqueId, longName, shortName } = parseIdentification(poElem);
            if (!uniqueId) continue;
            model.processOperators.push({
                id: uniqueId,
                identification: { uniqueIdent: uniqueId, longName, shortName },
                label: longName,
            });
        }
    }

    // Parse technical resources
    const trContainers = findAll(root, 'technicalResources');
    for (const container of trContainers) {
        for (const trElem of findChildren(container, 'technicalResource')) {
            const { uniqueId, longName, shortName } = parseIdentification(trElem);
            if (!uniqueId) continue;
            model.technicalResources.push({
                id: uniqueId,
                identification: { uniqueIdent: uniqueId, longName, shortName },
                label: longName,
            });
        }
    }

    // Parse flows (legacy: sourceRef/targetRef children)
    const flowContainers = findAll(root, 'flowContainer');
    for (const container of flowContainers) {
        for (const flowElem of findChildren(container, 'flow')) {
            const flowId = flowElem.attrs['id'] ?? '';
            const flowTypeStr = flowElem.attrs['flowType'] ?? 'flow';
            const flowType = flowTypeOf(flowTypeStr);
            const sourceRefElem = findChild(flowElem, 'sourceRef');
            const targetRefElem = findChild(flowElem, 'targetRef');
            if (!sourceRefElem || !targetRefElem) continue;
            model.flows.push({
                id: flowId,
                sourceRef: sourceRefElem.text || '',
                targetRef: targetRefElem.text || '',
                flowType,
            });
        }

        // Parse usages (legacy: sourceRef/targetRef children)
        for (const usageElem of findChildren(container, 'usage')) {
            const usageId = usageElem.attrs['id'] ?? '';
            const sourceRefElem = findChild(usageElem, 'sourceRef');
            const targetRefElem = findChild(usageElem, 'targetRef');
            if (!sourceRefElem || !targetRefElem) continue;
            model.usages.push({
                id: usageId,
                processOperatorRef: sourceRefElem.text || '',
                technicalResourceRef: targetRefElem.text || '',
            });
        }
    }

    return model;
}

// ---------------------------------------------------------------------------
// HSU format parser
// ---------------------------------------------------------------------------

function parseXmlHsu(root: XmlElement): ProcessModel {
    const model = createProcessModel();

    // SystemLimit: direct @id/@name attributes (HSU style)
    const systemLimitElem = findFirst(root, 'systemLimit');
    if (systemLimitElem) {
        let slName = systemLimitElem.attrs['name'];
        const slId = systemLimitElem.attrs['id'] ?? 'sl_1';
        if (!slName) {
            // Fallback: try nested identification (hybrid format)
            const ident = findChild(systemLimitElem, 'identification');
            slName = ident ? (ident.attrs['longName'] ?? 'Untitled Process') : 'Untitled Process';
        }
        model.title = slName;
        model.systemLimits.push({
            id: slId,
            identification: { uniqueIdent: slId, longName: slName },
            label: slName,
        });
    }

    // Parse states
    const statesContainers = findAll(root, 'states');
    for (const container of statesContainers) {
        for (const stateElem of findChildren(container, 'state')) {
            const stateTypeStr = stateElem.attrs['stateType'] ?? 'product';
            const stateType = stateTypeOf(stateTypeStr);
            const { uniqueId, longName, shortName } = parseIdentification(stateElem);
            if (!uniqueId) continue;
            model.states.push({
                id: uniqueId,
                stateType,
                identification: { uniqueIdent: uniqueId, longName, shortName },
                label: longName,
            });
        }
    }

    // The exporter binds usages through per-element <usages>/<usage id> refs, not <flows>.
    const usageOperators: Record<string, string> = dict(); // usage_id -> process operator id
    const usageResources: Record<string, string> = dict(); // usage_id -> technical resource id
    const collectUsageRefs = (
        elem: XmlElement,
        elemId: string,
        into: Record<string, string>,
    ): void => {
        for (const usagesElem of findChildren(elem, 'usages')) {
            for (const ref of findChildren(usagesElem, 'usage')) {
                const uid = ref.attrs['id'] ?? '';
                if (uid) into[uid] = elemId;
            }
        }
    };

    // Parse process operators
    const poContainers = findAll(root, 'processOperators');
    for (const container of poContainers) {
        for (const poElem of findChildren(container, 'processOperator')) {
            const { uniqueId, longName, shortName } = parseIdentification(poElem);
            if (!uniqueId) continue;
            collectUsageRefs(poElem, uniqueId, usageOperators);
            model.processOperators.push({
                id: uniqueId,
                identification: { uniqueIdent: uniqueId, longName, shortName },
                label: longName,
            });
        }
    }

    // Parse technical resources
    const trContainers = findAll(root, 'technicalResources');
    for (const container of trContainers) {
        for (const trElem of findChildren(container, 'technicalResource')) {
            const { uniqueId, longName, shortName } = parseIdentification(trElem);
            if (!uniqueId) continue;
            collectUsageRefs(trElem, uniqueId, usageResources);
            model.technicalResources.push({
                id: uniqueId,
                identification: { uniqueIdent: uniqueId, longName, shortName },
                label: longName,
            });
        }
    }

    // Build flow registry from flowContainer
    const flowRegistry: Record<string, string> = dict(); // flow_id -> flowType string
    const flowContainers = findAll(root, 'flowContainer');
    for (const container of flowContainers) {
        for (const fcFlow of findChildren(container, 'flow')) {
            const fid = fcFlow.attrs['id'] ?? '';
            const ftype = fcFlow.attrs['flowType'] ?? 'flow';
            if (fid) {
                flowRegistry[fid] = ftype;
            }
        }
    }

    // Reconstruct source/target from entry/exit bindings on elements.
    // Scan all per-element <flows>/<flow> children across the entire document.
    const flowSources: Record<string, string> = dict(); // flow_id -> element_id (exit = source)
    const flowTargets: Record<string, string> = dict(); // flow_id -> element_id (entry = target)

    const flowsContainers = findAll(root, 'flows');
    for (const container of flowsContainers) {
        for (const flowRef of findChildren(container, 'flow')) {
            const fid = flowRef.attrs['id'] ?? '';
            if (!fid) continue;
            for (const exitElem of findChildren(flowRef, 'exit')) {
                const eid = exitElem.attrs['id'] ?? '';
                if (eid) {
                    flowSources[fid] = eid;
                }
            }
            for (const entryElem of findChildren(flowRef, 'entry')) {
                const eid = entryElem.attrs['id'] ?? '';
                if (eid) {
                    flowTargets[fid] = eid;
                }
            }
        }
    }

    // Create Flow and Usage objects from the registry + bindings
    const poIds = new Set(model.processOperators.map((po) => po.id));
    const trIds = new Set(model.technicalResources.map((tr) => tr.id));

    for (const [fid, ftypeStr] of Object.entries(flowRegistry)) {
        const src = flowSources[fid] ?? '';
        const tgt = flowTargets[fid] ?? '';

        if (ftypeStr === 'usage') {
            // Determine which is PO and which is TR
            let poRef: string;
            let trRef: string;
            if (!src && !tgt) {
                poRef = usageOperators[fid] ?? '';
                trRef = usageResources[fid] ?? '';
            } else if (poIds.has(src)) {
                poRef = src;
                trRef = tgt;
            } else if (poIds.has(tgt)) {
                poRef = tgt;
                trRef = src;
            } else if (trIds.has(src)) {
                poRef = tgt;
                trRef = src;
            } else {
                poRef = src;
                trRef = tgt;
            }
            if (poRef && trRef) {
                model.usages.push({
                    id: fid,
                    processOperatorRef: poRef,
                    technicalResourceRef: trRef,
                });
            }
        } else {
            const flowType = flowTypeOf(ftypeStr);
            if (src && tgt) {
                model.flows.push({
                    id: fid,
                    sourceRef: src,
                    targetRef: tgt,
                    flowType,
                });
            }
        }
    }

    // Assign systemId to all elements so the text exporter places them
    // inside the correct system block.
    if (model.systemLimits.length > 0) {
        const slId = model.systemLimits[0].id;
        for (const state of model.states) {
            state.systemId = slId;
        }
        for (const po of model.processOperators) {
            po.systemId = slId;
        }
        for (const tr of model.technicalResources) {
            tr.systemId = slId;
        }
        for (const flow of model.flows) {
            flow.systemId = slId;
        }
        for (const usage of model.usages) {
            usage.systemId = slId;
        }
    }

    return model;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Detect file format from filename extension and content.
 *
 * @returns 'text' for FPD text files, 'xml' for VDI 3682 XML files, 'aml' for
 *   AutomationML (CAEX) documents, whatever their extension.
 * @throws Error if format cannot be determined.
 */
export function detectFormat(filename: string, content: string): 'text' | 'xml' | 'aml' {
    const lowerName = filename.toLowerCase();
    if (lowerName.endsWith('.aml')) return 'aml';
    if (lowerName.endsWith('.xml')) return isAmlContent(content) ? 'aml' : 'xml';
    if (lowerName.endsWith('.fpd') || lowerName.endsWith('.fpb') || lowerName.endsWith('.txt'))
        return 'text';

    // Fallback: inspect content
    const stripped = content.trim();
    if (isAmlContent(stripped)) return 'aml';
    if (stripped.startsWith('<?xml') || stripped.startsWith('<')) return 'xml';
    if (stripped.includes('@startfpd')) return 'text';

    throw new Error('Unable to detect file format. Use .fpd, .txt, .xml or .aml extension.');
}

/**
 * Gives every element an id that can be written in FPD text. XML ids are
 * free text (`a-1`, `4711`, a keyword); such an id is rewritten, and so are
 * the connections that use it.
 *
 * @returns The ids that were changed, old to new.
 */
function makeIdsWritable(model: ProcessModel): Map<string, string> {
    const elements = [...model.states, ...model.processOperators, ...model.technicalResources];
    const taken = new Set<string>();
    for (const el of elements) {
        if (isElementId(el.id)) taken.add(el.id);
    }
    const renamed = new Map<string, string>();
    const kept = new Set<string>();
    for (const el of elements) {
        if (isElementId(el.id) && !kept.has(el.id)) {
            kept.add(el.id);
            continue;
        }
        if (renamed.has(el.id)) {
            continue; // a second element of the same unwritable id: it stays a duplicate
        }
        const stem = el.id.replace(/[^\p{L}0-9_]/gu, '_');
        const base = /^[\p{L}_]/u.test(stem) ? stem : `_${stem}`;
        let id = base;
        for (let n = 2; taken.has(id) || !isElementId(id); n++) id = `${base}_${n}`;
        taken.add(id);
        renamed.set(el.id, id);
    }
    if (renamed.size === 0) {
        return renamed;
    }
    const seen = new Set<string>();
    for (const el of elements) {
        // Of two elements with one id, the first keeps it when it is writable.
        const first = !seen.has(el.id);
        seen.add(el.id);
        const id = renamed.get(el.id);
        if (id !== undefined && (first || !kept.has(el.id))) el.id = id;
    }
    const to = (id: string): string => (kept.has(id) ? id : (renamed.get(id) ?? id));
    for (const flow of model.flows) {
        flow.sourceRef = to(flow.sourceRef);
        flow.targetRef = to(flow.targetRef);
    }
    for (const usage of model.usages) {
        usage.processOperatorRef = to(usage.processOperatorRef);
        usage.technicalResourceRef = to(usage.technicalResourceRef);
    }
    return renamed;
}

/**
 * Import VDI 3682 XML content, auto-detecting HSU or legacy format.
 *
 * @returns The model as read from the file, the FPD source text generated from
 *   it, and warnings about what had to be changed on the way.
 */
export function importXml(content: string): {
    model: ProcessModel;
    source: string;
    warnings: string[];
} {
    let root: XmlElement;
    try {
        root = parseXml(content);
    } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        throw new Error(`Invalid XML: ${msg}`);
    }

    // Detect format: legacy has sourceRef children in flowContainer flows
    const flowContainers = findAll(root, 'flowContainer');
    let isLegacy = false;
    for (const container of flowContainers) {
        for (const flowElem of findChildren(container, 'flow')) {
            if (findChild(flowElem, 'sourceRef')) {
                isLegacy = true;
                break;
            }
        }
        if (isLegacy) break;
    }

    const model = isLegacy ? parseXmlLegacy(root) : parseXmlHsu(root);

    const warnings: string[] = [];
    const renamed = makeIdsWritable(model);
    if (renamed.size > 0) {
        const [[from, to]] = renamed;
        warnings.push(
            `${renamed.size} element ID(s) cannot be written in FPD text and were changed, ` +
                `for example '${from}' to '${to}'`,
        );
    }

    return { model, source: exportText(model), warnings };
}
