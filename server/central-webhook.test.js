const assert = require('node:assert/strict');
const {
  buildCentralWebhookPayload,
  dispatchCentralWebhook
} = require('./central-webhook');

// 1. Texto simples (recebida)
{
  const payload = buildCentralWebhookPayload({
    accountId: 'kihap-main',
    accountLabel: 'Kihap Comercial',
    msg: {
      key: { id: 'MSG1', remoteJid: '5548999991111@s.whatsapp.net', fromMe: false },
      pushName: 'Maria',
      message: { conversation: 'Olá, quero agendar aula experimental' }
    }
  });
  assert.deepEqual(payload, {
    channelId: 'kihap-main',
    channelName: 'Kihap Comercial',
    chatId: '5548999991111@s.whatsapp.net',
    contactName: 'Maria',
    contactPhone: '5548999991111',
    messageId: 'MSG1',
    messageType: 'text',
    messageText: 'Olá, quero agendar aula experimental',
    isGroup: false,
    fromMe: false,
    hasMetaAdCard: false,
    ctwaClid: null,
    metaAdId: null,
    metaHeadline: null,
    referral: null
  });
}

// 2. Grupo (@g.us)
{
  const payload = buildCentralWebhookPayload({
    accountId: 'kihap-main',
    accountLabel: '',
    msg: {
      key: { id: 'MSG2', remoteJid: '120363022222@g.us', fromMe: false },
      pushName: 'João',
      message: { imageMessage: { caption: 'Foto da turma' } }
    }
  });
  assert.equal(payload.channelName, 'kihap-main');
  assert.equal(payload.isGroup, true);
  assert.equal(payload.contactPhone, '');
  assert.equal(payload.messageType, 'image');
  assert.equal(payload.messageText, 'Foto da turma');
}

// 3. Mensagem enviada manualmente pela equipe (fromMe: true)
{
  const payload = buildCentralWebhookPayload({
    accountId: 'kihap-main',
    accountLabel: 'Kihap',
    msg: {
      key: { id: 'MSG3', remoteJid: '5548988882222@s.whatsapp.net', fromMe: true },
      message: { extendedTextMessage: { text: 'Posso te atender agora!' } }
    }
  });
  assert.equal(payload.fromMe, true);
  assert.equal(payload.messageType, 'text');
  assert.equal(payload.messageText, 'Posso te atender agora!');
  assert.equal(payload.contactName, '');
}

// 4. Conversa @lid sem telefone (e com pnJid)
{
  const withoutPn = buildCentralWebhookPayload({
    accountId: 'kihap-main',
    accountLabel: 'Kihap',
    msg: {
      key: { id: 'MSG4A', remoteJid: '12345678901234@lid', fromMe: false },
      pushName: 'Contato LID',
      message: { conversation: 'Oi' }
    }
  });
  assert.equal(withoutPn.contactPhone, '');

  const withPn = buildCentralWebhookPayload({
    accountId: 'kihap-main',
    accountLabel: 'Kihap',
    msg: {
      key: { id: 'MSG4B', remoteJid: '12345678901234@lid', fromMe: false },
      pushName: 'Contato LID',
      message: { conversation: 'Oi' }
    },
    pnJid: '5548977773333@s.whatsapp.net'
  });
  assert.equal(withPn.contactPhone, '5548977773333');
}

// 5. Meta Ads / externalAdReply
{
  const adObj = {
    ctwaClid: 'CLID_ABC_123',
    sourceId: 'AD_999',
    title: 'Aula Grátis Jiu-Jitsu',
    sourceUrl: 'https://fb.me/xyz'
  };
  const payload = buildCentralWebhookPayload({
    accountId: 'kihap-main',
    accountLabel: 'Kihap',
    msg: {
      key: { id: 'MSG5', remoteJid: '5548966664444@s.whatsapp.net', fromMe: false },
      pushName: 'Lucas',
      message: {
        extendedTextMessage: {
          text: 'Vi o anúncio e quero saber mais',
          contextInfo: { externalAdReply: adObj }
        }
      }
    }
  });
  assert.equal(payload.hasMetaAdCard, true);
  assert.equal(payload.ctwaClid, 'CLID_ABC_123');
  assert.equal(payload.metaAdId, 'AD_999');
  assert.equal(payload.metaHeadline, 'Aula Grátis Jiu-Jitsu');
  assert.deepEqual(payload.referral, adObj);
}

// 6. Ignorar status@broadcast, sem id, e mensagens de protocolo
{
  assert.equal(buildCentralWebhookPayload({
    accountId: 'a',
    msg: { key: { id: 'X', remoteJid: 'status@broadcast' }, message: { conversation: 'status' } }
  }), null);
  assert.equal(buildCentralWebhookPayload({
    accountId: 'a',
    msg: { key: { remoteJid: '5548999991111@s.whatsapp.net' }, message: { conversation: 'sem id' } }
  }), null);
  assert.equal(buildCentralWebhookPayload({
    accountId: 'a',
    msg: { key: { id: 'P1', remoteJid: '5548999991111@s.whatsapp.net' }, message: { protocolMessage: { type: 0 } } }
  }), null);
}

// 7. dispatchCentralWebhook: URL vazia não chama fetch; com URL + secret envia header correto
{
  let called = 0;
  dispatchCentralWebhook({
    url: '',
    secret: 'SECRET_SHOULD_NOT_LEAK',
    payload: { channelId: 'a' },
    fetchImpl: () => { called++; return Promise.resolve({ ok: true }); }
  });
  assert.equal(called, 0);

  let captured = null;
  dispatchCentralWebhook({
    url: 'https://example.test/webhook',
    secret: 'TEST_SECRET_VALUE',
    payload: { channelId: 'kihap-main', messageId: 'MSG1' },
    fetchImpl: (url, opts) => {
      captured = { url, opts };
      return Promise.resolve({ ok: true });
    }
  });
  assert.equal(captured.url, 'https://example.test/webhook');
  assert.equal(captured.opts.method, 'POST');
  assert.equal(captured.opts.headers['Content-Type'], 'application/json');
  assert.equal(captured.opts.headers['x-ai-webhook-secret'], 'TEST_SECRET_VALUE');
  assert.ok(captured.opts.signal instanceof AbortSignal);
}

console.log('ALL CENTRAL WEBHOOK TESTS PASSED (7/7)');
