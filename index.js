const express = require('express');
const { default: makeWASocket, useMultiFileAuthState, DisconnectReason } = require('@whiskeysockets/baileys');
const pino = require('pino');
const multer = require('multer');
const fs = require('fs');

const app = express();

// Render par uploads folder na ho to automatically create karein
if (!fs.existsSync('uploads')) {
    fs.mkdirSync('uploads');
}

const upload = multer({ dest: 'uploads/' });

app.use(express.json());
app.use(express.static('public'));

let sock;
let isRunning = false;
let loopInterval = null;

async function connectToWhatsApp(phoneNumber = null, res = null) {
    const { state, saveCreds } = await useMultiFileAuthState('auth_info');

    sock = makeWASocket({
        logger: pino({ level: 'silent' }),
        printQRInTerminal: false,
        auth: state,
        browser: ['Ubuntu', 'Chrome', '20.0.04']
    });

    if (phoneNumber && !sock.authState.creds.registered) {
        setTimeout(async () => {
            try {
                const cleanNumber = phoneNumber.replace(/[^0-9]/g, '');
                const code = await sock.requestPairingCode(cleanNumber);
                if (res && !res.headersSent) {
                    res.json({ success: true, pairingCode: code });
                }
            } catch (err) {
                if (res && !res.headersSent) {
                    res.status(500).json({ success: false, error: 'Pairing code generate nahi ho saka' });
                }
            }
        }, 3000);
    }

    sock.ev.on('creds.update', saveCreds);

    sock.ev.on('connection.update', (update) => {
        const { connection, lastDisconnect } = update;
        if (connection === 'close') {
            const shouldReconnect = lastDisconnect?.error?.output?.statusCode !== DisconnectReason.loggedOut;
            if (shouldReconnect) {
                connectToWhatsApp();
            }
        } else if (connection === 'open') {
            console.log('WhatsApp Successfully Connected!');
        }
    });
}

app.post('/api/pair', async (req, res) => {
    const { phoneNumber } = req.body;
    if (!phoneNumber) {
        return res.status(400).json({ error: 'Phone number zaroori hai' });
    }
    await connectToWhatsApp(phoneNumber, res);
});

app.get('/api/groups', async (req, res) => {
    try {
        if (!sock) {
            return res.status(400).json({ error: 'Pehle WhatsApp connect karein' });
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
    if (isRunning) {
        return res.json({ status: 'Process pehle se chal raha hai' });
    }

    const { targetJid, delaySec } = req.body;
    if (!req.file || !targetJid) {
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
        if (!isRunning || !sock) return;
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
});
