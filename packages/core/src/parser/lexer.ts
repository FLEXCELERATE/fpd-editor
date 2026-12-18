/** Lexer that tokenizes FPD text into a stream of typed tokens. */

import type { Diagnostic } from '../models/diagnostic';
import {
    CONNECTION_OPERATORS,
    CONNECTION_OPERATORS_SORTED,
    END_DELIMITER,
    KEYWORDS,
    PLACEMENT_ANNOTATIONS_SORTED,
    START_DELIMITER,
    TokenType,
} from './syntax';

export interface Token {
    type: TokenType;
    value: string;
    line: number;
    column: number;
}

export class Lexer {
    private source: string;
    private pos = 0;
    private line = 1;
    private column = 1;
    private tokens: Token[] = [];

    /**
     * Problems found while tokenizing. The lexer never throws; the parser adds
     * these to the diagnostics of the model.
     */
    readonly errors: Diagnostic[] = [];

    constructor(source: string) {
        this.source = source;
    }

    tokenize(): Token[] {
        while (this.pos < this.source.length) {
            this.skipWhitespace();
            if (this.pos >= this.source.length) {
                break;
            }

            const ch = this.source[this.pos];

            if (ch === '\n') {
                this.emit(TokenType.NEWLINE, '\n');
                this.advance();
                continue;
            }

            if (ch === '/' && this.peek(1) === '/') {
                this.readComment();
                continue;
            }

            if (ch === '@') {
                this.readDelimiter();
                continue;
            }

            if (ch === '"') {
                this.readString();
                continue;
            }

            if (ch === '{') {
                this.emit(TokenType.LBRACE, '{');
                this.advance();
                continue;
            }

            if (ch === '}') {
                this.emit(TokenType.RBRACE, '}');
                this.advance();
                continue;
            }

            if (this.tryConnectionOperator()) {
                continue;
            }

            if (this.isAlpha(ch) || ch === '_') {
                this.readWord();
                continue;
            }

            if (this.startsNumber()) {
                this.readNumber();
                continue;
            }

            if (ch === '#' && this.isDigit(this.peek(1) ?? '')) {
                this.readOrdinal();
                continue;
            }

            // Skip unknown characters
            this.advance();
        }

        this.tokens.push({ type: TokenType.EOF, value: '', line: this.line, column: this.column });
        return this.tokens;
    }

    private advance(): string {
        const ch = this.source[this.pos];
        this.pos++;
        if (ch === '\n') {
            this.line++;
            this.column = 1;
        } else {
            this.column++;
        }
        return ch;
    }

    private peek(offset: number = 0): string | undefined {
        const idx = this.pos + offset;
        if (idx < this.source.length) {
            return this.source[idx];
        }
        return undefined;
    }

    private emit(tokenType: TokenType, value: string): void {
        this.tokens.push({ type: tokenType, value, line: this.line, column: this.column });
    }

    private skipWhitespace(): void {
        while (this.pos < this.source.length) {
            const ch = this.source[this.pos];
            if (ch === ' ' || ch === '\t' || ch === '\r') {
                this.advance();
            } else {
                break;
            }
        }
    }

    private readComment(): void {
        const startCol = this.column;
        const startLine = this.line;
        this.pos += 2;
        this.column += 2;
        const start = this.pos;
        while (this.pos < this.source.length && this.source[this.pos] !== '\n') {
            this.pos++;
            this.column++;
        }
        const value = '//' + this.source.substring(start, this.pos);
        this.tokens.push({
            type: TokenType.COMMENT,
            value: value.trim(),
            line: startLine,
            column: startCol,
        });
    }

    private readDelimiter(): void {
        const delimiters: [string, TokenType][] = [
            [START_DELIMITER, TokenType.START_FPD],
            [END_DELIMITER, TokenType.END_FPD],
        ];

        for (const [delim, ttype] of delimiters) {
            if (this.source.substring(this.pos, this.pos + delim.length) === delim) {
                this.emit(ttype, delim);
                for (let i = 0; i < delim.length; i++) {
                    this.advance();
                }
                return;
            }
        }

        // Check placement annotations (longest first so e.g. `@boundary-top`
        // wins over `@boundary`).
        for (const annotation of PLACEMENT_ANNOTATIONS_SORTED) {
            if (this.source.substring(this.pos, this.pos + annotation.length) === annotation) {
                const endPos = this.pos + annotation.length;
                if (endPos >= this.source.length || !this.isAlphaNumeric(this.source[endPos])) {
                    this.emit(TokenType.ANNOTATION, annotation);
                    for (let i = 0; i < annotation.length; i++) {
                        this.advance();
                    }
                    return;
                }
            }
        }

        // Unknown @ token - skip
        this.advance();
    }

