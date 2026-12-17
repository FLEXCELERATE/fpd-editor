/** Parser that converts a token stream into a ProcessModel. */

import {
    Bounds,
    Characteristic,
    CharacteristicValue,
    createModelLayout,
    Flow,
    FlowType,
    Identification,
    LayoutPoint,
    ModelLayout,
    ProcessOperator,
    State,
    StatePlacement,
    SystemLimit,
    TechnicalResource,
    Usage,
    ValidityLimit,
} from '../models/fpdModel';
import { STATE_TYPE_MAP as STATE_KEYWORD_MAP } from '../models/constants';
import { ProcessModel, createProcessModel } from '../models/processModel';
import { Lexer, Token } from './lexer';
import { CHARACTERISTIC_WORD, ELEMENT_KEYWORDS, LAYOUT_WORD, TokenType } from './syntax';

export class ParseError extends Error {
    line: number;
    column: number;

    constructor(message: string, line: number = 0, column: number = 0) {
        super(`Line ${line}, Col ${column}: ${message}`);
        this.line = line;
        this.column = column;
    }
}

/** Maps connection token types to FlowType values */
const FLOW_TOKEN_MAP: ReadonlyMap<TokenType, FlowType> = new Map([
    [TokenType.FLOW, 'flow'],
    [TokenType.ALTERNATIVE_FLOW, 'alternativeFlow'],
    [TokenType.PARALLEL_FLOW, 'parallelFlow'],
]);

/** Connection operators as written in the text, by token type. */
const OPERATOR_TEXT: ReadonlyMap<TokenType, string> = new Map([
    [TokenType.FLOW, '-->'],
    [TokenType.ALTERNATIVE_FLOW, '-.->'],
    [TokenType.PARALLEL_FLOW, '==>'],
    [TokenType.USAGE, '<..>'],
]);

/**
 * One entry of the `layout` block, resolved against the model after parsing.
 * `ordinal` (`#2`) names one of several systems or connections written alike.
 */
type LayoutEntry =
    | { kind: 'element'; id: string; level?: string; numbers: number[]; line: number }
    | { kind: 'level'; id: string; line: number }
    | { kind: 'system'; label: string; ordinal?: number; numbers: number[]; line: number }
    | { kind: 'connection'; key: string; ordinal?: number; numbers: number[]; line: number };

/** Maps annotation strings to StatePlacement values */
const ANNOTATION_MAP: Record<string, StatePlacement> = {
    '@boundary': 'boundary',
    '@boundary-top': 'boundary-top',
    '@boundary-bottom': 'boundary-bottom',
    '@boundary-left': 'boundary-left',
    '@boundary-right': 'boundary-right',
    '@internal': 'internal',
};

export class FpdParser {
    private source: string;
    private tokens: Token[] = [];
    private pos = 0;
    private model: ProcessModel = createProcessModel();
    private elementIds: Map<string, string> = new Map(); // id -> element type keyword
    private flowCounter = 0;
    private usageCounter = 0;
    private currentSystemId: string | null = null;
    private systemCounter = 0;
    private layoutEntries: LayoutEntry[] = [];
    /** The sub-process whose `O1 { … }` section of the layout block is being read. */
    private layoutLevel: string | undefined;

    constructor(source: string) {
        this.source = source;
    }

    parse(): ProcessModel {
        const lexer = new Lexer(this.source);
        this.tokens = lexer.tokenize();
        this.model.errors.push(...lexer.errors);
        this.pos = 0;

        this.skipTrivial();
        this.expect(TokenType.START_FPD);
        this.skipTrivial();

        while (!this.check(TokenType.END_FPD) && !this.check(TokenType.EOF)) {
            this.parseStatement();
            this.skipTrivial();
        }

        if (this.check(TokenType.END_FPD)) {
            this.advance();
        } else {
            this.model.errors.push('Missing @endfpd delimiter');
        }

        this.resolveCharacteristics();
        this.resolveLayout();

        return this.model;
    }

