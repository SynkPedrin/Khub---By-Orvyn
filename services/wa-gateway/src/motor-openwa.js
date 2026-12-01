// Motor OpenWA (rmyndharis/openwa, MIT): o gateway deixa de abrir Chrome e
// passa a traduzir o contrato KHUB ⇄ gateway para a API HTTP do OpenWA, que
// roda em contêiner próprio (motor whatsapp-web.js, sessão em LocalAuth).
//
// Por que (28/11): o @open-wa 5 sem licença paga não inicia conversa com
// número que nunca escreveu, e restaurar sessão num navegador novo deslogava.
// O OpenWA envia para qualquer número, guarda o perfil inteiro do navegador
// (reiniciar não pede QR) e reconecta sozinho.
//
// O KHUB não muda: mesmas rotas, mesmo Estado, mesmos webhooks assinados.
import { randomUUID } from 'node:crypto';
import { log } from './log.js';
import { erroIncerto } from './idempotencia.js';
import { AcumuladorLotes } from './mensagens.js';
import { normalizarNumero, agoraSeg, comTimeout } from './util.js';

const espera = (ms) => new Promise((r) => setTimeout(r, ms));
const MIDIA_INLINE_MAX = 2 * 1024 * 1024;
/** Mensagem "ao vivo" mais velha que isso é histórico (não dispara nada no KHUB). */
export const MENSAGEM_VIVA_MAX_SEG = 10 * 60;
/** Tipos com conteúdo de verdade (o resto só passa se tiver texto). */
const TIPOS_CONTEUDO = new Set(['text', 'image', 'video', 'audio', 'voice', 'document', 'sticker']);
/** Tipos que carregam arquivo. */
const TIPOS_ARQUIVO = new Set(['image', 'video', 'audio', 'voice', 'ptt', 'document', 'sticker']);
/** Mídia buscada de novo (rota de mídia/histórico do OpenWA): o KHUB guarda até 15 MB. */
export const MIDIA_RECUPERADA_MAX = 15 * 1024 * 1024;
/** Quanto a mensagem ao vivo espera pela mídia que não veio no evento. */
const ESPERA_MIDIA_AO_VIVO_MS = 30_000;
const MIME_PADRAO = { audio: 'audio/ogg', imagem: 'image/jpeg', figurinha: 'image/webp', video: 'video/mp4', documento: 'application/octet-stream' };

/**
 * Mensagem do histórico do OpenWA que corresponde à mídia procurada: o id exato; sem ele, a do
 * mesmo tipo (e mesmo lado da conversa) mais perto do `timestamp`, até 10 min de diferença.
 */
export function escolherMidia(lista, { id, timestamp, tipo, deMim } = {}) {
  const comArquivo = (Array.isArray(lista) ? lista : []).filter((x) => x && TIPOS_ARQUIVO.has(x.type));
  if (id) {
    const exato = comArquivo.find((x) => String(x.id) === String(id));
    if (exato) return exato;
  }
  if (!Number.isFinite(timestamp) || timestamp <= 0) return null;
  let melhor = null;
  let menor = 10 * 60 + 1;
  for (const x of comArquivo) {
    if (tipo && tipoOpenWa(x.type) !== tipo) continue;
    if (typeof deMim === 'boolean' && !!x.fromMe !== deMim) continue;
    const d = Math.abs((Number(x.timestamp) || 0) - timestamp);
    if (d < menor) {
      menor = d;
      melhor = x;
    }
  }
  return melhor;
}

function erroHttp(status, erro, mensagem) {
  const e = new Error(mensagem || erro);
  e.status = status;
  e.erro = erro;
  return e;
}

/** Status do OpenWA → estado do contrato. */
export function estadoDoStatus(status) {
  switch (status) {
    case 'ready': return 'conectado';
    case 'qr_ready': return 'aguardando_qr';
    case 'created':
    case 'initializing':
    case 'authenticating': return 'iniciando';
    case 'failed':
    case 'action_required': return 'erro';
    default: return 'desconectado';
  }
}

const TIPOS = { text: 'texto', chat: 'texto', image: 'imagem', video: 'video', audio: 'audio', voice: 'audio', ptt: 'audio', document: 'documento', sticker: 'figurinha', location: 'localizacao', vcard: 'contato', contact_card: 'contato', poll_creation: 'enquete', call_log: 'ligacao', order: 'pedido', product: 'produto', payment: 'pagamento', buttons_response: 'texto', list_response: 'texto' };
export const tipoOpenWa = (t) => TIPOS[t] || 'outro';

