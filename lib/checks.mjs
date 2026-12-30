import { existsSync, readFileSync } from 'node:fs';
import { probe, run } from './media.mjs';
import { parseSrt, wordErrorRate } from './subtitles.mjs';

const big = { maxBuffer: 256 * 1024 * 1024 };
const RATE = 16000;

async function samples(file) {
  const { stdout } = await run('ffmpeg', ['-v', 'error', '-i', file, '-vn', '-ac', '1', '-ar', String(RATE), '-f', 's16le', '-'], { ...big, encoding: 'buffer' });
  return new Int16Array(stdout.buffer, stdout.byteOffset, Math.floor(stdout.length / 2));
}

const level = (data, from, to) => {
  const a = Math.max(0, Math.floor(from * RATE)), b = Math.min(data.length, Math.floor(to * RATE));
  if (b <= a) return null;
  let sum = 0;
  for (let i = a; i < b; i++) sum += (data[i] / 32768) ** 2;
  return 10 * Math.log10(sum / (b - a) + 1e-12);
};

async function loudness(file) {
  const { stderr } = await run('ffmpeg', ['-hide_banner', '-nostats', '-i', file, '-vn', '-af', 'ebur128=peak=true', '-f', 'null', '-'], big);
  const tail = stderr.slice(stderr.lastIndexOf('Summary'));
  return { lufs: Number(tail.match(/I:\s+(-?[\d.]+)/)?.[1]), peak: Number(tail.match(/Peak:\s+(-?[\d.]+)/)?.[1]) };
}

/**
 * Compares frame 1 with frame 1, not second 1 with second 1: ModelArk encodes the picture again and
 * may start it a few hundredths of a second later, which would look like a different picture.
 */
async function pictureSimilarity(original, dubbed) {
  const every = 'select=not(mod(n\\,10)),settb=1/30,setpts=N,scale=960:-2'; // whole-number clock: no rounding, no mispaired frames
  const { stderr } = await run('ffmpeg', ['-hide_banner', '-nostats', '-i', original, '-i', dubbed, '-filter_complex', `[0:v]${every}[a];[1:v]${every}[b];[a][b]ssim`, '-an', '-fps_mode', 'passthrough', '-f', 'null', '-'], big);
  return Number(stderr.match(/All:([\d.]+)/)?.[1]);
}

async function pictureTrack(file) {
  const { stdout } = await run('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-count_packets', '-show_entries', 'stream=start_time,nb_read_packets', '-of', 'json', file]);
  const stream = JSON.parse(stdout).streams[0];
  return { start: Number(stream?.start_time ?? 0), frames: Number(stream?.nb_read_packets ?? 0) };
}

const verdict = (ok, warn = false) => (ok ? 'pass' : warn ? 'review' : 'fail');
const round = (n, d = 2) => (n === null || Number.isNaN(n) ? null : Number(n.toFixed(d)));

/**
 * Measures what a machine can measure. Translation quality, naturalness and speaker likeness need
 * a person who speaks the language: they are listed as "listen", never as passed.
 */