    // -- Statement dispatch --

    private parseStatement(): void {
        const token = this.current();

        if (token.type === TokenType.COMMENT) {
            this.advance();
            return;
        }

        if (token.type === TokenType.KEYWORD) {
            if (token.value === 'title') {
                this.parseTitle();
            } else if (token.value === 'system') {
                this.parseSystemBlock();
            } else if (ELEMENT_KEYWORDS.has(token.value)) {
                this.parseElementDecl();
            } else {
                this.model.errors.push(`Line ${token.line}: Unknown keyword '${token.value}'`);
                this.advance();
            }
            return;
        }

        if (token.type === TokenType.IDENTIFIER) {
            // `layout` opens the layout block only in front of `{`; anywhere else
            // it is an identifier like any other.
            if (
                token.value === LAYOUT_WORD &&
                this.tokens[this.pos + 1]?.type === TokenType.LBRACE
            ) {
                this.parseLayoutBlock();
            } else if (
                token.value === CHARACTERISTIC_WORD &&
                this.tokens[this.pos + 1]?.type === TokenType.IDENTIFIER &&
                this.tokens[this.pos + 2]?.type === TokenType.STRING
            ) {
                this.parseCharacteristic();
            } else {
                this.parseConnection();
            }
            return;
        }

        // Skip unexpected tokens
        this.advance();
    }

    // -- Title --

    private parseTitle(): void {
        if (this.currentSystemId !== null) {
            this.model.errors.push(
                `Line ${this.current().line}: title cannot be used inside a system block`,
            );
            this.advance();
            return;
        }
        this.advance(); // consume 'title'
        if (this.check(TokenType.STRING)) {
            this.model.title = this.current().value;
            this.advance();
        } else {
            this.model.errors.push(`Line ${this.current().line}: Expected string after 'title'`);
        }
    }

    // -- System blocks --

    private parseSystemBlock(): void {
        const systemToken = this.current();
        const outerSystemId = this.currentSystemId;
        if (outerSystemId !== null) {
            this.model.errors.push(
                `Line ${systemToken.line}: Nested system blocks are not supported`,
            );
        }
        this.advance(); // consume 'system'

        if (!this.check(TokenType.STRING)) {
            this.model.errors.push(`Line ${systemToken.line}: Expected string after 'system'`);
            return;
        }

        const systemName = this.current().value;
        this.advance();

        if (!this.check(TokenType.LBRACE)) {
            this.model.errors.push(`Line ${systemToken.line}: Expected '{' after system name`);
            return;
        }
        this.advance(); // consume '{'

        this.systemCounter++;
        const systemId = `system_${this.systemCounter}`;

        const ident: Identification = { uniqueIdent: systemId, longName: systemName };
        this.model.systemLimits.push({
            id: systemId,
            identification: ident,
            label: systemName,
            lineNumber: systemToken.line,
        } as SystemLimit);

        this.currentSystemId = systemId;
        this.skipTrivial();

        while (
            !this.check(TokenType.RBRACE) &&
            !this.check(TokenType.EOF) &&
            !this.check(TokenType.END_FPD)
        ) {
            this.parseStatement();
            this.skipTrivial();
        }

        if (this.check(TokenType.RBRACE)) {
            this.advance();
        } else {
            this.model.errors.push(
                `Line ${systemToken.line}: Missing '}' for system '${systemName}'`,
            );
        }

        // Restore the enclosing system id (null at top level) so elements
        // following a nested block still belong to the outer system.
        this.currentSystemId = outerSystemId;
    }

    // -- Characteristics --

