import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { MotorOpenWA, estadoDoStatus, numeroDaMensagemOpenWa, tipoOpenWa, escolherMidia } from '../src/motor-openwa.js';
import { assinaturaOpenWaConfere } from '../src/http.js';

const S = 'khub-c5b82d42-cd59-443e-bb3d-c0c8cbdad2a3';
const AGORA = Math.floor(Date.now() / 1000);

/** OpenWA falso: guarda as chamadas e responde como a API 0.25. */
function openwaFalso({ status = 'qr_ready', envio } = {}) {
  const st = { sessoes: [], webhooks: [], chamadas: [], status, chats: [], historico: {}, guardadas: {} };
  const resp = (code, j) => ({ ok: code < 300, status: code, text: async () => JSON.stringify(j) });
  const arquivo = (buf, mime) => ({ ok: true, status: 200, headers: { get: (h) => (h === 'content-type' ? mime : null) }, arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length) });
  const fetchImpl = async (url, init) => {
    const u = new URL(url);
    const p = u.pathname;
    const corpo = init.body ? JSON.parse(init.body) : undefined;
    st.chamadas.push({ m: init.method, p, q: u.search, corpo, chave: init.headers['X-API-Key'] });
    if (init.method === 'GET' && p.startsWith('/api/sessions/owa-1/messages/') && p.endsWith('/media')) {
      const g = st.guardadas[decodeURIComponent(p.split('/')[6])];
      return g ? arquivo(g.buf, g.mime) : resp(404, { message: 'No media stored for this message' });
    }
    if (init.method === 'GET' && p === '/api/sessions') return resp(200, st.sessoes);
    if (init.method === 'POST' && p === '/api/sessions') {
      const s = { id: 'owa-1', name: corpo.name, status: 'created' };
      st.sessoes.push(s);
      return resp(201, s);
    }
    if (p === '/api/sessions/owa-1/webhooks' && init.method === 'GET') return resp(200, st.webhooks);
    if (p === '/api/sessions/owa-1/webhooks' && init.method === 'POST') { st.webhooks.push({ id: 'w1', ...corpo }); return resp(201, { id: 'w1' }); }
    if (init.method === 'GET' && p === '/api/sessions/owa-1') return resp(200, { id: 'owa-1', name: S, status: st.status, phone: st.status === 'ready' ? '5518997053553' : null });
    if (init.method === 'POST' && p === '/api/sessions/owa-1/start') { st.status = st.status === 'created' ? 'qr_ready' : st.status; return resp(200, { id: 'owa-1', status: st.status }); }
    if (p === '/api/sessions/owa-1/qr') return resp(200, { qrCode: 'data:image/png;base64,QQ==', status: 'qr_ready' });
    if (p === '/api/sessions/owa-1/messages/send-text') return envio ? envio(corpo) : resp(201, { messageId: 'true_5511900000001@c.us_ABC', timestamp: 1 });
    if (p === '/api/sessions/owa-1/messages/send-image') return resp(201, { messageId: 'img-1', timestamp: 1 });
    if (p === '/api/sessions/owa-1/chats') {
      const off = Number(u.searchParams.get('offset'));
      return resp(200, off ? [] : st.chats);
    }
    if (p.startsWith('/api/sessions/owa-1/messages/') && p.endsWith('/history')) {
      const chat = decodeURIComponent(p.split('/')[5]);
      return resp(200, st.historico[chat] || []);
    }
    if (p.endsWith('/phone')) return resp(200, { phone: '5511977776666' });
    return resp(404, { message: 'rota falsa inexistente ' + p });
  };
  return { st, fetchImpl };
}

