import { describe, expect, it } from 'vitest'
import { invert } from '../src/vision/calibrate'
import {
  findingsFrom,
  lineCropRect,
  packetBytes,
  packetMeta,
  packetTimes,
  PacketMetaSchema,
  pickTime,
  scaledSize,
} from '../src/film/playPacket'
import { findingsForStatus } from '../src/chart/playPackets'
import { cameraAt, imageToFieldH } from './support/syntheticFilm'

describe('packet times', () => {
  it('takes the seven times around the snap', () => {
    const { take, outside } = packetTimes(3, 12)
    expect(take.map((w) => w.offset)).toEqual([-1, 0, 0.5, 1, 1.5, 2.5, 4])
    expect(take.map((w) => w.t)).toEqual([2, 3, 3.5, 4, 4.5, 5.5, 7])
    expect(outside).toEqual([])
  })

  it('lists times outside the clip and never fills them', () => {
    const { take, outside } = packetTimes(0.4, 3)
    expect(outside.map((w) => w.offset)).toEqual([-1, 4])
    expect(take.map((w) => w.offset)).toEqual([0, 0.5, 1, 1.5, 2.5])
  })

  it('uses a sampled frame for one time only', () => {
    const { take } = packetTimes(1, 10)
    const taken = new Set<number>()
    const first = pickTime(take, taken, 1.02)
    expect(first?.offset).toBe(0)
    taken.add(first!.offset)
    expect(pickTime(take, taken, 1.03)).toBeNull()
    expect(pickTime(take, taken, 1.25)).toBeNull()
  })
})

describe('sizes and crops', () => {
  it('scales wide frames to 1280 at most', () => {
    expect(scaledSize(1920, 1080)).toEqual({ width: 1280, height: 720 })
    expect(scaledSize(1280, 720)).toEqual({ width: 1280, height: 720 })
    expect(scaledSize(640, 360)).toEqual({ width: 640, height: 360 })
  })

  it('crops around the line of scrimmage at full size', () => {
    const cam = {
      ...cameraAt(0, {
        width: 1920,
        height: 1080,
        fps: 10,
        seconds: 1,
        panYd: 0,
        zoom: 1,
        noise: 0,
        seed: 1,
        los: 40,
      }),
    }
    const H = imageToFieldH(cam)
    const spot = { losX: 40, ballY: 26.67, direction: 1 as const }
    const r = lineCropRect(H, spot, 1920, 1080)!
    expect(r).not.toBeNull()
    expect(r.x).toBeGreaterThanOrEqual(0)
    expect(r.x + r.w).toBeLessThanOrEqual(1920)
    // The ball's pixel is inside the crop.
    const G = invert(H)
    const w = G[6] * spot.losX + G[7] * spot.ballY + G[8]
    const bx = (G[0] * spot.losX + G[1] * spot.ballY + G[2]) / w
    const by = (G[3] * spot.losX + G[4] * spot.ballY + G[5]) / w
    expect(bx).toBeGreaterThan(r.x)
    expect(bx).toBeLessThan(r.x + r.w)
    expect(by).toBeGreaterThan(r.y)
    expect(by).toBeLessThan(r.y + r.h)
  })
})

describe('findings', () => {
  it('leaves what a skipped play does not know as null', () => {
    const f = findingsForStatus({
      state: 'skipped',
      message: 'Looks like a kickoff.',
      kind: 'kickoff',
      partial: { snapT: 2.1, hashRule: 'NCAA' },
    })!
    expect(f.status).toBe('skipped')
    expect(f.skippedAs).toBe('kickoff')
    expect(f.snapT).toBe(2.1)
    expect(f.hashRule).toBe('NCAA')
    expect(f.players).toBeNull()
    expect(f.formation).toBeNull()
    expect(f.lineOfScrimmage).toBeNull()
  })

  it('has no packet without a known snap', () => {
    expect(
      findingsForStatus({
        state: 'needs',
        message: 'No clear snap',
        partial: {},
        saved: {
          chart: null,
          steps: {},
          stoppedAt: 'snap',
          notes: [],
          oursOn: null,
          corrections: [],
        },
      }),
    ).toBeNull()
  })

  it('describes a packet without its pictures', () => {
    const findings = findingsFrom({
      status: 'charted',
      snapT: 3,
      spot: { losX: 45.123, ballY: 20, direction: -1 },
      seeds: [{ id: 'p1', team: 'offense', position: 'QB', at: { x: 50.456, y: 20 } }],
    })
    const packet = {
      images: [
        {
          kind: 'wide' as const,
          offset: 0,
          t: 3,
          width: 1280,
          height: 720,
          mediaType: 'image/jpeg' as const,
          bytes: 1000,
          blob: new Blob(['x']),
        },
      ],
      missing: [4],
      findings,
    }
    const meta = packetMeta(packet)
    expect(PacketMetaSchema.parse(meta)).toEqual(meta)
    expect('blob' in meta.images[0]!).toBe(false)
    expect(packetBytes(packet)).toBe(1000)
    expect(findings.players?.[0]).toEqual({
      id: 'p1',
      team: 'offense',
      position: 'QB',
      x: 50.46,
      y: 20,
    })
  })
})