    /**
     * `characteristic <element> "<name>" [= <setpoint> ["<unit>"]] [{ … }]`
     *
     *     characteristic P1 "Temperature" = 20 "°C"
     *     characteristic O1 "Heating rate" = 5 "K/min" {
     *       short "HeatRate"
     *       version "1.0"  revision "0"
     *       determination "Specification"
     *       representivity "Setpoint"
     *       limit "operating range" from 0 to 10
     *       actual 4.8 "K/min"
     *       view "…"  model "…"  regulation "…"
     *     }
     *
     * A value is a number or a string. The `=` is for the reader only. The
     * element may be declared anywhere in the document; it is looked up once
     * everything is read.
     */
    private parseCharacteristic(): void {
        const line = this.advance().line; // consume 'characteristic'
        const elementRef = this.advance().value;
        const characteristic: Characteristic = {
            elementRef,
            category: { uniqueIdent: '', longName: this.advance().value },
            lineNumber: line,
        };
        const setpoint = this.readValue();
        if (setpoint && (setpoint.value !== '' || setpoint.unit !== undefined)) {
            characteristic.setpoint = setpoint;
        }
        if (this.check(TokenType.LBRACE)) {
            this.advance();
            this.skipTrivial();
            while (
                !this.check(TokenType.RBRACE) &&
                !this.check(TokenType.EOF) &&
                !this.check(TokenType.END_FPD)
            ) {
                this.parseCharacteristicField(characteristic);
                this.skipTrivial();
            }
            if (this.check(TokenType.RBRACE)) {
                this.advance();
            } else {
                this.model.errors.push(`Line ${line}: Missing '}' for characteristic`);
            }
        }
        (this.model.characteristics ??= []).push(characteristic);
    }

    /** A value and its unit: `20 "°C"`, `"open"`, `4.8`. Undefined when none follows. */
    private readValue(): CharacteristicValue | undefined {
        if (!this.check(TokenType.NUMBER) && !this.check(TokenType.STRING)) {
            return undefined;
        }
        const value: CharacteristicValue = { value: this.advance().value };
        if (this.check(TokenType.STRING)) {
            value.unit = this.advance().value;
        }
        return value;
    }

    private parseCharacteristicField(characteristic: Characteristic): void {
        const token = this.current();
        if (token.type !== TokenType.IDENTIFIER) {
            this.model.errors.push(`Line ${token.line}: Expected a field of the characteristic`);
            this.skipLine();
            return;
        }
        this.advance();
        const text = (): string | undefined => {
            if (this.check(TokenType.STRING) || this.check(TokenType.NUMBER)) {
                return this.advance().value;
            }
            this.model.errors.push(`Line ${token.line}: Expected a value after '${token.value}'`);
            return undefined;
        };
        switch (token.value) {
            case 'short':
                characteristic.category.shortName = text();
                break;
            case 'version':
                characteristic.category.versionNumber = text();
                break;
            case 'revision':
                characteristic.category.revisionNumber = text();
                break;
            case 'determination':
                characteristic.valueDeterminationProcess = text();
                break;
            case 'representivity':
                characteristic.representivity = text();
                break;
            case 'view':
                characteristic.view = text();
                break;
            case 'model':
                characteristic.model = text();
                break;
            case 'regulation':
                characteristic.regulations = text();
                break;
            case 'actual': {
                const value = this.readValue();
                if (value) {
                    (characteristic.actualValues ??= []).push(value);
                } else {
                    this.model.errors.push(`Line ${token.line}: Expected a value after 'actual'`);
                }
                break;
            }
            case 'limit': {
                const limit: ValidityLimit = {};
                if (this.check(TokenType.STRING)) {
                    limit.limitType = this.advance().value;
                }
                for (const side of ['from', 'to'] as const) {
                    const word = this.current();
                    if (word.type !== TokenType.IDENTIFIER || word.value !== side) continue;
                    this.advance();
                    const n =
                        this.check(TokenType.NUMBER) || this.check(TokenType.STRING)
                            ? Number(this.advance().value)
                            : NaN;
                    if (Number.isFinite(n)) {
                        limit[side] = n;
                    } else {
                        this.model.errors.push(
                            `Line ${token.line}: Expected a number after '${side}'`,
                        );
                        this.skipLine();
                    }
                }
                (characteristic.validityLimits ??= []).push(limit);
                break;
            }
            default:
                this.model.errors.push(
                    `Line ${token.line}: Unknown field '${token.value}' in a characteristic`,
                );
                this.skipLine();
        }
    }

