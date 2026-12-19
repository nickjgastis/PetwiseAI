// ================ IMPORTS AND SETUP ================
const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });
const express = require('express');
const Stripe = require('stripe');
const cors = require('cors');
const { createClient } = require('@supabase/supabase-js');
const multer = require('multer');
const fs = require('fs');
const FormData = require('form-data');
const fetch = require('node-fetch');
const axios = require('axios');
const ffmpeg = require('fluent-ffmpeg');
const ffmpegStatic = require('ffmpeg-static');
const ffprobeStatic = require('ffprobe-static');
const studentRouter = require('./routes/studentRoutes');
const emailRouter = require('./routes/emailRoutes');
const cronRouter = require('./routes/cronRoutes');
const meDbRouter = require('./routes/meDb');
const demoQueryRouter = require('./routes/demoQuery');
const { generateSoapFromInput } = require('./soapGenerate');
const { generateDental } = require('./dental');
const { sendSubscriptionConfirmedEmail } = require('./utils/emailService');
// REMOVED: quicksoapTranscribe - using client-side chunking with /api/whisper-proxy instead
const { correctTranscript } = require('./utils/vetCorrector');
const { runMedicalCleanup } = require('./utils/medicalCleanup');
const usage = require('./usage');
const hubspot = require('./utils/hubspot');
const metaCapi = require('./utils/metaCapi');

// Load veterinary lexicon for Whisper boosting
const lexiconPath = path.join(__dirname, 'lexicon', 'vetLexicon.txt');
let vetLexicon = '';
try {
    if (fs.existsSync(lexiconPath)) {
        vetLexicon = fs.readFileSync(lexiconPath, 'utf8').trim();
        const lexiconLineCount = vetLexicon.split('\n').filter(line => line.trim().length > 0).length;
        console.log("Lexicon loaded with", lexiconLineCount, "terms");
    } else {
        console.warn("Lexicon file not found at:", lexiconPath);
    }
} catch (err) {
    console.error("Error loading lexicon:", err.message);
}

// Helper function to build boosted prompt with fail-safes
const buildBoostedPrompt = (basePrompt, contextPrompt = null) => {
    const prompt = contextPrompt || basePrompt;

    // Estimate tokens (rough: ~4 chars per token)
    const MAX_PROMPT_TOKENS = 4500; // Leave room for Whisper's internal limits
    const MAX_LEXICON_TOKENS = 4000; // Max lexicon tokens

    let lexiconToUse = vetLexicon;

    // If lexicon is too large, truncate it
    if (lexiconToUse.length > MAX_LEXICON_TOKENS * 4) {
        console.warn("Lexicon too large, truncating to", MAX_LEXICON_TOKENS, "estimated tokens");
        lexiconToUse = lexiconToUse.substring(0, MAX_LEXICON_TOKENS * 4);
    }

    // Build boosted prompt
    const lexiconSection = lexiconToUse ? `\n\nVETERINARY_TERMINOLOGY_BOOST:\n${lexiconToUse}` : '';
    const boostedPrompt = prompt + lexiconSection;

    // Final check: if still too large, fallback to base prompt only
    if (boostedPrompt.length > MAX_PROMPT_TOKENS * 4) {
        console.warn("Boosted prompt too large, falling back to base prompt only");
        return prompt;
    }

    return boostedPrompt;
};

// Set ffmpeg and ffprobe paths
if (ffmpegStatic) {
    ffmpeg.setFfmpegPath(ffmpegStatic);
}
if (ffprobeStatic) {
    ffmpeg.setFfprobePath(ffprobeStatic.path);
}

// ================ APP INITIALIZATION ================
const app = express();
const stripe = Stripe(
    process.env.NODE_ENV === 'production'
        ? process.env.STRIPE_SECRET_KEY_LIVE
        : process.env.STRIPE_SECRET_KEY
);
if (!process.env.SUPABASE_SERVICE_ROLE_KEY && !process.env.REACT_APP_SUPABASE_SERVICE_ROLE_KEY) {
    console.error('WARNING: SUPABASE_SERVICE_ROLE_KEY is not set — /api/db and webhooks will fail once anon RLS is locked');
}

const supabase = createClient(
    process.env.REACT_APP_SUPABASE_URL,
    process.env.SUPABASE_SERVICE_ROLE_KEY
        || process.env.REACT_APP_SUPABASE_SERVICE_ROLE_KEY
        || process.env.REACT_APP_SUPABASE_ANON_KEY
);

// Usage event log for admin time-series analytics. Awaited before responding so
// the insert completes on Vercel serverless (functions freeze after res is sent,
// dropping non-awaited async work). Swallows its own errors — never fails or
// blocks the originating request beyond the insert round-trip.
// eventType: 'quicksoap' | 'petsoap' | 'petquery'
async function logUsageEvent(sub, eventType) {
    if (!sub || !eventType) return;
    try {
        const { error } = await supabase
            .from('usage_events')
            .insert([{ auth0_user_id: sub, event_type: eventType }]);
        if (error) console.error('[usage_events] insert failed:', error.message);
    } catch (err) {
        console.error('[usage_events] insert threw:', err?.message || err);
    }
    // After the note/query already finished. HubSpot miss never fails the request.
    await hubspot.trackUsage(sub, eventType === 'petquery' ? 'query' : 'soap');
}

// Middleware setup
app.use('/webhook', express.raw({ type: 'application/json' }));
// Long dictations are stored twice in form_data (dictations and lastInput); records already pass 100kb.
app.use(express.json({ limit: '10mb' }));

// Multer setup for file uploads (QuickSOAP)
// Use disk storage for temp files to enable audio processing
// Use /tmp for Vercel serverless (only writable directory)
const tempDir = process.env.VERCEL ? '/tmp/temp' : path.join(__dirname, 'temp');
if (!fs.existsSync(tempDir)) {
    fs.mkdirSync(tempDir, { recursive: true });
}

// Memory storage for whisper-proxy (direct buffer access)
const uploadMemory = multer({
    storage: multer.memoryStorage(),
    limits: {
        fileSize: 25 * 1024 * 1024 // 25MB limit (OpenAI Whisper max)
    }
});

// Disk storage for other endpoints (deprecated transcription endpoint)
const upload = multer({
    storage: multer.diskStorage({
        destination: (req, file, cb) => {
            cb(null, tempDir);
        },
        filename: (req, file, cb) => {
            const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
            cb(null, 'audio-' + uniqueSuffix + path.extname(file.originalname || '.webm'));
        }
    }),
    limits: {
        fileSize: 25 * 1024 * 1024 // 25MB limit (OpenAI Whisper max)
    }
});

// Stripe return URLs follow the domain the user is on. app.petwise.vet stays
// the fallback because it keeps serving the app during and after the move.
const APP_ORIGINS = ['https://petwise.vet', 'https://www.petwise.vet', 'https://app.petwise.vet'];
const appOrigin = (req) => {
    if (process.env.NODE_ENV !== 'production') return 'http://localhost:3000';
    const origin = req.headers.origin;
    return APP_ORIGINS.includes(origin) ? origin : 'https://app.petwise.vet';
};

// Add these headers to all responses
app.use((req, res, next) => {
    const allowedOrigins = [
        'https://petwise.vet',
        'https://app.petwise.vet',
        'https://www.petwise.vet',
        'http://localhost:3000'
    ];
    const origin = req.headers.origin;

    if (allowedOrigins.includes(origin)) {
        res.header('Access-Control-Allow-Origin', origin);
    }

    res.header('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    res.header('Access-Control-Allow-Headers', 'Content-Type, x-api-key, Authorization, X-Demo-Token');
    res.header('Access-Control-Expose-Headers', 'X-Demo-Token');
    res.header('Access-Control-Allow-Credentials', 'true');

    if (req.method === 'OPTIONS') {
        return res.status(200).end();
    }
    next();
});

// Update existing CORS middleware
app.use(cors({
    origin: function (origin, callback) {
        const allowedOrigins = [
            'https://petwise.vet',
            'https://app.petwise.vet',
            'https://www.petwise.vet',
            'http://localhost:3000'
        ];
        if (!origin || allowedOrigins.includes(origin)) {
            callback(null, true);
        } else {
            callback(new Error('Not allowed by CORS'));
        }
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'x-api-key', 'Authorization', 'X-Demo-Token'],
    exposedHeaders: ['X-Demo-Token']
}));

// ================ ADMIN AUTH MIDDLEWARE ================
const ADMIN_USER_ID = process.env.ADMIN_USER_ID || process.env.REACT_APP_ADMIN_USER_ID;
const AUTH0_DOMAIN = process.env.AUTH0_DOMAIN || process.env.REACT_APP_AUTH0_DOMAIN;

if (!ADMIN_USER_ID) console.warn('WARNING: ADMIN_USER_ID is not set — admin endpoints will reject all requests');
if (!AUTH0_DOMAIN) console.warn('WARNING: AUTH0_DOMAIN is not set — admin auth will fail');
console.log(`Admin middleware initialized. Admin ID configured: ${ADMIN_USER_ID ? 'yes' : 'NO'}`);

const adminTokenCache = new Map();

const requireAdmin = async (req, res, next) => {
    try {
        const authHeader = req.headers.authorization;
        if (!authHeader || !authHeader.startsWith('Bearer ')) {
            return res.status(401).json({ error: 'Missing or invalid Authorization header' });
        }

        const token = authHeader.split(' ')[1];

        if (adminTokenCache.has(token)) {
            const cached = adminTokenCache.get(token);
            if (Date.now() < cached.expiresAt) {
                req.adminUser = cached.userInfo;
                return next();
            }
            adminTokenCache.delete(token);
        }

        const userInfoRes = await fetch(`https://${AUTH0_DOMAIN}/userinfo`, {
            headers: { Authorization: `Bearer ${token}` },
        });

        if (!userInfoRes.ok) {
            return res.status(401).json({ error: 'Invalid token' });
        }

        const userInfo = await userInfoRes.json();

        if (userInfo.sub !== ADMIN_USER_ID) {
            console.warn(`Admin access denied. Token sub: "${userInfo.sub}", expected: "${ADMIN_USER_ID}"`);
            return res.status(403).json({ error: 'Forbidden: not an admin user' });
        }

        adminTokenCache.set(token, { userInfo, expiresAt: Date.now() + 5 * 60 * 1000 });
        req.adminUser = userInfo;
        next();
    } catch (err) {
        console.error('Admin auth error:', err);
        return res.status(401).json({ error: 'Authentication failed' });
    }
};

// Mount student routes
app.use('/student', studentRouter);
app.use('/email', emailRouter);
app.use('/cron', cronRouter);
app.use('/api/db', meDbRouter);
const smartpasteFixtures = require('./routes/smartpasteFixtures');
if (smartpasteFixtures.fixturesAllowed()) {
    app.use('/api/dev/smartpaste-fixtures', smartpasteFixtures.createRouter(meDbRouter.requireUser));
}
app.use('/api/demo', demoQueryRouter);

// Server copy of browser pixel events; Meta dedupes on event_id.
const META_BROWSER_EVENTS = new Set(['Lead', 'CompleteRegistration', 'SubmitApplication']);
app.post('/meta/event', async (req, res) => {
    const { event_name, event_id, event_source_url, fbp, fbc, auth0_user_id } = req.body || {};
    if (!META_BROWSER_EVENTS.has(event_name) || !event_id) return res.status(400).end();
    res.status(204).end();

    let row = null;
    if (auth0_user_id) {
        const { data } = await supabase
            .from('users')
            .select('email, phone_number, dvm_name, nickname')
            .eq('auth0_user_id', auth0_user_id)
            .maybeSingle();
        row = data;
    }
    await metaCapi.sendEvent({
        eventName: event_name,
        eventId: event_id,
        sourceUrl: event_source_url,
        user: {
            email: row?.email,
            phone: row?.phone_number,
            name: row?.dvm_name || row?.nickname,
            externalId: auth0_user_id,
            fbp,
            fbc,
            ...metaCapi.reqContext(req),
        },
    });
});

// Make supabase available to routes via app.locals
app.locals.supabase = supabase;

// REMOVED: /api/quicksoap route - using client-side chunking with /api/whisper-proxy instead

// ================ CONSTANTS ================
const PRICE_IDS = {
    monthly_usd: process.env.NODE_ENV === 'production'
        ? 'price_1SqkmIFpF2XskoMKmFkWtTn1'  // Live monthly USD - $79/mo
        : 'price_1QcwX5FpF2XskoMKrTsq1kHc',  // Test monthly USD (old test price - update if needed)
    yearly_usd: process.env.NODE_ENV === 'production'
        ? 'price_1SqkpJFpF2XskoMKoJN7r7ia'   // Live yearly USD - $828/yr
        : 'price_1QcwYWFpF2XskoMKH9MJisoy',   // Test yearly USD (old test price - update if needed)
    monthly_cad: process.env.NODE_ENV === 'production'
        ? 'price_1SqkriFpF2XskoMK9fpoWAHy'    // Live monthly CAD - $109/mo
        : 'price_1QvoD2FpF2XskoMKsTtPM7mg',   // Test monthly CAD (old test price - update if needed)
    yearly_cad: process.env.NODE_ENV === 'production'
        ? 'price_1SqkvbFpF2XskoMK4qShTokL'    // Live yearly CAD - $1152/yr
        : 'price_1QvoCfFpF2XskoMKfLelrbhT',   // Test yearly CAD (old test price - update if needed)
    test: process.env.NODE_ENV === 'production'
        ? 'price_1Qdje9FpF2XskoMKcC5p3bwR'
        : 'price_1QcwYWFpF2XskoMKH9MJisoy'
};
const ACCESS_CODES = {
    'NICKSECRETKEY5247': {
        organization: 'Petwise',
        validUntil: '2029-01-01',
        plan: 'yearly',
        maxUsers: 10  // Optional: limit users per code
    },
    'PW2M2025': {
        organization: 'Petwise',
        validUntil: '2026-02-01',
        plan: 'yearly',
        maxUsers: 10 // Optional: limit users per code
    }
};

const REVOKED_CODES = new Set([

    // Add more revoked codes here
]);

// ================ QUICKQUERY ENDPOINT ================
// Handles OpenAI API calls securely from backend
app.post('/api/quickquery', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Connection', 'keep-alive');

    try {
        const {
            messages,
            model = 'gpt-5.4-mini',
            max_tokens = 2500,              // lower -> faster/cheaper; bump if needed
            temperature = 0.7,
            top_p = 0.9,
            frequency_penalty = 0.5,
            presence_penalty = 0.5,
            user,                           // { sub } — required once USAGE_ENFORCE_STRICT
            source,                         // 'petsoap' | 'petquery' — picks the usage pool
            tz                              // IANA timezone — drives the local-midnight daily reset
        } = req.body || {};

        // Validate messages array
        if (!Array.isArray(messages) || messages.length === 0) {
            console.error('Invalid messages array:', {
                isArray: Array.isArray(messages),
                length: messages?.length
            });
            return res.status(400).json({ error: 'Messages array is required' });
        }

        // Validate each message has required fields
        for (let i = 0; i < messages.length; i++) {
            const msg = messages[i];
            if (!msg || typeof msg !== 'object') {
                console.error(`Invalid message at index ${i}:`, typeof msg);
                return res.status(400).json({ error: `Invalid message at index ${i}` });
            }
            if (!msg.role || msg.content === undefined || msg.content === null) {
                console.error(`Message at index ${i} missing role or content`);
                return res.status(400).json({ error: `Message at index ${i} must have role and content` });
            }
            // Ensure content is a string
            if (typeof msg.content !== 'string') {
                console.error(`Message at index ${i} content is not a string:`, typeof msg.content);
                // Try to convert to string if it's not
                messages[i].content = String(msg.content);
            }
            // Trim and validate content isn't empty after trimming
            const trimmedContent = messages[i].content.trim();
            if (!trimmedContent) {
                console.error(`Message at index ${i} has empty content after trimming`);
                return res.status(400).json({ error: `Message at index ${i} content cannot be empty` });
            }
            messages[i].content = trimmedContent;
        }

        const lastUserMessage = messages.filter(m => m.role === 'user').pop();
        if (lastUserMessage) {
            console.log('Processing QuickQuery request:', {
                messageCount: messages.length,
                lastUserMessageLength: lastUserMessage.content.length,
                model,
                max_tokens
            });
        }

        if (!process.env.OPENAI_API_KEY) {
            console.error('OPENAI_API_KEY environment variable is not set');
            return res.status(500).json({ error: 'Server configuration error: OpenAI API key not set' });
        }

        // Free-tier cap: this endpoint serves both PetSOAP ('petsoap' → soap pool)
        // and PetQuery ('petquery' → query pool). Requests without user/source come
        // from stale bundles — allowed until USAGE_ENFORCE_STRICT flips on.
        const usageFeature = source === 'petsoap' ? 'soap' : source === 'petquery' ? 'query' : null;
        if (!usageFeature) {
            if (usage.USAGE_ENFORCE_STRICT) {
                return res.status(400).json({ error: 'Missing source identifier' });
            }
            console.warn('[USAGE] /api/quickquery request without source — allowing (soft mode)');
        } else {
            const usageResult = await usage.checkAndConsume(user?.sub, usageFeature, tz);
            if (!usageResult.allowed) {
                return res.status(403).json(usage.limitResponse(usageFeature, usageResult));
            }
            if (!usageResult.exempt) {
                res.locals.usageConsumedFor = user.sub; // refund on failure
                res.locals.usageFeature = usageFeature;
                res.locals.usageInfo = { feature: usageFeature, used: usageResult.used, limit: usageResult.limit, resetsAt: usageResult.resetsAt };
            }
        }

        // Use axios instead of node-fetch for better reliability
        const OPENAI_TIMEOUT_MS = Number(process.env.OPENAI_TIMEOUT_MS || 55000);

        // gpt-5.x / reasoning models reject max_tokens and non-default sampling params
        const isReasoningModel = /^(gpt-5|o\d)/.test(model);
        const requestBody = isReasoningModel
            ? {
                model,
                messages,
                max_completion_tokens: max_tokens,
                stream: false
            }
            : {
                model,
                messages,
                max_tokens,
                temperature,
                top_p,
                frequency_penalty,
                presence_penalty,
                stream: false
            };

        let response;
        try {
            response = await axios.post('https://api.openai.com/v1/chat/completions', requestBody, {
                headers: {
                    'Authorization': `Bearer ${process.env.OPENAI_API_KEY}`,
                    'Content-Type': 'application/json'
                },
                timeout: OPENAI_TIMEOUT_MS,
                maxContentLength: Infinity,
                maxBodyLength: Infinity
            });
        } catch (axiosErr) {
            // Handle axios errors
            if (axiosErr.response) {
                // OpenAI API returned an error response
                const status = axiosErr.response.status;
                const errorText = axiosErr.response.data?.error?.message || JSON.stringify(axiosErr.response.data) || axiosErr.message;
                console.error('OpenAI API Error:', status, errorText);
                if (res.locals.usageConsumedFor) {
                    await usage.refund(res.locals.usageConsumedFor, res.locals.usageFeature);
                }
                return res.status(status === 429 ? 429 : 502).json({
                    error: 'OpenAI request failed',
                    status: status,
                    detail: typeof errorText === 'string' ? errorText.slice(0, 2000) : errorText
                });
            }
            // Re-throw network/timeout errors to be handled by outer catch
            throw axiosErr;
        }

        const data = response.data;

        if (!data?.choices?.[0]?.message?.content) {
            console.error('Invalid OpenAI response structure:', JSON.stringify(data).slice(0, 500));
            if (res.locals.usageConsumedFor) {
                await usage.refund(res.locals.usageConsumedFor, res.locals.usageFeature);
            }
            return res.status(502).json({
                error: 'Invalid response from OpenAI',
                detail: 'Response missing expected data'
            });
        }

        // Sibling key on the OpenAI-shaped response — clients only read `choices`
        data.usage_petwise = res.locals.usageInfo || null;

        if (source === 'petsoap' || source === 'petquery') {
            await logUsageEvent(user?.sub, source);
        }

        return res.status(200).json(data);
    } catch (err) {
        // Generation failed after we consumed a free-tier unit — give it back
        if (res.locals.usageConsumedFor) {
            await usage.refund(res.locals.usageConsumedFor, res.locals.usageFeature);
        }
        // Handle axios timeout errors
        if (err.code === 'ECONNABORTED' || err.message?.includes('timeout')) {
            console.error('OpenAI request timeout');
            return res.status(504).json({ error: 'Upstream timeout (OpenAI took too long)' });
        }

        // Handle network errors
        const isNetworkError =
            err?.code === 'ECONNRESET' ||
            err?.code === 'ECONNREFUSED' ||
            err?.code === 'ETIMEDOUT' ||
            err?.code === 'ENOTFOUND' ||
            err?.errno === 'ECONNRESET' ||
            err?.message?.includes('socket hang up') ||
            err?.message?.includes('ECONNRESET') ||
            err?.message?.includes('ECONNREFUSED') ||
            err?.message?.includes('Network Error');

        if (isNetworkError) {
            console.error('Network error connecting to OpenAI:', {
                code: err?.code,
                message: err?.message
            });
            return res.status(503).json({
                error: 'Network error',
                detail: 'Connection to OpenAI failed. Please try again.'
            });
        }

        console.error('QuickQuery endpoint error:', err);
        console.error('Error stack:', err.stack);
        return res.status(500).json({
            error: 'Internal server error',
            detail: err.message
        });
    }
});

