/**
 * Terminal-output encoding detection for the bash tool.
 *
 * DSH's subprocess collector decodes every stream as UTF-8. Windows programs
 * launched from Git Bash, Cygwin or WSL often emit the system ANSI/OEM code
 * page (GBK/CP936 on Chinese Windows) or UTF-16 instead, which the UTF-8
 * decoder turns into U+FFFD mojibake. The executor keeps the raw tail of both
 * streams and this module re-decodes it with a detected encoding, so the tool
 * result the model sees is valid UTF-8.
 *
 * Detection is intentionally conservative:
 * - BOMs decide UTF-8 / UTF-16 immediately;
 * - a zero-byte distribution decides UTF-16 without a BOM;
 * - strict UTF-8 (including a tail that starts mid-sequence) wins next;
 * - GBK is accepted only when its decoded text is plausible CJK/ASCII;
 * - NUL/control-heavy or undecidable bytes are reported as `binary` and the
 *   original text is kept, never mangled.
 * @module @dsh-external/dsh-vsshell/encoding
 */
/** Encodings this module recognizes in terminal output. */
export type DetectedEncoding = 'utf-8' | 'utf-16le' | 'utf-16be' | 'gbk' | 'binary' | 'unknown';
/** One decoded stream tail. */
export interface DecodedOutput {
    /** UTF-8 text (the fallback text when the encoding is not convertible). */
    text: string;
    /** Detected source encoding. */
    encoding: DetectedEncoding;
    /** True when `text` differs from the UTF-8 fallback because it was re-decoded. */
    converted: boolean;
}
/**
 * Detect the most likely encoding of one retained terminal-output tail.
 * @param bytes - raw stream tail.
 * @returns the detected encoding.
 */
export declare function detectEncoding(bytes: Uint8Array): DetectedEncoding;
/**
 * Re-decode a retained stream tail and return UTF-8 text.
 *
 * `fallback` is the text DSH already produced by decoding the same bytes as
 * UTF-8. When the detected encoding is UTF-8, binary, or unknown, that text is
 * returned unchanged; otherwise the tail is decoded again and a leading
 * replacement character from a mid-character tail cut is removed.
 * @param bytes - raw stream tail, when the executor could capture it.
 * @param fallback - the UTF-8 (possibly mojibake) text from the collector.
 * @returns the healed text plus the detected encoding.
 */
export declare function decodeOutput(bytes: Uint8Array | undefined, fallback: string): DecodedOutput;