    /** Drop the characteristics whose element does not exist, with an error each. */
    private resolveCharacteristics(): void {
        const all = this.model.characteristics;
        if (!all) {
            return;
        }
        const known = all.filter((c) => {
            if (this.elementIds.has(c.elementRef)) {
                return true;
            }
            this.model.errors.push(
                `Line ${c.lineNumber}: Element '${c.elementRef}' of the characteristic is not defined`,
            );
            return false;
        });
        this.model.characteristics = known.length > 0 ? known : undefined;
    }

    // -- Layout block --

    /**
     * `layout { ... }` pins geometry that would otherwise be computed:
     *
     *     P1 100,25 50,50                     element: x,y width,height
     *     system "Fabrication" 350,50 650,700 system limit: x,y width,height
     *     P1 --> PO1 675,75 675,360           connection: every point of its path
     *     system "Cell" #2 900,50 300,300     the second system of that name
     *     O1 {                                the sub-process of operator O1:
     *       O1 350,50 650,700                   its frame
     *       P1 400,25 50,50                     an element in that drawing
     *     }
     *
     * Commas are optional. Systems of the same name and connections written
     * alike are taken in their order in the document; `#n` names the n-th one
     * where an earlier one has no entry. Entries are only collected here and resolved once the
     * whole document is read, so the block may stand anywhere at the top level.
     */
    private parseLayoutBlock(): void {
        const layoutToken = this.current();
        if (this.currentSystemId !== null) {
            this.model.errors.push(
                `Line ${layoutToken.line}: layout cannot be used inside a system block`,
            );
        }
        this.advance(); // consume 'layout'

        if (!this.check(TokenType.LBRACE)) {
            this.model.errors.push(`Line ${layoutToken.line}: Expected '{' after 'layout'`);
            return;
        }
        this.advance();
        this.skipTrivial();

        while (
            !this.check(TokenType.RBRACE) &&
            !this.check(TokenType.EOF) &&
            !this.check(TokenType.END_FPD)
        ) {
            this.parseLayoutEntry();
            this.skipTrivial();
        }

        if (this.check(TokenType.RBRACE)) {
            this.advance();
        } else {
            this.model.errors.push(`Line ${layoutToken.line}: Missing '}' for layout block`);
        }
    }

    private parseLayoutEntry(): void {
        const first = this.current();
        const line = first.line;

        if (first.type === TokenType.KEYWORD && first.value === 'system') {
            this.advance();
            if (!this.check(TokenType.STRING)) {
                this.model.errors.push(`Line ${line}: Expected string after 'system'`);
                this.skipLine();
                return;
            }
            const label = this.advance().value;
            const ordinal = this.readOrdinal();
            this.layoutEntries.push({
                kind: 'system',
                label,
                ordinal,
                numbers: this.readNumbers(),
                line,
            });
            return;
        }

        if (first.type !== TokenType.IDENTIFIER) {
            this.model.errors.push(`Line ${line}: Expected an element, connection or system`);
            this.skipLine();
            return;
        }
        this.advance();

        const operator = OPERATOR_TEXT.get(this.current().type);
        if (operator !== undefined) {
            this.advance();
            if (!this.check(TokenType.IDENTIFIER)) {
                this.model.errors.push(
                    `Line ${line}: Expected identifier after connection operator`,
                );
                this.skipLine();
                return;
            }
            const target = this.advance().value;
            const ordinal = this.readOrdinal();
            this.layoutEntries.push({
                kind: 'connection',
                key: `${first.value} ${operator} ${target}`,
                ordinal,
                numbers: this.readNumbers(),
                line,
            });
            return;
        }

        if (this.check(TokenType.LBRACE)) {
            this.parseLayoutLevel(first.value, line);
            return;
        }

        this.layoutEntries.push({
            kind: 'element',
            id: first.value,
            level: this.layoutLevel,
            numbers: this.readNumbers(),
            line,
        });
    }

