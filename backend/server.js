require('dotenv').config();
const express = require('express');
const multer = require('multer');
const cors = require('cors');
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const OpenAI = require('openai');
const Anthropic = require('@anthropic-ai/sdk');
const ffmpegPath = require('ffmpeg-static');
const rateLimit = require('express-rate-limit');
const { Document, Packer, Paragraph, TextRun, AlignmentType } = require('docx');

const app = express();
const PORT = process.env.PORT || 3001;

// Transcription still runs on OpenAI Whisper — Claude's API has no audio
// input, so there's no way to transcribe with Claude directly. Manual
// generation (the text-writing step) runs on Claude.
// Models — overridable via .env without touching code
const CLAUDE_MODEL = process.env.ANTHROPIC_MODEL || 'claude-sonnet-5';
const TRANSCRIBE_MODEL = process.env.OPENAI_TRANSCRIBE_MODEL || 'whisper-1';

// Whisper API hard limit is 25 MB per request; stay under it
const WHISPER_MAX_BYTES = 24 * 1024 * 1024;
const UPLOAD_MAX_BYTES = 200 * 1024 * 1024;
const SEGMENT_SECONDS = 900; // 15-min chunks (~5 MB as 48 kbps mono mp3)

app.use(cors({ origin: '*', methods: ['GET', 'POST'] }));
app.use(express.json({ limit: '1mb' }));
app.use(express.static(path.join(__dirname, '..', 'frontend')));

const generateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many requests. Please wait a few minutes and try again.' },
});

// Boot even without keys so the server can serve the UI and report a
// friendly error at request time instead of crashing on startup.
const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY || 'missing-key' });
const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY || 'missing-key' });

const uploadsDir = path.join(__dirname, 'uploads');
if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir);

const ALLOWED_EXTENSIONS = ['.mp3', '.m4a', '.wav', '.m4v', '.mp4', '.webm', '.ogg', '.flac', '.mpga', '.mpeg'];