function motor(opts) {
  const o = openwaFalso(opts);
  const fila = { pub: [], publicar(id, tipo, dados) { this.pub.push({ id, tipo, dados }); }, de(t) { return this.pub.filter((x) => x.tipo === t); } };
  const config = { openwa: { url: 'http://openwa:2785', chave: 'k'.repeat(32), webhookUrl: 'http://gateway:8080/openwa/eventos', webhookSegredo: 's'.repeat(32) }, historicoEsperaMs: 5, historicoEsperaMaxMs: 50, historicoPausaMs: 0 };
  return { m: new MotorOpenWA({ config, fila, fetchImpl: o.fetchImpl }), fila, st: o.st };
}

test('estado, tipo e número: mapeamentos puros', () => {
  assert.equal(estadoDoStatus('ready'), 'conectado');
  assert.equal(estadoDoStatus('qr_ready'), 'aguardando_qr');
  assert.equal(estadoDoStatus('authenticating'), 'iniciando');
  assert.equal(estadoDoStatus('failed'), 'erro');
  assert.equal(estadoDoStatus('disconnected'), 'desconectado');
  assert.equal(tipoOpenWa('voice'), 'audio');
  assert.equal(tipoOpenWa('location'), 'localizacao');
  assert.equal(numeroDaMensagemOpenWa({ chatId: '5511999998888@c.us', kind: 'individual' }), '5511999998888');
  assert.equal(numeroDaMensagemOpenWa({ chatId: '12345@lid', kind: 'individual', senderPhone: '5511977776666' }), '5511977776666');
  assert.equal(numeroDaMensagemOpenWa({ chatId: '1203@g.us', isGroup: true }), null);
  assert.equal(numeroDaMensagemOpenWa({ chatId: 'status@broadcast', kind: 'status' }), null);
});

test('iniciar: cria a sessão no OpenWA, registra o webhook assinado e devolve o QR', async () => {
  const { m, st } = motor({ status: 'created' });
  const e = await m.iniciar(S, { esperaMs: 3000 });
  assert.equal(e.estado, 'aguardando_qr');
  assert.equal(e.qr, 'data:image/png;base64,QQ==');
  assert.equal(st.sessoes[0].name, S);
  assert.equal(st.webhooks.length, 1);
  assert.equal(st.webhooks[0].url, 'http://gateway:8080/openwa/eventos');
  assert.ok(st.webhooks[0].events.includes('message.received'));
  assert.equal(st.webhooks[0].secret, 's'.repeat(32));
  assert.ok(st.chamadas.every((c) => c.chave === 'k'.repeat(32)));
});

test('envio para número que nunca escreveu: vai direto (sem licença) e devolve o providerId', async () => {
  const { m, st } = motor({ status: 'ready' });
  await m.iniciar(S, { esperaMs: 100 });
  const r = await m.enviarTexto(S, { to: '5511900000001', texto: 'Olá' });
  assert.equal(r.providerId, 'true_5511900000001@c.us_ABC');
  const envio = st.chamadas.find((c) => c.p.endsWith('/send-text'));
  assert.deepEqual(envio.corpo, { chatId: '5511900000001@c.us', text: 'Olá' });
});

test('envio: número sem WhatsApp vira 422 numero_invalido; sessão caída vira 409', async () => {
  const { m } = motor({ status: 'ready', envio: async () => ({ ok: false, status: 422, text: async () => '{"message":"not on whatsapp"}' }) });
  await m.iniciar(S, { esperaMs: 100 });
  await assert.rejects(m.enviarTexto(S, { to: '5511900000001', texto: 'x' }), (e) => e.status === 422 && e.erro === 'numero_invalido');
  const { m: m2 } = motor({ status: 'disconnected' });
  await m2._owa(S, { criar: true });
  await assert.rejects(m2.enviarTexto(S, { to: '5511900000001', texto: 'x' }), (e) => e.status === 409);
});

test('mídia: imagem vai em base64 sem o prefixo data:, com legenda', async () => {
  const { m, st } = motor({ status: 'ready' });
  await m.iniciar(S, { esperaMs: 100 });
  await m.enviarMidia(S, { to: '5511900000001', tipo: 'imagem', mime: 'image/png', nome: 'a.png', legenda: 'oi', dataUrl: 'data:image/png;base64,AAAA' });
  const c = st.chamadas.find((x) => x.p.endsWith('/send-image'));
  assert.deepEqual(c.corpo, { chatId: '5511900000001@c.us', base64: 'AAAA', mimetype: 'image/png', filename: 'a.png', caption: 'oi' });
});