    /** `O1 { … }` in the layout block: the drawing of O1's sub-process. */
    private parseLayoutLevel(operatorId: string, line: number): void {
        this.advance(); // consume '{'
        this.layoutEntries.push({ kind: 'level', id: operatorId, line });
        const outer = this.layoutLevel;
        this.layoutLevel = operatorId;
        this.skipTrivial();
        while (
            !this.check(TokenType.RBRACE) &&
            !this.check(TokenType.EOF) &&
            !this.check(TokenType.END_FPD)
        ) {
            this.parseLayoutEntry();
            this.skipTrivial();
        }
        if (this.check(TokenType.RBRACE)) {
            this.advance();
        } else {
            this.model.errors.push(`Line ${line}: Missing '}' for '${operatorId}' in layout`);
        }
        this.layoutLevel = outer;
    }

    private readOrdinal(): number | undefined {
        return this.check(TokenType.ORDINAL) ? Number(this.advance().value) : undefined;
    }

    private readNumbers(): number[] {
        const numbers: number[] = [];
        while (this.check(TokenType.NUMBER)) {
            numbers.push(Number(this.advance().value));
        }
        return numbers;
    }

    private skipLine(): void {
        while (
            !this.check(TokenType.NEWLINE) &&
            !this.check(TokenType.RBRACE) &&
            !this.check(TokenType.EOF)
        ) {
            this.advance();
        }
    }

