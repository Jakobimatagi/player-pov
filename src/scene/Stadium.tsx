import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import { DoubleSide, type Group } from 'three'
import { cameraState } from '../camera/cameraState'
import { useThemePalette } from '../theme/useScenePalette'
import { buildCrowdTexture, buildSkyDome, buildStands, buildSurround } from './stadiumMesh'

/**
 * Sky, stands and the ground past the sidelines: three draws, nothing that moves. The stands
 * face the field only, so a camera set back in them looks straight through. Top-down hides it
 * all, and keeps the plain chart.
 */
export function Stadium() {
  const palette = useThemePalette().field
  const group = useRef<Group>(null)
  const dome = useMemo(() => buildSkyDome(palette), [palette])
  const surround = useMemo(() => buildSurround(palette), [palette])
  const stands = useMemo(() => buildStands(), [])
  const crowd = useMemo(() => buildCrowdTexture(), [])
  useEffect(() => () => dome.dispose(), [dome])
  useEffect(() => () => surround.dispose(), [surround])
  useEffect(() => () => stands.dispose(), [stands])
  useEffect(() => () => crowd.dispose(), [crowd])

  useFrame(() => {
    if (group.current != null) group.current.visible = cameraState.mode !== 'topdown'
  }, 0)

  return (
    <group ref={group}>
      <mesh geometry={dome} frustumCulled={false} renderOrder={-2}>
        <meshBasicMaterial vertexColors side={DoubleSide} depthWrite={false} toneMapped={false} />
      </mesh>
      <mesh geometry={surround} frustumCulled={false}>
        <meshBasicMaterial vertexColors />
      </mesh>
      <mesh geometry={stands} frustumCulled={false}>
        <meshBasicMaterial map={crowd} vertexColors />
      </mesh>
    </group>
  )
}
