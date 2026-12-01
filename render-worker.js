const { createCanvas, GlobalFonts } = require('@napi-rs/canvas');
const { spawn, execFileSync } = require('child_process');
const fs = require('fs');
const SftpClient = require('ssh2-sftp-client');

try { GlobalFonts.loadFontsFromDir('/usr/share/fonts'); } catch {}

const JOB_ID = process.env.JOB_ID;
const CODE_B64 = process.env.CODE_B64 || '';
const TITLE = process.env.TITLE || 'Commercial Motion Graphic Loop';
const KEYWORDS = JSON.parse(process.env.KEYWORDS_JSON || '[]');
const DURATION = parseInt(process.env.DURATION, 10) || 15;
const FPS = parseInt(process.env.FPS, 10) || 30;
const RESOLUTION = (process.env.RESOLUTION || '1080p').toLowerCase();
const CALLBACK_URL = process.env.CALLBACK_URL || '';
const WEBHOOK_SECRET = process.env.WEBHOOK_SECRET || '';
const RUN_URL = process.env.RUN_URL || '';

// Standar resolusi resmi Adobe Stock 16:9
const IS_4K = RESOLUTION === '4k' || RESOLUTION === '2160p';
const WIDTH = IS_4K ? 3840 : 1920;
const HEIGHT = IS_4K ? 2160 : 1080;
const OUTPUT_FILE = '/tmp/render_output.mp4';

const OUTER_HELPERS = `
const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
const lerp = (a, b, t) => a + (b - a) * t;
const easeOutCubic = x => 1 - Math.pow(1 - clamp(x, 0, 1), 3);
const easeInCubic = x => Math.pow(clamp(x, 0, 1), 3);
const easeInOutCubic = x => { x = clamp(x, 0, 1); return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; };
const easeOutBack = x => { x = clamp(x, 0, 1); const c1 = 1.70158; const c3 = c1 + 1; return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2); };
const easeInOutSine = x => -(Math.cos(Math.PI * clamp(x, 0, 1)) - 1) / 2;
const hash = n => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453123; return x - Math.floor(x); };
function drawRoundRect(ctx, x, y, w, h, r) {
    if (!ctx || typeof ctx.beginPath !== 'function') return;
    r = Math.max(0, Math.min(r || 0, Math.min(Math.abs(w), Math.abs(h)) / 2));
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
}
function drawFitText(ctx, text, x, y, maxW, fontSize, weight = '800', align = 'center') {
    if (!ctx || text === undefined || text === null) return;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    const str = String(text);
    const targetSize = (typeof fontSize === 'number' && Number.isFinite(fontSize) && fontSize > 0)
        ? fontSize
        : (maxW && maxW > 0 ? maxW * 0.15 : 24);
    const BASE_PX = 100;
    ctx.save();
    ctx.translate(x, y);
    ctx.textAlign = align;
    ctx.textBaseline = 'middle';
    ctx.font = weight + ' ' + BASE_PX + 'px sans-serif';
    let scale = targetSize / BASE_PX;
    if (maxW && maxW > 0) {
        const measured = ctx.measureText(str).width;
        if (measured > 0 && measured * scale > maxW) {
            scale = maxW / measured;
        }
    }
    ctx.scale(scale, scale);
    ctx.fillText(str, 0, 0);
    ctx.restore();
}

`;

async function notifyServer(payload) {
    if (!CALLBACK_URL) return;
    try {
        await fetch(CALLBACK_URL, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'x-webhook-secret': WEBHOOK_SECRET
            },
            body: JSON.stringify({ jobId: JOB_ID, runUrl: RUN_URL, ...payload })
        });
    } catch (err) {
        console.warn('[WEBHOOK] Gagal melapor ke server:', err.message);
    }
}

