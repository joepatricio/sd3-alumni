import express from 'express';
import cors from 'cors';
import 'dotenv/config';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import cookieParser from 'cookie-parser';
import multer from 'multer';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import sharp from 'sharp';
import { v4 as uuidv4 } from 'uuid';
import { PrismaClient } from "@prisma-client/client";
import { PrismaBetterSqlite3 } from "@prisma/adapter-better-sqlite3";
import { parseWhere, parseSort, numericFields, sanitizeFts5Query, buildFts5ColumnQuery } from './queryParser.js';
import { rateLimit, ipKeyGenerator } from 'express-rate-limit';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..');

// ==============================================================================
// ENVIRONMENT CONFIGURATION VALIDATION
// ==============================================================================
const envErrors = [];

// DATABASE_URL
if (!process.env.DATABASE_URL || !process.env.DATABASE_URL.trim()) {
    envErrors.push("DATABASE_URL is missing or empty.");
}

// API_PORT or PORT
const rawPort = process.env.API_PORT || process.env.PORT;
if (!rawPort || !/^\d+$/.test(String(rawPort).trim())) {
    envErrors.push(`API_PORT (or PORT) must be a valid integer between 1 and 65535. Received: "${rawPort}"`);
} else {
    const portNum = parseInt(String(rawPort).trim(), 10);
    if (portNum < 1 || portNum > 65535) {
        envErrors.push(`API_PORT out of range (1-65535). Received: ${portNum}`);
    }
}

// JWT_SECRET
if (!process.env.JWT_SECRET || !process.env.JWT_SECRET.trim()) {
    envErrors.push("JWT_SECRET is missing or empty.");
}

// CLASSIFIER_INTERVAL_MINUTES (strictly an integer)
const rawClassifierInterval = process.env.CLASSIFIER_INTERVAL_MINUTES;
if (rawClassifierInterval === undefined || rawClassifierInterval === null || String(rawClassifierInterval).trim() === '') {
    envErrors.push("CLASSIFIER_INTERVAL_MINUTES is missing or empty. It must strictly be an integer.");
} else if (!/^-?\d+$/.test(String(rawClassifierInterval).trim())) {
    envErrors.push(`CLASSIFIER_INTERVAL_MINUTES must strictly be an integer. Received: "${rawClassifierInterval}"`);
}

// If interval > 0, classification is active; verify Cloudflare credentials
const parsedInterval = (rawClassifierInterval !== undefined && rawClassifierInterval !== null && /^-?\d+$/.test(String(rawClassifierInterval).trim()))
    ? parseInt(String(rawClassifierInterval).trim(), 10)
    : null;

if (parsedInterval !== null && parsedInterval > 0) {
    if (!process.env.CLOUDFLARE_ACCOUNT_ID || !process.env.CLOUDFLARE_ACCOUNT_ID.trim()) {
        envErrors.push("CLOUDFLARE_ACCOUNT_ID is required when CLASSIFIER_INTERVAL_MINUTES > 0.");
    }
    if (!process.env.CLOUDFLARE_API_TOKEN || !process.env.CLOUDFLARE_API_TOKEN.trim()) {
        envErrors.push("CLOUDFLARE_API_TOKEN is required when CLASSIFIER_INTERVAL_MINUTES > 0.");
    }
}

if (envErrors.length > 0) {
    console.error("\n=======================================================");
    console.error("FATAL: Environment configuration misconfigured!");
    for (const err of envErrors) {
        console.error(`  - ${err}`);
    }
    console.error("=======================================================\n");
    process.exit(1);
}

export const CLASSIFIER_INTERVAL_MINUTES = parsedInterval;

// Maintain PRAGMA journal_mode = DELETE; and PRAGMA busy_timeout = 10000;
// with timeout: 10000 in the adapter to allow write transactions up to 10 seconds
// to acquire the lock before throwing SQLITE_BUSY while preserving DELETE journal mode.
const adapter = new PrismaBetterSqlite3({
    url: process.env.DATABASE_URL,
    timeout: 10000,
});
const basePrisma = new PrismaClient({ adapter });

let hallOfFameFtsReadyPromise = null;

async function ensureHallOfFameFtsReady() {
    if (!hallOfFameFtsReadyPromise) {
        hallOfFameFtsReadyPromise = (async () => {
            await basePrisma.$executeRawUnsafe(`
                CREATE VIRTUAL TABLE IF NOT EXISTS HallOfFameFts USING fts5(
                    id UNINDEXED,
                    title,
                    content,
                    content='HallOfFame',
                    content_rowid='rowid'
                );
            `);
            await basePrisma.$executeRawUnsafe(`
                CREATE TRIGGER IF NOT EXISTS halloffame_fts_ai AFTER INSERT ON HallOfFame BEGIN
                    INSERT INTO HallOfFameFts(rowid, id, title, content)
                    VALUES (new.rowid, new.id, new.title, new.content);
                END;
            `);
            await basePrisma.$executeRawUnsafe(`
                CREATE TRIGGER IF NOT EXISTS halloffame_fts_ad AFTER DELETE ON HallOfFame BEGIN
                    INSERT INTO HallOfFameFts(HallOfFameFts, rowid, id, title, content)
                    VALUES ('delete', old.rowid, old.id, old.title, old.content);
                END;
            `);
            await basePrisma.$executeRawUnsafe(`
                CREATE TRIGGER IF NOT EXISTS halloffame_fts_au AFTER UPDATE OF title, content ON HallOfFame BEGIN
                    INSERT INTO HallOfFameFts(HallOfFameFts, rowid, id, title, content)
                    VALUES ('delete', old.rowid, old.id, old.title, old.content);
                    INSERT INTO HallOfFameFts(rowid, id, title, content)
                    VALUES (new.rowid, new.id, new.title, new.content);
                END;
            `);
            await basePrisma.$executeRawUnsafe(`
                INSERT INTO HallOfFameFts(HallOfFameFts) VALUES('rebuild');
            `);
            console.log("[SQLite] Initialized HallOfFameFts virtual table, sync triggers, and FTS5 index.");
        })().catch((err) => {
            hallOfFameFtsReadyPromise = null;
            throw err;
        });
    }
    return hallOfFameFtsReadyPromise;
}

(async () => {
    try {
        await basePrisma.$executeRawUnsafe('PRAGMA journal_mode = DELETE;');
        await basePrisma.$executeRawUnsafe('PRAGMA busy_timeout = 10000;');
        console.log("[SQLite] Maintained PRAGMA journal_mode = DELETE and busy_timeout = 10000 (10s lock timeout).");
        await ensureHallOfFameFtsReady();
    } catch (e) {
        console.warn("Could not set SQLite journal mode / busy_timeout / FTS5:", e.message);
    }
})();

const checkAndAwardAchievements = async (userId, stats) => {
    try {
        const achievements = await basePrisma.achievement.findMany();
        const getAch = (cat, tier) => achievements.find(a => a.achievementCategory === cat && a.achievementTier === tier);

        const award = async (ach) => {
            if (!ach) return;
            const existing = await basePrisma.userAchievement.findFirst({
                where: { userId: userId, achievementId: ach.id }
            });
            if (!existing) {
                await basePrisma.userAchievement.create({
                    data: {
                        userId: userId,
                        achievementId: ach.id,
                        achievementTier: ach.achievementTier,
                        achievedDate: new Date().toISOString()
                    }
                });
                console.log(`Awarded ${ach.achievementTitle} to ${userId}`);
            }
        };

        // The donatedAmount field is only a tally of public donations.
        // This logic still passes because there's an additional check in award() that 
        // checks if the achievement has already been awarded.
        if (stats.donatedAmount > 0) await award(getAch(2, 1));

        if (stats.eventsAttended >= 15) await award(getAch(3, 3));
        if (stats.eventsAttended >= 5) await award(getAch(3, 2));
        if (stats.eventsAttended >= 1) await award(getAch(3, 1));

        if (stats.bulletinsCreated >= 5) await award(getAch(4, 2));
        if (stats.bulletinsCreated >= 1) await award(getAch(4, 1));

        if (stats.commentsWritten >= 50) await award(getAch(5, 2));
        if (stats.commentsWritten >= 10) await award(getAch(5, 1));

        // Update achievements count in stats
        const userAchs = await basePrisma.userAchievement.count({ where: { userId: userId } });
        if (userAchs !== stats.achievements) {
            await basePrisma.userStatistic.update({
                where: { userId: userId },
                data: { achievements: userAchs }
            });
        }
    } catch (e) {
        console.error("Failed to check/award achievements:", e);
    }
};

const createNotification = async (tx, userId, message, link) => {
    try {
        let notifType = await tx.notificationType.findFirst({ where: { notificationTypeName: 'System' } });
        if (!notifType) {
            notifType = await tx.notificationType.create({ data: { notificationTypeName: 'System' } });
        }
        await tx.notification.create({
            data: {
                userId,
                notificationTypeId: notifType.id,
                notificationMessage: JSON.stringify({ text: message, link: link || null })
            }
        });
    } catch (e) {
        console.error("Failed to create notification:", e);
    }
};

export const prisma = basePrisma.$extends({
    query: {
        userStatistic: {
            async update({ args, query }) {
                const result = await query(args);
                if (result) {
                    checkAndAwardAchievements(result.userId, result).catch(console.error);
                }
                return result;
            }
        }
    }
});

const app = express();
app.set('trust proxy', 1); // Trust the reverse proxy to get the real client IP

// In production, serve the Vite frontend build (dist folder)
// Otherwise ngrok is used to tunnel traffic to localhost
const distPath = fs.existsSync(path.resolve(process.cwd(), 'dist'))
    ? path.resolve(process.cwd(), 'dist')
    : path.resolve(PROJECT_ROOT, 'dist');

if (process.env.NODE_ENV === 'production') {
    app.use(express.static(distPath));
} else if (process.env.NODE_ENV === 'development') {
    async function forwardToApp() {
        const ngrok = await import("@ngrok/ngrok");
        const PROXY_PORT = process.env.PROXY_PORT;
        const forwarder = await ngrok.forward({
            addr: `127.0.0.1:${PROXY_PORT}`,
            authtoken_from_env: true,
            domain: "kabob-chasing-zap.ngrok-free.dev",
        });
        console.log(`[ngrok] Tunnel available at: ${forwarder.url()}:${PROXY_PORT}`);
    }
    forwardToApp().catch(console.error);
}

const PORT = process.env.API_PORT;
const JWT_SECRET = process.env.JWT_SECRET;

// =======================
// SYSTEM CONFIGURATION
// =======================
// Suggested Rate Limits:
// Strict (Current): 5 auth attempts per 15 mins, 10 content creations per hr
// Moderate: 10 auth attempts per 15 mins, 30 content creations per hr
// Permissive: 20 auth attempts per 15 mins, 100 content creations per hr
const RATE_LIMIT_AUTH_WINDOW_MS = 15 * 60 * 1000;
const RATE_LIMIT_CONTENT_WINDOW_MS = 60 * 60 * 1000;
const RATE_LIMIT_AUTH_MAX = 5;
const RATE_LIMIT_CONTENT_MAX = 10;
// Set RATE_LIMIT_DISABLED=true in the environment only during load testing
const RATE_LIMIT_DISABLED = process.env.RATE_LIMIT_DISABLED === 'true';

// Maximum number of registered users on the platform. 
// Set to Infinity to disable this limit.
const MAX_TOTAL_USERS = 10000;

app.use(cors({
    origin: true,
    credentials: true,
}));
app.use(express.json({ limit: '50mb' }));
app.use(cookieParser());
// Serve static images and uploads
const imagesDir = fs.existsSync(path.resolve(process.cwd(), 'images'))
    ? path.resolve(process.cwd(), 'images')
    : path.resolve(PROJECT_ROOT, 'images');
app.use('/images', express.static(imagesDir));

// Legacy fallback: Redirect static assets requested under /uploads to /images if they exist in /images
// Bruh idk probably safe to remove
const uploadsBaseDir = fs.existsSync(path.resolve(process.cwd(), 'uploads'))
    ? path.resolve(process.cwd(), 'uploads')
    : path.resolve(PROJECT_ROOT, 'uploads');
const accomplishmentsDir = path.resolve(uploadsBaseDir, 'accomplishments');
const accomplishmentsDirLower = accomplishmentsDir.toLowerCase();
const uploadsBaseDirLower = uploadsBaseDir.toLowerCase();
const pathSepLower = path.sep.toLowerCase();

const uploadsBaseDirReal = fs.existsSync(uploadsBaseDir)
    ? fs.realpathSync.native(uploadsBaseDir)
    : path.resolve(uploadsBaseDir);

function resolveCanonicalWithNative(target) {
    const resolvedTarget = path.resolve(target);
    const trailingSegments = [];
    let cursor = resolvedTarget;

    while (!fs.existsSync(cursor)) {
        const parent = path.dirname(cursor);
        if (parent === cursor) {
            return null;
        }
        trailingSegments.unshift(path.basename(cursor));
        cursor = parent;
    }

    const realAncestor = fs.realpathSync.native(cursor);
    return trailingSegments.length > 0
        ? path.join(realAncestor, ...trailingSegments)
        : realAncestor;
}

app.use('/uploads/accomplishments', (req, res) => {
    return res.status(403).json({ error: 'Forbidden: Direct access to accomplishment attachments is not allowed' });
});

app.use('/uploads', (req, res, next) => {
    const forbidden = () => res.status(403).json({ error: 'Forbidden: Direct access to accomplishment attachments is not allowed' });

    let decodedPath = req.path || '/';
    try {
        for (let i = 0; i < 5; i++) {
            const nextDecoded = decodeURIComponent(decodedPath);
            if (nextDecoded === decodedPath) break;
            decodedPath = nextDecoded;
        }
    } catch {
        return forbidden();
    }

    if (decodedPath.includes('\0')) {
        return forbidden();
    }

    const normalizedSlashes = decodedPath.replace(/\\/g, '/');
    if (/(?:^|\/)\.\.(?:\/|$)/.test(normalizedSlashes)) {
        return forbidden();
    }

    const relPath = normalizedSlashes.replace(/^\/+/, '');
    const pathSegments = relPath.split('/').filter(Boolean);
    for (const seg of pathSegments) {
        if (seg.includes('~') || seg.includes(':') || /^accomplishments(?:[\s.;]|$)/i.test(seg)) {
            return forbidden();
        }
    }

    const targetPath = path.resolve(uploadsBaseDir, relPath);
    const targetPathLower = targetPath.toLowerCase();

    const isInsideUploads =
        targetPathLower === uploadsBaseDirLower ||
        targetPathLower.startsWith(uploadsBaseDirLower + pathSepLower);
    const isInsideAccomplishments =
        targetPathLower === accomplishmentsDirLower ||
        targetPathLower.startsWith(accomplishmentsDirLower + pathSepLower);

    if (!isInsideUploads || isInsideAccomplishments) {
        return forbidden();
    }

    let canonicalTarget;
    let currentUploadsBaseDirReal;
    let currentAccomplishmentsDirReal;
    try {
        canonicalTarget = resolveCanonicalWithNative(targetPath);
        if (!canonicalTarget) {
            return forbidden();
        }
        currentUploadsBaseDirReal = fs.existsSync(uploadsBaseDir)
            ? fs.realpathSync.native(uploadsBaseDir)
            : uploadsBaseDirReal;
        currentAccomplishmentsDirReal = fs.existsSync(accomplishmentsDir)
            ? fs.realpathSync.native(accomplishmentsDir)
            : path.join(currentUploadsBaseDirReal, 'accomplishments');
    } catch {
        return forbidden();
    }

    const canonicalTargetLower = canonicalTarget.toLowerCase();
    const currentUploadsBaseDirRealLower = currentUploadsBaseDirReal.toLowerCase();
    const currentAccomplishmentsDirRealLower = currentAccomplishmentsDirReal.toLowerCase();

    const isInsideUploadsReal =
        canonicalTargetLower === currentUploadsBaseDirRealLower ||
        canonicalTargetLower.startsWith(currentUploadsBaseDirRealLower + pathSepLower);
    const isInsideAccomplishmentsReal =
        canonicalTargetLower === currentAccomplishmentsDirRealLower ||
        canonicalTargetLower.startsWith(currentAccomplishmentsDirRealLower + pathSepLower);

    if (!isInsideUploadsReal || isInsideAccomplishmentsReal) {
        return forbidden();
    }

    const staticFilePath = path.join(imagesDir, req.path);
    if (!req.path.startsWith('/upload-') && fs.existsSync(staticFilePath)) {
        return res.redirect(`/images${req.path}`);
    }
    next();
});
app.use('/uploads', express.static(uploadsBaseDir));

const IMAGE_UPLOAD_MAX_BYTES = 15 * 1024 * 1024; // 15 MB ceiling for raw mobile/desktop photos
const IMAGE_UPLOAD_MAX_DIMENSION = 2048;
const IMAGE_UPLOAD_ALLOWED_FORMATS = new Set(['jpeg', 'png', 'webp', 'gif', 'avif', 'heif', 'tiff']);
const HEIF_FTYP_BRANDS = new Set(['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'mif1', 'msf1']);

const isHeifContainerBuffer = (buf) => {
    if (!Buffer.isBuffer(buf) || buf.length < 12) return false;
    if (buf.subarray(4, 8).toString('ascii') !== 'ftyp') return false;
    const brand = buf.subarray(8, 12).toString('ascii').toLowerCase();
    return HEIF_FTYP_BRANDS.has(brand);
};

const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
        fileSize: IMAGE_UPLOAD_MAX_BYTES,
        files: 1
    }
});

const handleImageUploadMiddleware = (req, res, next) => {
    upload.single('image')(req, res, (err) => {
        if (err) {
            if (err instanceof multer.MulterError) {
                if (err.code === 'LIMIT_FILE_SIZE') {
                    return res.status(400).json({ error: 'Image exceeds the maximum allowed size of 15 MB.' });
                }
                if (err.code === 'LIMIT_UNEXPECTED_FILE' || err.code === 'LIMIT_FILE_COUNT') {
                    return res.status(400).json({ error: 'Please upload a single image in the "image" field.' });
                }
                return res.status(400).json({ error: err.message });
            }
            return res.status(400).json({ error: err.message || 'Invalid image upload.' });
        }
        next();
    });
};

const authLimiter = rateLimit({
    windowMs: RATE_LIMIT_AUTH_WINDOW_MS,
    max: RATE_LIMIT_DISABLED ? 999999999 : RATE_LIMIT_AUTH_MAX, // Allows unlimited authentication attempts when disabled
    skip: () => RATE_LIMIT_DISABLED, // Completely bypasses limiter during test
    standardHeaders: true,
    legacyHeaders: false,
    skipSuccessfulRequests: !RATE_LIMIT_DISABLED,
    message: { error: 'Too many authentication attempts from this IP, please try again after 15 minutes' }
});

const contentLimiter = rateLimit({
    windowMs: RATE_LIMIT_CONTENT_WINDOW_MS,
    max: RATE_LIMIT_DISABLED ? 999999999 : RATE_LIMIT_CONTENT_MAX, // Allows unlimited content creation when disabled
    skip: () => RATE_LIMIT_DISABLED, // Completely bypasses limiter during test
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req) => {
        // Limit by user ID if authenticated (either from decoded token in headers or req user object)
        const authHeader = req.headers['authorization'];
        let token = authHeader && authHeader.split(' ')[1];
        if (!token || token === 'null' || token === 'undefined') {
            token = req.cookies?.token || req.cookies?.adminToken;
        }
        if (token) {
            try {
                const decoded = jwt.verify(token, process.env.JWT_SECRET);
                if (decoded && (decoded.id || decoded.userId)) {
                    return decoded.id || decoded.userId;
                }
            } catch {
                // Ignore token errors here, fallback to IP
            }
        }
        return ipKeyGenerator(req.ip ?? '');
    },
    message: { error: 'Too many content creation attempts, please try again later' }
});

app.post('/api/upload', contentLimiter, handleImageUploadMiddleware, async (req, res) => {
    if (!req.file || !req.file.buffer || req.file.buffer.length === 0) {
        return res.status(400).json({ error: 'No file uploaded' });
    }

    try {
        const metadata = await sharp(req.file.buffer, {
            animated: true,
            limitInputPixels: 100_000_000
        }).metadata();

        if (!metadata?.format || !IMAGE_UPLOAD_ALLOWED_FORMATS.has(metadata.format)) {
            return res.status(400).json({
                error: 'Unsupported image format. Please upload a JPG, PNG, WebP, or GIF image.'
            });
        }

        let ext = '.jpg';
        let outputBuffer;

        if (metadata.format === 'gif' && (metadata.pages || 1) > 1) {
            ext = '.gif';
            outputBuffer = await sharp(req.file.buffer, {
                animated: true,
                limitInputPixels: 100_000_000
            }).gif().toBuffer();
        } else {
            const pipeline = sharp(req.file.buffer, { limitInputPixels: 100_000_000 })
                .rotate()
                .resize({
                    width: IMAGE_UPLOAD_MAX_DIMENSION,
                    height: IMAGE_UPLOAD_MAX_DIMENSION,
                    fit: 'inside',
                    withoutEnlargement: true
                });

            if (metadata.format === 'png') {
                ext = '.png';
                outputBuffer = await pipeline.png({ compressionLevel: 8 }).toBuffer();
            } else if (metadata.format === 'webp') {
                ext = '.webp';
                outputBuffer = await pipeline.webp({ quality: 88 }).toBuffer();
            } else if (metadata.format === 'gif') {
                ext = '.gif';
                outputBuffer = await pipeline.gif().toBuffer();
            } else {
                ext = '.jpg';
                outputBuffer = await pipeline.jpeg({ quality: 88, mozjpeg: true }).toBuffer();
            }
        }

        fs.mkdirSync(uploadsBaseDir, { recursive: true });
        const filename = `upload-${uuidv4()}${ext}`;
        await fs.promises.writeFile(path.join(uploadsBaseDir, filename), outputBuffer);

        return res.json({ url: `/uploads/${filename}` });
    } catch (error) {
        if (isHeifContainerBuffer(req.file.buffer)) {
            return res.status(400).json({
                error: 'HEIC/HEIF image could not be decoded on the server. Please crop in Safari or upload a JPG, PNG, or WebP image.'
            });
        }
        console.error('Error processing uploaded image:', error?.message || error);
        return res.status(400).json({
            error: 'Invalid or corrupted image file. Please upload a valid JPG, PNG, WebP, or GIF image.'
        });
    }
});

// Authentication Middleware
const authenticateToken = (req, res, next) => {
    const authHeader = req.headers['authorization'];
    let token = authHeader && authHeader.split(' ')[1];
    if (!token || token === 'null' || token === 'undefined') {
        token = req.cookies?.token;
    }
    if (!token || token === 'null' || token === 'undefined') {
        return res.status(401).json({ error: 'Unauthorized: Authentication token required' });
    }

    jwt.verify(token, JWT_SECRET, (err, user) => {
        if (err || user.role === 'admin') return res.status(403).json({ error: 'Forbidden: Regular user access required' });
        req.user = user;
        next();
    });
};

const authenticateAdminToken = (req, res, next) => {
    const rawAuthHeader = typeof req.headers['authorization'] === 'string'
        ? req.headers['authorization'].trim()
        : '';
    let token;
    if (rawAuthHeader) {
        if (!/^Bearer(?:\s|$)/i.test(rawAuthHeader)) {
            return res.status(401).json({ error: 'Unauthorized: Invalid Authorization header format' });
        }
        token = rawAuthHeader.slice(6).trim();
    } else {
        token = req.cookies?.adminToken;
    }
    if (!token || token === 'null' || token === 'undefined') {
        return res.status(401).json({ error: 'Unauthorized: Admin authentication token required' });
    }

    jwt.verify(token, JWT_SECRET, (err, admin) => {
        if (err || admin.role !== 'admin') {
            return res.status(403).json({ error: 'Forbidden: Admin access required' });
        }
        req.admin = admin;
        req.user = admin;
        next();
    });
};

const getAdminId = (req) => {
    if (req.admin?.id) return req.admin.id;
    if (req.user?.role === 'admin' && req.user.id) return req.user.id;
    const authHeader = req.headers['authorization'];
    let token = authHeader && authHeader.split(' ')[1];
    if (!token || token === 'null' || token === 'undefined') {
        token = req.cookies?.adminToken;
    }
    if (token && token !== 'null' && token !== 'undefined') {
        try {
            const decoded = jwt.verify(token, JWT_SECRET);
            if (decoded?.role === 'admin' && decoded.id) {
                return decoded.id;
            }
        } catch {
            // Ignore invalid token, fallback to body
        }
    }
    return req.body?.adminId || null;
};


// =======================
// AUTH ROUTES & CUSTOM OVERRIDES
// =======================