// ================ QUICKSOAP ENDPOINTS ================
// Helper function to clean up temporary files
const cleanupTempFiles = (filePaths) => {
    filePaths.forEach(filePath => {
        try {
            if (fs.existsSync(filePath)) {
                fs.unlinkSync(filePath);
            }
        } catch (err) {
            console.error(`Error deleting temp file ${filePath}:`, err.message);
        }
    });
};

// Helper function to get audio duration in seconds
const getAudioDuration = (filePath) => {
    return new Promise((resolve, reject) => {
        ffmpeg.ffprobe(filePath, (err, metadata) => {
            if (err) {
                reject(err);
            } else {
                resolve(metadata.format.duration || 0);
            }
        });
    });
};

// Helper function to clean transcript
const cleanTranscript = (text) => {
    if (!text) return '';

    // Remove repeated sentences (simple approach)
    const sentences = text.split(/[.!?]+/).filter(s => s.trim().length > 0);
    const uniqueSentences = [];
    const seen = new Set();

    sentences.forEach(sentence => {
        const normalized = sentence.trim().toLowerCase();
        if (!seen.has(normalized) && normalized.length > 10) {
            seen.add(normalized);
            uniqueSentences.push(sentence.trim());
        }
    });

    // Join and normalize spacing
    let cleaned = uniqueSentences.join('. ').replace(/\s+/g, ' ').trim();

    // Remove filler artifacts from segmentation
    cleaned = cleaned.replace(/\b(um|uh|er|ah)\b/gi, '');
    cleaned = cleaned.replace(/\.{2,}/g, '.');
    cleaned = cleaned.replace(/\s+\./g, '.');
    cleaned = cleaned.replace(/\.\s+\./g, '.');

    // Fix decimal numbers: "5. 2" -> "5.2", "5 .2" -> "5.2", "5 . 2" -> "5.2"
    cleaned = cleaned.replace(/(\d+)\s*\.\s*(\d+)/g, '$1.$2');

    // Fix cases where decimal might be followed by a space and then a single digit
    // Pattern: number, optional space, period, space, single digit -> merge to decimal
    cleaned = cleaned.replace(/(\d+)\s*\.\s+(\d{1})\b/g, '$1.$2');

    return cleaned;
};