const storage = multer.diskStorage({
  destination: uploadsDir,
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, `audio-${Date.now()}-${crypto.randomBytes(4).toString('hex')}${ext}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: UPLOAD_MAX_BYTES },
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (ALLOWED_EXTENSIONS.includes(ext)) {
      cb(null, true);
    } else {
      cb(new Error(`Unsupported file type "${ext}". Allowed: ${ALLOWED_EXTENSIONS.join(', ')}`));
    }
  },
});

// ─── In-memory job store ─────────────────────────────────────────────────────
// Jobs live for 30 minutes after completion so the client can fetch results,
// then get swept. Good enough for a local/single-user deployment; swap for
// Redis + a real queue when going multi-user.

const jobs = new Map();
const JOB_TTL_MS = 30 * 60 * 1000;

function createJob() {
  const id = crypto.randomUUID();
  const job = {
    id,
    status: 'processing',
    stage: 'queued',
    percent: 0,
    message: 'Queued',
    result: null,
    error: null,
    createdAt: Date.now(),
    finishedAt: null,
  };
  jobs.set(id, job);
  return job;
}

function updateJob(job, stage, percent, message) {
  job.stage = stage;
  job.percent = percent;
  job.message = message;
}

setInterval(() => {
  const now = Date.now();
  for (const [id, job] of jobs) {
    if (job.finishedAt && now - job.finishedAt > JOB_TTL_MS) jobs.delete(id);
  }
}, 60 * 1000).unref();

// ─── Routes ──────────────────────────────────────────────────────────────────

app.post('/api/generate', generateLimiter, (req, res) => {
  upload.single('audio')(req, res, (err) => {
    if (err) {
      const msg =
        err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE'
          ? 'File is too large. Maximum size is 200 MB.'
          : err.message;
      return res.status(400).json({ error: msg });
    }
    if (!req.file) {
      return res.status(400).json({ error: 'Audio file is required.' });
    }

    const job = createJob();
    const positionDescription = String(req.body.positionDescription || '').slice(0, 20000).trim();

    // Respond immediately; process in the background. The client polls /api/jobs/:id.
    res.status(202).json({ jobId: job.id });

    processJob(job, req.file, positionDescription).catch((e) => {
      console.error(`[job ${job.id}] unexpected failure:`, e);
      failJob(job, e);
    });
  });
});

app.get('/api/jobs/:id', (req, res) => {
  const job = jobs.get(req.params.id);
  if (!job) return res.status(404).json({ error: 'Job not found or expired.' });

  const payload = {
    id: job.id,
    status: job.status,
    stage: job.stage,
    percent: job.percent,
    message: job.message,
  };
  if (job.status === 'done') payload.result = job.result;
  if (job.status === 'error') payload.error = job.error;
  res.json(payload);
});

app.get('/api/health', (req, res) => {
  res.json({ ok: true, chatModel: CLAUDE_MODEL, transcribeModel: TRANSCRIBE_MODEL });
});

// ─── Pipeline ────────────────────────────────────────────────────────────────

async function processJob(job, file, positionDescription) {
  const tempPaths = [file.path];
  try {
    // 1. Transcribe (chunking large files first)
    updateJob(job, 'transcribing', 5, 'Preparing audio');
    let transcript;

    if (file.size <= WHISPER_MAX_BYTES) {
      updateJob(job, 'transcribing', 10, 'Transcribing audio');
      transcript = await transcribeFile(file.path);
    } else {
      updateJob(job, 'transcribing', 8, 'Large file — compressing and splitting audio');
      const chunks = await splitAudio(file.path);
      tempPaths.push(...chunks);
      const parts = [];
      for (let i = 0; i < chunks.length; i++) {
        updateJob(
          job,
          'transcribing',
          10 + Math.round(((i + 1) / chunks.length) * 45),
          `Transcribing part ${i + 1} of ${chunks.length}`
        );
        parts.push(await transcribeFile(chunks[i]));
      }
      transcript = parts.join(' ');
    }

    if (!transcript || !transcript.trim()) {
      throw new UserFacingError('No speech was detected in the recording. Please check the file and try again.');
    }
    console.log(`[job ${job.id}] transcript: ${transcript.length} chars`);

    // 2. Generate manual
    updateJob(job, 'generating', 60, 'Generating operations manual');
    const manual = await generateManual(transcript, positionDescription);
    console.log(`[job ${job.id}] manual: ${manual.length} chars`);

    // 3. Build Word document
    updateJob(job, 'building', 90, 'Building Word document');
    const docBuffer = await buildWordDocument(manual);

    job.result = { transcript, manual, docBase64: docBuffer.toString('base64') };
    job.status = 'done';
    updateJob(job, 'done', 100, 'Complete');
    job.finishedAt = Date.now();
  } catch (err) {
    failJob(job, err);
  } finally {
    await Promise.all(
      tempPaths.map((p) => fsp.unlink(p).catch(() => {}))
    );
  }
}

class UserFacingError extends Error {}

function failJob(job, err) {
  console.error(`[job ${job.id}] failed:`, err);
  job.status = 'error';
  job.stage = 'error';
  job.error = friendlyError(err);
  job.finishedAt = Date.now();
}

// Map internal/provider errors to safe, actionable messages — never leak internals.
function friendlyError(err) {
  if (err instanceof UserFacingError) return err.message;
  const status = err?.status || err?.response?.status;
  const code = err?.code || err?.error?.code;
  const provider = err instanceof Anthropic.APIError ? 'Claude' : 'OpenAI';
  const envVar = provider === 'Claude' ? 'ANTHROPIC_API_KEY' : 'OPENAI_API_KEY';
  if (status === 401) return `The ${provider} API key is missing or invalid. Check ${envVar} in backend/.env.`;
  if (status === 429 || code === 'insufficient_quota' || code === 'rate_limit_error')
    return `${provider} rate limit or quota reached. Check your ${provider} account billing, then try again.`;
  if (status === 413) return 'The audio file is too large for the transcription service.';
  if (code === 'ENOENT' || /ffmpeg/i.test(err?.message || ''))
    return 'Audio processing failed while splitting the file. Try a shorter or smaller recording.';
  return 'Something went wrong while processing your recording. Please try again.';
}

async function transcribeFile(filePath) {
  const transcription = await openai.audio.transcriptions.create({
    file: fs.createReadStream(filePath),
    model: TRANSCRIBE_MODEL,
  });
  return transcription.text;
}

// Re-encode to 48 kbps mono mp3 and split into 15-minute segments so every
// chunk lands well under the Whisper request limit.
function splitAudio(inputPath) {
  return new Promise((resolve, reject) => {
    const outPattern = inputPath.replace(path.extname(inputPath), '') + '-chunk-%03d.mp3';
    const args = [
      '-hide_banner', '-loglevel', 'error',
      '-i', inputPath,
      '-vn', '-ac', '1', '-ar', '16000', '-b:a', '48k',
      '-f', 'segment', '-segment_time', String(SEGMENT_SECONDS),
      '-reset_timestamps', '1',
      outPattern,
    ];
    const proc = spawn(ffmpegPath, args);
    let stderr = '';
    proc.stderr.on('data', (d) => (stderr += d));
    proc.on('error', reject);
    proc.on('close', async (code) => {
      if (code !== 0) return reject(new Error(`ffmpeg exited with code ${code}: ${stderr}`));
      const dir = path.dirname(inputPath);
      const prefix = path.basename(outPattern).split('%')[0];
      const files = (await fsp.readdir(dir))
        .filter((f) => f.startsWith(prefix) && f.endsWith('.mp3'))
        .sort()
        .map((f) => path.join(dir, f));
      if (!files.length) return reject(new Error('ffmpeg produced no output segments'));
      resolve(files);
    });
  });
}

async function generateManual(transcript, positionDescription) {
  const systemPrompt =
    'You are an expert operations documentation specialist. Based on the following transcript of a knowledge capture interview, create a comprehensive, professionally structured operations manual and SOPs. Format it clearly with headers, subheadings, and numbered steps where appropriate.';

  const userContent = [
    positionDescription ? `POSITION DESCRIPTION:\n${positionDescription}\n` : '',
    `TRANSCRIPT:\n${transcript}`,
    '',
    'Please structure the output with ALL of the following sections, using markdown-style headings (# for main sections, ## for subsections):',
    '',
    '# Role Overview',
    '# Daily Routines and Responsibilities',
    '# Key Processes and How to Perform Them',
    '# Critical Contacts and Relationships',
    '# Systems and Tools Used',
    '# Known Issues and Upcoming Tasks',
    '# Key Lessons and Warnings',
    '# Standard Operating Procedures for Top 5 Tasks',
  ]
    .filter(Boolean)
    .join('\n');

  const message = await anthropic.messages.create({
    model: CLAUDE_MODEL,
    max_tokens: 8000,
    system: systemPrompt,
    messages: [{ role: 'user', content: userContent }],
  });

  return message.content
    .filter((block) => block.type === 'text')
    .map((block) => block.text)
    .join('');
}

// ─── Word document builder ────────────────────────────────────────────────────

function parseInlineBold(text) {
  const segments = text.split(/(\*\*[^*]+\*\*)/g);
  return segments.map((seg) => {
    if (seg.startsWith('**') && seg.endsWith('**')) {
      return new TextRun({ text: seg.slice(2, -2), bold: true });
    }
    return new TextRun({ text: seg });
  });
}

async function buildWordDocument(text) {
  const children = [];

  children.push(
    new Paragraph({
      children: [
        new TextRun({ text: 'Operations Manual', bold: true, size: 56, color: '1a1a1a' }),
      ],
      alignment: AlignmentType.CENTER,
      spacing: { after: 480 },
    })
  );

  const lines = text.split('\n');

  for (const line of lines) {
    const trimmed = line.trim();

    if (!trimmed) {
      children.push(new Paragraph({ children: [new TextRun({ text: '' })], spacing: { after: 80 } }));
      continue;
    }

    if (trimmed.startsWith('### ')) {
      children.push(
        new Paragraph({
          children: [new TextRun({ text: trimmed.slice(4), bold: true, size: 24, color: '1a1a1a' })],
          spacing: { before: 300, after: 140 },
        })
      );
    } else if (trimmed.startsWith('## ')) {
      children.push(
        new Paragraph({
          children: [new TextRun({ text: trimmed.slice(3), bold: true, size: 28, color: '2d5a00' })],
          spacing: { before: 400, after: 180 },
        })
      );
    } else if (trimmed.startsWith('# ')) {
      children.push(
        new Paragraph({
          children: [new TextRun({ text: trimmed.slice(2), bold: true, size: 36, color: '1a3a00' })],
          spacing: { before: 560, after: 220 },
        })
      );
    } else if (trimmed.startsWith('- ') || trimmed.startsWith('* ')) {
      children.push(
        new Paragraph({
          children: parseInlineBold(trimmed.slice(2)),
          bullet: { level: 0 },
          spacing: { after: 100 },
        })
      );
    } else if (/^\d+\.\s/.test(trimmed)) {
      children.push(
        new Paragraph({
          children: parseInlineBold(trimmed),
          indent: { left: 360 },
          spacing: { after: 100 },
        })
      );
    } else if (trimmed.startsWith('**') && trimmed.endsWith('**') && trimmed.length > 4) {
      children.push(
        new Paragraph({
          children: [new TextRun({ text: trimmed.slice(2, -2), bold: true })],
          spacing: { after: 120 },
        })
      );
    } else {
      children.push(
        new Paragraph({
          children: parseInlineBold(trimmed),
          spacing: { after: 120 },
        })
      );
    }
  }

  const doc = new Document({ sections: [{ children }] });
  return Packer.toBuffer(doc);
}

// ─────────────────────────────────────────────────────────────────────────────

app.listen(PORT, () => {
  console.log(`Knowledge Capture Platform running on http://localhost:${PORT}`);
  console.log(`Models: manual=${CLAUDE_MODEL} (Claude), transcription=${TRANSCRIBE_MODEL} (OpenAI Whisper)`);
  if (!process.env.OPENAI_API_KEY || process.env.OPENAI_API_KEY.includes('your_openai')) {
    console.warn('⚠  OPENAI_API_KEY is not set — required for audio transcription. Add it to backend/.env.');
  }
  if (!process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_API_KEY.includes('your_anthropic')) {
    console.warn('⚠  ANTHROPIC_API_KEY is not set — required for manual generation. Add it to backend/.env.');
  }
});
