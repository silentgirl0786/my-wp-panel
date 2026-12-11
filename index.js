const express = require('express');
const { default: makeWASocket, useMultiFileAuthState, delay } = require('@whiskeysockets/baileys');
const pino = require('pino');
const path = require('path');

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

let sock;
let isRunning = false;
let loopInterval;

async function startWhatsApp(phoneNumber, res) {
    const { state, saveCreds } = await useMultiFileAuthState('./auth_info');
    sock = makeWASocket({
        auth: state,
        logger: pino({ level: 'silent' }),
        printQRInTerminal: false
    });

    sock.ev.on('creds.update', saveCreds);

    if (!sock.authState.creds.registered && phoneNumber) {
        await delay(2000);
        try {
            const code = await sock.requestPairingCode(phoneNumber.replace(/[^0-9]/g, ''));
            if (res && !res.headersSent) {
                return res.json({ success: true, pairingCode: code });
            }
        } catch (err) {
            if (res && !res.headersSent) {
                return res.json({ success: false, error: 'Pairing code nahi ban paya. Number check karein.' });
            }
        }
    }
}

app.get('/ping', (req, res) => {
    res.send('Alive!');
});

app.post('/connect', async (req, res) => {
    const { phone } = req.body;
    if (!phone) return res.json({ success: false, error: 'Phone number daalein' });
    await startWhatsApp(phone, res);
});

app.post('/start', (req, res) => {
    const { targetJid, message, delaySec } = req.body;
    if (!sock) return res.json({ success: false, error: 'Pehle WhatsApp connect karein' });
    if (!targetJid || !message) return res.json({ success: false, error: 'Target aur message dono bharein' });
    if (isRunning) return res.json({ success: false, error: 'Process pehle se chal raha hai' });

    isRunning = true;
    const seconds = parseInt(delaySec) || 180;
    const waitTime = Math.max(seconds * 1000, 10000);

    loopInterval = setInterval(async () => {
        if (!isRunning) return;
        try {
            await sock.sendMessage(targetJid, { text: message });
        } catch (e) {
            console.log('Message error:', e.message);
        }
    }, waitTime);

    res.json({ success: true, status: `Process Started (${seconds}s gap)` });
});

app.post('/stop', (req, res) => {
    isRunning = false;
    clearInterval(loopInterval);
    res.json({ success: true, status: 'Process Stopped' });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Server running on port ${PORT}`));
