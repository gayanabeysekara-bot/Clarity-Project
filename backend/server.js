require('dotenv').config();
const express = require('express');
const multer = require('multer');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const OpenAI = require('openai');
const { Document, Packer, Paragraph, TextRun, AlignmentType } = require('docx');

const app = express();
const PORT = process.env.PORT || 3001;

app.use(cors({ origin: '*', methods: ['GET', 'POST'] }));
app.use(express.json({ limit: '10mb' }));

// Serve frontend
app.use(express.static(path.join(__dirname, '..', 'frontend')));

const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

// Ensure uploads directory exists
const uploadsDir = path.join(__dirname, 'uploads');
if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir);

const storage = multer.diskStorage({
  destination: uploadsDir,
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, `audio-${Date.now()}${ext}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 25 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowed = ['.mp3', '.m4a', '.wav', '.m4v'];
    const ext = path.extname(file.originalname).toLowerCase();
    if (allowed.includes(ext)) {
      cb(null, true);
    } else {
      cb(new Error('Invalid file type. Allowed: MP3, M4A, WAV, M4V'));
    }
  },
});

app.post('/api/generate', upload.single('audio'), async (req, res) => {
  const audioFile = req.file;
  const positionDescription = (req.body.positionDescription || '').trim();

  if (!audioFile) {
    return res.status(400).json({ error: 'Audio file is required.' });
  }

  try {
    // Step 1: Transcribe with Whisper
    console.log('Transcribing audio:', audioFile.originalname);
    const transcription = await openai.audio.transcriptions.create({
      file: fs.createReadStream(audioFile.path),
      model: 'whisper-1',
    });
    const transcript = transcription.text;
    console.log(`Transcription complete — ${transcript.length} chars`);

    // Step 2: Generate structured manual with GPT-4
    console.log('Generating operations manual...');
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

    const completion = await openai.chat.completions.create({
      model: 'gpt-4',
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userContent },
      ],
      max_tokens: 4000,
    });

    const manual = completion.choices[0].message.content;
    console.log(`Manual generated — ${manual.length} chars`);

    // Step 3: Build Word document
    const docBuffer = await buildWordDocument(manual);
    const docBase64 = docBuffer.toString('base64');

    // Clean up temp file
    fs.unlinkSync(audioFile.path);

    res.json({ success: true, transcript, manual, docBase64 });
  } catch (err) {
    if (audioFile?.path && fs.existsSync(audioFile.path)) {
      fs.unlinkSync(audioFile.path);
    }
    console.error('Error:', err.message);
    res.status(500).json({ error: err.message || 'Processing failed.' });
  }
});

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

  // Document title
  children.push(
    new Paragraph({
      children: [
        new TextRun({
          text: 'Operations Manual',
          bold: true,
          size: 56,
          color: '1a1a1a',
        }),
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
});
