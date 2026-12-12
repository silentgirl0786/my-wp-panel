const express = require('express');
const { default: makeWASocket, useMultiFileAuthState, DisconnectReason, fetchLatestBaileysVersion } = require('@whiskeysockets/baileys');
const pino = require('pino');

const app = express();
const PORT = process.env.PORT || 10000;
app.get('/', (req, res) => res.send('Bot Online ✅'));
app.listen(PORT, () => console.log('Server running on port ' + PORT));

let pairingRequested = false; // Ye loop rokega

async function startBot() {
  const { version } = await fetchLatestBaileysVersion();
  const { state, saveCreds } = await useMultiFileAuthState('auth_info');
  
  const sock = makeWASocket({
    version,
    auth: state,
    logger: pino({ level: 'silent' }),
    printQRInTerminal: false,
    browser: ["Ubuntu", "Chrome", "20.0.04"]
  });

  sock.ev.on('creds.update', saveCreds);

  sock.ev.on('connection.update', async (update) => {
    const { connection, lastDisconnect } = update;

    if (connection === 'open') {
      console.log('✅ BOT PAIRED SUCCESSFULLY!');
      pairingRequested = false;
    }

    if (connection === 'close') {
      const code = lastDisconnect?.error?.output?.statusCode;
      console.log('Connection closed, code:', code);
      if (code !== DisconnectReason.loggedOut) {
        // 5 second ruk ke reconnect kar, turant nahi
        setTimeout(() => startBot(), 5000);
      }
    }

    // Pairing Code SIRF ek baar mango
    if (!sock.authState.creds.registered && !pairingRequested) {
      pairingRequested = true;
      const phoneNumber = "91XXXXXXXXXX"; // Apna number yahan
      setTimeout(async () => {
        try {
          const pairingCode = await sock.requestPairingCode(phoneNumber);
          console.log("===== PAIRING CODE: " + pairingCode + " =====");
          console.log("Is code ko 30 second ke andar WhatsApp me daal de!");
        } catch (e) {
          console.log("Pairing Error:", e.message);
          pairingRequested = false;
        }
      }, 4000);
    }
  });
}
startBot();