    /** Turn the collected `layout` entries into `model.layout`. */
    private resolveLayout(): void {
        if (this.layoutEntries.length === 0) {
            return;
        }
        const layout = createModelLayout();

        const toBounds = (
            entry: { numbers: number[]; line: number },
            what: string,
        ): Bounds | undefined => {
            const n = entry.numbers;
            if (n.length !== 4 || n[2] <= 0 || n[3] <= 0) {
                this.model.errors.push(
                    `Line ${entry.line}: ${what} needs x,y and a positive width,height`,
                );
                return undefined;
            }
            return { x: n[0], y: n[1], width: n[2], height: n[3] };
        };

        // Connections are addressed as written; identical ones by their order, or
        // by `#n` where the entry says which one it means.
        const taken = new Set<string>();
        const claim = (
            ids: string[] | undefined,
            ordinal: number | undefined,
        ): string | undefined => {
            const id = ordinal !== undefined ? ids?.[ordinal - 1] : ids?.find((i) => !taken.has(i));
            if (id === undefined || taken.has(id)) {
                return undefined;
            }
            taken.add(id);
            return id;
        };
        const nth = (ordinal: number | undefined): string =>
            ordinal !== undefined ? ` #${ordinal}` : '';
        const connectionIds = new Map<string, string[]>();
        const register = (key: string, id: string): void => {
            const list = connectionIds.get(key);
            if (list) list.push(id);
            else connectionIds.set(key, [id]);
        };
        for (const flow of this.model.flows) {
            const op =
                flow.flowType === 'alternativeFlow'
                    ? '-.->'
                    : flow.flowType === 'parallelFlow'
                      ? '==>'
                      : '-->';
            register(`${flow.sourceRef} ${op} ${flow.targetRef}`, flow.id);
        }
        for (const usage of this.model.usages) {
            register(`${usage.processOperatorRef} <..> ${usage.technicalResourceRef}`, usage.id);
        }
        const systemIds = new Map<string, string[]>();
        for (const sl of this.model.systemLimits) {
            const list = systemIds.get(sl.label);
            if (list) list.push(sl.id);
            else systemIds.set(sl.label, [sl.id]);
        }

        // Each sub-process is a drawing of its own, with its own part of the layout.
        const subProcesses = new Set((this.model.subProcesses ?? []).map((s) => s.operatorId));
        const home = new Map<string, string | undefined>();
        const stateIds = new Set<string>();
        for (const s of this.model.states) {
            home.set(s.id, s.systemId);
            stateIds.add(s.id);
        }
        for (const po of this.model.processOperators) home.set(po.id, po.systemId);
        for (const tr of this.model.technicalResources) home.set(tr.id, tr.systemId);
        const connectionLevel = new Map<string, string | undefined>();
        for (const c of [...this.model.flows, ...this.model.usages]) {
            connectionLevel.set(
                c.id,
                c.systemId !== undefined && subProcesses.has(c.systemId) ? c.systemId : undefined,
            );
        }
        const part = (level: string | undefined): ModelLayout => {
            if (level === undefined) return layout;
            const levels = (layout.levels ??= {});
            return (levels[level] ??= createModelLayout());
        };

        for (const entry of this.layoutEntries) {
            if (entry.kind === 'level') {
                if (!subProcesses.has(entry.id)) {
                    this.model.errors.push(
                        `Line ${entry.line}: '${entry.id}' has no sub-process to lay out`,
                    );
                }
            } else if (entry.kind === 'element') {
                if (!this.elementIds.has(entry.id)) {
                    this.model.errors.push(
                        `Line ${entry.line}: Element '${entry.id}' is not defined`,
                    );
                    continue;
                }
                const level = entry.level;
                if (level !== undefined && !subProcesses.has(level)) {
                    continue; // reported with the section it stands in
                }
                // In its own section, the operator's entry is the frame.
                if (level !== undefined && entry.id === level) {
                    const frame = toBounds(entry, `The frame of '${entry.id}'`);
                    if (frame) part(level).systems[level] = frame;
                    continue;
                }
                const declaredIn = home.get(entry.id);
                const inner =
                    declaredIn !== undefined && subProcesses.has(declaredIn)
                        ? declaredIn
                        : undefined;
                // An element is drawn where it is declared; a state also in the
                // sub-processes that use it from outside.
                const fits = inner === level || (level !== undefined && stateIds.has(entry.id));
                if (!fits) {
                    this.model.errors.push(
                        inner !== undefined
                            ? `Line ${entry.line}: Element '${entry.id}' belongs to the sub-process ` +
                                  `of '${inner}'; its entry goes into '${inner} { … }'`
                            : `Line ${entry.line}: Element '${entry.id}' is not part of the ` +
                                  `sub-process of '${level}'`,
                    );
                    continue;
                }
                const bounds = toBounds(entry, `Element '${entry.id}'`);
                if (bounds) part(level).elements[entry.id] = bounds;
            } else if (entry.kind === 'system') {
                const id = claim(systemIds.get(entry.label), entry.ordinal);
                if (id === undefined) {
                    this.model.errors.push(
                        `Line ${entry.line}: System "${entry.label}"${nth(entry.ordinal)} is not defined`,
                    );
                    continue;
                }
                const bounds = toBounds(entry, `System "${entry.label}"`);
                if (bounds) layout.systems[id] = bounds;
            } else {
                const id = claim(connectionIds.get(entry.key), entry.ordinal);
                if (id === undefined) {
                    this.model.errors.push(
                        `Line ${entry.line}: Connection '${entry.key}'${nth(entry.ordinal)} is not defined`,
                    );
                    continue;
                }
                const n = entry.numbers;
                if (n.length < 4 || n.length % 2 !== 0) {
                    this.model.errors.push(
                        `Line ${entry.line}: Connection '${entry.key}' needs at least two x,y points`,
                    );
                    continue;
                }
                const points: LayoutPoint[] = [];
                for (let i = 0; i < n.length; i += 2) {
                    points.push([n[i], n[i + 1]]);
                }
                part(connectionLevel.get(id)).connections[id] = points;
            }
        }

        this.model.layout = layout;
    }

