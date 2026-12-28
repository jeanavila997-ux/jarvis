# LangGraph no JARVIS

Integração isolada para experimentar o LangGraph sem adicionar dependências ao núcleo zero-dependency do JARVIS.

## Instalação

```sh
cd integrations/langgraph
npm ci
npm test
npm start -- "status curto do JARVIS"
```

As versões são fixas e o `package-lock.json` deve ser mantido no Git.

Na raiz do JARVIS, ative a orquestração experimental com `JARVIS_LANGGRAPH=1 npm start`.
No PowerShell, use `$env:JARVIS_LANGGRAPH = '1'` antes de executar `npm start`.
O servidor registra a ativação na partida. Se o pacote estiver ausente, usa o fluxo padrão e registra um aviso.

## Grafo inicial

1. `taskPlanning`: cria o plano estruturado.
2. `modelSelection`: escolhe modelo, agente ou ferramenta.
3. `taskExecution`: executa e registra falhas.
4. `responseGeneration`: consolida o resultado.

No exemplo isolado, o grafo volta à seleção de modelo até `maxAttempts`.
No servidor, o grafo decide entre as regras de chat e o roteador existente de modelos. Ele chama o núcleo uma vez por turno, preservando sua sequência de rotas alternativas, o streaming e o histórico.
`/hermes` e `/mestre` passam pelas regras existentes de consulta. As operações que exigem confirmação seguem pelo fluxo do Telegram.
O grafo recebe apenas metadados de roteamento e o servidor desativa o rastreamento LangSmith antes de carregar o módulo.

## Segurança

- Nenhum segredo fica no estado de exemplo.
- O módulo não executa shell nem comandos administrativos.
- Confirmações e níveis de autorização continuam sob responsabilidade do núcleo do JARVIS.
- A instalação fica confinada a esta pasta e pode ser removida sem alterar o servidor principal.