export async function checkLocalization({ original, scriptSrt, files, language, glossary = [] }) {
  const [source, output] = await Promise.all([probe(original), probe(files.video)]);
  const [ssim, before, after, loudSource, loudOutput, pcmSource, pcmOutput] = await Promise.all([pictureSimilarity(original, files.video), pictureTrack(original), pictureTrack(files.video), loudness(original), loudness(files.video), samples(original), samples(files.video)]);
  const read = (file) => (file && existsSync(file) ? parseSrt(readFileSync(file, 'utf8')) : null);
  const own = read(scriptSrt), target = read(files.srt), heard = read(files.sourceSrt);
  const script = own ?? heard ?? []; // without subtitles of your own: what Seed Audio heard in the original
  const checks = [];
  const add = (id, label, result, detail) => checks.push({ id, label, result, detail });

  const drift = Math.abs(output.seconds - source.seconds);
  add('integrity', 'Video file', verdict(output.video?.width === source.video.width && output.video?.height === source.video.height && drift <= 0.1 && Boolean(output.audio), drift <= 0.5 && Boolean(output.audio)),
    `${output.video?.width}×${output.video?.height}, ${output.seconds.toFixed(2)} s (original ${source.seconds.toFixed(2)} s), ${output.audio ? `${output.audio.codec} audio` : 'no audio'}`);
  const late = after.start - before.start;
  add('picture', 'Picture kept', verdict(ssim >= 0.98 && before.frames === after.frames && Math.abs(late) <= 0.1, ssim >= 0.95),
    `${after.frames} of ${before.frames} frames, similarity ${round(ssim, 4)} (1 = identical)${Math.abs(late) >= 0.01 ? `, picture starts ${Math.round(late * 1000)} ms ${late > 0 ? 'later' : 'earlier'}` : ''}`);
  add('loudness', 'Loudness', verdict(Math.abs(loudOutput.lufs - loudSource.lufs) <= 3 && loudOutput.peak <= 0, true), `${loudOutput.lufs} LUFS (original ${loudSource.lufs}), peak ${loudOutput.peak} dBFS`);

  // Gaps in the original script hold only music and interface sounds, so their level can be compared.
  const taken = [...script, ...(target ?? [])].sort((a, b) => a.start - b.start);
  const gaps = [];
  let cursor = 0;
  for (const cue of [...taken, { start: source.seconds - 1.8, end: source.seconds }]) {
    if (cue.start - cursor > 0.7) gaps.push([cursor + 0.2, cue.start - 0.2]);
    cursor = Math.max(cursor, cue.end);
  }
  const differences = gaps.map(([a, b]) => level(pcmOutput, a, b) - level(pcmSource, a, b));
  const shift = differences.length ? differences.reduce((a, b) => a + b, 0) / differences.length : null;
  add('background', 'Background in speech gaps', shift === null ? 'listen' : verdict(Math.abs(shift) <= 4, true), shift === null ? 'no shared gap between the languages; compare by ear' : `${shift > 0 ? '+' : ''}${round(shift, 1)} dB against the original over ${gaps.length} gap(s)`);

  if (target?.length) {
    const text = target.map((c) => c.text).join(' ');
    // Glossary pairs with the same word on both sides are names that must not be translated.
    const original = script.map((c) => c.text).join(' ');
    const names = glossary.filter((g) => g.target === g.source).map((g) => ({ name: g.source, spoken: original.split(g.source).length - 1, kept: text.split(g.source).length - 1 })).filter((n) => n.spoken);
    if (names.length) add('brand', 'Names kept', verdict(names.every((n) => n.kept >= n.spoken), names.every((n) => n.kept > 0)), names.map((n) => `${n.name}: ${n.kept} of ${n.spoken}`).join(', '));
    const lower = text.toLocaleLowerCase(language);
    const terms = glossary.filter((g) => g.target && g.target !== g.source && script.some((c) => c.text.toLowerCase().includes(g.source.toLowerCase())));
    if (terms.length) {
      const missing = terms.filter((g) => !lower.includes(g.target.toLocaleLowerCase(language)));
      add('terms', 'Glossary terms', verdict(!missing.length, true), missing.length ? `not found word for word (may be inflected): ${missing.map((g) => g.target).join(', ')}` : terms.map((g) => g.target).join(', '));
    }
    if (script.length) {
      const offsets = script.map((cue) => Math.min(...target.map((t) => Math.abs(t.start - cue.start))));
      const worst = Math.max(...offsets), last = Math.max(...target.map((c) => c.end));
      add('timing', 'Timing', verdict(worst <= 1 && last <= source.seconds, true), `start of each original line within ${round(worst)} s of a translated line; speech ends at ${round(last)} s`);
    }
  } else add('subtitles', 'Target subtitles', 'fail', 'missing');
  if (heard?.length && own?.length) {
    const wer = wordErrorRate(own.map((c) => c.text).join(' '), heard.map((c) => c.text).join(' '));
    add('recognition', 'Original understood', verdict(wer <= 0.05, wer <= 0.15), `${round(100 - wer * 100, 1)}% of the script recognised word for word`);
  }
  for (const [id, label] of [['translation', 'Translation accuracy'], ['naturalness', 'Natural delivery'], ['speaker', 'Same speaker'], ['lipsync', 'Camera picture and speech']]) add(id, label, 'listen', 'needs a human reviewer');
  return { checks, target, heard, script };
}
