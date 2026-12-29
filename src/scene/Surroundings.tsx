import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import { DoubleSide, type Group } from 'three'
import { cameraState } from '../camera/cameraState'
import { useThemePalette } from '../theme/useScenePalette'
import {
  buildCutouts,
  buildGrounds,
  buildSheetTexture,
  buildSkyDome,
  buildTreeLine,
  buildTreeTexture,
} from './surroundingsMesh'

/**
 * The high school field round the play: sky, trees, bleachers, track and lights. Four draws,
 * nothing that moves. Top-down hides it all, and keeps the plain chart.
 */
export function Surroundings() {
  const palette = useThemePalette().field
  const group = useRef<Group>(null)
  const dome = useMemo(() => buildSkyDome(palette), [palette])
  const grounds = useMemo(() => buildGrounds(palette), [palette])
  const trees = useMemo(() => buildTreeLine(), [])
  const treeMap = useMemo(() => buildTreeTexture(), [])
  const cutouts = useMemo(() => buildCutouts(), [])
  const sheet = useMemo(() => buildSheetTexture(), [])
  useEffect(() => () => dome.dispose(), [dome])
  useEffect(() => () => grounds.dispose(), [grounds])
  useEffect(
    () => () => {
      trees.dispose()
      treeMap.dispose()
      cutouts.dispose()
      sheet.dispose()
    },
    [trees, treeMap, cutouts, sheet],
  )

  useFrame(() => {
    if (group.current != null) group.current.visible = cameraState.mode !== 'topdown'
  }, 0)

  return (
    <group ref={group}>
      <mesh geometry={dome} frustumCulled={false} renderOrder={-2}>
        <meshBasicMaterial vertexColors side={DoubleSide} depthWrite={false} toneMapped={false} />
      </mesh>
      <mesh geometry={trees} frustumCulled={false}>
        <meshBasicMaterial map={treeMap} alphaTest={0.5} side={DoubleSide} />
      </mesh>
      <mesh geometry={grounds} frustumCulled={false}>
        <meshBasicMaterial vertexColors />
      </mesh>
      <mesh geometry={cutouts} frustumCulled={false}>
        <meshBasicMaterial map={sheet} vertexColors alphaTest={0.4} />
      </mesh>
    </group>
  )
}
