/**
 * The cut play clips stored with a game's plays (supabase/migrations/20261222174314_play_clip_videos.sql).
 *
 * One private object per clip, `<team_id>/<clip_id>.mp4` in the play-clips bucket. Only staff
 * on the clip's team can read or write it, through short-lived signed URLs. Only the short
 * clips a coach kept are stored, never a whole game.
 */
import { supabase } from './supabase'

export const CLIP_BUCKET = 'play-clips'

/** Supabase's upload limit on the free plan; the bucket is set to the same. */
export const MAX_CLIP_BYTES = 50 * 1024 * 1024

function client() {
  if (supabase == null) throw new Error('supabase is not configured')
  return supabase
}

export const clipVideoPath = (teamId: string, clipId: string) => `${teamId}/${clipId}.mp4`

/** Upload a clip. A clip already stored is left as it is. */
export async function uploadClipVideo(teamId: string, clipId: string, video: Blob): Promise<void> {
  if (video.size > MAX_CLIP_BYTES) {
    throw new Error(
      `A play clip is ${Math.round(video.size / 1024 / 1024)} MB; the limit is 50 MB. Trim the play.`,
    )
  }
  const { error } = await client()
    .storage.from(CLIP_BUCKET)
    .upload(clipVideoPath(teamId, clipId), video, { contentType: 'video/mp4', upsert: false })
  if (error && !/exists|duplicate/i.test(error.message)) {
    throw new Error(
      /bucket not found/i.test(error.message)
        ? 'Clip storage isn’t set up yet.'
        : `Couldn’t upload a play clip: ${error.message}`,
    )
  }
}

/** Ids of the team's clips that have a stored video. */
export async function storedClipIds(teamId: string): Promise<Set<string>> {
  const out = new Set<string>()
  const PAGE = 1000
  for (let offset = 0; ; offset += PAGE) {
    const { data, error } = await client()
      .storage.from(CLIP_BUCKET)
      .list(teamId, { limit: PAGE, offset })
    if (error) return out
    for (const o of data ?? []) if (o.name.endsWith('.mp4')) out.add(o.name.slice(0, -4))
    if ((data ?? []).length < PAGE) return out
  }
}

/** A signed URL to watch a stored clip, valid for an hour, or null when there is none. */
export async function clipVideoUrl(teamId: string, clipId: string): Promise<string | null> {
  const { data, error } = await client()
    .storage.from(CLIP_BUCKET)
    .createSignedUrl(clipVideoPath(teamId, clipId), 3600)
  if (error || !data) return null
  return data.signedUrl
}

/** The stored clip itself, for the chart page (tracking reads its frames). */
export async function downloadClipVideo(teamId: string, clipId: string): Promise<Blob> {
  const { data, error } = await client()
    .storage.from(CLIP_BUCKET)
    .download(clipVideoPath(teamId, clipId))
  if (error || !data) throw new Error('This play’s clip isn’t stored.')
  return data
}
