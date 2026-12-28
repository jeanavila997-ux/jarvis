import { runJarvisGraph } from './jarvis-graph.mjs';

// O grafo só recebe metadados do fluxo. As entradas e saídas do chat ficam nas funções do núcleo.
export async function orquestrarTurno({ planejar, selecionar, executar, signal }) {
  let decisao, resultado, falha;
  await runJarvisGraph('turno', {
    maxAttempts: 1,
    handlers: {
      plan: () => [planejar()],
      select: async ({ plan: [etapa] }) => {
        signal?.throwIfAborted();
        if (etapa.tipo !== 'modelo') return { id: etapa.regra ?? etapa.tipo };
        decisao = await selecionar();
        return { id: decisao.rota };
      },
      execute: async () => {
        try {
          signal?.throwIfAborted();
          resultado = await executar(decisao);
          return { text: 'concluído' };
        } catch (erro) {
          falha = { erro };
          return { text: 'falhou' };
        }
      },
    },
  });
  if (falha) throw falha.erro;
  return resultado;
}
