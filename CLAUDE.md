# Instruções para o Claude neste repositório

## Como responder
- Sempre termine com um **resumo curto** das mudanças: poucas linhas, em tópicos, linguagem simples (sem detalhes técnicos).
- Diga em uma linha o que a pessoa precisa fazer (ex.: atualizar com Ctrl+F5, importar um arquivo).
- Evite textos longos: o objetivo é entender as mudanças sem ter que ler muito.

## Versão da Central (hub)
- A cada alteração no `index.html` da raiz, suba a versão em `versao-hub.js` (`n` e `data`) e troque o `?v=<n>` do `<script>` correspondente no `index.html`. O número aparece no rodapé do menu da Central.

## Todo app novo precisa de controle de acesso
- Todo app criado neste repositório deve nascer com: tela de login (copiar `multiplos-descasados/js/acesso.js` e `css/acesso.css`), `app_key` próprio no catálogo do hub (`index.html`) e liberação por pessoa em Configurações, com nível **Pode editar / Só visualizar** (`supabase-acessos/`).
- Dados compartilhados entre pessoas ficam no Supabase (tabela própria, com RLS usando `acessos.pode_acessar('<app_key>')` para ler e `acessos.pode_editar('<app_key>')` para gravar) — nunca só no navegador. Modelo: `multiplos-descasados/js/nuvem.js` e `supabase-acessos/migrations/004`–`006`.
- No nível "visualizar", esconder Importação/Configurações e não gravar nada (`window.LDM_SOMENTE_LEITURA`).

## Aviso de atualização (todo app)
- Todo app novo inclui `<script src="../vendor/atualizacao.js" defer></script>` no fim do `index.html`. Ele mostra a barra "Nova versão disponível — Atualizar agora" quando sai um deploy novo (compara o commit de `/version.js`). Não recarregar a página sozinho no `sw.js`/`index.html`: só o aviso.

## Filtros nos dashboards
- Filtros sempre em **lista de seleção** (`<select>`), nunca uma fileira de botões/chips soltos na tela. Botões só para ações (baixar Excel, atualizar) ou navegação (◀ ▶ de data). Vale para todo dash de qualquer app.
