import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { promisify } from 'node:util';
import { LIMITS } from './manifest.mjs';

const exec = promisify(execFile);
export const run = (command, args, options) => exec(command, args, options).catch((error) => {
  if (error.code !== 'ENOENT' || !/^ff(mpeg|probe)$/.test(command)) throw error;
  throw Object.assign(new Error(`${command} was not found. Install FFmpeg (macOS: brew install ffmpeg, Windows: winget install ffmpeg), then open a new terminal.`), { missingTool: true });
});
const big = { maxBuffer: 64 * 1024 * 1024 };

export async function probe(file) {
  const { stdout } = await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration,size:stream=codec_type,codec_name,width,height,avg_frame_rate,sample_rate,channels,duration', '-of', 'json', file], big);
  const info = JSON.parse(stdout);
  const video = info.streams.find((s) => s.codec_type === 'video');
  const audio = info.streams.find((s) => s.codec_type === 'audio');
  const [n, d] = (video?.avg_frame_rate ?? '0/1').split('/').map(Number);
  return {
    seconds: Number(info.format.duration), bytes: Number(info.format.size),
    video: video && { codec: video.codec_name, width: video.width, height: video.height, fps: d ? n / d : 0 },
    audio: audio && { codec: audio.codec_name, sampleRate: Number(audio.sample_rate), channels: audio.channels, seconds: Number(audio.duration) },
  };
}

export async function sha256(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

const within = (value, [low, high]) => value >= low && value <= high;

/** Checks a local master against the documented input limits, before any upload or paid call. */
export async function inspectSource(video) {
  if (!(await stat(video.path).catch(() => null))?.isFile()) return { problems: [`file not found: ${video.file}`] };
  let info;
  try {
    info = await probe(video.path);
  } catch (error) {
    if (error.missingTool) throw error;
    return { problems: ['the file cannot be read as a video; it may be damaged or not fully copied'] };
  }
  const problems = [];
  const v = info.video;
  if (!v) problems.push('no video track');
  else {
    if (!within(v.width, LIMITS.side) || !within(v.height, LIMITS.side)) problems.push(`${v.width}×${v.height}: each side must be ${LIMITS.side.join('–')} px`);
    if (!within(v.width * v.height, LIMITS.pixels)) problems.push(`${v.width}×${v.height} is outside the supported pixel count (up to 1080p)`);
    if (!within(v.width / v.height, LIMITS.aspect)) problems.push('aspect ratio is not supported');
    if (!within(Math.round(v.fps * 100) / 100, LIMITS.fps)) problems.push(`${v.fps} fps is outside ${LIMITS.fps.join('–')}`);
  }
  if (!info.audio) problems.push('no audio track: there is no speech to translate');
  if (!within(info.seconds, LIMITS.seconds)) problems.push(`${info.seconds.toFixed(1)}s long: a video must have ${LIMITS.seconds.join('–')}s (6 minutes at most)`);
  const cap = video.url?.startsWith('tos://') ? LIMITS.tosBytes : LIMITS.httpBytes;
  if (info.bytes > cap) problems.push(`${(info.bytes / 1e6).toFixed(0)} MB is above the ${cap / 1e6} MB limit`);
  return { ...info, problems };
}