    private readString(): void {
        const startCol = this.column;
        const startLine = this.line;
        this.advance(); // skip opening quote
        let value = '';
        while (
            this.pos < this.source.length &&
            this.source[this.pos] !== '"' &&
            this.source[this.pos] !== '\n'
        ) {
            // `\"` and `\\` stand for a quote and a backslash. Any other
            // backslash is just that, so `"C:\temp"` reads as it is written.
            const next = this.source[this.pos + 1];
            if (this.source[this.pos] === '\\' && (next === '"' || next === '\\')) {
                this.pos++;
                this.column++;
            }
            value += this.source[this.pos];
            this.pos++;
            this.column++;
        }
        if (this.pos < this.source.length && this.source[this.pos] === '"') {
            this.pos++;
            this.column++;
        } else {
            // The line or the input ends before the closing quote. The token is
            // emitted all the same, so that parsing goes on.
            this.errors.push({
                severity: 'error',
                message: 'Unterminated string',
                line: startLine,
                column: startCol,
            });
        }
        this.tokens.push({ type: TokenType.STRING, value, line: startLine, column: startCol });
    }

    private tryConnectionOperator(): boolean {
        const remaining = this.source.substring(this.pos);
        for (const op of CONNECTION_OPERATORS_SORTED) {
            if (remaining.startsWith(op)) {
                const tokenType = CONNECTION_OPERATORS.get(op)!;
                this.emit(tokenType, op);
                for (let i = 0; i < op.length; i++) {
                    this.advance();
                }
                return true;
            }
        }
        return false;
    }

    private readWord(): void {
        const startCol = this.column;
        const startLine = this.line;
        const start = this.pos;
        while (
            this.pos < this.source.length &&
            (this.isAlphaNumeric(this.source[this.pos]) || this.source[this.pos] === '_')
        ) {
            this.pos++;
            this.column++;
        }
        const word = this.source.substring(start, this.pos);
        if (KEYWORDS.has(word)) {
            this.tokens.push({
                type: TokenType.KEYWORD,
                value: word,
                line: startLine,
                column: startCol,
            });
        } else {
            this.tokens.push({
                type: TokenType.IDENTIFIER,
                value: word,
                line: startLine,
                column: startCol,
            });
        }
    }

    /** Whether a number starts here: `5`, `-5`, `.5` or `-.5`. */
    private startsNumber(): boolean {
        let offset = this.peek() === '-' ? 1 : 0;
        if (this.peek(offset) === '.') offset++;
        return this.isDigit(this.peek(offset) ?? '');
    }

    /**
     * Coordinates of the `layout` block: an optional sign, digits and an optional
     * fraction. Either side of the dot may be empty (`.5`, `1.`), so that a dot
     * is never dropped and the digits around it read as a different number.
     */
    private readNumber(): void {
        const startCol = this.column;
        const start = this.pos;
        if (this.source[this.pos] === '-') {
            this.pos++;
        }
        while (this.pos < this.source.length && this.isDigit(this.source[this.pos])) {
            this.pos++;
        }
        // A second dot belongs to the usage operator `<..>`, not to the number.
        if (this.source[this.pos] === '.' && this.source[this.pos + 1] !== '.') {
            this.pos++;
            while (this.pos < this.source.length && this.isDigit(this.source[this.pos])) {
                this.pos++;
            }
        }
        this.column += this.pos - start;
        this.tokens.push({
            type: TokenType.NUMBER,
            value: this.source.substring(start, this.pos),
            line: this.line,
            column: startCol,
        });
    }

    /** `#2` in the `layout` block: the second of several items written alike. */
    private readOrdinal(): void {
        const startCol = this.column;
        const start = this.pos + 1;
        this.pos++;
        while (this.pos < this.source.length && this.isDigit(this.source[this.pos])) {
            this.pos++;
        }
        this.column += this.pos - start + 1;
        this.tokens.push({
            type: TokenType.ORDINAL,
            value: this.source.substring(start, this.pos),
            line: this.line,
            column: startCol,
        });
    }

    private isDigit(ch: string): boolean {
        return ch >= '0' && ch <= '9';
    }

    private isAlpha(ch: string): boolean {
        if ((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z')) return true;
        // Support Unicode letters (accented chars, CJK, etc.)
        const code = ch.charCodeAt(0);
        return code > 127 && /\p{L}/u.test(ch);
    }

    private isAlphaNumeric(ch: string): boolean {
        return this.isAlpha(ch) || (ch >= '0' && ch <= '9');
    }
}
