import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const entry = fileURLToPath(new URL('../../../server.mjs', import.meta.url));

async function iniciar(t, flag) {
  const pedidos = [];
  const simulado = createServer(async (req, res) => {
    let bruto = '';
    for await (const parte of req) bruto += parte;
    const corpo = bruto ? JSON.parse(bruto) : {};
    pedidos.push({ metodo: req.method, caminho: req.url, corpo });
    const json = (valor) => res.end(JSON.stringify(valor));
    if (req.method === 'GET' && req.url === '/health') return json({ status: 'ok', version: 'teste' });
    if (req.method === 'GET' && req.url === '/api/jobs') return json([{ id: 'job-1', name: 'Consulta de teste' }]);
    if (req.url === '/mcp') {
      if (corpo.method === 'notifications/initialized') {
        res.statusCode = 202;
        return res.end();
      }
      if (['initialize', 'tools/list'].includes(corpo.method)) {
        return json({
          jsonrpc: '2.0', id: corpo.id,
          result: corpo.method === 'tools/list'
            ? { tools: [{ name: 'mestre_system_status' }] }
            : { protocolVersion: '2025-03-26', capabilities: {} },
        });
      }
    }
    if (req.url === '/api/chat' && corpo.stream === false) {
      return json({ message: { content: '{"tipo":"saudacao","nota":1}' } });
    }
    if (req.url === '/api/chat' && corpo.stream === true) {
      if (corpo.model === 'local-teste' && corpo.messages.at(-1).content === 'Oi de novo') {
        res.statusCode = 503;
        return json({ error: 'falha simulada' });
      }
      res.setHeader('content-type', 'application/x-ndjson');
      res.write(JSON.stringify({ message: { content: 'Olá, ' } }) + '\n');
      return res.end(JSON.stringify({ message: { content: 'Jean.' }, done: true }) + '\n');
    }
    res.statusCode = 404;
    return json({ error: 'rota inesperada no teste' });
  });
  simulado.listen(0, '127.0.0.1');
  await once(simulado, 'listening');
  const upstream = 'http://127.0.0.1:' + simulado.address().port;
  const dir = await mkdtemp(join(tmpdir(), 'jarvis-langgraph-'));
  const vault = join(dir, 'vault');
  await mkdir(vault);
  const child = spawn(process.execPath, [entry], {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      SystemRoot: process.env.SystemRoot,
      HOST: '127.0.0.1',
      PORT: '0',
      VAULT_DIR: vault,
      DATA_DIR: join(dir, 'data'),
      JARVIS_LANGGRAPH: flag,
      JARVIS_LOCAL_URL: upstream, JARVIS_LOCAL_MODEL: 'local-teste',
      OLLAMA_URL: upstream, JARVIS_MODEL: 'principal-teste',
      HERMES_URL: upstream, HERMES_API_KEY: 'chave-de-teste',
      MESTRE_MCP: '1', MESTRE_MCP_URL: upstream,
      LANGSMITH_TRACING: 'true', LANGSMITH_TRACING_V2: 'true',
      LANGCHAIN_TRACING: 'true', LANGCHAIN_TRACING_V2: 'true',
      LANGSMITH_ENDPOINT: upstream, LANGSMITH_API_KEY: 'chave-de-teste',
    },
  });
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      const encerrado = once(child, 'exit');
      child.kill();
      await encerrado;
    }
    simulado.closeAllConnections();
    await new Promise(resolve => simulado.close(resolve));
    await rm(dir, { recursive: true, force: true });
  });
  let log = '';
  child.stderr.setEncoding('utf8').on('data', chunk => { log += chunk; });
  const porta = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('JARVIS não iniciou: ' + log)), 8000);
    timer.unref();
    child.once('exit', () => {
      clearTimeout(timer);
      reject(new Error('JARVIS encerrou: ' + log));
    });
    child.stdout.setEncoding('utf8').on('data', chunk => {
      log += chunk;
      const match = log.match(/ouvindo em 127\.0\.0\.1:(\d+)/);
      if (match) {
        clearTimeout(timer);
        resolve(match[1]);
      }
    });
  });
  assert.equal(log.includes('orquestração de chat ativada'), flag === '1');
  return { base: 'http://127.0.0.1:' + porta, pedidos };
}

async function perguntar(base, mensagem, conversaId) {
  const res = await fetch(base + '/api/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Jarvis': '1' },
    body: JSON.stringify({ mensagem, conversaId }),
    signal: AbortSignal.timeout(8000),
  });
  assert.equal(res.status, 200);
  const eventos = (await res.text()).trim().split('\n').map(linha => JSON.parse(linha));
  assert.equal(eventos.at(-1).tipo, 'fim');
  assert.equal(eventos.some(e => e.tipo === 'erro'), false);
  return {
    id: eventos[0].conversaId,
    texto: eventos.filter(e => e.tipo === 'delta').map(e => e.texto).join(''),
    rotas: eventos.filter(e => e.tipo === 'rota').map(e => e.rota),
  };
}

test('chat HTTP preserva consultas, confirmação do Hermes, streaming e histórico com LangGraph', { timeout: 25_000 }, async t => {
  const { base, pedidos } = await iniciar(t, '1');
  assert.match((await perguntar(base, '/hermes')).texto, /Consulta de teste/);
  assert.match((await perguntar(base, '/mestre')).texto, /mestre_system_status/);
  assert.match((await perguntar(base, 'pausar tarefa job-1 do Hermes')).texto, /Telegram/);
  assert.ok(pedidos.some(p => p.caminho === '/api/jobs' && p.metodo === 'GET'));
  assert.ok(pedidos.some(p => p.corpo.method === 'tools/list'));
  assert.ok(pedidos.every(p => !p.caminho.startsWith('/api/jobs/') && p.corpo.method !== 'tools/call'));
  assert.equal(pedidos.filter(p => p.caminho === '/api/chat').length, 0);

  const primeira = await perguntar(base, 'Oi');
  assert.equal(primeira.texto, 'Olá, Jean.');
  assert.deepEqual(primeira.rotas, ['local']);
  const segunda = await perguntar(base, 'Oi de novo', primeira.id);
  assert.equal(segunda.texto, 'Olá, Jean.');
  assert.deepEqual(segunda.rotas, ['local', 'nuvem']);
  assert.equal(segunda.id, primeira.id);
  const historico = await (await fetch(base + '/api/conversas/' + segunda.id)).json();
  assert.deepEqual(historico.mensagens.map(m => m.role), ['user', 'assistant', 'user', 'assistant']);
  assert.equal(pedidos.filter(p => p.caminho === '/api/chat' && p.corpo.stream === false).length, 2);
  assert.deepEqual([...new Set(pedidos.map(p => p.caminho))].sort(), ['/api/chat', '/api/jobs', '/health', '/mcp']);
});

test('chat HTTP usa o fluxo padrão quando LangGraph está desligado', { timeout: 15_000 }, async t => {
  const { base } = await iniciar(t, '0');
  const resultado = await perguntar(base, 'Oi');
  assert.equal(resultado.texto, 'Olá, Jean.');
  assert.deepEqual(resultado.rotas, ['local']);
});
