const { createCanvas, GlobalFonts } = require('@napi-rs/canvas');
const { spawn, execFileSync } = require('child_process');
const fs = require('fs');
const SftpClient = require('ssh2-sftp-client');

try { GlobalFonts.loadFontsFromDir('/usr/share/fonts'); } catch {}
async function loadGoogleFonts() {
    const fontDir = '/tmp/qms-fonts';
    if (!fs.existsSync(fontDir)) fs.mkdirSync(fontDir, { recursive: true });
    const cssUrl = 'https://fonts.googleapis.com/css?family=Cinzel:700,900|Playfair+Display:700,900|Bebas+Neue|Montserrat:800,900|Orbitron:700,900|Pacifico';
    try {
        console.log('[FONTS] Memuat 6 font komersial dari Google Fonts...');
        const res = await fetch(cssUrl, {
            headers: {
                'User-Agent': 'Mozilla/5.0 (Macintosh; U; Intel Mac OS X 10_6_8; en-us) AppleWebKit/533.21.1 (KHTML, like Gecko) Version/5.0.5 Safari/533.21.1'
            }
        });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const css = await res.text();
        const blocks = css.match(/@font-face\s*\{[^}]+\}/g) || [];
        let loaded = 0;
        for (let i = 0; i < blocks.length; i++) {
            const famMatch = /font-family:\s*['"]([^'"]+)['"]/i.exec(blocks[i]);
            const urlMatch = /url\((https?:\/\/[^)]+)\)/i.exec(blocks[i]);
            if (!famMatch || !urlMatch) continue;
            const family = famMatch[1].trim();
            const fontUrl = urlMatch[1].replace(/['"]/g, '').trim();
            const ext = fontUrl.endsWith('.otf') ? '.otf' : '.ttf';
            const filePath = `${fontDir}/${family.replace(/\s+/g, '_')}_${i}${ext}`;
            const fRes = await fetch(fontUrl);
            if (!fRes.ok) continue;
            fs.writeFileSync(filePath, Buffer.from(await fRes.arrayBuffer()));
            GlobalFonts.registerFromPath(filePath, family);
            loaded++;
        }
        console.log(`[FONTS] ${loaded} varian font komersial siap digunakan.`);
    } catch (err) {
        console.warn('[FONTS] Gagal memuat Google Fonts (fallback sistem):', err.message);
    }
}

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
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(w) || !Number.isFinite(h)) return;
    r = Number.isFinite(r) ? Math.max(0, Math.min(r, Math.min(Math.abs(w), Math.abs(h)) / 2)) : 0;
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
}

