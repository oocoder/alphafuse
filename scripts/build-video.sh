#!/bin/bash
# build-video.sh — rebuild the demo video from the committed screenshots.
#
# The published cut (releases/tag/demo-video) is: eight product states,
# smooth ken-burns zoom (4x-upscaled zoompan, no subpixel jitter), eased
# crossfades, the Aria narration track, subtle transition whooshes, and
# short lowercase captions. This script reproduces the visuals from
# docs/screenshots; the audio is the narration track extracted from the
# published asset (ffmpeg -i <mp4> -vn -c:a copy vo.m4a).
#
# Usage: scripts/build-video.sh [vo.m4a] [out.mp4]
#   vo.m4a defaults to ./vo.m4a; out.mp4 to ./alphafuse-demo.mp4.
# Requires: ffmpeg with zoompan/xfade/drawtext (any 5.x+), python3 for timing math.
#
# Beat map below is pinned: it matches the narration track exactly. If the
# narration is ever re-recorded, re-derive the beat starts (see docs/VIDEO.md).
set -euo pipefail
cd "$(dirname "$0")/.."

VO="${1:-./vo.m4a}"
OUT="${2:-./alphafuse-demo.mp4}"
SHOTS=docs/screenshots
FONT="/System/Library/Fonts/Supplemental/Arial.ttf"
FPS=30
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

[ -f "$VO" ] || { echo "missing $VO (extract: ffmpeg -i <published-mp4> -vn -c:a copy vo.m4a)" >&2; exit 1; }

# Beat start times (s), derived from the narration track; see docs/VIDEO.md.
declare -a BEAT_START=(0 15.5 43.5 55.5 71.5 85.5 95.5 117.5)
END=130.27
declare -a CAP=(
  "portfolio circuit-breaker guardian"
  "verified shock - human approval required"
  "approved and executed, hash chained"
  "unverified rumor - level one blocks"
  "cooldown - even true news cannot overtrade"
  "no evidence, no trade"
  "eighteen adversarial scenarios, eleven invariants"
  "append only, hash chained, verifiable by anyone"
)
declare -a SHOT=(01-initial 02-shock-amber 03-approved 04-rumor-blocked 05-cooldown-blocked 06-quiet-day 07-crash-lab 08-settled)

for i in 0 1 2 3 4 5 6 7; do
  s=${BEAT_START[$i]}; e=${BEAT_END[$i]:-$END}
  [ $i -lt 7 ] && e=${BEAT_START[$((i+1))]}
  # clip duration: span + 0.5 consumed by the next crossfade; last clip exact
  if [ $i -lt 7 ]; then d=$(python3 -c "print($e-$s+0.5)"); else d=$(python3 -c "print($END-$s)"); fi
  nf=$(python3 -c "print(int(round($d*$FPS)))")
  # alternate zoom-in / zoom-out, gentle diagonal drift, varied per beat
  if [ $((i % 2)) -eq 0 ]; then ZEXPR="1+0.06*on/$nf"; else ZEXPR="1.06-0.06*on/$nf"; fi
  PX=$(python3 -c "print(60 if $i%3==0 else -60 if $i%3==1 else 0)")
  PY=$(python3 -c "print(-40 if $i%2==0 else 40)")
  echo "beat $((i+1)): dur=$d"
  ffmpeg -hide_banner -loglevel error -y \
    -loop 1 -framerate $FPS -t "$d" -i "$SHOTS/${SHOT[$i]}.png" \
    -vf "scale=7680:4320:flags=lanczos,zoompan=z='$ZEXPR':x='(iw-iw/zoom)/2+$PX*on/$nf':y='(ih-ih/zoom)/2+$PY*on/$nf':d=1:s=1920x1080:fps=$FPS,format=yuv420p,drawtext=fontfile=$FONT:text='${CAP[$i]}':fontcolor=white@0.92:fontsize=40:x=(w-text_w)/2:y=h-96:box=1:boxcolor=black@0.45:boxborderw=14" \
    -frames:v "$nf" -r $FPS -c:v libx264 -preset medium -crf 19 "$WORK/clip$((i+1)).mp4"
done

# transition whooshes: soft pink-noise swells, ducked under the narration
WHOOSH=""
for t in 15.5 43.5 55.5 71.5 85.5 95.5 117.5; do
  ms=$(python3 -c "print(int(($t+0.1)*1000))")
  WHOOSH="$WHOOSH; anoisesrc=color=pink:duration=0.5:amplitude=0.5,highpass=f=250,lowpass=f=2800,afade=t=in:st=0:d=0.25,afade=t=out:st=0.25:d=0.25,volume=0.10,adelay=$ms|${ms} [w$t]"
done
WHOOSH="${WHOOSH:2}"

ffmpeg -hide_banner -loglevel error -y \
  -i "$WORK/clip1.mp4" -i "$WORK/clip2.mp4" -i "$WORK/clip3.mp4" -i "$WORK/clip4.mp4" \
  -i "$WORK/clip5.mp4" -i "$WORK/clip6.mp4" -i "$WORK/clip7.mp4" -i "$WORK/clip8.mp4" \
  -i "$VO" \
  -filter_complex "\
[0:v][1:v]xfade=transition=fade:duration=0.5:offset=15.5[v1];\
[v1][2:v]xfade=transition=smoothleft:duration=0.5:offset=43.5[v2];\
[v2][3:v]xfade=transition=fade:duration=0.5:offset=55.5[v3];\
[v3][4:v]xfade=transition=smoothup:duration=0.5:offset=71.5[v4];\
[v4][5:v]xfade=transition=fade:duration=0.5:offset=85.5[v5];\
[v5][6:v]xfade=transition=smoothleft:duration=0.5:offset=95.5[v6];\
[v6][7:v]xfade=transition=fade:duration=0.5:offset=117.5[vout];\
$WHOOSH;\
[8:a][w15.5][w43.5][w55.5][w71.5][w85.5][w95.5][w117.5]amix=inputs=8:duration=first:normalize=0[aout]" \
  -map "[vout]" -map "[aout]" -c:v libx264 -preset medium -crf 19 -pix_fmt yuv420p \
  -c:a aac -b:a 192k -movflags +faststart -t 130.27 "$OUT"
echo "=== built $OUT ==="
ffprobe -v quiet -show_entries stream=codec_type,duration -of default=noprint_wrappers=1 "$OUT"