test('eventos: mensagem recebida, enviada pelo celular, @lid, grupo e ack viram o contrato do KHUB', async () => {
  const { m, fila } = motor({ status: 'ready' });
  await m.iniciar(S, { esperaMs: 100 });
  const base = { sessionId: 'owa-1' };
  await m.receberEvento({ ...base, event: 'message.received', data: { id: 'm1', chatId: '5511999998888@c.us', kind: 'individual', body: 'oi', type: 'text', timestamp: AGORA, fromMe: false, contact: { pushName: 'Ana' } } });
  await m.receberEvento({ ...base, event: 'message.sent', data: { id: 'm2', chatId: '5511999998888@c.us', kind: 'individual', body: 'resposta', type: 'text', timestamp: AGORA + 1, fromMe: true } });
  await m.receberEvento({ ...base, event: 'message.received', data: { id: 'm3', chatId: '999@lid', kind: 'individual', body: 'lid', type: 'text', timestamp: AGORA + 2, fromMe: false, senderPhone: '5511977776666' } });
  await m.receberEvento({ ...base, event: 'message.received', data: { id: 'm4', chatId: '1203@g.us', isGroup: true, kind: 'group', body: 'grupo', type: 'text', timestamp: AGORA + 3 } });
  await m.receberEvento({ ...base, event: 'message.ack', data: { messageId: 'm2', status: 'read' } });
  const msgs = fila.de('mensagem').map((x) => x.dados);
  assert.equal(msgs.length, 3);
  assert.deepEqual(msgs[0], { id: 'm1', numero: '5511999998888', deMim: false, texto: 'oi', tipo: 'texto', timestamp: AGORA, nomeContato: 'Ana' });
  assert.equal(msgs[1].deMim, true);
  assert.equal(msgs[2].numero, '5511977776666');
  assert.deepEqual(fila.de('mensagem.status')[0].dados, { ids: ['m2'], estado: 'lido' });
});

test('eventos de sessão: QR novo, conectou e caiu chegam ao KHUB', async () => {
  const { m, fila } = motor({ status: 'qr_ready' });
  await m.iniciar(S, { esperaMs: 100 });
  await m.receberEvento({ sessionId: 'owa-1', event: 'session.qr', data: { qr: 'data:image/png;base64,Qg==' } });
  await m.receberEvento({ sessionId: 'owa-1', event: 'session.authenticated', data: { phone: '5518997053553', pushName: 'Dra' } });
  await m.receberEvento({ sessionId: 'owa-1', event: 'session.disconnected', data: { reason: 'conflict' } });
  assert.equal(fila.de('sessao.qr')[0].dados.qr, 'data:image/png;base64,Qg==');
  const estados = fila.de('sessao.estado').map((x) => x.dados.estado);
  assert.ok(estados.includes('conectado'));
  assert.equal(estados.at(-1), 'desconectado');
  assert.equal(fila.de('sessao.estado').find((x) => x.dados.estado === 'conectado').dados.numero, '5518997053553');
});

