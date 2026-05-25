import { createWriteStream } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const require = createRequire(import.meta.url);

export type MixAudioTrack = {
  path: string;
  volume: number;
  loop?: boolean;
};

export function resolveFfmpegPath(configuredPath: string | null) {
  if (configuredPath?.trim()) {
    return configuredPath;
  }

  const bundledPath = require('ffmpeg-static') as string | null;

  if (!bundledPath) {
    throw new Error('没有找到内置 FFmpeg，请在设置里手动填写 ffmpeg.exe 路径');
  }

  return bundledPath.replace('app.asar', 'app.asar.unpacked');
}

export async function downloadRemoteVideo(input: {
  url: string;
  workspaceDir: string;
  episodeId: string;
  storyboardId: string;
  provider: string;
}) {
  const mediaDir = resolve(input.workspaceDir, 'media', input.episodeId);
  const outputPath = join(mediaDir, `${input.storyboardId}-${input.provider}.mp4`);

  await mkdir(mediaDir, { recursive: true });

  const response = await fetch(input.url);

  if (!response.ok || !response.body) {
    throw new Error(`视频下载失败 ${response.status}`);
  }

  await streamToFile(response.body, outputPath);
  return outputPath;
}

export async function assembleEpisodeWithFfmpeg(input: {
  ffmpegPath: string;
  workspaceDir: string;
  episodeId: string;
  videoPaths: string[];
  audioPaths?: string[];
  additionalAudioTracks?: MixAudioTrack[];
}) {
  if (input.videoPaths.length === 0) {
    throw new Error('没有可合成的视频文件');
  }

  const exportsDir = resolve(input.workspaceDir, 'exports');
  const listPath = join(exportsDir, `${input.episodeId}-concat.txt`);
  const audioListPath = join(exportsDir, `${input.episodeId}-voice-concat.txt`);
  const videoOnlyPath = join(exportsDir, `${input.episodeId}-video-only.mp4`);
  const voicePath = join(exportsDir, `${input.episodeId}-voice.mp3`);
  const outputPath = join(exportsDir, `${input.episodeId}-final.mp4`);

  await mkdir(exportsDir, { recursive: true });
  await writeFile(
    listPath,
    input.videoPaths.map((videoPath) => `file '${videoPath.replace(/'/g, "'\\''")}'`).join('\n'),
    'utf8',
  );

  try {
    await execFileAsync(input.ffmpegPath, [
      '-y',
      '-f',
      'concat',
      '-safe',
      '0',
      '-i',
      listPath,
      '-c',
      'copy',
      videoOnlyPath,
    ]);
  } catch {
    await execFileAsync(input.ffmpegPath, [
      '-y',
      '-f',
      'concat',
      '-safe',
      '0',
      '-i',
      listPath,
      '-c:v',
      'libx264',
      '-c:a',
      'aac',
      videoOnlyPath,
    ]);
  }

  const audioPaths = input.audioPaths?.filter(Boolean) ?? [];
  const additionalAudioTracks = input.additionalAudioTracks?.filter((track) => track.path) ?? [];

  if (audioPaths.length === 0 && additionalAudioTracks.length === 0) {
    return videoOnlyPath;
  }

  const mixInputs: MixAudioTrack[] = [];

  if (audioPaths.length > 0) {
    await writeFile(
      audioListPath,
      audioPaths.map((audioPath) => `file '${audioPath.replace(/'/g, "'\\''")}'`).join('\n'),
      'utf8',
    );
    await execFileAsync(input.ffmpegPath, [
      '-y',
      '-f',
      'concat',
      '-safe',
      '0',
      '-i',
      audioListPath,
      '-c',
      'copy',
      voicePath,
    ]);
    mixInputs.push({ path: voicePath, volume: 1, loop: false });
  }

  mixInputs.push(...additionalAudioTracks.map(normalizeMixAudioTrack));

  const args = ['-y', '-i', videoOnlyPath];

  for (const track of mixInputs) {
    if (track.loop) {
      args.push('-stream_loop', '-1');
    }
    args.push('-i', track.path);
  }

  const volumeFilters = mixInputs
    .map((track, index) => `[${index + 1}:a]volume=${track.volume.toFixed(3)}[a${index}]`)
    .join(';');
  const labels = mixInputs.map((_, index) => `[a${index}]`).join('');
  args.push(
    '-filter_complex',
    `${volumeFilters};${labels}amix=inputs=${mixInputs.length}:duration=longest:dropout_transition=2:normalize=0,apad[a]`,
    '-map',
    '0:v:0',
    '-map',
    '[a]',
    '-c:v',
    'copy',
    '-c:a',
    'aac',
    '-shortest',
    outputPath,
  );

  await execFileAsync(input.ffmpegPath, args);

  return outputPath;
}

function normalizeMixAudioTrack(track: MixAudioTrack): MixAudioTrack {
  return {
    path: track.path,
    volume: Number.isFinite(track.volume) ? Math.min(Math.max(track.volume, 0), 2) : 0.35,
    loop: track.loop ?? false,
  };
}

function streamToFile(stream: ReadableStream<Uint8Array>, outputPath: string) {
  return new Promise<void>((resolvePromise, reject) => {
    const fileStream = createWriteStream(outputPath);

    fileStream.on('finish', resolvePromise);
    fileStream.on('error', reject);

    stream
      .pipeTo(
        new WritableStream({
          write(chunk) {
            fileStream.write(Buffer.from(chunk));
          },
          close() {
            fileStream.end();
          },
          abort(reason) {
            fileStream.destroy(reason);
          },
        }),
      )
      .catch(reject);
  });
}