    // -- Element declarations --

    private parseElementDecl(): void {
        const keywordToken = this.current();
        const keyword = keywordToken.value;
        this.advance(); // consume keyword

        if (!this.check(TokenType.IDENTIFIER)) {
            this.model.errors.push(
                `Line ${keywordToken.line}: Expected identifier after '${keyword}'`,
            );
            return;
        }

        const elemId = this.current().value;
        this.advance();

        // Check for duplicate ID
        if (this.elementIds.has(elemId)) {
            this.model.errors.push(`Line ${keywordToken.line}: Duplicate element ID '${elemId}'`);
            return;
        }

        // Optional label
        let label = elemId;
        if (this.check(TokenType.STRING)) {
            label = this.current().value;
            this.advance();
        }

        // Optional placement annotation
        let placement: StatePlacement | undefined;
        if (this.check(TokenType.ANNOTATION)) {
            const annotationValue = this.current().value;
            this.advance();
            if (keyword in STATE_KEYWORD_MAP) {
                placement = ANNOTATION_MAP[annotationValue];
            } else {
                this.model.warnings.push(
                    `Line ${keywordToken.line}: Placement annotation ` +
                        `'${annotationValue}' ignored on '${keyword}' ` +
                        `(only valid on state elements)`,
                );
            }
        }

        const ident: Identification = { uniqueIdent: elemId, longName: label };
        this.elementIds.set(elemId, keyword);

        if (keyword in STATE_KEYWORD_MAP) {
            this.model.states.push({
                id: elemId,
                stateType: STATE_KEYWORD_MAP[keyword],
                identification: ident,
                label,
                placement,
                lineNumber: keywordToken.line,
                systemId: this.currentSystemId ?? undefined,
            } as State);
        } else if (keyword === 'process_operator') {
            this.model.processOperators.push({
                id: elemId,
                identification: ident,
                label,
                lineNumber: keywordToken.line,
                systemId: this.currentSystemId ?? undefined,
            } as ProcessOperator);
            if (this.check(TokenType.LBRACE)) {
                this.parseSubProcess(elemId, label, keywordToken.line);
            }
        } else if (keyword === 'technical_resource') {
            this.model.technicalResources.push({
                id: elemId,
                identification: ident,
                label,
                lineNumber: keywordToken.line,
                systemId: this.currentSystemId ?? undefined,
            } as TechnicalResource);
        }
    }

    // -- Sub-processes --

    /**
     * The block after a process operator details it:
     *
     *     process_operator O1 "Storing" {
     *       process_operator O1a "Filling"
     *       P1 --> O1a
     *     }
     *
     * What is declared in the block belongs to the sub-process. The states the
     * operator consumes and produces are used in it under their own ids.
     */
    private parseSubProcess(operatorId: string, label: string, line: number): void {
        this.advance(); // consume '{'
        (this.model.subProcesses ??= []).push({ operatorId, lineNumber: line });

        const outerSystemId = this.currentSystemId;
        this.currentSystemId = operatorId;
        this.skipTrivial();
        while (
            !this.check(TokenType.RBRACE) &&
            !this.check(TokenType.EOF) &&
            !this.check(TokenType.END_FPD)
        ) {
            const token = this.current();
            if (token.type === TokenType.KEYWORD && token.value === 'system') {
                this.model.errors.push(
                    `Line ${token.line}: A system cannot be declared inside process operator ` +
                        `'${operatorId}'`,
                );
                this.skipBlock();
            } else {
                this.parseStatement();
            }
            this.skipTrivial();
        }
        if (this.check(TokenType.RBRACE)) {
            this.advance();
        } else {
            this.model.errors.push(
                `Line ${line}: Missing '}' for process operator '${operatorId}' ("${label}")`,
            );
        }
        this.currentSystemId = outerSystemId;
    }