async function renderToMP4(drawFn) {
    const canvas = createCanvas(WIDTH, HEIGHT);
    const ctx = canvas.getContext('2d');
    const totalFrames = DURATION * FPS;

    const targetBitrate = IS_4K ? '40M' : '22M';
    const minBitrate = IS_4K ? '30M' : '18M';
    const maxBitrate = IS_4K ? '55M' : '30M';
    const bufSize = IS_4K ? '80M' : '40M';

    const ffmpeg = spawn('ffmpeg', [
        '-y',
        '-f', 'rawvideo',
        '-vcodec', 'rawvideo',
        '-pix_fmt', 'rgba',
        '-s', `${WIDTH}x${HEIGHT}`,
        '-r', String(FPS),
        '-i', '-',
        '-c:v', 'libx264',
        '-profile:v', 'high',
        '-level', IS_4K ? '5.1' : '4.2',
        '-preset', 'faster',
        '-threads', '0',
        '-b:v', targetBitrate,
        '-minrate', minBitrate,
        '-maxrate', maxBitrate,
        '-bufsize', bufSize,
        '-pix_fmt', 'yuv420p',
        '-colorspace', 'bt709',
        '-color_primaries', 'bt709',
        '-color_trc', 'bt709',
        '-an',
        '-movflags', '+faststart',
        OUTPUT_FILE
    ], { stdio: ['pipe', 'inherit', 'inherit'] });

    const ffmpegExit = new Promise((resolve, reject) => {
        ffmpeg.on('close', code => code === 0 ? resolve() : reject(new Error(`FFmpeg exit code ${code}`)));
        ffmpeg.on('error', reject);
    });

    console.log(`[RENDER] Mode ${IS_4K ? '4K UHD' : 'Full HD 1080p'} (${WIDTH}x${HEIGHT} @ ${FPS}fps, ${targetBitrate}, preset faster)...`);
    const start = Date.now();

    for (let i = 0; i < totalFrames; i++) {
        ctx.clearRect(0, 0, WIDTH, HEIGHT);
        // Geser fase +2.5 detik agar thumbnail detik ke-5 Adobe Stock selalu di puncak visual
        const shiftedTime = ((i / FPS) + 2.5) % DURATION;
        drawFn(ctx, shiftedTime, WIDTH, HEIGHT);

        const frameBuf = typeof canvas.data === 'function'
            ? canvas.data()
            : Buffer.from(ctx.getImageData(0, 0, WIDTH, HEIGHT).data.buffer);

        if (!ffmpeg.stdin.write(frameBuf)) {
            await new Promise(resolve => ffmpeg.stdin.once('drain', resolve));
        }

        if (i % (FPS * 3) === 0) {
            console.log(`[RENDER] Progress: ${Math.round((i / totalFrames) * 100)}% (${i}/${totalFrames})`);
        }
    }

    ffmpeg.stdin.end();
    await ffmpegExit;
    console.log(`[RENDER] Selesai dalam ${((Date.now() - start) / 1000).toFixed(1)} detik.`);
}

function injectExif() {
    console.log('[EXIF] Menyuntikkan Title & Keywords...');
    const args = [
        '-overwrite_original',
        `-Title=${TITLE}`,
        `-Description=${TITLE}`,
        `-Artist=Quantum Motion Studio`,
        `-XMP-dc:Title=${TITLE}`,
        `-XMP-dc:Description=${TITLE}`,
        `-IPTC:ObjectName=${TITLE}`,
        `-IPTC:Caption-Abstract=${TITLE}`,
        ...KEYWORDS.slice(0, 49).flatMap(k => [
            `-Keywords=${k}`,
            `-XMP-dc:Subject=${k}`,
            `-IPTC:Keywords=${k}`
        ]),
        OUTPUT_FILE
    ];
    execFileSync('exiftool', args, { stdio: 'inherit' });
}

async function uploadSFTP() {
    const host = process.env.SFTP_HOST;
    const port = parseInt(process.env.SFTP_PORT, 10) || 22;
    const username = process.env.SFTP_USER;
    const password = process.env.SFTP_PASS;
    const remoteDir = (process.env.SFTP_REMOTE_PATH || '/').replace(/\/$/, '') || '/';

    if (!host || !username || !password) {
        throw new Error('Secrets SFTP_HOST / SFTP_USER / SFTP_PASS belum diisi di GitHub Repository Secrets.');
    }

    const sftp = new SftpClient();
    const resTag = IS_4K ? '4K' : 'HD';
    const safeTitle = TITLE.replace(/[^a-zA-Z0-9\s-_]/g, '').trim().replace(/\s+/g, '_').substring(0, 75) || 'motion_loop';
    const remoteFile = `${remoteDir === '/' ? '' : remoteDir}/${safeTitle}_${resTag}_${Date.now()}.mp4`;

    console.log(`[SFTP] Menghubungkan ke ${host}:${port}...`);
    await sftp.connect({ host, port, username, password, readyTimeout: 60000, keepaliveInterval: 10000 });
    console.log(`[SFTP] Mengunggah ke ${remoteFile}...`);
    await sftp.put(OUTPUT_FILE, remoteFile);
    const stat = await sftp.stat(remoteFile);
    await sftp.end();

    const fileSizeMB = (stat.size / (1024 * 1024)).toFixed(2);
    console.log(`[SFTP] Sukses! Ukuran: ${fileSizeMB} MB (${WIDTH}x${HEIGHT})`);
    return { remotePath: remoteFile, fileSize: `${fileSizeMB} MB (${resTag})` };
}

(async () => {
    try {
        const jsCode = Buffer.from(CODE_B64, 'base64').toString('utf8');
        const drawFn = new Function(`
            ${OUTER_HELPERS}
            return (function() {
                ${jsCode}
                return draw;
            })();
        `)();

        await renderToMP4(drawFn);
        injectExif();
        const result = await uploadSFTP();

        await notifyServer({
            status: 'uploaded',
            remotePath: result.remotePath,
            fileSize: result.fileSize
        });

        if (fs.existsSync(OUTPUT_FILE)) fs.unlinkSync(OUTPUT_FILE);
    } catch (err) {
        console.error('[FATAL ERROR]', err.message);
        await notifyServer({ status: 'failed', error: err.message });
        process.exit(1);
    }
})();