// ================ DEPRECATED ENDPOINT ================
// DEPRECATED — Old Whisper pipeline (no longer used with client-side chunking)
// This endpoint is kept for reference but is not called by the new QuickSOAP flow.
// New flow: Client chunks audio → /api/whisper-proxy → Client merges → /api/generate-soap
// Transcription endpoint using OpenAI Whisper with segmentation support
app.post('/api/transcribe', upload.single('audio'), async (req, res) => {
    const tempFiles = [];
    const tempDirs = [];

    try {
        if (!req.file) {
            return res.status(400).json({ error: 'No audio file provided' });
        }

        if (!process.env.OPENAI_API_KEY) {
            throw new Error('OPENAI_API_KEY environment variable is not set');
        }

        const originalFilePath = req.file.path;
        tempFiles.push(originalFilePath);

        // Validate file exists and isn't empty
        const stats = fs.statSync(originalFilePath);
        if (stats.size === 0) {
            throw new Error('Audio file is empty');
        }

        // Create unique temp directory for this transcription
        const sessionId = Date.now() + '-' + Math.round(Math.random() * 1E9);
        const sessionTempDir = path.join(tempDir, `session-${sessionId}`);
        fs.mkdirSync(sessionTempDir, { recursive: true });
        tempDirs.push(sessionTempDir);

        // Phase 1: Convert audio to Whisper-safe format (mono, 16kHz, MP3)
        const convertedFilePath = path.join(sessionTempDir, 'converted.mp3');
        tempFiles.push(convertedFilePath);

        await new Promise((resolve, reject) => {
            ffmpeg(originalFilePath)
                .audioChannels(1) // Mono
                .audioFrequency(16000) // 16kHz
                .audioCodec('libmp3lame') // MP3 format
                .audioBitrate(64) // Lower bitrate for smaller files
                .format('mp3')
                .on('end', () => {
                    console.log('Audio conversion completed');
                    resolve();
                })
                .on('error', (err) => {
                    console.error('Audio conversion error:', err);
                    reject(err);
                })
                .save(convertedFilePath);
        });

        // Phase 2: Determine if segmentation is needed
        const convertedStats = fs.statSync(convertedFilePath);
        const fileSizeMB = convertedStats.size / (1024 * 1024);
        const duration = await getAudioDuration(convertedFilePath);
        const durationMinutes = duration / 60;

        // Segmentation thresholds
        // Segment if audio is longer than 20 minutes (file size threshold unlikely to trigger with compressed MP3)
        const SEGMENTATION_THRESHOLD_MB = 20;
        const SEGMENTATION_THRESHOLD_MINUTES = 20;
        const needsSegmentation = fileSizeMB > SEGMENTATION_THRESHOLD_MB || durationMinutes > SEGMENTATION_THRESHOLD_MINUTES;

        console.log(`[Transcribe] Audio: ${fileSizeMB.toFixed(2)}MB, ${durationMinutes.toFixed(2)} minutes - Segmentation ${needsSegmentation ? 'NEEDED' : 'NOT NEEDED'}`);

        let combinedTranscript = '';
        const basePrompt = `This is a veterinary medical dictation. Extract ONLY clinically relevant content.

CRITICAL: MAXIMUM ACCURACY FOR VETERINARY MEDICAL TERMINOLOGY REQUIRED.

You must transcribe veterinary medical language with EXTREME PRECISION. Pay special attention to:
- Long, complex scientific terms (e.g., pancreatitis, pyometra, hemangiosarcoma, lymphosarcoma, cholangiohepatitis, polycythemia, thrombocytopenia)
- Medication names (e.g., enrofloxacin, metronidazole, prednisolone, cephalexin, amoxicillin-clavulanate, furosemide, atenolol, gabapentin, tramadol, buprenorphine, maropitant, ondansetron)
- Diagnostic terms (e.g., echocardiogram, electrocardiogram, radiographs, ultrasonography, cytology, histopathology, biochemistry, hematology)
- Anatomical terms (e.g., gastrointestinal, cardiovascular, respiratory, musculoskeletal, integumentary, neurological, urogenital)
- Disease names (e.g., diabetes mellitus, hyperadrenocorticism, hypothyroidism, chronic kidney disease, inflammatory bowel disease, atopic dermatitis, otitis externa, otitis media, otitis interna)
- Veterinary acronyms (e.g., CBC, CPL, TLI, BUN, CREA, ALT, AST, ALP, GGT, PT, PTT, ACTH, TSH, T4, FNA, BCS, MCS, IV, IM, SQ, PO, SID, BID, TID, QID, PRN)
- Breed names and species-specific terminology
- Dosage units (mg/kg, mL/kg, units/kg, mcg/kg)
- Clinical measurements and values

When encountering unclear audio for medical terms:
- Prioritize veterinary medical terminology over common words
- Use context clues from surrounding medical language
- Preserve exact spelling of medications, diagnoses, and scientific terms
- Do NOT simplify or abbreviate unless the speaker clearly uses an abbreviation
- Maintain capitalization for proper nouns (medication brand names, breed names)

IGNORE and REMOVE:
- Greetings and small talk
- Owner chit-chat or emotional comments
- Anything unrelated to veterinary medicine
- Jokes, personal stories, casual conversation
- Comments from kids or other people in the room
- Background dialogue, noise, or interruptions
- Anything that does not describe signalment, symptoms, physical exam, diagnostics, or medical decisions

KEEP and CLEAN:
- Signalment
- Presenting complaint
- History
- Owner-reported clinical signs
- All exam findings
- All diagnostics
- Diagnoses and differentials
- Treatment decisions
- Plans or follow-ups

Rewrite the output as clean clinical dictation with no extra words, maintaining maximum accuracy for all veterinary medical terminology.`;

        if (needsSegmentation) {
            // Phase 3: Segment audio into 3-minute chunks
            console.log(`Segmenting audio: ${fileSizeMB.toFixed(2)}MB, ${durationMinutes.toFixed(2)} minutes`);

            const chunkDuration = 180; // 3 minutes in seconds
            const numChunks = Math.ceil(duration / chunkDuration);
            const chunkFiles = [];

            // Create chunks
            for (let i = 0; i < numChunks; i++) {
                const startTime = i * chunkDuration;
                const chunkFilePath = path.join(sessionTempDir, `chunk_${String(i + 1).padStart(3, '0')}.mp3`);
                chunkFiles.push(chunkFilePath);
                tempFiles.push(chunkFilePath);

                await new Promise((resolve, reject) => {
                    ffmpeg(convertedFilePath)
                        .seekInput(startTime)
                        .duration(chunkDuration)
                        .audioChannels(1)
                        .audioFrequency(16000)
                        .audioCodec('libmp3lame')
                        .audioBitrate(64)
                        .format('mp3')
                        .on('end', () => resolve())
                        .on('error', (err) => {
                            console.error(`Error creating chunk ${i + 1}:`, err);
                            reject(err);
                        })
                        .save(chunkFilePath);
                });
            }

            // Phase 4: Transcribe chunks with parallel processing for speed
            console.log(`Transcribing ${chunkFiles.length} chunks (parallel processing enabled)...`);

            // Helper function to transcribe a single chunk with retries
            const transcribeChunk = async (chunkFilePath, chunkIndex, contextPrompt = null) => {
                let retries = 2;
                while (retries >= 0) {
                    try {
                        const chunkFormData = new FormData();
                        const chunkBuffer = fs.readFileSync(chunkFilePath);

                        chunkFormData.append('file', chunkBuffer, {
                            filename: `chunk_${chunkIndex + 1}.mp3`,
                            contentType: 'audio/mpeg',
                            knownLength: chunkBuffer.length
                        });
                        chunkFormData.append('model', 'whisper-1');
                        chunkFormData.append('response_format', 'text');
                        const boostedPrompt = buildBoostedPrompt(basePrompt, contextPrompt);
                        chunkFormData.append('prompt', boostedPrompt);

                        const response = await axios.post('https://api.openai.com/v1/audio/transcriptions', chunkFormData, {
                            headers: {
                                'Authorization': `Bearer ${process.env.OPENAI_API_KEY}`,
                                ...chunkFormData.getHeaders()
                            },
                            maxContentLength: Infinity,
                            maxBodyLength: Infinity,
                            responseType: 'text'
                        });

                        return response.data.trim();
                    } catch (err) {
                        console.error(`Error transcribing chunk ${chunkIndex + 1} (retries left: ${retries}):`, err.message);
                        if (retries === 0) {
                            console.error(`Failed to transcribe chunk ${chunkIndex + 1} after all retries`);
                            return `[Transcription error for segment ${chunkIndex + 1}]`;
                        }
                        retries--;
                        if (retries >= 0) {
                            await new Promise(resolve => setTimeout(resolve, 1000)); // Wait 1 second before retry
                        }
                    }
                }
                return '';
            };

            // Transcribe first chunk sequentially (needed for context)
            const firstChunkBoostedPrompt = buildBoostedPrompt(basePrompt);
            const firstChunkTranscript = await transcribeChunk(chunkFiles[0], 0, firstChunkBoostedPrompt);
            console.log(`[Transcribe] Chunk 1/${chunkFiles.length}: ${firstChunkTranscript.length} chars`);
            combinedTranscript = firstChunkTranscript;

            // Transcribe remaining chunks in parallel (with first chunk context for continuity)
            if (chunkFiles.length > 1) {
                const firstChunkContext = firstChunkTranscript.trim().split(/\s+/).slice(-200).join(' ');
                const contextPrompt = basePrompt + '\n\nPrevious context: ' + firstChunkContext;
                const boostedContextPrompt = buildBoostedPrompt(basePrompt, contextPrompt);

                const remainingChunks = chunkFiles.slice(1).map((chunkFilePath, index) =>
                    transcribeChunk(chunkFilePath, index + 1, boostedContextPrompt)
                );

                const remainingTranscripts = await Promise.all(remainingChunks);

                // Combine transcripts in order with logging
                remainingTranscripts.forEach((transcript, idx) => {
                    const chunkNum = idx + 2;
                    console.log(`[Transcribe] Chunk ${chunkNum}/${chunkFiles.length}: ${transcript.length} chars`);
                    if (transcript && transcript.trim().length > 0) {
                        combinedTranscript += ' ' + transcript.trim();
                    } else {
                        console.warn(`[Transcribe] Chunk ${chunkNum} was empty or whitespace only`);
                    }
                });
            }

            console.log(`[Transcribe] Combined transcript length: ${combinedTranscript.length} chars`);
        } else {
            // Single file transcription (no segmentation needed)
            console.log('Transcribing single file (no segmentation needed)');

            const fileBuffer = fs.readFileSync(convertedFilePath);
            const formData = new FormData();

            formData.append('file', fileBuffer, {
                filename: 'converted.mp3',
                contentType: 'audio/mpeg',
                knownLength: fileBuffer.length
            });
            formData.append('model', 'whisper-1');
            formData.append('response_format', 'text');
            const boostedPrompt = buildBoostedPrompt(basePrompt);
            console.log("Whisper prompt length:", boostedPrompt.length);
            formData.append('prompt', boostedPrompt);

            const response = await axios.post('https://api.openai.com/v1/audio/transcriptions', formData, {
                headers: {
                    'Authorization': `Bearer ${process.env.OPENAI_API_KEY}`,
                    ...formData.getHeaders()
                },
                maxContentLength: Infinity,
                maxBodyLength: Infinity,
                responseType: 'text'
            });

            combinedTranscript = response.data.trim();
        }

        // Phase 5: Clean the final transcript
        const cleanTranscription = cleanTranscript(combinedTranscript);

        // Phase 5.5: GPT-4o-mini medical cleanup (before VetCorrector)
        // Wrap in try-catch to ensure we never fail the entire request if cleanup fails
        let cleanedTranscript = cleanTranscription;
        console.log(`[Transcribe] Clean transcript length: ${cleanTranscription.length} chars`);
        try {
            const cleanupStart = Date.now();
            cleanedTranscript = await runMedicalCleanup(cleanTranscription);
            const cleanupTime = Date.now() - cleanupStart;
            console.log(`[Transcribe] GPT cleanup completed in ${cleanupTime}ms`);
            console.log(`[Transcribe] GPT cleaned length: ${cleanedTranscript.length} chars (was ${cleanTranscription.length})`);
            if (cleanedTranscript.length < cleanTranscription.length * 0.8) {
                console.warn(`[Transcribe] WARNING: GPT cleanup reduced transcript by ${cleanTranscription.length - cleanedTranscript.length} chars - possible truncation!`);
            }
        } catch (cleanupErr) {
            console.error('[Transcribe] Medical cleanup failed, using cleaned transcript:', cleanupErr.message);
            cleanedTranscript = cleanTranscription; // Fallback to cleaned transcript
        }

        // Phase 6: Apply veterinary terminology correction
        // DISABLED: VetCorrector was causing false positives (e.g. "leukemia" -> "uremia")
        // GPT-4o-mini cleanup handles medical terminology well enough on its own
        // const correctorStart = Date.now();
        // const corrected = correctTranscript(cleanedTranscript);
        // const correctorTime = Date.now() - correctorStart;
        // console.log(`[Transcribe] VetCorrector completed in ${correctorTime}ms`);
        const corrected = cleanedTranscript; // Skip VetCorrector, use GPT-cleaned transcript directly

        // Generate summary
        let summary = '';
        try {
            const summaryResponse = await fetch('https://api.openai.com/v1/chat/completions', {
                method: 'POST',
                headers: {
                    'Authorization': `Bearer ${process.env.OPENAI_API_KEY}`,
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({
                    model: 'gpt-4o-mini',
                    messages: [
                        {
                            role: 'user',
                            content: `Summarize this veterinary dictation in 1-2 short sentences focusing on the main complaint or finding. Include exact drug names, diagnoses, and medical terms as stated:\n\n"${corrected}"`
                        }
                    ],
                    max_tokens: 150,
                    temperature: 0.3
                })
            });

            if (summaryResponse.ok) {
                const summaryData = await summaryResponse.json();
                summary = summaryData.choices?.[0]?.message?.content?.trim() || '';
            }
        } catch (err) {
            console.error('Summary generation error:', err);
            summary = corrected.length > 100
                ? corrected.substring(0, 100) + '...'
                : corrected;
        }

        // Phase 7: Cleanup temp files
        cleanupTempFiles(tempFiles);
        tempDirs.forEach(dir => {
            try {
                if (fs.existsSync(dir)) {
                    fs.rmSync(dir, { recursive: true, force: true });
                }
            } catch (err) {
                console.error(`Error deleting temp directory ${dir}:`, err.message);
            }
        });

        res.json({
            text: corrected,
            summary: summary || corrected.substring(0, 100) + (corrected.length > 100 ? '...' : '')
        });
    } catch (err) {
        // Cleanup on error
        cleanupTempFiles(tempFiles);
        tempDirs.forEach(dir => {
            try {
                if (fs.existsSync(dir)) {
                    fs.rmSync(dir, { recursive: true, force: true });
                }
            } catch (cleanupErr) {
                console.error(`Error during cleanup:`, cleanupErr.message);
            }
        });

        console.error('Transcription endpoint error:', err);
        console.error('Error details:', err.message, err.stack);

        // Handle axios errors
        if (err.response) {
            const errorText = err.response.data?.error?.message || JSON.stringify(err.response.data) || err.message;
            console.error('OpenAI Whisper API Error:', err.response.status, errorText);
            return res.status(err.response.status === 429 ? 429 : 502).json({
                error: 'Transcription failed',
                detail: typeof errorText === 'string' ? errorText.slice(0, 500) : errorText
            });
        }

        res.status(500).json({ error: 'Internal server error during transcription', detail: err.message });
    }
});

// ================ NEW CLIENT-SIDE CHUNKING ENDPOINTS ================

// Transcription model configuration
// Options: 'whisper-1', 'gpt-4o-mini-transcribe', 'gpt-4o-mini-transcribe-2025-12-15', 'gpt-4o-mini-transcribe-2025-03-20'
const TRANSCRIPTION_MODEL = process.env.TRANSCRIPTION_MODEL || 'gpt-4o-mini-transcribe';
const IS_GPT4O_TRANSCRIBE = TRANSCRIPTION_MODEL.startsWith('gpt-4o');

console.log(`[Transcription] Using model: ${TRANSCRIPTION_MODEL} (isGPT4o: ${IS_GPT4O_TRANSCRIBE})`);

// Transcription proxy endpoint for client-side chunked transcription
// Accepts audio chunks from frontend and forwards to OpenAI Transcription API
app.post('/api/whisper-proxy', uploadMemory.single('audio'), async (req, res) => {
    const startTime = Date.now();

    try {
        console.log('[Transcribe] ========== NEW CHUNK REQUEST ==========');
        console.log(`[Transcribe] Model: ${TRANSCRIPTION_MODEL}`);
        console.log(`[Transcribe] Timestamp: ${new Date().toISOString()}`);

        if (!req.file) {
            console.error('[Transcribe] No audio file provided');
            return res.status(400).json({ error: 'No audio file provided' });
        }

        const buffer = req.file.buffer; // multer memory storage gives us buffer directly

        // Validate buffer isn't empty
        if (!buffer || buffer.length === 0) {
            console.error('[Transcribe] Buffer is empty');
            return res.status(400).json({
                error: 'Invalid audio received',
                detail: 'Chunk likely empty or corrupted'
            });
        }

        const fileSizeMB = buffer.length / (1024 * 1024);
        const fileSizeKB = buffer.length / 1024;
        const mimeType = req.file.mimetype || 'audio/webm';
        console.log(`[Transcribe] Input: ${fileSizeMB.toFixed(2)}MB (${fileSizeKB.toFixed(2)}KB), type: ${mimeType}`);

        // Validate file size (should be at least 1KB - valid WebM chunks are always larger)
        const MIN_CHUNK_SIZE = 1024; // 1KB minimum
        if (buffer.length < MIN_CHUNK_SIZE) {
            console.warn(`[Transcribe] Chunk too small (${buffer.length} bytes), likely empty or corrupted`);
            return res.status(400).json({
                error: 'Invalid audio received',
                detail: 'Chunk likely empty or corrupted (too small)'
            });
        }

        if (!process.env.OPENAI_API_KEY) {
            throw new Error('OPENAI_API_KEY environment variable is not set');
        }

        // Get optional context from previous chunk for continuity
        const previousContext = req.body.previousContext || '';
        const isContinuation = previousContext.length > 0;
        console.log(`[Transcribe] Continuation: ${isContinuation ? 'YES' : 'NO'} (${previousContext.length} chars)`);

        // Determine file extension based on mimetype (default to WebM)
        let fileExtension = 'webm';
        if (mimeType.includes('wav')) {
            fileExtension = 'wav';
        } else if (mimeType.includes('mp3')) {
            fileExtension = 'mp3';
        }

        // Create FormData and append buffer directly
        const form = new FormData();
        form.append('file', buffer, `chunk.${fileExtension}`);
        form.append('model', TRANSCRIPTION_MODEL);
        form.append('response_format', 'text');
        form.append('language', 'en');  // Force English to prevent hallucinations

        // GPT-4o transcribe models don't support prompt/temperature the same way as whisper-1
        // Only add these for whisper-1
        if (!IS_GPT4O_TRANSCRIBE) {
            // Whisper prompt should be example text, NOT instructions
            // This helps Whisper recognize veterinary terminology and maintain style
            const basePrompt = `Veterinary medical dictation. Patient is a 5 year old male neutered Labrador Retriever presenting for vomiting and diarrhea. Physical exam: temperature 102.5, heart rate 120, respiratory rate 24. Abdomen is tense on palpation. Recommend CBC, chemistry panel, abdominal radiographs. Differential diagnoses include pancreatitis, gastroenteritis, foreign body obstruction. Started on maropitant 1 mg/kg SQ, metronidazole 15 mg/kg PO BID, and IV fluids with lactated Ringer's solution. Also treating for otitis externa with otic drops, suspect otitis media involvement.`;

            // Add continuation context if provided (helps with sentence continuity)
            let prompt = basePrompt;
            if (isContinuation && previousContext.trim()) {
                // Prepend previous context so Whisper continues naturally
                prompt = `${previousContext.trim()} ${basePrompt}`;
            }

            // Build boosted prompt with lexicon
            const boostedPrompt = buildBoostedPrompt(prompt);
            form.append('prompt', boostedPrompt);
            form.append('temperature', '0'); // Deterministic output
            console.log(`[Transcribe] Using Whisper-1 with prompt (${boostedPrompt.length} chars) and temperature=0`);
        } else {
            console.log(`[Transcribe] Using GPT-4o transcribe (no prompt/temperature params)`);
        }

        // Forward to OpenAI Transcription API with timeout
        const OPENAI_TIMEOUT_MS = Number(process.env.OPENAI_TIMEOUT_MS || 120000); // 2 minutes for chunks

        console.log(`[Transcribe] Sending to OpenAI (timeout: ${OPENAI_TIMEOUT_MS}ms)...`);
        const apiStartTime = Date.now();

        const transcribeRes = await axios.post(
            'https://api.openai.com/v1/audio/transcriptions',
            form,
            {
                headers: {
                    ...form.getHeaders(),
                    Authorization: `Bearer ${process.env.OPENAI_API_KEY}`
                },
                timeout: OPENAI_TIMEOUT_MS
            }
        );

        const apiTime = Date.now() - apiStartTime;
        // With response_format: 'text', transcribeRes.data is the raw transcript string
        // (not a JSON object with a .text property)
        const transcript = typeof transcribeRes.data === 'string'
            ? transcribeRes.data
            : (transcribeRes.data?.text || '');

        const totalTime = Date.now() - startTime;

        // DEV LOGGING: Detailed output for testing/comparison
        console.log(`[Transcribe] ========== RESPONSE ==========`);
        console.log(`[Transcribe] Model: ${TRANSCRIPTION_MODEL}`);
        console.log(`[Transcribe] API latency: ${apiTime}ms`);
        console.log(`[Transcribe] Total time: ${totalTime}ms`);
        console.log(`[Transcribe] Input size: ${fileSizeKB.toFixed(2)}KB`);
        console.log(`[Transcribe] Output length: ${transcript.length} chars`);
        console.log(`[Transcribe] Chars/sec: ${(transcript.length / (apiTime / 1000)).toFixed(1)}`);
        console.log(`[Transcribe] ================================`);

        res.json({ text: transcript, model: TRANSCRIPTION_MODEL, latencyMs: apiTime });
    } catch (err) {
        console.error('[Transcribe] ========== ERROR ==========');
        console.error(`[Transcribe] Model: ${TRANSCRIPTION_MODEL}`);
        console.error('[Transcribe] Error:', err.message);

        // Handle axios errors
        if (err.response) {
            const errorText = err.response.data?.error?.message || JSON.stringify(err.response.data) || err.message;
            const errorStatus = err.response.status;
            console.error(`[Transcribe] OpenAI API Error ${errorStatus}:`, errorText);

            // Check if it's a format error
            if (errorStatus === 400 && typeof errorText === 'string' && errorText.includes('Invalid file format')) {
                return res.status(400).json({
                    error: 'Invalid audio received',
                    detail: 'Chunk likely empty or corrupted (format error from API)'
                });
            }

            return res.status(errorStatus === 429 ? 429 : 502).json({
                error: 'Transcription failed',
                detail: typeof errorText === 'string' ? errorText.slice(0, 500) : errorText
            });
        }

        // Handle timeout errors
        if (err.code === 'ECONNABORTED' || err.message?.includes('timeout')) {
            console.error('[Transcribe] API timeout');
            return res.status(504).json({ error: 'Transcription timeout (chunk took too long)' });
        }

        res.status(500).json({ error: 'Transcription proxy error', detail: err.message });
    }
});

// Short previews for note cards on the case page. The client caches them in form_data.preview.
app.post('/api/note-previews', meDbRouter.requireUser, async (req, res) => {
    const notes = Array.isArray(req.body?.notes) ? req.body.notes.slice(0, 12) : [];
    if (!notes.length) return res.json({ previews: {} });

    const kinds = { soap: 'SOAP record', quicksoap: 'SOAP record', summary: 'visit summary', callback: 'callback record', dental: 'dental record' };
    const labels = {
        soap: ['Findings', 'Assessment', 'Plan'],
        quicksoap: ['Findings', 'Assessment', 'Plan'],
        summary: ['Reason', 'Findings', 'Next steps'],
        callback: ['Update', 'Advice', 'Follow-up'],
        dental: ['Findings', 'Treatment', 'Home care']
    };
    const clean = (s, max) => String(s || '').replace(/\s*[\u2014\u2013]\s*/g, ', ').replace(/\s+/g, ' ').trim().slice(0, max);
    const previews = {};
    await Promise.all(notes.map(async (n) => {
        const text = String(n?.text || '').slice(0, 4000).trim();
        if (!n?.id || !text) return;
        const allowed = labels[n.type] || labels.soap;
        try {
            const r = await fetch('https://api.openai.com/v1/chat/completions', {
                method: 'POST',
                headers: {
                    'Authorization': `Bearer ${process.env.OPENAI_API_KEY}`,
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({
                    model: 'gpt-5.4-nano',
                    response_format: { type: 'json_object' },
                    messages: [{
                        role: 'user',
                        content: [
                            `Summarize this veterinary ${kinds[n.type] || 'record'} for a small preview card.`,
                            'Return JSON: {"title": string, "summary": string, "points": [{"label": string, "text": string}]}.',
                            'title: the main problem or reason for the visit in 2 to 6 words, e.g. "Acute vomiting and diarrhea". No patient name, no date, no record type.',
                            'summary: one complete, easy to read sentence (12 to 25 words) saying what happened and what was done, written for a colleague skimming. Use the patient name if given. No abbreviations like SC or BID.',
                            `points: 2 or 3 items, labels only from ${allowed.map((l) => `"${l}"`).join(', ')}, in that order. Each text at most 10 words. Keep exact diagnoses, drug names and doses. Skip a label if the record has nothing for it.`,
                            'Plain words, no markdown, no em dashes.',
                            '',
                            `"""${text}"""`
                        ].join('\n')
                    }],
                    max_completion_tokens: 1200,
                    reasoning_effort: 'low'
                })
            });
            if (!r.ok) {
                console.error('[NotePreviews]', r.status, (await r.text()).slice(0, 300));
                return;
            }
            const data = await r.json();
            const parsed = JSON.parse(data.choices?.[0]?.message?.content || '{}');
            const title = clean(parsed.title, 60);
            const points = (Array.isArray(parsed.points) ? parsed.points : [])
                .filter((p) => p && allowed.includes(p.label) && p.text)
                .slice(0, 3)
                .map((p) => ({ label: p.label, text: clean(p.text, 110) }));
            const summary = clean(parsed.summary, 220);
            if (title || summary || points.length) previews[n.id] = { title, summary, points };
        } catch (err) {
            console.error('[NotePreviews] failed for', n.id, err.message);
        }
    }));
    res.json({ previews });
});

// Cleanup-only endpoint (no SOAP generation)
// Accepts transcript text, runs cleanup + VetCorrector only
app.post('/api/cleanup-transcript', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Connection', 'keep-alive');
    const startTime = Date.now();

    try {
        const { transcript } = req.body;

        console.log('[CleanupTranscript] Received transcript for cleanup');
        console.log(`[CleanupTranscript] Transcript length: ${transcript?.length || 0} chars`);

        if (!transcript || !transcript.trim()) {
            console.error('[CleanupTranscript] No transcript provided');
            return res.status(400).json({ error: 'Transcript text is required' });
        }

        if (!process.env.OPENAI_API_KEY) {
            console.error('OPENAI_API_KEY environment variable is not set');
            return res.status(500).json({ error: 'Server configuration error: OpenAI API key not set' });
        }

        // Phase 1: GPT medical cleanup
        console.log(`[CleanupTranscript] Phase 1: Starting GPT medical cleanup (input: ${transcript.length} chars)`);
        let cleanedTranscript = transcript;
        const cleanupStartTime = Date.now();
        try {
            cleanedTranscript = await runMedicalCleanup(transcript);
            const cleanupTime = Date.now() - cleanupStartTime;
            console.log(`[CleanupTranscript] Phase 1 complete: GPT cleanup in ${cleanupTime}ms (${transcript.length} -> ${cleanedTranscript.length} chars)`);
        } catch (cleanupErr) {
            const cleanupTime = Date.now() - cleanupStartTime;
            console.error(`[CleanupTranscript] Phase 1 failed after ${cleanupTime}ms, using original transcript:`, cleanupErr.message);
            cleanedTranscript = transcript; // Fallback to original
        }

        // Phase 2: VetCorrector
        // DISABLED: VetCorrector was causing false positives (e.g. "leukemia" -> "uremia")
        // GPT-4o-mini cleanup handles medical terminology well enough on its own
        // const correctorStart = Date.now();
        // const correctedTranscript = correctTranscript(cleanedTranscript);
        // const correctorTime = Date.now() - correctorStart;
        // console.log(`[CleanupTranscript] Phase 2 complete: VetCorrector in ${correctorTime}ms (${cleanedTranscript.length} -> ${correctedTranscript.length} chars)`);
        const correctedTranscript = cleanedTranscript; // Skip VetCorrector, use GPT-cleaned transcript directly
        console.log(`[CleanupTranscript] Phase 2: VetCorrector SKIPPED (disabled)`);

        // Phase 3: Generate summary (1-2 sentences)
        console.log(`[CleanupTranscript] Phase 3: Generating summary`);
        let summary = '';
        const summaryStartTime = Date.now();
        try {
            const summaryResponse = await fetch('https://api.openai.com/v1/chat/completions', {
                method: 'POST',
                headers: {
                    'Authorization': `Bearer ${process.env.OPENAI_API_KEY}`,
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({
                    model: 'gpt-5.4-nano',
                    messages: [
                        {
                            role: 'user',
                            content: `Summarize this veterinary dictation in 1-2 short sentences focusing on the main complaint or finding. Include exact drug names, diagnoses, and medical terms as stated:\n\n"${correctedTranscript}"`
                        }
                    ],
                    max_tokens: 150,
                    temperature: 0.3
                })
            });

            if (summaryResponse.ok) {
                const summaryData = await summaryResponse.json();
                summary = summaryData.choices?.[0]?.message?.content?.trim() || '';
                const summaryTime = Date.now() - summaryStartTime;
                console.log(`[CleanupTranscript] Phase 3 complete: Summary generated in ${summaryTime}ms (${summary.length} chars)`);
            }
        } catch (err) {
            console.error('[CleanupTranscript] Summary generation error:', err);
            // Fallback to first 100 chars if summary generation fails
            summary = correctedTranscript.length > 100
                ? correctedTranscript.substring(0, 100) + '...'
                : correctedTranscript;
        }

        const totalTime = Date.now() - startTime;
        console.log(`[CleanupTranscript] Cleanup complete in ${totalTime}ms total`);

        // Return cleaned and corrected transcript with summary (no SOAP)
        res.status(200).json({
            correctedTranscript,
            summary: summary || correctedTranscript.substring(0, 100) + (correctedTranscript.length > 100 ? '...' : '')
        });
    } catch (err) {
        if (err.code === 'ECONNABORTED' || err.message?.includes('timeout')) {
            console.error('[CleanupTranscript] OpenAI request timeout');
            return res.status(504).json({ error: 'Upstream timeout (OpenAI took too long)' });
        }

        const isNetworkError =
            err?.code === 'ECONNRESET' ||
            err?.code === 'ECONNREFUSED' ||
            err?.code === 'ETIMEDOUT' ||
            err?.code === 'ENOTFOUND' ||
            err?.errno === 'ECONNRESET' ||
            err?.message?.includes('socket hang up') ||
            err?.message?.includes('ECONNRESET') ||
            err?.message?.includes('ECONNREFUSED') ||
            err?.message?.includes('Network Error');

        if (isNetworkError) {
            console.error('[CleanupTranscript] Network error connecting to OpenAI:', {
                code: err?.code,
                message: err?.message
            });
            return res.status(503).json({
                error: 'Network error',
                detail: 'Connection to OpenAI failed. Please try again.'
            });
        }

        console.error('[CleanupTranscript] Cleanup endpoint error:', err);
        console.error('Error stack:', err.stack);
        return res.status(500).json({
            error: 'Internal server error',
            detail: err.message
        });
    }
});


// ================ END NEW CLIENT-SIDE CHUNKING ENDPOINTS ================

// Simplified transcription endpoint for PetQuery (just transcribes, no cleaning)
app.post('/api/transcribe-simple', upload.single('audio'), async (req, res) => {
    const tempFile = req.file?.path;

    try {
        if (!req.file) {
            return res.status(400).json({ error: 'No audio file provided' });
        }

        const fileName = req.file.originalname || 'audio.webm';
        const mimeType = req.file.mimetype || 'audio/webm';

        // Read file from disk since multer uses diskStorage
        const fileBuffer = fs.readFileSync(req.file.path);

        const formData = new FormData();
        formData.append('file', fileBuffer, {
            filename: fileName,
            contentType: mimeType,
            knownLength: fileBuffer.length
        });
        formData.append('model', 'whisper-1');
        formData.append('response_format', 'text');

        const petQueryPrompt = `This is a veterinary medical query dictation. Transcribe with MAXIMUM ACCURACY for veterinary medical terminology.

CRITICAL: MAXIMUM ACCURACY FOR VETERINARY MEDICAL TERMINOLOGY REQUIRED.

You must transcribe veterinary medical language with EXTREME PRECISION. Pay special attention to:
- Long, complex scientific terms (e.g., pancreatitis, pyometra, hemangiosarcoma, lymphosarcoma, cholangiohepatitis, polycythemia, thrombocytopenia)
- Medication names (e.g., enrofloxacin, metronidazole, prednisolone, cephalexin, amoxicillin-clavulanate, furosemide, atenolol, gabapentin, tramadol, buprenorphine, maropitant, ondansetron)
- Diagnostic terms (e.g., echocardiogram, electrocardiogram, radiographs, ultrasonography, cytology, histopathology, biochemistry, hematology)
- Anatomical terms (e.g., gastrointestinal, cardiovascular, respiratory, musculoskeletal, integumentary, neurological, urogenital)
- Disease names (e.g., diabetes mellitus, hyperadrenocorticism, hypothyroidism, chronic kidney disease, inflammatory bowel disease, atopic dermatitis, otitis externa, otitis media, otitis interna)
- Veterinary acronyms (e.g., CBC, CPL, TLI, BUN, CREA, ALT, AST, ALP, GGT, PT, PTT, ACTH, TSH, T4, FNA, BCS, MCS, IV, IM, SQ, PO, SID, BID, TID, QID, PRN)
- Breed names and species-specific terminology
- Dosage units (mg/kg, mL/kg, units/kg, mcg/kg)
- Clinical measurements and values

When encountering unclear audio for medical terms:
- Prioritize veterinary medical terminology over common words
- Use context clues from surrounding medical language
- Preserve exact spelling of medications, diagnoses, and scientific terms
- Do NOT simplify or abbreviate unless the speaker clearly uses an abbreviation
- Maintain capitalization for proper nouns (medication brand names, breed names)

Transcribe the complete veterinary medical question or query with maximum accuracy for all terminology.`;

        const boostedPetQueryPrompt = buildBoostedPrompt(petQueryPrompt);
        console.log("Whisper prompt length:", boostedPetQueryPrompt.length);
        formData.append('prompt', boostedPetQueryPrompt);

        if (!process.env.OPENAI_API_KEY) {
            throw new Error('OPENAI_API_KEY environment variable is not set');
        }

        const response = await axios.post('https://api.openai.com/v1/audio/transcriptions', formData, {
            headers: {
                'Authorization': `Bearer ${process.env.OPENAI_API_KEY}`,
                ...formData.getHeaders()
            },
            maxContentLength: Infinity,
            maxBodyLength: Infinity,
            responseType: 'text'
        });

        const transcription = response.data.trim();

        // GPT-4o-mini medical cleanup (before VetCorrector)
        // Wrap in try-catch to ensure we never fail the entire request if cleanup fails
        let cleanedTranscript = transcription;
        try {
            cleanedTranscript = await runMedicalCleanup(transcription);
        } catch (cleanupErr) {
            console.error('Medical cleanup failed, using original transcript:', cleanupErr.message);
            cleanedTranscript = transcription; // Fallback to original transcript
        }

        // Apply veterinary terminology correction
        const corrected = correctTranscript(cleanedTranscript);

        res.json({ text: corrected });
    } catch (err) {
        console.error('Simple transcription endpoint error:', err);
        console.error('Error stack:', err.stack);

        if (err.response) {
            const errorText = err.response.data?.error?.message || JSON.stringify(err.response.data) || err.message;
            console.error('OpenAI Whisper API Error:', err.response.status, errorText);
            return res.status(err.response.status === 429 ? 429 : 502).json({
                error: 'Transcription failed',
                detail: typeof errorText === 'string' ? errorText.slice(0, 500) : errorText
            });
        }

        res.status(500).json({ error: 'Internal server error during transcription', detail: err.message });
    } finally {
        // Clean up temp file
        if (tempFile && fs.existsSync(tempFile)) {
            try {
                fs.unlinkSync(tempFile);
            } catch (cleanupErr) {
                console.error('Error cleaning up temp file:', cleanupErr.message);
            }
        }
    }
});

// Test endpoint for medical cleanup
app.post('/api/testCleanup', async (req, res) => {
    try {
        const { text } = req.body;

        if (!text || typeof text !== 'string') {
            return res.status(400).json({ error: 'Text is required' });
        }

        const cleaned = await runMedicalCleanup(text);

        res.json({
            original: text,
            cleaned: cleaned,
            originalLength: text.length,
            cleanedLength: cleaned.length
        });
    } catch (err) {
        console.error('Test cleanup error:', err);
        res.status(500).json({ error: 'Cleanup failed', detail: err.message });
    }
});

// Test endpoint for long transcript simulation
app.post('/api/testLongTranscript', async (req, res) => {
    try {
        const { durationMinutes = 2 } = req.body;

        // Simulate a long transcript (roughly 100 words per minute)
        const wordsPerMinute = 100;
        const wordCount = durationMinutes * wordsPerMinute;

        // Generate a realistic veterinary dictation with drug names and medical terms
        const samplePhrases = [
            "We have a patient here presenting with acute vomiting and diarrhea.",
            "The owner reports that the dog has been lethargic for the past 24 hours.",
            "On physical examination, we noted mild dehydration and decreased skin turgor.",
            "We're going to start the patient on rimadyl at 2 milligrams per kilogram twice daily.",
            "Also prescribing gabapentin for pain management at 10 milligrams per kilogram.",
            "The patient will need to be monitored closely for any adverse reactions.",
            "We recommend rechecking in 7 to 10 days to assess response to treatment.",
            "Blood work shows elevated liver enzymes and mild azotemia.",
            "We're starting with cerenia for nausea at 1 milligram per kilogram subcutaneously.",
            "The patient is also on metronidazole for gastrointestinal issues."
        ];

        let testTranscript = "";
        for (let i = 0; i < wordCount / 20; i++) {
            testTranscript += samplePhrases[i % samplePhrases.length] + " ";
        }

        testTranscript = testTranscript.trim();

        console.log(`Testing long transcript: ${testTranscript.length} chars, ~${wordCount} words`);

        // Test the full pipeline
        const startTime = Date.now();
        const cleaned = await runMedicalCleanup(testTranscript);
        const corrected = correctTranscript(cleaned);
        const endTime = Date.now();

        res.json({
            durationMinutes,
            originalLength: testTranscript.length,
            cleanedLength: cleaned.length,
            correctedLength: corrected.length,
            processingTimeMs: endTime - startTime,
            sample: {
                original: testTranscript.substring(0, 200) + "...",
                cleaned: cleaned.substring(0, 200) + "...",
                corrected: corrected.substring(0, 200) + "..."
            }
        });
    } catch (err) {
        console.error('Test long transcript error:', err);
        res.status(500).json({ error: 'Test failed', detail: err.message });
    }
});

// SOAP generation endpoint using gpt-5.4-mini
app.post('/api/generate-soap', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Connection', 'keep-alive');

    try {
        const { input, user, recordType = 'soap', tz, species } = req.body;

        console.log('[SOAP] Received request, input length:', input?.length || 0, 'recordType:', recordType);

        if (!input || !input.trim()) {
            console.log('[SOAP] Rejected - empty input');
            return res.status(400).json({ error: 'Input text is required. Please add dictation or additional notes.' });
        }

        if (!process.env.OPENAI_API_KEY) {
            console.error('OPENAI_API_KEY environment variable is not set');
            return res.status(500).json({ error: 'Server configuration error: OpenAI API key not set' });
        }

        // Free-tier cap: consume a SOAP unit up front (refunded on failure) so
        // parallel requests can't slip past the limit.
        const usageResult = await usage.checkAndConsume(user?.sub, 'soap', tz);
        if (!usageResult.allowed) {
            return res.status(403).json(usage.limitResponse('soap', usageResult));
        }
        if (!usageResult.exempt) {
            res.locals.usageConsumedFor = user.sub; // refund on failure (see catch)
            res.locals.usageInfo = { feature: 'soap', used: usageResult.used, limit: usageResult.limit, resetsAt: usageResult.resetsAt };
        }

        // Dynamic import for ESM module
        const { Agent, Runner } = await import('@openai/agents');
        const runner = new Runner();

        if (recordType === 'dental') {
            const { report, petName, dental } = await generateDental(input.trim(), species);
            if (!report) throw new Error('dental generation failed - no output');
            if (user?.sub) {
                try {
                    const { data: userData } = await supabase.from('users').select('quicksoap_count').eq('auth0_user_id', user.sub).single();
                    if (userData) {
                        await supabase.from('users').update({ quicksoap_count: (userData.quicksoap_count || 0) + 1 }).eq('auth0_user_id', user.sub);
                    }
                } catch (updateError) {
                    console.error('[DENTAL] Failed to increment count:', updateError);
                }
            }
            await logUsageEvent(user?.sub, 'quicksoap');
            return res.status(200).json({ report, petName, recordType, dental, usage: res.locals.usageInfo || null });
        }

        // Handle Summary and Callback record types with simpler single-agent approach
        if (recordType === 'summary' || recordType === 'callback') {
            const summaryAgent = new Agent({
                name: "Clinical Summary Generator",
                instructions: `You are a senior veterinary clinician creating a professional clinical summary report. Write as if documenting for medical records that will be reviewed by other veterinary professionals.

CRITICAL RULES:
1. You MUST process ANY input provided, even if brief. NEVER refuse or ask for more information.
2. ONLY include information that was explicitly stated. You may rephrase professionally but NEVER invent details.
3. If information wasn't mentioned, simply don't include that section.
4. Do NOT use markdown formatting like ** or ## - use plain text only.

STYLE GUIDELINES:
- Write in formal clinical language appropriate for veterinary medical records
- Use proper medical terminology (e.g., "acute onset emesis" rather than "vomiting")
- Use standard veterinary abbreviations where appropriate (SID, BID, TID, PO, SQ, IV, IM, etc.)
- Structure the report with clear sections and numbered points where appropriate
- Be thorough but concise - include all clinically relevant details mentioned

OUTPUT FORMAT (adapt sections dynamically based on content provided):

Clinical Summary Report
Patient: [Pet name if mentioned]

[Opening paragraph summarizing the case/encounter]

[Use numbered sections for key findings, organized logically. Examples:]

1. [Topic/Finding]:
[Details with clinical terminology]

2. [Topic/Finding]:
[Details with clinical terminology]

[Continue with as many numbered sections as needed based on content]

[If treatments/medications mentioned:]
Treatment Protocol:
- [Medication/treatment with all details provided - dose, route, frequency if mentioned]

[If recommendations or follow-up mentioned:]
Recommendations:
[Clinical recommendations and follow-up instructions]

[If appropriate, end with:]
This report serves as documentation of [brief description of what this documents].

End of Report.

At the very end, on a new line, add exactly:
PET_NAME: [write the actual pet name here, or write the word "none" if no pet name was mentioned - nothing else]`,
                model: "gpt-5.4-mini"
            });

            const callbackAgent = new Agent({
                name: "Callback Notes Generator",
                instructions: `You are a veterinary professional documenting a client communication for medical records. Create a formal, structured report suitable for the patient's medical file.

CRITICAL RULES:
1. You MUST process ANY input provided, even if brief. NEVER refuse or ask for more information.
2. ONLY include information that was explicitly stated. You may rephrase professionally but NEVER invent details.
3. If information wasn't mentioned, simply don't include that section.
4. Do NOT use markdown formatting like ** or ## - use plain text only.

STYLE GUIDELINES:
- Write formally as if this will be reviewed by other veterinary professionals
- Use proper medical terminology where appropriate
- Structure with clear sections and numbered points for key information
- Be thorough in documenting what was discussed and any recommendations given
- The doctor's name should only appear ONCE, in the opening summary. Do not repeat the doctor's name throughout the report — use "the clinician" or omit the reference after the first mention.

OUTPUT FORMAT (adapt sections dynamically based on content provided):

Client Communication Report
Patient: [Pet name if mentioned]

Summary of Call
[Opening paragraph describing who contacted whom and the general purpose]

[Use numbered sections for key discussion points. Examples:]

1. [Topic Discussed]:
[Details of what was communicated, using clinical language where appropriate]

2. [Topic Discussed]:
[Details including any test results, findings, or clinical information shared]

[Continue with as many numbered sections as needed]

[If instructions were given:]
Instructions Provided:
[Numbered or bulleted list of specific instructions given to the client]

[If follow-up or next steps mentioned:]
Next Steps:
[What was agreed upon - appointments, actions, timeline]

[If clinical recommendations were made:]
Recommendation:
[Professional recommendations based on the discussion]

This report serves as documentation of communication and recommended actions regarding [patient name if known]'s care.

End of Report.

At the very end, on a new line, add exactly:
PET_NAME: [write the actual pet name here, or write the word "none" if no pet name was mentioned - nothing else]`,
                model: "gpt-5.4-mini"
            });

            const agent = recordType === 'summary' ? summaryAgent : callbackAgent;
            console.log(`[${recordType.toUpperCase()}] Running ${recordType} generator...`);

            const result = await runner.run(agent, input.trim());

            if (!result.finalOutput) {
                throw new Error(`${recordType} generation failed - no output`);
            }

            console.log(`[${recordType.toUpperCase()}] Generation complete`);

            let report = result.finalOutput;
            let petName = null;

            // Extract pet name if present
            const petNameMatch = report.match(/PET_NAME:\s*(.+?)(?:\n|$)/i);
            if (petNameMatch && petNameMatch[1]) {
                let extractedName = petNameMatch[1].trim();
                extractedName = extractedName.replace(/\*\*/g, '').replace(/\*/g, '').trim();
                // Only set petName if it's an actual name (not placeholder text)
                const lowerName = extractedName.toLowerCase();
                if (lowerName !== 'no name provided' && lowerName !== 'none' && !lowerName.includes('[') && !lowerName.includes(']')) {
                    petName = extractedName;
                }
                report = report.replace(/PET_NAME:\s*.+?(?:\n|$)/i, '').trim();
            }

            // Increment usage counter
            if (user?.sub) {
                try {
                    const { data: userData, error: fetchError } = await supabase
                        .from('users')
                        .select('quicksoap_count')
                        .eq('auth0_user_id', user.sub)
                        .single();

                    if (!fetchError && userData) {
                        const newCount = (userData.quicksoap_count || 0) + 1;
                        await supabase
                            .from('users')
                            .update({ quicksoap_count: newCount })
                            .eq('auth0_user_id', user.sub);
                    }
                } catch (updateError) {
                    console.error(`[${recordType.toUpperCase()}] Failed to increment count:`, updateError);
                }
            }

            await logUsageEvent(user?.sub, 'quicksoap');

            return res.status(200).json({ report, petName, recordType, usage: res.locals.usageInfo || null });
        }

        const { report, petName } = await generateSoapFromInput(input);

        // Increment QuickSOAP usage counter for the user
        console.log('[SOAP] User object received:', user);
        if (user?.sub) {
            console.log('[SOAP] Attempting to increment quicksoap_count for user:', user.sub);
            try {
                // First, get the current count
                const { data: userData, error: fetchError } = await supabase
                    .from('users')
                    .select('quicksoap_count')
                    .eq('auth0_user_id', user.sub)
                    .single();

                console.log('[SOAP] Fetch result:', { userData, fetchError });

                if (!fetchError && userData) {
                    // Increment the count
                    const newCount = (userData.quicksoap_count || 0) + 1;
                    console.log('[SOAP] Incrementing count from', userData.quicksoap_count, 'to', newCount);

                    const { error: updateError } = await supabase
                        .from('users')
                        .update({
                            quicksoap_count: newCount
                        })
                        .eq('auth0_user_id', user.sub);

                    if (updateError) {
                        console.error('[SOAP] Update error:', updateError);
                    } else {
                        console.log('[SOAP] Successfully updated quicksoap_count to', newCount);
                    }
                } else {
                    console.log('[SOAP] Could not fetch user or error occurred:', fetchError);
                }
            } catch (updateError) {
                console.error('[SOAP] Failed to increment quicksoap_count:', updateError);
                // Don't fail the request if counter update fails
            }
        } else {
            console.log('[SOAP] No user.sub provided, skipping counter increment');
        }

        await logUsageEvent(user?.sub, 'quicksoap');

        return res.status(200).json({ report, petName, recordType, usage: res.locals.usageInfo || null });
    } catch (err) {
        // Generation failed after we consumed a free-tier unit — give it back
        if (res.locals.usageConsumedFor) {
            await usage.refund(res.locals.usageConsumedFor, 'soap');
        }

        // Handle axios timeout errors
        if (err.code === 'ECONNABORTED' || err.message?.includes('timeout')) {
            console.error('OpenAI request timeout');
            return res.status(504).json({ error: 'Upstream timeout (OpenAI took too long)' });
        }

        // Handle network errors
        const isNetworkError =
            err?.code === 'ECONNRESET' ||
            err?.code === 'ECONNREFUSED' ||
            err?.code === 'ETIMEDOUT' ||
            err?.code === 'ENOTFOUND' ||
            err?.errno === 'ECONNRESET' ||
            err?.message?.includes('socket hang up') ||
            err?.message?.includes('ECONNRESET') ||
            err?.message?.includes('ECONNREFUSED') ||
            err?.message?.includes('Network Error');

        if (isNetworkError) {
            console.error('Network error connecting to OpenAI:', {
                code: err?.code,
                message: err?.message
            });
            return res.status(503).json({
                error: 'Network error',
                detail: 'Connection to OpenAI failed. Please try again.'
            });
        }

        console.error('SOAP generation endpoint error:', err);
        console.error('Error stack:', err.stack);
        return res.status(500).json({
            error: 'Internal server error',
            detail: err.message
        });
    }
});

// ================ CHECKOUT ENDPOINT ================
// Handles creation of Stripe checkout sessions
app.post('/create-checkout-session', async (req, res) => {
    try {
        const { user, planType, currency = 'usd', fbp, fbc } = req.body;
        const priceId = PRICE_IDS[`${planType}_${currency}`];

        if (!priceId) {
            throw new Error('Invalid plan type or currency');
        }

        // Find or create customer with invoice settings
        let customer;
        const { data: userRow } = await supabase
            .from('users')
            .select('stripe_customer_id')
            .eq('auth0_user_id', user.sub)
            .single();
        const storedCustomer = userRow?.stripe_customer_id
            ? await stripe.customers.retrieve(userRow.stripe_customer_id).catch(() => null)
            : null;
        const existingCustomers = storedCustomer && !storedCustomer.deleted
            ? { data: [storedCustomer] }
            : await stripe.customers.list({ email: user.email, limit: 1 });

        if (existingCustomers.data.length > 0) {
            // Force update existing customer's email and set invoice settings
            customer = await stripe.customers.update(existingCustomers.data[0].id, {
                email: user.email,
                name: user.name || 'Valued Customer',
                invoice_settings: {
                    default_payment_method: null // Ensure invoice uses the email from Customer object
                }
            });
        } else {
            customer = await stripe.customers.create({
                email: user.email,
                name: user.name || 'Valued Customer',
                metadata: { auth0_user_id: user.sub },
                invoice_settings: {
                    default_payment_method: null
                }
            });
        }

        // Already subscribed: swap the price on the existing subscription instead of
        // opening a second checkout (which would bill both).
        const existingSubs = await stripe.subscriptions.list({ customer: customer.id, status: 'all', limit: 10 });
        const liveSub = existingSubs.data.find((s) => ['active', 'trialing', 'past_due'].includes(s.status));
        if (liveSub?.status === 'past_due') {
            const payUrl = await pastDueInvoiceUrl(customer.id);
            if (payUrl) return res.json({ payUrl });
        }
        if (liveSub) {
            const item = liveSub.items.data[0];
            const targetPrice = PRICE_IDS[`${planType}_${liveSub.currency}`] || priceId;

            // Same plan: just undo a pending cancellation. Different plan: hard cut,
            // full price of the new plan charged today and the cycle restarts.
            const updated = item.price.id === targetPrice
                ? await stripe.subscriptions.update(liveSub.id, { cancel_at_period_end: false })
                : await stripe.subscriptions.update(liveSub.id, {
                    items: [{ id: item.id, price: targetPrice }],
                    proration_behavior: 'none',
                    billing_cycle_anchor: 'now',
                    payment_behavior: 'error_if_incomplete',
                    cancel_at_period_end: false
                });

            await supabase
                .from('users')
                .update({
                    subscription_status: 'active',
                    subscription_interval: planType,
                    stripe_customer_id: customer.id,
                    subscription_end_date: new Date(updated.current_period_end * 1000).toISOString(),
                    cancel_at_period_end: false
                })
                .eq('auth0_user_id', user.sub);

            return res.json({ switched: true, interval: planType });
        }

        // Create checkout session with updated customer
        const session = await stripe.checkout.sessions.create({
            customer: customer.id,  // Using existing customer object
            payment_method_types: ['card'],
            mode: 'subscription',
            allow_promotion_codes: true,
            billing_address_collection: 'required',
            automatic_tax: { enabled: true },
            tax_id_collection: { enabled: true },
            customer_update: {
                address: 'auto',
                name: 'auto'
            },
            line_items: [{
                price: priceId,
                quantity: 1,
            }],
            success_url: `${appOrigin(req)}/dashboard`,
            cancel_url: `${appOrigin(req)}/dashboard`,
            client_reference_id: user.sub,
            // Webhook has no browser context; carry it through for Meta CAPI.
            metadata: {
                fbp: fbp || '',
                fbc: fbc || '',
                ip: metaCapi.reqContext(req).ip || '',
                ua: (req.headers['user-agent'] || '').slice(0, 500),
                source_url: `${appOrigin(req)}/dashboard`,
            }
        });

        res.json({ id: session.id });
    } catch (error) {
        console.error('Checkout error:', error);
        res.status(500).json({ error: error.message });
    }
});

// ================ WEBHOOK HANDLER ================
// Processes Stripe webhook events
app.post('/webhook', async (req, res) => {
    const sig = req.headers['stripe-signature'];
    const webhookSecret = process.env.NODE_ENV === 'production'
        ? process.env.STRIPE_WEBHOOK_SECRET_LIVE
        : process.env.STRIPE_WEBHOOK_SECRET;

    console.log('Webhook received:', {
        hasSignature: !!sig,
        hasBody: !!req.body,
        env: process.env.NODE_ENV,
        webhookSecret: webhookSecret ? 'present' : 'missing'
    });

    try {
        const event = stripe.webhooks.constructEvent(
            req.body,
            sig,
            webhookSecret
        );

        console.log('Event Type:', event.type);

        // Handle initial subscription creation (both regular and trial)
        if (event.type === 'checkout.session.completed') {
            const session = event.data.object;
            console.log('Checkout Session:', session);

            try {
                const subscription = await stripe.subscriptions.retrieve(session.subscription);
                console.log('Subscription:', subscription);

                const priceId = subscription.items.data[0].price.id;
                console.log('Price ID:', priceId);

                // Paid-only checkout — trials no longer exist (free tier replaced them)
                const subscriptionInterval =
                    (priceId === PRICE_IDS.yearly_usd || priceId === PRICE_IDS.yearly_cad)
                        ? 'yearly'
                        : 'monthly';

                const endDate = new Date(subscription.current_period_end * 1000).toISOString();

                const updateData = {
                    subscription_status: 'active',
                    subscription_interval: subscriptionInterval,
                    stripe_customer_id: session.customer,
                    subscription_end_date: endDate,
                    cancel_at_period_end: false,
                    // Clear student fields on activation (but preserve graduation year)
                    plan_label: null,
                    student_school_email: null,
                    student_last_student_redeem_at: null
                };

                console.log('Updating user with data:', {
                    auth0_user_id: session.client_reference_id,
                    ...updateData
                });

                const { data, error } = await supabase
                    .from('users')
                    .update(updateData)
                    .eq('auth0_user_id', session.client_reference_id)
                    .select('*, email, nickname, dvm_name');

                if (error) {
                    console.error('Supabase update error:', error);
                    throw error;
                }

                console.log('Update successful:', data);

                // Send subscription confirmation email
                if (data && data[0] && data[0].email) {
                    try {
                        console.log('Sending subscription confirmation email to:', data[0].email);
                        await sendSubscriptionConfirmedEmail(
                            supabase,
                            {
                                auth0_user_id: session.client_reference_id,
                                email: data[0].email,
                                nickname: data[0].nickname,
                                dvm_name: data[0].dvm_name
                            },
                            subscriptionInterval,
                            endDate
                        );
                        console.log('Subscription confirmation email sent successfully');
                    } catch (err) {
                        console.error('Failed to send email:', err);
                    }
                } else {
                    console.log('No email found for user:', data);
                }

                if (data && data[0]) {
                    await hubspot.syncPaid({
                        auth0_user_id: session.client_reference_id,
                        email: data[0].email,
                        nickname: data[0].nickname,
                        dvm_name: data[0].dvm_name,
                        subscription_status: 'active',
                        subscription_interval: subscriptionInterval,
                        subscription_end_date: endDate,
                    });

                    const meta = session.metadata || {};
                    await metaCapi.sendEvent({
                        eventName: 'Purchase',
                        eventId: session.id,
                        sourceUrl: meta.source_url,
                        user: {
                            email: data[0].email || session.customer_details?.email,
                            phone: data[0].phone_number,
                            name: data[0].dvm_name || data[0].nickname,
                            externalId: session.client_reference_id,
                            fbp: meta.fbp,
                            fbc: meta.fbc,
                            ip: meta.ip,
                            ua: meta.ua,
                        },
                        customData: {
                            value: (session.amount_total || 0) / 100,
                            currency: (session.currency || 'usd').toUpperCase(),
                            content_name: subscriptionInterval,
                        },
                    });
                }
            } catch (error) {
                console.error('Subscription processing error:', error);
                return res.status(500).json({ error: error.message });
            }
        }

        // Handle successful recurring payments (renewals only, not trial starts)
        if (event.type === 'invoice.payment_succeeded') {
            const invoice = event.data.object;
            console.log('Payment succeeded for invoice:', invoice.id);

            // Only process subscription invoices (not one-time payments)
            if (invoice.subscription) {
                try {
                    const subscription = await stripe.subscriptions.retrieve(invoice.subscription);
                    const customer = await stripe.customers.retrieve(invoice.customer);

                    // Skip if subscription is in trial - checkout.session.completed handles trial starts
                    if (subscription.status === 'trialing') {
                        console.log('Skipping invoice.payment_succeeded for trialing subscription:', subscription.id);
                        return res.status(200).json({ received: true });
                    }

                    console.log('Updating subscription for customer:', customer.id);

                    // Find user by stripe customer ID
                    const { data: userData, error: userError } = await supabase
                        .from('users')
                        .select('auth0_user_id')
                        .eq('stripe_customer_id', customer.id)
                        .single();

                    if (userError || !userData) {
                        console.error('User not found for customer:', customer.id);
                        return res.status(200).json({ received: true });
                    }

                    // Determine subscription interval from price
                    const priceId = subscription.items.data[0].price.id;

                    let subscriptionInterval = 'monthly'; // default

                    if (priceId === PRICE_IDS.yearly_usd || priceId === PRICE_IDS.yearly_cad) {
                        subscriptionInterval = 'yearly';
                    } else if (priceId === PRICE_IDS.monthly_usd || priceId === PRICE_IDS.monthly_cad) {
                        subscriptionInterval = 'monthly';
                    }

                    // Update subscription with new period end
                    const { error: updateError } = await supabase
                        .from('users')
                        .update({
                            subscription_status: 'active',
                            subscription_interval: subscriptionInterval,
                            subscription_end_date: new Date(subscription.current_period_end * 1000).toISOString(),
                            cancel_at_period_end: subscription.cancel_at_period_end || false,
                            grace_period_end: null,
                            // Clear student fields on paid activation (but preserve graduation year)
                            plan_label: null,
                            student_school_email: null,
                            student_last_student_redeem_at: null
                            // student_grad_year: null, // REMOVED - graduation year is permanent
                        })
                        .eq('auth0_user_id', userData.auth0_user_id);

                    if (updateError) {
                        console.error('Failed to update user subscription:', updateError);
                        throw updateError;
                    }

                    console.log('Successfully renewed subscription for user:', userData.auth0_user_id);
                } catch (error) {
                    console.error('Error processing payment success:', error);
                    return res.status(500).json({ error: error.message });
                }
            }
        }

        // Handle failed recurring payments
        if (event.type === 'invoice.payment_failed') {
            const invoice = event.data.object;
            console.log('Payment failed for invoice:', invoice.id);

            if (invoice.subscription) {
                try {
                    const customer = await stripe.customers.retrieve(invoice.customer);
                    const subscription = await stripe.subscriptions.retrieve(invoice.subscription);

                    // Find user by stripe customer ID
                    const { data: userData, error: userError } = await supabase
                        .from('users')
                        .select('auth0_user_id, subscription_end_date, subscription_status, grace_period_end')
                        .eq('stripe_customer_id', customer.id)
                        .single();

                    if (userError || !userData) {
                        console.error('User not found for customer:', customer.id);
                        return res.status(200).json({ received: true });
                    }

                    // Grace period: 7 days from the FIRST failure. Stripe retries fire this
                    // event again, so keep the existing deadline instead of pushing it out.
                    let gracePeriodEnd = new Date();
                    gracePeriodEnd.setDate(gracePeriodEnd.getDate() + 7);
                    if (userData.subscription_status === 'past_due' && userData.grace_period_end) {
                        gracePeriodEnd = new Date(userData.grace_period_end);
                    }

                    // Set status to past_due when payment fails
                    // This gives user exactly 7 days grace period
                    const { error: updateError } = await supabase
                        .from('users')
                        .update({
                            subscription_status: 'past_due',
                            grace_period_end: gracePeriodEnd.toISOString()
                        })
                        .eq('auth0_user_id', userData.auth0_user_id);

                    if (updateError) {
                        console.error('Failed to update user to past_due:', updateError);
                        throw updateError;
                    }

                    console.log('Marked subscription as past_due for user:', userData.auth0_user_id, 'with 7-day grace period until:', gracePeriodEnd.toISOString());
                } catch (error) {
                    console.error('Error processing payment failure:', error);
                    return res.status(500).json({ error: error.message });
                }
            }
        }

        // Handle subscription updates (cancellations, reactivations, trial conversions, etc.)
        if (event.type === 'customer.subscription.updated') {
            const subscription = event.data.object;
            const previousAttributes = event.data.previous_attributes || {};
            console.log('Subscription updated:', subscription.id, 'Status:', subscription.status, 'Previous:', previousAttributes);

            try {
                // Find user by stripe customer ID
                const { data: userData, error: userError } = await supabase
                    .from('users')
                    .select('auth0_user_id, subscription_interval, email, nickname, dvm_name')
                    .eq('stripe_customer_id', subscription.customer)
                    .single();

                if (userError || !userData) {
                    console.error('User not found for customer:', subscription.customer);
                    return res.status(200).json({ received: true });
                }

                let updateData = {
                    subscription_end_date: new Date(subscription.current_period_end * 1000).toISOString(),
                    cancel_at_period_end: subscription.cancel_at_period_end || false
                };

                // Check if this is a trial-to-paid conversion
                // This happens when status changes from 'trialing' to 'active'
                const wasTrialing = previousAttributes.status === 'trialing';
                const isNowActive = subscription.status === 'active';
                const isTrialConversion = wasTrialing && isNowActive;

                if (isTrialConversion) {
                    console.log('Trial conversion detected for user:', userData.auth0_user_id);
                    // Determine the new interval from the price
                    const priceId = subscription.items.data[0].price.id;
                    let newInterval = 'monthly'; // default for trial conversion

                    if (priceId === PRICE_IDS.yearly_usd || priceId === PRICE_IDS.yearly_cad) {
                        newInterval = 'yearly';
                    }

                    updateData.subscription_interval = newInterval;
                    updateData.subscription_status = 'active';

                    await hubspot.syncPaid({
                        auth0_user_id: userData.auth0_user_id,
                        email: userData.email,
                        nickname: userData.nickname,
                        dvm_name: userData.dvm_name,
                        subscription_status: 'active',
                        subscription_interval: newInterval,
                        subscription_end_date: updateData.subscription_end_date,
                    });

                    // Send welcome to paid subscription email
                    if (userData.email) {
                        try {
                            await sendSubscriptionConfirmedEmail(
                                supabase,
                                {
                                    auth0_user_id: userData.auth0_user_id,
                                    email: userData.email,
                                    nickname: userData.nickname,
                                    dvm_name: userData.dvm_name
                                },
                                newInterval,
                                new Date(subscription.current_period_end * 1000).toISOString()
                            );
                            console.log('Trial conversion email sent to:', userData.email);
                        } catch (emailErr) {
                            console.error('Failed to send trial conversion email:', emailErr);
                        }
                    }
                } else {
                    // Regular status update (not trial conversion)
                    if (subscription.status === 'active') {
                        updateData.subscription_status = 'active';
                        const priceId = subscription.items.data[0]?.price.id;
                        if (priceId === PRICE_IDS.yearly_usd || priceId === PRICE_IDS.yearly_cad) {
                            updateData.subscription_interval = 'yearly';
                        } else if (priceId === PRICE_IDS.monthly_usd || priceId === PRICE_IDS.monthly_cad) {
                            updateData.subscription_interval = 'monthly';
                        }
                    } else if (subscription.status === 'past_due') {
                        updateData.subscription_status = 'past_due';
                    } else if (['canceled', 'unpaid', 'incomplete_expired'].includes(subscription.status)) {
                        updateData.subscription_status = 'inactive';
                        updateData.subscription_interval = null;  // Clear interval on cancellation
                        updateData.grace_period_end = null;
                    } else if (subscription.status === 'trialing') {
                        // Still in trial, keep as stripe_trial
                        updateData.subscription_status = 'active';
                    }
                }

                const { error: updateError } = await supabase
                    .from('users')
                    .update(updateData)
                    .eq('auth0_user_id', userData.auth0_user_id);

                if (updateError) {
                    console.error('Failed to update subscription status:', updateError);
                    throw updateError;
                }

                console.log('Successfully updated subscription status for user:', userData.auth0_user_id);
            } catch (error) {
                console.error('Error processing subscription update:', error);
                return res.status(500).json({ error: error.message });
            }
        }

        // Subscription ended for good (Stripe gave up on retries, or it was canceled
        // immediately). Drop to the free tier unless another live subscription exists.
        if (event.type === 'customer.subscription.deleted') {
            const subscription = event.data.object;
            console.log('Subscription deleted:', subscription.id);

            try {
                const live = await stripe.subscriptions.list({ customer: subscription.customer, status: 'all', limit: 10 });
                const stillLive = live.data.some(
                    (s) => s.id !== subscription.id && ['active', 'trialing', 'past_due'].includes(s.status)
                );
                if (stillLive) {
                    console.log('Customer has another live subscription, leaving status as is:', subscription.customer);
                    return res.status(200).json({ received: true });
                }

                const { error: updateError } = await supabase
                    .from('users')
                    .update({
                        subscription_status: 'inactive',
                        subscription_interval: null,
                        cancel_at_period_end: false,
                        grace_period_end: null
                    })
                    .eq('stripe_customer_id', subscription.customer);

                if (updateError) {
                    console.error('Failed to downgrade user after subscription deletion:', updateError);
                    throw updateError;
                }
            } catch (error) {
                console.error('Error processing subscription deletion:', error);
                return res.status(500).json({ error: error.message });
            }
        }

        res.json({ received: true });
    } catch (err) {
        console.error('Webhook Error:', err);
        return res.status(400).send(`Webhook Error: ${err.message}`);
    }
});

// ================ SUBSCRIPTION CANCELLATION ENDPOINT ================
// Handles subscription cancellation requests
app.post('/cancel-subscription', async (req, res) => {
    try {
        const { user_id } = req.body;

        if (!user_id) {
            return res.status(400).json({ error: 'user_id is required' });
        }

        // Get user's stripe customer id
        const { data: userData, error: userError } = await supabase
            .from('users')
            .select('stripe_customer_id')
            .eq('auth0_user_id', user_id)
            .single();

        if (userError || !userData?.stripe_customer_id) {
            return res.status(404).json({ error: 'No subscription found' });
        }

        // Get active subscription
        const subscriptions = await stripe.subscriptions.list({
            customer: userData.stripe_customer_id,
            limit: 1,
        });

        if (subscriptions.data.length === 0) {
            return res.status(404).json({ error: 'No active subscription found' });
        }

        // Cancel subscription at period end
        const subscription = await stripe.subscriptions.update(
            subscriptions.data[0].id,
            { cancel_at_period_end: true }
        );

        // Update database
        const { error: updateError } = await supabase
            .from('users')
            .update({
                subscription_status: 'active',
                cancel_at_period_end: true,
                subscription_end_date: new Date(subscription.current_period_end * 1000).toISOString()
            })
            .eq('auth0_user_id', user_id);

        if (updateError) {
            throw updateError;
        }

        res.json({ success: true });
    } catch (error) {
        console.error('Cancel subscription error:', error);
        res.status(400).json({ error: error.message });
    }
});

// (Trial endpoints removed — the free tier replaced trials.)

// Cancel student plan endpoint
app.post('/cancel-student', async (req, res) => {
    try {
        const { user_id } = req.body;

        if (!user_id) {
            return res.status(400).json({ error: 'user_id is required' });
        }

        // Verify user has a student plan
        const { data: userData, error: userError } = await supabase
            .from('users')
            .select('plan_label')
            .eq('auth0_user_id', user_id)
            .single();

        if (userError || !userData) {
            return res.status(404).json({ error: 'User not found' });
        }

        if (userData.plan_label !== 'student') {
            return res.status(400).json({ error: 'User is not on a student plan' });
        }

        // Deactivate student plan
        const { error: updateError } = await supabase
            .from('users')
            .update({
                subscription_status: 'inactive',
                subscription_end_date: new Date().toISOString(),
                plan_label: null
                // Note: We preserve student_grad_year and student_school_email for records
            })
            .eq('auth0_user_id', user_id);

        if (updateError) throw updateError;

        console.log(`Student plan deactivated for user ${user_id}`);
        res.json({ success: true });
    } catch (error) {
        console.error('Cancel student error:', error);
        res.status(400).json({ error: error.message });
    }
});

// Add this function before the server startup section
// NOTE: Commented out since you have a Supabase function handling expiration checks
// async function checkTrialExpirations() {
//     const now = new Date().toISOString();

//     // Handle expired active subscriptions
//     const { data: expiredActive, error: activeError } = await supabase
//         .from('users')
//         .update({ subscription_status: 'inactive' })
//         .lt('subscription_end_date', now)
//         .eq('subscription_status', 'active')
//         .select();

//     if (activeError) {
//         console.error('Error checking active subscription expirations:', activeError);
//     } else if (expiredActive && expiredActive.length > 0) {
//         console.log(`Deactivated ${expiredActive.length} expired active subscriptions`);
//     }

//     // Handle expired past_due subscriptions
//     const { data: expiredPastDue, error: pastDueError } = await supabase
//         .from('users')
//         .update({ subscription_status: 'inactive' })
//         .lt('subscription_end_date', now)
//         .eq('subscription_status', 'past_due')
//         .select();

//     if (pastDueError) {
//         console.error('Error checking past_due subscription expirations:', pastDueError);
//     } else if (expiredPastDue && expiredPastDue.length > 0) {
//         console.log(`Deactivated ${expiredPastDue.length} expired past_due subscriptions`);
//     }
// }

// (Legacy daily report limit middleware removed — monthly free-tier caps
// are enforced in /api/generate-soap and /api/quickquery via server/usage.js.)

// Debug endpoint to check user's subscription status
app.get('/check-subscription/:userId', async (req, res) => {
    try {
        const { userId } = req.params;

        const { data: user, error } = await supabase
            .from('users')
            .select('*')
            .eq('auth0_user_id', userId)
            .single();

        if (error) throw error;

        // Add this check for access code revocation
        if (user.access_code) {
            if (REVOKED_CODES.has(user.access_code) ||
                !ACCESS_CODES[user.access_code] ||
                new Date(ACCESS_CODES[user.access_code]?.validUntil) < new Date()) {

                // Deactivate the subscription
                await supabase
                    .from('users')
                    .update({
                        subscription_status: 'inactive',
                        subscription_end_date: new Date().toISOString()
                    })
                    .eq('auth0_user_id', userId);

                user.subscription_status = 'inactive';
            }
        }

        res.json(user);
    } catch (error) {
        console.error('Check subscription error:', error);
        res.status(500).json({ error: error.message });
    }
});

// Add near your other routes
app.get('/', (req, res) => {
    res.json({
        message: 'PetWise API is running',
        status: 'healthy',
        version: '1.0.0',
        endpoints: [
            '/check-subscription/:userId',
            '/create-checkout-session',
            '/cancel-subscription',
            '/webhook'
        ]
    });
});

// Add this new debug endpoint to test the reset
app.get('/test-reset/:userId', async (req, res) => {
    try {
        const now = new Date();
        const timeKey = now.toISOString().split('T')[0];

        // First check expiration
        const { data: expirationCheck } = await supabase
            .from('users')
            .select('subscription_end_date')
            .eq('auth0_user_id', req.params.userId)
            .single();

        if (expirationCheck?.subscription_end_date < now.toISOString()) {
            await supabase
                .from('users')
                .update({ subscription_status: 'inactive' })
                .eq('auth0_user_id', req.params.userId);
        }

        // Then reset reports
        const { data: updateData, error } = await supabase
            .from('users')
            .update({
                reports_used_today: 0,
                last_report_date: timeKey
            })
            .eq('auth0_user_id', req.params.userId)
            .select();

        if (error) throw error;

        console.log('Reset result:', updateData);
        res.json(updateData);
    } catch (error) {
        console.error('Test reset error:', error);
        res.status(500).json({ error: error.message });
    }
});

// Add this test endpoint
app.post('/test-expiration/:userId', async (req, res) => {
    try {
        // Set subscription to expire in 1 minute
        const expirationDate = new Date(Date.now() + 1 * 60 * 1000);

        const { data, error } = await supabase
            .from('users')
            .update({
                subscription_status: 'active',
                subscription_end_date: expirationDate.toISOString()
            })
            .eq('auth0_user_id', req.params.userId)
            .select();

        if (error) throw error;
        res.json(data);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Add this test endpoint after your other test endpoints
app.post('/test-cancellation-flow/:userId', async (req, res) => {
    try {
        const now = new Date();
        const futureDate = new Date(now.getTime() + 2 * 60 * 1000); // 2 minutes in future

        // First set up a subscription that's cancelled but not yet expired
        const { data: setupData, error: setupError } = await supabase
            .from('users')
            .update({
                subscription_status: 'active',
                cancel_at_period_end: true,
                subscription_end_date: futureDate.toISOString()
            })
            .eq('auth0_user_id', req.params.userId)
            .select();

        if (setupError) throw setupError;

        console.log('Initial setup:', setupData);

        // Wait 3 seconds then check if checkTrialExpirations catches it
        setTimeout(async () => {
            await checkTrialExpirations();

            // Get final state
            const { data: finalData } = await supabase
                .from('users')
                .select('subscription_status, subscription_end_date, cancel_at_period_end')
                .eq('auth0_user_id', req.params.userId)
                .single();

            console.log('Final state:', finalData);
        }, 3000);

        res.json({
            message: 'Test started. Check server logs.',
            initialState: setupData[0]
        });
    } catch (error) {
        console.error('Test error:', error);
        res.status(500).json({ error: error.message });
    }
});

// Management API must be called on the tenant domain (e.g. petwise.us.auth0.com), not the custom domain.
// Requires an M2M app authorized for the Management API with the delete:users scope.
async function deleteAuth0User(sub) {
    const domain = process.env.AUTH0_MGMT_DOMAIN;
    const clientId = process.env.AUTH0_MGMT_CLIENT_ID || process.env.AUTH0_CLIENT_ID;
    const clientSecret = process.env.AUTH0_MGMT_CLIENT_SECRET || process.env.AUTH0_CLIENT_SECRET;
    if (!domain || !clientId || !clientSecret) {
        console.warn('Auth0 user not deleted: AUTH0_MGMT_DOMAIN / client credentials not set');
        return false;
    }
    const tokenRes = await fetch(`https://${domain}/oauth/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            grant_type: 'client_credentials',
            client_id: clientId,
            client_secret: clientSecret,
            audience: `https://${domain}/api/v2/`
        })
    });
    if (!tokenRes.ok) throw new Error(`Auth0 token ${tokenRes.status}: ${await tokenRes.text()}`);
    const { access_token } = await tokenRes.json();
    const delRes = await fetch(`https://${domain}/api/v2/users/${encodeURIComponent(sub)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${access_token}` }
    });
    if (!delRes.ok && delRes.status !== 404) throw new Error(`Auth0 delete ${delRes.status}: ${await delRes.text()}`);
    return true;
}