test('histórico: lê todas as conversas 1:1 (inclui @lid), mensagens em ordem e respeita a janela', async () => {
  const { m, st, fila } = motor({ status: 'ready' });
  await m.iniciar(S, { esperaMs: 100 });
  const agora = Math.floor(Date.now() / 1000);
  st.chats = [
    { id: '5511999998888@c.us', name: 'Ana', isGroup: false, kind: 'individual', timestamp: agora },
    { id: '999@lid', name: '+55 11 97777-6666', isGroup: false, kind: 'individual', timestamp: agora - 10 },
    { id: '1203@g.us', name: 'Grupo', isGroup: true, kind: 'group', timestamp: agora },
  ];
  st.historico['5511999998888@c.us'] = [
    { id: 'h2', body: 'segunda', type: 'text', timestamp: agora - 5, fromMe: true },
    { id: 'h1', body: 'primeira', type: 'text', timestamp: agora - 50, fromMe: false },
    { id: 'velha', body: 'fora da janela', type: 'text', timestamp: agora - 400 * 86400, fromMe: false },
  ];
  st.historico['999@lid'] = [{ id: 'l1', body: 'pelo lid', type: 'image', timestamp: agora - 20, fromMe: false }];
  const { loteId } = m.iniciarHistorico(S, { dias: 365, maxPorChat: 5000 });
  for (let i = 0; i < 100 && !fila.de('historico.lote').some((x) => x.dados.ultimo); i += 1) await new Promise((r) => setTimeout(r, 10));
  const lote = fila.de('historico.lote').find((x) => x.dados.ultimo).dados;
  assert.equal(lote.loteId, loteId);
  assert.deepEqual(lote.progresso, { feitos: 2, total: 2 });
  const ana = lote.chats.find((c) => c.numero === '5511999998888');
  assert.equal(ana.nome, 'Ana');
  assert.deepEqual(ana.mensagens.map((x) => x.id), ['h1', 'h2']);
  const lid = lote.chats.find((c) => c.numero === '5511977776666');
  assert.equal(lid.mensagens[0].tipo, 'imagem');
  assert.equal(lid.nome, undefined); // nome que é só número não vira nome
});

test('assinatura do OpenWA: só passa HMAC-SHA256 do corpo cru com o segredo certo', () => {
  const corpo = Buffer.from('{"event":"message.received"}');
  const ok = 'sha256=' + crypto.createHmac('sha256', 'segredo-1234567890').update(corpo).digest('hex');
  assert.equal(assinaturaOpenWaConfere(ok, 'segredo-1234567890', corpo), true);
  assert.equal(assinaturaOpenWaConfere(ok, 'outro-segredo-123456', corpo), false);
  assert.equal(assinaturaOpenWaConfere(undefined, 'segredo-1234567890', corpo), false);
});

test('vigia: sessão que já conectou e caiu (ex.: depois de reiniciar o gateway) é religada sem QR', async () => {
  const { m, st } = motor({ status: 'ready' });
  await m.iniciar(S, { esperaMs: 100 });
  st.status = 'disconnected';
  await m._vigiar();
  assert.ok(st.chamadas.some((c) => c.m === 'POST' && c.p === '/api/sessions/owa-1/start'), 'pediu start');
});

test('anti-spam: mensagem antiga entregue como "nova" ao conectar NÃO vai ao KHUB (vem pelo backup)', async () => {
  const { m, fila } = motor({ status: 'ready' });
  await m.iniciar(S, { esperaMs: 100 });
  const antiga = Math.floor(Date.now() / 1000) - 3 * 3600;
  await m.receberEvento({ sessionId: 'owa-1', event: 'message.received', data: { id: 'velha', chatId: '5511999998888@c.us', kind: 'individual', body: 'oi de ontem', type: 'text', timestamp: antiga, fromMe: false } });
  await m.receberEvento({ sessionId: 'owa-1', event: 'message.received', data: { id: 'nova', chatId: '5511999998888@c.us', kind: 'individual', body: 'oi agora', type: 'text', timestamp: Math.floor(Date.now() / 1000), fromMe: false } });
  assert.deepEqual(fila.de('mensagem').map((x) => x.dados.id), ['nova']);
});

