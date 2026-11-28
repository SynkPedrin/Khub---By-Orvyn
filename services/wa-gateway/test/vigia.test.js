import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { diagnosticarSessao, GerenciadorSessoes } from '../src/sessoes.js';
import { lerConfig } from '../src/config.js';

const cliente = (estadoPagina, conexao) => ({
  getState: () => estadoPagina,
  getConnectionState: typeof conexao === 'function' ? conexao : async () => conexao,
});

test('diagnosticarSessao: CONNECTED e READY = ok', async () => {
  assert.deepEqual(await diagnosticarSessao(cliente('READY', 'CONNECTED')), { ok: true, estado: 'CONNECTED' });
});

test('diagnosticarSessao: aberto em outra janela (CONFLICT) e celular sem internet (TIMEOUT) = falha', async () => {
  assert.deepEqual(await diagnosticarSessao(cliente('READY', 'CONFLICT')), { ok: false, motivo: 'conflict' });
  assert.deepEqual(await diagnosticarSessao(cliente('READY', 'TIMEOUT')), { ok: false, motivo: 'timeout' });
});

test('diagnosticarSessao: página fora do READY ou sem resposta = falha', async () => {
  assert.equal((await diagnosticarSessao(cliente('DISCONNECTED', 'CONNECTED'))).ok, false);
  const travado = cliente('READY', () => new Promise(() => {}));
  assert.deepEqual(await diagnosticarSessao(travado, 20), { ok: false, motivo: 'sem_resposta' });
});

test('diagnosticarSessao: estado desconhecido NÃO derruba sessão saudável', async () => {
  assert.deepEqual(await diagnosticarSessao(cliente('READY', 'NOVO_ESTADO')), { ok: true, estado: 'NOVO_ESTADO' });
});

function gerenciador() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gw-vigia-'));
  const config = lerConfig({ OPENWA_GATEWAY_KEY: 'k'.repeat(32), OPENWA_WEBHOOK_SECRET: 's'.repeat(32), KHUB_WEBHOOK_URL: 'https://khub.invalid/x', DATA_DIR: dataDir });
  const fila = { publicados: [], publicar(id, tipo, dados) { this.publicados.push({ id, tipo, dados }); } };
  return new GerenciadorSessoes({ config, fila, fabricaCliente: () => { throw new Error('não usado'); } });
}

test('vigia: 3 falhas seguidas reiniciam a sessão; falha isolada não', async () => {
  const g = gerenciador();
  const reinicios = [];
  g._reiniciarPeloVigia = async (s, motivo) => { reinicios.push(motivo); s.falhasVigia = 0; };
  const s = { id: 'khub-00000000-0000-0000-0000-000000000001', estado: 'conectado', jaConectou: true, client: cliente('READY', 'CONFLICT') };
  g.sessoes.set(s.id, s);
  await g._vigiar(3);
  await g._vigiar(3);
  assert.equal(reinicios.length, 0);
  s.client = cliente('READY', 'CONNECTED');
  await g._vigiar(3); // voltou: zera a contagem
  assert.equal(s.falhasVigia, 0);
  s.client = cliente('READY', 'CONFLICT');
  await g._vigiar(3); await g._vigiar(3); await g._vigiar(3);
  assert.deepEqual(reinicios, ['conflict']);
});

test('vigia: ignora sessão que nunca conectou (aguardando QR)', async () => {
  const g = gerenciador();
  let chamou = false;
  const s = { id: 'khub-00000000-0000-0000-0000-000000000002', estado: 'aguardando_qr', jaConectou: false, client: { getState: () => 'OPENING', getConnectionState: async () => { chamou = true; return 'OPENING'; } } };
  g.sessoes.set(s.id, s);
  await g._vigiar(1);
  assert.equal(chamou, false);
});
