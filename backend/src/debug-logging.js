const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const DEFAULT_DEBUG_LOG_DIRECTORY = path.join(__dirname, '..', 'debug-logs');

const AUDIO_EXTENSIONS = {
  'audio/aac': 'aac',
  'audio/mp4': 'mp4',
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/ogg': 'ogg',
  'audio/wav': 'wav',
  'audio/webm': 'webm',
  'audio/x-wav': 'wav',
};

async function saveAudioInput(file, directory = DEFAULT_DEBUG_LOG_DIRECTORY) {
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const requestId = `${timestamp}_${randomUUID()}`;
  const requestDirectory = path.join(directory, requestId);
  const extension = AUDIO_EXTENSIONS[file.mimetype] || 'audio';

  await fs.mkdir(requestDirectory, { recursive: true, mode: 0o700 });
  await fs.chmod(requestDirectory, 0o700);
  await fs.writeFile(path.join(requestDirectory, `input.${extension}`), file.buffer, { mode: 0o600, flag: 'wx' });
  await fs.writeFile(
    path.join(requestDirectory, 'request.json'),
    `${JSON.stringify({
      requestId,
      receivedAt: new Date().toISOString(),
      mimeType: file.mimetype,
      sizeBytes: file.size,
    }, null, 2)}\n`,
    { mode: 0o600, flag: 'wx' },
  );

  return { requestId, requestDirectory };
}

async function saveGeminiResponse(debugEntry, result) {
  if (!debugEntry) return;

  await fs.writeFile(
    path.join(debugEntry.requestDirectory, 'gemini-response.json'),
    `${JSON.stringify({ requestId: debugEntry.requestId, ...result }, null, 2)}\n`,
    { mode: 0o600, flag: 'wx' },
  );
}

module.exports = { DEFAULT_DEBUG_LOG_DIRECTORY, saveAudioInput, saveGeminiResponse };
