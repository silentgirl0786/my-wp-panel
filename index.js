const express = require('express');
const fs = require('fs');
const path = require('path');
const pino = require('pino');
const {
  default: makeWASocket,
  useMultiFileAuthState,
  fetchLatestBaileysVersion,
  DisconnectReason
} = require('@whiskeysockets/baileys');

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const AUTH_DIR = path.join(__dirname, 'auth_info');
let sock = null;
let isConnected = false;
let loopTimer = null;

function waitForSocketReady(socket) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error('Socket ready hone mein zyada waqt laga (timeout)'));
    }, 25000);

    function onUpdate(update) {
      if (update.qr || update.connection === 'connecting' || update.connection === 'open') {
        cleanup();
        resolve();
      } else if (update.connection === 'close') {
        const code = update.lastDisconnect?.error?.output?.statusCode;
        cleanup();
        reject(new Error(`Socket band ho gaya (code: ${code || 'unknown'})`));
      }
    }

    function cleanup() {
      clearTimeout(timer);
      socket.ev.off('connection.update', onUpdate);
    }

    socket.ev.on('connection.update', onUpdate);
  });
}

async function startSocket(phoneForPairing = null) {
  const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
  const { version } = await fetchLatestBaileysVersion();

  sock = makeWASocket({
    version,
    logger: pino({ level: 'silent' }),
    printQRInTerminal: false,
    browser: ['Ubuntu', 'Chrome', '20.0.04'],
    markOnlineOnConnect: false,
    connectTimeoutMs: 60000,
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
      if (
        statusCode !== DisconnectReason.loggedOut &&
        statusCode !== 405 &&
        statusCode !== 400 &&
        statusCode !== 408
      ) {
        setTimeout(() => startSocket(), 4000);
      }
    }
  });

  if (phoneForPairing && !state.creds.registered) {
    const cleanPhone = phoneForPairing.replace(/[^0-9]/g, '');
    if (cleanPhone.length < 10) {
      throw new Error('Sahi country code ke saath number daalein');
    }
    await waitForSocketReady(sock);
    await new Promise((r) => setTimeout(r, 1500));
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
    res.json({ success: false, error: err?.message || 'Pairing failed' });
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