    /** Skips a statement that opens a block, through its closing brace. */
    private skipBlock(): void {
        const line = this.current().line;
        while (
            !this.check(TokenType.LBRACE) &&
            !this.check(TokenType.EOF) &&
            !this.check(TokenType.END_FPD) &&
            this.current().line === line
        ) {
            this.advance();
        }
        if (!this.check(TokenType.LBRACE)) {
            return;
        }
        let depth = 0;
        do {
            if (this.check(TokenType.LBRACE)) depth++;
            if (this.check(TokenType.RBRACE)) depth--;
            this.advance();
        } while (depth > 0 && !this.check(TokenType.EOF) && !this.check(TokenType.END_FPD));
    }

    // -- Connections --

    private parseConnection(): void {
        const sourceToken = this.current();
        const sourceId = sourceToken.value;
        this.advance();

        const token = this.current();
        if (token.type === TokenType.USAGE) {
            this.advance();
            if (!this.check(TokenType.IDENTIFIER)) {
                this.model.errors.push(
                    `Line ${sourceToken.line}: Expected identifier after connection operator`,
                );
                return;
            }
            const targetId = this.current().value;
            this.advance();

            if (!this.elementIds.has(sourceId)) {
                this.model.errors.push(
                    `Line ${sourceToken.line}: Element '${sourceId}' is not defined`,
                );
                return;
            }
            if (!this.elementIds.has(targetId)) {
                this.model.errors.push(
                    `Line ${sourceToken.line}: Element '${targetId}' is not defined`,
                );
                return;
            }

            this.usageCounter++;
            this.model.usages.push({
                id: `usage_${this.usageCounter}`,
                processOperatorRef: sourceId,
                technicalResourceRef: targetId,
                lineNumber: sourceToken.line,
                systemId: this.currentSystemId ?? undefined,
            } as Usage);
        } else if (FLOW_TOKEN_MAP.has(token.type)) {
            const flowType = FLOW_TOKEN_MAP.get(token.type)!;
            this.advance();

            if (!this.check(TokenType.IDENTIFIER)) {
                this.model.errors.push(
                    `Line ${sourceToken.line}: Expected identifier after connection operator`,
                );
                return;
            }
            const targetId = this.current().value;
            this.advance();

            if (!this.elementIds.has(sourceId)) {
                this.model.errors.push(
                    `Line ${sourceToken.line}: Element '${sourceId}' is not defined`,
                );
                return;
            }
            if (!this.elementIds.has(targetId)) {
                this.model.errors.push(
                    `Line ${sourceToken.line}: Element '${targetId}' is not defined`,
                );
                return;
            }

            this.flowCounter++;
            this.model.flows.push({
                id: `flow_${this.flowCounter}`,
                sourceRef: sourceId,
                targetRef: targetId,
                flowType,
                lineNumber: sourceToken.line,
                systemId: this.currentSystemId ?? undefined,
            } as Flow);
        } else {
            this.model.errors.push(
                `Line ${sourceToken.line}: Expected connection operator after '${sourceId}'`,
            );
        }
    }

    // -- Token helpers --

    private current(): Token {
        if (this.pos < this.tokens.length) {
            return this.tokens[this.pos];
        }
        return { type: TokenType.EOF, value: '', line: 0, column: 0 };
    }

    private check(tokenType: TokenType): boolean {
        return this.current().type === tokenType;
    }

    private advance(): Token {
        const token = this.current();
        if (this.pos < this.tokens.length) {
            this.pos++;
        }
        return token;
    }

    private expect(tokenType: TokenType): Token {
        if (this.check(tokenType)) {
            return this.advance();
        }
        const token = this.current();
        this.model.errors.push(`Line ${token.line}: Expected ${tokenType}, got ${token.type}`);
        return token;
    }

    private skipTrivial(): void {
        while (
            this.current().type === TokenType.NEWLINE ||
            this.current().type === TokenType.COMMENT
        ) {
            this.advance();
        }
    }
}
