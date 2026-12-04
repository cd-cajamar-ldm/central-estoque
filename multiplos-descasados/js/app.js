/* ============================================================
   MÚLTIPLOS DESCASADOS — app
   ============================================================
   Controle do item descasado no estoque: o componente que sobrou sem o par e
   por isso não pode virar pedido. A tela responde quatro coisas, nessa ordem —
   qual a dimensão do problema (peças e R$), onde ele está (pai, componente,
   endereço), o que bloquear em 86 e o que já pode voltar de 86 para venda.

   O eixo é a RESTRIÇÃO: só WN (0) vende, então só WN casa. O 86 (AI) é onde
   fica o descasado, e não é destino final — quando a peça que faltava aparece,
   o conjunto casa de novo e o 86 volta pra WN.

   Banco próprio (multiplos_descasados_v1). O módulo não lê nem escreve no banco
   do Inventário: as bases são as mesmas (QRY0390, ZBIQ0051, SIGEQ278), mas o
   recorte guardado aqui é só o dos componentes de múltiplo.
   ============================================================ */
const MD_APP_VERSION = 'v33';
const MD = {
  estrutura:null, saldos:null, precos:null, estoques:null,
  estruturaMeta:null, saldoMeta:null, precoMeta:null, estoquesMeta:null,
  base:'qtde',          // 'qtde' = tudo que existe | 'qtdeDisp' = só o disponível
  equalizado:'nao',     // 'sim' (já casado) | 'nao' (precisa de ajuste)
  busca:'',
  // Filtro por coluna da Auditoria de Restrição — chave => texto digitado
  // (ou sigla escolhida, no caso de "de", que é lista suspensa, não texto).
  filtrosAuditoria:{componente:'', nome:'', local:'', clal:'', x1:'', x2:'', de:''},
  // Filtro por coluna das tabelas de Configurações: dimensão => texto digitado.
  filtrosConfiguracoes:{clal:'', x1:'', x1x2:''},
  pivotExpandido:new Set(),
  pivSort:null, // {col, dir} — clique no título da coluna do Pivô de múltiplos; null = ordem padrão (menos peça primeiro)
  tela:'descasados',
  regras:{clal:{}, x1:{}, x1x2:{}},        // dimensão -> valor -> [siglas de restrição permitidas] — valendo de verdade (salvo)
  // Rascunho da tela de Configurações: o que está marcado na hora só entra em
  // MD.regras (e passa a valer no pareamento/Ajustes/Auditoria) quando a
  // pessoa clica em "Salvar Configuração" — clique errado no meio de uma
  // conferência não pode mudar o resultado sozinho.
  regrasRascunho:{clal:{}, x1:{}, x1x2:{}},
  // Endereços "Não alterar" — a restrição ali nem dá pra alterar no WMS
  // (ex.: DS, GAI — doca/expedição), e estoque WN parado lá já significa
  // conjunto coletado pra um pedido. Conta normal no total vendável (ver
  // mdRegraViolada/restricaoPermitida, que ignoram esses endereços de
  // propósito), nunca é sinalizado como errado (Ajustes/Auditoria) nem vira
  // candidato ao sugerir ONDE executar um bloqueio (0→86) na aba Descasados
  // — ver mdEnderecoDoca e mdAlocarPorEndereco (rules.js). Duas colunas
  // separadas (X1 e X1+X2, mesmo esquema de rascunho/salvar das demais
  // configurações) pelo mesmo motivo da matriz de regras: um bloco inteiro
  // pode precisar ficar de fora (X1=GAI), ou só uma combinação específica
  // dentro dele (X1+X2="CAN PAR"), sem mexer no resto do bloco. valor ->
  // true/false em cada uma; mdEnderecoDoca considera flegado em QUALQUER
  // uma das duas (OR, não cascata — não tem "mais específico vence" aqui,
  // é só uma lista de exceções).
  docaX1:{}, docaX1Rascunho:{}, docaX1x2:{}, docaX1x2Rascunho:{},
  selecionadas:{clal:null, x1:null, x1x2:null}, // dimensão -> null (todas) | Set() (só as marcadas)
  restricoesSel:null,             // null = todas as colunas | Set() = só estas siglas
  restricoesAberto:false,         // lista de restrições aberta ou recolhida
  // Ordenação de cada matriz: por total (padrão), pela descrição da dimensão,
  // ou por uma coluna de restrição. asc/desc alterna no mesmo cabeçalho.
  ordemMatriz:{clal:{col:'total', dir:'desc'}, x1:{col:'total', dir:'desc'}, x1x2:{col:'total', dir:'desc'}},
  // Qual dimensão a tabela única de Ajustes de Restrição mostra como linha —
  // trocável pelo seletor ao lado do título. X1 é o padrão (endereço físico,
  // mais usado no dia a dia); o vermelho/verde não muda com a escolha, é
  // sempre a cascata completa (mdRegraViolada), só a granularidade da linha.
  ajusteMatrizDim:'x1',
  f051:null, f390:null, f278:null, f0160:null,
  proc:{'051':false,'390':false,'278':false,'0160':false},
  progresso:{'051':{stage:'',pct:0},'390':{stage:'',pct:0},'278':{stage:'',pct:0},'0160':{stage:'',pct:0}},
  initErro:null,
  _cache:null, _cacheBase:null, _plano:null, _planoBase:null, _estoquesMapa:null
};

const MD_ZOOM_MIN = 70, MD_ZOOM_MAX = 150, MD_ZOOM_STEP = 10;

/* Dimensões de local usadas nas matrizes de Ajustes/Configurações e na
   checagem de regra (mdRegraViolada) — mesma lógica pras três, só troca o
   valor do endereço que a QRY0390 traz. Chave de config própria por
   dimensão pra não perder a regra de uma quando outra for adicionada depois.

   ORDEM IMPORTA: é a ordem de prioridade em mdRegraViolada (mais específica
   primeiro) e a ordem das tabelas em Configurações (a tabela única de
   Ajustes de Restrição usa a dimensão escolhida em MD.ajusteMatrizDim, numa
   ordem própria de uso no dia a dia — ver mdRenderAjustes). X1+X2 vem antes
   de X1 porque alguns blocos têm sub-endereços com regra
   própria, diferente do bloco em geral (ex.: CAN sozinho é restrição 50, mas
   CAN PAR é 0; COF sozinho é 0, mas COF MZS é 45) — sem essa camada, X1
   sozinho não consegue diferenciar. Sem regra configurada pra um X1+X2
   específico, cai pra X1 sozinho, e sem regra lá, pra Classe — a mesma
   cascata de antes, só com mais um degrau na frente. */
const MD_DIMENSOES = [
  // Só o PREFIXO do X1/X2: na extração real o campo X1 já vem como "BLC 001",
  // "BLM 011" etc. (não é X1="BLC" + X2="001" separados) — usar o campo
  // inteiro continuava dando uma linha por sub-endereço. A primeira palavra
  // é o bloco de verdade (BLC, BLM, BIN...), que é o nível que importa pra
  // essa régua. Sem X2 (ou igual ao X1), o valor cai no mesmo texto do X1
  // sozinho — não cria uma linha nova à toa, só não ajuda a diferenciar.
  {chave:'x1x2', titulo:'X1 + X2', valor:o=>{
    const x1 = (o.x1 || '').trim().split(/\s+/)[0] || '';
    const x2 = (o.x2 || '').trim().split(/\s+/)[0] || '';
    return (x1 || x2) ? (x2 ? x1+' '+x2 : x1) : '—';
  }},
  {chave:'x1', titulo:'X1', valor:o=>(o.x1 || '').trim().split(/\s+/)[0] || '—'},
  {chave:'clal', titulo:'Classe', valor:o=>o.clal || '—'}
];
const MD_DIM_POR_CHAVE = {};
MD_DIMENSOES.forEach(d=>{ MD_DIM_POR_CHAVE[d.chave] = d; });
const MD_CONFIG_KEY_POR_DIM = {clal:'regras-classe', x1:'regras-x1', x1x2:'regras-x1x2'};
const MD_CONFIG_KEY_DOCA_X1 = 'regras-x1-doca';
const MD_CONFIG_KEY_DOCA_X1X2 = 'regras-x1x2-doca';