/** Número do contato de uma mensagem do OpenWA (null = grupo, status, canal ou @lid sem número). */
export function numeroDaMensagemOpenWa(m, numeroLid) {
  if (!m || m.isGroup || m.isStatusBroadcast) return null;
  if (m.kind && m.kind !== 'individual') return null;
  const chat = String(m.chatId || '');
  if (chat.endsWith('@c.us') || chat.endsWith('@s.whatsapp.net')) return normalizarNumero(chat.split('@')[0]);
  if (chat.endsWith('@lid')) return normalizarNumero(m.senderPhone || numeroLid || '') || null;
  return null;
}

/** Mensagem do OpenWA → MensagemWa do contrato (sem mídia). */
export function paraMensagemWaOpenWa(m, numero) {
  const out = {
    id: String(m.id),
    numero,
    deMim: !!m.fromMe,
    texto: typeof m.body === 'string' ? m.body : '',
    tipo: tipoOpenWa(m.type),
    timestamp: Number(m.timestamp) || 0,
  };
  const nome = m.contact?.pushName || m.contact?.name;
  if (nome && !m.fromMe) out.nomeContato = String(nome).slice(0, 120);
  return out;
}

/** ack do OpenWA → estado do contrato (null = pendente, não notifica). */
export function estadoDoAckOpenWa(status) {
  return { sent: 'enviado', delivered: 'entregue', read: 'lido', played: 'lido', failed: 'falhou' }[status] || null;
}

export class MotorOpenWA {
  /**
   * @param {{ config, fila, fetchImpl?: typeof fetch }} deps
   * config.openwa = { url, chave, webhookUrl, webhookSegredo }
   */
  constructor({ config, fila, fetchImpl = fetch }) {
    this.config = config;
    this.fila = fila;
    this.fetch = fetchImpl;
    this.sessoes = new Map(); // khubId → cache
    this.lids = new Map(); // `${khubId}:${lid}` → número
    this.encerrando = false;
  }

  // ---------- HTTP do OpenWA ----------

