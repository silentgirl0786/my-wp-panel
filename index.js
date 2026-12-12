const express = require('express');
const { default: makeWASocket, useMultiFileAuthState, DisconnectReason } = require('@whiskeysockets/baileys');
const pino = require('pino');

const app = express();
const PORT = process.env.PORT || 10000;
app.get('/', (req, res) => res.send('Bot Online ✅'));
app.listen(PORT, () => console.log('Server running on port ' + PORT));

async function startBot() {
  const { state, saveCreds } = await useMultiFileAuthState('auth_info');
  const sock = makeWASocket({
    auth: state,
    logger: pino({ level: 'silent' }),
    printQRInTerminal: false,
    browser: ["Ubuntu", "Chrome", "20.0.04"]
  });

  // Agar pehle se pair nahi hai, toh Pairing Code mango
  if (!sock.authState.creds.registered) {
    const phoneNumber = "91XXXXXXXXXX"; // Yahan apna number daal, bina + ke, jaise 919876543210
    setTimeout(async () => {
      try {
        const code = await sock.requestPairingCode(phoneNumber);
        console.log("===== PAIRING CODE: " + code + " =====");
      } catch (e) {
        console.log("Pairing Code Error:", e.message);
      }
    }, 3000);
  }

  sock.ev.on('creds.update', saveCreds);

  sock.ev.on('connection.update', (update) => {
    const { connection, lastDisconnect } = update;
    if (connection === 'close') {
      const shouldReconnect = lastDisconnect?.error?.output?.statusCode !== DisconnectReason.loggedOut;
      console.log('Connection closed, code: 408 - Reconnecting...', shouldReconnect);
      if (shouldReconnect) startBot();
    } else if (connection === 'open') {
      console.log('✅ BOT PAIRED SUCCESSFULLY! Connected!');
    }
  });
}
startBot();