app.post('/delete-account', async (req, res) => {
    try {
        const authHeader = req.headers.authorization || '';
        if (!authHeader.startsWith('Bearer ')) {
            return res.status(401).json({ error: 'Missing Authorization header' });
        }
        const infoRes = await fetch(`https://${AUTH0_DOMAIN}/userinfo`, { headers: { Authorization: authHeader } });
        if (!infoRes.ok) return res.status(401).json({ error: 'Invalid token' });
        const { sub: user_id } = await infoRes.json();
        if (!user_id) return res.status(401).json({ error: 'Invalid token' });

        console.log('Deleting account:', user_id);

        const { data: userData, error: userError } = await supabase
            .from('users')
            .select('id, stripe_customer_id')
            .eq('auth0_user_id', user_id)
            .maybeSingle();
        if (userError) throw userError;

        // Stripe first, and abort on failure, so a paying user can't end up deleted but still billed.
        const warnings = [];
        if (userData?.stripe_customer_id) {
            try {
                const subs = await stripe.subscriptions.list({ customer: userData.stripe_customer_id, status: 'all', limit: 100 });
                for (const s of subs.data) {
                    if (!['canceled', 'incomplete_expired'].includes(s.status)) await stripe.subscriptions.cancel(s.id);
                }
                await stripe.customers.del(userData.stripe_customer_id);
            } catch (e) {
                if (e.code !== 'resource_missing') {
                    console.error('Stripe cleanup error:', e);
                    return res.status(502).json({ error: 'Could not cancel your subscription. Please try again or contact support.' });
                }
            }
        }

        if (userData) {
            const { error: templateError } = await supabase.from('templates').delete().eq('user_id', userData.id);
            if (templateError) throw templateError;
            const { error: deleteError } = await supabase.from('users').delete().eq('auth0_user_id', user_id);
            if (deleteError) throw deleteError;
        }
        await supabase.from('usage_events').delete().eq('auth0_user_id', user_id);

        try {
            if (!(await deleteAuth0User(user_id))) warnings.push('auth0_not_configured');
        } catch (e) {
            console.error('Auth0 delete error:', e);
            warnings.push('auth0');
        }

        res.json({ success: true, warnings });
    } catch (error) {
        console.error('Delete account error:', error);
        res.status(500).json({ error: error.message });
    }
});

