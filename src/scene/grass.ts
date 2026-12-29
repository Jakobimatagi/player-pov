import { CanvasTexture, Color, RepeatWrapping, SRGBColorSpace } from 'three'

/** Yards of field that one copy of the grass texture covers. */
export const GRASS_TILE = 2.4

/**
 * The turf colour, deeper and greener than the flat theme colour once the blades are on it.
 * The blades average out to `GRASS_MEAN`, so this puts that back: the red jersey keeps its 3:1.
 */
export const GRASS_MEAN = 0.72
export const GRASS_TINT: readonly [number, number, number] = [
  0.7 / GRASS_MEAN,
  1 / GRASS_MEAN,
  0.78 / GRASS_MEAN,
]

export function grassTint(): Color {
  return new Color(GRASS_TINT[0], GRASS_TINT[1], GRASS_TINT[2])
}

function stream(seed: number): () => number {
  let state = seed
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296
    return state / 4294967296
  }
}

/** Short blades in grey, drawn once and tiled. Mipmaps flatten it with distance. */
export function buildGrassTexture(): CanvasTexture {
  const size = 512
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')
  if (ctx != null) {
    const random = stream(19)
    // raw colour: grey multiplier under the blades
    ctx.fillStyle = 'rgb(205,205,205)'
    ctx.fillRect(0, 0, size, size)
    ctx.lineCap = 'round'
    for (let i = 0; i < 9000; i += 1) {
      const x = random() * size
      const y = random() * size
      const long = 6 + random() * 12
      const lean = (random() - 0.5) * 9
      const grey = Math.round(165 + random() * 90)
      // raw colour: grey multiplier, one blade
      ctx.strokeStyle = `rgba(${grey},${grey},${grey},0.6)`
      ctx.lineWidth = 1 + random() * 1.4
      // Drawn again across each edge, so the tile has no seam.
      for (const ox of [-size, 0, size]) {
        if (x + ox < -20 || x + ox > size + 20) continue
        for (const oy of [-size, 0, size]) {
          if (y + oy < -20 || y + oy > size + 20) continue
          ctx.beginPath()
          ctx.moveTo(x + ox, y + oy)
          ctx.lineTo(x + ox + lean, y + oy + long)
          ctx.stroke()
        }
      }
    }
  }
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  texture.wrapS = RepeatWrapping
  texture.wrapT = RepeatWrapping
  texture.anisotropy = 4
  texture.needsUpdate = true
  return texture
}
