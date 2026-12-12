// Encoding detection/conversion unit tests for tool results.
import assert from 'node:assert/strict'
import test from 'node:test'

import { decodeOutput, detectEncoding } from '../lib/encoding.js'

const GBK_HELLO = Uint8Array.from([0xc4, 0xe3, 0xba, 0xc3]) // 你好 in GBK/CP936
const UTF16LE_HELLO = Uint8Array.from([0xff, 0xfe, 0x60, 0x4f, 0x7d, 0x59])
const UTF16BE_HELLO = Uint8Array.from([0xfe, 0xff, 0x4f, 0x60, 0x59, 0x7d])

test('detectEncoding: utf-8, BOM UTF-16, GBK and binary', () => {
  assert.equal(detectEncoding(new TextEncoder().encode('plain ascii\n')), 'utf-8')
  assert.equal(detectEncoding(new TextEncoder().encode('你好，世界')), 'utf-8')
  assert.equal(detectEncoding(UTF16LE_HELLO), 'utf-16le')
  assert.equal(detectEncoding(UTF16BE_HELLO), 'utf-16be')
  assert.equal(detectEncoding(GBK_HELLO), 'gbk')
  assert.equal(detectEncoding(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00])), 'binary')
  // UTF-16 without a BOM: ASCII text has zero high bytes.
  assert.equal(detectEncoding(Uint8Array.from([0x68, 0x00, 0x69, 0x00])), 'utf-16le')
  assert.equal(detectEncoding(Uint8Array.from([0x00, 0x68, 0x00, 0x69])), 'utf-16be')
})

test('decodeOutput: converts GBK and UTF-16 to UTF-8, keeps UTF-8/binary fallback', () => {
  assert.deepEqual(decodeOutput(GBK_HELLO, '���'), { text: '你好', encoding: 'gbk', converted: true })
  assert.deepEqual(decodeOutput(UTF16LE_HELLO, '��`O}Y'), { text: '你好', encoding: 'utf-16le', converted: true })
  assert.deepEqual(decodeOutput(UTF16BE_HELLO, '��O`Y}'), { text: '你好', encoding: 'utf-16be', converted: true })
  // UTF-8 already correct: keep the collector text untouched.
  assert.deepEqual(decodeOutput(new TextEncoder().encode('ok\n'), 'ok\n'), { text: 'ok\n', encoding: 'utf-8', converted: false })
  // Binary: never mangle the fallback.
  const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x00])
  assert.deepEqual(decodeOutput(png, '???'), { text: '???', encoding: 'binary', converted: false })
  // No raw bytes: keep the fallback.
  assert.deepEqual(decodeOutput(undefined, 'fallback'), { text: 'fallback', encoding: 'utf-8', converted: false })
})

test('decodeOutput: short GBK tails still convert and never keep a leading replacement', () => {
  const decoded = decodeOutput(Uint8Array.from([0xc4, 0xe3]), '??')
  assert.equal(decoded.encoding, 'gbk')
  assert.equal(decoded.text, '你')
  assert.ok(!decoded.text.startsWith('\uFFFD'))
})
