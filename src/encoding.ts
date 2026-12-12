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
export type DetectedEncoding = 'utf-8' | 'utf-16le' | 'utf-16be' | 'gbk' | 'binary' | 'unknown'

/** One decoded stream tail. */
export interface DecodedOutput {
  /** UTF-8 text (the fallback text when the encoding is not convertible). */
  text: string
  /** Detected source encoding. */
  encoding: DetectedEncoding
  /** True when `text` differs from the UTF-8 fallback because it was re-decoded. */
  converted: boolean
}

/** C0 controls that are not legitimate text. */
function isControl(byte: number): boolean {
  return byte < 0x20 && byte !== 0x09 && byte !== 0x0a && byte !== 0x0d
}

/** Strict UTF-8 validity for a tail that may start in the middle of one character. */
function isUtf8Tail(bytes: Uint8Array): boolean {
  if (bytes.length === 0) return true
  for (let skip = 0; skip <= Math.min(3, bytes.length - 1); skip += 1) {
    try {
      void new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(skip))
      return true
    } catch {
      // Try the next possible partial-character prefix.
    }
  }
  return false
}

/** Zero-byte distribution decides UTF-16 without a BOM (ASCII-heavy UTF-16). */
function detectUtf16WithoutBom(bytes: Uint8Array): DetectedEncoding | undefined {
  if (bytes.length < 4) return undefined
  const sample = bytes.subarray(0, Math.min(bytes.length, 4096))
  const pairs = Math.floor(sample.length / 2)
  if (pairs < 2) return undefined
  const asciiPairs = (highParity: 0 | 1): number => {
    let zeroHigh = 0
    for (let pair = 0; pair < pairs; pair += 1) {
      const low = sample[pair * 2 + (highParity === 0 ? 1 : 0)] ?? 0
      const high = sample[pair * 2 + (highParity === 0 ? 0 : 1)] ?? 0
      if (high !== 0) return 0
      const printable = low >= 0x20 && low <= 0x7e
        || low === 0x09 || low === 0x0a || low === 0x0d
      if (!printable) return 0
      zeroHigh += 1
    }
    return zeroHigh
  }
  // LE: low byte first, high byte (the zero) second; BE: high byte first.
  if (asciiPairs(1) >= 2) return 'utf-16le'
  if (asciiPairs(0) >= 2) return 'utf-16be'
  return undefined
}

/** True when the byte stream looks like binary rather than text. */
function looksBinary(bytes: Uint8Array): boolean {
  const sample = bytes.subarray(0, Math.min(bytes.length, 8192))
  let controls = 0
  for (const byte of sample) {
    if (byte === 0) return true
    if (isControl(byte)) controls += 1
  }
  return sample.length > 0 && controls / sample.length > 0.05
}

/** Whether a decoded GBK candidate is plausible Chinese/ASCII text. */
function isPlausibleGbkText(text: string): boolean {
  if (text.length === 0 || text.includes('\uFFFD')) return false
  let cjk = 0
  let printable = 0
  let total = 0
  for (const char of text) {
    total += 1
    const code = char.codePointAt(0) ?? 0
    if (code === 0x0a || code === 0x0d || code === 0x09) {
      printable += 1
    } else if (code >= 0x20 && code <= 0x7e) {
      printable += 1
    } else if (
      (code >= 0x3000 && code <= 0x303f)
      || (code >= 0x3400 && code <= 0x4dbf)
      || (code >= 0x4e00 && code <= 0x9fff)
      || (code >= 0xff00 && code <= 0xffef)
    ) {
      cjk += 1
      printable += 1
    } else if (isControl(code)) {
      // Keep it out of `printable`; junk makes the candidate implausible.
    } else {
      printable += 1
    }
  }
  return cjk > 0 && printable === total && total > 0
}

/** Decode one stream tail with the detected encoding. */
function decodeAs(bytes: Uint8Array, encoding: DetectedEncoding): string {
  switch (encoding) {
    case 'utf-16le':
      return new TextDecoder('utf-16le').decode(bytes).replace(/^\uFEFF/u, '')
    case 'utf-16be':
      return new TextDecoder('utf-16be').decode(bytes).replace(/^\uFEFF/u, '')
    case 'gbk':
      return new TextDecoder('gbk').decode(bytes)
    case 'utf-8':
    case 'binary':
    case 'unknown':
    default:
      return new TextDecoder('utf-8').decode(bytes)
  }
}

/**
 * Detect the most likely encoding of one retained terminal-output tail.
 * @param bytes - raw stream tail.
 * @returns the detected encoding.
 */
export function detectEncoding(bytes: Uint8Array): DetectedEncoding {
  if (bytes.length === 0) return 'utf-8'
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return 'utf-8'
  if (bytes.length >= 2) {
    if (bytes[0] === 0xff && bytes[1] === 0xfe) return 'utf-16le'
    if (bytes[0] === 0xfe && bytes[1] === 0xff) return 'utf-16be'
  }
  const utf16 = detectUtf16WithoutBom(bytes)
  if (utf16 !== undefined) return utf16
  if (looksBinary(bytes)) return 'binary'
  if (isUtf8Tail(bytes)) return 'utf-8'
  try {
    const candidate = new TextDecoder('gbk', { fatal: true }).decode(bytes)
    if (isPlausibleGbkText(candidate)) return 'gbk'
  } catch {
    // Not GBK either.
  }
  return 'unknown'
}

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
export function decodeOutput(bytes: Uint8Array | undefined, fallback: string): DecodedOutput {
  if (bytes === undefined || bytes.length === 0) return { text: fallback, encoding: 'utf-8', converted: false }
  const encoding = detectEncoding(bytes)
  if (encoding === 'utf-8' || encoding === 'binary' || encoding === 'unknown') {
    return { text: fallback, encoding, converted: false }
  }
  try {
    const text = decodeAs(bytes, encoding).replace(/^\uFFFD+/u, '')
    return { text, encoding, converted: text !== fallback }
  } catch {
    return { text: fallback, encoding: 'unknown', converted: false }
  }
}
