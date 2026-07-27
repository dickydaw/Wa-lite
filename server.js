const { makeWASocket, useMultiFileAuthState, DisconnectReason } = require('@whiskeysockets/baileys');
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const QRCode = require('qrcode');
const pino = require('pino');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static(__dirname));

let sock;

async function connectToWhatsApp() {
    // Menyimpan sesi agar tidak perlu scan QR berulang kali
    const { state, saveCreds } = await useMultiFileAuthState('auth_info_baileys');

    sock = makeWASocket({
        auth: state,
        printQRInTerminal: false,
        logger: pino({ level: 'silent' }) // Menghemat konsumsi RAM
    });

    sock.ev.on('creds.update', saveCreds);

    // Menangani status koneksi & QR Code
    sock.ev.on('connection.update', async (update) => {
        const { connection, lastDisconnect, qr } = update;

        if (qr) {
            const qrImageUrl = await QRCode.toDataURL(qr);
            io.emit('qr', qrImageUrl);
        }

        if (connection === 'open') {
            console.log('✅ WA Lite Terhubung!');
            io.emit('connected', true);
        } else if (connection === 'close') {
            const statusCode = (lastDisconnect?.error)?.output?.statusCode;
            const shouldReconnect = statusCode !== DisconnectReason.loggedOut;
            if (shouldReconnect) connectToWhatsApp();
        }
    });

    // Menerima Pesan Masuk
    sock.ev.on('messages.upsert', async ({ messages }) => {
        const msg = messages[0];
        if (!msg.message || msg.key.fromMe) return;

        const sender = msg.key.remoteJid;
        const text = msg.message.conversation || msg.message.extendedTextMessage?.text || '';

        io.emit('new_message', { from: sender, text: text });
    });
}

// Komunikasi dengan Frontend Web via WebSocket
io.on('connection', (socket) => {
    socket.on('send_message', async (data) => {
        const { number, message } = data;
        const cleanNum = number.replace(/[^0-9]/g, '');
        const jid = `${cleanNum}@s.whatsapp.net`;
        
        if (sock) {
            await sock.sendMessage(jid, { text: message });
            socket.emit('message_sent', { to: jid, text: message });
        }
    });
});

connectToWhatsApp();

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`Server aktif di port ${PORT}`));