test('anti-spam: status, chamada e aviso de sistema sem texto não viram mensagem; contato salvo vem marcado', async () => {
  const { m, fila } = motor({ status: 'ready' });
  await m.iniciar(S, { esperaMs: 100 });
  const agora = Math.floor(Date.now() / 1000);
  const base = { sessionId: 'owa-1', event: 'message.received' };
  await m.receberEvento({ ...base, data: { id: 'false_status@broadcast_X_1@lid', chatId: '1@lid', kind: 'individual', body: '', type: 'image', timestamp: agora, senderPhone: '5511900000009' } });
  await m.receberEvento({ ...base, data: { id: 'c1', chatId: '5511999990001@c.us', kind: 'individual', body: '', type: 'call', timestamp: agora } });
  await m.receberEvento({ ...base, data: { id: 'e2e', chatId: '5511999990002@c.us', kind: 'individual', body: '', type: 'e2e_notification', timestamp: agora } });
  await m.receberEvento({ ...base, data: { id: 'ok', chatId: '5511999990003@c.us', kind: 'individual', body: 'Oi, tudo bem?', type: 'text', timestamp: agora, contact: { name: 'Carolina Fornecedora', pushName: 'Carol' } } });
  const msgs = fila.de('mensagem').map((x) => x.dados);
  assert.deepEqual(msgs.map((x) => x.id), ['ok']);
  assert.equal(msgs[0].salvoNoCelular, true);
});

test('mídia ao vivo: OpenWA soltou o arquivo (omitted) → gateway busca a cópia guardada antes de publicar', async () => {
  const { m, fila, st } = motor({ status: 'ready' });
  await m.iniciar(S, { esperaMs: 100 });
  st.guardadas['aud1'] = { buf: Buffer.from('OGGOPUS'), mime: 'application/octet-stream' };
  await m.receberEvento({ sessionId: 'owa-1', event: 'message.received', data: { id: 'aud1', chatId: '5511999998888@c.us', kind: 'individual', body: '', type: 'voice', timestamp: AGORA, fromMe: false, media: { mimetype: 'audio/ogg; codecs=opus', omitted: true, sizeBytes: 3_000_000 } } });
  const [msg] = fila.de('mensagem').map((x) => x.dados);
  assert.equal(msg.tipo, 'audio');
  assert.deepEqual(msg.midia, { mime: 'audio/ogg; codecs=opus', nome: undefined, base64: Buffer.from('OGGOPUS').toString('base64') });
  assert.ok(st.chamadas.some((c) => c.p === '/api/sessions/owa-1/messages/5511999998888%40c.us/aud1/media'));
});

test('mídia ao vivo: sem cópia guardada (download do OpenWA falhou) → baixa de novo pelo histórico; sem nada, publica sem arquivo', async () => {
  const { m, fila, st } = motor({ status: 'ready' });
  await m.iniciar(S, { esperaMs: 100 });
  st.historico['5511999998888@c.us'] = [
    { id: 'txt', type: 'text', body: 'oi', timestamp: AGORA - 5, fromMe: false },
    { id: 'aud2', type: 'voice', timestamp: AGORA, fromMe: false, media: { mimetype: 'audio/ogg', data: 'QUJD' } },
  ];
  await m.receberEvento({ sessionId: 'owa-1', event: 'message.received', data: { id: 'aud2', chatId: '5511999998888@c.us', kind: 'individual', body: '', type: 'voice', timestamp: AGORA, fromMe: false } });
  await m.receberEvento({ sessionId: 'owa-1', event: 'message.received', data: { id: 'aud3', chatId: '5511999998888@c.us', kind: 'individual', body: '', type: 'voice', timestamp: AGORA + 1, fromMe: false } });
  const msgs = fila.de('mensagem').map((x) => x.dados);
  assert.equal(msgs.length, 2, 'a mensagem sai mesmo sem o arquivo');
  assert.deepEqual(msgs[0].midia, { mime: 'audio/ogg', nome: undefined, base64: 'QUJD' });
  assert.equal(msgs[1].midia, undefined);
  const hist = st.chamadas.find((c) => c.p.endsWith('/history'));
  assert.match(hist.q, /includeMedia=true/);
  assert.match(hist.q, /limit=5/);
});