// ================ PASSWORD CHANGE ENDPOINT ================
app.post('/request-password-change', async (req, res) => {
    try {
        const { email } = req.body;

        if (!email) {
            return res.status(400).json({ error: 'Email is required' });
        }

        // Call Auth0's change password endpoint
        const auth0Domain = process.env.REACT_APP_AUTH0_DOMAIN;
        const clientId = process.env.REACT_APP_AUTH0_CLIENT_ID;

        if (!auth0Domain || !clientId) {
            console.error('Auth0 configuration missing');
            return res.status(500).json({ error: 'Auth0 configuration error' });
        }

        const response = await fetch(`https://${auth0Domain}/dbconnections/change_password`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                client_id: clientId,
                email: email,
                connection: 'Username-Password-Authentication'
            })
        });

        if (!response.ok) {
            const errorText = await response.text();
            console.error('Auth0 password change error:', errorText);
            throw new Error('Failed to send password reset email');
        }

        console.log('Password reset email sent to:', email);
        res.json({ success: true, message: 'Password reset email sent' });

    } catch (error) {
        console.error('Password change request error:', error);
        res.status(500).json({ error: error.message });
    }
});

// Add new endpoint to handle access code activation
app.post('/activate-access-code', async (req, res) => {
    try {
        const { user_id, accessCode } = req.body;
        console.log('Access code activation request:', { user_id, accessCode });

        // Check if user already has this code
        const { data: existingUser, error: userError } = await supabase
            .from('users')
            .select('access_code, subscription_status')
            .eq('auth0_user_id', user_id)
            .single();

        if (userError) throw userError;

        if (existingUser.access_code === accessCode) {
            return res.status(400).json({
                error: 'You have already activated this access code'
            });
        }

        // Check if code exists and isn't revoked
        if (REVOKED_CODES.has(accessCode)) {
            return res.status(400).json({ error: 'This access code has been revoked' });
        }

        const codeDetails = ACCESS_CODES[accessCode];
        if (!codeDetails) {
            return res.status(400).json({ error: 'Invalid access code' });
        }

        // Check if code is expired
        if (new Date(codeDetails.validUntil) < new Date()) {
            return res.status(400).json({ error: 'Access code has expired' });
        }

        // Optional: Check if organization has reached user limit
        if (codeDetails.maxUsers) {
            const { count, error: countError } = await supabase
                .from('users')
                .select('*', { count: 'exact' })
                .eq('access_code', accessCode);

            if (countError) throw countError;

            if (count >= codeDetails.maxUsers) {
                return res.status(400).json({
                    error: 'Organization has reached maximum user limit'
                });
            }
        }

        // Update user subscription in Supabase
        const { data, error } = await supabase
            .from('users')
            .update({
                subscription_status: 'active',
                subscription_interval: codeDetails.plan,
                subscription_end_date: codeDetails.validUntil,
                organization: codeDetails.organization,
                access_code: accessCode,
                reports_used_today: 0,
                last_report_date: new Date().toISOString().split('T')[0],
                stripe_customer_id: null,  // Clear any existing Stripe connection
                cancel_at_period_end: false
            })
            .eq('auth0_user_id', user_id)
            .select();

        if (error) throw error;

        console.log('Access code activation successful:', data);
        res.json({
            success: true,
            organization: codeDetails.organization,
            validUntil: codeDetails.validUntil,
            plan: codeDetails.plan
        });

    } catch (error) {
        console.error('Access code activation error:', error);
        res.status(500).json({ error: error.message });
    }
});