function irEsc(v){ if(v===undefined||v===null) return ''; return String(v).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }
function irFmtInt(n){ return Math.round(n||0).toLocaleString('pt-BR'); }
function irFmtMoney(n){ return (n||0).toLocaleString('pt-BR', {style:'currency', currency:'BRL'}); }
function irFmtDate(s){
  if(!s) return '—';
  const d = new Date(s);
  return isNaN(d.getTime()) ? '—' : d.toLocaleDateString('pt-BR');
}
function irFmtDataHora(s){
  const d = new Date(s);
  if(isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('pt-BR') + ' ' + d.toLocaleTimeString('pt-BR', {hour:'2-digit', minute:'2-digit'});
}
function irShowToast(msg, isError){
  const t = document.getElementById('toast');
  if(!t) return;
  t.textContent = msg;
  t.className = 'toast'+(isError?' error':'');
  clearTimeout(window.__mdToastTimer);
  window.__mdToastTimer = setTimeout(()=>{ t.className='toast hidden'; }, 2600);
}
function irEmptyState(title, desc, onclickFn, btnLabel){
  return `<div class="empty-state panel"><div class="eicon">🧩</div><h3>${irEsc(title)}</h3><p>${irEsc(desc)}</p>
    ${onclickFn ? `<button class="btn btn-primary" onclick="${onclickFn}">${irEsc(btnLabel)}</button>` : ''}</div>`;
}

/* ---------- Chrome (zoom, tema, menu) ---------- */
function irApplyZoom(pct){
  const v = Math.min(MD_ZOOM_MAX, Math.max(MD_ZOOM_MIN, pct||100));
  document.documentElement.style.setProperty('--zoom', v/100);
  document.documentElement.style.fontSize = (16*v/100)+'px';
  localStorage.setItem('ir-zoom', String(v));
  const el = document.getElementById('zoomLabel');
  if(el) el.textContent = v+'%';
}
function irZoomIn(){ irApplyZoom((parseInt(localStorage.getItem('ir-zoom'),10)||100) + MD_ZOOM_STEP); }
function irZoomOut(){ irApplyZoom((parseInt(localStorage.getItem('ir-zoom'),10)||100) - MD_ZOOM_STEP); }
function irToggleTheme(){
  const atual = document.documentElement.getAttribute('data-theme')==='light' ? 'dark' : 'light';
  document.documentElement.setAttribute('data-theme', atual);
  localStorage.setItem('ir-theme', atual);
  irUpdateThemeLabel();
}
const MD_SUN = '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/></svg>';
const MD_MOON = '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>';
function irUpdateThemeLabel(){
  // Antes um texto ("Modo claro"/"Modo escuro") no botão da sidebar; agora o
  // controle é o switch do topbar, igual ao da Oficina LDM — só liga a classe
  // que desloca a bolinha. O sol/lua dentro da bolinha é o mesmo ícone do
  // switch do Painel raiz.
  const btn = document.getElementById('themeSwitchBtn');
  if(!btn) return;
  const escuro = document.documentElement.getAttribute('data-theme')==='dark';
  btn.classList.toggle('on', escuro);
  const knob = btn.querySelector('.theme-knob');
  if(knob) knob.innerHTML = escuro ? MD_MOON : MD_SUN;
}
/* No celular o menu é um overlay (classe mobile-open, largura 0 -> 230px); no
   computador ele encolhe pra faixa de ícones (collapsed). São classes
   diferentes no theme.css — usar a errada deixa o botão do menu sem efeito
   nenhum no celular. */
const MD_MOBILE_QUERY = '(max-width:640px)';
function irToggleSidebar(){
  const sb = document.getElementById('sidebar');
  if(!sb) return;
  if(window.matchMedia(MD_MOBILE_QUERY).matches) sb.classList.toggle('mobile-open');
  else sb.classList.toggle('collapsed');
}
function irCloseSidebarMobile(){
  const sb = document.getElementById('sidebar');
  if(sb && window.matchMedia(MD_MOBILE_QUERY).matches) sb.classList.remove('mobile-open');
}

/* ============================================================
   CÁLCULO
   ============================================================ */
function mdPais(){
  if(MD._cache && MD._cacheBase === MD.base) return MD._cache;
  if(!MD.estrutura || !MD.saldos) return [];
  const saldos = new Map(MD.saldos.map(s=>[s.item, s]));
  // Mapa completo (preço E nome), não só o preço — a SIGEQ278 traz o nome do
  // PRÓPRIO item pai, a fonte mais confiável que existe pra esse nome: é
  // keyed pelo código do pai direto, sem depender de a 390 repetir um nome de
  // componente na coluna NOME_ITEM_PAI (nem sempre vem preenchida).
  const precos = new Map((MD.precos||[]).map(p=>[p.item, p]));
  // mdRestricaoPermitida aplica a regra de classe/X1 (Configurações) ANTES de
  // parear: WN ou 86 num endereço fora da regra (ex.: reversa cadastrada como
  // WN) não conta como vendável/múltiplo incompleto de verdade.
  MD._cache = mdCalcularPais(MD.estrutura, saldos, precos, MD.base, mdRestricaoPermitida);
  MD._cacheBase = MD.base;
  return MD._cache;
}
function mdInvalidarCache(){ MD._cache = null; MD._cacheBase = null; MD._plano = null; MD._planoBase = null; MD._estoquesMapa = null; }

function mdPaisFiltrados(){
  const termo = MD.busca.trim().toLowerCase();
  let lista = mdPais();
  if(MD.equalizado === 'sim') lista = lista.filter(p=>!p.descasado);
  else if(MD.equalizado === 'nao') lista = lista.filter(p=>p.descasado);
  if(termo){
    lista = lista.filter(p=>
      p.pai.includes(termo) ||
      (p.nome||'').toLowerCase().includes(termo) ||
      p.componentes.some(c=>c.componente.includes(termo) || (c.nome||'').toLowerCase().includes(termo))
    );
  }
  // Item pai com menos peça no total é quem corre mais risco de cancelamento
  // se for romaneado sem ter como atender o pedido — aparece primeiro, tanto
  // aqui na tela quanto na planilha exportada (mdGerarXlsxAjuste).
  return lista.slice().sort((a,b)=>a.pecasTotal - b.pecasTotal || b.sobraValor - a.sobraValor);
}

/* ============================================================
   TELA — DESCASADOS
   ============================================================ */
function mdTemDados(){ return !!(MD.estrutura && MD.estrutura.length && MD.saldos && MD.saldos.length); }

function mdSetBase(base){ MD.base = base; mdInvalidarCache(); irRenderView(); }
function mdSetAjusteMatrizDim(chave){ MD.ajusteMatrizDim = MD_DIM_POR_CHAVE[chave] ? chave : 'x1'; irRenderView(); }
function mdSetEqualizado(v){ MD.equalizado = v; irRenderView(); }
/* Restaura foco E cursor no fim depois de um re-render que recria o campo do
   zero. `.focus()` sozinho não basta: o navegador manda o cursor pro INÍCIO
   do valor num input recém-criado, não pro fim — se a pessoa continuar
   digitando antes do próximo re-render, a letra entra no começo, não no
   final, e o texto sai embaralhado (ex.: digitar "GAI" rápido vira "IGA"). */
function mdFocarFim(el){
  if(!el) return;
  el.focus();
  // <select> não tem setSelectionRange (só input de texto) — o filtro de
  // Restrição atual na Auditoria é dropdown, não texto; só restaura cursor
  // quando o campo realmente suporta.
  if(typeof el.setSelectionRange === 'function'){
    const fim = el.value.length;
    el.setSelectionRange(fim, fim);
  }
}
// `elId` é de qual input restaurar o foco depois do re-render — tem mais de
// um campo ligado a MD.busca na tela (o de cima e o embutido no cabeçalho da
// matriz em Ajustes de Restrição); sem isso, digitar no segundo devolvia o
// foco pro primeiro.
function mdBuscar(v, elId){
  MD.busca = v;
  clearTimeout(window.__mdBuscaTimer);
  window.__mdBuscaTimer = setTimeout(()=>{ irRenderView(); mdFocarFim(document.getElementById(elId || 'mdBusca')); }, 220);
}
/* LOG (LOG_ITEM da 390) é a linha de produto/responsável do item — diferente
   da classe física do endereço (CLAL/X1/X2). Agrupa o valor bloqueado
   (mesma sobra vendável do KPI "Valor descasado") por essa linha pra apontar
   qual LOG concentra mais descasamento, não só o total geral. */
/* Agrupa os componentes com sobra bloqueada (mesmo critério do KPI "Valor
   descasado") por uma chave qualquer — usado pelo "LOG mais divergente" dos
   KPIs. Ordenado do maior valor pro menor. */
function mdAgruparComponentesBloqueados(pais, chaveFn){
  const porChave = new Map();
  for(const p of pais){
    for(const c of p.componentes){
      if(!(c.bloquear > 0)) continue;
      const chave = chaveFn(c) || '—';
      if(!porChave.has(chave)) porChave.set(chave, {chave, valor:0, pecas:0, pais:new Set()});
      const acc = porChave.get(chave);
      acc.valor += c.valorBloquear || 0;
      acc.pecas += c.bloquear;
      acc.pais.add(p.pai);
    }
  }
  return Array.from(porChave.values())
    .map(a=>({chave:a.chave, valor:a.valor, pecas:a.pecas, nPais:a.pais.size}))
    .sort((a,b)=>b.valor - a.valor);
}
function mdRankingPorLog(pais){ return mdAgruparComponentesBloqueados(pais, c=>c.log || '(sem LOG)'); }
function mdLogMaisDivergente(pais){
  const topo = mdRankingPorLog(pais)[0];
  return topo ? {log: topo.chave, valor: topo.valor, pecas: topo.pecas, nPais: topo.nPais} : null;
}
function mdKpis(resumo, pais){
  const divergente = mdLogMaisDivergente(pais || []);
  const cardLog = divergente
    ? `<div class="kpi-card bad"><div class="num">${irEsc(divergente.log)}</div>
        <div class="label">LOG mais divergente — ${irFmtMoney(divergente.valor)} em ${irFmtInt(divergente.nPais)} ${divergente.nPais===1?'múltiplo':'múltiplos'}</div></div>`
    : `<div class="kpi-card good"><div class="num">—</div><div class="label">LOG mais divergente — nenhum descasado agora</div></div>`;
  return `<div class="kpi-grid">
    <div class="kpi-card bad"><div class="num">${irFmtInt(resumo.paisDescasados)}</div><div class="label">Múltiplos a ajustar</div></div>
    <div class="kpi-card bad"><div class="num">${irFmtInt(resumo.bloquearPecas)}</div><div class="label">Peças a bloquear (0 → 86)</div></div>
    <div class="kpi-card good"><div class="num">${irFmtInt(resumo.liberarPecas)}</div><div class="label">Peças a liberar (86 → 0)</div></div>
    <div class="kpi-card bad"><div class="num num-money">${irFmtMoney(resumo.sobraValor)}</div><div class="label">Valor descasado</div></div>
    <div class="kpi-card good"><div class="num num-money">${irFmtMoney(resumo.liberarValor)}</div><div class="label">Valor a liberar</div></div>
    ${cardLog}
  </div>`;
}

function mdBarraFiltros(){
  const chip = (ativo, onclick, texto)=>`<button class="chip ${ativo?'active':''}" onclick="${onclick}">${irEsc(texto)}</button>`;
  return `<div class="panel">
    <div class="md-filtros">
      <input id="mdBusca" class="md-busca" type="search" placeholder="Buscar item pai, componente ou descrição..."
             value="${irEsc(MD.busca)}" oninput="mdBuscar(this.value)">
      <div class="md-chips">
        ${chip(MD.equalizado==='sim', "mdSetEqualizado('sim')", 'Equalizado: Sim')}
        ${chip(MD.equalizado==='nao', "mdSetEqualizado('nao')", 'Equalizado: Não')}
      </div>
    </div>
  </div>`;
}

/* Cabeçalho de coluna de restrição, nos dois tamanhos: uma palavra curta em
   cima (pra não precisar do tooltip só pra saber o que é) e o código do WMS
   embaixo, que é o que se digita no coletor. */
function mdRotuloColunaHtml(sigla){
  return `<span class="md-col-rotulo">${irEsc(mdRotuloCurto(sigla))}</span><span class="md-col-codigo">${irEsc(mdCodRestricao(sigla))}</span>`;
}

/* Colunas de restrição do PIVÔ de múltiplos (Descasados): mesma varredura
   ampla do mdRestricoesPresentesCD (toda peça do CD, MD.saldos inteiro), não
   só o que os componentes de múltiplo somam em c.porRestricao. Antes, um
   componente com saldo real numa restrição rara (ex.: Insumos, Obsoleto) não
   ganhava coluna — o número existia (entrava no Total Geral) mas ficava sem
   nenhuma coluna pra aparecer, parecendo saldo zerado/faltando à toa.
   Restrição sem nenhuma peça em lugar nenhum do CD não vira coluna vazia —
   a tabela já é larga. */
function mdRestricoesPresentes(){
  return mdRestricoesPresentesCD();
}
/* Mesma ideia, mas pra Ajustes de Restrição — que olha toda peça do CD
   (MD.saldos inteiro, não só componente de múltiplo via mdPais). Sem isso o
   cabeçalho da matriz ficava raso demais: só mostrava as restrições que
   algum componente de múltiplo usa, escondendo coluna de uma restrição que só
   aparece em item comum (ex.: Amostra, Insumos), mesmo com peça de verdade
   somada escondida ali dentro do Total Geral. */
function mdRestricoesPresentesCD(){
  const vistas = new Set();
  for(const s of (MD.saldos||[])) for(const loc of (s.locais||[])) if(loc.restricao) vistas.add(loc.restricao);
  const ordenadas = MD_ORDEM_RESTRICOES.filter(s=>vistas.has(s));
  for(const s of vistas) if(!ordenadas.includes(s)) ordenadas.push(s);
  return ordenadas;
}

/* Colunas que a matriz mostra de fato: as presentes no estoque, menos as que
   o filtro de restrições desmarcou. A seleção é só de VISÃO — não muda saldo,
   plano nem exportação; serve pra tirar da frente as restrições que não
   interessam naquele momento, porque com 10 colunas a tabela rola na
   horizontal e o que importa sai da tela. */
function mdRestricoesVisiveis(){
  const presentes = mdRestricoesPresentesCD();
  if(MD.restricoesSel === null) return presentes;
  const visiveis = presentes.filter(s=>MD.restricoesSel.has(s));
  // Desmarcar tudo deixaria a matriz sem nenhuma coluna de número: sem isso a
  // tela vira só a lista de valores, e parece quebrada em vez de filtrada.
  return visiveis.length ? visiveis : presentes;
}
function mdToggleRestricaoCol(sigla){
  if(MD.restricoesSel === null) MD.restricoesSel = new Set(mdRestricoesPresentesCD());
  if(MD.restricoesSel.has(sigla)) MD.restricoesSel.delete(sigla); else MD.restricoesSel.add(sigla);
  irRenderView();
}
function mdTodasRestricoes(){ MD.restricoesSel = null; irRenderView(); }
function mdSoRestricoesDoModulo(){ MD.restricoesSel = new Set([MD_SIGLA_VENDAVEL, MD_SIGLA_BLOQUEIO]); irRenderView(); }
function mdToggleListaRestricoes(){ MD.restricoesAberto = !MD.restricoesAberto; irRenderView(); }

/* Lista de restrições em forma de filtro: uma linha por restrição, com o
   código, a sigla e o nome da legenda — o mesmo vocabulário do coletor, pra
   quem lembra do número e não da sigla (e vice-versa). */
function mdRenderFiltroRestricoes(){
  const presentes = mdRestricoesPresentesCD();
  if(!presentes.length) return '';
  const sel = MD.restricoesSel;
  const marcadas = sel === null ? presentes.length : presentes.filter(s=>sel.has(s)).length;
  const itens = presentes.map(s=>{
    const marcado = sel === null || sel.has(s);
    return `<label class="md-restr-item ${marcado?'':'off'}">
      <input type="checkbox" ${marcado?'checked':''} onchange="mdToggleRestricaoCol('${s}')">
      <span class="md-restr-cod">${irEsc(mdCodRestricao(s))}</span>
      <span class="md-restr-sigla mono">${irEsc(s)}</span>
      <span class="md-restr-nome">${irEsc(mdNomeRestricao(s))}</span>
    </label>`;
  }).join('');
  return `<div class="md-restr-filtro ${MD.restricoesAberto?'aberto':''}">
    <button class="chip md-restr-botao" onclick="mdToggleListaRestricoes()">
      Restrições: ${marcadas === presentes.length ? 'todas' : irFmtInt(marcadas)+' de '+irFmtInt(presentes.length)}
      <span class="md-seta">${MD.restricoesAberto ? '▴' : '▾'}</span>
    </button>
    ${MD.restricoesAberto ? `<div class="md-restr-lista">
      <div class="md-restr-acoes">
        <button class="btn-link" onclick="mdTodasRestricoes()">Todas</button>
        <button class="btn-link" onclick="mdSoRestricoesDoModulo()">Só 0 e 86</button>
      </div>
      ${itens}
    </div>` : ''}
  </div>`;
}

/* Ordenação da matriz. Clicar no mesmo cabeçalho inverte; clicar em outro
   começa pelo mais útil daquela coluna — a descrição em ordem alfabética
   (A→Z), os números do maior pro menor, que é como se procura o volume. */
function mdOrdenarMatriz(chave, col){
  const atual = MD.ordemMatriz[chave] || {col:'total', dir:'desc'};
  const dir = atual.col === col ? (atual.dir === 'asc' ? 'desc' : 'asc') : (col === 'valor' ? 'asc' : 'desc');
  MD.ordemMatriz[chave] = {col, dir};
  irRenderView();
}
function mdSetaOrdem(chave, col){
  const atual = MD.ordemMatriz[chave] || {col:'total', dir:'desc'};
  if(atual.col !== col) return '<span class="md-seta md-seta-off">↕</span>';
  return `<span class="md-seta">${atual.dir === 'asc' ? '↑' : '↓'}</span>`;
}

/* Nome comprido não cabe numa linha compacta: mostra o início e o fim, que é
   o trecho que costuma diferenciar um item do outro (cor, medida, modelo). */
/* Só a primeira e a última palavra da descrição — o meio (tamanho, cor,
   variação...) não ajuda a identificar o item na lista e só empurrava o fim
   do nome (geralmente a marca ou o diferencial) pra fora da linha. */
function mdTruncarNome(nome){
  if(!nome) return '';
  const palavras = nome.trim().split(/\s+/);
  if(palavras.length <= 2) return nome.trim();
  return palavras[0] + ' … ' + palavras[palavras.length - 1];
}

/* Soma por restrição no nível do pai: cada componente já traz o próprio total
   (porRestricao, no corte de base escolhido); aqui só agrega os componentes. */
function mdPaiTotaisPorSigla(p, restricoes){
  const out = {};
  for(const s of restricoes) out[s] = p.componentes.reduce((a,c)=>a+(c.porRestricao[s]||0),0);
  return out;
}

function mdPivColunas(totais, restricoes, total){
  return restricoes.map(s=>{
    const v = totais[s] || 0;
    const cls = s===MD_SIGLA_VENDAVEL ? 'md-col-wn' : (s===MD_SIGLA_BLOQUEIO ? 'md-col-86' : '');
    return `<td class="${cls}">${v ? irFmtInt(v) : ''}</td>`;
  }).join('') + `<td class="md-piv-total">${irFmtInt(total)}</td>`;
}

function mdPivToggle(id){
  if(MD.pivotExpandido.has(id)) MD.pivotExpandido.delete(id); else MD.pivotExpandido.add(id);
  irRenderView();
}
function mdPivExpandirTudo(){
  for(const p of mdPaisFiltrados()){
    MD.pivotExpandido.add('p-'+p.pai);
    for(const c of p.componentes) MD.pivotExpandido.add('p-'+p.pai+'-c-'+c.componente);
  }
  irRenderView();
}
function mdPivRecolherTudo(){ MD.pivotExpandido.clear(); irRenderView(); }
/* Clique no título da coluna ordena a lista de PAIS (item pai / componente /
   endereço continua em árvore, igual sempre) — mesmo padrão de clique-pra-
   ordenar já usado noutras tabelas do app. null = volta pra ordem padrão
   (menos peça no total primeiro, é quem corre mais risco de cancelamento). */
function mdPivSort(col){
  const s = MD.pivSort;
  MD.pivSort = (s && s.col===col) ? {col, dir: s.dir==='desc'?'asc':'desc'} : {col, dir:'desc'};
  irRenderView();
}

/* Pivô item pai → componente → endereço, no estilo tabela dinâmica: uma
   coluna por restrição — o CÓDIGO do WMS, não a sigla, porque é o que se
   digita no coletor. WN e AI destacados. Recolhido por padrão: um múltiplo
   grande pode ter dezenas de endereços por componente, e abrir tudo de cara
   afoga a tela. */
function mdRenderPivot(){
  const lista = mdPaisFiltrados();
  if(!lista.length){
    return `<div class="panel"><p class="field-hint">Nenhum múltiplo bate com o filtro atual.</p></div>`;
  }
  const restricoes = mdRestricoesPresentes();
  const campo = MD.base==='qtdeDisp' ? 'qtdeDisp' : 'qtde';

  let listaOrdenada = lista;
  if(MD.pivSort){
    const {col, dir} = MD.pivSort;
    const sinal = dir==='desc' ? -1 : 1;
    listaOrdenada = lista.slice().sort((a,b)=>{
      if(col==='pai') return sinal*a.pai.localeCompare(b.pai);
      if(col==='total') return sinal*(a.pecasTotal-b.pecasTotal);
      const va = mdPaiTotaisPorSigla(a,restricoes)[col]||0;
      const vb = mdPaiTotaisPorSigla(b,restricoes)[col]||0;
      return sinal*(va-vb);
    });
  }

  let linhas = '';
  for(const p of listaOrdenada){
    const idPai = 'p-'+p.pai;
    const paiAberto = MD.pivotExpandido.has(idPai);
    const alerta = p.faltantes > 0
      ? `<span class="md-tag md-tag-falta">${p.faltantes} falta componente${p.faltantes>1?'s':''}</span>`
      : (p.completos === 0 ? `<span class="md-tag md-tag-bad">0 vendáveis</span>` : '');
    linhas += `<tr class="md-piv-pai">
      <td class="md-left"><span class="md-piv-nome"><button class="md-piv-toggle" onclick="mdPivToggle('${idPai}')">${paiAberto?'−':'+'}</button><span class="mono">${irEsc(p.pai)}</span> ${irEsc(mdTruncarNome(p.nome))}</span>${alerta}</td>
      ${mdPivColunas(mdPaiTotaisPorSigla(p, restricoes), restricoes, p.pecasTotal)}
    </tr>`;
    if(!paiAberto) continue;
    for(const c of p.componentes){
      const idComp = idPai+'-c-'+c.componente;
      const compAberto = MD.pivotExpandido.has(idComp);
      const tagValor = c.inInterface==='S' ? ' <span class="md-tag md-tag-info" title="Carrega o valor do múltiplo (in_interface = S)">valor</span>' : '';
      linhas += `<tr class="md-piv-comp">
        <td class="md-left"><button class="md-piv-toggle" onclick="mdPivToggle('${idComp}')">${compAberto?'−':'+'}</button><span class="mono">${irEsc(c.componente)}</span> ${irEsc(mdTruncarNome(c.nome))}${tagValor}</td>
        ${mdPivColunas(c.porRestricao, restricoes, c.total)}
      </tr>`;
      if(!compAberto) continue;
      for(const loc of (c.locais||[])){
        const v = loc[campo] || 0;
        if(!v) continue;
        linhas += `<tr class="md-piv-leaf">
          <td class="md-left">${irEsc(loc.desc || loc.local)}</td>
          ${mdPivColunas({[loc.restricao]: v}, restricoes, v)}
        </tr>`;
      }
    }
  }

  const seta = col => (MD.pivSort && MD.pivSort.col===col) ? (MD.pivSort.dir==='desc'?' ▼':' ▲') : '';
  const headerCols = restricoes.map(s=>{
    const cls = s===MD_SIGLA_VENDAVEL ? 'md-col-wn' : (s===MD_SIGLA_BLOQUEIO ? 'md-col-86' : '');
    return `<th class="${cls}" style="cursor:pointer;" onclick="mdPivSort('${s}')" title="${irEsc(mdCodRestricao(s)+' — '+mdNomeRestricao(s))}">${mdRotuloColunaHtml(s)}${seta(s)}</th>`;
  }).join('');

  return `<div class="panel">
    <div class="md-head">
      <h3>Múltiplos por item pai</h3>
      <div class="md-piv-acoes">
        <button class="btn-link" onclick="mdPivExpandirTudo()">Expandir tudo</button>
        <button class="btn-link" onclick="mdPivRecolherTudo()">Recolher tudo</button>
        <button class="btn btn-primary" onclick="mdExportarAjustePivot()">Baixar planilha de ajuste</button>
      </div>
    </div>
    <p class="field-hint">${irFmtInt(lista.length)} ${lista.length===1?'múltiplo':'múltiplos'} · item pai → componente → endereço, clique em + para expandir</p>
    <div class="md-piv-wrap">
      <table class="md-piv">
        <thead><tr>
          <th class="md-left" style="cursor:pointer;" onclick="mdPivSort('pai')">Item pai / Componente / Endereço${seta('pai')}</th>
          ${headerCols}
          <th class="md-piv-total" style="cursor:pointer;" onclick="mdPivSort('total')">Total Geral${seta('total')}</th>
        </tr></thead>
        <tbody>${linhas}</tbody>
      </table>
    </div>
  </div>`;
}

function mdRenderDescasados(){
  if(!mdTemDados()){
    const falta = !(MD.estrutura && MD.estrutura.length)
      ? 'Comece pela ZBIQ0051: é ela que diz quais itens são componentes de múltiplo. Depois importe a QRY0390 com o saldo.'
      : 'A estrutura já está aqui. Falta a QRY0390 com o saldo dos componentes.';
    return irEmptyState('Sem bases importadas', falta, "irSwitchTab('importacao')", 'Ir para a importação');
  }
  const pais = mdPais();
  return mdKpis(mdResumo(pais), pais) + mdBarraFiltros() + mdRenderPivot();
}

/* ============================================================
   TELA — AJUSTES DE RESTRIÇÃO
   ============================================================
   A execução no coletor (12.MOVI: Altera Rest) é uma linha por vez: local,
   restrição de origem, restrição de destino, quantidade. Esta tela é essa
   digitação já resolvida — inclusive de qual endereço sai cada peça, porque o
   sistema só aceita a baixa se o saldo estiver mesmo naquele endereço e
   naquela restrição.

   Os dois sentidos convivem na mesma lista: bloquear (0 -> 86) primeiro, que é
   o que impede venda de item incompleto, e liberar (86 -> 0) depois, que é
   estoque bom voltando pra venda. */
function mdPlano(){
  if(MD._plano && MD._planoBase === MD.base) return MD._plano;
  MD._plano = mdPlanoAjuste(mdPais(), MD.base, mdRestricaoPermitida, mdEnderecoDoca);
  MD._planoBase = MD.base;
  return MD._plano;
}
/* Endereço marcado "Não alterar" em Configurações (X1 — ex.: DS, GAI,
   endereços de doca/expedição onde o próprio WMS não deixa mudar a
   restrição). Usado em dois pontos, ver cada chamador:
   - mdRegraViolada (abaixo): o endereço nunca é violação de regra, não
     importa o que Classe/X1/X1+X2 tenham configurado — não tem o que
     "corrigir" ali mesmo, então nem aparece como errado na matriz de
     Ajustes nem na Auditoria/export.
   - mdAlocarPorEndereco (rules.js), via mdPlano: nunca é escolhido como
     endereço de execução de um bloqueio (0→86) na aba Descasados.
   Nos dois casos o saldo CONTINUA contando normal no total vendável
   (mdCalcularPais usa mdRestricaoPermitida, que fica true pra ele) — a
   peça não some da conta, só não é tratada como errada nem como destino
   de ajuste. */
function mdEnderecoDoca(loc){
  const x1 = (loc.x1 || '').trim().split(/\s+/)[0] || '';
  if(MD.docaX1 && MD.docaX1[x1]) return true;
  // Mesma função de valor da dimensão X1+X2 usada na matriz/regras (ver
  // MD_DIMENSOES) — combinação específica (ex.: "CAN PAR") flegada aqui vale
  // mesmo que o X1 isolado ("CAN") não esteja.
  const x1x2 = MD_DIM_POR_CHAVE.x1x2.valor(loc);
  return !!(MD.docaX1x2 && MD.docaX1x2[x1x2]);
}
/* Matriz por dimensão de local (classe/X1/X1+X2) × restrição, no mesmo
   espírito da matriz que o usuário usa no PuTTY (linhas = valor da dimensão,
   colunas = restrição, valor = quantidade). A tabela linha a linha (endereço
   por endereço, pronta pra colar no coletor) fica só na planilha exportada —
   aqui é só a visão gerencial.

   `erro` é calculado pela CASCATA completa (mdRegraViolada: X1+X2 exclusivo
   quando configurado, senão X1 ou Classe) — não só a regra da própria
   dimensão sendo exibida. Antes da X1+X2 existir, "erro" e "regra da
   dimensão" eram a mesma coisa; agora não são mais: uma célula de X1+X2 sem
   regra própria pra aquele valor específico ainda deve aparecer vermelha se
   a regra de X1 (ou Classe) considerar aquela restrição errada ali — é
   exatamente o que a Auditoria/relatório de ajuste já fazem, e a matriz
   precisa concordar com eles.

   `qtd` e `erro` ficam em sub-objetos separados (não misturados nas mesmas
   chaves) pra não quebrar a soma de totais, que soma TODAS as chaves do
   bucket às cegas — um "erro:{...}" misturado ali entraria na soma como
   NaN. */
function mdMatrizPor(chave){
  const dim = MD_DIM_POR_CHAVE[chave];
  const campo = MD.base==='qtdeDisp' ? 'qtdeDisp' : 'qtde';
  const porValor = new Map();
  for(const s of (MD.saldos||[])){
    for(const loc of (s.locais||[])){
      const v = loc[campo] || 0;
      if(!v) continue;
      const valor = dim.valor(loc);
      if(!porValor.has(valor)) porValor.set(valor, {qtd:{}, erro:{}});
      const bucket = porValor.get(valor);
      bucket.qtd[loc.restricao] = (bucket.qtd[loc.restricao] || 0) + v;
      if(mdRegraViolada(loc)) bucket.erro[loc.restricao] = true;
    }
  }
  return porValor;
}

function mdRegraDe(chave, valor){
  const regra = MD.regras[chave] && MD.regras[chave][valor];
  return (regra && regra.length) ? regra : null;
}
/* Restrição de um endereço batendo com a regra configurada pra classe/X1/
   X1+X2 dele — a mesma checagem usada pra corrigir (abaixo) e pra decidir,
   antes de parear (mdPais em mdPais/mdCalcularPais), se um WN ou 86 mal
   classificado (ex.: endereço de reversa cadastrado como WN) deve ou não
   contar como vendável/múltiplo incompleto de verdade.

   X1+X2 é EXCLUSIVA quando configurada pro valor exato do endereço — não
   "mais um voto" junto de X1: é o ponto inteiro de existir (ex.: CAN sozinho
   permite só WT, mas CAN PAR permite WN — se X1 pudesse validar por conta
   própria, a regra de CAN PAR nunca pegaria nada, porque CAN já "resolveria"
   sozinho). Só cai pra X1/Classe quando NÃO existe regra de X1+X2 pra aquele
   valor específico.

   X1 e Classe continuam com a relação de sempre: qualquer um dos dois
   permitindo já resolve (ex.: X1=GAI só permite WN, mas a classe CARGA
   permite Reversa — um item CARGA num endereço GAI em Reversa está certo).
   Sem regra em nenhuma das duas, não dá pra dizer se está errado — conta
   como permitida. */
function mdRegraViolada(loc){
  // Endereço marcado "Não alterar" (ver mdEnderecoDoca) — sai antes de
  // qualquer regra de Classe/X1/X1+X2, mesmo sem regra nenhuma cadastrada
  // pra ele ou com uma regra que não cobre a restrição atual.
  if(mdEnderecoDoca(loc)) return null;
  const regraX1X2 = mdRegraDe('x1x2', MD_DIM_POR_CHAVE.x1x2.valor(loc));
  if(regraX1X2) return regraX1X2.includes(loc.restricao) ? null : regraX1X2;
  const regraX1 = mdRegraDe('x1', MD_DIM_POR_CHAVE.x1.valor(loc));
  const regraClasse = mdRegraDe('clal', MD_DIM_POR_CHAVE.clal.valor(loc));
  if(regraX1 && regraX1.includes(loc.restricao)) return null;
  if(regraClasse && regraClasse.includes(loc.restricao)) return null;
  return regraX1 || regraClasse || null;
}
function mdRestricaoPermitida(loc){ return mdRegraViolada(loc) === null; }

/* Avisos operacionais de uma linha do plano de correção — nunca mudam o que
   corrigir (de/para/quantidade), só avisam de um obstáculo na hora de
   executar no coletor. Uma linha pode ter os dois ao mesmo tempo (endereço
   com 2+ estoques E em inventário), por isso é lista, não campo único. */
function mdAvisosLinha(l){
  const avisos = [];
  if(l.quebrado) avisos.push(`Alt.Restrição Estoque (Shift+F6) — ${l.estoquesReais || 2} estoques`);
  // Plano de bloqueio/liberação da aba Descasados (ver mdAlocarPorEndereco,
  // rules.js): a quantidade movida é só o excedente do múltiplo, quase nunca
  // o saldo inteiro do endereço — 10.MOVI Alt.Restrição Local não aceita
  // quantidade parcial (altera tudo do endereço de uma vez), então sobra
  // saldo lá e a execução tem que ser por Alt.Restrição Estoque (Shift+F6).
  // Não se confunde com `quebrado` (vem de locais diferentes, nunca os dois
  // juntos numa mesma linha) mas pede a mesma solução no coletor.
  if(l.parcial) avisos.push(`Alt.Restrição Estoque (Shift+F6) — move só ${irFmtInt(l.quantidade)} de ${irFmtInt(l.saldoLocal)} no endereço`);
  // Aviso, não bloqueio: a situação pode ter mudado entre a importação e a
  // execução (a 390 pode já estar levemente desatualizada) — a pessoa
  // confirma no coletor na hora, só avisada com antecedência.
  if(l.emInventario) avisos.push('Em inventário — confirme antes de corrigir');
  return avisos;
}

/* Contagem real de "Num. Estoque" por item+local+restrição, vinda da QRY0160
   (opcional). Sem ela importada, cada item+local+restrição fica sem resposta
   (null) e quem chama cai de volta no sinal mais fraco da própria 390
   (loc.lotes) — ver mdPlanoCorrecaoRestricao. */
function mdEstoquesMapa(){
  if(MD._estoquesMapa) return MD._estoquesMapa;
  const mapa = new Map();
  for(const e of (MD.estoques||[])) mapa.set(e.chave, e.estoques);
  MD._estoquesMapa = mapa;
  return mapa;
}
function mdEstoqueCount(item, local, restricao){
  const v = mdEstoquesMapa().get(item + '|' + local + '|' + restricao);
  return v === undefined ? null : v;
}

/* Plano de correção de restrição (aba Ajustes de Restrição) — não confundir
   com o plano de pareamento de múltiplos descasados (aba Descasados, outra
   lógica, outro botão). Aqui o problema é a REGRA configurada em
   Configurações: peça numa restrição que não está marcada como permitida
   pra aquela classe/X1+X2 volta pra uma que está. WN é o destino sempre que
   WN estiver entre as permitidas (é o normal — 86 fica de fora da correção
   de propósito, porque quem decide o que vai pra 86 é o pareamento da aba
   Descasados, não esta tela); com WN fora e mais de uma restrição permitida
   ao mesmo tempo não dá pra escolher sem chute — a linha fica de fora até o
   cadastro em Configurações ter só uma opção certa. Sem regra pro valor,
   nada é corrigido (mesmo critério da validação da matriz). */
function mdPlanoCorrecaoRestricao(){
  const campo = MD.base==='qtdeDisp' ? 'qtdeDisp' : 'qtde';
  // Um componente pode estar em mais de um múltiplo (ver PR #373) — junta
  // todos os pais pra não perder referência nenhuma na planilha exportada.
  const paisPorComponente = new Map();
  for(const e of (MD.estrutura||[])){
    if(!paisPorComponente.has(e.componente)) paisPorComponente.set(e.componente, []);
    paisPorComponente.get(e.componente).push(e.pai);
  }
  const out = [];
  for(const s of (MD.saldos||[])){
    for(const loc of (s.locais||[])){
      const regra = mdRegraViolada(loc);
      if(!regra) continue;
      // 86 nunca é destino de correção, nem como única restrição permitida
      // cadastrada por engano — quem decide o que vai pra 86 é sempre o
      // pareamento da aba Descasados, nunca esta correção de restrição.
      const destino = regra.includes(MD_SIGLA_VENDAVEL) ? MD_SIGLA_VENDAVEL
        : (regra.length===1 && regra[0] !== MD_SIGLA_BLOQUEIO ? regra[0] : null);
      // Sem destino único (2+ restrições permitidas, nenhuma WN) a linha
      // ENTRA mesmo assim — sem isso ela conta como erro na matriz de Ajustes
      // (mdRegraViolada sozinho) mas sumia daqui e do export sem explicação
      // nenhuma, quem olhasse a Auditoria achava que não tinha nada errado
      // ali. Fica marcada `ambiguo`, sem `para`/`codPara` (não dá pra montar
      // uma linha de coletor com dois destinos possíveis) — mdExportarAjuste*
      // filtra essas antes de gerar a planilha; a Auditoria mostra as opções
      // na Sugestão pra pessoa decidir à mão e ajustar a regra se for o caso.
      const ambiguo = !destino;
      const opcoes = ambiguo ? regra.join(' ou ') : '';
      const refs = (loc.refs && loc.refs.length) ? loc.refs : [{qtde: loc.qtde, qtdeDisp: loc.qtdeDisp}];
      const preco = s.valorUnitario || 0;
      // Mesmo item+local+restrição em 2+ registros físicos de estoque trava a
      // 10.MOVI Alt.Restrição Local (altera tudo do local de uma vez, sem
      // conseguir escolher qual estoque) com erro "IMPOSSÍVEL FUNDIR" — tem que
      // ir por Alt.Restrição Estoque (Shift+F6), igual já é feito pra 86. Não
      // vale pra linha que SAI de 86: essa já é sempre por quantidade
      // específica, nunca em massa por local, então o erro nunca aparece ali.
      //
      // A QRY0390 (loc.lotes) NÃO é um sinal confiável disso: ela já chega com
      // a quantidade somada por linha, então item com 3 estoques de 1 peça cada
      // aparece como 1 lote só — loc.lotes não distingue "1 estoque com 3
      // peças" de "3 estoques com 1 peça". A QRY0160 (opcional, diária) traz um
      // registro por "Num. Estoque" físico, contagem de verdade; sem ela
      // importada, cai de volta no sinal fraco da 390 (melhor que nada, mas só
      // pega quando a 390 por acaso ainda mostra linhas separadas).
      const estoquesReais = mdEstoqueCount(s.item, loc.local, loc.restricao);
      const quebrado = (estoquesReais !== null ? estoquesReais > 1 : loc.lotes > 1) && loc.restricao !== MD_SIGLA_BLOQUEIO;
      for(const ref of refs){
        // Quantidade romaneada (QTDE_ROM) já está separada pra um pedido —
        // abate do que dá pra corrigir, igual ao plano de pareamento.
        const quantidade = Math.max(0, (ref[campo] || 0) - (ref.qtdeRom || 0));
        if(!quantidade) continue;
        out.push({
          de: loc.restricao, para: destino,
          codDe: mdCodRestricao(loc.restricao), codPara: destino ? mdCodRestricao(destino) : '',
          ambiguo, opcoes,
          localColetor: mdLocalColetor(loc.local),
          local: loc.local, endereco: loc.desc, predio: loc.predio,
          clal: loc.clal, x1: loc.x1, x2: loc.x2,
          componente: s.item, nome: s.nome, pai: (paisPorComponente.get(s.item) || []).join('/'),
          ean: s.ean, quantidade, quebrado, estoquesReais,
          // Aviso, não bloqueio: a situação do inventário pode mudar entre a
          // importação e a hora de executar — a pessoa confirma na hora, só
          // avisada. Fica de fora do cálculo de quebrado/destino de propósito.
          emInventario: !!loc.emInventario,
          preco, valor: quantidade * preco,
          totalComponente: s[campo]
        });
      }
    }
  }
  return out;
}

/* KPIs da aba Ajustes de Restrição, mesma lógica dos cartões de Descasados
   (contagem + peças + valor), mas olhando só pro estoque vendável (WN)
   bloqueado por engano numa restrição fora da regra. 86 fica de fora da
   conta de propósito: é normal um componente estar lá num momento e não
   estar no outro — quem decide isso é o pareamento da aba Descasados, não
   é erro de configuração desta tela. */
function mdResumoCorrecao(){
  const plano = mdPlanoCorrecaoRestricao().filter(l=>l.de !== MD_SIGLA_BLOQUEIO);
  return {
    itens: new Set(plano.map(l=>l.componente)).size,
    pecas: plano.reduce((a,l)=>a+l.quantidade, 0),
    valor: plano.reduce((a,l)=>a+l.valor, 0)
  };
}
/* Sem nenhuma regra salva em Configurações, os três cartões ficam em zero
   por construção: a correção compara o que existe contra o que é PERMITIDO
   naquela classe/X1, e sem régua não há o que comparar. Três zeros sem
   explicação passam a mensagem oposta — "está tudo certo" — então a tela diz
   o motivo e aponta pra onde resolver. */
function mdAvisoSemRegra(){
  const comRegra = MD_DIMENSOES.reduce((a,dim)=>a + Object.keys(MD.regras[dim.chave] || {}).filter(v=>(MD.regras[dim.chave][v]||[]).length).length, 0);
  if(comRegra) return '';
  return `<div class="panel md-aviso">
    Os cartões acima estão zerados porque <strong>nenhuma regra foi configurada ainda</strong>.
    Esta tela compara o que existe no estoque contra as restrições permitidas em cada classe e X1/X2 —
    sem essa régua, nada pode ser apontado como errado.
    <button class="btn-link" onclick="irSwitchTab('configuracoes')">Configurar agora</button>
  </div>`;
}
function mdKpisCorrecao(resumo){
  return `<div class="kpi-grid" style="margin-bottom:18px;">
    <div class="kpi-card bad"><div class="num">${irFmtInt(resumo.itens)}</div><div class="label">Itens com restrição a corrigir</div></div>
    <div class="kpi-card good"><div class="num">${irFmtInt(resumo.pecas)}</div><div class="label">Peças vendáveis bloqueadas a liberar</div></div>
    <div class="kpi-card good"><div class="num num-money">${irFmtMoney(resumo.valor)}</div><div class="label">Valor bloqueado a liberar</div></div>
  </div>`;
}

function mdValorMarcado(chave, valor){
  const sel = MD.selecionadas[chave];
  return sel === null || sel.has(valor);
}
function mdToggleValor(chave, valor){
  if(MD.selecionadas[chave] === null) MD.selecionadas[chave] = new Set(mdMatrizPor(chave).keys());
  const sel = MD.selecionadas[chave];
  if(sel.has(valor)) sel.delete(valor); else sel.add(valor);
  irRenderView();
}
function mdMarcarTodosValores(chave){ MD.selecionadas[chave] = null; irRenderView(); }
function mdDesmarcarTodosValores(chave){ MD.selecionadas[chave] = new Set(); irRenderView(); }
/* Checkbox único no cabeçalho da tabela: marca/desmarca tudo de uma vez, sem
   precisar desmarcar linha por linha pra sobrar só o que interessa. */
function mdToggleCabecalhoSelecao(chave, marcarTudo){
  if(marcarTudo) mdMarcarTodosValores(chave); else mdDesmarcarTodosValores(chave);
}

function mdRenderMatrizPor(chave){
  const dim = MD_DIM_POR_CHAVE[chave];
  const porValor = mdMatrizPor(chave);
  const restricoes = mdRestricoesVisiveis();
  const totalDe = v => Object.values(porValor.get(v).qtd).reduce((a,x)=>a+x, 0);
  const termo = MD.busca.trim().toLowerCase();
  let valores = Array.from(porValor.keys());
  if(termo) valores = valores.filter(v=>v.toLowerCase().includes(termo));

  // Ordenação escolhida no cabeçalho. O desempate é sempre a descrição, pra
  // que duas linhas com o mesmo número não troquem de lugar a cada render.
  // Ordenar por uma coluna que o filtro escondeu deixaria a tabela numa ordem
  // que a tela não explica — nesse caso volta pro total.
  let ordem = MD.ordemMatriz[chave] || {col:'total', dir:'desc'};
  if(ordem.col !== 'total' && ordem.col !== 'valor' && !restricoes.includes(ordem.col)){
    ordem = {col:'total', dir:'desc'};
    MD.ordemMatriz[chave] = ordem;
  }
  const sinal = ordem.dir === 'asc' ? 1 : -1;
  const valorDe = v => ordem.col === 'total' ? totalDe(v) : (porValor.get(v).qtd[ordem.col] || 0);
  valores.sort((a,b)=>{
    if(ordem.col === 'valor') return sinal * a.localeCompare(b, 'pt-BR');
    return sinal * (valorDe(a) - valorDe(b)) || a.localeCompare(b, 'pt-BR');
  });

  // Filtro embutido no próprio cabeçalho da tabela (igual Auditoria/
  // Configurações) — mesmo texto do campo de busca do topo da tela
  // (MD.busca), só que ali do lado, mais fácil de achar.
  const filtroColHtml = `<input type="text" class="md-col-filtro" id="mdBuscaMatriz-${chave}"
    value="${irEsc(MD.busca)}" oninput="mdBuscar(this.value, 'mdBuscaMatriz-${chave}')">`;

  if(!valores.length){
    return { html: `<div class="md-piv-wrap"><table class="md-piv"><thead><tr>
        <th class="md-piv-check"></th><th class="md-left">${irEsc(dim.titulo)}</th>
      </tr><tr class="md-filtro-linha"><td></td><td>${filtroColHtml}</td></tr></thead></table></div>
      <p class="field-hint">Nenhum valor de ${dim.titulo.toLowerCase()} bate com o filtro atual.</p>`, comErro: 0 };
  }

  const headerCols = restricoes.map(s=>{
    const cls = s===MD_SIGLA_VENDAVEL ? 'md-col-wn' : (s===MD_SIGLA_BLOQUEIO ? 'md-col-86' : '');
    return `<th class="${cls} md-th-ord" onclick="mdOrdenarMatriz('${chave}','${s}')"
      title="${irEsc(mdCodRestricao(s)+' — '+mdNomeRestricao(s)+' · clique para ordenar')}">${mdRotuloColunaHtml(s)}${mdSetaOrdem(chave, s)}</th>`;
  }).join('');
  const filtroColsVazias = restricoes.map(()=>'<td></td>').join('');

  // Com o filtro de restrições ligado, a soma das colunas na tela não fecha
  // com o Total Geral (que continua sendo o de todas) — o cabeçalho avisa.
  const filtrando = restricoes.length < mdRestricoesPresentesCD().length;
  const totalPorRestricao = {};
  for(const s of restricoes) totalPorRestricao[s] = 0;
  let totalGeral = 0, comErro = 0;
  const todosMarcados = valores.every(v=>mdValorMarcado(chave, v));

  const linhas = valores.map(v=>{
    const bucket = porValor.get(v);
    let temErro = false;
    const cels = restricoes.map(s=>{
      const qtd = bucket.qtd[s] || 0;
      totalPorRestricao[s] += qtd;
      // Erro vem pronto do mdMatrizPor — já é o resultado da cascata completa
      // (X1+X2 exclusivo quando configurado, senão X1 ou Classe), não só a
      // regra da própria dimensão sendo exibida. Concorda com a Auditoria.
      const erro = qtd > 0 && !!bucket.erro[s];
      if(erro) temErro = true;
      const cls = erro ? 'md-cel-erro' : (s===MD_SIGLA_VENDAVEL ? 'md-col-wn' : (s===MD_SIGLA_BLOQUEIO ? 'md-col-86' : ''));
      const titulo = erro ? ` title="${irEsc('Restrição '+mdCodRestricao(s)+' ('+s+') não permitida em '+v+' pela regra configurada (X1+X2, X1 ou Classe) — veja Configurações')}"` : '';
      return `<td class="${cls}"${titulo}>${qtd ? irFmtInt(qtd) : ''}</td>`;
    }).join('');
    if(temErro) comErro++;
    const total = totalDe(v);
    totalGeral += total;
    const marcado = mdValorMarcado(chave, v);
    return `<tr>
      <td class="md-piv-check"><input type="checkbox" ${marcado?'checked':''} onchange="mdToggleValor('${chave}','${irEsc(v)}')"></td>
      <td class="md-left mono">${irEsc(v)}</td>${cels}<td class="md-piv-total">${irFmtInt(total)}</td>
    </tr>`;
  }).join('');

  const rodape = `<tr class="md-piv-pai">
    <td></td>
    <td class="md-left">Total Geral</td>
    ${restricoes.map(s=>{
      const cls = s===MD_SIGLA_VENDAVEL ? 'md-col-wn' : (s===MD_SIGLA_BLOQUEIO ? 'md-col-86' : '');
      return `<td class="${cls}">${irFmtInt(totalPorRestricao[s])}</td>`;
    }).join('')}
    <td class="md-piv-total">${irFmtInt(totalGeral)}</td>
  </tr>`;

  const html = `<div class="md-piv-wrap">
    <table class="md-piv">
      <thead>
        <tr>
          <th class="md-piv-check"><input type="checkbox" ${todosMarcados?'checked':''} onchange="mdToggleCabecalhoSelecao('${chave}', this.checked)" title="Marcar/desmarcar todas as linhas"></th>
          <th class="md-left md-th-ord" onclick="mdOrdenarMatriz('${chave}','valor')"
              title="Ordenar pela descrição de ${irEsc(dim.titulo)}">${irEsc(dim.titulo)}${mdSetaOrdem(chave, 'valor')}</th>
          ${headerCols}
          <th class="md-piv-total md-th-ord" onclick="mdOrdenarMatriz('${chave}','total')"
              title="${irEsc(filtrando ? 'Soma de TODAS as restrições, inclusive as escondidas pelo filtro — clique para ordenar' : 'Ordenar pelo total')}">${filtrando ? 'Total (todas)' : 'Total Geral'}${mdSetaOrdem(chave, 'total')}</th>
        </tr>
        <tr class="md-filtro-linha">
          <td></td><td>${filtroColHtml}</td>${filtroColsVazias}<td></td>
        </tr>
      </thead>
      <tbody>${linhas}${rodape}</tbody>
    </table>
  </div>`;
  return { html, comErro };
}

function mdRenderAjustes(){
  if(!mdTemDados()){
    return irEmptyState('Sem bases importadas', 'Importe a ZBIQ0051 e a QRY0390 para montar o plano de ajuste.', "irSwitchTab('importacao')", 'Ir para a importação');
  }
  const chip = (ativo, onclick, texto)=>`<button class="chip ${ativo?'active':''}" onclick="${onclick}">${irEsc(texto)}</button>`;

  // Uma tabela só, não três: Classe e X1 sozinhos viraram tabelas de
  // CONFIGURAÇÃO (onde cada regra é editada), não de leitura — repetir a
  // mesma matriz três vezes aqui só pra mostrar a mesma peça de estoque sob
  // três recortes diferentes não ajudava a achar erro nenhum, e nenhuma das
  // três mostrava vermelho de verdade antes: cada uma só validava a própria
  // regra, isolada. Com a cascata completa entrando no cálculo de erro
  // (mdMatrizPor), o vermelho/verde já é o mesmo não importa qual dimensão
  // está sendo exibida como linha — por isso dá pra trocar livremente pelo
  // seletor, sem perder a precisão de nenhuma delas. X1 é o padrão (a
  // dimensão física que a operação usa no dia a dia); X1+X2 soma detalhe de
  // sub-endereço quando precisar, Classe agrupa por categoria do item.
  const dimMatrizAtual = MD_DIM_POR_CHAVE[MD.ajusteMatrizDim] || MD_DIM_POR_CHAVE.x1;
  const matriz = mdRenderMatrizPor(dimMatrizAtual.chave);
  // Ordem do seletor é a de uso no dia a dia (X1 primeiro), não a ordem de
  // prioridade da cascata (MD_DIMENSOES, mais específica primeiro) — são
  // propósitos diferentes.
  const seletorDim = `<select class="md-select" onchange="mdSetAjusteMatrizDim(this.value)">
    ${['x1','x1x2','clal'].map(chave=>{
      const d = MD_DIM_POR_CHAVE[chave];
      return `<option value="${chave}" ${chave===dimMatrizAtual.chave?'selected':''}>${irEsc(d.titulo)}</option>`;
    }).join('')}
  </select>`;
  const blocosMatriz = `<div class="md-head" style="margin-top:18px;"><h3>Restrição por ${irEsc(dimMatrizAtual.titulo)}</h3>${seletorDim}</div>${matriz.html}`;

  return `<div class="panel">
    <div class="md-head">
      <h3>Ajustes de Restrição</h3>
      <button class="btn btn-primary" onclick="mdExportarAjusteClasses()">Baixar relatório de ajuste</button>
    </div>
    ${mdKpisCorrecao(mdResumoCorrecao())}
    ${mdAvisoSemRegra()}
    <div class="md-filtros">
      ${mdRenderFiltroRestricoes()}
      <div class="md-chips">
        ${chip(MD.base==='qtde', "mdSetBase('qtde')", 'Estoque total')}
        ${chip(MD.base==='qtdeDisp', "mdSetBase('qtdeDisp')", 'Só disponível')}
      </div>
    </div>
    ${blocosMatriz}
  </div>`;
}

/* Descasados: respeita a busca, o base (total/disponível) e o filtro
   Equalizado da tela — exporta só o que está sendo mostrado ali. Duas abas,
   pelo sentido do movimento: bloquear (0 → 86) e liberar (86 → 0) nunca se
   misturam na digitação do coletor, então não fazia sentido numa lista só. */
function mdExportarAjustePivot(){
  // BUG real corrigido: essa função recalcula o plano direto (não reusa
  // mdPlano()/MD._plano) e esquecia o 4º argumento — "Não alterar" nunca
  // chegava a valer na planilha de verdade, só no cache interno que nada
  // mais lia. Mesma assinatura de mdPlano(), ver mdAlocarPorEndereco
  // (rules.js) pra como os dois argumentos finais são usados.
  const plano = mdPlanoAjuste(mdPaisFiltrados(), MD.base, mdRestricaoPermitida, mdEnderecoDoca);
  mdGerarXlsxAjuste([
    {titulo:'Bloquear (0 para 86)', linhas: plano.filter(l=>l.sentido==='bloquear')},
    {titulo:'Liberar (86 para 0)', linhas: plano.filter(l=>l.sentido==='liberar')}
  ]);
}
/* Ajustes de Restrição: corrige as células fora da regra (não é o plano de
   pareamento da aba Descasados — ver mdPlanoCorrecaoRestricao), respeitando
   classe e X1/X2 marcados nas duas matrizes. Separado por destino pelo mesmo
   motivo do pivô: quase tudo vai pra 0 (WN), mas a rara linha com um destino
   diferente (só uma restrição cadastrada, sem WN) não deve se misturar. */
function mdExportarAjusteClasses(){
  // `ambiguo` fica de fora do export de propósito: o coletor precisa de um
  // destino só, e essa linha tem 2+ opções sem como escolher sozinha (ver
  // mdPlanoCorrecaoRestricao) — aparece na Auditoria pra decisão manual, não
  // na planilha que vai ser digitada.
  const plano = mdPlanoCorrecaoRestricao().filter(l=>
    !l.ambiguo && MD_DIMENSOES.every(dim=>mdValorMarcado(dim.chave, dim.valor(l)))
  );
  mdGerarXlsxAjuste([
    {titulo:'Para 0 (WN)', linhas: plano.filter(l=>l.para===MD_SIGLA_VENDAVEL)},
    {titulo:'Para outras restrições', linhas: plano.filter(l=>l.para!==MD_SIGLA_VENDAVEL)}
  ]);
}

/* O que vai pro coletor (local, EAN, restrição de/para, quantidade, endereço)
   mais a Descrição do item — essa sozinha não se digita em lugar nenhum, mas
   quem está com a planilha impressa/exportada na mão precisa reconhecer a
   peça sem voltar pra tela. O resto (pai, saldo, preço...) é conferência que
   já está na tela — não precisa duplicar na planilha.

   .xlsx de verdade (não CSV): é o único jeito de ter mais de uma aba e de
   marcar Local como NÚMERO com formato "sem decimal" ao mesmo tempo — um CSV
   não carrega esse tipo de informação por célula. CSV também foi o que
   obrigava forçar texto com aspa simples na frente pra fugir da notação
   científica do Excel (5E+09, 7,89862E+12), e a aspa acabava colando junto
   quando alguém copiava o valor pro coletor, que não entende e barra com
   "FORMATO INVÁLIDO". Número de verdade, com formato de inteiro, resolve as
   duas coisas de uma vez: sem notação científica e sem símbolo estranho.

   EAN é a exceção: fica como TEXTO, não número. Um EAN de 12 dígitos some com
   o zero à esquerda se virar célula numérica (normalizarEan no worker.js já
   repõe o zero no dado, mas de nada adianta se a célula de saída volta a
   descartar — número não guarda zero à esquerda). Célula de texto num .xlsx de
   verdade não sofre o problema de notação científica do CSV, então não precisa
   da aspa/apelo de número aqui.

   xlsx-js-style (carregada só no index.html, não no worker) em vez da xlsx
   comum: a versão livre do SheetJS não grava estilo nenhum no arquivo — cor
   de cabeçalho, zebra etc. saem sempre em branco. */
function mdGerarXlsxAjuste(blocos, prefixoArquivo){
  const COR_LARANJA = 'FE5000', COR_AZUL = '001A72', COR_BRANCO = 'FFFFFF', COR_ZEBRA = 'FFF4EE';
  // Item pai (o código do múltiplo, não do componente) e Descrição entram só
  // como referência/conferência — não são campos que se colam no coletor,
  // por isso ficam no fim, fora da sequência Local/EAN/Orig/Dest/Qtde/
  // Endereço/Obs que é exatamente a ordem de digitação na tela (ver
  // mdPlanoAjuste/mdPlanoCorrecaoRestricao).
  // Descrição é pra quem está lendo a planilha impressa/exportada identificar
  // a peça sem precisar voltar pra tela — nome inteiro pode ser comprido (é a
  // mesma truncagem do pivô de Descasados: primeira palavra … última
  // palavra) pra não estourar a largura da coluna.
  const cab = ['Local (coletor)','EAN','Orig','Dest','Qtde','Endereço','Obs','Item pai','Descrição'];
  const colNumerica = new Set([0,2,3,4]); // Local/Orig/Dest/Qtde — o resto é texto (EAN, ver acima, inclusive)

  function construirAba(linhas){
    const dados = linhas.map(l=>[
      Number(l.localColetor) || 0, String(l.ean || ''), Number(l.codDe) || 0,
      Number(l.codPara) || 0, Math.round(l.quantidade) || 0, l.endereco || '',
      mdAvisosLinha(l).join(' · '), String(l.pai || ''), mdTruncarNome(l.nome)
    ]);
    const ws = XLSX.utils.aoa_to_sheet([cab, ...dados]);
    cab.forEach((_, c)=>{
      const cel = ws[XLSX.utils.encode_cell({r:0, c})];
      if(cel) cel.s = {
        fill: {fgColor:{rgb:COR_LARANJA}},
        font: {bold:true, color:{rgb:COR_BRANCO}},
        alignment: {horizontal:'center', vertical:'center'},
        border: {bottom:{style:'thin', color:{rgb:COR_AZUL}}}
      };
    });
    dados.forEach((_, ri)=>{
      const zebra = ri % 2 === 1;
      for(let c=0; c<cab.length; c++){
        const cel = ws[XLSX.utils.encode_cell({r:ri+1, c})];
        if(!cel) continue;
        cel.s = {alignment:{vertical:'center'}, ...(zebra ? {fill:{fgColor:{rgb:COR_ZEBRA}}} : {})};
        if(colNumerica.has(c)) cel.z = '0';
      }
    });
    ws['!cols'] = [{wch:14},{wch:16},{wch:7},{wch:7},{wch:8},{wch:28},{wch:34},{wch:12},{wch:26}];
    return ws;
  }

  // Linha com algum aviso (quebrado ou em inventário) trava a execução em
  // massa ou precisa de confirmação antes — fica por último na aba pra fazer
  // as diretas primeiro, sem interrupção, e deixar as que pedem atenção pro
  // final. Dentro de cada grupo, item com menos saldo total é o que corre
  // mais risco de cancelamento se for romaneado sem ter peça pra atender o
  // pedido — sai primeiro, pra ser resolvido antes. Critério por item
  // (WN+86+outras), não pela quantidade da própria linha: duas linhas do
  // mesmo item comprado ficam juntas, ordenadas pelo item, não espalhadas
  // pela tabela.
  const temAviso = l => (l.quebrado || l.emInventario || l.parcial) ? 1 : 0;
  const comLinhas = blocos
    .map(b=>({...b, linhas: b.linhas.slice().sort((a,c)=>
      temAviso(a) - temAviso(c) || (a.totalComponente ?? 0) - (c.totalComponente ?? 0))}))
    .filter(b=>b.linhas.length);
  if(!comLinhas.length){ irShowToast('Não há ajuste para exportar.'); return; }
  const wb = XLSX.utils.book_new();
  for(const bloco of comLinhas) XLSX.utils.book_append_sheet(wb, construirAba(bloco.linhas), bloco.titulo);

  const hoje = new Date().toISOString().slice(0,10);
  XLSX.writeFile(wb, `${prefixoArquivo || 'ajuste-restricao-multiplos'}-${hoje}.xlsx`);
  const total = comLinhas.reduce((a,b)=>a+b.linhas.length, 0);
  irShowToast(irFmtInt(total)+' linhas exportadas.');
}

/* ============================================================
   TELA — AUDITORIA DE RESTRIÇÃO
   ============================================================
   Mesmo cálculo de Ajustes de Restrição (mdPlanoCorrecaoRestricao, já olhando
   pra toda peça do CD) — só muda a apresentação: ali é pivô por Classe/X1 com
   checkbox de seleção, aqui é lista linha a linha (item+endereço), mais fácil
   de buscar e conferir um caso específico sem abrir a matriz inteira. */
const MD_LIMITE_AUDITORIA = 300;
function mdRenderAuditoria(){
  if(!mdTemDados()){
    return irEmptyState('Sem bases importadas', 'Importe a ZBIQ0051 e a QRY0390 para auditar a restrição de todos os itens.', "irSwitchTab('importacao')", 'Ir para a importação');
  }
  let plano = mdPlanoCorrecaoRestricao();
  // Um filtro por coluna (Item/Descrição/Local/Classe/X1), todos precisam bater
  // ao mesmo tempo — é assim que se estreita rápido numa tabela de milhares de
  // linhas: filtra a classe, depois refina pelo X1, sem perder o que já achou.
  const filtros = MD.filtrosAuditoria;
  for(const campo in filtros){
    const termo = (filtros[campo] || '').trim().toLowerCase();
    if(!termo) continue;
    plano = plano.filter(l => (l[campo] || '').toLowerCase().includes(termo));
  }
  // Linha com aviso (quebrado ou em inventário) fica por último, igual na
  // planilha exportada, pra fazer as diretas primeiro e deixar as que pedem
  // atenção pro final.
  plano.sort((a,b)=>((a.quebrado||a.emInventario)?1:0) - ((b.quebrado||b.emInventario)?1:0) || b.valor - a.valor);

  const resumo = mdResumoCorrecao();

  const linhas = plano.slice(0, MD_LIMITE_AUDITORIA).map(l=>`<tr>
    <td class="md-left mono">${irEsc(l.componente)}</td>
    <td class="md-left">${irEsc(l.nome)}</td>
    <td class="md-left mono">${irEsc(l.local)}</td>
    <td class="md-left mono">${irEsc(l.clal)}</td>
    <td class="md-left mono">${irEsc(l.x1)}</td>
    <td class="md-left mono">${irEsc(l.x2)}</td>
    <td class="md-cel-erro">${irEsc(mdCodRestricao(l.de)+' '+l.de)}</td>
    <td class="${l.ambiguo ? '' : 'md-col-wn'}">${l.ambiguo
      ? `<span title="2+ restrições permitidas pra esse valor, nenhuma única certa — ajuste a regra em Configurações pra sobrar só uma, ou decida à mão">Revisar (${irEsc(l.opcoes)})</span>`
      : irEsc(mdCodRestricao(l.para)+' '+l.para)}</td>
    <td>${irFmtInt(l.quantidade)}</td>
    <td class="num-money">${irFmtMoney(l.valor)}</td>
    <td class="md-left">${[
      l.quebrado ? `<span class="md-badge-aviso" title="2+ estoques no mesmo item/local/restrição — não dá pra fazer em massa, use Alt.Restrição Estoque (Shift+F6)">Shift+F6 (${l.estoquesReais || 2} estoques)</span>` : '',
      l.emInventario ? `<span class="md-badge-aviso" title="Local em inventário na última importação da QRY0390 — pode já ter terminado, confirme no coletor antes de corrigir">Em inventário</span>` : ''
    ].filter(Boolean).join(' ')}</td>
  </tr>`).join('');

  return `<div class="panel">
    <div class="md-head">
      <h3>Auditoria de Restrição</h3>
      <button class="btn btn-primary" onclick="mdExportarAuditoria()">Baixar relatório</button>
    </div>
    <p class="field-hint" style="margin-bottom:12px;">
      Toda peça do CD com restrição fora da regra configurada em Configurações — mesmo cálculo de Ajustes de Restrição, em lista por item e endereço.
    </p>
    ${mdKpisCorrecao(resumo)}
    ${mdAvisoSemRegra()}
    ${!plano.length && !mdFiltroAuditoriaAtivo() ? '<p class="field-hint">Nenhuma restrição fora da regra encontrada.</p>' : `
    <div class="md-piv-wrap">
      <table class="md-piv">
        <thead>
          <tr>
            <th class="md-left">Item</th><th class="md-left">Descrição</th><th class="md-left">Local</th>
            <th class="md-left">Classe</th><th class="md-left">X1</th><th class="md-left">X2</th>
            <th>Restrição atual</th><th>Sugestão</th><th>Quantidade</th><th>Valor</th><th class="md-left">Obs</th>
          </tr>
          <tr class="md-filtro-linha">
            ${mdFiltroColunaHtml('componente')}${mdFiltroColunaHtml('nome')}${mdFiltroColunaHtml('local')}
            ${mdFiltroColunaHtml('clal')}${mdFiltroColunaHtml('x1')}${mdFiltroColunaHtml('x2')}
            <td>${mdFiltroRestricaoAtualHtml()}</td><td></td><td></td><td></td><td></td>
          </tr>
        </thead>
        <tbody>${linhas}</tbody>
      </table>
    </div>
    ${!plano.length ? '<p class="field-hint" style="margin-top:8px;">Nenhuma linha bate com os filtros.</p>' : ''}
    ${plano.length > MD_LIMITE_AUDITORIA ? `<p class="field-hint" style="margin-top:8px;">Mostrando as ${irFmtInt(MD_LIMITE_AUDITORIA)} maiores por valor, de ${irFmtInt(plano.length)} linhas. Baixe o relatório pra ver tudo.</p>` : ''}
    `}
  </div>`;
}
function mdFiltroAuditoriaAtivo(){
  return Object.values(MD.filtrosAuditoria).some(v=>(v||'').trim());
}
/* Input de filtro embaixo do título da coluna, sem rótulo dentro da célula —
   a coluna já diz o que é, o campo só precisa existir ali pra filtrar. */
function mdFiltroColunaHtml(campo){
  return `<td><input type="text" class="md-col-filtro" data-campo="${campo}" value="${irEsc(MD.filtrosAuditoria[campo])}" oninput="mdFiltrarAuditoria('${campo}', this.value)"></td>`;
}
/* Lista suspensa em vez de texto livre pra "Restrição atual" — o que se
   filtra é sempre um dos códigos cadastrados (MD_RESTRICOES), nunca um texto
   solto; dropdown pelo NÚMERO evita digitar a sigla errada ou não lembrar
   qual código é qual. Ordenada pelo código, igual a legenda. */
function mdFiltroRestricaoAtualHtml(){
  const opcoes = MD_RESTRICOES.map(r=>
    `<option value="${r.sigla}" ${MD.filtrosAuditoria.de===r.sigla?'selected':''}>${irEsc(r.cod+' — '+r.sigla+' — '+r.nome)}</option>`
  ).join('');
  return `<select class="md-select md-col-filtro" data-campo="de" onchange="mdFiltrarAuditoria('de', this.value)">
    <option value="" ${MD.filtrosAuditoria.de?'':'selected'}>Todas</option>
    ${opcoes}
  </select>`;
}
function mdFiltrarAuditoria(campo, v){
  MD.filtrosAuditoria[campo] = v;
  clearTimeout(window.__mdFiltroAuditoriaTimer);
  window.__mdFiltroAuditoriaTimer = setTimeout(()=>{
    irRenderView();
    mdFocarFim(document.querySelector(`.md-col-filtro[data-campo="${campo}"]`));
  }, 220);
}
function mdExportarAuditoria(){
  // `ambiguo` fica de fora, mesmo motivo do export de Ajustes: sem destino
  // único não dá pra montar uma linha de coletor.
  const plano = mdPlanoCorrecaoRestricao().filter(l=>!l.ambiguo);
  mdGerarXlsxAjuste([
    {titulo:'Para 0 (WN)', linhas: plano.filter(l=>l.para===MD_SIGLA_VENDAVEL)},
    {titulo:'Para outras restrições', linhas: plano.filter(l=>l.para!==MD_SIGLA_VENDAVEL)}
  ], 'auditoria-restricao');
}

/* ============================================================
   TELA — IMPORTAÇÃO
   ============================================================ */
const MD_BASES = [
  {id:'051', icone:'🧩', titulo:'ZBIQ0051', sub:'Estrutura do múltiplo', botao:'Processar estrutura',
   obrigatoria:true, msg:'process051', buf:'buf051'},
  {id:'390', icone:'📦', titulo:'QRY0390', sub:'Saldo por endereço', botao:'Processar saldo',
   obrigatoria:true, msg:'process390', buf:'buf390'},
  {id:'278', icone:'💰', titulo:'SIGEQ278', sub:'Preço de custo (opcional)', botao:'Processar preços',
   obrigatoria:false, msg:'process278', buf:'buf278'},
  {id:'0160', icone:'🔢', titulo:'QRY0160', sub:'Estoque por restrição (opcional, 1x/dia)', botao:'Processar estoques',
   obrigatoria:false, msg:'process0160', buf:'buf0160'}
];
function mdArquivo(id){ return id==='051' ? MD.f051 : id==='390' ? MD.f390 : id==='278' ? MD.f278 : MD.f0160; }
function mdSetArquivo(id, f){
  if(id==='051') MD.f051 = f; else if(id==='390') MD.f390 = f; else if(id==='278') MD.f278 = f; else MD.f0160 = f;
  irRenderView();
}
function mdOnFile(id, f){ if(f) mdSetArquivo(id, f); }
function mdOnDrop(id, e){ e.preventDefault(); const f = e.dataTransfer.files[0]; if(f) mdSetArquivo(id, f); }
function mdRemoveFile(id){ mdSetArquivo(id, null); }

function mdNovoWorker(){ return new Worker('js/worker.js?v=' + MD_APP_VERSION); }
function mdAtualizarProgresso(id){
  const st = document.getElementById('md-'+id+'-stage'), fi = document.getElementById('md-'+id+'-fill');
  const p = MD.progresso[id];
  if(st && fi){ st.textContent = p.stage; fi.style.width = p.pct+'%'; }
}
function mdProcessar(id){
  if(window.LDM_SOMENTE_LEITURA){ irShowToast('Seu acesso é só de visualização.', true); return; }
  const base = MD_BASES.find(b=>b.id===id);
  const arq = mdArquivo(id);
  if(MD.proc[id] || !arq) return;
  MD.proc[id] = true;
  MD.progresso[id] = {stage:'Lendo arquivo...', pct:0};
  irRenderView();
  arq.arrayBuffer().then(buf=>{
    const worker = mdNovoWorker();
    worker.onmessage = async ev=>{
      const msg = ev.data;
      if(msg.type === 'progress'){
        MD.progresso[id] = {stage:msg.stage, pct:msg.pct};
        mdAtualizarProgresso(id);
        return;
      }
      if(msg.type === 'erro'){
        MD.proc[id] = false; worker.terminate();
        irShowToast(base.titulo+': '+msg.message, true);
        irRenderView();
        return;
      }
      MD.proc[id] = false; worker.terminate();
      mdSetArquivo(id, null);
      try { await mdNuvemEnviarBase(id); }
      catch(e){ console.error(e); irShowToast('Importou aqui, mas não consegui enviar pra nuvem: '+((e && e.message) || e), true); }
      await mdRecarregar();
      if(msg.type === 'done051'){
        irShowToast(irFmtInt(msg.pais)+' múltiplos e '+irFmtInt(msg.componentes)+' componentes na estrutura.'
          +(msg.compartilhados ? ' · '+irFmtInt(msg.compartilhados)+' componentes usados em mais de um múltiplo' : ''));
      } else if(msg.type === 'done390'){
        irShowToast(irFmtInt(msg.itens)+' itens com saldo no CD'+(msg.semSaldo ? ' · '+irFmtInt(msg.semSaldo)+' componentes de múltiplo sem saldo' : '')
          +(msg.localEmInventario ? ' · '+irFmtInt(msg.localEmInventario)+' endereços em inventário' : '')+'.');
      } else if(msg.type === 'done278'){
        irShowToast(irFmtInt(msg.pais)+' pais de múltiplo com preço.');
      } else if(msg.type === 'done0160'){
        irShowToast(irFmtInt(msg.combinacoes)+' combinações item/local/restrição'+(msg.quebrados ? ' · '+irFmtInt(msg.quebrados)+' com 2+ estoques' : '')+'.');
      }
      irRenderView();
    };
    worker.onerror = ()=>{
      worker.terminate(); MD.proc[id] = false;
      irShowToast('Falha ao processar a '+base.titulo+'.', true);
      irRenderView();
    };
    const payload = {type: base.msg};
    payload[base.buf] = buf;
    worker.postMessage(payload, [buf]);
  }).catch(err=>{
    MD.proc[id] = false;
    irShowToast('Erro ao ler a '+base.titulo+': '+err.message, true);
    irRenderView();
  });
}

function mdEstadoBase(id){
  if(id==='051'){
    const m = MD.estruturaMeta;
    if(!m) return 'nunca importada';
    return irFmtInt(m.pais)+' múltiplos · '+irFmtInt(m.componentes)+' componentes · '+irFmtDate(m.importadoEm)
      +(m.compartilhados ? ' · '+irFmtInt(m.compartilhados)+' componentes em mais de um múltiplo' : '');
  }
  if(id==='390'){
    const m = MD.saldoMeta;
    if(!m) return 'nunca importada';
    const partes = [irFmtInt(m.itens)+' itens com saldo no CD'];
    if(m.semSaldo) partes.push(irFmtInt(m.semSaldo)+' componentes de múltiplo sem saldo');
    if(m.localEmInventario) partes.push(irFmtInt(m.localEmInventario)+' endereços em inventário');
    if(m.atualizadoEm) partes.push('estoque de '+irFmtDate(m.atualizadoEm));
    partes.push('lida '+irFmtDataHora(m.importadoEm));
    return partes.join(' · ');
  }
  if(id==='278'){
    const m = MD.precoMeta;
    return m ? irFmtInt(m.pais)+' pais com preço · '+irFmtDate(m.importadoEm) : 'nunca importada';
  }
  const m = MD.estoquesMeta;
  if(!m) return 'nunca importada';
  return irFmtInt(m.combinacoes)+' combinações item/local/restrição'
    +(m.quebrados ? ' · '+irFmtInt(m.quebrados)+' com 2+ estoques' : '')+' · lida '+irFmtDataHora(m.importadoEm);
}

/* Restrição no estoque real que não está na legenda (MD_RESTRICOES) — sem
   isso ela fica muda (sem nome, sem entrar nas regras de Configurações) e
   ninguém percebe. Varre TODO saldo (já é o CD inteiro, não só componente de
   múltiplo) em vez de confiar só na legenda cadastrada à mão. */
function mdRestricoesDesconhecidas(){
  const conhecidas = new Set(MD_RESTRICOES.map(r=>r.sigla));
  const porSigla = new Map();
  for(const s of (MD.saldos||[])){
    for(const loc of (s.locais||[])){
      if(!loc.restricao || conhecidas.has(loc.restricao)) continue;
      const atual = porSigla.get(loc.restricao) || {sigla: loc.restricao, enderecos: 0, qtde: 0};
      atual.enderecos++;
      atual.qtde += loc.qtde || 0;
      porSigla.set(loc.restricao, atual);
    }
  }
  return Array.from(porSigla.values()).sort((a,b)=>b.qtde - a.qtde);
}
function mdAvisoRestricoesDesconhecidas(){
  const desconhecidas = mdRestricoesDesconhecidas();
  if(!desconhecidas.length) return '';
  const itens = desconhecidas.map(d=>
    `<strong>${irEsc(d.sigla)}</strong> (${irFmtInt(d.enderecos)} endereço${d.enderecos===1?'':'s'}, ${irFmtInt(d.qtde)} peças)`
  ).join(', ');
  return `<div class="panel md-aviso">
    Restrição não cadastrada na legenda: ${itens}. Sem cadastrar, ela fica sem nome
    e não entra nas regras de Configurações. Avise o código e o significado pra eu adicionar.
  </div>`;
}

function mdRenderImportacao(){
  const temEstrutura = !!(MD.estrutura && MD.estrutura.length);
  const cartao = b=>{
    const arq = mdArquivo(b.id), rodando = MD.proc[b.id], prog = MD.progresso[b.id];
    const inputId = 'md-file-'+b.id;
    return `<div class="av-card ${arq?'has-file':''}" ondrop="mdOnDrop('${b.id}', event)" ondragover="event.preventDefault()">
      <div class="av-top">
        <span class="av-icone">${b.icone}</span>
        <div class="av-nome"><strong>${irEsc(b.titulo)}</strong><span>${irEsc(b.sub)}</span></div>
      </div>
      <div class="av-estado">${irEsc(mdEstadoBase(b.id))}</div>
      <input type="file" id="${inputId}" accept=".xlsx,.xls" style="display:none" onchange="mdOnFile('${b.id}', this.files[0])">
      ${rodando ? `
        <div class="progress-wrap av-prog">
          <div class="progress-stage" id="md-${b.id}-stage">${irEsc(prog.stage)}</div>
          <div class="progress-track"><div class="progress-fill orange" id="md-${b.id}-fill" style="width:${prog.pct}%"></div></div>
        </div>`
      : arq ? `
        <div class="av-arquivo mono">${irEsc(arq.name)}</div>
        <div class="av-acoes">
          <button class="btn btn-primary" onclick="mdProcessar('${b.id}')">${irEsc(b.botao)}</button>
          <button class="btn-link" onclick="mdRemoveFile('${b.id}')">Remover</button>
        </div>`
      : `<div class="av-acoes"><button class="btn btn-secondary" onclick="document.getElementById('${inputId}').click()">Selecionar</button></div>`}
      ${b.id!=='051' && b.id!=='0160' && !temEstrutura ? `<p class="av-aviso">Importe a ZBIQ0051 antes: é ela que define quem é múltiplo.</p>` : ''}
    </div>`;
  };
  return `<div class="panel">
    <div class="ofe-head"><h3>Bases do módulo</h3></div>
    <p class="field-hint" style="margin-bottom:12px;">
      A ZBIQ0051 vem primeiro e define o universo de múltiplos: item que não está nela não entra no pareamento.
      A QRY0390 traz o saldo de todo item do CD — componente de múltiplo ou não — usado tanto em Descasados
      (só os componentes) quanto em Ajustes/Auditoria de Restrição (tudo).
      A SIGEQ278 é opcional e serve para valorar — hoje a 390 vem com VALOR_UNITARIO zerado nos componentes,
      e o preço do conjunto está no item pai, que não tem estoque próprio.
      A QRY0160 é opcional e confirma quando um item/local realmente tem 2+ estoques separados (a 390 soma a
      quantidade e esconde isso) — sem ela, o aviso "Shift+F6" usa um sinal mais fraco, que só pega às vezes.
    </p>
    <div class="av-grid">${MD_BASES.map(cartao).join('')}</div>
  </div>
  ${mdAvisoRestricoesDesconhecidas()}`;
}

/* ============================================================
   TELA — CONFIGURAÇÕES
   ============================================================
   Regra por valor de classe/X1/X2: quais restrições podem existir ali. É a
   base da validação das matrizes em Ajustes de Restrição — sem marcar nada
   pra um valor, ele não é validado (não dá pra saber o que é errado sem
   regra). Persistido no banco do módulo (config), não se perde ao reimportar. */
function mdValoresConhecidos(chave){
  const dim = MD_DIM_POR_CHAVE[chave];
  const set = new Set();
  for(const s of (MD.saldos||[])) for(const loc of (s.locais||[])){ const v = dim.valor(loc); if(v && v!=='—') set.add(v); }
  for(const v in (MD.regras[chave]||{})) set.add(v);
  return Array.from(set).sort();
}
/* Só mexe no RASCUNHO (MD.regrasRascunho) — não salva, não invalida cache, não
   afeta pareamento nem Ajustes/Auditoria. Só "Salvar Configuração" (abaixo)
   promove o rascunho pra valer de verdade; clicar errado no meio de uma
   conferência não muda resultado nenhum sozinho. */
function mdSetRegra(chave, valor, sigla, permitido){
  if(!MD.regrasRascunho[chave]) MD.regrasRascunho[chave] = {};
  const atual = new Set(MD.regrasRascunho[chave][valor] || []);
  if(permitido) atual.add(sigla); else atual.delete(sigla);
  MD.regrasRascunho[chave][valor] = Array.from(atual);
  irRenderView();
  // irRenderView troca o innerHTML da tabela inteira e derruba o foco — sem
  // devolver pro mesmo checkbox, marcar várias casas em sequência com teclado
  // (seta + espaço) perderia a posição a cada tecla.
  for(const cb of document.querySelectorAll('input[type="checkbox"][data-chave]')){
    if(cb.dataset.chave === chave && cb.dataset.valor === valor && cb.dataset.sigla === sigla){ cb.focus(); break; }
  }
}
/* Mesmo esquema de rascunho do mdSetRegra, só que pro checkbox único de
   "Não alterar" (coluna extra nas tabelas de X1 e X1+X2, ver
   mdRenderConfiguracoes). `chave` escolhe qual das duas (docaX1/docaX1x2). */
function mdSetDoca(chave, valor, marcado){
  const campo = chave === 'x1x2' ? 'docaX1x2Rascunho' : 'docaX1Rascunho';
  MD[campo][valor] = marcado;
  irRenderView();
  for(const cb of document.querySelectorAll(`input[type="checkbox"][data-doca-dim="${chave}"]`)){
    if(cb.dataset.valor === valor){ cb.focus(); break; }
  }
}
/* Navegação por seta na matriz de Configurações — marcar casa a casa com o
   mouse é lento numa tabela com dezenas de X1/X2. Espaço já marca/desmarca
   sozinho (comportamento nativo do checkbox); só falta mover o foco. */
function mdConfigNav(e, el){
  const tecla = e.key;
  if(!['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(tecla)) return;
  e.preventDefault();
  const td = el.closest('td');
  const tr = td.closest('tr');
  if(tecla === 'ArrowLeft' || tecla === 'ArrowRight'){
    const dir = tecla === 'ArrowRight' ? 1 : -1;
    let alvo = td;
    do { alvo = dir > 0 ? alvo.nextElementSibling : alvo.previousElementSibling; }
    while(alvo && !alvo.querySelector('input[type="checkbox"]'));
    if(alvo) alvo.querySelector('input[type="checkbox"]').focus();
    return;
  }
  const colIdx = Array.from(tr.children).indexOf(td);
  const alvoTr = tecla === 'ArrowDown' ? tr.nextElementSibling : tr.previousElementSibling;
  const alvoTd = alvoTr && alvoTr.children[colIdx];
  const cb = alvoTd && alvoTd.querySelector('input[type="checkbox"]');
  if(cb) cb.focus();
}
function mdRascunhoAlterado(){
  return JSON.stringify(MD.regrasRascunho) !== JSON.stringify(MD.regras)
    || JSON.stringify(MD.docaX1Rascunho) !== JSON.stringify(MD.docaX1)
    || JSON.stringify(MD.docaX1x2Rascunho) !== JSON.stringify(MD.docaX1x2);
}
function mdSalvarConfiguracao(){
  if(window.LDM_SOMENTE_LEITURA){ irShowToast('Seu acesso é só de visualização.', true); return; }
  MD_DIMENSOES.forEach(dim=>{
    MD.regras[dim.chave] = {...MD.regrasRascunho[dim.chave]};
    mdSetConfig(MD_CONFIG_KEY_POR_DIM[dim.chave], MD.regras[dim.chave]);
  });
  MD.docaX1 = {...MD.docaX1Rascunho};
  mdSetConfig(MD_CONFIG_KEY_DOCA_X1, MD.docaX1);
  MD.docaX1x2 = {...MD.docaX1x2Rascunho};
  mdSetConfig(MD_CONFIG_KEY_DOCA_X1X2, MD.docaX1x2);
  // Só agora o pareamento de Descasados e Ajustes/Auditoria de Restrição
  // passam a enxergar a mudança (ver mdPais/mdPlanoCorrecaoRestricao).
  mdInvalidarCache();
  irRenderView();
  irShowToast('Configuração salva.');
}
function mdDescartarRascunho(){
  MD.regrasRascunho = {};
  MD_DIMENSOES.forEach(dim=>{ MD.regrasRascunho[dim.chave] = {...MD.regras[dim.chave]}; });
  MD.docaX1Rascunho = {...MD.docaX1};
  MD.docaX1x2Rascunho = {...MD.docaX1x2};
  irRenderView();
  irShowToast('Alterações descartadas.');
}
/* 0 (WN) e 86 (AI) são as duas restrições que todo mundo mexe o tempo
   inteiro — ficam lado a lado, igual já é no pivô (MD_ORDEM_RESTRICOES),
   em vez do 86 isolado lá no fim da tabela depois de mais 13 colunas. */
const MD_RESTRICOES_CONFIG = MD_ORDEM_RESTRICOES.map(sigla=>MD_RESTRICOES.find(r=>r.sigla===sigla));
function mdRenderConfiguracoes(){
  const secoes = MD_DIMENSOES.map(dim=>{
    const termoDim = (MD.filtrosConfiguracoes[dim.chave] || '').trim().toLowerCase();
    let valores = mdValoresConhecidos(dim.chave);
    if(!valores.length) return '';
    if(termoDim) valores = valores.filter(v=>v.toLowerCase().includes(termoDim));
    // Coluna extra nas tabelas de X1 e X1+X2: "Não alterar" (DS, GAI, ou uma
    // combinação específica tipo "CAN PAR") — endereço onde a restrição nem
    // dá pra mudar no WMS. Flegado, o local nunca é sinalizado como errado
    // (Ajustes/Auditoria) nem vira sugestão de troca de restrição em lugar
    // nenhum (nem correção de restrição, nem bloqueio na aba Descasados) —
    // ver mdRegraViolada/mdEnderecoDoca. Não é mais uma restrição permitida/
    // proibida (por isso fica fora de MD_RESTRICOES_CONFIG), por isso tem
    // título e estilo próprios pra não parecer parte da mesma régua. Fica de
    // fora só da tabela de Classe — "não alterar" é sobre um ENDEREÇO físico,
    // não faz sentido pra uma classe inteira de locais.
    const temColunaDoca = dim.chave === 'x1' || dim.chave === 'x1x2';
    const docaRascunho = dim.chave === 'x1' ? MD.docaX1Rascunho : (dim.chave === 'x1x2' ? MD.docaX1x2Rascunho : null);
    const headerCols = MD_RESTRICOES_CONFIG.map(r=>
      `<th title="${irEsc(r.sigla+' — '+r.nome)}">${mdRotuloColunaHtml(r.sigla)}</th>`
    ).join('') + (temColunaDoca ? `<th class="md-col-doca" title="Endereço onde a restrição não dá pra alterar no WMS (ex.: DS, GAI — doca/expedição): nunca é sinalizado como errado nem vira sugestão de troca de restrição, em Ajustes/Auditoria ou na aba Descasados">Não alterar</th>` : '');
    const filtroCols = MD_RESTRICOES_CONFIG.map(()=>'<td></td>').join('') + (temColunaDoca ? '<td></td>' : '');
    const linhas = !valores.length
      ? `<tr><td class="md-left field-hint" colspan="${MD_RESTRICOES_CONFIG.length+1+(temColunaDoca?1:0)}">Nenhum valor bate com o filtro.</td></tr>`
      : valores.map(v=>{
      const regra = MD.regrasRascunho[dim.chave][v] || [];
      const cels = MD_RESTRICOES_CONFIG.map(r=>{
        const marcado = regra.includes(r.sigla);
        return `<td><input type="checkbox" ${marcado?'checked':''} data-chave="${irEsc(dim.chave)}" data-valor="${irEsc(v)}" data-sigla="${r.sigla}" onchange="mdSetRegra('${dim.chave}','${irEsc(v)}','${r.sigla}', this.checked)" onkeydown="mdConfigNav(event, this)"></td>`;
      }).join('') + (temColunaDoca
        ? `<td class="md-col-doca"><input type="checkbox" ${docaRascunho[v]?'checked':''} data-doca-dim="${dim.chave}" data-valor="${irEsc(v)}" onchange="mdSetDoca('${dim.chave}','${irEsc(v)}', this.checked)"></td>`
        : '');
      return `<tr><td class="md-left mono">${irEsc(v)}</td>${cels}</tr>`;
    }).join('');
    return `<div class="panel">
      <div class="md-head"><h3>Restrições permitidas por ${irEsc(dim.titulo)}</h3></div>
      <div class="md-piv-wrap">
        <table class="md-piv md-config-table">
          <thead>
            <tr><th class="md-left">${irEsc(dim.titulo)}</th>${headerCols}</tr>
            <tr class="md-filtro-linha">
              <td><input type="text" class="md-col-filtro" data-chave-filtro="${dim.chave}" value="${irEsc(MD.filtrosConfiguracoes[dim.chave])}" oninput="mdFiltrarConfiguracao('${dim.chave}', this.value)"></td>
              ${filtroCols}
            </tr>
          </thead>
          <tbody>${linhas}</tbody>
        </table>
      </div>
    </div>`;
  }).filter(Boolean).join('');

  if(!secoes){
    return irEmptyState('Sem valores ainda', 'Importe a QRY0390 para ver as classes de local (CLAL, X1, X2) dos componentes de múltiplo.', "irSwitchTab('importacao')", 'Ir para a importação');
  }
  return `<div style="position:sticky; top:0; z-index:5; margin-bottom:14px; text-align:right;">
    <button class="btn btn-primary" onclick="mdSalvarConfiguracao()">Salvar Configuração</button>
  </div>${secoes}`;
}
function mdFiltrarConfiguracao(chave, v){
  MD.filtrosConfiguracoes[chave] = v;
  clearTimeout(window.__mdFiltroConfigTimer);
  window.__mdFiltroConfigTimer = setTimeout(()=>{
    irRenderView();
    mdFocarFim(document.querySelector(`.md-col-filtro[data-chave-filtro="${chave}"]`));
  }, 220);
}
/* Configuração é só local (IndexedDB do navegador) — troca de pessoa, de
   navegador, ou cache limpo (ver conversa sobre apagar cache) perde tudo e
   obriga a remarcar do zero. Exportar/importar um arquivinho com as regras
   resolve isso sem precisar construir nada no servidor (não tem servidor). */
function mdExportarConfiguracao(){
  const dados = { versao: 1 };
  MD_DIMENSOES.forEach(dim=>{ dados[dim.chave] = MD.regras[dim.chave]; });
  dados.doca = MD.docaX1;
  dados.docaX1x2 = MD.docaX1x2;
  const payload = JSON.stringify(dados, null, 2);
  const blob = new Blob([payload], {type: 'application/json'});
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'configuracao-restricao-multiplos-' + new Date().toISOString().slice(0,10) + '.json';
  a.click();
  URL.revokeObjectURL(url);
  irShowToast('Configuração exportada.');
}
function mdImportarConfiguracao(file){
  if(!file) return;
  file.text().then(texto=>{
    let dados;
    try{ dados = JSON.parse(texto); }
    catch(e){ irShowToast('Arquivo inválido: não é um JSON de configuração.', true); return; }
    if(!dados || typeof dados !== 'object' || !MD_DIMENSOES.some(dim=>dados[dim.chave])){
      irShowToast('Arquivo inválido: não tem regras de nenhuma dimensão conhecida.', true);
      return;
    }
    // Cai no rascunho, igual uma marcação manual — só "Salvar Configuração"
    // promove pra valer de verdade (ver mdSetRegra/mdSalvarConfiguracao).
    // Arquivo exportado antes do X1+X2 existir não tem essa chave — cai em
    // {} (vazio), não falta a função nem quebra o import.
    MD.regrasRascunho = {};
    MD_DIMENSOES.forEach(dim=>{ MD.regrasRascunho[dim.chave] = dados[dim.chave] || {}; });
    // Arquivo exportado antes da coluna de doca (ou antes dela existir pra
    // X1+X2) não tem essas chaves — cai em {} (vazio), não falta a função
    // nem quebra o import.
    MD.docaX1Rascunho = dados.doca || {};
    MD.docaX1x2Rascunho = dados.docaX1x2 || {};
    irRenderView();
    irShowToast('Configuração importada — clique em "Salvar Configuração" pra valer.');
  }).catch(()=>irShowToast('Erro ao ler o arquivo.', true));
}

/* ============================================================
   SHELL
   ============================================================ */
const MD_TELAS = {
  descasados:['Múltiplos Descasados','Componente sem par no estoque: dimensão, onde está e quanto vale.'],
  ajustes:['Ajustes de Restrição','Toda peça do CD com restrição fora da regra, por Classe e X1.'],
  auditoria:['Auditoria de Restrição','A mesma correção de Ajustes de Restrição, em lista por item e endereço.'],
  configuracoes:['Configurações','Restrições permitidas por classe local — a régua do que está errado.'],
  importacao:['Importação','ZBIQ0051, QRY0390, SIGEQ278 e QRY0160 — as bases do módulo.']
};
let irUltimaTelaRenderizada = null;
/* Selo "Ult. Atualização" do topo: a importação mais recente entre as bases
   (os metas vêm junto da nuvem, então vale a data de quem importou). */
function mdAtualizaTopo(){
  const el = document.getElementById('topAtualizacao');
  if(!el || !window.LDM_ULT_ATUALIZACAO) return;
  let ult = 0;
  for(const m of [MD.saldoMeta, MD.estruturaMeta, MD.precoMeta, MD.estoquesMeta]){
    const t = m && m.importadoEm ? Date.parse(m.importadoEm) : NaN;
    if(!isNaN(t) && t > ult) ult = t;
  }
  LDM_ULT_ATUALIZACAO.set(el, ult || '');
}
function irRenderView(){
  const raiz = document.getElementById('viewRoot');
  if(!raiz) return;
  mdAtualizaTopo();
  // Expandir/recolher uma linha do pivô (ou qualquer outra ação que force um
  // re-render dentro da MESMA aba) troca o innerHTML inteiro — e sem isso a
  // rolagem interna da tabela (.md-piv-wrap tem overflow próprio) voltava pro
  // topo, jogando fora o lugar onde a pessoa tinha acabado de abrir algo. Numa
  // troca de aba os wraps são de outra tabela — não faz sentido herdar scroll.
  const mesmaTela = irUltimaTelaRenderizada === MD.tela;
  const scrolls = mesmaTela ? Array.from(raiz.querySelectorAll('.md-piv-wrap')).map(el=>el.scrollTop) : [];
  irUltimaTelaRenderizada = MD.tela;
  if(MD.initErro){
    raiz.innerHTML = irEmptyState('Não consegui abrir o banco do navegador', MD.initErro, null, null);
    return;
  }
  raiz.innerHTML = MD.tela==='importacao'    ? mdRenderImportacao()
                 : MD.tela==='ajustes'       ? mdRenderAjustes()
                 : MD.tela==='auditoria'     ? mdRenderAuditoria()
                 : MD.tela==='configuracoes' ? mdRenderConfiguracoes()
                 : mdRenderDescasados();
  if(mesmaTela) raiz.querySelectorAll('.md-piv-wrap').forEach((el, i)=>{ if(scrolls[i]) el.scrollTop = scrolls[i]; });
}
function irSwitchTab(tela){
  MD.tela = MD_TELAS[tela] ? tela : 'descasados';
  document.querySelectorAll('.nav-item[data-tab]').forEach(b=>b.classList.toggle('active', b.dataset.tab===MD.tela));
  const [titulo, sub] = MD_TELAS[MD.tela];
  const t = document.getElementById('tabTitle'), s = document.getElementById('tabSubtitle');
  if(t) t.textContent = titulo;
  if(s) s.textContent = sub;
  irCloseSidebarMobile();
  irRenderView();
}
async function mdRecarregar(){
  MD.estrutura = await mdGetEstrutura();
  MD.saldos = await mdGetSaldo();
  MD.precos = await mdGetPrecos();
  MD.estoques = await mdGetEstoques();
  MD.estruturaMeta = await mdGetEstruturaMeta();
  MD.saldoMeta = await mdGetSaldoMeta();
  MD.precoMeta = await mdGetPrecoMeta();
  MD.estoquesMeta = await mdGetEstoqueMeta();
  // Sem NADA salvo neste navegador (primeira vez, ou depois de limpar o
  // cache/IndexedDB), cai no padrão de fábrica (MD_REGRAS_PADRAO, rules.js) em
  // vez de começar zerado — uma vez que a pessoa salve algo aqui, o salvo
  // manda, mesmo que divirja do padrão depois. Dimensão sem padrão cadastrado
  // (ex.: X1+X2, mais nova que o MD_REGRAS_PADRAO atual) cai em {} — ninguém
  // marcou nada ainda, não valida nada até a pessoa configurar.
  MD.regras = {};
  for(const dim of MD_DIMENSOES){
    MD.regras[dim.chave] = (await mdGetConfig(MD_CONFIG_KEY_POR_DIM[dim.chave])) || MD_REGRAS_PADRAO[dim.chave] || {};
  }
  MD.regrasRascunho = {};
  MD_DIMENSOES.forEach(dim=>{ MD.regrasRascunho[dim.chave] = {...MD.regras[dim.chave]}; });
  // Sem padrão de fábrica pra doca (cada CD tem endereços de expedição
  // diferentes) — sem nada salvo ainda, começa vazio (nenhum valor marcado).
  MD.docaX1 = (await mdGetConfig(MD_CONFIG_KEY_DOCA_X1)) || {};
  MD.docaX1Rascunho = {...MD.docaX1};
  MD.docaX1x2 = (await mdGetConfig(MD_CONFIG_KEY_DOCA_X1X2)) || {};
  MD.docaX1x2Rascunho = {...MD.docaX1x2};
  mdInvalidarCache();
}
async function irInit(){
  const temaSalvo = localStorage.getItem('ir-theme');
  if(temaSalvo) document.documentElement.setAttribute('data-theme', temaSalvo);
  const temaApp = localStorage.getItem('ir-app-theme');
  if(temaApp && temaApp!=='padrao') document.documentElement.setAttribute('data-app-theme', temaApp);
  irUpdateThemeLabel();
  irApplyZoom(parseInt(localStorage.getItem('ir-zoom'), 10) || 100);
  const versao = document.getElementById('sidebarVersao');
  if(versao){
    const build = window.MD_BUILD;
    versao.textContent = (build && build.commit && build.commit!=='local')
      ? `${MD_APP_VERSION} · ${build.commit} · ${build.data}`
      : MD_APP_VERSION;
  }
  try{
    await mdRecarregar();
  }catch(e){
    console.error('Falha ao iniciar', e);
    MD.initErro = (e && (e.name ? e.name+': '+e.message : e.message)) || String(e);
  }
  /* Link direto para uma tela específica (ex.: usado pela TV LDM). */
  var mdHashTela = null;
  try {
    var mdH = decodeURIComponent(location.hash.slice(1));
    if(mdH && MD_TELAS[mdH]) mdHashTela = mdH;
  } catch(e){}
  if(mdHashTela) irSwitchTab(mdHashTela); else irRenderView();
  mdNuvemVigiar();
}
/* Enquanto o app está aberto, puxa mudanças feitas por outras pessoas. */
async function mdNuvemChecar(primeira){
  if(!primeira && document.hidden) return;
  if(Object.values(MD.proc).some(Boolean) || mdRascunhoAlterado()) return;
  try {
    if(primeira) irShowToast('Sincronizando com a nuvem...');
    if(await mdNuvemSincronizar()){
      await mdRecarregar();
      irRenderView();
      irShowToast(primeira ? 'Dados sincronizados com a nuvem.' : 'Dados atualizados por outra pessoa.');
    } else if(primeira){
      irShowToast('Nuvem em dia.');
    }
  } catch(e){
    console.warn('Checagem da nuvem falhou', e);
    if(primeira) irShowToast('Não consegui sincronizar com a nuvem: '+((e && e.message) || e), true);
  }
}
function mdNuvemVigiar(){
  // A 1ª sincronização roda depois da tela já aberta (e fora do callback de
  // login), pra um envio demorado nunca deixar o app preso em "Carregando...".
  setTimeout(()=>mdNuvemChecar(true), 500);
  setInterval(mdNuvemChecar, 30000);
  document.addEventListener('visibilitychange', ()=>{ if(!document.hidden) mdNuvemChecar(); });
}
