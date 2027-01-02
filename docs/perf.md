# Phase 1 performance

Measured 15 Oct 2026 in this cloud environment. This is not the Celeron gate.

|            |                                    |
| ---------- | ---------------------------------- |
| Browser    | Headless Chrome 154, SwiftShader   |
| Machine    | Linux container, 4 CPUs            |
| Play       | `trips-right-vs-cover2`, `?perf=1` |
| Draw calls | 6 in Broadcast, POV, and Top-down  |
| Triangles  | 1,742 in all three modes           |
| Budget     | ≤ 10 calls, ≤ 2,500 triangles      |

The rolling p95 on this software renderer sat around 18–21 ms, so the ladder stepped from L0 down to L2 during a 12 second run. That misses the 16.6 ms gate. An Intel Celeron 4 GB Chromebook has not been measured, so the hardware gate is still open.

Pick boxes live on layer 1. They raycast and do not draw. `CameraRig` uses a positive `useFrame` priority, which turns off React Three Fiber's automatic render, so the rig draws the frame itself. There is one draw per frame.

A 10 second allocation trace and a 10 minute soak were not captured here.

## Phase 2

Same machine, after blocky players. The facemask is DOM and adds no draw call. Pick boxes stay on layer 1.

|            |                                                       |
| ---------- | ----------------------------------------------------- |
| Draw calls | 6 (grass, markings, two player meshes, numbers, ball) |
| Triangles  | 3,854                                                 |
| Budget     | ≤ 8 calls, ≤ 6,000 triangles, ≤ 4 MiB of textures     |
| Texture    | One 1024² jersey atlas, RGBA, 4 MiB                   |

The p95 gate is unchanged: this SwiftShader run is not a Celeron, and a 10 minute soak was not captured. On the earlier phase 1 run the ladder had already left L0 because frame time sat above 19 ms.

## Football players and the helmet (December 2026)

The budget went up on purpose: jointed players, their shadows, a high school field with bleachers and a 3D facemask replaced the block art and the page overlay.

|           | L0 and L1                                                                                                          | L2     | L3     |
| --------- | ------------------------------------------------------------------------------------------------------------------ | ------ | ------ |
| POV       | 15 calls, about 67,000 triangles                                                                                   | 45,000 | 27,000 |
| Broadcast | 12 calls, about 64,000 triangles                                                                                   | 41,000 | 25,000 |
| Top-down  | 6 calls, about 43,000 triangles                                                                                    |        |        |
| Budget    | at most 16 calls and 70,000 triangles                                                                              |        | 30,000 |
| Textures  | jersey atlas 1024², people and scoreboard 1024×512, trees 2048×256, turf 512², all RGBA with mipmaps, about 12 MiB |        |        |

There are no three.js lights and no shadow map. Joint angles are worked out once per player per frame and sent as one 80 byte record each; the vertex shader does the rest. Edges are smoothed (MSAA) only when the device starts at L0.

These counts come from the real scene drawn in Node on a software renderer. **No phone or Chromebook has been measured**, so the p95 gate above is still open.

## Player detection (issue #101)

Measured 2026-12-06 on a real Hudl Wide clip. **Gate met:** 2.1–2.5 s for an 8 s clip on WebGPU (gate 15 s), and no main-thread long tasks. WASM takes 46 s for the same clip.

Gate: one 8 second clip in under 15 s on WebGPU, with no main-thread long task over 100 ms. Record the WASM time too.

How to measure: run `npm run fetch-model`, then `npm run dev`, and open `/dev/detect`. Open a clip, pick a backend and press **Detect players**. Run it twice, because the first run includes the model download and later runs read it from the cache. The page prints a row for the table below. Long tasks are counted with `PerformanceObserver('longtask')`, which works in Chromium only.

| Model   | Backend | Decode    | Clip  | Frames | Wall   | Run mean | Run p95 | Long tasks   |
| ------- | ------- | --------- | ----- | ------ | ------ | -------- | ------- | ------------ |
| yolox_s | webgpu  | webcodecs | 8.0 s | 80     | 2.5 s  | 24 ms    | 21 ms   | 0 (max 0 ms) |
| yolox_s | webgpu  | webcodecs | 8.0 s | 80     | 2.2 s  | 21 ms    | 21 ms   | 0 (max 0 ms) |
| yolox_s | webgpu  | webcodecs | 8.0 s | 80     | 2.1 s  | 20 ms    | 21 ms   | 0 (max 0 ms) |
| yolox_s | webgpu  | webcodecs | 8.0 s | 80     | 2.1 s  | 20 ms    | 20 ms   | 0 (max 0 ms) |
| yolox_s | wasm    | webcodecs | 8.0 s | 80     | 46.1 s | 569 ms   | 601 ms  | 0 (max 0 ms) |

- **Machine:** the owner's laptop, Apple M3 Pro (12 CPU cores, 18 GPU cores), 18 GB, macOS 26.6. That is above mid-range. A mid-range laptop has not been measured; the WebGPU run has about 6× headroom under the gate.
- **Browser:** the Claude desktop app's built-in Chromium 156 pane, WebGPU on Metal 3. `crossOriginIsolated` is false on the dev server, so WASM ran single-threaded. With threads it would be faster.
- **Clips:** the first 8 s of two Wide clips from a real Hudl export (1920×1080, 30 fps, H.264), cut with `ffmpeg -c copy`. Rows 1–3 are one clip (23 players found per frame), row 4 the other (19 per frame). Row 3 ran after deleting the `vision-models-v1` cache: the model loaded in 0.5 s from the local dev server, so the cold run is no slower. Over a real network the 36 MB download comes first.
- **Long tasks:** the observer was checked in the same pane. A 150 ms busy loop is reported as one 150 ms long task. During detection it reported none.
- The film is a real team's and is not in the repo.