// Add endpoint to revoke access code
app.post('/revoke-access-code', async (req, res) => {
    try {
        const { code } = req.body;

        // Add to revoked set
        REVOKED_CODES.add(code);

        // Update all users with this code
        const { error } = await supabase
            .from('users')
            .update({
                subscription_status: 'inactive',
                subscription_end_date: new Date().toISOString()
            })
            .eq('access_code', code);

        if (error) throw error;

        res.json({ success: true, message: `Access code ${code} has been revoked` });
    } catch (error) {
        console.error('Revoke access code error:', error);
        res.status(500).json({ error: error.message });
    }
});

// Add to your periodic checks
async function checkAccessCodeValidity() {
    try {
        const now = new Date().toISOString();

        // Get all users with access codes
        const { data: users, error } = await supabase
            .from('users')
            .select('*')
            .not('access_code', 'is', null)
            .eq('subscription_status', 'active');

        if (error) throw error;

        for (const user of users) {
            const codeDetails = ACCESS_CODES[user.access_code];

            // Deactivate if code is revoked, invalid, or expired
            if (REVOKED_CODES.has(user.access_code) ||
                !codeDetails ||
                new Date(codeDetails.validUntil) < new Date()) {

                await supabase
                    .from('users')
                    .update({
                        subscription_status: 'inactive',
                        subscription_end_date: now
                    })
                    .eq('auth0_user_id', user.auth0_user_id);

                console.log(`Deactivated access for user ${user.auth0_user_id} with code ${user.access_code}`);
            }
        }
    } catch (error) {
        console.error('Error checking access code validity:', error);
    }
}