  async _api(metodo, caminho, corpo, timeoutMs = 30_000) {
    const { url, chave } = this.config.openwa;
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeoutMs);
    let res;
    try {
      res = await this.fetch(`${url}${caminho}`, {
        method: metodo,
        headers: { 'X-API-Key': chave, accept: 'application/json', ...(corpo !== undefined ? { 'content-type': 'application/json' } : {}) },
        body: corpo !== undefined ? JSON.stringify(corpo) : undefined,
        signal: ctrl.signal,
      });
    } catch (e) {
      const err = erroHttp(e?.name === 'AbortError' ? 504 : 502, e?.name === 'AbortError' ? 'openwa_timeout' : 'openwa_indisponivel', 'OpenWA não respondeu');
      err.semResposta = true;
      throw err;
    } finally {
      clearTimeout(t);
    }
    const txt = await res.text();
    let j = null;
    try { j = txt ? JSON.parse(txt) : null; } catch { j = null; }
    if (!res.ok) {
      const err = erroHttp(res.status, (j && (j.code || j.error)) || `openwa_${res.status}`, (j && (Array.isArray(j.message) ? j.message.join('; ') : j.message)) || `OpenWA ${res.status}`);
      err.openwa = j;
      throw err;
    }
    return j;
  }

  /** Bytes de uma rota de arquivo do OpenWA. `null` = 404 (ele não guardou o arquivo). */
  async _apiArquivo(caminho, timeoutMs = 30_000) {
    const { url, chave } = this.config.openwa;
    let res;
    try {
      res = await this.fetch(`${url}${caminho}`, { method: 'GET', headers: { 'X-API-Key': chave }, signal: AbortSignal.timeout(timeoutMs) });
    } catch (e) {
      throw erroHttp(e?.name === 'TimeoutError' || e?.name === 'AbortError' ? 504 : 502, 'openwa_indisponivel', 'OpenWA não respondeu');
    }
    if (res.status === 404) return null;
    if (!res.ok) throw erroHttp(res.status, `openwa_${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    return { buf, mime: String(res.headers?.get?.('content-type') || '').split(';')[0].trim() };
  }

  /**
   * Mídia que não veio no evento: o OpenWA solta o arquivo quando o download dele falha ou passa
   * do prazo, ou quando o corpo do webhook passa de 1 MB (WEBHOOK_MAX_PAYLOAD_BYTES). Sem isso o
   * Inbox mostrava só "🎤 Áudio" (01/12). 1) cópia guardada no OpenWA; 2) baixar de novo do
   * WhatsApp pelo histórico da conversa (`includeMedia`). `null` = o arquivo não existe mais.
   */
  async _recuperarMidia(c, { chatId, id, timestamp, tipo, deMim, limite = 10 }) {
    const base = `/api/sessions/${c.owaId}/messages/${encodeURIComponent(chatId)}`;
    if (id) {
      try {
        const r = await this._apiArquivo(`${base}/${encodeURIComponent(id)}/media`);
        if (r && r.buf.length && r.buf.length <= MIDIA_RECUPERADA_MAX) {
          const mime = r.mime && r.mime !== 'application/octet-stream' ? r.mime : null;
          return { id: String(id), mime, base64: r.buf.toString('base64') };
        }
      } catch (e) {
        log.warn('midia_guardada_falhou', { sessionId: c.id, erro: e });
      }
    }
    const h = await this._api('GET', `${base}/history?limit=${limite}&includeMedia=true`, undefined, 120_000);
    const arr = Array.isArray(h) ? h : h?.items || h?.messages || h?.data || [];
    const alvo = escolherMidia(arr, { id, timestamp, tipo, deMim });
    const b64 = alvo?.media?.data;
    if (!alvo || alvo.media.omitted || typeof b64 !== 'string' || !b64 || /^https?:\/\//i.test(b64)) return null;
    if (Buffer.byteLength(b64, 'base64') > MIDIA_RECUPERADA_MAX) return null;
    return { id: String(alvo.id), mime: alvo.media.mimetype || null, nome: alvo.media.filename || undefined, base64: b64 };
  }

  /** Busca sob demanda (Inbox → "Carregar áudio"): mídia de uma mensagem que chegou sem arquivo. */
  async midia(khubId, { numero, id, timestamp, tipo, deMim }) {
    const c = this._conectada(khubId);
    const r = await this._recuperarMidia(c, { chatId: `${numero}@c.us`, id, timestamp, tipo, deMim, limite: 60 });
    if (!r) throw erroHttp(404, 'midia_indisponivel', 'O WhatsApp não tem mais este arquivo');
    return { ...r, mime: r.mime || MIME_PADRAO[tipo] || 'application/octet-stream' };
  }

  /** Sessão do OpenWA cujo `name` é o sessionId do KHUB. `criar` cria e registra o webhook. */
  async _owa(khubId, { criar = false } = {}) {
    const c = this.sessoes.get(khubId);
    if (c?.owaId) return c.owaId;
    const lista = (await this._api('GET', '/api/sessions')) || [];
    const arr = Array.isArray(lista) ? lista : lista.items || lista.data || [];
    let s = arr.find((x) => x.name === khubId);
    if (!s && criar) s = await this._api('POST', '/api/sessions', { name: khubId });
    if (!s) return null;
    this._cache(khubId).owaId = s.id;
    await this._garantirWebhook(s.id);
    this._aplicarSessao(khubId, s, { publicar: false });
    return s.id;
  }

  async _garantirWebhook(owaId) {
    const { webhookUrl, webhookSegredo } = this.config.openwa;
    const atuais = (await this._api('GET', `/api/sessions/${owaId}/webhooks`).catch(() => [])) || [];
    const eventos = ['message.received', 'message.sent', 'message.ack', 'message.failed', 'session.qr', 'session.status', 'session.authenticated', 'session.disconnected'];
    const ja = (Array.isArray(atuais) ? atuais : []).find((w) => w.url === webhookUrl);
    if (ja) {
      await this._api('PUT', `/api/sessions/${owaId}/webhooks/${ja.id}`, { url: webhookUrl, events: eventos, secret: webhookSegredo, retryCount: 5 }).catch((e) => log.warn('webhook_openwa_atualizar_falhou', { erro: e }));
      return;
    }
    await this._api('POST', `/api/sessions/${owaId}/webhooks`, { url: webhookUrl, events: eventos, secret: webhookSegredo, retryCount: 5 });
    log.info('webhook_openwa_registrado', { owaId });
  }

  _cache(khubId) {
    let c = this.sessoes.get(khubId);
    if (!c) {
      c = { id: khubId, owaId: null, estado: null, qr: null, qrAtualizadoEm: null, numero: null, nome: null, fotoUrl: null, erro: null };
      this.sessoes.set(khubId, c);
    }
    return c;
  }

  /** Aplica a sessão do OpenWA no cache; publica `sessao.estado` se mudou. */
  _aplicarSessao(khubId, s, { publicar = true, motivo } = {}) {
    const c = this._cache(khubId);
    const estado = estadoDoStatus(s.status);
    c.statusOwa = s.status;
    if (s.phone) c.numero = normalizarNumero(s.phone) || c.numero;
    if (s.pushName) c.nome = s.pushName;
    c.erro = estado === 'erro' ? String(s.lastError || s.status || 'erro').slice(0, 200) : null;
    // Já conectou alguma vez (também depois de o gateway reiniciar): o vigia religa se cair.
    if (estado === 'conectado' || s.connectedAt) c.jaConectou = true;
    this._mudarEstado(c, estado, { publicar, motivo });
  }

  _mudarEstado(c, estado, { publicar = true, motivo } = {}) {
    const mudou = c.estado !== estado;
    const anterior = c.estado;
    c.estado = estado;
    if (estado !== 'aguardando_qr') c.qr = null;
    if (!mudou || !publicar || this.encerrando) return;
    log.info('sessao_estado', { sessionId: c.id, de: anterior, para: estado, motivo });
    const dados = { estado };
    if (estado === 'conectado') {
      if (c.numero) dados.numero = c.numero;
      if (c.nome) dados.nome = c.nome;
      if (c.fotoUrl) dados.fotoUrl = c.fotoUrl;
    }
    if (motivo) dados.motivo = motivo;
    this.fila.publicar(c.id, 'sessao.estado', dados);
  }

  estadoPublico(c) {
    const o = { estado: c.estado || 'desconectado' };
    if (o.estado === 'aguardando_qr' && c.qr) {
      o.qr = c.qr;
      o.qrAtualizadoEm = c.qrAtualizadoEm;
    }
    if (o.estado === 'conectado') {
      if (c.numero) o.numero = c.numero;
      if (c.nome) o.nome = c.nome;
      if (c.fotoUrl) o.fotoUrl = c.fotoUrl;
    }
    if (o.estado === 'erro' && c.erro) o.erro = c.erro;
    return o;
  }

  // ---------- ciclo de vida (mesma interface do GerenciadorSessoes) ----------

  vivas() {
    let n = 0;
    for (const c of this.sessoes.values()) if (['conectado', 'aguardando_qr', 'iniciando'].includes(c.estado)) n += 1;
    return n;
  }

  /** No boot: adota as sessões khub-* que já existem no OpenWA (ele mesmo as religa). */
  async restaurar() {
    const lista = (await this._api('GET', '/api/sessions')) || [];
    const arr = Array.isArray(lista) ? lista : lista.items || lista.data || [];
    for (const s of arr) {
      if (!/^khub-[0-9a-f-]{36}$/.test(s.name || '')) continue;
      this._cache(s.name).owaId = s.id;
      await this._garantirWebhook(s.id).catch((e) => log.warn('webhook_openwa_falhou', { sessionId: s.name, erro: e }));
      this._aplicarSessao(s.name, s, { publicar: true, motivo: 'restaurada' });
      log.info('sessao_adotada', { sessionId: s.name, status: s.status });
    }
  }

  obterEstado(khubId) {
    const c = this.sessoes.get(khubId);
    return c ? this.estadoPublico(c) : null;
  }

  async _atualizar(khubId) {
    const c = this._cache(khubId);
    const s = await this._api('GET', `/api/sessions/${c.owaId}`);
    this._aplicarSessao(khubId, s);
    if (c.estado === 'aguardando_qr' && !c.qr) await this._buscarQr(khubId).catch(() => {});
    return c;
  }

  async _buscarQr(khubId) {
    const c = this._cache(khubId);
    const r = await this._api('GET', `/api/sessions/${c.owaId}/qr`);
    if (r?.qrCode) {
      c.qr = r.qrCode;
      c.qrAtualizadoEm = new Date().toISOString();
    }
  }

  /** Idempotente: cria a sessão no OpenWA se preciso, liga e espera QR ou conexão (até `esperaMs`). */
  async iniciar(khubId, { esperaMs = 25_000 } = {}) {
    const owaId = await this._owa(khubId, { criar: true });
    const c = await this._atualizar(khubId);
    // `created` (nunca ligada), `disconnected` e `failed` precisam de start; o resto já está a caminho.
    if (!['ready', 'qr_ready', 'initializing', 'authenticating'].includes(c.statusOwa)) {
      try {
        const s = await this._api('POST', `/api/sessions/${owaId}/start`, {}, 60_000);
        this._aplicarSessao(khubId, s, { motivo: 'iniciada' });
      } catch (e) {
        if (e.status !== 409) throw e; // 409 = já iniciando/ligada
      }
    }
    const limite = Date.now() + esperaMs;
    while (Date.now() < limite) {
      await this._atualizar(khubId).catch(() => {});
      if (c.estado === 'conectado' || (c.estado === 'aguardando_qr' && c.qr) || c.estado === 'erro') break;
      await espera(1_500);
    }
    return this.estadoPublico(c);
  }

  /** Logout no WhatsApp e apaga a sessão no OpenWA. */
  async remover(khubId) {
    const owaId = await this._owa(khubId).catch(() => null);
    if (owaId) {
      await this._api('POST', `/api/sessions/${owaId}/logout`, {}).catch(() => {});
      await this._api('DELETE', `/api/sessions/${owaId}`).catch((e) => log.warn('remover_falhou', { sessionId: khubId, erro: e }));
    }
    const c = this.sessoes.get(khubId);
    if (c) this._mudarEstado(c, 'desconectado', { motivo: 'removida' });
    this.sessoes.delete(khubId);
    return { ok: true };
  }

  async pararTodas() {
    this.encerrando = true;
    clearInterval(this.vigia);
  }

  /**
   * Vigia: a cada minuto relê o estado real no OpenWA (corrige o cache se um
   * webhook se perdeu). O OpenWA já reconecta sozinho; se a sessão terminar
   * em `failed`/`disconnected` depois de ter conectado, pede `start` (o perfil
   * do navegador fica salvo, então não pede QR).
   */
  ligarVigia(intervaloMs = 60_000) {
    clearInterval(this.vigia);
    this.vigia = setInterval(() => this._vigiar().catch((e) => log.warn('vigia_falhou', { erro: e })), intervaloMs);
    this.vigia.unref?.();
  }

  async _vigiar() {
    // A cada ~10 min: reentrega o que o OpenWA não conseguiu entregar ao gateway
    // (gateway reiniciando, por exemplo). O KHUB descarta duplicadas pelo id.
    this.voltasVigia = (this.voltasVigia || 0) + 1;
    if (this.voltasVigia % 10 === 0) {
      await this._api('POST', '/api/webhooks/delivery-failures/redrive', {}, 60_000)
        .then((r) => { if (r && (r.redriven || r.count || r.total)) log.info('openwa_reentregou', { r }); })
        .catch((e) => log.warn('openwa_reentrega_falhou', { erro: e }));
    }
    for (const c of this.sessoes.values()) {
      if (!c.owaId || this.encerrando) continue;
      const antes = c.estado;
      await this._atualizar(c.id).catch((e) => log.warn('vigia_estado_falhou', { sessionId: c.id, erro: e }));
      if (c.estado === 'conectado') c.jaConectou = true;
      const caiu = c.jaConectou && (c.estado === 'desconectado' || c.estado === 'erro');
      if (caiu) {
        c.quedas = (c.quedas || 0) + 1;
        log.warn('vigia_religando', { sessionId: c.id, estado: c.estado, de: antes, vez: c.quedas });
        await this._api('POST', `/api/sessions/${c.owaId}/start`, {}, 60_000).catch((e) => log.warn('vigia_start_falhou', { sessionId: c.id, erro: e }));
      } else if (c.estado === 'conectado') c.quedas = 0;
    }
  }

  // ---------- envio ----------

  _conectada(khubId) {
    const c = this.sessoes.get(khubId);
    if (!c || c.estado !== 'conectado' || !c.owaId) throw erroHttp(409, 'sessao_desconectada', 'Sessão não está conectada');
    return c;
  }

  _traduzirErroEnvio(e) {
    if (e.semResposta && e.erro === 'openwa_timeout') return erroIncerto();
    if (e.status === 409) return erroHttp(409, 'sessao_desconectada', 'Sessão não está conectada');
    if (e.status === 422 || e.status === 404) return erroHttp(422, 'numero_invalido', 'Número sem WhatsApp ou inválido');
    if (e.status === 400) return erroHttp(400, 'requisicao_invalida', e.message);
    return e;
  }

  async enviarTexto(khubId, { to, texto }) {
    const c = this._conectada(khubId);
    const numero = normalizarNumero(to);
    if (!numero) throw erroHttp(422, 'numero_invalido', 'Número inválido');
    try {
      const r = await this._api('POST', `/api/sessions/${c.owaId}/messages/send-text`, { chatId: `${numero}@c.us`, text: texto }, 60_000);
      return { providerId: String(r.messageId) };
    } catch (e) {
      throw this._traduzirErroEnvio(e);
    }
  }

  async enviarMidia(khubId, { to, tipo, mime, nome, legenda, dataUrl }) {
    const c = this._conectada(khubId);
    const numero = normalizarNumero(to);
    if (!numero) throw erroHttp(422, 'numero_invalido', 'Número inválido');
    const base64 = String(dataUrl).replace(/^data:[^;]+;base64,/, '');
    const rota = { imagem: 'send-image', documento: 'send-document', audio: 'send-audio' }[tipo];
    if (!rota) throw erroHttp(400, 'requisicao_invalida', 'tipo deve ser imagem, documento ou audio');
    const corpo = { chatId: `${numero}@c.us`, base64, mimetype: mime, filename: nome };
    if (legenda && tipo !== 'audio') corpo.caption = legenda;
    if (tipo === 'audio' && /^audio\/ogg/.test(mime)) corpo.ptt = true;
    try {
      const r = await this._api('POST', `/api/sessions/${c.owaId}/messages/${rota}`, corpo, 120_000);
      return { providerId: String(r.messageId) };
    } catch (e) {
      throw this._traduzirErroEnvio(e);
    }
  }

  async foto(khubId, numero) {
    const c = this._conectada(khubId);
    try {
      const r = await this._api('GET', `/api/sessions/${c.owaId}/contacts/${numero}@c.us/profile-picture`, undefined, 15_000);
      return { url: typeof r?.url === 'string' ? r.url : null };
    } catch {
      return { url: null };
    }
  }

  /** Número de um contato `@lid` (cache por sessão). */
  async _numeroDoLid(c, lid) {
    const k = `${c.id}:${lid}`;
    if (this.lids.has(k)) return this.lids.get(k);
    let n = null;
    try {
      const r = await this._api('GET', `/api/sessions/${c.owaId}/contacts/${encodeURIComponent(lid)}/phone`, undefined, 15_000);
      n = normalizarNumero(r?.phone || r?.number || '') || null;
    } catch {
      n = null;
    }
    this.lids.set(k, n);
    return n;
  }

  // ---------- histórico ----------

  iniciarHistorico(khubId, { dias, maxPorChat }) {
    const c = this._conectada(khubId);
    if (c.historico) return { loteId: c.historico };
    const loteId = randomUUID();
    c.historico = loteId;
    log.info('historico_inicio', { sessionId: khubId, loteId, dias, maxPorChat });
    this._rodarHistorico(c, loteId, { dias, maxPorChat })
      .catch((e) => {
        log.error('historico_falhou', { sessionId: khubId, loteId, erro: e });
        this.fila.publicar(khubId, 'historico.lote', { loteId, chats: [], progresso: { feitos: 0, total: 0 }, ultimo: true });
      })
      .finally(() => {
        if (c.historico === loteId) c.historico = null;
      });
    return { loteId };
  }

  /** Todas as conversas (paginado). Espera o WhatsApp sincronizar: a lista vem vazia logo após o QR. */
  async _todasConversas(c) {
    const ler = async () => {
      const todas = [];
      for (let offset = 0; offset < 20_000; offset += 500) {
        const r = await this._api('GET', `/api/sessions/${c.owaId}/chats?limit=500&offset=${offset}`, undefined, 120_000);
        const arr = Array.isArray(r) ? r : r?.items || r?.data || [];
        todas.push(...arr);
        if (arr.length < 500) break;
      }
      return todas;
    };
    const passo = this.config.historicoEsperaMs ?? 15_000;
    const maximo = this.config.historicoEsperaMaxMs ?? 360_000;
    const inicio = Date.now();
    let anterior = await ler();
    while (Date.now() - inicio < maximo) {
      if (c.estado !== 'conectado') break;
      await espera(passo);
      const atual = await ler().catch(() => anterior);
      if (anterior.length > 0 && atual.length === anterior.length) return atual;
      log.info('historico_aguardando_sync', { sessionId: c.id, conversas: atual.length });
      anterior = atual;
    }
    return anterior;
  }

  async _rodarHistorico(c, loteId, { dias, maxPorChat }) {
    const desdeSeg = agoraSeg() - dias * 86_400;
    const conversas = (await this._todasConversas(c))
      .filter((ch) => !ch.isGroup && (!ch.kind || ch.kind === 'individual') && Number(ch.timestamp || 0) >= desdeSeg)
      .sort((a, b) => Number(b.timestamp || 0) - Number(a.timestamp || 0));
    const total = conversas.length;
    const acc = new AcumuladorLotes();
    let feitos = 0;
    let lotes = 0;
    let mensagensTotal = 0;
    let interrompido = false;
    for (const ch of conversas) {
      if (c.estado !== 'conectado' || this.encerrando) {
        interrompido = true;
        break;
      }
      try {
        const chatId = String(ch.id);
        let numero = null;
        if (chatId.endsWith('@c.us') || chatId.endsWith('@s.whatsapp.net')) numero = normalizarNumero(chatId.split('@')[0]);
        else if (chatId.endsWith('@lid')) numero = await this._numeroDoLid(c, chatId);
        if (numero && numero !== c.numero) {
          const r = await this._api('GET', `/api/sessions/${c.owaId}/messages/${encodeURIComponent(chatId)}/history?limit=${maxPorChat}&deep=true&includeMedia=false`, undefined, 180_000);
          const arr = Array.isArray(r) ? r : r?.items || r?.messages || r?.data || [];
          const vistos = new Set();
          const mensagens = arr
            .filter((m) => m && m.id && !vistos.has(m.id) && vistos.add(m.id) && Number(m.timestamp) >= desdeSeg && m.type !== 'revoked')
            .map((m) => ({ id: String(m.id), deMim: !!m.fromMe, texto: typeof m.body === 'string' ? m.body : '', tipo: tipoOpenWa(m.type), timestamp: Number(m.timestamp) || 0 }))
            .sort((a, b) => a.timestamp - b.timestamp)
            .slice(-maxPorChat);
          if (mensagens.length) {
            mensagensTotal += mensagens.length;
            const item = { numero, mensagens };
            if (ch.name && /[A-Za-zÀ-ÿ]/.test(ch.name)) item.nome = String(ch.name).slice(0, 120);
            const pronto = acc.adicionar(item);
            if (pronto) {
              this.fila.publicar(c.id, 'historico.lote', { loteId, chats: pronto, progresso: { feitos, total }, ultimo: false });
              lotes += 1;
            }
          }
        }
      } catch (e) {
        log.warn('historico_chat_falhou', { sessionId: c.id, loteId, erro: e });
      }
      feitos += 1;
      await espera(this.config.historicoPausaMs ?? 200);
    }
    this.fila.publicar(c.id, 'historico.lote', { loteId, chats: acc.restante(), progresso: { feitos, total }, ultimo: true });
    log.info('historico_fim', { sessionId: c.id, loteId, feitos, total, mensagens: mensagensTotal, lotes: lotes + 1, interrompido });
  }

  // ---------- webhook do OpenWA → contrato ----------

  /** Evento já verificado (assinatura) vindo do OpenWA. */
  async receberEvento(ev) {
    const owaId = ev?.sessionId;
    let c = [...this.sessoes.values()].find((x) => x.owaId === owaId);
    if (!c && Date.now() - (this.ultimaAdocao || 0) > 30_000) {
      // Gateway subiu antes do OpenWA (ou a sessão foi criada por fora): adota e tenta de novo.
      this.ultimaAdocao = Date.now();
      await this.restaurar().catch((e) => log.warn('adocao_falhou', { erro: e }));
      c = [...this.sessoes.values()].find((x) => x.owaId === owaId);
    }
    if (!c) {
      log.warn('evento_sessao_desconhecida', { evento: ev?.event });
      return;
    }
    const d = ev.data || {};
    switch (ev.event) {
      case 'session.qr': {
        if (!d.qr) return;
        c.qr = d.qr;
        c.qrAtualizadoEm = new Date().toISOString();
        if (c.estado !== 'aguardando_qr') this._mudarEstado(c, 'aguardando_qr');
        this.fila.publicar(c.id, 'sessao.qr', { qr: d.qr, expiraEmSeg: 20 });
        return;
      }
      case 'session.status':
        this._mudarEstado(c, estadoDoStatus(d.status), { motivo: d.status });
        if (c.estado === 'conectado') c.jaConectou = true;
        return;
      case 'session.authenticated':
        if (d.phone) c.numero = normalizarNumero(d.phone) || c.numero;
        if (d.pushName) c.nome = d.pushName;
        c.jaConectou = true;
        this._mudarEstado(c, 'conectado', { motivo: 'autenticada' });
        return;
      case 'session.disconnected':
        this._mudarEstado(c, 'desconectado', { motivo: String(d.reason || 'desconectada').slice(0, 60) });
        return;
      case 'message.received':
      case 'message.sent':
        return this._mensagem(c, d);
      case 'message.ack':
      case 'message.failed': {
        const estado = estadoDoAckOpenWa(d.status);
        const id = d.messageId || d.id;
        if (estado && id) this.fila.publicar(c.id, 'mensagem.status', { ids: [String(id)], estado });
        return;
      }
      default:
    }
  }

  async _mensagem(c, m) {
    if (!m?.id || m.type === 'revoked') return;
    // ANTI-SPAM: logo após conectar, o WhatsApp pode entregar mensagens antigas
    // como "novas". Como evento ao vivo elas criariam contatos e disparariam
    // boas-vindas/IA para gente antiga. Mais de 10 min = histórico (vem pelo backup).
    const ts = Number(m.timestamp) || 0;
    if (ts && ts < Math.floor(Date.now() / 1000) - MENSAGEM_VIVA_MAX_SEG) {
      this.antigasIgnoradas = (this.antigasIgnoradas || 0) + 1;
      if (this.antigasIgnoradas % 50 === 1) log.info('mensagens_antigas_ignoradas', { sessionId: c.id, total: this.antigasIgnoradas });
      return;
    }
    // ANTI-SPAM: só mensagem de verdade vira evento. Status, chamada, aviso de
    // segurança, sincronização, reação etc. chegavam como "[outro]" e cada
    // contato desconhecido virava "novo lead" com boas-vindas (29/11).
    if (String(m.id).includes('status@broadcast') || String(m.chatId || '').includes('broadcast')) return;
    if (!TIPOS_CONTEUDO.has(m.type) && !(typeof m.body === 'string' && m.body.trim())) return;
    let lid = null;
    if (String(m.chatId || '').endsWith('@lid') && !m.senderPhone) lid = await this._numeroDoLid(c, m.chatId);
    const numero = numeroDaMensagemOpenWa(m, lid);
    if (!numero) {
      if (!m.isGroup && (!m.kind || m.kind === 'individual')) log.warn('mensagem_sem_numero', { sessionId: c.id });
      return;
    }
    if (c.numero && numero === c.numero) return; // conversa consigo mesmo
    const dados = paraMensagemWaOpenWa(m, numero);
    // Contato salvo na agenda do celular (tem nome salvo): paciente/fornecedor, não lead novo.
    if (!m.fromMe && m.contact?.name) dados.salvoNoCelular = true;
    const b64 = m.media?.data;
    if (typeof b64 === 'string' && b64.length && !m.media.omitted && Buffer.byteLength(b64) * 0.75 <= MIDIA_INLINE_MAX) {
      dados.midia = { mime: m.media.mimetype || 'application/octet-stream', nome: m.media.filename || undefined, base64: b64 };
    } else if (!m.fromMe && TIPOS_ARQUIVO.has(m.type)) {
      // O arquivo não veio no evento: busca antes de publicar (senão o Inbox mostra só "🎤 Áudio").
      const r = await comTimeout(
        // Só o id exato: casar pelo horário poderia anexar o áudio vizinho.
        this._recuperarMidia(c, { chatId: String(m.chatId), id: String(m.id), limite: 5 }),
        ESPERA_MIDIA_AO_VIVO_MS,
      ).catch((e) => {
        log.warn('midia_recuperar_falhou', { sessionId: c.id, tipo: m.type, erro: e });
        return null;
      });
      if (r) dados.midia = { mime: m.media?.mimetype || r.mime || MIME_PADRAO[dados.tipo] || 'application/octet-stream', nome: m.media?.filename || r.nome || undefined, base64: r.base64 };
      log.info(r ? 'midia_recuperada' : 'midia_indisponivel', { sessionId: c.id, tipo: m.type, omitida: !!m.media?.omitted });
    }
    this.fila.publicar(c.id, 'mensagem', dados);
  }
}

