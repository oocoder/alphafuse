# The demo video: how it is built, how it is verified, how to improve it

The published cut lives at
[releases/tag/demo-video](https://github.com/oocoder/alphafuse/releases/tag/demo-video)
(asset `alphafuse-demo.mp4`, ~2:10, 1080p). This note records what it is, how
it is reproduced, the gates every rebuild must pass, and the improvement
backlog. It exists so the video is a pipeline, not an artifact.

## What the video shows

Eight product states, one per beat, in the order a judge should meet them:

| # | State | Beat start | Caption |
|---|---|---|---|
| 1 | green opening portfolio | 0:00 | portfolio circuit-breaker guardian |
| 2 | verified shock, amber approval | 0:15.5 | verified shock - human approval required |
| 3 | approved and executed | 0:43.5 | approved and executed, hash chained |
| 4 | unverified rumor blocked (red) | 0:55.5 | unverified rumor - level one blocks |
| 5 | cooldown block (red) | 1:11.5 | cooldown - even true news cannot overtrade |
| 6 | quiet day (green) | 1:25.5 | no evidence, no trade |
| 7 | crash lab | 1:35.5 | eighteen adversarial scenarios, eleven invariants |
| 8 | settled, verifiable by anyone | 1:57.5 | append only, hash chained, verifiable by anyone |

The narration is a single voice-over track timed to those beats; the visuals
are the committed screenshots (`docs/screenshots/`) with motion applied in
post.

## How a rebuild works

```sh
# 1. audio: extract the narration track from the published asset
ffmpeg -i alphafuse-demo.mp4 -vn -c:a copy vo.m4a
# 2. visuals + assembly:
scripts/build-video.sh vo.m4a out.mp4
```

The build is two passes:

1. **Per beat**: screenshot upscaled 4x (7680x4320, lanczos) then a slow
   `zoompan` to 1080p. The 4x upscale is the anti-jitter fix: raw zoompan on a
   1080p source jitters because zoom steps land on non-integer pixel
   boundaries; averaging over a 4x4 block makes every step smooth. Zooms
   alternate in/out, pan drift varies per beat, caption drawn bottom-center.
2. **Assembly**: the eight clips chain through 0.5s eased crossfades at the
   exact beat starts, the narration is the audio bed, and seven soft
   pink-noise whooshes (0.5s, ~14dB under the voice) mark the transitions.

The beat map is pinned in the script and must match the narration track. If
the narration is ever re-recorded, re-derive the beat starts: sample the new
video or recording at 1s intervals, match each sample to the closest
screenshot (small average-hash), and read the run boundaries off the
per-second argmin sequence.

## Verification gates (every rebuild must pass all of these)

Learned the hard way: "the command exited 0" is not a gate. On one rebuild
the image demuxer defaulted to 25fps while the script assumed 30, and the
video stream silently came out 23.8s against a 130.24s audio track.

- **Durations agree**: video and audio streams both 130.24s +/- 0.1s
- **Audio carries over**: `volumedetect` mean/max within 0.5dB of the
  narration track alone (the VO must not be lost or drowned)
- **Beat arc**: sample the fuse area (crop ~400x260 at top-left) at the eight
  beat midpoints; expect green, amber, green, red, red, green, (crash lab
  dark), green
- **Motion smoothness**: 90 consecutive frames mid-beat, grayscale 64x36,
  mean per-frame delta and its coefficient of variation. The original shaky
  cut measured delta-cv 1.787 (spiky sawtooth); the current build measures
  0.501. Reject anything above ~0.8
- **Captions present**: bottom band has bright pixels at a mid-beat frame
- **Publish discipline**: clobber the asset under the same name
  (`alphafuse-demo.mp4`), keep the previous cut locally for instant revert,
  and re-download the asset to confirm the CDN serves the new bytes

## Improvement backlog

Roughly in value order; all are incremental to the committed script.

1. **Hybrid source footage.** The action beats (shock, approve) currently use
   stills. A stronger cut intercuts real interaction: the repo has a CDP
   screen-recording driver pattern (headless Chrome over the demo server,
   per-beat DOM assertions) that produced an earlier take. Motion beats from
   a real recording + state beats as ken-burns stills is the Tella-class mix.
2. **Native per-beat narration.** The narration is one track; beat pacing is
   inherited from it. Regenerating per-beat clips lets each beat's dwell be
   derived from its own VO duration (beat length = VO + 1s), removing the
   pinned beat map entirely.
3. **Better SFX.** The whooshes are synthesized pink noise. A small CC0
   library (whoosh, soft click for the approval, low riser into the shock)
   with the same ducking would read more polished.
4. **Auto beat-mapping.** Derive beat starts from silence detection on the
   narration (0.5s+ gaps between beats) instead of frame matching; makes the
   pipeline robust to any re-record.
5. **Streaming encodes.** One high-bitrate master (current) plus a
   ~10MB 720p companion would load faster on venue Wi-Fi; the release can
   hold both.
6. **Human ears + eyes gate.** Every mechanical gate passed on the first
   shaky cut except smoothness. The two gates machines are worst at: does the
   voice sound right, and do the captions and motion feel professional. A
   one-watch review before clobbering is part of the pipeline, not optional.
