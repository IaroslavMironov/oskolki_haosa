S=$1; T=$2; shift 2
ffmpeg -v error -y -ss $S -t $T -i song.wav s.wav
whisper-cli -m ~/.voicetotext/models/ggml-small.bin -l ru -f s.wav -np -ml 1 -sow -dtw small -oj -of s --prompt "$*" >/dev/null 2>&1
node -e 'const j=require("./s.json");const S=+process.argv[1];console.log(j.transcription.filter(s=>s.text.trim()).map(s=>{const t=0;return s.text.trim()+"@"+(S+(t?t.t_dtw/100:s.offsets.from/1000)).toFixed(2)+"/"+(S+s.offsets.from/1000).toFixed(2)}).join("  "))' $S