app.post('/api/auth/check-email', authLimiter, async (req, res) => {
    try {
        const { email } = req.body;
        if (!email) return res.status(400).json({ error: 'Email is required' });

        const existingUser = await prisma.userAuth.findUnique({
            where: { email }
        });

        res.json({ exists: !!existingUser });
    } catch (error) {
        console.error("Check email failed:", error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

app.post('/api/auth/reset-password', authLimiter, async (req, res) => {
    try {
        const { email, password } = req.body;
        if (!email || !password) return res.status(400).json({ error: 'Email and password are required' });

        const userAuth = await prisma.userAuth.findUnique({
            where: { email }
        });

        if (!userAuth) {
            return res.status(404).json({ error: 'User not found' });
        }

        const passwordHash = await bcrypt.hash(password, 10);

        await prisma.userAuth.update({
            where: { email },
            data: { passwordHash }
        });

        res.json({ message: 'Password updated successfully' });
    } catch (error) {
        console.error("Reset password failed:", error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

// User limits check and registration
app.post('/api/auth/register', authLimiter, async (req, res) => {
    let { fullName, email, password, degreeProgram, batch, gender } = req.body;

    try {
        // Check user limit
        const userCount = await prisma.userAuth.count();
        if (userCount >= MAX_TOTAL_USERS) {
            return res.status(403).json({ error: 'Registrations are closed. The maximum number of users has been reached.' });
        }

        // Check if email already exists
        const existingUser = await prisma.userAuth.findUnique({
            where: { email }
        });
        if (existingUser) {
            return res.status(400).json({ error: 'Email is already registered.' });
        }

        // Look up IDs for relations
        const pendingUserStatus = await prisma.userStatus.findFirst({ where: { statusName: 'Pending' } });
        const defaultProfileStatus = await prisma.profileStatus.findFirst({ where: { statusName: 'Connections Only' } });

        let degreeId = null;
        if (degreeProgram) {
            const degree = await prisma.degree.findFirst({
                where: {
                    OR: [
                        { degreeName: { equals: degreeProgram } },
                        { degreeAbbr: { equals: degreeProgram } },
                        { degreeName: { contains: degreeProgram } },
                        { degreeAbbr: { contains: degreeProgram } }
                    ]
                }
            });
            if (degree) {
                degreeId = degree.id;
            } else {
                const firstDegree = await prisma.degree.findFirst();
                if (firstDegree) degreeId = firstDegree.id;
            }
        } else {
            const firstDegree = await prisma.degree.findFirst();
            if (firstDegree) degreeId = firstDegree.id;
        }

        if (!pendingUserStatus || !defaultProfileStatus) {
            return res.status(500).json({ error: 'Internal configuration error (missing statuses)' });
        }

        // Hash password before opening SQLite write transaction
        const passwordHash = await bcrypt.hash(password, 10);
        const userId = uuidv4();

        // Gender
        if (!gender) {
            gender = null;
        }

        // Transaction to ensure atomic success with nested writes
        await prisma.$transaction(async (tx) => {
            const newUser = await tx.user.create({
                data: {
                    id: userId,
                    profileStatusId: defaultProfileStatus.id,
                    userStatusId: pendingUserStatus.id,
                    auth: {
                        create: {
                            email,
                            passwordHash,
                        }
                    },
                    profile: {
                        create: {
                            userName: fullName,
                            email,
                            degreeId: degreeId,
                            batch: parseInt(batch, 10) || null,
                            profileImage: "/images/engineer.png",
                            gender: gender
                        }
                    },
                    statistics: {
                        create: {}
                    },
                    records: {
                        create: {
                            userStatusId: pendingUserStatus.id,
                            description: "User registered",
                            adminId: null
                        }
                    }
                },
                include: {
                    records: true
                }
            });

            const record = newUser.records[0];

            // Link Record back to User
            await tx.user.update({
                where: { id: userId },
                data: { currentRecordId: record.id }
            });
        });

        // Trigger immediate background auto-approval for newly registered user if enabled
        if (CLASSIFIER_INTERVAL_MINUTES > 0) {
            setImmediate(() => {
                autoApprovePendingUsers().catch(err => console.error("Immediate auto-approval failed:", err));
            });
        }

        res.status(201).json({ message: 'User registered successfully' });
    } catch (error) {
        console.error("Registration failed:", error);
        res.status(500).json({ error: 'Internal server error during registration' });
    }
});

// Custom Auth Login
app.post('/api/auth/login', authLimiter, async (req, res) => {
    const { email, password, rememberMe } = req.body;
    try {
        const userAuth = await prisma.userAuth.findFirst({
            where: { email },
            include: {
                user: {
                    include: {
                        profile: true,
                        userStatus: true
                    }
                }
            }
        });

        if (!userAuth) {
            return res.status(401).json({ error: 'Invalid email or password' });
        }

        const isValid = await bcrypt.compare(password, userAuth.passwordHash);

        if (!isValid) {
            return res.status(401).json({ error: 'Invalid email or password' });
        }

        if (userAuth.user?.userStatus?.statusName === 'Banned') {
            return res.status(403).json({ error: 'Your account has been banned' });
        }

        if (userAuth.user?.userStatus?.statusName === 'Pending') {
            return res.status(403).json({ error: 'Your account is pending admin approval' });
        }

        await prisma.userAuth.update({
            where: { userId: userAuth.userId },
            data: { lastLogin: new Date() }
        });

        // X-Year Club Check
        const userStats = await prisma.userStatistic.findFirst({ where: { userId: userAuth.userId } });
        if (userStats && userStats.dateRegistered) {
            const dateRegistered = new Date(userStats.dateRegistered);
            const now = new Date();
            const diffYears = (now - dateRegistered) / (1000 * 60 * 60 * 24 * 365.25);

            const achievements = await prisma.achievement.findMany();
            const getAch = (cat, tier) => achievements.find(a => a.achievementCategory === cat && a.achievementTier === tier);

            const award = async (ach) => {
                if (!ach) return;
                const existing = await prisma.userAchievement.findFirst({
                    where: { userId: userAuth.userId, achievementId: ach.id }
                });
                if (!existing) {
                    await prisma.userAchievement.create({
                        data: {
                            userId: userAuth.userId,
                            achievementId: ach.id,
                            achievementTier: ach.achievementTier,
                            achievedDate: new Date().toISOString()
                        }
                    });
                }
            };

            if (diffYears >= 10) await award(getAch(1, 3));
            if (diffYears >= 3) await award(getAch(1, 2));
            if (diffYears >= 1) await award(getAch(1, 1));
        }

        const token = jwt.sign(
            { id: userAuth.user.id, email: userAuth.email },
            JWT_SECRET,
            { expiresIn: rememberMe ? '30d' : '24h' }
        );

        const cookieOptions = {
            httpOnly: true,
            sameSite: 'lax',
            secure: process.env.NODE_ENV === 'production',
            path: '/',
            ...(rememberMe ? { maxAge: 30 * 24 * 60 * 60 * 1000 } : {})
        };

        res.cookie('token', token, cookieOptions);

        res.json({
            token,
            user: {
                id: userAuth.user.id,
                email: userAuth.email,
                profileId: userAuth.user.profile?.userId,
                name: userAuth.user.profile?.userName,
            }
        });
    } catch (error) {
        console.error(error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

// Custom Admin Login
app.post('/api/auth/admin/login', authLimiter, async (req, res) => {
    const { username, password } = req.body;
    try {
        const admin = await prisma.admin.findUnique({
            where: { username }
        });

        if (!admin) {
            return res.status(401).json({ error: 'Invalid admin credentials' });
        }

        const isValid = await bcrypt.compare(password, admin.passwordHash);

        if (!isValid) {
            return res.status(401).json({ error: 'Invalid admin credentials' });
        }

        await prisma.admin.update({
            where: { id: admin.id },
            data: { lastLogin: new Date() }
        });

        const token = jwt.sign(
            { id: admin.id, role: 'admin', username: admin.username },
            JWT_SECRET,
            { expiresIn: '24h' }
        );

        res.cookie('adminToken', token, {
            httpOnly: true,
            sameSite: 'lax',
            secure: process.env.NODE_ENV === 'production',
            path: '/',
        });

        res.json({ token, admin: { id: admin.id, username: admin.username } });
    } catch (error) {
        console.error(error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

// Admin Logout
app.post('/api/auth/admin/logout', (req, res) => {
    res.clearCookie('adminToken', { path: '/' });
    res.json({ message: 'Admin logged out successfully' });
});

// User Logout
app.post('/api/auth/logout', (req, res) => {
    res.clearCookie('token', { path: '/' });
    res.json({ message: 'User logged out successfully' });
});

// Admin Session Validation
app.get('/api/auth/admin/me', authenticateAdminToken, (req, res) => {
    res.json({
        admin: {
            id: req.admin.id,
            username: req.admin.username
        }
    });
});

// Get current user profile for auth validation
app.get('/api/auth/me', authenticateToken, async (req, res) => {
    try {
        const user = await prisma.user.findUnique({
            where: { id: req.user.id },
            include: {
                profile: true,
                userStatus: true,
                profileStatus: true
            }
        });

        if (!user) {
            return res.status(404).json({ error: 'User not found' });
        }

        if (user.userStatus?.statusName === 'Banned' || user.userStatus?.statusName === 'Pending') {
            return res.status(403).json({ error: 'Account is not active' });
        }

        res.json({
            id: user.id,
            email: req.user.email,
            profileId: user.profile?.userId,
            name: user.profile?.userName,
            userStatus: user.userStatus,
            profileStatus: user.profileStatus,
            profile: user.profile
        });
    } catch (error) {
        console.error("Error fetching current user:", error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

// Custom Connection Acceptance/Action Route
app.post('/api/connections/action', authenticateToken, async (req, res) => {
    const { action, currentUserId, profileId } = req.body;
    try {
        const c1 = await prisma.userConnection.findFirst({
            where: { userId: currentUserId, friendId: profileId }
        });

        const connStatuses = await prisma.connectionStatus.findMany();
        const reverseLookup = (name) => connStatuses.find(s => s.connectionName === name)?.id;

        const acceptedCode = reverseLookup('Accepted');
        const requestingCode = reverseLookup('Requesting');
        const requestedCode = reverseLookup('Requested');
        const blockingCode = reverseLookup('Blocking');
        const blockedCode = reverseLookup('Blocked');

        const wasAccepted = c1?.connectionStatusId === acceptedCode;
        let newCount = undefined;

        if (action === 'add') {
            await prisma.$transaction(async (tx) => {
                const txc1 = await tx.userConnection.findFirst({ where: { userId: currentUserId, friendId: profileId } });
                const txc2 = await tx.userConnection.findFirst({ where: { userId: profileId, friendId: currentUserId } });
                if (txc1 || txc2) return; // Prevent duplicate

                await tx.userConnection.create({ data: { userId: currentUserId, friendId: profileId, connectionStatusId: requestingCode } });
                await tx.userConnection.create({ data: { userId: profileId, friendId: currentUserId, connectionStatusId: requestedCode } });
            });
            return res.json({ newStatusName: 'Requesting', statsUpdated: false });
        }
        else if (action === 'accept') {
            await prisma.$transaction(async (tx) => {
                const txc1 = await tx.userConnection.findFirst({ where: { userId: currentUserId, friendId: profileId } });
                const txc2 = await tx.userConnection.findFirst({ where: { userId: profileId, friendId: currentUserId } });

                if (!txc1 || !txc2) return;
                if (txc1.connectionStatusId === acceptedCode) return; // Already accepted

                // Use updateMany for atomic check-and-update to prevent race conditions
                const update1 = await tx.userConnection.updateMany({
                    where: { id: txc1.id, connectionStatusId: { not: acceptedCode } },
                    data: { connectionStatusId: acceptedCode }
                });
                const update2 = await tx.userConnection.updateMany({
                    where: { id: txc2.id, connectionStatusId: { not: acceptedCode } },
                    data: { connectionStatusId: acceptedCode }
                });

                // If no records were updated, another request already processed this
                if (update1.count === 0 && update2.count === 0) return;

                const s1 = await tx.userStatistic.findFirst({ where: { userId: currentUserId } });
                const s2 = await tx.userStatistic.findFirst({ where: { userId: profileId } });

                if (s1) {
                    newCount = (s1.userConnections || 0) + 1;
                    await tx.userStatistic.update({ where: { userId: currentUserId }, data: { userConnections: newCount } });
                }
                if (s2) {
                    await tx.userStatistic.update({ where: { userId: profileId }, data: { userConnections: (s2.userConnections || 0) + 1 } });
                }
            });
            return res.json({ newStatusName: 'Accepted', statsUpdated: true, newConnectionsCount: newCount });
        }
        else if (action === 'reject' || action === 'remove' || action === 'unblock') {
            await prisma.$transaction(async (tx) => {
                const txc1 = await tx.userConnection.findFirst({ where: { userId: currentUserId, friendId: profileId } });
                const txc2 = await tx.userConnection.findFirst({ where: { userId: profileId, friendId: currentUserId } });

                if (!txc1 && !txc2) return;

                let deleted1 = 0;
                let deleted2 = 0;
                if (txc1) {
                    const res = await tx.userConnection.deleteMany({ where: { id: txc1.id } });
                    deleted1 = res.count;
                }
                if (txc2) {
                    const res = await tx.userConnection.deleteMany({ where: { id: txc2.id } });
                    deleted2 = res.count;
                }

                if (deleted1 === 0 && deleted2 === 0) return;

                const txcWasAccepted = txc1?.connectionStatusId === acceptedCode;
                if (action === 'remove' && txcWasAccepted) {
                    const s1 = await tx.userStatistic.findFirst({ where: { userId: currentUserId } });
                    const s2 = await tx.userStatistic.findFirst({ where: { userId: profileId } });

                    if (s1 && s1.userConnections > 0) {
                        newCount = s1.userConnections - 1;
                        await tx.userStatistic.update({ where: { userId: currentUserId }, data: { userConnections: newCount } });
                    }
                    if (s2 && s2.userConnections > 0) {
                        await tx.userStatistic.update({ where: { userId: profileId }, data: { userConnections: s2.userConnections - 1 } });
                    }
                }
            });
            return res.json({ newStatusName: null, statsUpdated: action === 'remove' && wasAccepted, newConnectionsCount: newCount });
        }
        else if (action === 'block') {
            await prisma.$transaction(async (tx) => {
                const txc1 = await tx.userConnection.findFirst({ where: { userId: currentUserId, friendId: profileId } });
                const txc2 = await tx.userConnection.findFirst({ where: { userId: profileId, friendId: currentUserId } });

                if (txc1?.connectionStatusId === blockingCode) return; // Already blocking

                if (txc1) await tx.userConnection.update({ where: { id: txc1.id }, data: { connectionStatusId: blockingCode } });
                else await tx.userConnection.create({ data: { userId: currentUserId, friendId: profileId, connectionStatusId: blockingCode } });

                if (txc2) await tx.userConnection.update({ where: { id: txc2.id }, data: { connectionStatusId: blockedCode } });
                else await tx.userConnection.create({ data: { userId: profileId, friendId: currentUserId, connectionStatusId: blockedCode } });

                const txcWasAccepted = txc1?.connectionStatusId === acceptedCode;
                if (txcWasAccepted) {
                    const s1 = await tx.userStatistic.findFirst({ where: { userId: currentUserId } });
                    const s2 = await tx.userStatistic.findFirst({ where: { userId: profileId } });

                    if (s1 && s1.userConnections > 0) {
                        newCount = s1.userConnections - 1;
                        await tx.userStatistic.update({ where: { userId: currentUserId }, data: { userConnections: newCount } });
                    }
                    if (s2 && s2.userConnections > 0) {
                        await tx.userStatistic.update({ where: { userId: profileId }, data: { userConnections: s2.userConnections - 1 } });
                    }
                }
            });
            return res.json({ newStatusName: 'Blocking', statsUpdated: wasAccepted, newConnectionsCount: newCount });
        }

        res.status(400).json({ error: 'Invalid action' });
    } catch (error) {
        console.error(error);
        res.status(500).json({ error: 'Connection action failed' });
    }
});


// Custom Event Conclude Logic
const concludeEvent = async (eventId) => {
    try {
        const eventStatuses = await prisma.eventStatus.findMany();
        const concludedStatus = eventStatuses.find(s => s.statusName === 'Concluded');
        if (!concludedStatus) return;

        const event = await prisma.event.findUnique({
            where: { id: eventId },
            include: { rsvps: true }
        });

        if (!event || event.eventStatusId === concludedStatus.id) return;

        await prisma.$transaction(async (tx) => {
            await tx.event.update({
                where: { id: eventId },
                data: { eventStatusId: concludedStatus.id }
            });

            await tx.userRsvp.updateMany({
                where: {
                    eventId: eventId,
                    isAttending: true
                },
                data: {
                    isValid: true
                }
            });

            const validRsvps = await tx.userRsvp.findMany({
                where: {
                    eventId: eventId,
                    isValid: true
                }
            });

            for (const rsvp of validRsvps) {
                const stat = await tx.userStatistic.findFirst({ where: { userId: rsvp.userId } });
                if (stat) {
                    await tx.userStatistic.update({
                        where: { userId: rsvp.userId },
                        data: { eventsAttended: (stat.eventsAttended || 0) + 1 }
                    });
                }
            }

            const link = `/events/${eventId}`;
            await createNotification(tx, event.authorId, `Your event "${event.title}" status changed to Concluded.`, link);
            for (const rsvp of validRsvps) {
                if (rsvp.userId !== event.authorId) {
                    await createNotification(tx, rsvp.userId, `An event you RSVP'd to ("${event.title}") changed status to Concluded.`, link);
                }
            }
        });
        invalidateFeedCache('event');
        console.log(`Event ${eventId} concluded.`);
    } catch (err) {
        console.error(`Failed to conclude event ${eventId}:`, err);
    }
};

app.post('/api/events/:id/conclude', authenticateToken, async (req, res) => {
    try {
        const { id } = req.params;
        await concludeEvent(id);
        res.json({ message: 'Event concluded successfully.' });
    } catch (error) {
        console.error("Error in concluding event: " + error);
        res.status(500).json({ error: 'Failed to conclude event' });
    }
});

// =======================
// ACCOMPLISHMENTS ROUTES (AUTHENTICATED ALUMNI & PRIVATE ATTACHMENTS)
// =======================

const ACCOMPLISHMENT_ALLOWED_MIME_EXT = {
    'application/pdf': ['.pdf'],
    'image/jpeg': ['.jpg', '.jpeg'],
    'image/png': ['.png'],
    'image/webp': ['.webp']
};

const hasValidAccomplishmentMagicBytes = (filePath, mimeType) => {
    const mime = String(mimeType || '').toLowerCase();
    let fd;
    try {
        fd = fs.openSync(filePath, 'r');
        const buf = Buffer.alloc(12);
        const bytesRead = fs.readSync(fd, buf, 0, 12, 0);
        if (mime === 'application/pdf') {
            return bytesRead >= 5 && buf.subarray(0, 5).toString('ascii') === '%PDF-';
        }
        if (mime === 'image/jpeg') {
            return bytesRead >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
        }
        if (mime === 'image/png') {
            return (
                bytesRead >= 8 &&
                buf[0] === 0x89 &&
                buf[1] === 0x50 &&
                buf[2] === 0x4e &&
                buf[3] === 0x47 &&
                buf[4] === 0x0d &&
                buf[5] === 0x0a &&
                buf[6] === 0x1a &&
                buf[7] === 0x0a
            );
        }
        if (mime === 'image/webp') {
            return (
                bytesRead >= 12 &&
                buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
                buf.subarray(8, 12).toString('ascii') === 'WEBP'
            );
        }
        return false;
    } catch {
        return false;
    } finally {
        if (fd !== undefined) {
            try {
                fs.closeSync(fd);
            } catch {
                // ignore close error
            }
        }
    }
};

const ACCOMPLISHMENT_RESTRICTED_STATUSES = new Set(['Suspended', 'Banned', 'Pending', 'Deactivated']);
const ACCOMPLISHMENT_PUBLICATION_CONSENTS = new Set(['full_name', 'general_terms', 'internal_only']);
const ACCOMPLISHMENT_EDITABLE_STATUSES = new Set(['Review', 'Dubious']);
const REJECTED_ACCOMPLISHMENT_ARCHIVE_DAYS = 30;

async function archiveExpiredRejectedAccomplishments() {
    try {
        const statuses = await prisma.accomplishmentStatus.findMany({
            where: { statusName: { in: ['Rejected', 'Archived'] } }
        });
        const rejectedStatus = statuses.find(s => s.statusName === 'Rejected');
        const archivedStatus = statuses.find(s => s.statusName === 'Archived');
        if (!rejectedStatus || !archivedStatus) return 0;

        const cutoff = new Date(Date.now() - REJECTED_ACCOMPLISHMENT_ARCHIVE_DAYS * 24 * 60 * 60 * 1000);
        const result = await prisma.accomplishment.updateMany({
            where: {
                accomplishmentStatusId: rejectedStatus.id,
                OR: [
                    { reviewDate: { lt: cutoff } },
                    { reviewDate: null, submittedAt: { lt: cutoff } }
                ]
            },
            data: {
                accomplishmentStatusId: archivedStatus.id
            }
        });
        if (result.count > 0) {
            adminDashboardStatsCache = null;
            console.log(`[Cleanup] Auto-archived ${result.count} rejected accomplishment(s) older than ${REJECTED_ACCOMPLISHMENT_ARCHIVE_DAYS} days.`);
        }
        return result.count;
    } catch (err) {
        console.error('[Cleanup] Failed to auto-archive expired rejected accomplishments:', err);
        return 0;
    }
}

const cleanupUploadedFiles = (files) => {
    if (!files) return;
    const fileList = Array.isArray(files)
        ? files
        : Object.values(files).flat();
    for (const file of fileList) {
        if (file?.path) {
            try {
                if (fs.existsSync(file.path)) {
                    fs.unlinkSync(file.path);
                }
            } catch (unlinkErr) {
                console.warn('Failed to cleanup uploaded accomplishment file:', file.path, unlinkErr.message);
            }
        }
    }
};

const accomplishmentStorage = multer.diskStorage({
    destination: (req, file, cb) => {
        try {
            if (!req.user?.id) {
                return cb(new Error('Unauthorized'));
            }
            const userDir = path.resolve(uploadsBaseDir, 'accomplishments', req.user.id);
            fs.mkdirSync(userDir, { recursive: true });
            cb(null, userDir);
        } catch (err) {
            cb(err);
        }
    },
    filename: (req, file, cb) => {
        const mime = String(file.mimetype || '').toLowerCase();
        const ext = path.extname(String(file.originalname || '')).toLowerCase();
        const allowedExts = ACCOMPLISHMENT_ALLOWED_MIME_EXT[mime] || [];
        const safeExt = allowedExts.includes(ext) ? ext : (allowedExts[0] || '');
        cb(null, `${uuidv4()}${safeExt}`);
    }
});

const accomplishmentUpload = multer({
    storage: accomplishmentStorage,
    limits: { fileSize: 10 * 1024 * 1024, files: 5 },
    fileFilter: (req, file, cb) => {
        const mime = String(file.mimetype || '').toLowerCase();
        const ext = path.extname(String(file.originalname || '')).toLowerCase();
        const allowedExts = ACCOMPLISHMENT_ALLOWED_MIME_EXT[mime];
        if (!allowedExts || !allowedExts.includes(ext)) {
            return cb(new Error('Invalid file type. Only PDF, JPG, PNG, and WEBP files with matching extensions are allowed.'));
        }
        cb(null, true);
    }
});

const accomplishmentUploadFields = Array.from({ length: 5 }, (_, i) => ({
    name: `attachment_${i}`,
    maxCount: 1
}));

const requireActiveAccomplishmentUser = async (req, res, next) => {
    try {
        const user = await prisma.user.findUnique({
            where: { id: req.user.id },
            include: { userStatus: true, profile: true }
        });
        if (!user) {
            return res.status(404).json({ error: 'User not found' });
        }
        const statusName = user.userStatus?.statusName;
        if (statusName && ACCOMPLISHMENT_RESTRICTED_STATUSES.has(statusName)) {
            return res.status(403).json({ error: `Accounts with status "${statusName}" cannot submit accomplishments` });
        }
        req.accomplishmentUser = user;
        next();
    } catch (error) {
        console.error('Error verifying user status for accomplishments:', error);
        res.status(500).json({ error: 'Failed to verify user account status' });
    }
};

const handleAccomplishmentUpload = (req, res, next) => {
    accomplishmentUpload.fields(accomplishmentUploadFields)(req, res, (err) => {
        if (err) {
            cleanupUploadedFiles(req.files);
            if (err instanceof multer.MulterError) {
                if (err.code === 'LIMIT_FILE_SIZE') {
                    return res.status(400).json({ error: 'Attachment exceeds the maximum allowed size of 10 MB' });
                }
                if (err.code === 'LIMIT_FILE_COUNT') {
                    return res.status(400).json({ error: 'Maximum of 5 attachments allowed per submission' });
                }
                if (err.code === 'LIMIT_UNEXPECTED_FILE') {
                    return res.status(400).json({ error: 'Invalid attachment field or more than one attachment provided for an entry' });
                }
                return res.status(400).json({ error: err.message });
            }
            return res.status(400).json({ error: err.message || 'Invalid file upload' });
        }
        next();
    });
};

app.post(
    '/api/accomplishments',
    authenticateToken,
    contentLimiter,
    requireActiveAccomplishmentUser,
    handleAccomplishmentUpload,
    async (req, res) => {
        try {
            const userId = req.user.id;
            const userDir = path.resolve(uploadsBaseDir, 'accomplishments', userId);
            fs.mkdirSync(userDir, { recursive: true });

            let entries = req.body?.entries;
            if (typeof entries === 'string') {
                try {
                    entries = JSON.parse(entries);
                } catch {
                    cleanupUploadedFiles(req.files);
                    return res.status(400).json({ error: 'Invalid entries JSON payload' });
                }
            }

            if (!Array.isArray(entries) || entries.length < 1 || entries.length > 5) {
                cleanupUploadedFiles(req.files);
                return res.status(400).json({ error: 'You must submit between 1 and 5 accomplishments at once' });
            }

            for (let i = entries.length; i < 5; i++) {
                if (req.files?.[`attachment_${i}`]?.length > 0) {
                    cleanupUploadedFiles(req.files);
                    return res.status(400).json({ error: `Unexpected attachment at slot attachment_${i}` });
                }
            }

            // Validate magic bytes of all uploaded files to block spoofed Content-Type/extension payloads
            for (const uploadedFile of Object.values(req.files || {}).flat()) {
                if (uploadedFile?.path && !hasValidAccomplishmentMagicBytes(uploadedFile.path, uploadedFile.mimetype)) {
                    cleanupUploadedFiles(req.files);
                    return res.status(400).json({
                        error: 'Invalid file content: file signature does not match the declared file type (PDF, JPG, PNG, or WEBP).'
                    });
                }
            }

            const publicationConsent = String(req.body?.publicationConsent || '').trim();
            if (!ACCOMPLISHMENT_PUBLICATION_CONSENTS.has(publicationConsent)) {
                cleanupUploadedFiles(req.files);
                return res.status(400).json({ error: 'Valid publicationConsent (full_name, general_terms, or internal_only) is required' });
            }

            const educationStatus = String(req.body?.educationStatus || '').trim();
            if (!educationStatus) {
                cleanupUploadedFiles(req.files);
                return res.status(400).json({ error: 'Current education status is required' });
            }

            const rawEducationOther = typeof req.body?.educationStatusOther === 'string'
                ? req.body.educationStatusOther.trim()
                : '';
            const requiresOtherDetail =
                educationStatus === '5' ||
                educationStatus.toLowerCase().startsWith('5.') ||
                educationStatus.toLowerCase().includes('other');
            if (requiresOtherDetail && !rawEducationOther) {
                cleanupUploadedFiles(req.files);
                return res.status(400).json({ error: 'Please specify your education status when selecting Others' });
            }

            const contactPhone = typeof req.body?.contactPhone === 'string' && req.body.contactPhone.trim()
                ? req.body.contactPhone.trim()
                : null;
            const updateProfilePhone =
                req.body?.updateProfilePhone === true || req.body?.updateProfilePhone === 'true';

            const [categories, reviewStatus] = await Promise.all([
                prisma.accomplishmentCategory.findMany(),
                prisma.accomplishmentStatus.findFirst({ where: { statusName: 'Review' } })
            ]);

            if (!reviewStatus) {
                cleanupUploadedFiles(req.files);
                return res.status(500).json({ error: 'Accomplishment Review status is not configured in the database' });
            }

            const categoryById = new Map(categories.map(c => [c.id, c]));
            const categoryByName = new Map(categories.map(c => [c.categoryName.toLowerCase(), c]));

            const preparedEntries = [];
            for (let i = 0; i < entries.length; i++) {
                const entry = entries[i] || {};
                const title = typeof entry.title === 'string' ? entry.title.trim() : '';
                if (!title) {
                    cleanupUploadedFiles(req.files);
                    return res.status(400).json({ error: `Accomplishment #${i + 1} title is required` });
                }

                const matchedCategory =
                    (entry.accomplishmentCategoryId && categoryById.get(String(entry.accomplishmentCategoryId))) ||
                    (typeof entry.category === 'string' && categoryByName.get(entry.category.trim().toLowerCase())) ||
                    null;

                if (!matchedCategory) {
                    cleanupUploadedFiles(req.files);
                    return res.status(400).json({ error: `Accomplishment #${i + 1} has an invalid category` });
                }

                const details = typeof entry.details === 'string' && entry.details.trim()
                    ? entry.details.trim()
                    : null;

                const isBoardCategory = matchedCategory.categoryName === 'Board / Licensure Exam';
                const isBoardExam = isBoardCategory || entry.isBoardExam === true || entry.isBoardExam === 'true';

                let examName = null;
                let examYear = null;
                let boardRank = null;
                let boardRating = null;

                if (isBoardExam) {
                    examName = typeof entry.examName === 'string' ? entry.examName.trim() : '';
                    if (!examName) {
                        cleanupUploadedFiles(req.files);
                        return res.status(400).json({ error: `Accomplishment #${i + 1} examName is required for Board / Licensure Exam entries` });
                    }

                    if (entry.examYear !== undefined && entry.examYear !== null && String(entry.examYear).trim() !== '') {
                        const parsedYear = Number(entry.examYear);
                        if (!Number.isInteger(parsedYear) || parsedYear < 1950 || parsedYear > 2100) {
                            cleanupUploadedFiles(req.files);
                            return res.status(400).json({ error: `Accomplishment #${i + 1} examYear must be a valid integer year (1950-2100)` });
                        }
                        examYear = parsedYear;
                    }

                    if (entry.boardRank !== undefined && entry.boardRank !== null && String(entry.boardRank).trim() !== '') {
                        const parsedRank = Number(entry.boardRank);
                        if (!Number.isInteger(parsedRank) || parsedRank < 1) {
                            cleanupUploadedFiles(req.files);
                            return res.status(400).json({ error: `Accomplishment #${i + 1} boardRank must be a positive integer` });
                        }
                        boardRank = parsedRank;
                    }

                    if (entry.boardRating !== undefined && entry.boardRating !== null && String(entry.boardRating).trim() !== '') {
                        const parsedRating = Number(entry.boardRating);
                        if (!Number.isFinite(parsedRating) || parsedRating < 0 || parsedRating > 100) {
                            cleanupUploadedFiles(req.files);
                            return res.status(400).json({ error: `Accomplishment #${i + 1} boardRating must be a number between 0 and 100` });
                        }
                        boardRating = parsedRating;
                    }
                }

                const uploadedFile = req.files?.[`attachment_${i}`]?.[0] || null;
                preparedEntries.push({
                    userId,
                    accomplishmentStatusId: reviewStatus.id,
                    accomplishmentCategoryId: matchedCategory.id,
                    title,
                    details,
                    contactPhone,
                    educationStatus,
                    educationStatusOther: rawEducationOther || null,
                    publicationConsent,
                    isBoardExam,
                    examName,
                    examYear,
                    boardRank,
                    boardRating,
                    attachmentPath: uploadedFile ? `uploads/accomplishments/${userId}/${uploadedFile.filename}` : null,
                    attachmentOriginalName: uploadedFile ? uploadedFile.originalname : null,
                    attachmentMimeType: uploadedFile ? uploadedFile.mimetype : null,
                    attachmentSize: uploadedFile ? uploadedFile.size : null
                });
            }

            const submissionBatchId = uuidv4();
            const createdAccomplishments = await prisma.$transaction(async (tx) => {
                const created = [];
                for (const item of preparedEntries) {
                    const row = await tx.accomplishment.create({
                        data: {
                            ...item,
                            submissionBatchId
                        },
                        include: {
                            status: true,
                            category: true,
                            admin: { select: { id: true, username: true } }
                        }
                    });
                    created.push(row);
                }

                if (updateProfilePhone && contactPhone) {
                    await tx.profile.updateMany({
                        where: { userId },
                        data: { phone: contactPhone }
                    });
                }

                const notifText = created.length === 1
                    ? `Your accomplishment "${created[0].title}" has been submitted and is currently under review.`
                    : `Your ${created.length} accomplishments have been submitted and are currently under review.`;
                await createNotification(tx, userId, notifText, '/accomplishments');

                return created;
            });

            adminDashboardStatsCache = null;

            return res.status(201).json({
                submissionBatchId,
                accomplishments: createdAccomplishments
            });
        } catch (error) {
            cleanupUploadedFiles(req.files);
            console.error('Error submitting accomplishments:', error);
            return res.status(500).json({ error: 'Failed to submit accomplishments' });
        }
    }
);

const handleAccomplishmentEditUpload = (req, res, next) => {
    if (!req.is('multipart/form-data')) {
        return next();
    }
    accomplishmentUpload.fields([
        { name: 'attachment', maxCount: 1 },
        { name: 'attachment_0', maxCount: 1 }
    ])(req, res, (err) => {
        if (err) {
            cleanupUploadedFiles(req.files);
            if (err instanceof multer.MulterError) {
                if (err.code === 'LIMIT_FILE_SIZE') {
                    return res.status(400).json({ error: 'Attachment exceeds the maximum allowed size of 10 MB' });
                }
                if (err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_UNEXPECTED_FILE') {
                    return res.status(400).json({ error: 'Invalid attachment field or more than one attachment provided' });
                }
                return res.status(400).json({ error: err.message });
            }
            return res.status(400).json({ error: err.message || 'Invalid file upload' });
        }
        next();
    });
};

const unlinkAccomplishmentAttachment = (userId, attachmentPath) => {
    if (!attachmentPath) return;
    const userDir = path.resolve(uploadsBaseDir, 'accomplishments', userId);
    const normalizedRel = String(attachmentPath).replace(/^[/\\]+/, '');
    const resolvedPath = path.resolve(
        normalizedRel.startsWith('uploads') ? path.dirname(uploadsBaseDir) : uploadsBaseDir,
        normalizedRel
    );
    if (resolvedPath.startsWith(userDir + path.sep) && fs.existsSync(resolvedPath)) {
        try {
            fs.unlinkSync(resolvedPath);
        } catch (unlinkErr) {
            console.warn('Failed to unlink accomplishment attachment:', resolvedPath, unlinkErr.message);
        }
    }
};

app.get('/api/accomplishments/me', authenticateToken, async (req, res) => {
    try {
        await archiveExpiredRejectedAccomplishments();
        const accomplishments = await prisma.accomplishment.findMany({
            where: {
                userId: req.user.id,
                status: { statusName: { not: 'Archived' } }
            },
            orderBy: { submittedAt: 'desc' },
            include: {
                status: true,
                category: true,
                admin: { select: { id: true, username: true } }
            }
        });
        return res.json(accomplishments);
    } catch (error) {
        console.error('Error fetching user accomplishments:', error);
        return res.status(500).json({ error: 'Failed to fetch accomplishments' });
    }
});

app.get('/api/accomplishments/:id', authenticateToken, async (req, res) => {
    try {
        await archiveExpiredRejectedAccomplishments();
        const existing = await prisma.accomplishment.findUnique({
            where: { id: req.params.id },
            include: {
                status: true,
                category: true,
                admin: { select: { id: true, username: true } }
            }
        });
        if (!existing) {
            return res.status(404).json({ error: 'Accomplishment not found' });
        }
        if (existing.userId !== req.user.id) {
            return res.status(403).json({ error: 'Forbidden: You may only view your own accomplishments' });
        }
        return res.json(existing);
    } catch (error) {
        console.error('Error fetching accomplishment:', error);
        return res.status(500).json({ error: 'Failed to fetch accomplishment' });
    }
});

app.patch('/api/accomplishments/:id', authenticateToken, handleAccomplishmentEditUpload, async (req, res) => {
    try {
        await archiveExpiredRejectedAccomplishments();
        const userRecord = await prisma.user.findUnique({
            where: { id: req.user.id },
            include: { userStatus: true }
        });
        const statusName = userRecord?.userStatus?.statusName || '';
        if (ACCOMPLISHMENT_RESTRICTED_STATUSES.has(statusName)) {
            cleanupUploadedFiles(req.files);
            return res.status(403).json({
                error: `Forbidden: Accounts with status "${statusName}" cannot edit accomplishments.`
            });
        }

        const existing = await prisma.accomplishment.findUnique({
            where: { id: req.params.id },
            include: { status: true, category: true }
        });

        if (!existing) {
            cleanupUploadedFiles(req.files);
            return res.status(404).json({ error: 'Accomplishment not found' });
        }
        if (existing.userId !== req.user.id) {
            cleanupUploadedFiles(req.files);
            return res.status(403).json({ error: 'Forbidden: You may only edit your own accomplishments' });
        }
        if (!ACCOMPLISHMENT_EDITABLE_STATUSES.has(existing.status?.statusName)) {
            cleanupUploadedFiles(req.files);
            return res.status(400).json({ error: 'Only accomplishments in Review or Dubious status can be edited' });
        }

        const uploadedFile = req.files?.attachment?.[0] || req.files?.attachment_0?.[0] || null;
        if (uploadedFile?.path && !hasValidAccomplishmentMagicBytes(uploadedFile.path, uploadedFile.mimetype)) {
            cleanupUploadedFiles(req.files);
            return res.status(400).json({
                error: 'Invalid file content: file signature does not match the declared file type (PDF, JPG, PNG, or WEBP).'
            });
        }

        const body = req.body || {};
        let nextStatusId;
        if (body.status !== undefined) {
            const requestedStatus = String(body.status).trim();
            if (requestedStatus !== 'Archived') {
                cleanupUploadedFiles(req.files);
                return res.status(400).json({ error: 'Users may only change accomplishment status to Archived' });
            }
            const archivedStatus = await prisma.accomplishmentStatus.findFirst({
                where: { statusName: 'Archived' }
            });
            if (!archivedStatus) {
                cleanupUploadedFiles(req.files);
                return res.status(500).json({ error: 'Accomplishment Archived status is not configured in the database' });
            }
            nextStatusId = archivedStatus.id;
        }

        const nextTitle = body.title !== undefined ? String(body.title).trim() : existing.title;
        if (!nextTitle) {
            cleanupUploadedFiles(req.files);
            return res.status(400).json({ error: 'Accomplishment title is required' });
        }

        const nextCategoryId = body.accomplishmentCategoryId !== undefined
            ? String(body.accomplishmentCategoryId).trim()
            : existing.accomplishmentCategoryId;
        const categoryRecord = await prisma.accomplishmentCategory.findUnique({
            where: { id: nextCategoryId }
        });
        if (!categoryRecord) {
            cleanupUploadedFiles(req.files);
            return res.status(400).json({ error: 'Invalid accomplishmentCategoryId' });
        }

        const nextConsent = body.publicationConsent !== undefined
            ? String(body.publicationConsent).trim()
            : existing.publicationConsent;
        if (!ACCOMPLISHMENT_PUBLICATION_CONSENTS.has(nextConsent)) {
            cleanupUploadedFiles(req.files);
            return res.status(400).json({ error: 'Invalid publicationConsent value' });
        }

        const nextDetails = body.details !== undefined
            ? (String(body.details).trim() || null)
            : existing.details;
        const nextContactPhone = body.contactPhone !== undefined
            ? (String(body.contactPhone).trim() || null)
            : existing.contactPhone;
        const updateProfilePhone =
            body.updateProfilePhone === true || body.updateProfilePhone === 'true';
        const nextEducationStatus = body.educationStatus !== undefined
            ? (String(body.educationStatus).trim() || null)
            : existing.educationStatus;
        const nextEducationStatusOther = nextEducationStatus === '5'
            ? (body.educationStatusOther !== undefined
                ? (String(body.educationStatusOther).trim() || null)
                : existing.educationStatusOther)
            : null;
        if (nextEducationStatus === '5' && !nextEducationStatusOther) {
            cleanupUploadedFiles(req.files);
            return res.status(400).json({ error: 'Please specify your current education status.' });
        }

        const isBoardExam = categoryRecord.categoryName === 'Board / Licensure Exam';
        let nextExamName = null;
        let nextExamYear = null;
        let nextBoardRank = null;
        let nextBoardRating = null;

        if (isBoardExam) {
            nextExamName = body.examName !== undefined
                ? String(body.examName).trim()
                : (existing.examName || '').trim();
            if (!nextExamName) {
                cleanupUploadedFiles(req.files);
                return res.status(400).json({ error: 'Exam name is required for Board / Licensure Exam entries' });
            }

            if (body.examYear !== undefined) {
                const rawYear = String(body.examYear ?? '').trim();
                if (rawYear) {
                    const parsedYear = Number(rawYear);
                    if (!Number.isInteger(parsedYear) || parsedYear < 1950 || parsedYear > 2100) {
                        cleanupUploadedFiles(req.files);
                        return res.status(400).json({ error: 'Invalid examYear (must be an integer between 1950 and 2100)' });
                    }
                    nextExamYear = parsedYear;
                }
            } else {
                nextExamYear = existing.examYear;
            }

            if (body.boardRank !== undefined) {
                const rawRank = String(body.boardRank ?? '').trim();
                if (rawRank) {
                    const parsedRank = Number(rawRank);
                    if (!Number.isInteger(parsedRank) || parsedRank < 1) {
                        cleanupUploadedFiles(req.files);
                        return res.status(400).json({ error: 'Invalid boardRank (must be a positive integer)' });
                    }
                    nextBoardRank = parsedRank;
                }
            } else {
                nextBoardRank = existing.boardRank;
            }

            if (body.boardRating !== undefined) {
                const rawRating = String(body.boardRating ?? '').trim();
                if (rawRating) {
                    const parsedRating = Number(rawRating);
                    if (!Number.isFinite(parsedRating) || parsedRating < 0 || parsedRating > 100) {
                        cleanupUploadedFiles(req.files);
                        return res.status(400).json({ error: 'Invalid boardRating (must be between 0 and 100)' });
                    }
                    nextBoardRating = parsedRating;
                }
            } else {
                nextBoardRating = existing.boardRating;
            }
        }

        const removeAttachment = body.removeAttachment === true || body.removeAttachment === 'true';
        const attachmentData = {};
        let oldAttachmentToUnlink = null;

        if (uploadedFile) {
            attachmentData.attachmentPath = `uploads/accomplishments/${req.user.id}/${uploadedFile.filename}`;
            attachmentData.attachmentOriginalName = uploadedFile.originalname;
            attachmentData.attachmentMimeType = uploadedFile.mimetype;
            attachmentData.attachmentSize = uploadedFile.size;
            if (existing.attachmentPath) {
                oldAttachmentToUnlink = existing.attachmentPath;
            }
        } else if (removeAttachment) {
            attachmentData.attachmentPath = null;
            attachmentData.attachmentOriginalName = null;
            attachmentData.attachmentMimeType = null;
            attachmentData.attachmentSize = null;
            if (existing.attachmentPath) {
                oldAttachmentToUnlink = existing.attachmentPath;
            }
        }

        const updated = await prisma.$transaction(async (tx) => {
            const row = await tx.accomplishment.update({
                where: { id: existing.id },
                data: {
                    title: nextTitle,
                    details: nextDetails,
                    accomplishmentCategoryId: categoryRecord.id,
                    publicationConsent: nextConsent,
                    contactPhone: nextContactPhone,
                    educationStatus: nextEducationStatus,
                    educationStatusOther: nextEducationStatusOther,
                    isBoardExam,
                    examName: nextExamName,
                    examYear: nextExamYear,
                    boardRank: nextBoardRank,
                    boardRating: nextBoardRating,
                    ...(nextStatusId ? { accomplishmentStatusId: nextStatusId } : {}),
                    ...attachmentData,
                },
                include: {
                    status: true,
                    category: true,
                    admin: { select: { id: true, username: true } }
                }
            });

            if (updateProfilePhone && nextContactPhone) {
                await tx.profile.updateMany({
                    where: { userId: req.user.id },
                    data: { phone: nextContactPhone }
                });
            }

            return row;
        });

        if (nextStatusId) {
            adminDashboardStatsCache = null;
        }

        if (oldAttachmentToUnlink) {
            unlinkAccomplishmentAttachment(existing.userId, oldAttachmentToUnlink);
        }

        return res.json(updated);
    } catch (error) {
        cleanupUploadedFiles(req.files);
        console.error('Error updating accomplishment:', error);
        return res.status(500).json({ error: 'Failed to update accomplishment' });
    }
});

app.delete('/api/accomplishments/:id', authenticateToken, async (req, res) => {
    try {
        const existing = await prisma.accomplishment.findUnique({
            where: { id: req.params.id },
            include: { status: true }
        });

        if (!existing) {
            return res.status(404).json({ error: 'Accomplishment not found' });
        }
        if (existing.userId !== req.user.id) {
            return res.status(403).json({ error: 'Forbidden: You may only withdraw your own accomplishments' });
        }
        if (!ACCOMPLISHMENT_EDITABLE_STATUSES.has(existing.status?.statusName)) {
            return res.status(400).json({ error: 'Only accomplishments in Review or Dubious status can be withdrawn' });
        }

        await prisma.accomplishment.delete({
            where: { id: existing.id }
        });

        adminDashboardStatsCache = null;

        if (existing.attachmentPath) {
            unlinkAccomplishmentAttachment(existing.userId, existing.attachmentPath);
        }

        return res.json({ message: 'Accomplishment withdrawn successfully' });
    } catch (error) {
        console.error('Error withdrawing accomplishment:', error);
        return res.status(500).json({ error: 'Failed to withdraw accomplishment' });
    }
});

app.get('/api/accomplishments/:id/attachment', async (req, res) => {
    try {
        const rawAuthHeader = typeof req.headers['authorization'] === 'string'
            ? req.headers['authorization'].trim()
            : '';

        let bearerActor = null;
        let cookieAdminActor = null;
        let cookieUserActor = null;

        if (rawAuthHeader) {
            if (!/^Bearer(?:\s|$)/i.test(rawAuthHeader)) {
                return res.status(401).json({ error: 'Unauthorized: Invalid Authorization header format' });
            }
            const bearerToken = rawAuthHeader.slice(6).trim();
            if (!bearerToken || bearerToken === 'null' || bearerToken === 'undefined') {
                return res.status(401).json({ error: 'Unauthorized: Invalid authentication token' });
            }
            try {
                bearerActor = jwt.verify(bearerToken, JWT_SECRET);
            } catch {
                return res.status(401).json({ error: 'Unauthorized: Invalid authentication token' });
            }
        } else {
            const rawAdminCookie = req.cookies?.adminToken;
            if (rawAdminCookie && rawAdminCookie !== 'null' && rawAdminCookie !== 'undefined') {
                try {
                    const decodedAdmin = jwt.verify(rawAdminCookie, JWT_SECRET);
                    if (decodedAdmin?.role === 'admin') {
                        cookieAdminActor = decodedAdmin;
                    }
                } catch {
                    // Ignore invalid admin cookie; fall through to user cookie check
                }
            }
            const rawUserCookie = req.cookies?.token;
            if (rawUserCookie && rawUserCookie !== 'null' && rawUserCookie !== 'undefined') {
                try {
                    const decodedUser = jwt.verify(rawUserCookie, JWT_SECRET);
                    if (decodedUser && decodedUser.role !== 'admin') {
                        cookieUserActor = decodedUser;
                    }
                } catch {
                    // Ignore invalid user cookie
                }
            }

            if (!cookieAdminActor && !cookieUserActor) {
                return res.status(401).json({ error: 'Unauthorized: Authentication token required' });
            }
        }

        const accomplishment = await prisma.accomplishment.findUnique({
            where: { id: req.params.id },
            include: { status: true }
        });

        if (!accomplishment || !accomplishment.attachmentPath) {
            return res.status(404).json({ error: 'Attachment not found' });
        }

        const isAdminActor = bearerActor ? bearerActor.role === 'admin' : Boolean(cookieAdminActor);
        const isAuthorized = bearerActor
            ? (bearerActor.role === 'admin' || bearerActor.id === accomplishment.userId)
            : (Boolean(cookieAdminActor) || (cookieUserActor && cookieUserActor.id === accomplishment.userId));

        if (!isAuthorized) {
            return res.status(403).json({ error: 'Forbidden: You do not have permission to access this attachment' });
        }

        if (!isAdminActor && accomplishment.status?.statusName === 'Archived') {
            return res.status(404).json({ error: 'Attachment not found' });
        }

        const userDir = path.resolve(uploadsBaseDir, 'accomplishments', accomplishment.userId);
        const normalizedRel = String(accomplishment.attachmentPath).replace(/^[/\\]+/, '');
        const resolvedPath = path.resolve(
            normalizedRel.startsWith('uploads') ? path.dirname(uploadsBaseDir) : uploadsBaseDir,
            normalizedRel
        );

        if (!resolvedPath.startsWith(userDir + path.sep)) {
            return res.status(403).json({ error: 'Forbidden: Invalid attachment path' });
        }

        if (!fs.existsSync(resolvedPath)) {
            return res.status(404).json({ error: 'Attachment file missing on server' });
        }

        const safeFilename = String(accomplishment.attachmentOriginalName || path.basename(resolvedPath))
            .replace(/["\\\r\n/]/g, '_');

        res.setHeader('Cache-Control', 'private, no-store');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Content-Type', accomplishment.attachmentMimeType || 'application/octet-stream');
        res.setHeader('Content-Disposition', `inline; filename="${safeFilename}"`);
        return res.sendFile(resolvedPath);
    } catch (error) {
        console.error('Error streaming accomplishment attachment:', error);
        return res.status(500).json({ error: 'Failed to retrieve attachment' });
    }
});

const setupWatchdog = () => {
    const runWatchdog = async () => {
        try {
            console.log("Running midnight event watchdog...");
            const eventStatuses = await prisma.eventStatus.findMany();
            const concludedStatus = eventStatuses.find(s => s.statusName === 'Concluded');
            if (!concludedStatus) return;

            const now = new Date();
            const oneDayAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000);

            const eventsToConclude = await prisma.event.findMany({
                where: {
                    eventStatusId: { not: concludedStatus.id },
                    eventDate: { lte: oneDayAgo }
                }
            });

            for (const event of eventsToConclude) {
                await concludeEvent(event.id);
            }
        } catch (e) {
            console.error("Watchdog error:", e);
        }
        scheduleNextWatchdog();
    };

    const scheduleNextWatchdog = () => {
        const now = new Date();
        const nextMidnight = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 0, 0));
        const timeToNextMidnight = nextMidnight.getTime() - now.getTime();
        setTimeout(runWatchdog, timeToNextMidnight);
    };

    scheduleNextWatchdog();
};
setupWatchdog();


// =======================
// ADMIN ROUTES (SECURE)
// =======================

// Admin GET Events
app.get('/api/admin/events', authenticateAdminToken, async (req, res) => {
    try {
        const where = parseWhere(req.query, 'event');
        const orderBy = parseSort(req.query._sort);
        const page = req.query._page ? parseInt(req.query._page, 10) : undefined;
        const perPage = req.query._per_page ? parseInt(req.query._per_page, 10) : undefined;

        let queryArgs = {
            where,
            orderBy,
            include: { location: true, status: true, category: true, author: publicAuthorInclude }
        };

        if (page !== undefined && perPage !== undefined) {
            queryArgs.skip = (page - 1) * perPage;
            queryArgs.take = perPage;
            const [events, totalItems] = await Promise.all([
                prisma.event.findMany(queryArgs),
                prisma.event.count({ where })
            ]);
            res.json({
                first: 1,
                prev: page > 1 ? page - 1 : null,
                next: page * perPage < totalItems ? page + 1 : null,
                last: Math.ceil(totalItems / perPage),
                pages: Math.ceil(totalItems / perPage),
                items: totalItems,
                data: formatOutput('event', events)
            });
        } else {
            const events = await prisma.event.findMany(queryArgs);
            res.json(formatOutput('event', events));
        }
    } catch (error) {
        console.error('Failed to fetch admin events:', error);
        res.status(500).json({ error: 'Failed to fetch admin events' });
    }
});

// Helper function to prepare and resolve Event data for create/update
async function resolveEventData(body, isUpdate = false, existingEvent = null, req = null) {
    const data = { ...body };
    // Resolve Author ID if creating
    if (!isUpdate && !data.authorId) {
        if (req) {
            const authHeader = req.headers['authorization'];
            let token = authHeader && authHeader.split(' ')[1];
            if (!token || token === 'null' || token === 'undefined') {
                token = req.cookies?.token || req.cookies?.adminToken;
            }
            if (token) {
                try {
                    const decoded = jwt.verify(token, JWT_SECRET);
                    if (decoded) {
                        if (decoded.role === 'admin') {
                            if (!data.adminId) data.adminId = decoded.id;
                        } else if (decoded.id || decoded.userId) {
                            data.authorId = decoded.id || decoded.userId;
                        }
                    }
                } catch (err) {
                    console.error('Failed to verify token in resolveEventData: ', err);
                }
            }
        }
        if (!data.authorId) {
            const existingUser = await prisma.user.findFirst({
                where: { userStatus: { statusName: 'Official' } }
            }) || await prisma.user.findFirst();
            if (existingUser) data.authorId = existingUser.id;
        }
    } else if (isUpdate) {
        delete data.authorId;
    }

    // Format times and dates
    if (data.startTime && typeof data.startTime === 'string') data.startTime = data.startTime.substring(0, 5);
    if (data.endTime && typeof data.endTime === 'string') data.endTime = data.endTime.substring(0, 5);
    if (data.eventDate && typeof data.eventDate === 'string') {
        if (data.eventDate.includes('T')) {
            data.eventDate = data.eventDate.split('T')[0] + 'T00:00:00.000Z';
        } else {
            data.eventDate = new Date(data.eventDate + 'T00:00:00.000Z').toISOString();
        }
    }

    // Resolve EventCategory
    const categoryInput = data.eventCategoryId || data.category;
    if (categoryInput) {
        const catRecord = await prisma.eventCategory.findFirst({
            where: {
                OR: [
                    { id: String(categoryInput) },
                    { eventCategoryName: String(categoryInput) }
                ]
            }
        });
        if (catRecord) {
            data.eventCategoryId = catRecord.id;
        }
        delete data.category;
    }

    // Handle nested location
    if (data.location && typeof data.location === 'object') {
        const loc = data.location;
        const locData = {
            regionCode: loc.regionCode || null,
            province: loc.province || null,
            provinceCode: loc.provinceCode || null,
            cityMunicipality: loc.cityMunicipality || null,
            cityCode: loc.cityCode || null,
            barangay: loc.barangay || null,
            landmark: loc.landmark || null,
            street: loc.street || null,
            lat: typeof loc.lat === 'number' ? loc.lat : (loc.lat ? parseFloat(loc.lat) : null),
            lng: typeof loc.lng === 'number' ? loc.lng : (loc.lng ? parseFloat(loc.lng) : null),
        };

        let targetLocationId = existingEvent?.locationId;
        if (isUpdate && targetLocationId) {
            await prisma.location.update({
                where: { id: targetLocationId },
                data: locData
            });
        } else {
            const newLoc = await prisma.location.create({ data: locData });
            data.locationId = newLoc.id;
        }
        delete data.location;
    }

    // Resolve EventStatus
    if (data.status) {
        const statusRecord = await prisma.eventStatus.findFirst({
            where: {
                OR: [
                    { id: String(data.status) },
                    { statusName: String(data.status) }
                ]
            }
        });
        if (statusRecord) {
            data.eventStatusId = statusRecord.id;
        }
        delete data.status;
    } else if (!isUpdate && !data.eventStatusId) {
        const defaultStatus = await prisma.eventStatus.findFirst({ where: { statusName: 'Pending' } });
        if (defaultStatus) data.eventStatusId = defaultStatus.id;
    }

    // Handle image mapping
    if (data.image && !data.eventImage) {
        data.eventImage = data.image;
    }
    delete data.image;

    if (req && !data.adminId) {
        const extractedAdminId = getAdminId(req);
        if (extractedAdminId) data.adminId = extractedAdminId;
    }

    // Remove non-scalar or relation fields
    delete data.id;
    delete data.author;
    delete data.rsvps;
    delete data.admin;
    delete data.type;
    delete data.isOfficial;
    delete data.rawDate;

    return data;
}

// Helper function to prepare and resolve Bulletin data for create/update
async function resolveBulletinData(body, isUpdate = false, req = null) {
    const data = { ...body };
    // Resolve Author ID if creating
    if (!isUpdate && !data.authorId) {
        if (req) {
            const authHeader = req.headers['authorization'];
            let token = authHeader && authHeader.split(' ')[1];
            if (!token || token === 'null' || token === 'undefined') {
                token = req.cookies?.token || req.cookies?.adminToken;
            }
            if (token) {
                try {
                    const decoded = jwt.verify(token, JWT_SECRET);
                    if (decoded) {
                        if (decoded.role === 'admin') {
                            if (!data.adminId) data.adminId = decoded.id;
                        } else if (decoded.id || decoded.userId) {
                            data.authorId = decoded.id || decoded.userId;
                        }
                    }
                } catch (err) {
                    console.error('Failed to verify token in resolveBulletinData: ', err);
                }
            }
        }
        if (!data.authorId) {
            const existingUser = await prisma.user.findFirst({
                where: { userStatus: { statusName: 'Official' } }
            }) || await prisma.user.findFirst();
            if (existingUser) data.authorId = existingUser.id;
        }
    } else if (isUpdate) {
        delete data.authorId;
    }

    if (data.image && !data.bulletinImage) {
        data.bulletinImage = data.image;
    }
    delete data.image;

    // Resolve BulletinCategory
    const categoryInput = data.bulletinCategoryId || data.category;
    if (categoryInput) {
        const catRecord = await prisma.bulletinCategory.findFirst({
            where: {
                OR: [
                    { id: String(categoryInput) },
                    { bulletinCategoryName: String(categoryInput) }
                ]
            }
        });
        if (catRecord) {
            data.bulletinCategoryId = catRecord.id;
        }
        delete data.category;
    }

    if (!data.bulletinCategoryId && !isUpdate) {
        const defaultCat = await prisma.bulletinCategory.findFirst({ where: { bulletinCategoryName: 'Announcements' } })
            || await prisma.bulletinCategory.findFirst();
        if (defaultCat) data.bulletinCategoryId = defaultCat.id;
    }

    // Resolve ContentStatus
    if (data.status) {
        const statusRecord = await prisma.contentStatus.findFirst({
            where: {
                OR: [
                    { id: String(data.status) },
                    { statusName: String(data.status) }
                ]
            }
        });
        if (statusRecord) {
            data.contentStatusId = statusRecord.id;
        }
        delete data.status;
    } else if (!isUpdate && !data.contentStatusId) {
        const defaultStatus = await prisma.contentStatus.findFirst({ where: { statusName: 'Pending' } });
        if (defaultStatus) data.contentStatusId = defaultStatus.id;
    }

    if (data.content && typeof data.content === 'string') {
        data.readTimeMinutes = Math.max(1, Math.ceil(data.content.length / 1000));
    } else if (data.readTimeMinutes !== undefined && data.readTimeMinutes !== null) {
        data.readTimeMinutes = parseInt(data.readTimeMinutes, 10) || 5;
    } else {
        data.readTimeMinutes = 5;
    }

    if (req && !data.adminId) {
        const extractedAdminId = getAdminId(req);
        if (extractedAdminId) data.adminId = extractedAdminId;
    }

    // Remove non-scalar or relation fields
    delete data.id;
    delete data.author;
    delete data.admin;
    delete data.likes;
    delete data.comments;
    delete data.type;
    delete data.isOfficial;
    delete data.rawDate;

    return data;
}

// Admin Update Event Status
const handleAdminUpdateEventStatus = async (req, res) => {
    try {
        const { id } = req.params;
        const { status, adminNotes } = req.body;

        const effectiveAdminId = getAdminId(req);
        const additionalData = {};
        if (adminNotes !== undefined) {
            additionalData.adminNotes = adminNotes ? adminNotes.trim() : null;
        }
        const updatedEvent = await updateEventStatusAndStats({
            eventId: id,
            newStatusName: status,
            adminId: effectiveAdminId,
            additionalData
        });
        if (!updatedEvent) return res.status(404).json({ error: 'Event not found' });

        res.json(formatOutput('event', updatedEvent));
    } catch (error) {
        console.error('Failed to update event status:', error);
        res.status(500).json({ error: 'Failed to update event status' });
    }
};
app.patch('/api/admin/events/:id/status', authenticateAdminToken, handleAdminUpdateEventStatus);
app.post('/api/admin/events/:id/status', authenticateAdminToken, handleAdminUpdateEventStatus);
app.put('/api/admin/events/:id/status', authenticateAdminToken, handleAdminUpdateEventStatus);

// Admin POST Event
app.post('/api/admin/events', authenticateAdminToken, contentLimiter, async (req, res) => {
    try {
        const existingUser = await prisma.user.findFirst({
            where: { userStatus: { statusName: 'Official' } }
        }) || await prisma.user.findFirst();

        const authorId = req.body.authorId || existingUser?.id;
        if (!authorId) return res.status(400).json({ error: 'Author user not found' });

        const effectiveAdminId = getAdminId(req);
        const eventData = await resolveEventData({
            ...req.body,
            authorId,
            adminId: effectiveAdminId,
            reviewDate: new Date()
        }, false);

        const newEvent = await prisma.event.create({
            data: eventData,
            include: defaultIncludes['event']
        });

        const statusRec = await prisma.eventStatus.findUnique({ where: { id: newEvent.eventStatusId } });
        if (statusRec && ['Approved', 'Concluded'].includes(statusRec.statusName)) {
            const userStats = await prisma.userStatistic.findFirst({ where: { userId: authorId } });
            if (userStats) {
                await prisma.userStatistic.update({
                    where: { userId: userStats.userId },
                    data: { eventsCreated: { increment: 1 } }
                });
            }
        }

        invalidateFeedCache('event');
        res.status(201).json(formatOutput('event', newEvent));
    } catch (error) {
        console.error('Failed to create admin event:', error);
        res.status(500).json({ error: 'Failed to create admin event' });
    }
});

// Admin PATCH Event
const handleAdminUpdateEvent = async (req, res) => {
    try {
        const { id } = req.params;
        const existingEvent = await prisma.event.findUnique({ where: { id } });
        if (!existingEvent) return res.status(404).json({ error: 'Event not found' });

        const eventData = await resolveEventData(req.body, true, existingEvent);
        const effectiveAdminId = getAdminId(req);
        const newStatusName = req.body.status || req.body.statusName;

        const updatedEvent = await updateEventStatusAndStats({
            eventId: id,
            newStatusName,
            adminId: effectiveAdminId,
            additionalData: eventData
        });

        res.json(formatOutput('event', updatedEvent));
    } catch (error) {
        console.error('Failed to update admin event:', error);
        res.status(500).json({ error: 'Failed to update admin event' });
    }
};
app.patch('/api/admin/events/:id', authenticateAdminToken, handleAdminUpdateEvent);
app.put('/api/admin/events/:id', authenticateAdminToken, handleAdminUpdateEvent);

// Admin GET Bulletins
app.get('/api/admin/bulletins', authenticateAdminToken, async (req, res) => {
    try {
        const where = parseWhere(req.query, 'bulletin');
        const orderBy = parseSort(req.query._sort);
        const page = req.query._page ? parseInt(req.query._page, 10) : undefined;
        const perPage = req.query._per_page ? parseInt(req.query._per_page, 10) : undefined;

        let queryArgs = {
            where,
            orderBy,
            include: { status: true, author: publicAuthorInclude, category: true }
        };

        if (page !== undefined && perPage !== undefined) {
            queryArgs.skip = (page - 1) * perPage;
            queryArgs.take = perPage;
            const [bulletins, totalItems] = await Promise.all([
                prisma.bulletin.findMany(queryArgs),
                prisma.bulletin.count({ where })
            ]);
            res.json({
                first: 1,
                prev: page > 1 ? page - 1 : null,
                next: page * perPage < totalItems ? page + 1 : null,
                last: Math.ceil(totalItems / perPage),
                pages: Math.ceil(totalItems / perPage),
                items: totalItems,
                data: formatOutput('bulletin', bulletins)
            });
        } else {
            const bulletins = await prisma.bulletin.findMany(queryArgs);
            res.json(formatOutput('bulletin', bulletins));
        }
    } catch (error) {
        console.error('Failed to fetch admin bulletins:', error);
        res.status(500).json({ error: 'Failed to fetch admin bulletins' });
    }
});

// Helper to update event status, admin audit info (adminId, reviewDate), and userStatistics eventsCreated count
async function updateEventStatusAndStats({ eventId, newStatusName, adminId, additionalData = {} }) {
    const result = await prisma.$transaction(async (tx) => {
        const existing = await tx.event.findUnique({
            where: { id: eventId },
            include: { status: true }
        });
        if (!existing) return null;

        const previousStatus = existing.status?.statusName;
        const authorId = existing.authorId;

        const updateData = { ...additionalData };

        if (adminId) {
            updateData.adminId = adminId;
        }
        updateData.reviewDate = new Date();

        if (newStatusName) {
            const statusRecord = await tx.eventStatus.findFirst({
                where: {
                    OR: [
                        { id: String(newStatusName) },
                        { statusName: String(newStatusName) }
                    ]
                }
            });
            if (statusRecord) {
                updateData.eventStatusId = statusRecord.id;
            }
        }

        const updatedEvent = await tx.event.update({
            where: { id: eventId },
            data: updateData,
            include: defaultIncludes['event']
        });

        const currentStatusRecord = await tx.eventStatus.findUnique({
            where: { id: updatedEvent.eventStatusId }
        });
        const updatedStatusName = currentStatusRecord?.statusName || newStatusName;

        if (authorId && previousStatus && updatedStatusName && previousStatus !== updatedStatusName) {
            const validStatuses = ['Approved', 'Concluded'];
            const isNowValid = validStatuses.includes(updatedStatusName);
            const wasValid = validStatuses.includes(previousStatus);

            if (isNowValid && !wasValid) {
                const userStats = await tx.userStatistic.findFirst({ where: { userId: authorId } });
                if (userStats) {
                    await tx.userStatistic.update({
                        where: { userId: userStats.userId },
                        data: { eventsCreated: { increment: 1 } }
                    });
                }
            } else if (wasValid && !isNowValid) {
                const userStats = await tx.userStatistic.findFirst({ where: { userId: authorId } });
                if (userStats && userStats.eventsCreated > 0) {
                    await tx.userStatistic.update({
                        where: { userId: userStats.userId },
                        data: { eventsCreated: { decrement: 1 } }
                    });
                }
            }

            const link = (updatedStatusName === 'Archived') ? null : `/events/${eventId}`;
            await createNotification(tx, authorId, `Your event "${existing.title}" status changed to ${updatedStatusName}.`, link);

            const rsvps = await tx.userRsvp.findMany({ where: { eventId, isAttending: true } });
            for (const rsvp of rsvps) {
                if (rsvp.userId !== authorId) {
                    await createNotification(tx, rsvp.userId, `An event you RSVP'd to ("${existing.title}") changed status to ${updatedStatusName}.`, link);
                }
            }
        }

        return updatedEvent;
    });
    if (result) {
        invalidateFeedCache('event');
    }
    return result;
}

// Helper to update bulletin status, admin audit info (adminId, reviewDate), and userStatistics bulletinsCreated count
async function updateBulletinStatusAndStats({ bulletinId, newStatusName, adminId, additionalData = {} }) {
    const result = await prisma.$transaction(async (tx) => {
        const existing = await tx.bulletin.findUnique({
            where: { id: bulletinId },
            include: { status: true }
        });
        if (!existing) return null;

        const previousStatus = existing.status?.statusName;
        const authorId = existing.authorId;

        const updateData = { ...additionalData };

        if (adminId) {
            updateData.adminId = adminId;
        }
        updateData.reviewDate = new Date();

        if (newStatusName) {
            const statusRecord = await tx.contentStatus.findFirst({
                where: {
                    OR: [
                        { id: String(newStatusName) },
                        { statusName: String(newStatusName) }
                    ]
                }
            });
            if (statusRecord) {
                updateData.contentStatusId = statusRecord.id;
            }
        }

        const updatedBulletin = await tx.bulletin.update({
            where: { id: bulletinId },
            data: updateData,
            include: defaultIncludes['bulletin']
        });

        const currentStatusRecord = await tx.contentStatus.findUnique({
            where: { id: updatedBulletin.contentStatusId }
        });
        const updatedStatusName = currentStatusRecord?.statusName || newStatusName;

        if (authorId && previousStatus && updatedStatusName && previousStatus !== updatedStatusName) {
            const isNowApproved = updatedStatusName === 'Approved';
            const wasApproved = previousStatus === 'Approved';

            if (isNowApproved && !wasApproved) {
                const userStats = await tx.userStatistic.findFirst({ where: { userId: authorId } });
                if (userStats) {
                    await tx.userStatistic.update({
                        where: { userId: userStats.userId },
                        data: { bulletinsCreated: { increment: 1 } }
                    });
                }
            } else if (wasApproved && !isNowApproved) {
                const userStats = await tx.userStatistic.findFirst({ where: { userId: authorId } });
                if (userStats && userStats.bulletinsCreated > 0) {
                    await tx.userStatistic.update({
                        where: { userId: userStats.userId },
                        data: { bulletinsCreated: { decrement: 1 } }
                    });
                }
            }

            const link = `/bulletin/${bulletinId}`;
            await createNotification(tx, authorId, `Your bulletin "${existing.title}" status changed to ${updatedStatusName}.`, link);
        }

        return updatedBulletin;
    });
    if (result) {
        invalidateFeedCache('bulletin');
    }
    return result;
}

// Admin Update Bulletin Status
const handleAdminUpdateBulletinStatus = async (req, res) => {
    const { id } = req.params;
    const { status, adminNotes } = req.body;
    try {
        const effectiveAdminId = getAdminId(req);
        const additionalData = {};
        if (adminNotes !== undefined) {
            additionalData.adminNotes = adminNotes ? adminNotes.trim() : null;
        }
        const updatedBulletin = await updateBulletinStatusAndStats({
            bulletinId: id,
            newStatusName: status,
            adminId: effectiveAdminId,
            additionalData
        });
        if (!updatedBulletin) return res.status(404).json({ error: 'Bulletin not found' });

        res.json(formatOutput('bulletin', updatedBulletin));
    } catch (error) {
        console.error('Failed to update bulletin status:', error);
        res.status(500).json({ error: 'Failed to update bulletin status' });
    }
};
app.patch('/api/admin/bulletins/:id/status', authenticateAdminToken, handleAdminUpdateBulletinStatus);
app.post('/api/admin/bulletins/:id/status', authenticateAdminToken, handleAdminUpdateBulletinStatus);
app.put('/api/admin/bulletins/:id/status', authenticateAdminToken, handleAdminUpdateBulletinStatus);

// Admin POST Bulletin
app.post('/api/admin/bulletins', authenticateAdminToken, contentLimiter, async (req, res) => {
    try {
        const existingUser = await prisma.user.findFirst({
            where: { userStatus: { statusName: 'Official' } }
        }) || await prisma.user.findFirst();

        const authorId = req.body.authorId || existingUser?.id;
        if (!authorId) return res.status(400).json({ error: 'Author user not found' });

        const effectiveAdminId = getAdminId(req);
        const bulletinData = await resolveBulletinData({
            ...req.body,
            authorId,
            adminId: effectiveAdminId,
            reviewDate: new Date()
        }, false);

        const newBulletin = await prisma.bulletin.create({
            data: bulletinData,
            include: defaultIncludes['bulletin']
        });

        const statusRec = await prisma.contentStatus.findUnique({ where: { id: newBulletin.contentStatusId } });
        if (statusRec?.statusName === 'Approved') {
            const userStats = await prisma.userStatistic.findFirst({ where: { userId: authorId } });
            if (userStats) {
                await prisma.userStatistic.update({
                    where: { userId: userStats.userId },
                    data: { bulletinsCreated: { increment: 1 } }
                });
            }
        }

        invalidateFeedCache('bulletin');
        res.status(201).json(formatOutput('bulletin', newBulletin));
    } catch (error) {
        console.error('Failed to create admin bulletin:', error);
        res.status(500).json({ error: 'Failed to create admin bulletin' });
    }
});

// Admin PATCH/PUT Bulletin
const handleAdminUpdateBulletin = async (req, res) => {
    try {
        const { id } = req.params;
        const existingBulletin = await prisma.bulletin.findUnique({ where: { id } });
        if (!existingBulletin) return res.status(404).json({ error: 'Bulletin not found' });

        const bulletinData = await resolveBulletinData(req.body, true);
        const effectiveAdminId = getAdminId(req);
        const newStatusName = req.body.status || req.body.statusName;

        const updatedBulletin = await updateBulletinStatusAndStats({
            bulletinId: id,
            newStatusName,
            adminId: effectiveAdminId,
            additionalData: bulletinData
        });

        res.json(formatOutput('bulletin', updatedBulletin));
    } catch (error) {
        console.error('Failed to update admin bulletin:', error);
        res.status(500).json({ error: 'Failed to update admin bulletin' });
    }
};
app.patch('/api/admin/bulletins/:id', authenticateAdminToken, handleAdminUpdateBulletin);
app.put('/api/admin/bulletins/:id', authenticateAdminToken, handleAdminUpdateBulletin);

const adminAccomplishmentInclude = {
    status: true,
    category: true,
    admin: { select: { id: true, username: true } },
    user: {
        select: {
            id: true,
            userStatus: true,
            profile: {
                include: { degree: true }
            }
        }
    }
};

// Admin GET Accomplishments
app.get('/api/admin/accomplishments', authenticateAdminToken, async (req, res) => {
    try {
        await archiveExpiredRejectedAccomplishments();
        const hasPage = req.query._page !== undefined;
        const hasPerPage = req.query._per_page !== undefined;
        const hasLimit = req.query._limit !== undefined;
        const page = hasPage ? parsePositiveIntParam(req.query._page) : undefined;
        const perPage = hasPerPage
            ? parsePositiveIntParam(req.query._per_page)
            : (hasLimit ? parsePositiveIntParam(req.query._limit) : undefined);

        if ((hasPage && Number.isNaN(page)) || (hasPerPage && Number.isNaN(perPage)) || (!hasPerPage && hasLimit && Number.isNaN(perPage))) {
            return res.status(400).json({ error: 'Invalid pagination parameters: _page and _per_page must be positive integers' });
        }

        const where = parseWhere(req.query, 'accomplishment');
        const orderBy = parseSort(req.query._sort) || [{ submittedAt: 'desc' }];
        const isPaginated = page !== undefined && perPage !== undefined;

        if (isPaginated) {
            const skip = (page - 1) * perPage;
            const [items, totalItems] = await Promise.all([
                prisma.accomplishment.findMany({
                    where,
                    orderBy,
                    skip,
                    take: perPage,
                    include: adminAccomplishmentInclude
                }),
                prisma.accomplishment.count({ where })
            ]);
            const totalPages = Math.ceil(totalItems / perPage);
            return res.json({
                first: 1,
                prev: page > 1 ? page - 1 : null,
                next: page < totalPages ? page + 1 : null,
                last: totalPages,
                pages: totalPages,
                items: totalItems,
                data: formatOutput('accomplishment', items)
            });
        }

        const items = await prisma.accomplishment.findMany({
            where,
            orderBy,
            ...(perPage !== undefined && { take: perPage }),
            include: adminAccomplishmentInclude
        });
        return res.json(formatOutput('accomplishment', items));
    } catch (error) {
        console.error('Failed to fetch admin accomplishments:', error);
        if (
            error.name === 'PrismaClientValidationError' ||
            error.code?.startsWith('P20') ||
            (error.name === 'PrismaClientUnknownRequestError' && /skip|take|AssertionError|out of range|overflow/i.test(error.message || ''))
        ) {
            return res.status(400).json({ error: `Invalid query parameters: ${error.message}` });
        }
        return res.status(500).json({ error: 'Failed to fetch admin accomplishments' });
    }
});

// Admin Update Accomplishment Status
const handleAdminUpdateAccomplishmentStatus = async (req, res) => {
    try {
        const { id } = req.params;
        const { status, statusName, accomplishmentStatusId, adminNotes } = req.body || {};
        const statusInput = accomplishmentStatusId || status || statusName;

        if (!statusInput || !String(statusInput).trim()) {
            return res.status(400).json({ error: 'Target accomplishment status is required' });
        }

        const targetStatus = await prisma.accomplishmentStatus.findFirst({
            where: {
                OR: [
                    { id: String(statusInput).trim() },
                    { statusName: String(statusInput).trim() }
                ]
            }
        });

        if (!targetStatus) {
            return res.status(400).json({ error: 'Invalid accomplishment status specified' });
        }

        const effectiveAdminId = getAdminId(req);

        const updatedAccomplishment = await prisma.$transaction(async (tx) => {
            const existing = await tx.accomplishment.findUnique({
                where: { id },
                include: { status: true }
            });
            if (!existing) return null;

            const updateData = {
                accomplishmentStatusId: targetStatus.id,
                adminId: effectiveAdminId,
                reviewDate: new Date()
            };
            if (adminNotes !== undefined) {
                updateData.adminNotes = adminNotes ? String(adminNotes).trim() : null;
            }

            const updated = await tx.accomplishment.update({
                where: { id },
                data: updateData,
                include: adminAccomplishmentInclude
            });

            await createNotification(
                tx,
                existing.userId,
                `Your accomplishment "${existing.title}" status changed to ${targetStatus.statusName}.`,
                '/accomplishments'
            );

            return updated;
        });

        if (!updatedAccomplishment) {
            return res.status(404).json({ error: 'Accomplishment not found' });
        }

        adminDashboardStatsCache = null;
        return res.json(formatOutput('accomplishment', updatedAccomplishment));
    } catch (error) {
        console.error('Failed to update accomplishment status:', error);
        return res.status(500).json({ error: 'Failed to update accomplishment status' });
    }
};
app.patch('/api/admin/accomplishments/:id/status', authenticateAdminToken, handleAdminUpdateAccomplishmentStatus);
app.post('/api/admin/accomplishments/:id/status', authenticateAdminToken, handleAdminUpdateAccomplishmentStatus);
app.put('/api/admin/accomplishments/:id/status', authenticateAdminToken, handleAdminUpdateAccomplishmentStatus);

// =============================================================================
// Milestone 4 Admin Hall of Fame APIs, FTS5 BM25 Content Search & Achievement
// =============================================================================

const HALL_OF_FAME_ACHIEVEMENT_SPEC = {
    id: 'hofAch1002',
    achievementCategory: 10002,
    achievementTier: 1,
    achievementTitle: 'Hall of Fame',
    achievementDescription: 'Featured in the SEA Alumni Association Hall of Fame.',
    achievementIcon: 'Trophy',
};

const CONSENTED_PUBLICATION_VALUES = new Set(['full_name', 'general_terms']);

const adminConsentedAccomplishmentSelect = {
    id: true,
    title: true,
    publicationConsent: true,
    submittedAt: true,
    isBoardExam: true,
    examName: true,
    examYear: true,
    boardRank: true,
    category: { select: { id: true, categoryName: true } },
    status: { select: { id: true, statusName: true } },
    user: {
        select: {
            id: true,
            profile: {
                select: {
                    userName: true,
                    batch: true,
                    degree: { select: { id: true, degreeName: true, degreeAbbr: true } }
                }
            }
        }
    }
};

const adminHallOfFameInclude = {
    status: { select: { id: true, statusName: true } },
    degree: { select: { id: true, degreeName: true, degreeAbbr: true } },
    admin: { select: { id: true, username: true } },
    accomplishment: { select: adminConsentedAccomplishmentSelect }
};

class HallOfFameHttpError extends Error {
    constructor(statusCode, message) {
        super(message);
        this.statusCode = statusCode;
    }
}

function formatAdminHallOfFame(data) {
    const formatOne = (item) => {
        if (!item) return item;
        const copy = { ...item };
        if (copy.status && !copy.contentStatus) {
            copy.contentStatus = copy.status;
        }
        return copy;
    };
    return Array.isArray(data) ? data.map(formatOne) : formatOne(data);
}

function normalizeAdminHallOfFameOrderBy(orderBy) {
    if (!Array.isArray(orderBy)) return undefined;
    return orderBy.map((clause) => {
        if (!clause || typeof clause !== 'object') return clause;
        const normalized = {};
        for (const [k, v] of Object.entries(clause)) {
            if (k === 'contentStatus') {
                normalized.status = typeof v === 'string' ? { statusName: v } : v;
            } else if (k === 'status' && typeof v === 'string') {
                normalized.status = { statusName: v };
            } else if (k === 'degree' && typeof v === 'string') {
                normalized.degree = { degreeAbbr: v };
            } else {
                normalized[k] = v;
            }
        }
        return normalized;
    });
}

function buildAdminHallOfFameListPayload(items, totalItems, { page, perPage }) {
    const formatted = formatAdminHallOfFame(items);
    if (page !== undefined && perPage !== undefined) {
        const totalPages = Math.ceil(totalItems / perPage);
        return {
            first: 1,
            prev: page > 1 ? page - 1 : null,
            next: page < totalPages ? page + 1 : null,
            last: totalPages,
            pages: totalPages,
            items: totalItems,
            data: formatted
        };
    }
    if (perPage !== undefined) {
        return {
            items: totalItems,
            data: formatted
        };
    }
    return formatted;
}

async function assertConsentedAccomplishment(tx, accomplishmentId) {
    const accomplishment = await tx.accomplishment.findUnique({
        where: { id: accomplishmentId },
        select: { id: true, userId: true, title: true, publicationConsent: true }
    });
    if (!accomplishment) {
        throw new HallOfFameHttpError(400, 'Referenced accomplishment not found.');
    }
    if (!CONSENTED_PUBLICATION_VALUES.has(accomplishment.publicationConsent)) {
        throw new HallOfFameHttpError(
            400,
            'Cannot link an accomplishment without publication consent (internal_only accomplishments cannot be featured in the Hall of Fame).'
        );
    }
    return accomplishment;
}

async function awardHallOfFameAchievement(tx, accomplishmentId, hallOfFameId = null) {
    if (!accomplishmentId) {
        return { awarded: false, achievementCreated: false };
    }

    const accomplishment = await tx.accomplishment.findUnique({
        where: { id: accomplishmentId },
        select: { id: true, userId: true, title: true }
    });
    if (!accomplishment?.userId) {
        return { awarded: false, achievementCreated: false };
    }

    let achievementCreated = false;
    let hofAchievement = await tx.achievement.findFirst({
        where: {
            achievementCategory: HALL_OF_FAME_ACHIEVEMENT_SPEC.achievementCategory,
            achievementTier: HALL_OF_FAME_ACHIEVEMENT_SPEC.achievementTier,
        }
    });
    if (!hofAchievement) {
        try {
            hofAchievement = await tx.achievement.create({
                data: { ...HALL_OF_FAME_ACHIEVEMENT_SPEC }
            });
            achievementCreated = true;
        } catch (err) {
            if (err?.code === 'P2002') {
                hofAchievement = await tx.achievement.findFirst({
                    where: {
                        achievementCategory: HALL_OF_FAME_ACHIEVEMENT_SPEC.achievementCategory,
                        achievementTier: HALL_OF_FAME_ACHIEVEMENT_SPEC.achievementTier,
                    }
                });
                if (!hofAchievement) {
                    const { id: _unusedId, ...specWithoutId } = HALL_OF_FAME_ACHIEVEMENT_SPEC;
                    hofAchievement = await tx.achievement.create({
                        data: specWithoutId
                    });
                    achievementCreated = true;
                }
            } else {
                throw err;
            }
        }
    }

    const existing = await tx.userAchievement.findUnique({
        where: {
            userId_achievementId_achievementTier: {
                userId: accomplishment.userId,
                achievementId: hofAchievement.id,
                achievementTier: hofAchievement.achievementTier,
            }
        }
    });
    if (existing) {
        return { awarded: false, alreadyAwarded: true, achievementCreated };
    }

    try {
        await tx.userAchievement.create({
            data: {
                userId: accomplishment.userId,
                achievementId: hofAchievement.id,
                achievementTier: hofAchievement.achievementTier,
                achievedDate: new Date(),
            }
        });
    } catch (err) {
        if (err?.code === 'P2002') {
            return { awarded: false, alreadyAwarded: true, achievementCreated };
        }
        throw err;
    }

    await tx.userStatistic.upsert({
        where: { userId: accomplishment.userId },
        update: { achievements: { increment: 1 } },
        create: {
            userId: accomplishment.userId,
            achievements: 1,
        }
    });

    const link = hallOfFameId ? `/hall-of-fame/${hallOfFameId}` : '/achievements';
    await createNotification(
        tx,
        accomplishment.userId,
        `Congratulations! You have been awarded the "Hall of Fame" achievement for "${accomplishment.title}".`,
        link
    );

    return { awarded: true, achievementCreated };
}

function extractHallOfFameStatusInput(body) {
    if (!body || typeof body !== 'object') {
        return { provided: false, value: null };
    }
    const keys = ['contentStatusId', 'status', 'statusName'];
    let provided = false;
    let firstNonEmpty = null;

    for (const key of keys) {
        if (!Object.prototype.hasOwnProperty.call(body, key)) continue;
        const val = body[key];
        if (val === undefined) continue;
        provided = true;
        if (val === null) continue;
        if (typeof val !== 'string') {
            throw new HallOfFameHttpError(400, 'Content status must be a string.');
        }
        const trimmed = val.trim();
        if (trimmed.length > 0 && firstNonEmpty === null) {
            firstNonEmpty = trimmed;
        }
    }

    return { provided, value: firstNonEmpty };
}

function hasDisallowedBannerChars(value) {
    for (let i = 0; i < value.length; i += 1) {
        const code = value.charCodeAt(i);
        if (code <= 0x1f || code === 0x7f) {
            return true;
        }
    }
    return /["'<>\\]/.test(value);
}

function validateHallOfFameBannerImage(rawBanner) {
    if (rawBanner === undefined || rawBanner === null) {
        return null;
    }
    if (typeof rawBanner !== 'string') {
        throw new HallOfFameHttpError(400, 'bannerImage must be a string or null.');
    }
    const trimmed = rawBanner.trim();
    if (trimmed.length === 0) {
        return null;
    }
    if (trimmed.length > 2048 || hasDisallowedBannerChars(trimmed)) {
        throw new HallOfFameHttpError(400, 'Invalid bannerImage URL or path.');
    }
    if (trimmed.startsWith('/')) {
        if (trimmed.startsWith('//') || trimmed.includes('..') || !/^\/(?:uploads|images)\//i.test(trimmed)) {
            throw new HallOfFameHttpError(400, 'Relative bannerImage paths must start with /uploads/ or /images/ without traversal.');
        }
        return trimmed;
    }
    try {
        const parsed = new URL(trimmed);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
            throw new HallOfFameHttpError(400, 'bannerImage URL must use http://, https://, or a /uploads/ or /images/ path.');
        }
        return trimmed;
    } catch (err) {
        if (err instanceof HallOfFameHttpError) throw err;
        throw new HallOfFameHttpError(400, 'Invalid bannerImage URL or path.');
    }
}

async function resolveContentStatusInput(tx, statusInput) {
    if (typeof statusInput !== 'string') {
        throw new HallOfFameHttpError(400, 'Invalid content status specified.');
    }
    const trimmed = statusInput.trim();
    if (!trimmed) {
        throw new HallOfFameHttpError(400, 'Invalid content status specified.');
    }
    const statusRecord = await tx.contentStatus.findFirst({
        where: {
            OR: [
                { id: trimmed },
                { statusName: trimmed }
            ]
        }
    });
    if (!statusRecord) {
        throw new HallOfFameHttpError(400, 'Invalid content status specified.');
    }
    return statusRecord;
}

async function resolveHallOfFamePayload(tx, body, { isUpdate }) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
        throw new HallOfFameHttpError(400, 'Invalid request payload.');
    }

    const data = {};
    let resolvedStatusRecord = null;
    let hasAccomplishmentIdField = false;

    // Title
    if (!isUpdate || body.title !== undefined) {
        if (typeof body.title !== 'string') {
            throw new HallOfFameHttpError(400, 'Title is required and must be a string.');
        }
        const trimmedTitle = body.title.trim();
        if (trimmedTitle.length < 1 || trimmedTitle.length > 200) {
            throw new HallOfFameHttpError(400, 'Title must be between 1 and 200 characters.');
        }
        data.title = trimmedTitle;
    }

    // Content
    if (!isUpdate || body.content !== undefined) {
        if (typeof body.content !== 'string') {
            throw new HallOfFameHttpError(400, 'Content is required and must be a string.');
        }
        const trimmedContent = body.content.trim();
        if (trimmedContent.length < 1) {
            throw new HallOfFameHttpError(400, 'Content cannot be empty.');
        }
        data.content = trimmedContent;
    }

    // Read Time Minutes
    if (!isUpdate || body.readTimeMinutes !== undefined) {
        if (body.readTimeMinutes === undefined || body.readTimeMinutes === null || body.readTimeMinutes === '') {
            if (!isUpdate) {
                data.readTimeMinutes = 3;
            }
        } else if (typeof body.readTimeMinutes === 'number' || typeof body.readTimeMinutes === 'string') {
            const rawReadTime = typeof body.readTimeMinutes === 'string' ? body.readTimeMinutes.trim() : body.readTimeMinutes;
            if (rawReadTime === '') {
                if (!isUpdate) {
                    data.readTimeMinutes = 3;
                }
            } else {
                const parsedReadTime = Number(rawReadTime);
                if (!Number.isInteger(parsedReadTime) || parsedReadTime < 1 || parsedReadTime > 60) {
                    throw new HallOfFameHttpError(400, 'readTimeMinutes must be a whole number between 1 and 60.');
                }
                data.readTimeMinutes = parsedReadTime;
            }
        } else {
            throw new HallOfFameHttpError(400, 'readTimeMinutes must be a whole number between 1 and 60.');
        }
    }

    // Degree Program (nullable for SEA-wide)
    if (!isUpdate || Object.prototype.hasOwnProperty.call(body, 'degreeId')) {
        const rawDegreeId = body.degreeId;
        if (
            rawDegreeId === undefined ||
            rawDegreeId === null ||
            (typeof rawDegreeId === 'string' && (rawDegreeId.trim() === '' || rawDegreeId.trim().toUpperCase() === 'SEA'))
        ) {
            data.degreeId = null;
        } else if (typeof rawDegreeId === 'string') {
            const trimmedDegreeId = rawDegreeId.trim();
            const degree = await tx.degree.findUnique({ where: { id: trimmedDegreeId } });
            if (!degree) {
                throw new HallOfFameHttpError(400, 'Invalid degreeId: degree program not found.');
            }
            data.degreeId = degree.id;
        } else {
            throw new HallOfFameHttpError(400, 'degreeId must be a string or null.');
        }
    }

    // Optional Banner Image
    if (!isUpdate || Object.prototype.hasOwnProperty.call(body, 'bannerImage')) {
        data.bannerImage = validateHallOfFameBannerImage(body.bannerImage);
    }

    // Optional Admin Notes
    if (!isUpdate || Object.prototype.hasOwnProperty.call(body, 'adminNotes')) {
        const rawNotes = body.adminNotes;
        if (rawNotes === undefined || rawNotes === null) {
            data.adminNotes = null;
        } else if (typeof rawNotes === 'string') {
            const trimmedNotes = rawNotes.trim();
            if (trimmedNotes.length > 1000) {
                throw new HallOfFameHttpError(400, 'adminNotes must be 1000 characters or fewer.');
            }
            data.adminNotes = trimmedNotes.length > 0 ? trimmedNotes : null;
        } else {
            throw new HallOfFameHttpError(400, 'adminNotes must be a string or null.');
        }
    }

    // Content Status (contentStatusId / status / statusName)
    const statusField = extractHallOfFameStatusInput(body);
    if (statusField.value !== null) {
        resolvedStatusRecord = await resolveContentStatusInput(tx, statusField.value);
        data.contentStatusId = resolvedStatusRecord.id;
    } else if (statusField.provided) {
        throw new HallOfFameHttpError(400, 'Invalid content status specified.');
    } else if (!isUpdate) {
        resolvedStatusRecord = await resolveContentStatusInput(tx, 'Pending');
        data.contentStatusId = resolvedStatusRecord.id;
    }

    // Optional Linked Accomplishment (publication-consent guard)
    if (!isUpdate || Object.prototype.hasOwnProperty.call(body, 'accomplishmentId')) {
        hasAccomplishmentIdField = true;
        const rawAccId = body.accomplishmentId;
        if (rawAccId === undefined || rawAccId === null) {
            data.accomplishmentId = null;
        } else if (typeof rawAccId === 'string') {
            const trimmedAccId = rawAccId.trim();
            if (trimmedAccId.length === 0) {
                data.accomplishmentId = null;
            } else {
                await assertConsentedAccomplishment(tx, trimmedAccId);
                data.accomplishmentId = trimmedAccId;
            }
        } else {
            throw new HallOfFameHttpError(400, 'accomplishmentId must be a string or null.');
        }
    }

    return { data, resolvedStatusRecord, hasAccomplishmentIdField };
}

// Admin GET Consented Accomplishments for Hall of Fame picker
app.get('/api/admin/accomplishments/consented', authenticateAdminToken, async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    try {
        const hasPage = req.query._page !== undefined;
        const hasPerPage = req.query._per_page !== undefined;
        const hasLimit = req.query._limit !== undefined;
        const page = hasPage ? parsePositiveIntParam(req.query._page) : undefined;
        const perPage = hasPerPage
            ? parsePositiveIntParam(req.query._per_page)
            : (hasLimit ? parsePositiveIntParam(req.query._limit) : undefined);

        if ((hasPage && Number.isNaN(page)) || (hasPerPage && Number.isNaN(perPage)) || (!hasPerPage && hasLimit && Number.isNaN(perPage))) {
            return res.status(400).json({ error: 'Invalid pagination parameters: _page, _per_page, and _limit must be positive integers' });
        }
        if (hasPerPage && hasLimit && Number.isNaN(parsePositiveIntParam(req.query._limit))) {
            return res.status(400).json({ error: 'Invalid pagination parameter: _limit must be a positive integer' });
        }

        const extractFirstString = (v) => (typeof v === 'string' ? v : (Array.isArray(v) && typeof v[0] === 'string' ? v[0] : ''));
        const rawSearch = extractFirstString(req.query.search) || extractFirstString(req.query.q);
        const trimmedSearch = rawSearch.trim();

        const baseConsentWhere = {
            publicationConsent: { in: ['full_name', 'general_terms'] }
        };

        const where = trimmedSearch
            ? {
                AND: [
                    baseConsentWhere,
                    {
                        OR: [
                            { title: { contains: trimmedSearch } },
                            { examName: { contains: trimmedSearch } },
                            { category: { categoryName: { contains: trimmedSearch } } },
                            { user: { profile: { userName: { contains: trimmedSearch } } } },
                            { user: { profile: { degree: { degreeAbbr: { contains: trimmedSearch } } } } }
                        ]
                    }
                ]
            }
            : baseConsentWhere;

        const orderBy = [{ submittedAt: 'desc' }];
        const isPaginated = page !== undefined && perPage !== undefined;

        if (isPaginated) {
            const skip = (page - 1) * perPage;
            const [items, totalItems] = await Promise.all([
                prisma.accomplishment.findMany({
                    where,
                    orderBy,
                    skip,
                    take: perPage,
                    select: adminConsentedAccomplishmentSelect
                }),
                prisma.accomplishment.count({ where })
            ]);
            const totalPages = Math.ceil(totalItems / perPage);
            return res.json({
                first: 1,
                prev: page > 1 ? page - 1 : null,
                next: page < totalPages ? page + 1 : null,
                last: totalPages,
                pages: totalPages,
                items: totalItems,
                data: items
            });
        }

        const [items, totalItems] = await Promise.all([
            prisma.accomplishment.findMany({
                where,
                orderBy,
                ...(perPage !== undefined ? { take: perPage } : {}),
                select: adminConsentedAccomplishmentSelect
            }),
            prisma.accomplishment.count({ where })
        ]);

        return res.json({
            items: totalItems,
            data: items
        });
    } catch (error) {
        console.error('Failed to fetch consented accomplishments:', error);
        return res.status(500).json({ error: 'Failed to fetch consented accomplishments' });
    }
});

// Admin GET Hall of Fame entries (with SQLite FTS5 BM25 searchContent)
app.get('/api/admin/hall-of-fame', authenticateAdminToken, async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    try {
        const hasPage = req.query._page !== undefined;
        const hasPerPage = req.query._per_page !== undefined;
        const hasLimit = req.query._limit !== undefined;
        const page = hasPage ? parsePositiveIntParam(req.query._page) : undefined;
        const perPage = hasPerPage
            ? parsePositiveIntParam(req.query._per_page)
            : (hasLimit ? parsePositiveIntParam(req.query._limit) : undefined);

        if ((hasPage && Number.isNaN(page)) || (hasPerPage && Number.isNaN(perPage)) || (!hasPerPage && hasLimit && Number.isNaN(perPage))) {
            return res.status(400).json({ error: 'Invalid pagination parameters: _page, _per_page, and _limit must be positive integers' });
        }
        if (hasPerPage && hasLimit && Number.isNaN(parsePositiveIntParam(req.query._limit))) {
            return res.status(400).json({ error: 'Invalid pagination parameter: _limit must be a positive integer' });
        }

        const whereValidationError = validateWhereQueryParam(req.query._where);
        if (whereValidationError) {
            return res.status(400).json({ error: whereValidationError });
        }

        const parseQuery = { ...req.query };
        delete parseQuery.searchContent;

        const where = parseWhere(parseQuery, 'hallOfFame');
        const explicitOrderBy = normalizeAdminHallOfFameOrderBy(parseSort(req.query._sort, req.query._order));
        const isPaginated = page !== undefined && perPage !== undefined;

        const rawSearchContent = typeof req.query.searchContent === 'string'
            ? req.query.searchContent
            : (Array.isArray(req.query.searchContent) ? String(req.query.searchContent[0] ?? '') : '');
        const trimmedSearchContent = rawSearchContent.trim();

        if (trimmedSearchContent.length > 0) {
            const ftsMatchQuery = buildFts5ColumnQuery('content', trimmedSearchContent);
            if (!ftsMatchQuery) {
                return res.json(buildAdminHallOfFameListPayload([], 0, { page, perPage }));
            }

            await ensureHallOfFameFtsReady();
            const ftsRows = await basePrisma.$queryRawUnsafe(
                'SELECT id, bm25(HallOfFameFts) AS score FROM HallOfFameFts WHERE HallOfFameFts MATCH ? ORDER BY score ASC, rowid DESC',
                ftsMatchQuery
            );

            if (!Array.isArray(ftsRows) || ftsRows.length === 0) {
                return res.json(buildAdminHallOfFameListPayload([], 0, { page, perPage }));
            }

            const rankedIds = ftsRows.map((row) => String(row.id));
            const SQLITE_IN_CHUNK_SIZE = 500;
            const buildCombinedWhere = (idSubset) => (
                Object.keys(where).length > 0
                    ? { AND: [where, { id: { in: idSubset } }] }
                    : { id: { in: idSubset } }
            );

            if (explicitOrderBy && rankedIds.length <= SQLITE_IN_CHUNK_SIZE) {
                const combinedWhere = buildCombinedWhere(rankedIds);
                if (isPaginated) {
                    const skip = (page - 1) * perPage;
                    const [items, totalItems] = await Promise.all([
                        prisma.hallOfFame.findMany({
                            where: combinedWhere,
                            orderBy: explicitOrderBy,
                            skip,
                            take: perPage,
                            include: adminHallOfFameInclude
                        }),
                        prisma.hallOfFame.count({ where: combinedWhere })
                    ]);
                    return res.json(buildAdminHallOfFameListPayload(items, totalItems, { page, perPage }));
                }
                const [items, totalItems] = await Promise.all([
                    prisma.hallOfFame.findMany({
                        where: combinedWhere,
                        orderBy: explicitOrderBy,
                        ...(perPage !== undefined ? { take: perPage } : {}),
                        include: adminHallOfFameInclude
                    }),
                    prisma.hallOfFame.count({ where: combinedWhere })
                ]);
                return res.json(buildAdminHallOfFameListPayload(items, totalItems, { page, perPage }));
            }

            // Collect matched IDs in safe SQLite bind-parameter chunks
            const matchedIdSet = new Set();
            for (let i = 0; i < rankedIds.length; i += SQLITE_IN_CHUNK_SIZE) {
                const chunk = rankedIds.slice(i, i + SQLITE_IN_CHUNK_SIZE);
                const chunkRows = await prisma.hallOfFame.findMany({
                    where: buildCombinedWhere(chunk),
                    select: { id: true }
                });
                for (const row of chunkRows) {
                    matchedIdSet.add(row.id);
                }
            }

            if (explicitOrderBy) {
                const filteredIds = Array.from(matchedIdSet);
                if (filteredIds.length === 0) {
                    return res.json(buildAdminHallOfFameListPayload([], 0, { page, perPage }));
                }
                // Re-query ordered if filtered subset fits in a single IN clause; otherwise sort via chunked hydration
                if (filteredIds.length <= SQLITE_IN_CHUNK_SIZE) {
                    const filteredWhere = { id: { in: filteredIds } };
                    const totalItems = filteredIds.length;
                    const items = await prisma.hallOfFame.findMany({
                        where: filteredWhere,
                        orderBy: explicitOrderBy,
                        ...(isPaginated ? { skip: (page - 1) * perPage, take: perPage } : (perPage !== undefined ? { take: perPage } : {})),
                        include: adminHallOfFameInclude
                    });
                    return res.json(buildAdminHallOfFameListPayload(items, totalItems, { page, perPage }));
                }
            }

            // Preserve BM25 relevance order when no explicit column sort overrides it
            const orderedMatchedIds = rankedIds.filter((id) => matchedIdSet.has(id));

            const totalItems = orderedMatchedIds.length;
            let pageIds;
            if (isPaginated) {
                const skip = (page - 1) * perPage;
                pageIds = orderedMatchedIds.slice(skip, skip + perPage);
            } else if (perPage !== undefined) {
                pageIds = orderedMatchedIds.slice(0, perPage);
            } else {
                pageIds = orderedMatchedIds;
            }

            if (pageIds.length === 0) {
                return res.json(buildAdminHallOfFameListPayload([], totalItems, { page, perPage }));
            }

            const hydratedById = new Map();
            for (let i = 0; i < pageIds.length; i += SQLITE_IN_CHUNK_SIZE) {
                const chunk = pageIds.slice(i, i + SQLITE_IN_CHUNK_SIZE);
                const hydrated = await prisma.hallOfFame.findMany({
                    where: { id: { in: chunk } },
                    include: adminHallOfFameInclude
                });
                for (const entry of hydrated) {
                    hydratedById.set(entry.id, entry);
                }
            }
            const orderedItems = pageIds.map((id) => hydratedById.get(id)).filter(Boolean);

            return res.json(buildAdminHallOfFameListPayload(orderedItems, totalItems, { page, perPage }));
        }

        const orderBy = explicitOrderBy || [{ createdAt: 'desc' }];

        if (isPaginated) {
            const skip = (page - 1) * perPage;
            const [items, totalItems] = await Promise.all([
                prisma.hallOfFame.findMany({
                    where,
                    orderBy,
                    skip,
                    take: perPage,
                    include: adminHallOfFameInclude
                }),
                prisma.hallOfFame.count({ where })
            ]);
            return res.json(buildAdminHallOfFameListPayload(items, totalItems, { page, perPage }));
        }

        const [items, totalItems] = await Promise.all([
            prisma.hallOfFame.findMany({
                where,
                orderBy,
                ...(perPage !== undefined ? { take: perPage } : {}),
                include: adminHallOfFameInclude
            }),
            prisma.hallOfFame.count({ where })
        ]);
        return res.json(buildAdminHallOfFameListPayload(items, totalItems, { page, perPage }));
    } catch (error) {
        console.error('Failed to fetch admin Hall of Fame entries:', error);
        if (
            error.name === 'PrismaClientValidationError' ||
            error.code?.startsWith('P20') ||
            (error.name === 'PrismaClientUnknownRequestError' && /skip|take|AssertionError|out of range|overflow/i.test(error.message || ''))
        ) {
            return res.status(400).json({ error: `Invalid query parameters: ${error.message}` });
        }
        return res.status(500).json({ error: 'Failed to fetch admin Hall of Fame entries' });
    }
});

// Admin POST Hall of Fame entry
app.post('/api/admin/hall-of-fame', authenticateAdminToken, contentLimiter, async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    try {
        await ensureHallOfFameFtsReady();
        const effectiveAdminId = getAdminId(req);

        const { created, achievementCreated } = await basePrisma.$transaction(async (tx) => {
            const { data, resolvedStatusRecord } = await resolveHallOfFamePayload(tx, req.body, { isUpdate: false });
            const entry = await tx.hallOfFame.create({
                data: {
                    ...data,
                    adminId: effectiveAdminId || null,
                    reviewDate: new Date(),
                },
                include: adminHallOfFameInclude
            });

            let createdAchievement = false;
            if (resolvedStatusRecord?.statusName === 'Approved' && entry.accomplishmentId) {
                const awardRes = await awardHallOfFameAchievement(tx, entry.accomplishmentId, entry.id);
                createdAchievement = Boolean(awardRes?.achievementCreated);
            }

            return { created: entry, achievementCreated: createdAchievement };
        });

        invalidateFeedCache('hallOfFame');
        if (achievementCreated) {
            invalidateFeedCache('achievement');
        }

        return res.status(201).json(formatAdminHallOfFame(created));
    } catch (error) {
        if (error instanceof HallOfFameHttpError) {
            return res.status(error.statusCode).json({ error: error.message });
        }
        console.error('Failed to create Hall of Fame entry:', error);
        return res.status(500).json({ error: 'Failed to create Hall of Fame entry' });
    }
});

// Admin PATCH / PUT Hall of Fame entry
const handleAdminUpdateHallOfFame = async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    try {
        await ensureHallOfFameFtsReady();
        const { id } = req.params;
        const effectiveAdminId = getAdminId(req);

        const result = await basePrisma.$transaction(async (tx) => {
            const existing = await tx.hallOfFame.findUnique({
                where: { id },
                include: { status: true }
            });
            if (!existing) return null;

            const { data, resolvedStatusRecord } = await resolveHallOfFamePayload(tx, req.body, { isUpdate: true });
            const effectiveStatusName = resolvedStatusRecord?.statusName || existing.status?.statusName;
            const effectiveAccomplishmentId = Object.prototype.hasOwnProperty.call(data, 'accomplishmentId')
                ? data.accomplishmentId
                : existing.accomplishmentId;

            // Defensive consent check whenever resulting entry is Approved with a linked accomplishment
            if (effectiveStatusName === 'Approved' && effectiveAccomplishmentId) {
                await assertConsentedAccomplishment(tx, effectiveAccomplishmentId);
            }

            const updateData = {
                ...data,
                reviewDate: new Date(),
                ...(effectiveAdminId ? { adminId: effectiveAdminId } : {}),
            };

            const updated = await tx.hallOfFame.update({
                where: { id },
                data: updateData,
                include: adminHallOfFameInclude
            });

            let createdAchievement = false;
            if (updated.status?.statusName === 'Approved' && updated.accomplishmentId) {
                const awardRes = await awardHallOfFameAchievement(tx, updated.accomplishmentId, updated.id);
                createdAchievement = Boolean(awardRes?.achievementCreated);
            }

            return { updated, achievementCreated: createdAchievement };
        });

        if (!result) {
            return res.status(404).json({ error: 'Hall of Fame entry not found' });
        }

        invalidateFeedCache('hallOfFame');
        if (result.achievementCreated) {
            invalidateFeedCache('achievement');
        }

        return res.json(formatAdminHallOfFame(result.updated));
    } catch (error) {
        if (error instanceof HallOfFameHttpError) {
            return res.status(error.statusCode).json({ error: error.message });
        }
        console.error('Failed to update Hall of Fame entry:', error);
        return res.status(500).json({ error: 'Failed to update Hall of Fame entry' });
    }
};
app.patch('/api/admin/hall-of-fame/:id', authenticateAdminToken, handleAdminUpdateHallOfFame);
app.put('/api/admin/hall-of-fame/:id', authenticateAdminToken, handleAdminUpdateHallOfFame);

// Admin Update Hall of Fame status
const handleAdminUpdateHallOfFameStatus = async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    try {
        const { id } = req.params;
        const { adminNotes } = req.body || {};
        const statusField = extractHallOfFameStatusInput(req.body);
        const statusInput = statusField.value;

        if (!statusInput) {
            return res.status(400).json({ error: 'Target content status is required.' });
        }
        if (adminNotes !== undefined && adminNotes !== null && typeof adminNotes !== 'string') {
            return res.status(400).json({ error: 'adminNotes must be a string or null.' });
        }
        if (typeof adminNotes === 'string' && adminNotes.trim().length > 1000) {
            return res.status(400).json({ error: 'adminNotes must be 1000 characters or fewer.' });
        }

        const effectiveAdminId = getAdminId(req);

        const result = await basePrisma.$transaction(async (tx) => {
            const targetStatus = await resolveContentStatusInput(tx, statusInput);
            const existing = await tx.hallOfFame.findUnique({
                where: { id },
                include: { status: true }
            });
            if (!existing) return null;

            if (targetStatus.statusName === 'Approved' && existing.accomplishmentId) {
                await assertConsentedAccomplishment(tx, existing.accomplishmentId);
            }

            const updateData = {
                contentStatusId: targetStatus.id,
                reviewDate: new Date(),
                ...(effectiveAdminId ? { adminId: effectiveAdminId } : {}),
            };
            if (adminNotes !== undefined) {
                updateData.adminNotes = adminNotes && adminNotes.trim() ? adminNotes.trim() : null;
            }

            const updated = await tx.hallOfFame.update({
                where: { id },
                data: updateData,
                include: adminHallOfFameInclude
            });

            let createdAchievement = false;
            if (targetStatus.statusName === 'Approved' && updated.accomplishmentId) {
                const awardRes = await awardHallOfFameAchievement(tx, updated.accomplishmentId, updated.id);
                createdAchievement = Boolean(awardRes?.achievementCreated);
            }

            return { updated, achievementCreated: createdAchievement };
        });

        if (!result) {
            return res.status(404).json({ error: 'Hall of Fame entry not found' });
        }

        invalidateFeedCache('hallOfFame');
        if (result.achievementCreated) {
            invalidateFeedCache('achievement');
        }

        return res.json(formatAdminHallOfFame(result.updated));
    } catch (error) {
        if (error instanceof HallOfFameHttpError) {
            return res.status(error.statusCode).json({ error: error.message });
        }
        console.error('Failed to update Hall of Fame status:', error);
        return res.status(500).json({ error: 'Failed to update Hall of Fame status' });
    }
};
app.patch('/api/admin/hall-of-fame/:id/status', authenticateAdminToken, handleAdminUpdateHallOfFameStatus);
app.post('/api/admin/hall-of-fame/:id/status', authenticateAdminToken, handleAdminUpdateHallOfFameStatus);
app.put('/api/admin/hall-of-fame/:id/status', authenticateAdminToken, handleAdminUpdateHallOfFameStatus);

const ADMIN_DASHBOARD_CACHE_TTL_MS = 20 * 1000;
let adminDashboardStatsCache = null;
let adminDashboardStatsInFlight = null;

async function computeAdminDashboardStats() {
    const RECENT_ACTIVITY_LENGTH = 24;
    const [
        pendingUsersCount,
        officialUsersCount,
        regularUsersCount,
        suspendedUsersCount,
        bannedUsersCount,
        totalUsersCount,
        pendingBulletinsCount,
        flaggedBulletinsCount,
        approvedBulletinsCount,
        pendingEventsCount,
        approvedEventsCount,
        reviewAccomplishmentsCount,
        completedDonations,
        recentUsers,
        recentBulletins,
        recentEvents,
        recentDonations,
        recentAccomplishments,
        allProfiles
    ] = await Promise.all([
        prisma.user.count({ where: { userStatus: { statusName: 'Pending' } } }),
        prisma.user.count({ where: { userStatus: { statusName: 'Official' } } }),
        prisma.user.count({ where: { userStatus: { statusName: 'Regular' } } }),
        prisma.user.count({ where: { userStatus: { statusName: 'Suspended' } } }),
        prisma.user.count({ where: { userStatus: { statusName: 'Banned' } } }),
        prisma.user.count(),
        prisma.bulletin.count({ where: { status: { statusName: 'Pending' } } }),
        prisma.bulletin.count({ where: { status: { statusName: 'Flagged' } } }),
        prisma.bulletin.count({
            where: {
                status: { statusName: 'Approved' },
                author: { userStatus: { statusName: { not: 'Banned' } } }
            }
        }),
        prisma.event.count({ where: { status: { statusName: 'Pending' } } }),
        prisma.event.count({
            where: {
                status: { statusName: 'Approved' },
                author: { userStatus: { statusName: { not: 'Banned' } } }
            }
        }),
        prisma.accomplishment.count({ where: { status: { statusName: 'Review' } } }),
        prisma.donation.findMany({ where: { status: { statusName: 'Completed' } } }),
        prisma.user.findMany({
            take: RECENT_ACTIVITY_LENGTH,
            orderBy: { statistics: { dateRegistered: 'desc' } },
            include: { profile: true, userStatus: true, statistics: true }
        }),
        prisma.bulletin.findMany({
            take: RECENT_ACTIVITY_LENGTH,
            orderBy: { bulletinDate: 'desc' },
            include: { author: { include: { profile: true } }, status: true }
        }),
        prisma.event.findMany({
            take: RECENT_ACTIVITY_LENGTH,
            orderBy: { eventDate: 'desc' },
            include: { author: { include: { profile: true } }, status: true }
        }),
        prisma.donation.findMany({
            take: RECENT_ACTIVITY_LENGTH,
            orderBy: { donationDate: 'desc' },
            include: { status: true, user: { include: { profile: true } } }
        }),
        prisma.accomplishment.findMany({
            take: RECENT_ACTIVITY_LENGTH,
            orderBy: { submittedAt: 'desc' },
            include: { user: { include: { profile: true } }, status: true }
        }),
        prisma.user.findMany({
            where: {
                userStatus: {
                    statusName: { notIn: ['Banned', 'Deactivated', 'Pending'] }
                }
            },
            select: {
                profile: {
                    select: {
                        birthday: true,
                        degree: {
                            select: {
                                degreeName: true,
                                degreeAbbr: true
                            }
                        }
                    }
                },
                profileStatus: { select: { statusName: true } },
                userStatus: { select: { statusName: true } }
            }
        })
    ]);

    let babyBoomers = 0;
    let genX = 0;
    let millennials = 0;
    let genZ = 0;

    let profilePublic = 0;
    let profileConnections = 0;
    let profilePrivate = 0;

    const excludedStatuses = ['banned', 'deactivated', 'pending'];
    const degreeCounts = {};

    (allProfiles || []).forEach(u => {
        const userStatusName = (u.userStatus?.statusName || '').toLowerCase().trim();
        if (excludedStatuses.includes(userStatusName)) {
            return;
        }

        // Demographics based only on non-blank birthdays for active users
        if (u.profile && u.profile.birthday) {
            const bDate = new Date(u.profile.birthday);
            if (!isNaN(bDate.getTime())) {
                const birthYear = bDate.getFullYear();
                if (birthYear <= 1964) babyBoomers++;
                else if (birthYear >= 1965 && birthYear <= 1980) genX++;
                else if (birthYear >= 1981 && birthYear <= 1996) millennials++;
                else if (birthYear >= 1997) genZ++;
            }
        }

        // Profile status counts for active users
        const statusName = u.profileStatus?.statusName;
        if (statusName === 'Public') profilePublic++;
        else if (statusName === 'Connections Only') profileConnections++;
        else if (statusName === 'Private') profilePrivate++;

        // Degree program distribution for active users
        if (u.profile?.degree) {
            const deg = u.profile.degree;
            const abbr = deg.degreeAbbr || deg.degreeName || 'Other';
            const fullName = deg.degreeName || abbr;

            if (!degreeCounts[abbr]) {
                degreeCounts[abbr] = { fullName, count: 0 };
            }
            degreeCounts[abbr].count += 1;
        }
    });

    const degreeDistribution = Object.entries(degreeCounts)
        .map(([name, info]) => ({
            name,
            fullName: info.fullName,
            value: info.count
        }))
        .sort((a, b) => b.value - a.value);

    const donationsTotal = (completedDonations || []).reduce((sum, d) => sum + (d.donationAmount || 0), 0);
    // Only set name as Anonymous if donation is not tied to any account
    const activeDonorsSet = new Set(
        (completedDonations || []).map(d => d.userId || 'Anonymous')
    );

    const activities = [];

    (recentUsers || []).forEach(u => {
        const regDate = u.statistics?.dateRegistered ? new Date(u.statistics.dateRegistered) : new Date();
        activities.push({
            id: `user-${u.id}`,
            action: 'Registered for an account',
            user: u.profile?.userName || 'New User',
            time: regDate.toLocaleDateString(),
            timestamp: regDate.getTime(),
            type: 'user'
        });
    });

    (recentBulletins || []).forEach(b => {
        const dateObj = new Date(b.bulletinDate);
        activities.push({
            id: `bulletin-${b.id}`,
            action: `Submitted bulletin "${b.title}"`,
            user: b.author?.profile?.userName || 'Alumni Member',
            time: dateObj.toLocaleDateString(),
            timestamp: dateObj.getTime(),
            type: 'content'
        });
    });

    (recentEvents || []).forEach(e => {
        const dateObj = new Date(e.eventDate);
        activities.push({
            id: `event-${e.id}`,
            action: `Proposed event "${e.title}"`,
            user: e.author?.profile?.userName || 'Alumni Member',
            time: dateObj.toLocaleDateString(),
            timestamp: dateObj.getTime(),
            type: 'event'
        });
    });

    (recentDonations || []).forEach(d => {
        const donorName = d.userId === 'Anonymous' || !d.userId ? 'Anonymous' : (d.user?.profile?.userName || 'Registered user');
        const dateObj = new Date(d.donationDate);
        const amountFormatted = new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP' }).format(d.donationAmount || 0);
        activities.push({
            id: `donation-${d.id}`,
            action: `Donated ${amountFormatted}`,
            user: donorName,
            time: dateObj.toLocaleDateString(),
            timestamp: dateObj.getTime(),
            type: 'donation'
        });
    });

    (recentAccomplishments || []).forEach(a => {
        const dateObj = new Date(a.submittedAt);
        activities.push({
            id: `accomplishment-${a.id}`,
            action: `Submitted accomplishment "${a.title}"`,
            user: a.user?.profile?.userName || 'Alumni Member',
            time: dateObj.toLocaleDateString(),
            timestamp: dateObj.getTime(),
            type: 'accomplishment'
        });
    });

    activities.sort((a, b) => b.timestamp - a.timestamp);

    return {
        pendingUsers: pendingUsersCount,
        officialUsers: officialUsersCount,
        regularUsers: regularUsersCount,
        suspendedUsers: suspendedUsersCount,
        bannedUsers: bannedUsersCount,
        totalUsers: totalUsersCount,
        demographics: {
            babyBoomers,
            genX,
            millennials,
            genZ,
            profileStatus: {
                public: profilePublic,
                connections: profileConnections,
                private: profilePrivate
            },
            degreeDistribution
        },
        degreeDistribution,
        pendingBulletins: pendingBulletinsCount,
        flaggedBulletins: flaggedBulletinsCount,
        approvedBulletins: approvedBulletinsCount,
        pendingEvents: pendingEventsCount,
        approvedEvents: approvedEventsCount,
        reviewAccomplishments: reviewAccomplishmentsCount,
        donationsTotal,
        activeDonorsCount: activeDonorsSet.size,
        recentActivity: activities.slice(0, RECENT_ACTIVITY_LENGTH)
    };
}

// Admin GET Dashboard Stats (short 20s in-memory TTL + stampede deduplication)
app.get('/api/admin/dashboard-stats', authenticateAdminToken, async (req, res) => {
    try {
        const now = Date.now();
        if (adminDashboardStatsCache && (now - adminDashboardStatsCache.timestamp) < ADMIN_DASHBOARD_CACHE_TTL_MS) {
            return sendCachedJsonPayload(req, res, adminDashboardStatsCache, 'private, max-age=20', 'HIT');
        }

        if (!adminDashboardStatsInFlight) {
            adminDashboardStatsInFlight = computeAdminDashboardStats()
                .then((payload) => {
                    const body = JSON.stringify(payload);
                    const hash = crypto.createHash('md5').update(body).digest('hex');
                    const entry = { status: 200, body, etag: `W/"${hash}"`, hash, timestamp: Date.now() };
                    adminDashboardStatsCache = entry;
                    return entry;
                })
                .finally(() => {
                    adminDashboardStatsInFlight = null;
                });
        }

        const entry = await adminDashboardStatsInFlight;
        return sendCachedJsonPayload(req, res, entry, 'private, max-age=20', 'MISS');
    } catch (error) {
        console.error('Failed to fetch dashboard stats:', error);
        res.status(500).json({ error: 'Failed to fetch dashboard stats' });
    }
});


const adminUserListSelect = {
    id: true,
    currentRecordId: true,
    userStatus: { select: { id: true, statusName: true } },
    profile: {
        select: {
            userName: true,
            email: true,
            batch: true,
            degree: { select: { id: true, degreeName: true, degreeAbbr: true } }
        }
    }
};

const SQLITE_IN_CHUNK_SIZE = 500;

function chunkIds(ids, chunkSize = SQLITE_IN_CHUNK_SIZE) {
    const unique = Array.from(new Set(ids.filter(Boolean)));
    const chunks = [];
    for (let i = 0; i < unique.length; i += chunkSize) {
        chunks.push(unique.slice(i, i + chunkSize));
    }
    return chunks;
}

function parsePositiveIntParam(raw) {
    if (typeof raw !== 'string') return NaN;
    const trimmed = raw.trim();
    if (!/^[1-9]\d*$/.test(trimmed)) return NaN;
    const parsed = Number(trimmed);
    return Number.isSafeInteger(parsed) ? parsed : NaN;
}

async function attachCurrentRecords(users) {
    const recIdChunks = chunkIds(users.map(u => u.currentRecordId));
    const recordsMap = new Map();
    for (const chunk of recIdChunks) {
        const recs = await prisma.record.findMany({
            where: { id: { in: chunk } },
            select: { id: true, dateCreated: true, dateExpires: true, description: true }
        });
        for (const r of recs) {
            recordsMap.set(r.id, r);
        }
    }
    return users.map(u => {
        const rec = u.currentRecordId ? recordsMap.get(u.currentRecordId) : undefined;
        return {
            ...u,
            records: rec ? [rec] : []
        };
    });
}

async function attachVerifiedAccomplishments(users) {
    const userIdChunks = chunkIds(users.map(u => u.id));
    const accByUser = new Map();
    for (const chunk of userIdChunks) {
        const verifiedRows = await prisma.accomplishment.findMany({
            where: {
                userId: { in: chunk },
                status: { statusName: 'Verified' }
            },
            select: {
                id: true,
                userId: true,
                title: true,
                isBoardExam: true,
                examName: true,
                examYear: true,
                boardRank: true,
                boardRating: true
            },
            orderBy: [
                { boardRank: 'asc' },
                { examYear: 'desc' },
                { submittedAt: 'desc' }
            ]
        });
        for (const row of verifiedRows) {
            if (!accByUser.has(row.userId)) {
                accByUser.set(row.userId, []);
            }
            accByUser.get(row.userId).push(row);
        }
    }
    return users.map(u => ({
        ...u,
        accomplishments: accByUser.get(u.id) || []
    }));
}

function enforceVerifiedAccomplishmentsFilter(node) {
    if (Array.isArray(node)) {
        return node.map(item => enforceVerifiedAccomplishmentsFilter(item));
    }
    if (!node || typeof node !== 'object') {
        return node;
    }
    const result = {};
    for (const [key, val] of Object.entries(node)) {
        if (key === 'accomplishments' && val && typeof val === 'object' && !Array.isArray(val)) {
            const relFilter = {};
            for (const op of ['some', 'every', 'none']) {
                if (val[op] && typeof val[op] === 'object') {
                    const inner = enforceVerifiedAccomplishmentsFilter(val[op]);
                    relFilter[op] = {
                        AND: [
                            { status: { statusName: 'Verified' } },
                            inner
                        ]
                    };
                }
            }
            result[key] = Object.keys(relFilter).length > 0
                ? relFilter
                : { some: { status: { statusName: 'Verified' } } };
        } else {
            result[key] = enforceVerifiedAccomplishmentsFilter(val);
        }
    }
    return result;
}

// Admin GET Users (slim projection + single current record + grantedDate sorting + verified board profiling)
app.get('/api/admin/users', authenticateAdminToken, async (req, res) => {
    try {
        const hasPage = req.query._page !== undefined;
        const hasPerPage = req.query._per_page !== undefined;
        const hasLimit = req.query._limit !== undefined;
        const page = hasPage ? parsePositiveIntParam(req.query._page) : undefined;
        const perPage = hasPerPage
            ? parsePositiveIntParam(req.query._per_page)
            : (hasLimit ? parsePositiveIntParam(req.query._limit) : undefined);

        if ((hasPage && Number.isNaN(page)) || (hasPerPage && Number.isNaN(perPage)) || (!hasPerPage && hasLimit && Number.isNaN(perPage))) {
            return res.status(400).json({ error: 'Invalid pagination parameters: _page and _per_page must be positive integers' });
        }

        const cleanQuery = { ...req.query };
        const rawBoardFilter = String(cleanQuery._boardFilter ?? cleanQuery.boardFilter ?? '').trim();
        const rawExamKeyword = String(cleanQuery._examKeyword ?? cleanQuery.examKeyword ?? '').trim();
        const rawIncludeBoardPerformance = String(
            cleanQuery._includeBoardPerformance ?? cleanQuery.includeBoardPerformance ?? ''
        ).trim().toLowerCase();
        const includeBoardPerformance =
            rawIncludeBoardPerformance === 'true' || rawIncludeBoardPerformance === '1';
        delete cleanQuery._boardFilter;
        delete cleanQuery.boardFilter;
        delete cleanQuery._examKeyword;
        delete cleanQuery.examKeyword;
        delete cleanQuery._includeBoardPerformance;
        delete cleanQuery.includeBoardPerformance;

        const parsedWhere = parseWhere(cleanQuery, 'user');
        let where = enforceVerifiedAccomplishmentsFilter(parsedWhere);

        const boardConditions = [];
        if (rawBoardFilter === 'board_passers') {
            boardConditions.push({ isBoardExam: true });
        } else if (rawBoardFilter === 'topnotchers') {
            boardConditions.push({ isBoardExam: true, boardRank: { lte: 10 } });
        } else if (rawBoardFilter === 'verified_accomplishments') {
            // Scoped to Verified accomplishments below
        } else if (rawExamKeyword) {
            boardConditions.push({ isBoardExam: true });
        }

        if (rawExamKeyword) {
            boardConditions.push({
                OR: [
                    { examName: { contains: rawExamKeyword } },
                    { title: { contains: rawExamKeyword } }
                ]
            });
        }

        if (
            rawBoardFilter === 'board_passers' ||
            rawBoardFilter === 'topnotchers' ||
            rawBoardFilter === 'verified_accomplishments' ||
            rawExamKeyword
        ) {
            const verifiedFilter = {
                accomplishments: {
                    some: {
                        AND: [
                            { status: { statusName: 'Verified' } },
                            ...boardConditions
                        ]
                    }
                }
            };
            where = Object.keys(where).length > 0 ? { AND: [where, verifiedFilter] } : verifiedFilter;
        }

        const isPaginated = page !== undefined && perPage !== undefined;

        const rawSort = typeof req.query._sort === 'string' ? req.query._sort.trim() : '';
        const isGrantedDateSort = rawSort === 'grantedDate' || rawSort === '-grantedDate';
        const grantedDateDesc = rawSort === '-grantedDate';

        if (isGrantedDateSort) {
            const matchingUsers = await prisma.user.findMany({
                where,
                select: { id: true, currentRecordId: true }
            });
            const allRecIdChunks = chunkIds(matchingUsers.map(u => u.currentRecordId));
            const dateMap = new Map();
            for (const chunk of allRecIdChunks) {
                const recDates = await prisma.record.findMany({
                    where: { id: { in: chunk } },
                    select: { id: true, dateCreated: true }
                });
                for (const r of recDates) {
                    dateMap.set(r.id, r.dateCreated ? new Date(r.dateCreated).getTime() : 0);
                }
            }

            matchingUsers.sort((a, b) => {
                const ta = a.currentRecordId ? (dateMap.get(a.currentRecordId) ?? 0) : 0;
                const tb = b.currentRecordId ? (dateMap.get(b.currentRecordId) ?? 0) : 0;
                if (ta !== tb) return grantedDateDesc ? tb - ta : ta - tb;
                return a.id.localeCompare(b.id);
            });

            const totalItems = matchingUsers.length;
            const targetIds = isPaginated
                ? matchingUsers.slice((page - 1) * perPage, page * perPage).map(u => u.id)
                : (perPage !== undefined ? matchingUsers.slice(0, perPage).map(u => u.id) : matchingUsers.map(u => u.id));

            const userById = new Map();
            for (const chunk of chunkIds(targetIds)) {
                const fetchedUsers = await prisma.user.findMany({
                    where: { id: { in: chunk } },
                    select: adminUserListSelect
                });
                for (const u of fetchedUsers) {
                    userById.set(u.id, u);
                }
            }
            const orderedUsers = targetIds.map(id => userById.get(id)).filter(Boolean);
            const enrichedWithRecords = await attachCurrentRecords(orderedUsers);
            const enriched = includeBoardPerformance
                ? await attachVerifiedAccomplishments(enrichedWithRecords)
                : enrichedWithRecords;

            if (isPaginated) {
                const totalPages = Math.ceil(totalItems / perPage);
                return res.json({
                    first: 1,
                    prev: page > 1 ? page - 1 : null,
                    next: page < totalPages ? page + 1 : null,
                    last: totalPages,
                    pages: totalPages,
                    items: totalItems,
                    data: formatOutput('user', enriched)
                });
            }
            return res.json(formatOutput('user', enriched));
        }

        const orderBy = parseSort(req.query._sort);
        if (isPaginated) {
            const skip = (page - 1) * perPage;
            const [users, totalItems] = await Promise.all([
                prisma.user.findMany({
                    where,
                    orderBy,
                    skip,
                    take: perPage,
                    select: adminUserListSelect
                }),
                prisma.user.count({ where })
            ]);
            const enrichedWithRecords = await attachCurrentRecords(users);
            const enriched = includeBoardPerformance
                ? await attachVerifiedAccomplishments(enrichedWithRecords)
                : enrichedWithRecords;
            const totalPages = Math.ceil(totalItems / perPage);
            return res.json({
                first: 1,
                prev: page > 1 ? page - 1 : null,
                next: page < totalPages ? page + 1 : null,
                last: totalPages,
                pages: totalPages,
                items: totalItems,
                data: formatOutput('user', enriched)
            });
        }

        const users = await prisma.user.findMany({
            where,
            orderBy,
            ...(perPage !== undefined && { take: perPage }),
            select: adminUserListSelect
        });
        const enrichedWithRecords = await attachCurrentRecords(users);
        const enriched = includeBoardPerformance
            ? await attachVerifiedAccomplishments(enrichedWithRecords)
            : enrichedWithRecords;
        return res.json(formatOutput('user', enriched));
    } catch (error) {
        console.error('Failed to fetch admin users:', error);
        if (
            error.name === 'PrismaClientValidationError' ||
            error.code?.startsWith('P20') ||
            (error.name === 'PrismaClientUnknownRequestError' && /skip|take|AssertionError|out of range|overflow/i.test(error.message || ''))
        ) {
            return res.status(400).json({ error: `Invalid query parameters: ${error.message}` });
        }
        res.status(500).json({ error: 'Failed to fetch admin users' });
    }
});

// Admin POST Create User
app.post('/api/admin/users', authenticateAdminToken, async (req, res) => {
    const { fullName, email, password, degreeId, batch, gender, userStatusId, reason } = req.body;
    try {
        if (!fullName || !email || !password || !degreeId) {
            return res.status(400).json({ error: 'Full name, email, password, and degree program are required.' });
        }

        const existingUser = await prisma.userAuth.findUnique({ where: { email } });
        if (existingUser) {
            return res.status(400).json({ error: 'Email is already registered.' });
        }

        let targetStatusId = userStatusId;
        if (!targetStatusId) {
            const regularStatus = await prisma.userStatus.findFirst({ where: { statusName: 'Regular' } });
            targetStatusId = regularStatus?.id;
        }

        const defaultProfileStatus = await prisma.profileStatus.findFirst({ where: { statusName: 'Connections Only' } });
        if (!targetStatusId || !defaultProfileStatus) {
            return res.status(500).json({ error: 'Missing configuration statuses' });
        }

        const passwordHash = await bcrypt.hash(password, 10);
        const userId = uuidv4();
        const effectiveAdminId = getAdminId(req);

        const createdUser = await prisma.$transaction(async (tx) => {
            const newUser = await tx.user.create({
                data: {
                    id: userId,
                    profileStatusId: defaultProfileStatus.id,
                    userStatusId: targetStatusId,
                    auth: {
                        create: {
                            email,
                            passwordHash,
                        }
                    },
                    profile: {
                        create: {
                            userName: fullName,
                            email,
                            degreeId,
                            batch: batch ? parseInt(batch, 10) : null,
                            profileImage: "/images/engineer.png",
                            gender: gender || null
                        }
                    },
                    statistics: {
                        create: {}
                    },
                    records: {
                        create: {
                            userStatusId: targetStatusId,
                            description: reason || "Account created by Admin",
                            adminId: effectiveAdminId
                        }
                    }
                },
                include: {
                    records: true
                }
            });

            const record = newUser.records[0];
            await tx.user.update({
                where: { id: userId },
                data: { currentRecordId: record.id }
            });

            return tx.user.findUnique({
                where: { id: userId },
                include: defaultIncludes['user']
            });
        });

        res.status(201).json(formatOutput('user', createdUser));
    } catch (error) {
        console.error('Failed to create user by admin:', error);
        res.status(500).json({ error: 'Failed to create user' });
    }
});

// Admin Update User Status & Record
const handleAdminUpdateUserStatus = async (req, res) => {
    const { id } = req.params;
    const { userStatusId, statusName, reason, expiryDate } = req.body;
    try {
        let statusObj = null;
        if (userStatusId) {
            statusObj = await prisma.userStatus.findUnique({ where: { id: userStatusId } });
        } else if (statusName) {
            statusObj = await prisma.userStatus.findFirst({ where: { statusName } });
        }

        if (!statusObj) {
            return res.status(400).json({ error: 'Invalid user status specified' });
        }

        if (statusObj.statusName === 'Suspended' && !expiryDate) {
            return res.status(400).json({ error: 'Expiry date is required for suspending a user' });
        }

        const dateExpires = expiryDate ? new Date(expiryDate) : null;
        const description = reason || `Status updated to ${statusObj.statusName}`;
        const effectiveAdminId = getAdminId(req);

        const updatedUser = await prisma.$transaction(async (tx) => {
            const record = await tx.record.create({
                data: {
                    userId: id,
                    userStatusId: statusObj.id,
                    description,
                    dateExpires,
                    adminId: effectiveAdminId
                }
            });

            await tx.user.update({
                where: { id },
                data: {
                    userStatusId: statusObj.id,
                    currentRecordId: record.id
                }
            });

            // Handle Verified achievement (Category 10001)
            const achievements = await tx.achievement.findMany();
            const verifiedAch = achievements.find(a => a.achievementCategory === 10001);
            if (verifiedAch) {
                if (statusObj.statusName === 'Official') {
                    const existing = await tx.userAchievement.findFirst({
                        where: { userId: id, achievementId: verifiedAch.id }
                    });
                    if (!existing) {
                        await tx.userAchievement.create({
                            data: {
                                userId: id,
                                achievementId: verifiedAch.id,
                                achievementTier: 1,
                                achievedDate: new Date().toISOString()
                            }
                        });
                    }
                } else {
                    await tx.userAchievement.deleteMany({
                        where: { userId: id, achievementId: verifiedAch.id }
                    });
                }
            }

            if (statusObj.statusName === 'Suspended') {
                await createNotification(tx, id, "You have been suspended from posting.", null);
            }

            return tx.user.findUnique({
                where: { id },
                include: defaultIncludes['user']
            });
        });

        res.json(formatOutput('user', updatedUser));
    } catch (error) {
        console.error('Failed to update user status:', error);
        res.status(500).json({ error: 'Failed to update user status' });
    }
};
app.post('/api/admin/users/:id/status', authenticateAdminToken, handleAdminUpdateUserStatus);
app.patch('/api/admin/users/:id/status', authenticateAdminToken, handleAdminUpdateUserStatus);
app.put('/api/admin/users/:id/status', authenticateAdminToken, handleAdminUpdateUserStatus);

// =======================
// GENERIC FALLBACK CRUD ROUTER (COMPATIBILITY ENGINE)
// =======================
// Add new tables here
const tableToModel = {
    degrees: 'degree',
    degree: 'degree',
    connectionstatuses: 'connectionStatus',
    connectionstatus: 'connectionStatus',
    connectionStatuses: 'connectionStatus',
    connectionStatus: 'connectionStatus',
    contentstatuses: 'contentStatus',
    contentstatus: 'contentStatus',
    contentStatuses: 'contentStatus',
    contentStatus: 'contentStatus',
    userstatuses: 'userStatus',
    userstatus: 'userStatus',
    userStatuses: 'userStatus',
    userStatus: 'userStatus',
    donationstatuses: 'donationStatus',
    donationstatus: 'donationStatus',
    donationStatuses: 'donationStatus',
    donationStatus: 'donationStatus',
    eventstatuses: 'eventStatus',
    eventstatus: 'eventStatus',
    eventStatuses: 'eventStatus',
    eventStatus: 'eventStatus',
    eventcategories: 'eventCategory',
    eventcategory: 'eventCategory',
    eventCategories: 'eventCategory',
    eventCategory: 'eventCategory',
    bulletincategories: 'bulletinCategory',
    bulletincategory: 'bulletinCategory',
    bulletinCategories: 'bulletinCategory',
    bulletinCategory: 'bulletinCategory',
    profilestatuses: 'profileStatus',
    profilestatus: 'profileStatus',
    profileStatuses: 'profileStatus',
    profileStatus: 'profileStatus',
    accomplishmentstatuses: 'accomplishmentStatus',
    accomplishmentstatus: 'accomplishmentStatus',
    accomplishmentStatuses: 'accomplishmentStatus',
    accomplishmentStatus: 'accomplishmentStatus',
    accomplishmentcategories: 'accomplishmentCategory',
    accomplishmentcategory: 'accomplishmentCategory',
    accomplishmentCategories: 'accomplishmentCategory',
    accomplishmentCategory: 'accomplishmentCategory',
    userconnections: 'userConnection',
    userconnection: 'userConnection',
    userConnections: 'userConnection',
    userConnection: 'userConnection',
    userstatistics: 'userStatistic',
    userstatistic: 'userStatistic',
    userStatistics: 'userStatistic',
    userStatistic: 'userStatistic',
    userachievements: 'userAchievement',
    userachievement: 'userAchievement',
    userAchievements: 'userAchievement',
    userAchievement: 'userAchievement',
    userrsvps: 'userRsvp',
    userrsvp: 'userRsvp',
    userRsvps: 'userRsvp',
    userRsvp: 'userRsvp',
    userauths: 'userAuth',
    userauth: 'userAuth',
    userAuths: 'userAuth',
    userAuth: 'userAuth',
    profiles: 'profile',
    profile: 'profile',
    users: 'user',
    user: 'user',
    records: 'record',
    record: 'record',
    bulletins: 'bulletin',
    bulletin: 'bulletin',
    events: 'event',
    event: 'event',
    comments: 'comment',
    comment: 'comment',
    donations: 'donation',
    donation: 'donation',
    locations: 'location',
    location: 'location',
    achievements: 'achievement',
    achievement: 'achievement',
    bulletinlikes: 'bulletinLike',
    bulletinlike: 'bulletinLike',
    bulletinLikes: 'bulletinLike',
    bulletinLike: 'bulletinLike',
    commentlikes: 'commentLike',
    commentlike: 'commentLike',
    commentLikes: 'commentLike',
    commentLike: 'commentLike',
    notifications: 'notification',
    notification: 'notification',
    cleflogs: 'clefLog',
    cleflog: 'clefLog',
    clefLogs: 'clefLog',
    clefLog: 'clefLog'
};

const publicProfileOmit = {
    email: true,
    phone: true,
    birthday: true,
    bio: true
};

const publicAuthorInclude = {
    include: {
        profile: { omit: publicProfileOmit },
        userStatus: true
    }
};

const commentUserInclude = {
    include: {
        profile: { omit: publicProfileOmit }
    }
};

const userSummaryInclude = {
    include: {
        profile: {
            omit: publicProfileOmit,
            include: { degree: true }
        }
    }
};

// Full relation definitions supported by explicit `_include` queries
const relationIncludes = {
    profile: { degree: true, user: true },
    user: {
        profile: { include: { degree: true } },
        userStatus: true,
        profileStatus: true,
        records: { include: { userStatus: true, admin: { select: { id: true, username: true } } }, orderBy: { dateCreated: 'desc' } },
        achievements: { include: { achievement: true } }
    },
    bulletin: {
        comments: { include: { user: commentUserInclude, likesList: true } },
        status: true,
        category: true,
        author: publicAuthorInclude,
        likes: true,
        admin: { select: { id: true, username: true } }
    },
    event: {
        location: true,
        rsvps: { include: { user: { include: { profile: { include: { degree: true } }, userStatus: true, profileStatus: true } } } },
        status: true,
        category: true,
        author: publicAuthorInclude,
        admin: { select: { id: true, username: true } }
    },
    userConnection: {
        status: true,
        user: userSummaryInclude,
        friend: userSummaryInclude
    },
    comment: {
        user: commentUserInclude,
        bulletin: true,
        likesList: true
    },
    userAchievement: { achievement: true },
    userRsvp: {
        event: true,
        user: { include: { profile: { include: { degree: true } }, userStatus: true, profileStatus: true } }
    },
    donation: { status: true, user: { select: { profile: { select: { userName: true } } } } },
    userAuth: {
        user: {
            include: {
                profile: { include: { degree: true } },
                userStatus: true,
                profileStatus: true
            }
        }
    }
};

// Default includes for single-item endpoints (`GET /api/:table/:id`, POST, PATCH, and admin mutations)
const defaultIncludes = {
    profile: { degree: relationIncludes.profile.degree },
    user: {
        profile: relationIncludes.user.profile,
        userStatus: relationIncludes.user.userStatus,
        profileStatus: relationIncludes.user.profileStatus,
        records: relationIncludes.user.records
    },
    bulletin: {
        status: relationIncludes.bulletin.status,
        category: relationIncludes.bulletin.category,
        author: relationIncludes.bulletin.author
    },
    event: {
        location: relationIncludes.event.location,
        rsvps: relationIncludes.event.rsvps,
        status: relationIncludes.event.status,
        category: relationIncludes.event.category,
        author: relationIncludes.event.author
    },
    userConnection: { status: relationIncludes.userConnection.status },
    comment: {
        user: relationIncludes.comment.user,
        likesList: relationIncludes.comment.likesList
    },
    userAchievement: relationIncludes.userAchievement,
    userRsvp: { user: relationIncludes.userRsvp.user },
    donation: relationIncludes.donation,
    userAuth: relationIncludes.userAuth
};

// Slim list defaults when `_include` is omitted on `GET /api/:table`
const defaultListIncludes = {
    profile: defaultIncludes.profile,
    user: {
        profile: relationIncludes.user.profile,
        userStatus: relationIncludes.user.userStatus,
        profileStatus: relationIncludes.user.profileStatus
    },
    bulletin: defaultIncludes.bulletin,
    event: {
        location: relationIncludes.event.location,
        status: relationIncludes.event.status,
        category: relationIncludes.event.category,
        author: relationIncludes.event.author
    },
    userConnection: defaultIncludes.userConnection,
    comment: defaultIncludes.comment,
    userAchievement: relationIncludes.userAchievement,
    donation: relationIncludes.donation,
    userAuth: relationIncludes.userAuth
};

const INCLUDE_FIELD_ALIASES = {
    bulletin: {
        categories: 'category',
        bulletinCategory: 'category',
        contentStatus: 'status'
    },
    event: {
        eventCategory: 'category',
        eventStatus: 'status',
        userRsvps: 'rsvps',
        userrsvps: 'rsvps',
        userRsvp: 'rsvps',
        userrsvp: 'rsvps'
    },
    userRsvp: {
        users: 'user',
        events: 'event'
    },
    user: {
        user_achievement: 'achievements',
        userachievement: 'achievements',
        userachievements: 'achievements'
    }
};

function resolveQueryIncludes(modelName, query, { isDetail = false } = {}) {
    const rawInclude = query._include ?? query._embed ?? query._expand;
    if (rawInclude !== undefined) {
        const includes = {};
        const allowedRelations = relationIncludes[modelName];
        const aliases = INCLUDE_FIELD_ALIASES[modelName];
        const includeFields = typeof rawInclude === 'string'
            ? rawInclude.split(',')
            : (Array.isArray(rawInclude) ? rawInclude : [rawInclude]);
        for (const rawField of includeFields) {
            let f = String(rawField).trim();
            if (aliases) {
                f = aliases[f] || aliases[f.toLowerCase()] || f;
            }
            if (f && f !== 'none' && allowedRelations && Object.prototype.hasOwnProperty.call(allowedRelations, f)) {
                includes[f] = allowedRelations[f];
            }
        }
        return Object.keys(includes).length > 0 ? includes : undefined;
    }

    const defaultMap = isDetail ? defaultIncludes[modelName] : defaultListIncludes[modelName];
    return defaultMap ? { ...defaultMap } : undefined;
}

// ==============================================================================
// FEED & LOOKUP HTTP / IN-MEMORY CACHE
// - Heavy feeds (/api/bulletins, /api/events): 30–60s TTL
// - Immutable/reference lookup tables (/api/degrees, *Statuses, *Categories,
//   /api/achievements): 300s TTL with immediate write invalidation
// ==============================================================================
export const FEED_CACHE_TTL_SECONDS = Math.max(
    30,
    Math.min(60, parseInt(process.env.FEED_CACHE_TTL_SECONDS || '60', 10) || 60)
);
const FEED_CACHE_TTL_MS = FEED_CACHE_TTL_SECONDS * 1000;
const MAX_FEED_CACHE_SIZE = 500;

export const LOOKUP_CACHE_TTL_SECONDS = Math.max(
    60,
    parseInt(process.env.LOOKUP_CACHE_TTL_SECONDS || '300', 10) || 300
);
const LOOKUP_CACHE_TTL_MS = LOOKUP_CACHE_TTL_SECONDS * 1000;
const MAX_LOOKUP_CACHE_SIZE = 200;

export const feedCache = new Map();
export const lookupCache = new Map();

const LOOKUP_CACHE_MODELS = new Set([
    'degree',
    'connectionStatus',
    'contentStatus',
    'userStatus',
    'donationStatus',
    'eventStatus',
    'eventCategory',
    'bulletinCategory',
    'profileStatus',
    'achievement',
    'accomplishmentStatus',
    'accomplishmentCategory'
]);

function isHeavyFeedModel(modelName) {
    return modelName === 'bulletin' || modelName === 'event' || modelName === 'hallOfFame';
}

function getCachePolicy(modelName) {
    if (isHeavyFeedModel(modelName)) {
        return {
            map: feedCache,
            maxSize: MAX_FEED_CACHE_SIZE,
            ttlSeconds: FEED_CACHE_TTL_SECONDS,
            ttlMs: FEED_CACHE_TTL_MS
        };
    }
    if (LOOKUP_CACHE_MODELS.has(modelName)) {
        return {
            map: lookupCache,
            maxSize: MAX_LOOKUP_CACHE_SIZE,
            ttlSeconds: LOOKUP_CACHE_TTL_SECONDS,
            ttlMs: LOOKUP_CACHE_TTL_MS
        };
    }
    return null;
}

function getFeedCacheKey(req) {
    return `${req.method}:${req.originalUrl || req.url}`;
}

export function invalidateFeedCache(modelName) {
    if (!modelName) {
        feedCache.clear();
        lookupCache.clear();
        return;
    }
    for (const cacheMap of [feedCache, lookupCache]) {
        for (const [key, entry] of cacheMap.entries()) {
            if (entry.modelName === modelName) {
                cacheMap.delete(key);
            }
        }
    }
}

function invalidateRelatedCaches(modelName) {
    if (modelName === 'bulletin' || modelName === 'comment' || modelName === 'bulletinLike') {
        invalidateFeedCache('bulletin');
    } else if (modelName === 'event' || modelName === 'userRsvp') {
        invalidateFeedCache('event');
    } else if (modelName === 'hallOfFame') {
        invalidateFeedCache('hallOfFame');
    } else if (LOOKUP_CACHE_MODELS.has(modelName)) {
        invalidateFeedCache(modelName);
    }
}

function sendCachedJsonPayload(req, res, entry, cacheControl, cacheStatus) {
    res.set('Cache-Control', cacheControl);
    res.set('ETag', entry.etag);
    res.set('X-Cache', cacheStatus);

    const ifNoneMatch = req.headers['if-none-match'];
    if (ifNoneMatch) {
        const cleanClient = ifNoneMatch.replace(/^W\//, '').replace(/^"|"$/g, '');
        if (cleanClient === entry.hash || ifNoneMatch === entry.etag) {
            return res.status(304).end();
        }
    }

    if (req.method === 'HEAD') {
        return res.status(entry.status || 200).type('application/json').end();
    }

    return res.status(entry.status || 200).type('application/json').send(entry.body);
}

function getCachedResponse(req, res, modelName) {
    const policy = getCachePolicy(modelName);
    if (!policy) return false;
    if (req.method !== 'GET' && req.method !== 'HEAD') return false;

    const cacheKey = getFeedCacheKey(req);
    const cached = policy.map.get(cacheKey);
    if (!cached) return false;

    if (Date.now() - cached.timestamp >= policy.ttlMs) {
        policy.map.delete(cacheKey);
        return false;
    }

    const cacheControl = `public, max-age=${policy.ttlSeconds}, s-maxage=${policy.ttlSeconds}`;
    sendCachedJsonPayload(req, res, cached, cacheControl, 'HIT');
    return true;
}

function sendAndCacheResponse(req, res, modelName, data, statusCode = 200) {
    const policy = getCachePolicy(modelName);
    if (!policy || (req.method !== 'GET' && req.method !== 'HEAD')) {
        return res.status(statusCode).json(data);
    }

    const cacheKey = getFeedCacheKey(req);
    const body = JSON.stringify(data);
    const hash = crypto.createHash('md5').update(body).digest('hex');
    const etag = `W/"${hash}"`;
    const entry = {
        status: statusCode,
        body,
        etag,
        hash,
        timestamp: Date.now(),
        modelName
    };

    if (statusCode === 200) {
        if (policy.map.size >= policy.maxSize) {
            const oldestKey = policy.map.keys().next().value;
            if (oldestKey) policy.map.delete(oldestKey);
        }
        policy.map.set(cacheKey, entry);
    }

    const cacheControl = `public, max-age=${policy.ttlSeconds}, s-maxage=${policy.ttlSeconds}`;
    return sendCachedJsonPayload(req, res, entry, cacheControl, 'MISS');
}

// Map database entities/relations to json-server expected shapes
function formatOutput(modelName, data) {
    const sanitizeSensitive = (obj) => {
        if (!obj || typeof obj !== 'object') return;
        if (Array.isArray(obj)) {
            obj.forEach(sanitizeSensitive);
            return;
        }
        if ('passwordHash' in obj) {
            delete obj.passwordHash;
        }
        for (const k of Object.keys(obj)) {
            if (typeof obj[k] === 'object' && obj[k] !== null) {
                sanitizeSensitive(obj[k]);
            }
        }
    };

    const mapItem = (item) => {
        if (!item) return item;

        // 1. Primary key mapping (userId -> id)
        if (modelName === 'profile' || modelName === 'userAuth' || modelName === 'userStatistic') {
            item.id = item.userId;
        }

        // 2. Relation naming translation
        if (modelName === 'donation' && item.status) {
            item.donationStatus = item.status;
            delete item.status;
        }
        if (modelName === 'bulletin' && item.status) {
            item.contentStatus = item.status;
            delete item.status;
            item.bulletinCategory = item.category;
            delete item.category;
            item.profile = item.author?.profile;
            if (item.comments) {
                item.comments.forEach(c => {
                    if (c.user?.profile) {
                        c.profile = c.user.profile;
                        c.profileId = c.userId;
                    }
                });
            }
        }
        if (modelName === 'hallOfFame' && item.status) {
            item.contentStatus = item.status;
            delete item.status;
        }
        if (modelName === 'event') {
            if (item.status) {
                item.eventStatus = item.status;
                delete item.status;
            }
            if (item.category) {
                item.eventCategory = item.category;
                delete item.category;
            }
            if (item.rsvps) {
                item.userRsvps = item.rsvps;
                delete item.rsvps;
            }
        }
        if (modelName === 'comment') {
            if (item.user?.profile) {
                item.profile = item.user.profile;
                item.profileId = item.userId;
            }
        }
        return item;
    };

    if (Array.isArray(data)) {
        const res = data.map(mapItem);
        sanitizeSensitive(res);
        return res;
    }
    const res = mapItem(data);
    sanitizeSensitive(res);
    return res;
}

function filterModelFields(modelName, data) {
    const delegate = prisma[modelName];
    if (!delegate || !delegate.fields) return data;
    const allowedFields = new Set(Object.keys(delegate.fields));
    const filtered = {};
    for (const [key, val] of Object.entries(data)) {
        if (allowedFields.has(key)) {
            filtered[key] = val;
        }
    }
    return filtered;
}

// Hero Showcase Images API
app.get('/api/hero/images', async (req, res) => {
    try {
        const approvedAlbums = await prisma.heroGallery.findMany({
            where: { blacklist: 'none' },
            select: { albumId: true, sourceUrl: true }
        });

        if (!approvedAlbums || approvedAlbums.length === 0) {
            return res.json({ success: true, count: 0, images: [] });
        }

        // Shuffle albums to get high variety across sessions
        const shuffledAlbums = [...approvedAlbums].sort(() => 0.5 - Math.random());
        const cwdAlbums = path.resolve(process.cwd(), 'images', 'albums');
        const projectAlbums = path.resolve(PROJECT_ROOT, 'images', 'albums');
        const albumsBaseDir = fs.existsSync(cwdAlbums) ? cwdAlbums : projectAlbums;
        const sampledImages = [];

        for (const album of shuffledAlbums) {
            if (sampledImages.length >= 30) break;
            const albumPath = path.join(albumsBaseDir, album.albumId);
            if (!fs.existsSync(albumPath)) continue;

            try {
                const files = fs.readdirSync(albumPath).filter(f => /\.(jpg|jpeg|png|webp|avif)$/i.test(f));
                if (files.length > 0) {
                    const randomFile = files[Math.floor(Math.random() * files.length)];
                    sampledImages.push({
                        url: `/images/albums/${album.albumId}/${randomFile}`,
                        albumId: album.albumId,
                        sourceUrl: album.sourceUrl || null
                    });
                }
            } catch (_err) {
                // skip unreadable album folder
            }
        }

        res.json({
            success: true,
            count: sampledImages.length,
            images: sampledImages
        });
    } catch (e) {
        console.error("Error in hero images endpoint:", e);
        res.status(500).json({ success: false, error: "Internal server error" });
    }
});

// Server Time API
app.get('/api/server-time', async (req, res) => {
    try {
        const dbResult = await prisma.$queryRaw`SELECT datetime('now') as currentTime`;
        const dbTimeStr = dbResult[0]?.currentTime;
        if (!dbTimeStr) throw new Error("No database time returned");
        const dbTime = new Date(dbTimeStr + 'Z');
        res.json({ currentTime: dbTime.toISOString(), source: 'Database Time' });
    } catch (e) {
        console.error("Error in server time: " + e);
        res.json({ currentTime: new Date().toISOString(), source: 'Server Time' });
    }
});

// Donations Summary API
app.get('/api/donations/summary', async (req, res) => {
    try {
        const [allDonations, totalUsers] = await Promise.all([
            prisma.donation.findMany({
                select: {
                    donationAmount: true,
                    donationDate: true,
                    userId: true,
                    bankName: true,
                    status: { select: { statusName: true } }
                }
            }),
            prisma.user.count()
        ]);

        let totalRaised = 0;
        let pendingClearances = 0;
        let pendingCount = 0;
        let completedCount = 0;

        const statusCounts = {};
        const bankCounts = {};
        const donorMap = new Map();

        let currentYearUniqueDonors = new Set();
        let previousYearUniqueDonors = new Set();
        let allTimeUniqueDonors = new Set();

        const currentYear = new Date().getUTCFullYear();

        allDonations.forEach(d => {
            const status = d.status?.statusName || 'Unknown';
            const bank = d.bankName || 'N/A';
            const amt = d.donationAmount || 0;

            statusCounts[status] = (statusCounts[status] || 0) + 1;

            if (status === 'Completed') {
                completedCount++;
                bankCounts[bank] = (bankCounts[bank] || 0) + 1;

                const date = new Date(d.donationDate);
                const year = date.getUTCFullYear();
                const userId = d.userId;

                if (year === currentYear) {
                    totalRaised += amt;
                }

                if (userId) {
                    allTimeUniqueDonors.add(userId);

                    if (year === currentYear) {
                        currentYearUniqueDonors.add(userId);
                    } else if (year < currentYear) {
                        previousYearUniqueDonors.add(userId);
                    }

                    if (!donorMap.has(userId)) {
                        donorMap.set(userId, {
                            userId,
                            totalAmount: 0,
                            count: 0
                        });
                    }
                    const donorStats = donorMap.get(userId);
                    donorStats.totalAmount += amt;
                    donorStats.count += 1;
                }
            } else if (status === 'Processing') {
                pendingCount++;
                pendingClearances += amt;
            }
        });

        const uniqueDonorsCount = allTimeUniqueDonors.size;
        let donorsWithMultiple = 0;
        const donorsArr = Array.from(donorMap.values());

        donorsArr.forEach(d => {
            if (d.count > 1) donorsWithMultiple++;
            d.avgDonation = d.totalAmount / d.count;
            d.frequency = d.count;
        });

        let retainedDonors = 0;
        currentYearUniqueDonors.forEach(userId => {
            if (previousYearUniqueDonors.has(userId)) {
                retainedDonors++;
            }
        });

        const stats = {
            totalRaised,
            pendingClearances,
            pendingCount,
            uniqueDonors: currentYearUniqueDonors.size,
            allTimeUniqueDonors: uniqueDonorsCount,
            averageLifetimeValue: uniqueDonorsCount > 0 ? (totalRaised / uniqueDonorsCount) : 0,
            averageDonationValue: completedCount > 0 ? (totalRaised / completedCount) : 0,
            donationFrequency: uniqueDonorsCount > 0 ? (completedCount / uniqueDonorsCount) : 0,
            repeatDonationRate: uniqueDonorsCount > 0 ? (donorsWithMultiple / uniqueDonorsCount) : 0,
            yoyRetention: currentYearUniqueDonors.size > 0 ? (retainedDonors / currentYearUniqueDonors.size) : 0,
            engagementRate: totalUsers > 0 ? (uniqueDonorsCount / totalUsers) : 0,
            updatedAt: new Date().toISOString()
        };

        // Determine top IDs
        const topLTV_Base = [...donorsArr].sort((a, b) => b.totalAmount - a.totalAmount).slice(0, 6);
        const topAvg_Base = [...donorsArr].sort((a, b) => b.avgDonation - a.avgDonation).slice(0, 6);
        const topFreq_Base = [...donorsArr].sort((a, b) => b.frequency - a.frequency).slice(0, 6);

        const topUserIds = Array.from(new Set([
            ...topLTV_Base.map(d => d.userId),
            ...topAvg_Base.map(d => d.userId),
            ...topFreq_Base.map(d => d.userId)
        ]));

        // Fetch profiles only for top donors
        const topUsersData = await prisma.user.findMany({
            where: { id: { in: topUserIds } },
            select: {
                id: true,
                auth: { select: { email: true } },
                profile: { select: { userName: true, profileImage: true, currentJob: true, company: true, batch: true, location: true } }
            }
        });

        const topUsersMap = new Map();
        topUsersData.forEach(u => topUsersMap.set(u.id, u));

        const mapToFullProfile = (baseList) => baseList.map(d => {
            const u = topUsersMap.get(d.userId);
            const profile = u?.profile || {};
            const auth = u?.auth || {};

            let career = 'N/A';
            if (profile.currentJob && profile.company) career = `${profile.currentJob} at ${profile.company}`;
            else if (profile.currentJob) career = profile.currentJob;
            else if (profile.company) career = profile.company;

            return {
                donor: profile.userName || 'Unknown',
                amount: d.totalAmount,
                avgDonation: d.avgDonation,
                frequency: d.frequency,
                userId: d.userId,
                profileImage: profile.profileImage || '',
                career,
                email: auth.email || profile.email || 'N/A',
                location: profile.location || 'N/A',
                batch: profile.batch ? String(profile.batch) : 'N/A'
            };
        });

        const topLTV = mapToFullProfile(topLTV_Base);
        const topAvgDonation = mapToFullProfile(topAvg_Base);
        const topFrequency = mapToFullProfile(topFreq_Base);

        const statusData = Object.entries(statusCounts).map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value);
        const bankData = Object.entries(bankCounts).map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value);

        res.json({
            stats,
            charts: { statusData, bankData },
            leaderboards: { topLTV, topAvgDonation, topFrequency },
            uniqueBanks: Object.keys(bankCounts).sort()
        });
    } catch (error) {
        console.error("Summary API failed:", error);
        res.status(500).json({ error: "Failed to fetch summary" });
    }
});

const FORBIDDEN_GENERIC_FILTER_RELATIONS = new Set([
    'accomplishment',
    'accomplishments',
    'accomplishmentid',
    'admin',
    'adminid',
    'adminnotes',
    'auth',
    'halloffame',
    'notifications'
]);

function normalizeFilterKey(key) {
    return String(key || '').replace(/_/g, '').trim().toLowerCase();
}

function containsForbiddenRelationKey(value) {
    if (!value || typeof value !== 'object') return false;
    if (Array.isArray(value)) {
        return value.some(item => containsForbiddenRelationKey(item));
    }
    for (const [k, v] of Object.entries(value)) {
        if (FORBIDDEN_GENERIC_FILTER_RELATIONS.has(normalizeFilterKey(k))) {
            return true;
        }
        if (containsForbiddenRelationKey(v)) {
            return true;
        }
    }
    return false;
}

function hasForbiddenGenericQueryParam(query) {
    if (!query || typeof query !== 'object') return false;
    for (const [rawKey, val] of Object.entries(query)) {
        if (rawKey === '_include' || rawKey === '_embed' || rawKey === '_expand') {
            const rawList = Array.isArray(val) ? val : [val];
            for (const entry of rawList) {
                if (typeof entry === 'string') {
                    for (const item of entry.split(',')) {
                        const trimmed = item.trim();
                        if (!trimmed || trimmed.toLowerCase() === 'none') continue;
                        if (trimmed.split(/[[\].:]+/).filter(Boolean).some(seg => FORBIDDEN_GENERIC_FILTER_RELATIONS.has(normalizeFilterKey(seg)))) {
                            return true;
                        }
                    }
                } else if (entry && typeof entry === 'object') {
                    if (containsForbiddenRelationKey(entry)) return true;
                }
            }
            continue;
        }
        if (rawKey === '_sort') {
            if (val && typeof val === 'object' && !Array.isArray(val)) {
                if (containsForbiddenRelationKey(val)) return true;
                continue;
            }
            const fields = typeof val === 'string' ? val.split(',') : (Array.isArray(val) ? val : [val]);
            for (const f of fields) {
                if (f && typeof f === 'object') {
                    if (containsForbiddenRelationKey(f)) return true;
                    continue;
                }
                const clean = String(f).trim().replace(/^-/, '');
                if (clean.split(/[[\].:]+/).filter(Boolean).some(seg => FORBIDDEN_GENERIC_FILTER_RELATIONS.has(normalizeFilterKey(seg)))) {
                    return true;
                }
            }
            continue;
        }
        if (rawKey === '_where') {
            const whereEntries = Array.isArray(val) ? val : [val];
            for (const entry of whereEntries) {
                if (typeof entry === 'string') {
                    const trimmed = entry.trim();
                    if (trimmed.length > 0) {
                        try {
                            const parsed = JSON.parse(trimmed);
                            if (containsForbiddenRelationKey(parsed)) {
                                return true;
                            }
                        } catch {
                            // Let parseWhere handle malformed JSON
                        }
                    }
                } else if (entry && typeof entry === 'object') {
                    if (containsForbiddenRelationKey(entry)) {
                        return true;
                    }
                }
            }
            continue;
        }
        if (rawKey.startsWith('_')) {
            if (rawKey.includes('[') || rawKey.includes('.')) {
                const bracketSegments = rawKey.split(/[[\].:]+/).filter(Boolean);
                if (bracketSegments.some(seg => FORBIDDEN_GENERIC_FILTER_RELATIONS.has(normalizeFilterKey(seg)))) {
                    return true;
                }
            }
            if (val && typeof val === 'object') {
                if (containsForbiddenRelationKey(val)) {
                    return true;
                }
            }
            continue;
        }
        const cleanKey = rawKey.split(':')[0];
        if (cleanKey.split(/[[\].]+/).filter(Boolean).some(seg => FORBIDDEN_GENERIC_FILTER_RELATIONS.has(normalizeFilterKey(seg)))) {
            return true;
        }
        if (val && typeof val === 'object') {
            if (containsForbiddenRelationKey(val)) {
                return true;
            }
        }
    }
    return false;
}

// =======================
// HALL OF FAME (READ-ONLY PUBLIC & ADMIN PREVIEW API)
// =======================
const HALL_OF_FAME_FORBIDDEN_KEYS = new Set([
    'accomplishment',
    'accomplishments',
    'accomplishmentid',
    'admin',
    'adminid',
    'auth',
    'notifications',
    'notification',
    'profiles',
    'profile',
    'bulletins',
    'bulletin',
    'records',
    'comments',
    'donations',
    'user',
    'users',
    'email',
    'phone',
    'birthday',
    'bio'
]);

const HALL_OF_FAME_ALLOWED_RELATION_FIELDS = {
    status: new Set(['id', 'statusName']),
    contentStatus: new Set(['id', 'statusName']),
    degree: new Set(['id', 'degreeName', 'degreeAbbr'])
};

const HALL_OF_FAME_ALLOWED_WHERE_OPERATORS = new Set([
    'is', 'isNot', 'equals', 'not', 'in', 'notIn', 'lt', 'lte', 'gt', 'gte',
    'contains', 'startsWith', 'endsWith', 'mode', 'AND', 'OR', 'NOT'
]);

const HALL_OF_FAME_SCALAR_FILTER_OPERATORS = new Set([
    'equals', 'not', 'in', 'notIn', 'lt', 'lte', 'gt', 'gte',
    'contains', 'startsWith', 'endsWith', 'mode', 'AND', 'OR', 'NOT'
]);

function hasDisallowedScalarConditionKey(value) {
    if (!value || typeof value !== 'object') return false;
    if (Array.isArray(value)) {
        return value.some(item => hasDisallowedScalarConditionKey(item));
    }
    for (const [k, v] of Object.entries(value)) {
        if (!HALL_OF_FAME_SCALAR_FILTER_OPERATORS.has(k)) {
            return true;
        }
        if (hasDisallowedScalarConditionKey(v)) {
            return true;
        }
    }
    return false;
}

function hasDisallowedHallOfFameNestedFieldInWhere(node, activeRelationAllowedFields = null) {
    if (!node || typeof node !== 'object') return false;
    if (Array.isArray(node)) {
        return node.some(item => hasDisallowedHallOfFameNestedFieldInWhere(item, activeRelationAllowedFields));
    }
    for (const [k, v] of Object.entries(node)) {
        if (activeRelationAllowedFields === null) {
            if (k === 'AND' || k === 'OR' || k === 'NOT') {
                if (hasDisallowedHallOfFameNestedFieldInWhere(v, null)) {
                    return true;
                }
            } else if (Object.prototype.hasOwnProperty.call(HALL_OF_FAME_ALLOWED_RELATION_FIELDS, k)) {
                if (hasDisallowedHallOfFameNestedFieldInWhere(v, HALL_OF_FAME_ALLOWED_RELATION_FIELDS[k])) {
                    return true;
                }
            }
            continue;
        }

        if (activeRelationAllowedFields.has(k)) {
            if (hasDisallowedScalarConditionKey(v)) {
                return true;
            }
            continue;
        }

        if (HALL_OF_FAME_ALLOWED_WHERE_OPERATORS.has(k)) {
            if (hasDisallowedHallOfFameNestedFieldInWhere(v, activeRelationAllowedFields)) {
                return true;
            }
            continue;
        }

        return true;
    }
    return false;
}

function hasDisallowedHallOfFameNestedFieldInOrderBy(orderBy) {
    if (!orderBy || typeof orderBy !== 'object') return false;
    const list = Array.isArray(orderBy) ? orderBy : [orderBy];
    for (const item of list) {
        if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
        for (const [k, v] of Object.entries(item)) {
            if (Object.prototype.hasOwnProperty.call(HALL_OF_FAME_ALLOWED_RELATION_FIELDS, k)) {
                if (v && typeof v === 'object') {
                    if (Array.isArray(v)) return true;
                    const allowedFields = HALL_OF_FAME_ALLOWED_RELATION_FIELDS[k];
                    for (const [nestedKey, nestedVal] of Object.entries(v)) {
                        if (!allowedFields.has(nestedKey)) {
                            return true;
                        }
                        if (nestedVal && typeof nestedVal === 'object') {
                            return true;
                        }
                    }
                }
            }
        }
    }
    return false;
}

function getOptionalAdmin(req) {
    const rawAuthHeader = typeof req.headers['authorization'] === 'string'
        ? req.headers['authorization'].trim()
        : '';
    let token;
    if (rawAuthHeader) {
        if (!/^Bearer(?:\s|$)/i.test(rawAuthHeader)) {
            return null;
        }
        token = rawAuthHeader.slice(6).trim();
    } else {
        token = req.cookies?.adminToken;
    }
    if (!token || token === 'null' || token === 'undefined') {
        return null;
    }
    try {
        const decoded = jwt.verify(token, JWT_SECRET);
        if (decoded && decoded.role === 'admin' && decoded.id) {
            return decoded;
        }
    } catch {
        // Invalid or non-admin token falls back to guest visibility
    }
    return null;
}

function normalizeHallOfFameKey(key) {
    return normalizeFilterKey(key);
}

function isForbiddenHallOfFameKey(key, isAdminPreview) {
    const normalized = normalizeHallOfFameKey(key);
    if (!normalized) return false;
    if (HALL_OF_FAME_FORBIDDEN_KEYS.has(normalized)) return true;
    if (!isAdminPreview && normalized === 'adminnotes') return true;
    return false;
}

function containsForbiddenHallOfFameObjectKey(value, isAdminPreview) {
    if (!value || typeof value !== 'object') return false;
    if (Array.isArray(value)) {
        return value.some(item => containsForbiddenHallOfFameObjectKey(item, isAdminPreview));
    }
    for (const [k, v] of Object.entries(value)) {
        if (isForbiddenHallOfFameKey(k, isAdminPreview)) {
            return true;
        }
        if (containsForbiddenHallOfFameObjectKey(v, isAdminPreview)) {
            return true;
        }
    }
    return false;
}

function hasForbiddenHallOfFameQueryParam(query, isAdminPreview) {
    if (!query || typeof query !== 'object') return false;
    for (const [rawKey, val] of Object.entries(query)) {
        if (rawKey === '_include' || rawKey === '_embed' || rawKey === '_expand') {
            const rawList = Array.isArray(val) ? val : [val];
            for (const entry of rawList) {
                if (typeof entry === 'string') {
                    for (const item of entry.split(',')) {
                        const trimmed = item.trim();
                        if (!trimmed || trimmed.toLowerCase() === 'none') continue;
                        if (trimmed.split(/[[\].:]+/).filter(Boolean).some(seg => isForbiddenHallOfFameKey(seg, isAdminPreview))) {
                            return true;
                        }
                    }
                } else if (entry && typeof entry === 'object') {
                    if (containsForbiddenHallOfFameObjectKey(entry, isAdminPreview)) return true;
                }
            }
            continue;
        }
        if (rawKey === '_sort') {
            if (val && typeof val === 'object' && !Array.isArray(val)) {
                if (containsForbiddenHallOfFameObjectKey(val, isAdminPreview)) return true;
                continue;
            }
            const fields = typeof val === 'string' ? val.split(',') : (Array.isArray(val) ? val : [val]);
            for (const f of fields) {
                if (f && typeof f === 'object') {
                    if (containsForbiddenHallOfFameObjectKey(f, isAdminPreview)) return true;
                    continue;
                }
                const clean = String(f).trim().replace(/^-/, '');
                if (clean.split(/[[\].:]+/).filter(Boolean).some(seg => isForbiddenHallOfFameKey(seg, isAdminPreview))) {
                    return true;
                }
            }
            continue;
        }
        if (rawKey === '_where') {
            const whereEntries = Array.isArray(val) ? val : [val];
            for (const entry of whereEntries) {
                if (typeof entry === 'string') {
                    const trimmed = entry.trim();
                    if (trimmed.length > 0) {
                        try {
                            const parsed = JSON.parse(trimmed);
                            if (containsForbiddenHallOfFameObjectKey(parsed, isAdminPreview)) {
                                return true;
                            }
                        } catch {
                            // Let JSON validation return 400
                        }
                    }
                } else if (entry && typeof entry === 'object') {
                    if (containsForbiddenHallOfFameObjectKey(entry, isAdminPreview)) {
                        return true;
                    }
                }
            }
            continue;
        }
        if (rawKey.startsWith('_')) {
            if (rawKey.includes('[') || rawKey.includes('.')) {
                const segments = rawKey.split(/[[\].:]+/).filter(Boolean);
                if (segments.some(seg => isForbiddenHallOfFameKey(seg, isAdminPreview))) {
                    return true;
                }
            }
            if (val && typeof val === 'object') {
                if (containsForbiddenHallOfFameObjectKey(val, isAdminPreview)) {
                    return true;
                }
            }
            continue;
        }
        const cleanKey = rawKey.split(':')[0];
        if (cleanKey.split(/[[\].]+/).filter(Boolean).some(seg => isForbiddenHallOfFameKey(seg, isAdminPreview))) {
            return true;
        }
        if (val && typeof val === 'object') {
            if (containsForbiddenHallOfFameObjectKey(val, isAdminPreview)) {
                return true;
            }
        }
    }
    return false;
}

function validateWhereQueryParam(whereParam) {
    if (whereParam === undefined) return null;
    if (typeof whereParam === 'string') {
        const trimmedWhere = whereParam.trim();
        if (trimmedWhere.length > 0) {
            let parsedWhere;
            try {
                parsedWhere = JSON.parse(trimmedWhere);
            } catch {
                return 'Invalid _where JSON parameter';
            }
            if (!parsedWhere || typeof parsedWhere !== 'object' || Array.isArray(parsedWhere)) {
                return 'Invalid _where JSON parameter';
            }
        }
        return null;
    }
    if (typeof whereParam !== 'object' || whereParam === null || Array.isArray(whereParam)) {
        return 'Invalid _where parameter';
    }
    return null;
}

function getHallOfFameSelect(isAdminPreview, includeRelations = true) {
    return {
        id: true,
        contentStatusId: true,
        degreeId: true,
        createdAt: true,
        reviewDate: true,
        title: true,
        readTimeMinutes: true,
        content: true,
        bannerImage: true,
        ...(isAdminPreview ? { adminNotes: true } : {}),
        ...(includeRelations ? {
            status: { select: { id: true, statusName: true } },
            degree: { select: { id: true, degreeName: true, degreeAbbr: true } }
        } : {})
    };
}

app.get('/api/users/:id/hall-of-fame', async (req, res) => {
    const adminActor = getOptionalAdmin(req);
    const previewFlag = req.query.preview === 'true' || req.query.preview === '1';
    const isAdminPreview = Boolean(adminActor) && previewFlag;

    const hasPage = req.query._page !== undefined;
    const hasPerPage = req.query._per_page !== undefined;
    const hasLimit = req.query._limit !== undefined;
    const page = hasPage ? parsePositiveIntParam(req.query._page) : undefined;
    const perPage = hasPerPage
        ? parsePositiveIntParam(req.query._per_page)
        : (hasLimit ? parsePositiveIntParam(req.query._limit) : undefined);

    if ((hasPage && Number.isNaN(page)) || (hasPerPage && Number.isNaN(perPage)) || (!hasPerPage && hasLimit && Number.isNaN(perPage))) {
        return res.status(400).json({ error: 'Invalid pagination parameters: _page, _per_page, and _limit must be positive integers' });
    }

    try {
        const where = {
            status: isAdminPreview
                ? { statusName: { not: 'Archived' } }
                : { statusName: 'Approved' },
            accomplishment: {
                userId: req.params.id,
                publicationConsent: { in: ['full_name', 'general_terms'] }
            }
        };
        const orderBy = [{ createdAt: 'desc' }];
        const select = getHallOfFameSelect(isAdminPreview, true);

        let payload;
        if (page !== undefined && perPage !== undefined) {
            const skip = (page - 1) * perPage;
            const [data, totalItems] = await Promise.all([
                prisma.hallOfFame.findMany({ where, orderBy, skip, take: perPage, select }),
                prisma.hallOfFame.count({ where })
            ]);
            const totalPages = Math.ceil(totalItems / perPage);
            payload = {
                first: 1,
                prev: page > 1 ? page - 1 : null,
                next: page < totalPages ? page + 1 : null,
                last: totalPages,
                pages: totalPages,
                items: totalItems,
                data: formatOutput('hallOfFame', data)
            };
        } else if (perPage !== undefined) {
            const [data, totalItems] = await Promise.all([
                prisma.hallOfFame.findMany({ where, orderBy, take: perPage, select }),
                prisma.hallOfFame.count({ where })
            ]);
            payload = {
                items: totalItems,
                data: formatOutput('hallOfFame', data)
            };
        } else {
            const data = await prisma.hallOfFame.findMany({ where, orderBy, select });
            payload = formatOutput('hallOfFame', data);
        }

        if (isAdminPreview) {
            res.set('Cache-Control', 'private, no-store');
        }
        return res.json(payload);
    } catch (error) {
        console.error('GET /api/users/:id/hall-of-fame failed:', error);
        return res.status(500).json({ error: 'Failed to fetch user Hall of Fame entries' });
    }
});

app.get('/api/hallOfFame', async (req, res) => {
    const adminActor = getOptionalAdmin(req);
    const previewFlag = req.query.preview === 'true' || req.query.preview === '1';
    const isAdminPreview = Boolean(adminActor) && previewFlag;
    const bypassPublicCache = isAdminPreview || req.query.preview !== undefined;

    if (hasForbiddenHallOfFameQueryParam(req.query, isAdminPreview)) {
        return res.status(403).json({ error: 'Forbidden: Filtering, sorting, or including private relations is not allowed' });
    }

    const hasPage = req.query._page !== undefined;
    const hasPerPage = req.query._per_page !== undefined;
    const hasLimit = req.query._limit !== undefined;
    const page = hasPage ? parsePositiveIntParam(req.query._page) : undefined;
    const perPage = hasPerPage
        ? parsePositiveIntParam(req.query._per_page)
        : (hasLimit ? parsePositiveIntParam(req.query._limit) : undefined);

    if ((hasPage && Number.isNaN(page)) || (hasPerPage && Number.isNaN(perPage)) || (!hasPerPage && hasLimit && Number.isNaN(perPage))) {
        return res.status(400).json({ error: 'Invalid pagination parameters: _page, _per_page, and _limit must be positive integers' });
    }
    if (hasPerPage && hasLimit && Number.isNaN(parsePositiveIntParam(req.query._limit))) {
        return res.status(400).json({ error: 'Invalid pagination parameter: _limit must be a positive integer' });
    }

    const whereValidationError = validateWhereQueryParam(req.query._where);
    if (whereValidationError) {
        return res.status(400).json({ error: whereValidationError });
    }

    if (!bypassPublicCache && getCachedResponse(req, res, 'hallOfFame')) {
        return;
    }

    try {
        const parseQuery = { ...req.query };
        delete parseQuery.preview;
        const clientWhere = parseWhere(parseQuery, 'hallOfFame');
        const orderBy = parseSort(req.query._sort) || [{ createdAt: 'desc' }];

        if (
            containsForbiddenHallOfFameObjectKey(clientWhere, isAdminPreview) ||
            containsForbiddenHallOfFameObjectKey(orderBy, isAdminPreview) ||
            hasDisallowedHallOfFameNestedFieldInWhere(clientWhere) ||
            hasDisallowedHallOfFameNestedFieldInOrderBy(orderBy)
        ) {
            return res.status(403).json({ error: 'Forbidden: Filtering, sorting, or including private relations is not allowed' });
        }

        const visibilityWhere = isAdminPreview
            ? { status: { statusName: { not: 'Archived' } } }
            : { status: { statusName: 'Approved' } };

        const where = Object.keys(clientWhere).length > 0
            ? { AND: [clientWhere, visibilityWhere] }
            : visibilityWhere;

        const includeRelations = String(req.query._include ?? '').trim().toLowerCase() !== 'none';
        const select = getHallOfFameSelect(isAdminPreview, includeRelations);

        const isPaginated = page !== undefined && perPage !== undefined;
        let payload;

        if (isPaginated) {
            const skip = (page - 1) * perPage;
            const take = perPage;
            const [data, totalItems] = await Promise.all([
                prisma.hallOfFame.findMany({
                    where,
                    orderBy,
                    skip,
                    take,
                    select
                }),
                prisma.hallOfFame.count({ where })
            ]);
            const totalPages = Math.ceil(totalItems / perPage);
            payload = {
                first: 1,
                prev: page > 1 ? page - 1 : null,
                next: page < totalPages ? page + 1 : null,
                last: totalPages,
                pages: totalPages,
                items: totalItems,
                data: formatOutput('hallOfFame', data)
            };
        } else if (perPage !== undefined) {
            const [data, totalItems] = await Promise.all([
                prisma.hallOfFame.findMany({
                    where,
                    orderBy,
                    take: perPage,
                    select
                }),
                prisma.hallOfFame.count({ where })
            ]);
            payload = {
                items: totalItems,
                data: formatOutput('hallOfFame', data)
            };
        } else {
            const data = await prisma.hallOfFame.findMany({
                where,
                orderBy,
                select
            });
            payload = formatOutput('hallOfFame', data);
        }

        if (bypassPublicCache) {
            res.set('Cache-Control', 'private, no-store');
            return res.json(payload);
        }
        return sendAndCacheResponse(req, res, 'hallOfFame', payload);
    } catch (error) {
        console.error('GET /api/hallOfFame failed:', error);
        if (error.name === 'PrismaClientValidationError' || error.code?.startsWith('P20')) {
            return res.status(400).json({ error: `Invalid query parameters: ${error.message}` });
        }
        return res.status(500).json({ error: 'Failed to fetch hallOfFame' });
    }
});

app.get('/api/hallOfFame/:id', async (req, res) => {
    const adminActor = getOptionalAdmin(req);
    const previewFlag = req.query.preview === 'true' || req.query.preview === '1';
    const isAdminPreview = Boolean(adminActor) && previewFlag;
    const bypassPublicCache = isAdminPreview || req.query.preview !== undefined;

    if (hasForbiddenHallOfFameQueryParam(req.query, isAdminPreview)) {
        return res.status(403).json({ error: 'Forbidden: Filtering, sorting, or including private relations is not allowed' });
    }

    const whereValidationError = validateWhereQueryParam(req.query._where);
    if (whereValidationError) {
        return res.status(400).json({ error: whereValidationError });
    }

    try {
        const parseQuery = { ...req.query };
        delete parseQuery.preview;
        const clientWhere = parseWhere(parseQuery, 'hallOfFame');
        const orderBy = parseSort(req.query._sort);
        if (
            containsForbiddenHallOfFameObjectKey(clientWhere, isAdminPreview) ||
            containsForbiddenHallOfFameObjectKey(orderBy, isAdminPreview) ||
            hasDisallowedHallOfFameNestedFieldInWhere(clientWhere) ||
            hasDisallowedHallOfFameNestedFieldInOrderBy(orderBy)
        ) {
            return res.status(403).json({ error: 'Forbidden: Filtering, sorting, or including private relations is not allowed' });
        }

        if (!bypassPublicCache && getCachedResponse(req, res, 'hallOfFame')) {
            return;
        }

        const visibilityWhere = isAdminPreview
            ? { status: { statusName: { not: 'Archived' } } }
            : { status: { statusName: 'Approved' } };

        const includeRelations = String(req.query._include ?? '').trim().toLowerCase() !== 'none';
        const select = getHallOfFameSelect(isAdminPreview, includeRelations);

        const item = await prisma.hallOfFame.findFirst({
            where: {
                AND: [
                    { id: req.params.id },
                    visibilityWhere
                ]
            },
            select
        });

        if (!item) {
            if (bypassPublicCache) {
                res.set('Cache-Control', 'private, no-store');
            }
            return res.status(404).json({ error: 'Hall of Fame entry not found' });
        }

        const formatted = formatOutput('hallOfFame', item);
        if (bypassPublicCache) {
            res.set('Cache-Control', 'private, no-store');
            return res.json(formatted);
        }
        return sendAndCacheResponse(req, res, 'hallOfFame', formatted);
    } catch (error) {
        console.error(`GET /api/hallOfFame/${req.params.id} failed:`, error);
        return res.status(500).json({ error: 'Failed to fetch hallOfFame item' });
    }
});

app.use('/api/hallOfFame', (req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.set('Allow', 'GET, HEAD');
        return res.status(405).json({ error: 'Method Not Allowed: Hall of Fame is read-only' });
    }
    return next();
});

// Generic GET all
app.get('/api/:table', async (req, res, next) => {
    const { table } = req.params;
    const modelName = tableToModel[table] || tableToModel[table?.toLowerCase()];
    if (!modelName) return next();

    if (hasForbiddenGenericQueryParam(req.query)) {
        return res.status(403).json({ error: 'Forbidden: Filtering or sorting on private relations is not allowed' });
    }

    // Check feed cache for heavy feed catalog requests (/api/bulletins, /api/events)
    if (getCachedResponse(req, res, modelName)) {
        return;
    }

    try {
        const delegate = prisma[modelName];
        if (!delegate) return res.status(404).json({ error: `Model for ${table} not found` });

        const where = parseWhere(req.query, modelName);
        const orderBy = parseSort(req.query._sort);
        if (containsForbiddenRelationKey(where) || containsForbiddenRelationKey(orderBy)) {
            return res.status(403).json({ error: 'Forbidden: Filtering or sorting on private relations is not allowed' });
        }
        const includes = resolveQueryIncludes(modelName, req.query, { isDetail: false });

        const page = req.query._page ? parseInt(req.query._page, 10) : undefined;
        const perPage = req.query._per_page ? parseInt(req.query._per_page, 10) : (req.query._limit ? parseInt(req.query._limit, 10) : undefined);
        const isPaginated = page !== undefined && perPage !== undefined && !isNaN(page) && !isNaN(perPage);

        if (isPaginated) {
            const skip = (page - 1) * perPage;
            const take = perPage;

            const [data, totalItems] = await Promise.all([
                delegate.findMany({
                    where,
                    orderBy,
                    skip,
                    take,
                    ...(includes && Object.keys(includes).length > 0 && { include: includes })
                }),
                delegate.count({ where })
            ]);

            const totalPages = Math.ceil(totalItems / perPage);

            return sendAndCacheResponse(req, res, modelName, {
                first: 1,
                prev: page > 1 ? page - 1 : null,
                next: page < totalPages ? page + 1 : null,
                last: totalPages,
                pages: totalPages,
                items: totalItems,
                data: formatOutput(modelName, data)
            });
        } else {
            let totalItems;
            if (perPage !== undefined && !isNaN(perPage)) {
                totalItems = await delegate.count({ where });
            }

            const data = await delegate.findMany({
                where,
                orderBy,
                ...(perPage !== undefined && !isNaN(perPage) && { take: perPage }),
                ...(includes && Object.keys(includes).length > 0 && { include: includes })
            });

            if (totalItems !== undefined) {
                return sendAndCacheResponse(req, res, modelName, {
                    items: totalItems,
                    data: formatOutput(modelName, data)
                });
            } else {
                return sendAndCacheResponse(req, res, modelName, formatOutput(modelName, data));
            }
        }
    } catch (error) {
        console.error(`Generic GET /api/${table} failed:`, error);
        if (error.name === 'PrismaClientValidationError' || error.code?.startsWith('P20')) {
            return res.status(400).json({ error: `Invalid query parameters: ${error.message}` });
        }
        res.status(500).json({ error: `Failed to fetch ${table}` });
    }
});

// Generic GET one
app.get('/api/:table/:id', async (req, res, next) => {
    const { table, id } = req.params;
    const modelName = tableToModel[table] || tableToModel[table?.toLowerCase()];
    if (!modelName) return next();

    if (hasForbiddenGenericQueryParam(req.query)) {
        return res.status(403).json({ error: 'Forbidden: Filtering, sorting, or including private relations is not allowed' });
    }

    // Check feed cache for heavy feed requests (/api/bulletins/:id, /api/events/:id)
    if (getCachedResponse(req, res, modelName)) {
        return;
    }

    try {
        const delegate = prisma[modelName];
        if (!delegate) return res.status(404).json({ error: `Model for ${table} not found` });

        const includes = resolveQueryIncludes(modelName, req.query, { isDetail: true });
        const pkField = (modelName === 'profile' || modelName === 'userAuth' || modelName === 'userStatistic') ? 'userId' : 'id';

        const item = await delegate.findUnique({
            where: { [pkField]: id },
            ...(includes && Object.keys(includes).length > 0 && { include: includes })
        });

        if (!item) return res.status(404).json({ error: `${table} item not found` });

        return sendAndCacheResponse(req, res, modelName, formatOutput(modelName, item));
    } catch (error) {
        console.error(`Generic GET /api/${table}/${id} failed:`, error);
        res.status(500).json({ error: `Failed to fetch ${table} item` });
    }
});

// Generic POST
app.post('/api/:table', contentLimiter, async (req, res, next) => {
    const { table } = req.params;
    const modelName = tableToModel[table] || tableToModel[table?.toLowerCase()];
    if (!modelName) return next();

    try {
        const delegate = prisma[modelName];
        if (!delegate) return res.status(404).json({ error: `Model for ${table} not found` });

        let data = req.body;

        // Safety coercion for numeric fields in POST payloads
        for (const [k, v] of Object.entries(data)) {
            if (numericFields.has(k) && typeof v === 'string' && !isNaN(v) && v.trim() !== '') {
                data[k] = Number(v);
            }
        }

        if (modelName === 'event') {
            data = await resolveEventData(data, false, null, req);
        } else if (modelName === 'bulletin') {
            data = await resolveBulletinData(data, false, req);
        }

        // Filter schema fields to prevent unknown field errors (e.g. donationId)
        data = filterModelFields(modelName, data);

        const item = await delegate.create({
            data,
            include: defaultIncludes[modelName] ? defaultIncludes[modelName] : undefined
        });

        if ((modelName === 'event' || modelName === 'bulletin') && item.authorId) {
            const link = modelName === 'event' ? `/events/${item.id}` : `/bulletin/${item.id}`;
            await createNotification(prisma, item.authorId, `Your ${modelName} "${item.title || 'submission'}" has been submitted and is currently under review.`, link);
        }

        invalidateRelatedCaches(modelName);

        res.status(201).json(formatOutput(modelName, item));
    } catch (error) {
        console.error(`Generic POST /api/${table} failed:`, error);
        res.status(500).json({ error: `Failed to create ${table} item` });
    }
});

// Generic PATCH
app.patch('/api/:table/:id', async (req, res, next) => {
    const { table, id } = req.params;
    const modelName = tableToModel[table] || tableToModel[table?.toLowerCase()];
    if (!modelName) return next();

    try {
        const delegate = prisma[modelName];
        if (!delegate) return res.status(404).json({ error: `Model for ${table} not found` });

        const pkField = (modelName === 'profile' || modelName === 'userAuth' || modelName === 'userStatistic') ? 'userId' : 'id';
        let data = req.body;

        // Safety coercion for numeric fields in PATCH payloads
        for (const [k, v] of Object.entries(data)) {
            if (numericFields.has(k) && typeof v === 'string' && !isNaN(v) && v.trim() !== '') {
                data[k] = Number(v);
            }
        }

        if (modelName === 'event') {
            const existingEvent = await prisma.event.findUnique({ where: { id } });
            data = await resolveEventData(data, true, existingEvent);
        } else if (modelName === 'bulletin') {
            data = await resolveBulletinData(data, true);
        }

        // Filter schema fields to prevent unknown field errors
        data = filterModelFields(modelName, data);

        const item = await delegate.update({
            where: { [pkField]: id },
            data,
            include: defaultIncludes[modelName] ? defaultIncludes[modelName] : undefined
        });

        invalidateRelatedCaches(modelName);

        res.json(formatOutput(modelName, item));
    } catch (error) {
        console.error(`Generic PATCH /api/${table}/${id} failed:`, error);
        res.status(500).json({ error: `Failed to update ${table} item` });
    }
});

// Generic PUT
app.put('/api/:table/:id', async (req, res, next) => {
    const { table, id } = req.params;
    const modelName = tableToModel[table] || tableToModel[table?.toLowerCase()];
    if (!modelName) return next();

    try {
        const delegate = prisma[modelName];
        if (!delegate) return res.status(404).json({ error: `Model for ${table} not found` });

        const pkField = (modelName === 'profile' || modelName === 'userAuth' || modelName === 'userStatistic') ? 'userId' : 'id';
        let data = req.body;

        // Safety coercion for numeric fields in PUT payloads
        for (const [k, v] of Object.entries(data)) {
            if (numericFields.has(k) && typeof v === 'string' && !isNaN(v) && v.trim() !== '') {
                data[k] = Number(v);
            }
        }

        // Strip seconds for event times
        if (modelName === 'event') {
            if (data.startTime && typeof data.startTime === 'string') data.startTime = data.startTime.substring(0, 5);
            if (data.endTime && typeof data.endTime === 'string') data.endTime = data.endTime.substring(0, 5);
            if (data.eventDate && typeof data.eventDate === 'string' && data.eventDate.includes('T')) {
                data.eventDate = data.eventDate.split('T')[0] + 'T00:00:00.000Z';
            }
        }

        // Filter schema fields to prevent unknown field errors
        data = filterModelFields(modelName, data);

        const item = await delegate.update({
            where: { [pkField]: id },
            data
        });

        invalidateRelatedCaches(modelName);

        res.json(formatOutput(modelName, item));
    } catch (error) {
        console.error(`Generic PUT /api/${table}/${id} failed:`, error);
        res.status(500).json({ error: `Failed to update ${table} item` });
    }
});

// Generic DELETE
app.delete('/api/:table/:id', async (req, res, next) => {
    const { table, id } = req.params;
    const modelName = tableToModel[table] || tableToModel[table?.toLowerCase()];
    if (!modelName) return next();

    try {
        const delegate = prisma[modelName];
        if (!delegate) return res.status(404).json({ error: `Model for ${table} not found` });

        const pkField = (modelName === 'profile' || modelName === 'userAuth' || modelName === 'userStatistic') ? 'userId' : 'id';

        if (modelName === 'comment') {
            await prisma.$transaction(async (tx) => {
                await tx.commentLike.deleteMany({
                    where: { commentId: id }
                });
                await tx.comment.delete({
                    where: { id }
                });
            });
            invalidateFeedCache('bulletin');
            return res.status(204).end();
        }

        if (modelName === 'bulletin') {
            await prisma.$transaction(async (tx) => {
                const comments = await tx.comment.findMany({
                    where: { bulletinId: id },
                    select: { id: true }
                });
                const commentIds = comments.map(c => c.id);
                if (commentIds.length > 0) {
                    await tx.commentLike.deleteMany({
                        where: { commentId: { in: commentIds } }
                    });
                    await tx.comment.deleteMany({
                        where: { bulletinId: id }
                    });
                }
                await tx.bulletinLike.deleteMany({
                    where: { bulletinId: id }
                });
                await tx.bulletin.delete({
                    where: { id }
                });
            });
            invalidateFeedCache('bulletin');
            return res.status(204).end();
        }

        if (modelName === 'event') {
            await prisma.$transaction(async (tx) => {
                await tx.userRsvp.deleteMany({
                    where: { eventId: id }
                });
                await tx.event.delete({
                    where: { id }
                });
            });
            invalidateFeedCache('event');
            return res.status(204).end();
        }

        await delegate.delete({
            where: { [pkField]: id }
        });

        invalidateRelatedCaches(modelName);

        res.status(204).end();
    } catch (error) {
        console.error(`Generic DELETE /api/${table}/${id} failed:`, error);
        res.status(500).json({ error: `Failed to delete ${table} item` });
    }
});





// =======================
// PAYMONGO CHECKOUT INTEGRATION
// =======================

app.post('/api/donations/checkout', async (req, res) => {
    try {
        const { amount, donationReference, donationAnonymous, donationEmail, userId } = req.body;

        const paymongoSecretKey = process.env.PAYMONGO_SECRET_KEY;
        if (!paymongoSecretKey || paymongoSecretKey === 'sk_test_...') {
            return res.status(500).json({ error: 'PayMongo Secret Key not configured in .env' });
        }

        const authString = Buffer.from(`${paymongoSecretKey}:`).toString('base64');
        // Dynamically resolve the frontend URL from the request Origin header.
        // Ensures that redirects seamlessly return to the exact same URL the user initiated the checkout from.
        const frontendUrl = req.headers.origin || `http://${req.headers.host}`;

        const checkoutPayload = {
            data: {
                attributes: {
                    send_email_receipt: true,
                    show_description: true,
                    show_line_items: true,
                    line_items: [
                        {
                            currency: 'PHP',
                            amount: Math.round(amount * 100), // PayMongo uses centavos
                            description: 'Donation',
                            name: 'Donation to USJ-R SEA Alumni',
                            quantity: 1
                        }
                    ],
                    payment_method_types: ['gcash', 'paymaya', 'grab_pay', 'qrph'],
                    reference_number: donationReference,
                    success_url: `${frontendUrl}/donate?status=success&ref=${donationReference}`,
                    cancel_url: `${frontendUrl}/donate?status=cancel&ref=${donationReference}`,
                    description: 'Alumni Donation'
                }
            }
        };

        const response = await fetch('https://api.paymongo.com/v1/checkout_sessions', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Basic ${authString}`
            },
            body: JSON.stringify(checkoutPayload)
        });

        const data = await response.json();

        if (!response.ok) {
            console.error("PayMongo checkout error:", data);
            return res.status(500).json({ error: 'Failed to create PayMongo checkout session' });
        }

        // Pre-create the donation record with a 'Pending' status (Intent to Pay)
        const pendingStatus = await prisma.donationStatus.findFirst({ where: { statusName: 'Pending' } });
        if (pendingStatus) {
            await prisma.donation.create({
                data: {
                    donationReference: donationReference,
                    donationStatusId: pendingStatus.id,
                    donationAmount: amount,
                    donationAmountPhp: `₱${amount.toFixed(2)}`,
                    donationAnonymous: donationAnonymous,
                    donationEmail: donationEmail,
                    userId: userId || null,
                    bankName: data.data.id // Storing checkout_session_id for reconciliation
                }
            });
        }

        // Return the checkout URL to redirect the user
        res.json({ checkoutUrl: data.data.attributes.checkout_url });
    } catch (error) {
        console.error("PayMongo checkout exception:", error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

app.post('/api/donations/webhook', async (req, res) => {
    try {
        const payload = req.body;
        console.log("PayMongo Webhook Payload Received:", payload?.data?.attributes?.type);

        if (payload && payload.data && payload.data.attributes) {
            const eventType = payload.data.attributes.type;

            if (eventType === 'checkout_session.payment.paid') {
                const checkoutData = payload.data.attributes.data;
                const donationReference = checkoutData.attributes.reference_number;

                // Extract the actual payment method (e.g. gcash, paymaya, card)
                let actualPaymentMethod = checkoutData.id; // Fallback to session ID
                const payments = checkoutData.attributes.payments;
                if (payments && payments.length > 0) {
                    const source = payments[0].attributes.source;
                    if (source && source.type) {
                        actualPaymentMethod = source.type.toUpperCase(); // e.g., 'GCASH'
                    }
                }

                if (donationReference) {
                    const completedStatus = await prisma.donationStatus.findFirst({ where: { statusName: 'Completed' } });

                    if (completedStatus) {
                        await prisma.donation.updateMany({
                            where: { donationReference: donationReference },
                            data: {
                                donationStatusId: completedStatus.id,
                                bankName: actualPaymentMethod
                            }
                        });

                        // Update user stats if the donation has a userId
                        const donation = await prisma.donation.findFirst({ where: { donationReference: donationReference } });
                        if (donation && donation.userId && !donation.donationAnonymous) {
                            const userStat = await prisma.userStatistic.findUnique({ where: { userId: donation.userId } });
                            if (userStat) {
                                await prisma.userStatistic.update({
                                    where: { userId: donation.userId },
                                    data: { donatedAmount: (userStat.donatedAmount || 0) + donation.donationAmount }
                                });
                            }
                        }
                    }
                }
            } else if (eventType === 'payment.failed') {
                console.log("[Demo] Received payment.failed event. Marking latest Pending donation as Failed.");

                const pendingStatus = await prisma.donationStatus.findFirst({ where: { statusName: 'Pending' } });
                const failedStatus = await prisma.donationStatus.findFirst({ where: { statusName: 'Failed' } });

                if (pendingStatus && failedStatus) {
                    // For demo purposes: Since payment.failed payloads don't contain the checkout session's reference_number,
                    // we will just grab the most recent Pending donation and fail it.
                    const latestPending = await prisma.donation.findFirst({
                        where: { donationStatusId: pendingStatus.id },
                        orderBy: { donationDate: 'desc' }
                    });

                    if (latestPending) {
                        await prisma.donation.update({
                            where: { id: latestPending.id },
                            data: { donationStatusId: failedStatus.id }
                        });
                        console.log(`[Demo] Successfully marked donation ${latestPending.donationReference} as Failed!`);
                    } else {
                        console.log(`[Demo] No Pending donations found to mark as Failed.`);
                    }
                }
            }
        }

        res.status(200).send('Webhook received');
    } catch (error) {
        console.error("Webhook processing error:", error);
        res.status(500).send('Error processing webhook');
    }
});

// =======================
// CRON: ABANDONED CHECKOUT CLEANUP
// =======================
// Runs every hour to delete 'Pending' donations older than 24 hours
// and auto-archive 'Rejected' accomplishments older than 30 days.
archiveExpiredRejectedAccomplishments();
setInterval(async () => {
    try {
        await archiveExpiredRejectedAccomplishments();
        const pendingStatus = await prisma.donationStatus.findFirst({ where: { statusName: 'Pending' } });
        if (pendingStatus) {
            const yesterday = new Date();
            yesterday.setHours(yesterday.getHours() - 24);

            const deleted = await prisma.donation.deleteMany({
                where: {
                    donationStatusId: pendingStatus.id,
                    donationDate: { lt: yesterday }
                }
            });
            if (deleted.count > 0) {
                console.log(`[Cleanup] Removed ${deleted.count} abandoned checkouts.`);
            }
        }
    } catch (err) {
        console.error('[Cleanup] Failed to clean abandoned checkouts:', err);
    }
}, 1000 * 60 * 60); // Every hour

// Webhook handles reconciliation of PayMongo donations now.
// Catch unhandled /api/* requests and return JSON 404
app.use('/api', (req, res) => {
    res.status(404).json({ error: 'Endpoint not found' });
});

// Catch-all route for the React Single Page Application (SPA)
// Must be placed after all API routes!
if (process.env.NODE_ENV === 'production') {
    app.get(/.*/, (req, res) => {
        res.sendFile(path.join(distPath, 'index.html'));
    });
}

const server = app.listen(PORT, () => {
    console.log(`Server is running on port ${PORT}`);
});
// Align Node HTTP keep-alive timeouts above Nginx upstream keepalive (60s)
server.keepAliveTimeout = 65000;
server.headersTimeout = 66000;

// ==============================================================================
// CONTENT CLASSIFIER & AUTO-REGISTRATION SYSTEM (MERGED)
// ==============================================================================

const CLOUDFLARE_ACCOUNT_ID = process.env.CLOUDFLARE_ACCOUNT_ID;
const CLOUDFLARE_API_TOKEN = process.env.CLOUDFLARE_API_TOKEN;
const CLOUDFLARE_MODEL = "@cf/cloudflare/clef-flash";

async function askClef(stateStr, questions, imagePath) {
    if (!CLOUDFLARE_ACCOUNT_ID || !CLOUDFLARE_API_TOKEN) {
        console.warn("[Clef AI] Cloudflare credentials missing. Simulating 'Review'.");
        return { isUnsafe: 0.5, isSafe: 0.5, responseText: "Review" };
    }

    const url = `https://api.cloudflare.com/client/v4/accounts/${CLOUDFLARE_ACCOUNT_ID}/ai/run/${CLOUDFLARE_MODEL}`;

    const bodyObj = {
        state: stateStr,
        questions: questions
    };

    if (imagePath) {
        try {
            const fullPath = path.join(process.cwd(), imagePath);
            if (fs.existsSync(fullPath)) {
                const buffer = await sharp(fullPath)
                    .resize({ width: 512, height: 512, fit: 'inside', withoutEnlargement: true })
                    .webp({ quality: 80 })
                    .toBuffer();

                const base64 = buffer.toString("base64");
                bodyObj.images = [{
                    content_type: "image/webp",
                    base64: base64
                }];
            }
        } catch (err) {
            console.error("[Clef AI] Error reading/resizing image:", err);
        }
    }

    try {
        const response = await fetch(url, {
            method: "POST",
            headers: {
                "Authorization": `Bearer ${CLOUDFLARE_API_TOKEN}`,
                "Content-Type": "application/json"
            },
            body: JSON.stringify(bodyObj),
            signal: AbortSignal.timeout(10000)
        });

        const result = await response.json();
        if (!result.success) {
            console.error("[Clef AI] API Error:", JSON.stringify(result.errors));
            return { isUnsafe: 0.5, isSafe: 0.5, responseText: "Review" };
        }

        const answers = result.result?.answers || {};
        const isUnsafeScore = answers.isUnsafe?.noul || 0;
        const isSafeScore = answers.isSafe?.noul || 0;

        return {
            isUnsafe: isUnsafeScore,
            isSafe: isSafeScore,
            responseText: JSON.stringify(answers)
        };
    } catch (e) {
        console.error("[Clef AI] Fetch Error:", e);
        return { isUnsafe: 0.5, isSafe: 0.5, responseText: "Review" };
    }
}

async function classifyPendingBulletins() {
    if (CLASSIFIER_INTERVAL_MINUTES <= 0) return;
    const pendingStatus = await prisma.contentStatus.findFirst({ where: { statusName: 'Pending' } });
    const approvedStatus = await prisma.contentStatus.findFirst({ where: { statusName: 'Approved' } });
    const rejectedStatus = await prisma.contentStatus.findFirst({ where: { statusName: 'Rejected' } });
    const flaggedStatus = await prisma.contentStatus.findFirst({ where: { statusName: 'Flagged' } });

    if (!pendingStatus || !approvedStatus || !rejectedStatus || !flaggedStatus) return;

    const pendingBulletins = await prisma.bulletin.findMany({
        where: { contentStatusId: pendingStatus.id },
        include: { author: true }
    });

    if (!pendingBulletins || pendingBulletins.length === 0) return;

    for (const bulletin of pendingBulletins) {
        try {
            console.log(`[Classifier] Classifying Bulletin: ${bulletin.id}`);
            const payload = {
                title: bulletin.title,
                content: bulletin.content
            };
            const payloadStr = JSON.stringify(payload);
            const stateStr = `
                Ensure people have predictable experiences by properly labeling content that is 
                graphic, sexually-explicit, or offensive. A user has submitted a new post: ${payloadStr}
            `;
            const questions = {
                isUnsafe: { type: "noul", instructions: "Is this post unsafe?" },
                isSafe: { type: "noul", instructions: "Is this safe to post?" }
            };

            const { isUnsafe, isSafe, responseText } = await askClef(stateStr, questions, bulletin.bulletinImage);

            let finalDecision = "Review";
            let newStatusId = flaggedStatus.id; // Mark as flagged by default so it escapes the infinite loop

            if (isUnsafe >= 0.45) {
                finalDecision = "Rejected";
                newStatusId = rejectedStatus.id;
            } else if (isSafe >= 0.80 && isUnsafe <= 0.15) {
                finalDecision = "Approved";
                newStatusId = approvedStatus.id;
            } else {
                finalDecision = "Review";
                newStatusId = flaggedStatus.id;
            }

            await prisma.bulletin.update({
                where: { id: bulletin.id },
                data: { contentStatusId: newStatusId }
            });
            invalidateFeedCache('bulletin');

            // Update user statistics if approved
            if (finalDecision === "Approved" && bulletin.authorId) {
                const userStats = await prisma.userStatistic.findFirst({ where: { userId: bulletin.authorId } });
                if (userStats) {
                    await prisma.userStatistic.update({
                        where: { userId: userStats.userId },
                        data: { bulletinsCreated: { increment: 1 } }
                    });
                }
            }

            let action = "";
            if (finalDecision === "Approved") action = "automatically approved";
            else if (finalDecision === "Rejected") action = "automatically rejected";
            else action = "flagged for manual review";

            let sysNotifType = await prisma.notificationType.findFirst({ where: { notificationTypeName: "System" } });
            if (!sysNotifType) {
                sysNotifType = await prisma.notificationType.create({ data: { notificationTypeName: "System" } });
            }
            await prisma.notification.create({
                data: {
                    userId: bulletin.authorId,
                    notificationTypeId: sysNotifType.id,
                    notificationMessage: JSON.stringify({
                        text: `Your bulletin "${bulletin.title}" was ${action} by the AI filter.`,
                        link: `/bulletin/${bulletin.id}`
                    })
                }
            }).catch(e => console.warn(`Failed notification for bulletin ${bulletin.id}:`, e.message));

            await prisma.clefLog.create({
                data: {
                    targetId: bulletin.id,
                    targetType: 'Bulletin',
                    requestPayload: payloadStr,
                    responsePayload: responseText,
                    decision: finalDecision
                }
            }).catch(e => console.warn(`Failed clefLog for bulletin ${bulletin.id}:`, e.message));

            console.log(`[Classifier] Bulletin ${bulletin.id} -> ${finalDecision}`);
        } catch (bulletinErr) {
            console.error(`[Classifier] Error processing bulletin ${bulletin.id}:`, bulletinErr);
        }
    }
}

let isAutoApprovingUsers = false;
async function autoApprovePendingUsers() {
    if (CLASSIFIER_INTERVAL_MINUTES <= 0) return;
    if (isAutoApprovingUsers) return;
    isAutoApprovingUsers = true;
    try {
        const pendingUserStatus = await prisma.userStatus.findFirst({ where: { statusName: 'Pending' } });
        const regularUserStatus = await prisma.userStatus.findFirst({ where: { statusName: 'Regular' } });

        if (!pendingUserStatus || !regularUserStatus) {
            console.warn("[Auto-Register] Pending or Regular user status not found in database.");
            return;
        }

        const pendingUsers = await prisma.user.findMany({
            where: { userStatusId: pendingUserStatus.id },
            include: { profile: true, auth: true }
        });

        if (!pendingUsers || pendingUsers.length === 0) return;

        for (const user of pendingUsers) {
            try {
                console.log(`[Auto-Register] Approving user: ${user.id} (${user.auth?.email || user.profile?.email || 'unknown'})`);
                const newStatusId = regularUserStatus.id;

                await prisma.$transaction(async (tx) => {
                    const record = await tx.record.create({
                        data: {
                            userId: user.id,
                            userStatusId: newStatusId,
                            description: "Automatically approved by system",
                            adminId: null
                        }
                    });

                    await tx.user.update({
                        where: { id: user.id },
                        data: {
                            userStatusId: newStatusId,
                            currentRecordId: record.id
                        }
                    });
                });

                await prisma.clefLog.create({
                    data: {
                        targetId: user.id,
                        targetType: 'User',
                        requestPayload: null,
                        responsePayload: null,
                        decision: 'Approved'
                    }
                }).catch(e => console.warn("Failed to write clefLog for user auto-approval:", e.message));

                console.log(`[Auto-Register] User ${user.id} approved successfully`);
            } catch (userErr) {
                console.error(`[Auto-Register] Failed to approve user ${user.id}:`, userErr);
            }
        }
    } catch (err) {
        console.error("[Auto-Register] Error in autoApprovePendingUsers:", err);
    } finally {
        isAutoApprovingUsers = false;
    }
}

let isRunningClassifier = false;
async function runClassifierTasks() {
    if (CLASSIFIER_INTERVAL_MINUTES <= 0) return;
    if (isRunningClassifier) {
        console.log(`[${new Date().toISOString()}] Classifier tasks already running, skipping interval tick.`);
        return;
    }
    isRunningClassifier = true;
    try {
        console.log(`[${new Date().toISOString()}] Running classifier & auto-approval tasks...`);
        // Always run user auto-approval first
        try {
            await autoApprovePendingUsers();
        } catch (e) {
            console.error("[Classifier] User Task Error:", e);
        }

        // Run bulletin AI classification
        try {
            await classifyPendingBulletins();
        } catch (e) {
            console.error("[Classifier] Bulletin Task Error:", e);
        }
    } finally {
        isRunningClassifier = false;
    }
}

// Classifier & Auto-registration Scheduler
if (CLASSIFIER_INTERVAL_MINUTES > 0) {
    console.log(`[Classifier] Starting content classifier and auto-registration loop (every ${CLASSIFIER_INTERVAL_MINUTES} minute(s))...`);
    runClassifierTasks().catch(err => console.error("[Classifier] Startup task error:", err));
    setInterval(() => {
        runClassifierTasks().catch(err => console.error("[Classifier] Interval task error:", err));
    }, CLASSIFIER_INTERVAL_MINUTES * 60 * 1000);
} else {
    console.log(`[Classifier] CLASSIFIER_INTERVAL_MINUTES is ${CLASSIFIER_INTERVAL_MINUTES} (<= 0). Classification and auto-registration logic are disabled.`);
}

export { autoApprovePendingUsers, classifyPendingBulletins, runClassifierTasks, sanitizeFts5Query, awardHallOfFameAchievement };
