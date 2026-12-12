const express = require('express');
const { default: makeWASocket, useMultiFileAuthState, DisconnectReason, fetchLatestBaileysVersion } = require('@whiskeysockets/baileys');
const pino = require('pino');
const multer = require('multer');
const fs = require('fs');
const path = require('path');

const app = express();
const AUTH_DIR = path.join(__dirname, 'auth_info');
const UPLOAD_DIR = path.join(__dirname, 'uploads');

if (!fs.existsSync(UPLOAD_DIR)) {
    fs.mkdirSync(UPLOAD_DIR, { recursive: true });
}

const upload = multer({ dest: UPLOAD_DIR });

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

let sock = null;
let isConnected = false;
let isRunning = false;
let loopInterval = null;

function clearAuthFolder() {
    if (fs.existsSync(AUTH_DIR)) {
        fs.rmSync(AUTH_DIR, { recursive: true, force: true });
    }
}

async function initSocket(phoneNumber = null, res = null) {
    try {
        if (phoneNumber) {
            isConnected = false;
            if (sock) {
                try {
                    sock.ev.removeAllListeners();
                    sock.end(new Error('Restarting for new pairing'));
                } catch (_) {}
                sock = null;
            }
            clearAuthFolder();
        }

        const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
        const { version } = await fetchLatestBaileysVersion();

        const currentSock = makeWASocket({
            version,
            logger: pino({ level: 'silent' }),
            printQRInTerminal: false,
            auth: state,
            browser: ['Ubuntu', 'Chrome', '20.0.04'],
            connectTimeoutMs: 60000,
            defaultQueryTimeoutMs: 60000
        });

        sock = currentSock;

        currentSock.ev.on('creds.update', saveCreds);

        currentSock.ev.on('connection.update', (update) => {
            if (sock !== currentSock) return;

            const { connection, lastDisconnect } = update;

            if (connection === 'open') {
                isConnected = true;
                console.log('WhatsApp Successfully Connected!');
            } else if (connection === 'close') {
                isConnected = false;
                const statusCode = lastDisconnect?.error?.output?.statusCode;
                const shouldReconnect = statusCode !== DisconnectReason.loggedOut;
                console.log('Connection closed. Status:', statusCode);

                if (shouldReconnect && !phoneNumber) {
                    setTimeout(() => {
                        initSocket(null, null);
                    }, 3000);
                }
            }
        });

        if (phoneNumber && !currentSock.authState.creds.registered) {
            setTimeout(async () => {
                try {
                    const cleanNumber = String(phoneNumber).replace(/[^0-9]/g, '');
                    const code = await currentSock.requestPairingCode(cleanNumber);
                    if (res && !res.headersSent) {
                        res.json({ success: true, pairingCode: code });
                    }
                } catch (err) {
                    console.error('Pairing code error:', err);
                    if (res && !res.headersSent) {
                        res.status(500).json({ success: false, error: 'Pairing code generate nahi ho saka' });
                    }
                }
            }, 2500);
        } else if (res && !res.headersSent) {
            res.json({ success: true, message: 'Socket ready' });
        }
    } catch (err) {
        console.error('initSocket error:', err);
        if (res && !res.headersSent) {
            res.status(500).json({ success: false, error: 'WhatsApp socket start nahi ho saka' });
        }
    }
}

app.post('/api/pair', async (req, res) => {
    const { phoneNumber } = req.body;
    const cleanNumber = String(phoneNumber || '').replace(/[^0-9]/g, '');
    if (!cleanNumber || cleanNumber.length < 8) {
        return res.status(400).json({ error: 'Country code ke saath sahi phone number daalein' });
    }
    await initSocket(cleanNumber, res);
});

app.get('/api/groups', async (req, res) => {
    try {
        if (!sock || !isConnected) {
            return res.status(400).json({ error: 'Pehle WhatsApp pairing complete karein' });
        }
        const groups = await sock.groupFetchAllParticipating();
        const groupList = Object.values(groups).map((g) => ({
            id: g.id,
            subject: g.subject
        }));
        res.json({ groups: groupList });
    } catch (err) {
        res.status(500).json({ error: 'Groups load nahi ho sake' });
    }
});

app.post('/api/start', upload.single('messageFile'), (req, res) => {
    if (!sock || !isConnected) {
        if (req.file && fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
        return res.status(400).json({ error: 'Pehle WhatsApp connect karein' });
    }

    if (isRunning) {
        if (req.file && fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
        return res.json({ status: 'Process pehle se chal raha hai' });
    }

    const { targetJid, delaySec } = req.body;
    if (!req.file || !targetJid) {
        if (req.file && fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
        return res.status(400).json({ error: 'Target group aur .txt message file dono zaroori hain' });
    }

    const messages = fs
        .readFileSync(req.file.path, 'utf-8')
        .split(/\r?\n/)
        .filter((line) => line.trim() !== '');

    fs.unlinkSync(req.file.path);

    if (messages.length === 0) {
        return res.status(400).json({ error: 'Uploaded file khali hai' });
    }

    isRunning = true;
    let index = 0;
    const intervalTime = Math.max(1, parseInt(delaySec, 10) || 5) * 1000;

    loopInterval = setInterval(async () => {
        if (!isRunning || !sock || !isConnected) return;
        try {
            await sock.sendMessage(targetJid, { text: messages[index] });
            console.log(`Sent: ${messages[index]}`);
            index = (index + 1) % messages.length;
        } catch (err) {
            console.error('Message bhejne mein error:', err);
        }
    }, intervalTime);

    res.json({ status: 'Loader Start Ho Gaya Hai!' });
});

app.post('/api/stop', (req, res) => {
    isRunning = false;
    if (loopInterval) {
        clearInterval(loopInterval);
        loopInterval = null;
    }
    res.json({ status: 'Process Rok Diya Gaya Hai!' });
});

const PORT = process.env.PORT || 20050;
app.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`);
    initSocket(null, null);
});