test('mídia ao vivo: arquivo que veio no evento não gera chamada extra; enviada pelo celular não busca', async () => {
  const { m, fila, st } = motor({ status: 'ready' });
  await m.iniciar(S, { esperaMs: 100 });
  const antes = st.chamadas.length;
  await m.receberEvento({ sessionId: 'owa-1', event: 'message.received', data: { id: 'i1', chatId: '5511999998888@c.us', kind: 'individual', body: '', type: 'image', timestamp: AGORA, fromMe: false, media: { mimetype: 'image/jpeg', data: 'QUJD' } } });
  await m.receberEvento({ sessionId: 'owa-1', event: 'message.sent', data: { id: 'i2', chatId: '5511999998888@c.us', kind: 'individual', body: '', type: 'voice', timestamp: AGORA, fromMe: true, media: { mimetype: 'audio/ogg', omitted: true } } });
  assert.equal(st.chamadas.length, antes);
  assert.equal(fila.de('mensagem')[0].dados.midia.base64, 'QUJD');
});

test('mídia sob demanda: acha pelo horário (mesmo tipo e lado), devolve mime padrão e 404 quando o WhatsApp não tem mais', async () => {
  const { m, st } = motor({ status: 'ready' });
  await m.iniciar(S, { esperaMs: 100 });
  st.historico['5511999998888@c.us'] = [
    { id: 'velho', type: 'voice', timestamp: AGORA - 3600, fromMe: false, media: { data: 'VkVMSE8=' } },
    { id: 'meu', type: 'voice', timestamp: AGORA + 5, fromMe: true, media: { mimetype: 'audio/ogg', data: 'TUVV' } },
    { id: 'alvo', type: 'voice', timestamp: AGORA + 20, fromMe: false, media: { data: 'QUxWTw==' } },
    { id: 'foto', type: 'image', timestamp: AGORA, fromMe: false, media: { mimetype: 'image/jpeg', data: 'Rk9UTw==' } },
  ];
  const r = await m.midia(S, { numero: '5511999998888', timestamp: AGORA, tipo: 'audio', deMim: false });
  assert.deepEqual(r, { id: 'alvo', mime: 'audio/ogg', nome: undefined, base64: 'QUxWTw==' });
  assert.match(st.chamadas.at(-1).q, /limit=60/);
  await assert.rejects(() => m.midia(S, { numero: '5511999998888', timestamp: AGORA + 86_400, tipo: 'audio', deMim: false }), (e) => e.status === 404 && e.erro === 'midia_indisponivel');
});

test('escolherMidia: id exato vence; sem id, o mais perto em até 10 min; omitido/URL não serve', () => {
  const l = [{ id: 'a', type: 'image', timestamp: 100 }, { id: 'b', type: 'voice', timestamp: 130 }, { id: 'c', type: 'text', timestamp: 100 }];
  assert.equal(escolherMidia(l, { id: 'a', timestamp: 130 }).id, 'a');
  assert.equal(escolherMidia(l, { timestamp: 125 }).id, 'b');
  assert.equal(escolherMidia(l, { timestamp: 125, tipo: 'imagem' }).id, 'a');
  assert.equal(escolherMidia(l, { timestamp: 2000 }), null);
  assert.equal(escolherMidia(l, { id: 'c' }), null);
});

test('nota de voz ptt sem texto e vídeo maior que 2 MiB chegam com os bytes originais', async () => {
  const { m, fila } = motor({ status: 'ready' });
  await m.iniciar(S, { esperaMs: 100 });
  for (const [tipo, tamanho] of [['ptt', 40], ['video', 2 * 1024 * 1024 + 1]]) {
    const data = Buffer.alloc(tamanho, 7).toString('base64');
    await m.receberEvento({ sessionId: 'owa-1', event: 'message.received', data: {
      id: tipo, type: tipo, timestamp: AGORA, chatId: '5511999998888@c.us', body: '', media: { data },
    } });
    const mensagem = fila.de('mensagem').at(-1).dados;
    assert.equal(mensagem.id, tipo);
    assert.equal(mensagem.midia.base64, data);
  }
});
