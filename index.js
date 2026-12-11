const express = require('express');
const fs = require('fs');
const path = require('path');
const pino = require('pino');
const {
  default: makeWASocket,
  useMultiFileAuthState,
  fetchLatestBaileysVersion,
  Browsers,
  DisconnectReason
} = require('@whiskeysockets/baileys');

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const AUTH_DIR = path.join(__dirname, 'auth_info');
let sock = null;
let isConnected = false;
let loopTimer = null;

async function startSocket(phoneForPairing = null) {
  const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
  const { version } = await fetchLatestBaileysVersion();

  sock = makeWASocket({
    version,
    logger: pino({ level: 'silent' }),
    printQRInTerminal: false,
    browser: Browsers.macOS('Desktop'),
    markOnlineOnConnect: false,
    auth: state,
    syncFullHistory: false
  });

  sock.ev.on('creds.update', saveCreds);

  sock.ev.on('connection.update', async (update) => {
    const { connection, lastDisconnect } = update;
    if (connection === 'open') {
      isConnected = true;
      console.log('WhatsApp Connected Successfully!');
    } else if (connection === 'close') {
      isConnected = false;
      const statusCode = lastDisconnect?.error?.output?.statusCode;
      console.log('Connection closed, code:', statusCode);
      if (statusCode !== DisconnectReason.loggedOut && statusCode !== 405 && statusCode !== 400) {
        setTimeout(() => startSocket(), 4000);
      }
    }
  });

  if (phoneForPairing && !state.creds.registered) {
    const cleanPhone = phoneForPairing.replace(/[^0-9]/g, '');
    if (cleanPhone.length < 10) {
      throw new Error('Sahi country code ke saath number daalein');
    }
    await new Promise((r) => setTimeout(r, 3500));
    const code = await sock.requestPairingCode(cleanPhone);
    return code;
  }
  return null;
}

app.post('/connect', async (req, res) => {
  try {
    const { phone } = req.body;
    if (!phone) return res.json({ success: false, error: 'Phone number daalein' });

    if (fs.existsSync(AUTH_DIR)) {
      fs.rmSync(AUTH_DIR, { recursive: true, force: true });
    }
    isConnected = false;

    const pairingCode = await startSocket(phone);
    res.json({ success: true, pairingCode });
  } catch (err) {
    console.error('Pairing error:', err);
    res.json({ success: false, error: err?.message || 'Bad Request' });
  }
});

app.get('/groups', async (req, res) => {
  try {
    if (!sock || !isConnected) {
      return res.json({ success: false, error: 'Pehle WhatsApp connect karein' });
    }
    const groups = await sock.groupFetchAllParticipating();
    const list = Object.values(groups).map((g) => ({
      name: g.subject,
      jid: g.id
    }));
    res.json({ success: true, groups: list });
  } catch (err) {
    res.json({ success: false, error: err.message });
  }
});

app.post('/start', async (req, res) => {
  const { targetJid, message, delaySec } = req.body;
  if (!sock || !isConnected) {
    return res.json({ error: 'WhatsApp abhi connected nahi hai!' });
  }
  if (!targetJid || !message) {
    return res.json({ error: 'Target JID aur Message dono bharein!' });
  }

  if (loopTimer) clearInterval(loopTimer);
  const delayMs = Math.max(10, Number(delaySec) || 180) * 1000;

  const sendMsg = async () => {
    try {
      await sock.sendMessage(targetJid.trim(), { text: message });
      console.log('Message sent to:', targetJid);
    } catch (e) {
      console.error('Send error:', e.message);
    }
  };

  await sendMsg();
  loopTimer = setInterval(sendMsg, delayMs);
  res.json({ status: `Process shuru ho gaya! Har ${delayMs / 1000}s mein message jayega.` });
});

app.post('/stop', (req, res) => {
  if (loopTimer) {
    clearInterval(loopTimer);
    loopTimer = null;
  }
  res.json({ status: 'Process rok diya gaya.' });
});

const PORT = process.env.PORT || 10000;
app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
  if (fs.existsSync(AUTH_DIR)) {
    startSocket().catch(console.error);
  }
});