function drawFitText(ctx, text, x, y, maxW, fontSize, weight = '800', align = 'center', opts = null) {
    if (!ctx || text === undefined || text === null) return;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    const str = String(text);
    if (!str.length) return;

    const PRESETS = {
        'luxury-gold': {
            family: 'Cinzel', tracking: 0.12,
            fill: ['#FFF9D6', '#FFD700', '#C58B12'],
            stroke: '#1A1104', strokeWidth: 0.05,
            glowColor: 'rgba(255, 215, 0, 0.55)', glowBlur: 0.30,
            shadowColor: 'rgba(0,0,0,0.75)', shadowBlur: 0.14, shadowOffsetY: 0.07
        },
        'editorial-serif': {
            family: 'Playfair Display', tracking: 0.06,
            fill: ['#FFFFFF', '#FDE68A', '#F59E0B'],
            stroke: '#0F172A', strokeWidth: 0.045,
            shadowColor: 'rgba(0,0,0,0.7)', shadowBlur: 0.16, shadowOffsetY: 0.06
        },
        'promo-3d': {
            family: 'Bebas Neue', tracking: 0.06,
            fill: ['#FFFFFF', '#FFE866', '#FFB800'],
            stroke: '#14081A', strokeWidth: 0.08,
            extrude: 6, extrudeColor: '#B80D3C',
            shadowColor: 'rgba(0,0,0,0.7)', shadowBlur: 0.18, shadowOffsetY: 0.10
        },
        'bold-modern': {
            family: 'Montserrat', tracking: 0.08,
            fill: ['#FFFFFF', '#E2E8F0'],
            stroke: '#090D18', strokeWidth: 0.06,
            shadowColor: 'rgba(0,0,0,0.65)', shadowBlur: 0.16, shadowOffsetY: 0.06
        },
        'cyber-neon': {
            family: 'Orbitron', tracking: 0.10,
            fill: ['#E0FFFF', '#00F5D4', '#00B0FF'],
            stroke: '#04121E', strokeWidth: 0.05,
            glowColor: 'rgba(0, 245, 212, 0.75)', glowBlur: 0.35
        },
        'festive-script': {
            family: 'Pacifico', tracking: 0.02,
            fill: ['#FFF9E6', '#FFD166', '#FF9F1C'],
            stroke: '#24101E', strokeWidth: 0.06,
            glowColor: 'rgba(255, 209, 102, 0.45)', glowBlur: 0.24,
            shadowColor: 'rgba(0,0,0,0.65)', shadowBlur: 0.15, shadowOffsetY: 0.07
        }
    };

    let cfg = {};
    if (typeof opts === 'string' && PRESETS[opts]) {
        cfg = Object.assign({}, PRESETS[opts]);
    } else if (opts && typeof opts === 'object') {
        const basePreset = (typeof opts.preset === 'string' && PRESETS[opts.preset]) ? PRESETS[opts.preset] : {};
        cfg = Object.assign({}, basePreset, opts);
    } else {
        cfg = {
            family: 'Montserrat',
            tracking: 0.07,
            stroke: 'rgba(6, 10, 18, 0.85)',
            strokeWidth: 0.05,
            shadowColor: 'rgba(0,0,0,0.6)',
            shadowBlur: 0.15,
            shadowOffsetY: 0.06
        };
    }

    const family = cfg.family || 'Montserrat';
    const fontStyle = cfg.italic ? 'italic ' : '';
    const fontWeight = (family === 'Bebas Neue' || family === 'Pacifico') ? '400' : String(weight || '800');
    const targetSize = (typeof fontSize === 'number' && Number.isFinite(fontSize) && fontSize > 0)
        ? fontSize
        : (maxW && maxW > 0 ? maxW * 0.15 : 24);
    const BASE_PX = 100;
    const tracking = (typeof cfg.tracking === 'number' && Number.isFinite(cfg.tracking)) ? cfg.tracking : 0.05;
    const gap = BASE_PX * tracking;

    ctx.save();
    ctx.translate(x, y);
    ctx.textBaseline = 'middle';
    ctx.font = fontStyle + fontWeight + ' ' + BASE_PX + 'px "' + family + '", sans-serif';

    const chars = Array.from(str);
    const useCharDraw = tracking > 0.001 && family !== 'Pacifico';
    const charWidths = [];
    let totalW = 0;

    if (useCharDraw) {
        for (let i = 0; i < chars.length; i++) {
            const cw = ctx.measureText(chars[i]).width || (BASE_PX * 0.5);
            charWidths.push(cw);
            totalW += cw;
        }
        if (chars.length > 1) totalW += gap * (chars.length - 1);
    } else {
        totalW = ctx.measureText(str).width || (BASE_PX * str.length * 0.55);
    }

    let scale = targetSize / BASE_PX;
    if (maxW && maxW > 0 && totalW > 0 && totalW * scale > maxW) {
        scale = maxW / totalW;
    }
    ctx.scale(scale, scale);

    // Ukuran piksel aktual di kanvas agar blur & shadow proporsional di 720p, 1080p, dan 4K
    const actualPx = BASE_PX * scale;

    const drawPass = (mode, ox, oy) => {
        if (useCharDraw) {
            let startX = (align === 'left' || align === 'start') ? 0 : ((align === 'right' || align === 'end') ? -totalW : -totalW / 2);
            ctx.textAlign = 'center';
            for (let i = 0; i < chars.length; i++) {
                const cx = startX + charWidths[i] / 2 + ox;
                if (mode === 'stroke') ctx.strokeText(chars[i], cx, oy);
                else ctx.fillText(chars[i], cx, oy);
                startX += charWidths[i] + gap;
            }
        } else {
            ctx.textAlign = align;
            if (mode === 'stroke') ctx.strokeText(str, ox, oy);
            else ctx.fillText(str, ox, oy);
        }
    };

    const resolveFill = () => {
        if (Array.isArray(cfg.fill) && cfg.fill.length >= 2) {
            const g = ctx.createLinearGradient(0, -BASE_PX * 0.52, 0, BASE_PX * 0.52);
            for (let i = 0; i < cfg.fill.length; i++) {
                g.addColorStop(i / (cfg.fill.length - 1), cfg.fill[i]);
            }
            return g;
        }
        if (typeof cfg.fill === 'string' && cfg.fill) return cfg.fill;
        return ctx.fillStyle;
    };

    const mainFill = resolveFill();

    // 1. Outer Glow
    if (cfg.glowColor && cfg.glowBlur > 0) {
        ctx.save();
        ctx.shadowColor = cfg.glowColor;
        ctx.shadowBlur = actualPx * cfg.glowBlur;
        ctx.shadowOffsetX = 0;
        ctx.shadowOffsetY = 0;
        ctx.fillStyle = mainFill;
        drawPass('fill', 0, 0);
        ctx.restore();
    }

    // 2. 3D Extrusion
    const extrudeSteps = Math.max(0, Math.min(12, Math.round(cfg.extrude || 0)));
    if (extrudeSteps > 0) {
        ctx.save();
        ctx.fillStyle = cfg.extrudeColor || '#1A0A1E';
        for (let d = extrudeSteps; d >= 1; d--) {
            drawPass('fill', d * 1.3, d * 1.7);
        }
        ctx.restore();
    }

    // 3. Stroke Outline
    if (cfg.stroke && cfg.strokeWidth > 0) {
        ctx.save();
        ctx.lineJoin = 'round';
        ctx.miterLimit = 2;
        ctx.strokeStyle = cfg.stroke;
        ctx.lineWidth = BASE_PX * cfg.strokeWidth;
        if (cfg.shadowColor && extrudeSteps === 0) {
            ctx.shadowColor = cfg.shadowColor;
            ctx.shadowBlur = actualPx * (cfg.shadowBlur || 0.14);
            ctx.shadowOffsetX = actualPx * (cfg.shadowOffsetX || 0);
            ctx.shadowOffsetY = actualPx * (cfg.shadowOffsetY || 0.06);
        }
        drawPass('stroke', 0, 0);
        ctx.restore();
    }

    // 4. Main Fill (Gradient / Solid + Drop Shadow)
    ctx.save();
    if (cfg.shadowColor && !(cfg.stroke && cfg.strokeWidth > 0)) {
        ctx.shadowColor = cfg.shadowColor;
        ctx.shadowBlur = actualPx * (cfg.shadowBlur || 0.14);
        ctx.shadowOffsetX = actualPx * (cfg.shadowOffsetX || 0);
        ctx.shadowOffsetY = actualPx * (cfg.shadowOffsetY || 0.06);
    }
    ctx.fillStyle = mainFill;
    drawPass('fill', 0, 0);
    ctx.restore();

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
function wrapSafeCtx(rawCtx) {
    const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
    const allNum = (...vals) => vals.every(isNum);

    const wrapGrad = (g) => {
        if (!g || typeof g.addColorStop !== 'function') return g;
        const origAdd = g.addColorStop.bind(g);
        g.addColorStop = (offset, color) => {
            const safeOff = isNum(offset) ? Math.max(0, Math.min(1, offset)) : 0;
            try { origAdd(safeOff, String(color || '#000000')); } catch {}
        };
        return g;
    };

    return new Proxy(rawCtx, {
        get(target, prop) {
            const val = target[prop];
            if (typeof val !== 'function') return val;

            if (prop === 'arc') {
                return (x, y, r, s, e, ccw) => {
                    if (!allNum(x, y, r, s, e) || r <= 0) return;
                    return val.call(target, x, y, r, s, e, Boolean(ccw));
                };
            }
            if (prop === 'ellipse') {
                return (x, y, rx, ry, rot, s, e, ccw) => {
                    if (!allNum(x, y, rx, ry, rot, s, e) || rx <= 0 || ry <= 0) return;
                    return val.call(target, x, y, rx, ry, rot, s, e, Boolean(ccw));
                };
            }
            if (prop === 'arcTo') {
                return (x1, y1, x2, y2, r) => {
                    if (!allNum(x1, y1, x2, y2, r) || r < 0) return;
                    return val.call(target, x1, y1, x2, y2, r);
                };
            }
            if (prop === 'moveTo' || prop === 'lineTo' || prop === 'translate') {
                return (x, y) => {
                    if (!allNum(x, y)) return;
                    return val.call(target, x, y);
                };
            }
            if (prop === 'rotate') {
                return (angle) => {
                    if (!isNum(angle)) return;
                    return val.call(target, angle);
                };
            }
            if (prop === 'scale') {
                return (sx, sy) => {
                    if (!allNum(sx, sy) || Math.abs(sx) < 1e-5 || Math.abs(sy) < 1e-5) return;
                    return val.call(target, sx, sy);
                };
            }
            if (prop === 'rect' || prop === 'fillRect' || prop === 'strokeRect' || prop === 'clearRect') {
                return (x, y, w, h) => {
                    if (!allNum(x, y, w, h)) return;
                    return val.call(target, x, y, w, h);
                };
            }
            if (prop === 'roundRect') {
                return (x, y, w, h, radii) => {
                    if (!allNum(x, y, w, h)) return;
                    if (typeof radii === 'number' && !isNum(radii)) radii = 0;
                    return val.call(target, x, y, w, h, radii);
                };
            }
            if (prop === 'bezierCurveTo') {
                return (a, b, c, d, e, f) => {
                    if (!allNum(a, b, c, d, e, f)) return;
                    return val.call(target, a, b, c, d, e, f);
                };
            }
            if (prop === 'quadraticCurveTo') {
                return (a, b, c, d) => {
                    if (!allNum(a, b, c, d)) return;
                    return val.call(target, a, b, c, d);
                };
            }
            if (prop === 'transform' || prop === 'setTransform') {
                return (...args) => {
                    if (args.length >= 6 && !allNum(...args.slice(0, 6))) return;
                    return val.apply(target, args);
                };
            }
            if (prop === 'fillText' || prop === 'strokeText') {
                return (text, x, y, maxW) => {
                    if (text === undefined || text === null || !allNum(x, y)) return;
                    if (maxW !== undefined) {
                        if (!isNum(maxW) || maxW <= 0) return;
                        return val.call(target, String(text), x, y, maxW);
                    }
                    return val.call(target, String(text), x, y);
                };
            }
            if (prop === 'createLinearGradient') {
                return (x0, y0, x1, y1) => wrapGrad(
                    allNum(x0, y0, x1, y1) ? val.call(target, x0, y0, x1, y1) : val.call(target, 0, 0, 1, 1)
                );
            }
            if (prop === 'createRadialGradient') {
                return (x0, y0, r0, x1, y1, r1) => {
                    if (!allNum(x0, y0, r0, x1, y1, r1)) return wrapGrad(val.call(target, 0, 0, 0, 0, 0, 1));
                    return wrapGrad(val.call(target, x0, y0, Math.max(0, r0), x1, y1, Math.max(0.001, r1)));
                };
            }
            if (prop === 'createConicGradient') {
                return (startAngle, x, y) => wrapGrad(
                    allNum(startAngle, x, y) ? val.call(target, startAngle, x, y) : val.call(target, 0, 0, 0)
                );
            }
            if (prop === 'setLineDash') {
                return (segs) => {
                    if (!Array.isArray(segs)) return val.call(target, []);
                    const clean = segs.filter(n => isNum(n) && n >= 0.5);
                    return val.call(target, clean.length ? clean : []);
                };
            }
            return val.bind(target);
        },
        set(target, prop, value) {
            if (prop === 'shadowBlur') {
                target[prop] = isNum(value) ? Math.max(0, Math.min(120, value)) : 0;
                return true;
            }
            if (prop === 'shadowOffsetX' || prop === 'shadowOffsetY' || prop === 'lineDashOffset') {
                target[prop] = isNum(value) ? value : 0;
                return true;
            }
            if (prop === 'lineWidth') {
                if (isNum(value) && value > 0) target[prop] = Math.min(500, value);
                return true;
            }
            if (prop === 'globalAlpha') {
                if (isNum(value)) target[prop] = Math.max(0, Math.min(1, value));
                return true;
            }
            if (prop === 'miterLimit') {
                if (isNum(value) && value > 0) target[prop] = value;
                return true;
            }
            target[prop] = value;
            return true;
        }
    });
}

async function renderToMP4(drawFn) {
        const canvas = createCanvas(WIDTH, HEIGHT);
    const ctx = canvas.getContext('2d');
    const safeCtx = wrapSafeCtx(ctx);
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
                drawFn(safeCtx, shiftedTime, WIDTH, HEIGHT);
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
        await loadGoogleFonts();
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
