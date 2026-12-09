const {
  default: makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
  downloadContentFromMessage
} = require('@whiskeysockets/baileys');
const pino = require('pino');
const fs = require('fs');
const path = require('path');
const ffmpeg = require('fluent-ffmpeg');

// Pon aquí el número del bot con código de país, sin '+' ni espacios
const NUMERO_BOT = '584120000000';

async function iniciarBot() {
  const { state, saveCreds } = await useMultiFileAuthState('sesion_bot');

  const sock = makeWASocket({
    logger: pino({ level: 'silent' }),
    auth: state,
    browser: ['BotStickers', 'Chrome', '1.0.0']
  });

  sock.ev.on('creds.update', saveCreds);

  if (!sock.authState.creds.registered) {
    setTimeout(async () => {
      try {
        const numeroLimpio = NUMERO_BOT.replace(/\D/g, '');
        const codigo = await sock.requestPairingCode(numeroLimpio);
        console.log('CODIGO DE VINCULACION (8 digitos):', codigo);
      } catch (err) {
        console.error('No se pudo generar el codigo de vinculacion:', err);
      }
    }, 4000);
  }

  sock.ev.on('connection.update', (update) => {
    const { connection, lastDisconnect } = update;

    if (connection === 'close') {
      const statusCode = lastDisconnect?.error?.output?.statusCode;
      const reconectar = statusCode !== DisconnectReason.loggedOut;
      console.log('Conexión cerrada. Reconectando:', reconectar);
      if (reconectar) iniciarBot();
    } else if (connection === 'open') {
      console.log('¡Bot conectado a WhatsApp y listo!');
    }
  });

  sock.ev.on('messages.upsert', async ({ messages }) => {
    const msg = messages[0];
    if (!msg.message || msg.key.fromMe) return;

    const chatId = msg.key.remoteJid;
    const esGrupo = chatId.endsWith('@g.us');
    if (!esGrupo) return;

    const contenido = msg.message;
    const imagen = contenido.imageMessage;
    const video = contenido.videoMessage;

    const texto =
      contenido.conversation ||
      contenido.extendedTextMessage?.text ||
      imagen?.caption ||
      video?.caption ||
      '';

    const comando = texto.trim().toLowerCase();
    if (!comando.startsWith('!s') && !comando.startsWith('!sticker')) return;

    try {
      if (imagen) {
        const stream = await downloadContentFromMessage(imagen, 'image');
        const chunks = [];
        for await (const chunk of stream) chunks.push(chunk);
        const bufferImagen = Buffer.concat(chunks);

        const inputPath = path.join('/tmp', `img_${Date.now()}.jpg`);
        const outputSticker = path.join('/tmp', `stk_${Date.now()}.webp`);
        fs.writeFileSync(inputPath, bufferImagen);

        await new Promise((resolve, reject) => {
          ffmpeg(inputPath)
            .outputOptions([
              '-vcodec libwebp',
              '-vf scale=512:512:force_original_aspect_ratio=decrease,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=#00000000',
              '-loop 0',
              '-preset default',
              '-an',
              '-vsync 0'
            ])
            .save(outputSticker)
            .on('end', resolve)
            .on('error', reject);
        });

        await sock.sendMessage(
          chatId,
          { sticker: fs.readFileSync(outputSticker) },
          { quoted: msg }
        );

        fs.unlinkSync(inputPath);
        fs.unlinkSync(outputSticker);
      } else if (video) {
        const stream = await downloadContentFromMessage(video, 'video');
        const chunks = [];
        for await (const chunk of stream) chunks.push(chunk);
        const bufferVideo = Buffer.concat(chunks);

        const inputPath = path.join('/tmp', `vid_${Date.now()}.mp4`);
        const outputSticker = path.join('/tmp', `stk_${Date.now()}.webp`);
        const outputAudio = path.join('/tmp', `aud_${Date.now()}.mp3`);
        fs.writeFileSync(inputPath, bufferVideo);

        await new Promise((resolve, reject) => {
          ffmpeg(inputPath)
            .setDuration(6)
            .outputOptions([
              '-vcodec libwebp',
              '-vf scale=512:512:force_original_aspect_ratio=decrease,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=#00000000',
              '-fps 12',
              '-loop 0',
              '-preset default',
              '-an',
              '-vsync 0'
            ])
            .save(outputSticker)
            .on('end', resolve)
            .on('error', reject);
        });

        await new Promise((resolve, reject) => {
          ffmpeg(inputPath)
            .setDuration(6)
            .noVideo()
            .audioCodec('libmp3lame')
            .save(outputAudio)
            .on('end', resolve)
            .on('error', reject);
        });

        await sock.sendMessage(
          chatId,
          { sticker: fs.readFileSync(outputSticker) },
          { quoted: msg }
        );

        await sock.sendMessage(
          chatId,
          {
            audio: fs.readFileSync(outputAudio),
            mimetype: 'audio/mpeg',
            ptt: false
          },
          { quoted: msg }
        );

        fs.unlinkSync(inputPath);
        fs.unlinkSync(outputSticker);
        fs.unlinkSync(outputAudio);
      } else {
        await sock.sendMessage(
          chatId,
          { text: 'Envía una *imagen* o *video corto* con *!s* para crear tu sticker.' },
          { quoted: msg }
        );
      }
    } catch (err) {
      console.error('Error procesando el comando:', err);
      await sock.sendMessage(
        chatId,
        { text: 'Hubo un problema al procesar el archivo.' },
        { quoted: msg }
      );
    }
  });
}

iniciarBot();