// Add to your server startup
setInterval(checkAccessCodeValidity, 24 * 60 * 60 * 1000); // Check daily

// ================ SERVER STARTUP ================
// Export for Vercel serverless functions
module.exports = app;

// Only start listening if not in Vercel environment
if (process.env.VERCEL !== '1') {
    const PORT = process.env.PORT || 3001;
    app.listen(PORT, () => {
        console.log(`Server running on port ${PORT}`);
        console.log('Available endpoints:');
        app._router.stack.forEach(r => {
            if (r.route && r.route.path) {
                console.log(`${Object.keys(r.route.methods)} ${r.route.path}`);
            }
        });
    });
}

// Add a manual reset endpoint for testing
app.post('/manual-reset', async (req, res) => {
    try {
        const { data, error } = await supabase
            .from('users')
            .update({
                reports_used_today: 0,
                last_report_date: new Date().toISOString().split('T')[0]
            })
            .not('subscription_status', 'eq', 'inactive');

        if (error) throw error;
        res.json({ message: 'Manual reset successful', timestamp: new Date().toISOString() });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Completed notes only. Drafts keep report_text null until a record is generated.
const RECORD_TYPES = ['soap', 'summary', 'callback', 'dental'];

function recordBucket(type) {
    if (!type || type === 'quicksoap' || type === 'soap') return 'soap';
    return type;
}

function emptyUsageWindow() {
    return { total: 0, last30d: 0, last7d: 0, last24h: 0 };
}

function addRecordWindow(bucket, createdAt, now) {
    bucket.total += 1;
    const t = new Date(createdAt).getTime();
    if (Number.isNaN(t)) return;
    if (t >= now - 24 * 60 * 60 * 1000) bucket.last24h += 1;
    if (t >= now - 7 * 24 * 60 * 60 * 1000) bucket.last7d += 1;
    if (t >= now - 30 * 24 * 60 * 60 * 1000) bucket.last30d += 1;
}

async function pageCompletedReports(select, filter, onRows) {
    const pageSize = 1000;
    let from = 0;
    for (;;) {
        let query = supabase
            .from('saved_reports')
            .select(select)
            .not('report_text', 'is', null)
            .order('id', { ascending: true });
        if (filter) query = filter(query);
        const { data, error } = await query.range(from, from + pageSize - 1);
        if (error) throw error;
        const rows = data || [];
        onRows(rows);
        if (rows.length < pageSize) return;
        from += pageSize;
    }
}

async function countSavedRecordsByUser() {
    const counts = new Map();
    await pageCompletedReports('user_id', null, (rows) => {
        rows.forEach((row) => {
            if (!row.user_id) return;
            counts.set(row.user_id, (counts.get(row.user_id) || 0) + 1);
        });
    });
    return counts;
}

async function recordsForUser(userId) {
    const now = Date.now();
    const records = {};
    RECORD_TYPES.forEach((key) => { records[key] = emptyUsageWindow(); });
    if (!userId) return records;
    await pageCompletedReports('record_type, created_at', (query) => query.eq('user_id', userId), (rows) => {
        rows.forEach((row) => {
            const key = recordBucket(row.record_type);
            if (!records[key]) records[key] = emptyUsageWindow();
            addRecordWindow(records[key], row.created_at, now);
        });
    });
    return records;
}

// ================ ADMIN ENDPOINTS (Auth0 protected) ================
app.get('/admin/users', requireAdmin, async (req, res) => {
    try {
        const [usersRes, onboardingRes, usageRes, recordCounts] = await Promise.all([
            supabase.from('users').select('*').order('created_at', { ascending: false }),
            supabase.from('onboarding').select('auth0_user_id, status, current_step'),
            supabase.rpc('admin_usage_by_user'),
            countSavedRecordsByUser().catch((err) => {
                console.error('saved_reports count failed (defaulting to 0):', err.message);
                return new Map();
            }),
        ]);

        if (usersRes.error) throw usersRes.error;

        const obMap = {};
        (onboardingRes.data || []).forEach(o => { obMap[o.auth0_user_id] = o; });

        // Per-user event rollup (quicksoap/petsoap/petquery) from usage_events.
        // Non-fatal if the migration hasn't run yet — columns just come back 0.
        const usageMap = {};
        if (usageRes.error) {
            console.error('admin_usage_by_user RPC error (defaulting to 0):', usageRes.error.message);
        } else {
            (usageRes.data || []).forEach(r => { usageMap[r.auth0_user_id] = r; });
        }

        const users = (usersRes.data || []).map(u => {
            const usage = usageMap[u.auth0_user_id] || {};
            return {
                id: u.id,
                auth0_user_id: u.auth0_user_id,
                email: u.email,
                nickname: u.nickname,
                dvm_name: u.dvm_name,
                phone_number: u.phone_number || null,
                created_at: u.created_at,
                subscription_status: u.subscription_status,
                subscription_interval: u.subscription_interval,
                subscription_end_date: u.subscription_end_date,
                cancel_at_period_end: u.cancel_at_period_end,
                has_completed_onboarding: u.has_completed_onboarding,
                has_accepted_terms: u.has_accepted_terms,
                has_seen_app_tour: u.has_seen_app_tour,
                plan_label: u.plan_label,
                stripe_customer_id: u.stripe_customer_id || null,
                grace_period_end: u.grace_period_end || null,
                email_opt_out: u.email_opt_out === true,
                welcome_email_sent_at: u.welcome_email_sent_at || null,
                drip_get_started_email_sent_at: u.drip_get_started_email_sent_at || null,
                drip_discount_email_sent_at: u.drip_discount_email_sent_at || null,
                has_used_trial: u.has_used_trial === true,
                has_activated_stripe_trial: u.has_activated_stripe_trial === true,
                student_school_email: u.student_school_email || null,
                student_grad_year: u.student_grad_year || null,
                // Lifetime QuickSOAP keeps its historical counter; PetSOAP/PetQuery
                // come from usage_events (start at 0, accrue going forward).
                quicksoap_count: Math.max(u.quicksoap_count || 0, Number(usage.quicksoap || 0)),
                petsoap_count: Number(usage.petsoap || 0),
                petquery_count: Number(usage.petquery || 0),
                // Saved notes still in the database, every record type. Drafts excluded.
                record_count: recordCounts.get(u.id) || 0,
                onboarding_status: obMap[u.auth0_user_id]?.status || null,
                onboarding_step: obMap[u.auth0_user_id]?.current_step || null,
            };
        });

        res.json({ users });
    } catch (error) {
        console.error('Admin users error:', error);
        res.status(500).json({ error: error.message });
    }
});

// Time-series for signups + usage events, bucketed by day/week/month.
// Query: ?granularity=day|week|month&start=ISO&end=ISO&tz=IANA
app.get('/admin/analytics/timeseries', requireAdmin, async (req, res) => {
    try {
        const granularity = ['day', 'week', 'month'].includes(req.query.granularity)
            ? req.query.granularity : 'day';
        const tz = typeof req.query.tz === 'string' && req.query.tz ? req.query.tz : 'America/Denver';
        const end = req.query.end ? new Date(req.query.end) : new Date();
        const start = req.query.start
            ? new Date(req.query.start)
            : new Date(end.getTime() - 30 * 24 * 60 * 60 * 1000);

        const { data, error } = await supabase.rpc('admin_usage_timeseries', {
            p_granularity: granularity,
            p_start: start.toISOString(),
            p_end: end.toISOString(),
            p_tz: tz,
        });
        if (error) throw error;

        const series = (data || []).map(r => ({
            bucket: r.bucket,
            signups: Number(r.signups) || 0,
            quicksoap: Number(r.quicksoap) || 0,
            petsoap: Number(r.petsoap) || 0,
            petquery: Number(r.petquery) || 0,
        }));

        res.json({ granularity, tz, start: start.toISOString(), end: end.toISOString(), series });
    } catch (error) {
        console.error('Analytics timeseries error:', error);
        res.status(500).json({ error: error.message });
    }
});

// Per-user usage drill-down (lifetime + last 30d / 7d, split by feature).
// Query: ?sub=<auth0_user_id>
app.get('/admin/user-usage', requireAdmin, async (req, res) => {
    try {
        const sub = req.query.sub;
        if (!sub) return res.status(400).json({ error: 'Missing sub' });

        const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
        const [{ data, error }, recent, userLookup] = await Promise.all([
            supabase.rpc('admin_user_usage', { p_auth0_user_id: sub }),
            supabase.from('usage_events').select('event_type').eq('auth0_user_id', sub).gte('created_at', since24h),
            supabase.from('users').select('id').eq('auth0_user_id', sub).maybeSingle(),
        ]);
        if (error) throw error;

        const usage = {};
        ['quicksoap', 'petsoap', 'petquery'].forEach(k => {
            usage[k] = { total: 0, last30d: 0, last7d: 0, last24h: 0 };
        });
        (data || []).forEach(r => {
            if (!usage[r.event_type]) return;
            usage[r.event_type].total = Number(r.total) || 0;
            usage[r.event_type].last30d = Number(r.last_30d) || 0;
            usage[r.event_type].last7d = Number(r.last_7d) || 0;
        });
        (recent.data || []).forEach(r => {
            if (usage[r.event_type]) usage[r.event_type].last24h++;
        });

        let records = {};
        RECORD_TYPES.forEach((key) => { records[key] = emptyUsageWindow(); });
        if (userLookup.error) {
            console.error('admin user lookup failed:', userLookup.error.message);
        } else {
            try {
                records = await recordsForUser(userLookup.data?.id);
            } catch (err) {
                console.error('admin user records failed:', err.message);
            }
        }

        res.json({ sub, usage, records });
    } catch (error) {
        console.error('User usage error:', error);
        res.status(500).json({ error: error.message });
    }
});

app.get('/admin-metrics', requireAdmin, async (req, res) => {
    try {
        const { data: users, error: userError } = await supabase
            .from('users')
            .select('*');
        if (userError) throw userError;

        const now = new Date();
        const firstDayOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
        const firstDayOfLastMonth = new Date(now.getFullYear(), now.getMonth() - 1, 1);

        // Effective tier (mirrors server/usage.js getTier): free = no active plan.
        const tierOf = (u) => {
            const endDate = u.subscription_end_date ? new Date(u.subscription_end_date) : null;
            if (u.plan_label === 'student' && endDate && endDate > now) return 'student';
            const activeStatus = ['active', 'past_due'].includes(u.subscription_status);
            if (activeStatus && ['monthly', 'yearly'].includes(u.subscription_interval)) return 'paid';
            return 'free';
        };

        const totalUsers = users.length;
        const paidUsers = users.filter(u => tierOf(u) === 'paid').length;
        const studentUsers = users.filter(u => tierOf(u) === 'student').length;
        const freeUsers = users.filter(u => tierOf(u) === 'free').length;

        const newUsersThisMonth = users.filter(u => new Date(u.created_at) >= firstDayOfMonth).length;
        const newUsersLastMonth = users.filter(
            u => new Date(u.created_at) >= firstDayOfLastMonth && new Date(u.created_at) < firstDayOfMonth
        ).length;

        const subscriptionsByType = {
            monthly: users.filter(u => u.subscription_status === 'active' && u.subscription_interval === 'monthly').length,
            yearly: users.filter(u => u.subscription_status === 'active' && u.subscription_interval === 'yearly').length,
            student: studentUsers,
            free: freeUsers,
            canceling: users.filter(u => u.cancel_at_period_end === true).length,
        };

        res.json({
            totalUsers,
            paidUsers,
            studentUsers,
            freeUsers,
            newUsersThisMonth,
            newUsersLastMonth,
            growthRate: newUsersLastMonth > 0
                ? ((newUsersThisMonth - newUsersLastMonth) / newUsersLastMonth) * 100
                : 0,
            subscriptionsByType,
            lastUpdated: new Date().toISOString(),
        });
    } catch (error) {
        console.error('Admin metrics error:', error);
        res.status(500).json({ error: error.message });
    }
});

// Stripe-hosted page for the unpaid invoice of a past_due subscription. Paying it
// fires invoice.payment_succeeded, which restores the paid plan.
const pastDueInvoiceUrl = async (customerId) => {
    const subs = await stripe.subscriptions.list({ customer: customerId, status: 'past_due', limit: 1 });
    const invoiceId = subs.data[0]?.latest_invoice;
    if (!invoiceId) return null;
    const invoice = await stripe.invoices.retrieve(typeof invoiceId === 'string' ? invoiceId : invoiceId.id);
    return invoice.status === 'open' ? invoice.hosted_invoice_url : null;
};

// ================ CUSTOMER PORTAL ENDPOINT ================
// Creates a Stripe customer portal session for billing management
app.post('/create-customer-portal', async (req, res) => {
    try {
        const { user_id, flow } = req.body;

        if (!user_id) {
            return res.status(400).json({ error: 'user_id is required' });
        }

        // Get user's stripe customer id
        const { data: userData, error: userError } = await supabase
            .from('users')
            .select('stripe_customer_id')
            .eq('auth0_user_id', user_id)
            .single();

        if (userError || !userData?.stripe_customer_id) {
            return res.status(404).json({ error: 'No billing account found' });
        }

        if (flow === 'pay_past_due') {
            const payUrl = await pastDueInvoiceUrl(userData.stripe_customer_id);
            if (payUrl) return res.json({ url: payUrl });
        }

        // Create customer portal session
        const returnUrl = `${appOrigin(req)}/dashboard/profile`;
        const session = await stripe.billingPortal.sessions.create({
            customer: userData.stripe_customer_id,
            return_url: returnUrl,
            // flow=payment_method_update drops the user straight onto the "update card" form
            ...((flow === 'payment_method_update' || flow === 'pay_past_due') && {
                flow_data: {
                    type: 'payment_method_update',
                    after_completion: { type: 'redirect', redirect: { return_url: returnUrl } }
                }
            })
        });

        res.json({ url: session.url });
    } catch (error) {
        console.error('Customer portal error:', error);
        res.status(500).json({ error: error.message });
    }
});

// Add this test endpoint after your other test endpoints
app.post('/test-payment-failure/:userId', async (req, res) => {
    try {
        const { userId } = req.params;
        console.log('Testing payment failure for user:', userId);

        // Find user data
        const { data: userData, error: userError } = await supabase
            .from('users')
            .select('stripe_customer_id')
            .eq('auth0_user_id', userId)
            .single();

        if (userError || !userData?.stripe_customer_id) {
            return res.status(404).json({ error: 'No subscription found for user' });
        }

        // Simulate grace period end (7 days from now - Stripe's typical retry period)
        const gracePeriodEnd = new Date();
        gracePeriodEnd.setDate(gracePeriodEnd.getDate() + 7);

        // Update user to past_due status
        const { data: updateData, error: updateError } = await supabase
            .from('users')
            .update({
                subscription_status: 'past_due',
                grace_period_end: gracePeriodEnd.toISOString()
            })
            .eq('auth0_user_id', userId)
            .select();

        if (updateError) throw updateError;

        console.log('Payment failure test completed:', updateData[0]);
        res.json({
            success: true,
            message: 'User set to past_due status',
            gracePeriodEnd: gracePeriodEnd.toISOString(),
            userData: updateData[0]
        });
    } catch (error) {
        console.error('Test payment failure error:', error);
        res.status(500).json({ error: error.message });
    }
});

// Add test endpoint to reset user back to active
app.post('/test-payment-success/:userId', async (req, res) => {
    try {
        const { userId } = req.params;
        console.log('Testing payment success for user:', userId);

        // Find user data
        const { data: userData, error: userError } = await supabase
            .from('users')
            .select('stripe_customer_id, subscription_interval')
            .eq('auth0_user_id', userId)
            .single();

        if (userError || !userData?.stripe_customer_id) {
            return res.status(404).json({ error: 'No subscription found for user' });
        }

        // Reset to active status and clear grace period
        const { data: updateData, error: updateError } = await supabase
            .from('users')
            .update({
                subscription_status: 'active',
                grace_period_end: null,
                cancel_at_period_end: false
            })
            .eq('auth0_user_id', userId)
            .select();

        if (updateError) throw updateError;

        console.log('Payment success test completed:', updateData[0]);
        res.json({
            success: true,
            message: 'User restored to active status',
            userData: updateData[0]
        });
    } catch (error) {
        console.error('Test payment success error:', error);
        res.status(500).json({ error: error.message });
    }
});

