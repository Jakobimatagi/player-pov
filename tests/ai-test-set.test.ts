import { describe, expect, it } from 'vitest'
import { aiTestSetEnabled, folderName, imageFileName, testSetEntries } from '../src/chart/aiTestSet'
import { crc32, zipFiles } from '../src/film/zipWriter'
import { openZipEntry, readZipEntries } from '../src/film/zipReader'
import { findingsFrom } from '../src/film/playPacket'

function memoryStorage() {
  const m = new Map<string, string>()
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  }
}

describe('AI test set flag', () => {
  it('is off by default and stays on once turned on', () => {
    const s = memoryStorage()
    expect(aiTestSetEnabled('', s)).toBe(false)
    expect(aiTestSetEnabled('?aitest=1', s)).toBe(true)
    expect(aiTestSetEnabled('', s)).toBe(true)
    expect(aiTestSetEnabled('?aitest=0', s)).toBe(false)
    expect(aiTestSetEnabled('', null)).toBe(false)
  })
})

describe('zip writer', () => {
  it('matches the standard CRC-32', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926)
  })

  it('writes a zip the app can read back', async () => {
    const enc = new TextEncoder()
    const zip = zipFiles([
      { name: 'a/one.txt', data: enc.encode('hello') },
      { name: 'manifest.json', data: enc.encode('{"x":1}') },
    ])
    const blob = new Blob([zip as BlobPart])
    const entries = await readZipEntries(blob)
    expect(entries.map((e) => e.name)).toEqual(['a/one.txt', 'manifest.json'])
    const text = await (await openZipEntry(blob, entries[1]!)).text()
    expect(JSON.parse(text)).toEqual({ x: 1 })
  })
})

describe('test set files', () => {
  it('names folders and images', () => {
    const used = new Set<string>()
    expect(folderName({ playId: 'x', playNumber: 7 }, used)).toBe('play-007')
    expect(folderName({ playId: 'y', playNumber: 7 }, used)).toBe('play-007-2')
    expect(imageFileName({ kind: 'wide', offset: -1 })).toBe('wide_-1.0s.jpg')
    expect(imageFileName({ kind: 'line', offset: 0 })).toBe('line_+0.0s.jpg')
  })

  it('puts one folder per play and a manifest', async () => {
    const packet = {
      images: [
        {
          kind: 'wide' as const,
          offset: 0,
          t: 2,
          width: 4,
          height: 4,
          mediaType: 'image/jpeg' as const,
          bytes: 3,
          blob: new Blob([new Uint8Array([1, 2, 3])]),
        },
      ],
      missing: [4],
      findings: findingsFrom({ status: 'skipped', snapT: 2, skippedAs: 'punt' }),
    }
    const { entries, manifest } = await testSetEntries(
      'Game',
      [
        { playId: 'c1', playNumber: 1, answer: { playType: 'pass', snapRight: true }, packet },
        { playId: 'c2', playNumber: 2, answer: null, packet: null },
      ],
      new Date('2026-12-23T00:00:00Z'),
    )
    expect(entries.map((e) => e.name)).toEqual([
      'play-001/wide_+0.0s.jpg',
      'play-001/packet.json',
      'play-001/answer.json',
      'manifest.json',
    ])
    expect(manifest.plays[0]).toMatchObject({ folder: 'play-001', status: 'skipped', missing: [4] })
    expect(manifest.plays[1]).toMatchObject({ folder: null, images: [] })
    expect(manifest.summary).toEqual({ packets: 1, averageImages: 1, averageMB: 0, totalMB: 0 })
  })
})
