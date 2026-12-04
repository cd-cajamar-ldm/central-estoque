/* Ontem (AAAA-MM-DD) — data padrão do filtro da Produtividade ao abrir o app. */
function irProdOntemIni(){ const d = new Date(); d.setDate(d.getDate()-1); const p = n=>String(n).padStart(2,'0'); return d.getFullYear()+'-'+p(d.getMonth()+1)+'-'+p(d.getDate()); }
/* ============================================================
   Inventário Rotativo — UI principal
   App independente: importação, ciclos, contagens, divergências,
   produtividade, auditoria inteligente, histórico, comparativo.
   100% client-side (SheetJS + Web Worker + IndexedDB).
   ============================================================ */
const IR = {
  currentTab:'dashboard',
  ciclos:[], cicloAtivo:null,
  indicadores:null, importMeta:null,
  prioridadeConfig:null,
  boletimEmail:{}, // {para, cc} — destinatários salvos do boletim por e-mail (Configurações)
  net410Legenda:[], // legenda de motivos da 410 (editável em Configurações)
  net410Ignorados:[], // itens ocultos da análise de distorção do Net (motivo já conhecido)
  net410Padroes:[], // trechos da Observação WMS que escondem qualquer item que os carregue (ex.: "SALDO")
  netAuditoriaN:10, // quantos itens entram na "Gerar Auditoria" (top N por |saldo| do período atual)
  netAuditoriaGerada:null, // {geradoEm, mesLabel, linhas:[...]} — resultado da última geração
  files:{f390:null, f843:[null,null,null,null], fCong:[null,null,null,null], f278:[null,null,null,null], f051:[null,null,null,null]},
  processing:false, progress:{stage:'', pct:0},
  divergencias:[], locais:[], contagens:[],
  // 'inventario' = só motivo AIR (o ciclo rotativo propriamente dito); 'geral' = os
  // demais motivos que já contam pro Net hoje (ADE, AIC...). Pedido do usuário pra
  // não misturar as duas coisas numa tabela só, já que elas respondem perguntas
  // diferentes (como o rotativo está indo vs. o que mais está pesando no CD).
  divTipo:'inventario',
  divEscopo:{tipo:'ciclo'}, divEscopoDados:null, divAnoCache:null, divSelecionados:null,
  divCorte:null, divCorteQtd:null, divBusca:'', divExpandido:null,
  // Base do corte (o que define ofensor) e sentidos ligados na tabela — multi-seleção.
  // Compensado entra ligado por padrão: o item que fecha líquido zero continua
  // contando como erro de contagem (pedido do usuário), então ele aparece a
  // menos que o próprio usuário desligue o chip.
  divBase:'valor', divSentidos:['perda','ganho','compensado'],
  // Cache da QRY410 do(s) ano(s) do escopo — é dela que sai o preço congelado.
  div410Cache:null,
  divSimExigeDesc:true,
  divOrdem:{col:'absValor', dir:'desc'}, divAuditoria:null,
  divSimFiltro:{de:'', ate:''},
  divSimOrdem:{col:'dia', dir:'desc'},
  prodFilters:{de:irProdOntemIni(), ate:irProdOntemIni(), usuario:'', setor:''},
  prodSort:{col:'locaisHora', dir:'desc'},
  prodMeta:null,
  dashFilters:{applyProdDate:true},
  compararA:null, compararB:null,
  novoCiclo:false, cicloParaExcluir:null, importExpandido:null,
  // Ciclo lido da própria QRY0843 anexada (número + janela de datas).
  cicloDetectado:null, detectandoCiclo:false,
  _porDiaRua:{},
  // Escopo dos painéis "Itens mais Divergentes" — por padrão soma só o ciclo ativo
  // (igual antes), mas dá pra expandir pra um ano inteiro (todos os ciclos abertos
  // naquele ano) ou todos os ciclos já processados. itemDivSaldo é o resultado já
  // calculado pro escopo atual (populado por irAtualizarItemDivSaldo).
  itemDivFiltro:{tipo:'ciclo'}, itemDivSaldo:null,
  // Estoque atual (QRY0390) — independente do ciclo, é a foto do CD agora.
  est390File:null, est390Processing:false, est390Progress:{stage:'', pct:0},
  pastaHandle:null, pastaArquivos:null, pastaUltimo:null, pastaPerm:null,
  pastaProcessando:false, pastaVarridoEm:null, pastaErro:null,
  // Varredura completa: TODOS os arquivos de cada base, não só o mais recente.
  // É o que permite enxergar vários ciclos de uma vez na mesma pasta.
  pastaTodos:null, pastaCiclos:null, pastaDeteccao:null, pastaImportados:null,
  pastaLendoCiclos:false, pastaFilaAtual:null, pastaAnosFechados:null,
  importManualAberto:false,
  est390Meta:null, est390Ficha:null, est390Locais:null,
  est160File:null, est160Processing:false, est160Progress:{stage:'', pct:0},
  audIgnorarVirtuais:true, audPrefixos:null,
  // Perdas e Ganhos (QRY410) — independente do ciclo, por ano.
  net410Anos:[], net410AnoSel:null, net410MesSel:null, net410Data:null, net410File:null,
  net410Processing:false, net410Progress:{stage:'', pct:0},
  // Filtros e ordenação da tabela de detalhe (visão linha a linha da 410, só
  // Lógica 301/302) — independentes do Mês/Ano do resto da aba, pra dar liberdade
  // de olhar o trimestre ou o ano inteiro sem mexer nos gráficos acima.
  // mes começa null (ainda sem padrão escolhido) — a primeira renderização
  // seta pro mês mais recente com dado, pra não abrir já desenhando o ano
  // inteiro de uma vez (muita linha deixa a rolagem pesada).
  net410DetFiltro:{mes:null, trimestre:'todos', logica:'todas', obsPrefixo:'todos', depto:'todos'},
  net410DetSort:{col:'dtMov', dir:'desc'},
  divNetMesSel:null, // mês selecionado no painel "Por que o Net está distorcido?" (aba Divergências)
  divNetDiaSel:null, // dia selecionado (opcional) no mesmo painel — "" ou null = mês inteiro
  comparativoCiclos:null, // [{ciclo, ind}] de todos os ciclos já processados, pro gráfico do Dashboard
};

function irEsc(v){ if(v===undefined||v===null) return ''; return String(v).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }
function irFmtInt(n){ return Math.round(n||0).toLocaleString('pt-BR'); }
function irFmtNum(n, dec){ return (n||0).toLocaleString('pt-BR', {minimumFractionDigits:dec||0, maximumFractionDigits:dec===undefined?2:dec}); }
function irFmtMoney(n){ return (n||0).toLocaleString('pt-BR', {style:'currency', currency:'BRL'}); }
// Formato compacto pros KPIs de valor: "R$121,3M" / "R$847,2K". Medido no navegador:
// e o unico formato que cabe na tile do KPI sem estourar os ~93px uteis e sem o
// auto-encolhimento de fonte entrar em acao (R$ 121.336.999,05 precisa de 174px a 17px).
// O valor exato continua disponivel no hint logo abaixo e na aba Indicadores.
function irFmtMoneyCompact(n){
  n = n||0;
  const abs = Math.abs(n);
  // Sinal antes do "R$" (-R$39,8K), não depois (R$-39,8K) — só aparece de verdade
  // no gráfico Net Mensal (único lugar que passa valor negativo por aqui hoje; os
  // outros usos são sempre total/absoluto), mas o -R$ é o padrão certo do "R$" negativo.
  const sinal = n<0 ? '-' : '';
  if(abs>=1000000) return sinal+'R$'+(abs/1000000).toLocaleString('pt-BR',{minimumFractionDigits:1,maximumFractionDigits:1})+'M';
  if(abs>=1000) return sinal+'R$'+(abs/1000).toLocaleString('pt-BR',{minimumFractionDigits:1,maximumFractionDigits:1})+'K';
  return sinal+'R$'+abs.toLocaleString('pt-BR',{minimumFractionDigits:0,maximumFractionDigits:0});
}
// Valor cheio, sem centavos — usado no hint, onde cabe texto maior.
function irFmtMoneyInt(n){ return (n||0).toLocaleString('pt-BR',{style:'currency',currency:'BRL',minimumFractionDigits:0,maximumFractionDigits:0}); }
function irFmtPct(n){ return ((n||0)*100).toLocaleString('pt-BR', {minimumFractionDigits:1, maximumFractionDigits:1})+'%'; }
/* Data só com dia (YYYY-MM-DD) é formatada na mão de propósito: new Date('2026-09-04')
   é interpretado como meia-noite UTC, e em fuso negativo (Brasil, UTC-3) o
   toLocaleDateString devolvia o dia ANTERIOR — a tela inteira mostrava tudo um dia
   atrás do que estava no filtro e no banco. Com hora junto, o Date é confiável. */
function irFmtDate(s){
  if(!s) return '—';
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s).trim());
  if(m) return m[3]+'/'+m[2]+'/'+m[1];
  const d = new Date(s);
  return isNaN(d.getTime()) ? '—' : d.toLocaleDateString('pt-BR');
}
/* Ano do ciclo, derivado da data de abertura — usado pra não confundir
   "Ciclo 1" de anos diferentes (mesmo número, ciclos distintos). */
/* O ano sai do próprio texto da data, não de um Date. "2026-01-01" passado pro
   Date é lido como meia-noite em UTC — que em Brasília (UTC−3) é 31/12/2025 às
   21h. Todo ciclo aberto em 1º de janeiro virava ciclo do ano anterior: o ciclo
   1/2026 aparecia como "Ciclo 1/2025", entrava na acurácia do ano errado e caía
   fora do ano corrente no seletor. */
function irCicloAno(c){
  const s = c && c.dataAbertura;
  if(!s) return null;
  const m = /^(\d{4})-\d{2}-\d{2}/.exec(String(s).trim());
  if(m) return +m[1];
  const d = new Date(s); return isNaN(d.getTime()) ? null : d.getFullYear();
}
/* Período do ciclo pelo calendário: ciclo é trimestral, então o ciclo N de um
   ano vai do 1º dia do trimestre ao último (1: 01/01–31/03, 2: 01/04–30/06,
   3: 01/07–30/09, 4: 01/10–31/12). É só exibição — a janela que o worker usa
   para filtrar contagens continua sendo dataAbertura/dataPrevistaTermino. */
function irPeriodoTrimestre(ciclo){
  const ano = irCicloAno(ciclo), n = ciclo && ciclo.numero;
  if(!ano || !(n>=1 && n<=4)) return null;
  const pad = v => String(v).padStart(2,'0');
  const ini = new Date(Date.UTC(ano, (n-1)*3, 1));
  const fim = new Date(Date.UTC(ano, n*3, 0));
  const iso = d => `${d.getUTCFullYear()}-${pad(d.getUTCMonth()+1)}-${pad(d.getUTCDate())}`;
  return {inicio: iso(ini), fim: iso(fim)};
}
/* Término previsto de um ciclo recém-detectado.

   A detecção devolve como término a ÚLTIMA data de contagem do arquivo. Para
   ciclo fechado isso é o certo. Para o ciclo em curso, não: a última contagem é
   de hoje, a janela passa a terminar hoje e tudo que for contado de amanhã em
   diante é descartado — sem que nada na tela explique o congelamento dos
   números (é exatamente o aviso de "janela barrando contagens").

   Então: ciclo que ainda está recebendo contagem (última contagem nos últimos
   sete dias) usa o fim do trimestre. Nunca encolhe o que já foi detectado —
   contagem atrasada, depois do fim do trimestre, manda. */
function irTerminoDoCiclo(det){
  if(!det || !det.dataPrevistaTermino) return det && det.dataPrevistaTermino;
  if(!det.fimTrimestre) return det.dataPrevistaTermino;
  const limite = new Date(Date.now() - 7*86400000).toISOString().slice(0,10);
  if(det.dataPrevistaTermino < limite) return det.dataPrevistaTermino;
  return det.dataPrevistaTermino > det.fimTrimestre ? det.dataPrevistaTermino : det.fimTrimestre;
}
/* A RUA de um endereço é X1 + X2 — mesma regra do worker (irRuaDoLocal lá).
   Precisa existir dos dois lados: o worker agrupa os indicadores, e a tela usa a
   mesma chave pra filtrar os locais pendentes de uma rua. */
function irRuaDoLocal(l){
  const x1 = String((l && l.x1) || '').trim();
  const x2 = String((l && l.x2) || '').trim();
  return [x1, x2].filter(Boolean).join(' ');
}
function irCicloLabel(c){ const ano = irCicloAno(c); return `Ciclo ${c.numero}${ano?'/'+ano:''}`; }
// Ordem cronológica de um ciclo: ano e número juntos num número só, pra comparar.
function irCicloOrdem(c){ return (irCicloAno(c)||0) * 10 + (c.numero||0); }
/* Status do ciclo, derivado em vez de lido cru do registro. Todo ciclo era
   gravado como "aberto" e só fechava se alguém clicasse em "Encerrar" — então
   os ciclos 1 e 2 continuavam aparecendo como abertos depois do 3 começar, que
   não descreve a realidade: os ciclos são trimestrais e sequenciais, começar um
   é fechar o anterior. Existindo ciclo mais novo, este está encerrado; o mais
   novo é o único cujo status gravado ainda vale (dá pra encerrar à mão quando
   ele termina e o seguinte ainda não começou). */
function irCicloStatus(c){
  if(!c) return 'encerrado';
  const ordem = irCicloOrdem(c);
  const temMaisNovo = (IR.ciclos||[]).some(o => irCicloOrdem(o) > ordem);
  return temMaisNovo ? 'encerrado' : (c.status || 'aberto');
}
function irCicloMaisNovo(lista){
  return (lista||[]).slice().sort((a,b)=>irCicloOrdem(b)-irCicloOrdem(a))[0] || null;
}
function irShowToast(msg, isError){
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.className = 'toast'+(isError?' error':'');
  clearTimeout(window.__irToastTimer);
  window.__irToastTimer = setTimeout(()=>{ t.className='toast hidden'; }, 2600);
}
function irEmptyState(title, desc, onclickFn, btnLabel){
  return `<div class="empty-state panel"><div class="eicon">📦</div><h3>${irEsc(title)}</h3><p>${irEsc(desc)}</p>
    ${onclickFn ? `<button class="btn btn-primary" onclick="${onclickFn}">${irEsc(btnLabel)}</button>` : ''}</div>`;
}

/* ============================================================
   INIT / TEMA / NAVEGAÇÃO
   ============================================================ */
/* Abertura rápida.
   1) irPreCarregar() lê do banco local só o que a primeira tela precisa (ciclos,
      configurações e os indicadores do ciclo ativo). Ela começa já enquanto o
      login confere a permissão na internet (acesso.js) — as duas esperas correm
      juntas em vez de uma depois da outra. Nada aparece antes da permissão: a
      tela de acesso continua por cima.
   2) A tela abre com isso. O que é pesado (contagens, divergências e locais do
      ciclo — dezenas de milhares de linhas —, Net e a checagem do banco) carrega
      depois, em segundo plano, e a tela se refaz quando chega. */
let _irPreCarga = null;
function irPreCarregar(){
  if(!_irPreCarga) _irPreCarga = irCarregarEssencial();
  return _irPreCarga;
}
async function irCarregarEssencial(){
  try{
    const [prioridadeConfig, prodMeta, net410Legenda, net410Ignorados, net410Padroes, ciclos] = await Promise.all([
      irSeedPrioridadeConfigIfEmpty(), irGetProdMetaConfig(), irSeedNet410LegendaIfEmpty(),
      irGetNet410IgnoradosAll(), irSeedNet410PadroesIgnoradosIfEmpty(), irGetAllCiclos()
    ]);
    IR.prioridadeConfig = prioridadeConfig; IR.prodMeta = prodMeta; IR.net410Legenda = net410Legenda;
    IR.net410Ignorados = net410Ignorados; IR.net410Padroes = net410Padroes; IR.ciclos = ciclos;
    if(typeof irCarregarProdExcluidos==='function') await irCarregarProdExcluidos();
    try{ IR.caObsOff = new Set((await irGetConfig('net-obs-off'))||[]); }catch(e){}
    let pCiclo = null;
    if(IR.ciclos.length){
      IR.cicloAtivo = IR.ciclos.find(c=>irCicloStatus(c)==='aberto') || irCicloMaisNovo(IR.ciclos) || IR.ciclos[0];
      // Números reais na hora: o Dashboard desenha com os indicadores (leves); só os
      // quadros que precisam das contagens (Itens divergentes) se completam no lugar,
      // sem redesenhar a tela.
      pCiclo = irLoadCicloData(IR.cicloAtivo.id, {rapido:true});
    }
    const [est390Meta, est390Ficha, boletimEmail, ign, audPrefixos, net410Anos] = await Promise.all([
      irGetEstoqueMeta(), irGetConfig('estoque390-ficha'), irGetConfig('boletim-email'),
      irGetConfig('auditoria-ignorar-virtuais'), irGetConfig('auditoria-prefixos'), irGetAllNet410Anos()
    ]);
    IR.est390Meta = est390Meta; IR.est390Ficha = est390Ficha; IR.boletimEmail = boletimEmail || {};
    if(ign!=null) IR.audIgnorarVirtuais = ign;
    IR.audPrefixos = audPrefixos;
    IR.net410Anos = net410Anos;
    if(IR.net410Anos.length) IR.net410AnoSel = IR.net410Anos[0];
    if(pCiclo) await pCiclo;
    // Comparativo dos ciclos (acurácia mensal/anual e Ciclos do ano) já na 1ª tela:
    // antes ele chegava depois e o Dashboard inteiro era desenhado de novo.
    if(IR.ciclos.length) await irCarregarComparativoCiclos(true);
  }catch(e){
    // Guarda o erro: sem isso, uma falha ao ABRIR o banco (dados intactos, só
    // inacessíveis) aparecia na tela como "nenhum ciclo importado ainda" — que
    // manda o usuário reimportar tudo pra resolver um problema que não é esse.
    console.error('Falha ao iniciar', e);
    IR.initErro = (e && (e.name ? e.name+': '+e.message : e.message)) || String(e);
  }
}
async function irInit(){
  const savedTheme = localStorage.getItem('ir-theme');
  if(savedTheme) document.documentElement.setAttribute('data-theme', savedTheme);
  const savedAppTheme = localStorage.getItem('ir-app-theme');
  if(savedAppTheme && savedAppTheme!=='padrao') document.documentElement.setAttribute('data-app-theme', savedAppTheme);
  irUpdateThemeLabel();
  irApplyZoom(parseInt(localStorage.getItem('ir-zoom'), 10) || 100);

  await irPreCarregar();
  irMarca('dados locais lidos');
  irMostrarVersao();
  /* Link direto para uma aba específica (ex.: usado pela TV LDM): #setores
     abre direto em Setores, sem passar pelo Dashboard. */
  var irHashTab = 'dashboard';
  try {
    var irH = decodeURIComponent(location.hash.slice(1));
    if(irH && IR_TAB_LABELS[irH]) irHashTab = irH;
  } catch(e){}
  irSwitchTab(irHashTab);
  irMarca('tela desenhada');
  setTimeout(()=>{ IR._telaPronta = true; }, 800);

  // Daqui pra baixo nada segura a tela.
  if(IR.net410AnoSel){
    irGetNet410(IR.net410AnoSel).then(d=>{
      IR.net410Data = d; irSetNet410MesDefault();
      if(IR.currentTab==='ciclo') irRenderView();
    }).catch(e=>console.warn('Net não carregou', e));
  }
  // Sem isso o navegador pode descartar o banco sozinho quando o disco aperta —
  // e o app perde ciclos inteiros sem nenhum aviso. Só pede; se negar, segue.
  IR.bancoInfo = {};
  (async ()=>{
    try{
      if(navigator.storage && navigator.storage.persist){
        IR.bancoInfo.persistente = await navigator.storage.persisted() || await navigator.storage.persist();
      }
      const db = await irOpenDB();
      IR.bancoInfo.versao = db.version;
      db.close();
    }catch(_){}
  })();
  // Dados compartilhados (Supabase): começa depois da tela aberta.
  try { irNuvemVigiar(); } catch(e){ console.warn('Nuvem indisponível', e); }
  // Fora do try acima e sem await: se a pasta conectada falhar (permissão
  // revogada, política nova, arquivo só na nuvem), isso não pode impedir o app
  // de abrir — é conveniência, não dependência.
  setTimeout(()=>irPastaCarregar().catch(()=>{}), 30000);
  // Almoxarifado da Oficina: QRY0390 / QRY0160 / QRY410 entram sozinhas (ver irAutoAlmox).
  setTimeout(()=>{ irAutoAlmox(false); setInterval(()=>irAutoAlmox(false), 15*60*1000); }, 35000);
  // Chegou arquivo novo no Almoxarifado (em qualquer app da Oficina): processa na hora.
  try{ if(window.LDM_ALMOX && LDM_ALMOX.aoAtualizar) LDM_ALMOX.aoAtualizar(()=>setTimeout(()=>irAutoAlmox(false), 1500)); }catch(e){}
}
/* ---------- Atualização automática pelo Almoxarifado da Oficina ----------
   O Almoxarifado guarda neste navegador a cópia mais nova de cada relatório da
   pasta Bases (mesmo banco para todos os apps da Oficina). Ao abrir o app e a cada
   15 min, se lá houver um arquivo MAIS NOVO que o último importado aqui, ele é
   processado sozinho, na ordem 390 → 160 → 410. A QRY410 também é refeita quando a
   base salva não tem as linhas do Net (base antiga) — a tela nunca fica sem Net.
   Quem só visualiza não importa nada. Data do último arquivo usado: config
   'inventario-almox'. */
const IR_ALMOX = [
  {id:'QRY0390', set:f=>{ IR.est390File = f; }, proc:()=>irProcessarEst390(), data:()=>IR.est390Ficha && IR.est390Ficha.importadoEm},
  {id:'QRY0160', set:f=>{ IR.est160File = f; }, proc:()=>irProcessar160(), data:()=>IR.est390Meta && IR.est390Meta.fonte==='160' && IR.est390Meta.importadoEm},
  {id:'QRY410', set:f=>{ IR.net410File = f; }, proc:()=>irProcessar410(),
    data:()=>IR.net410Data && (IR.net410Data.linhasLogica||[]).length ? IR.net410Data.processedAt : '',
    precisa:()=>!(IR.net410Anos||[]).length || !IR.net410Data || !(IR.net410Data.linhasLogica||[]).length}
];
async function irAutoAlmox(manual){
  const A = window.LDM_ALMOX;
  if(!A){ if(manual) irShowToast('Almoxarifado da Oficina indisponível neste navegador.', true); return; }
  if(window.LDM_SOMENTE_LEITURA || IR.almoxRodando || IR.initErro) return;
  if(IR.est390Processing || IR.est160Processing || IR.net410Processing || IR.processing) return;
  IR.almoxRodando = true; if(manual) irRenderView();
  let feitos = 0;
  try{
    try{
      const h = await A.pastaSalva();
      if(h && await A.permissao(h, false)==='granted') await A.lerPasta(h);
    }catch(e){ /* sem pasta neste navegador: usa o que o Almoxarifado já tiver */ }
    const usados = await irGetConfig('inventario-almox') || {};
    for(const b of IR_ALMOX){
      let a = null;
      try{
        const p = await A.pacote(b.id);
        const arqs = p.arquivos || [];
        a = arqs.filter(x=>/\.xls[xm]?$/i.test(x.nome))[0] || (arqs.length===1 ? arqs[0] : null);
      }catch(e){}
      if(!a) continue;
      const jaTem = Math.max(usados[b.id]||0, Date.parse(b.data()||'')||0);
      const forcar = b.precisa && b.precisa();
      if(!(a.modificado > jaTem) && !forcar && !manual) continue;
      if(!(a.modificado > jaTem) && !forcar && manual && usados[b.id]===a.modificado) continue;
      b.set(new File([a.blob], a.nome, {lastModified:a.modificado}));
      const ok = await b.proc();
      // grava mesmo se falhou: não tenta o mesmo arquivo de novo até chegar um mais novo
      usados[b.id] = a.modificado;
      await irSetConfig('inventario-almox', usados);
      if(ok) feitos++;
      else break; // uma base que falhou derruba as seguintes, que dependem dela
    }
    if(manual && !feitos) irShowToast('Nada novo no Almoxarifado: as bases já estão em dia.');
  }catch(e){
    if(manual) irShowToast('Não deu para ler o Almoxarifado: '+(e.message||e), true);
  }finally{
    IR.almoxRodando = false;
    if(manual || feitos) irRenderView();
  }
}
async function irLoadCicloData(cicloId, opts){
  /* Primeiro o leve (indicadores — é o que o Dashboard desenha); o pesado
     (divergências, locais e contagens) vem em seguida. Na abertura (rapido) a
     tela não espera o pesado: abre e se refaz quando ele chega. */
  [IR.indicadores, IR.importMeta] = await Promise.all([irGetIndicadores(cicloId), irGetImportMeta(cicloId)]);
  // Troca de ciclo ativo volta o escopo dos "Itens mais Divergentes" pro padrão
  // (só o ciclo atual) — senão ficaria somando um ciclo antigo com o novo ativo.
  IR.itemDivFiltro = {tipo:'ciclo'};
  IR.comparativoCiclos = null; // recarrega no próximo render do Dashboard (irCarregarComparativoCiclos)
  // O cache por ano (Mês/Ano/De-Até na aba Divergências) só é montado uma vez por
  // ano na sessão e nunca mais revalidado — se o ciclo recém-carregado trouxer dia
  // novo (reimportação com dados mais recentes), o filtro "De/Até" continuava preso
  // no último dia do cache antigo, mesmo com o gráfico já mostrando o dia novo.
  IR.divAnoCache = null;
  IR._cicloPesadoId = null;
  const pesado = Promise.all([
    irGetByCiclo(IR_STORES.divergencias, cicloId), irGetByCiclo(IR_STORES.locais, cicloId), irGetByCiclo(IR_STORES.contagens, cicloId)
  ]).then(([divergencias, locais, contagens])=>{
    if((IR.cicloAtivo||{}).id !== cicloId) return false; // trocou de ciclo no meio
    IR.divergencias = divergencias; IR.locais = locais; IR.contagens = contagens;
    IR.itemDivSaldo = irCalcItemSaldo(IR.divergencias);
    IR._cicloPesadoId = cicloId;
    irMarca('ciclo completo carregado');
    return true;
  });
  if(opts && opts.rapido){
    IR.divergencias = []; IR.locais = []; IR.contagens = [];
    IR.itemDivSaldo = irCalcItemSaldo([]);
    pesado.then(ok=>{
      if(!ok || ['importacao','configuracoes','exportar'].includes(IR.currentTab)) return;
      /* No Dashboard só dois quadros dependem do pesado: troca só eles, em vez de
         redesenhar a tela inteira de novo (era a maior trava depois de abrir). */
      if(IR.currentTab==='dashboard' && document.getElementById('dxItensDiv')){
        const rows = ((IR.indicadores||{}).divergentesPorDia||[]).slice(-7);
        const tmp = document.createElement('div');
        tmp.innerHTML = irRenderDivergentesPorDiaPanel(IR.indicadores);
        const novoItens = tmp.querySelector('#dxItensDiv');
        if(novoItens) document.getElementById('dxItensDiv').replaceWith(novoItens);
        const ass = document.getElementById('dxAssert'); if(ass) ass.outerHTML = irRenderAssertividadePanel();
        const prod = document.getElementById('dxProd'); if(prod) prod.outerHTML = irRenderDashProdSecao();
        irFluidAgendar();
      } else irRenderView();
    })
      .catch(e=>console.error('Falha ao carregar o ciclo', e));
  } else {
    await pesado;
  }
  // Sem await: a tela abre com o que tem e se refaz quando o recálculo terminar.
  irRecalcularSeMotorAntigo();
}
// Carrega os indicadores de TODOS os ciclos já processados (ordenados por ano+número)
// pro gráfico "Comparativo de Acurácias entre Ciclos" do Dashboard — cada ciclo já é
// isolado por cicloId no IndexedDB, então não há mistura entre eles aqui.
async function irCarregarComparativoCiclos(semRender){
  const ciclosOrdenados = IR.ciclos.slice().sort((a,b)=>{
    const anoA = irCicloAno(a)||0, anoB = irCicloAno(b)||0;
    return anoA!==anoB ? anoA-anoB : a.numero-b.numero;
  });
  // Só LÊ o que já está salvo — não recalcula aqui. irRecalcularSeMotorAntigo já
  // cobre TODOS os ciclos (não só o ativo) e um de cada vez; recalcular de novo
  // aqui disparava um Worker por ciclo desatualizado em paralelo — vários ciclos
  // pesados (Ciclo 1 tem 244 mil linhas) reprocessando ao mesmo tempo é o que
  // estava derrubando a aba por falta de memória. Quando o motor antigo termina,
  // ele mesmo manda recarregar este comparativo (IR.comparativoCiclos = null +
  // irCarregarComparativoCiclos()), então o dado chega atualizado de qualquer jeito.
  // allSettled: uma leitura falhando não pode travar o painel inteiro em null.
  const resultados = await Promise.allSettled(ciclosOrdenados.map(async c=>
    ({ciclo:c, ind: await irGetIndicadores(c.id)})
  ));
  IR.comparativoCiclos = resultados.map((r, i)=> r.status==='fulfilled' ? r.value : {ciclo:ciclosOrdenados[i], ind:null});
  if(!semRender) irRenderView();
}
const IR_MOBILE_QUERY = '(max-width:640px)'; // precisa bater com o breakpoint do CSS (theme.css)
// No mobile o menu é um overlay (aberto/fechado); no desktop é o modo compacto de 56px.
// Cada um usa sua própria classe pra não haver estado intermediário entre os dois.
function irToggleSidebar(){
  const el = document.getElementById('sidebar');
  if(matchMedia(IR_MOBILE_QUERY).matches) el.classList.toggle('mobile-open');
  else el.classList.toggle('collapsed');
}
function irCloseSidebarMobile(){
  if(matchMedia(IR_MOBILE_QUERY).matches) document.getElementById('sidebar').classList.remove('mobile-open');
}
function irToggleTheme(){
  const cur = document.documentElement.getAttribute('data-theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark':'light');
  const next = cur==='dark' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', next);
  localStorage.setItem('ir-theme', next);
  irUpdateThemeLabel();
}
const IR_APP_THEMES = [
  {key:'padrao', label:'Padrão (Loja do Mecânico)', swatch:'linear-gradient(90deg,#001A72,#FA4616)'},
  {key:'aurora', label:'Aurora Glass', swatch:'linear-gradient(90deg,#4B3F9E,#12B4D6)'},
  {key:'ember', label:'Ember Flow', swatch:'linear-gradient(90deg,#241209,#FF6A00)'},
  {key:'carbon', label:'Carbon Red', swatch:'linear-gradient(90deg,#1A1A1C,#E0142C)'}
];
function irSetAppTheme(theme){
  if(theme==='padrao') document.documentElement.removeAttribute('data-app-theme');
  else document.documentElement.setAttribute('data-app-theme', theme);
  localStorage.setItem('ir-app-theme', theme);
  irRenderView();
}
const IR_SUN = '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/></svg>';
const IR_MOON = '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>';
function irUpdateThemeLabel(){
  const cur = document.documentElement.getAttribute('data-theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark':'light');
  // Antes um texto ("Modo claro"/"Modo escuro") no botão da sidebar; agora o
  // controle é o switch do topbar, igual ao da Oficina LDM — só liga a classe
  // que desloca a bolinha. O sol/lua dentro da bolinha é o mesmo ícone do
  // switch do Painel raiz, pra reconhecer de cara qual lado é qual.
  const btn = document.getElementById('themeSwitchBtn');
  if(!btn) return;
  const escuro = cur==='dark';
  btn.classList.toggle('on', escuro);
  const knob = btn.querySelector('.theme-knob');
  if(knob) knob.innerHTML = escuro ? IR_MOON : IR_SUN;
}
const IR_ZOOM_MIN = 70, IR_ZOOM_MAX = 150, IR_ZOOM_STEP = 10;
function irApplyZoom(pct){
  pct = Math.max(IR_ZOOM_MIN, Math.min(IR_ZOOM_MAX, pct));
  document.body.style.zoom = (pct/100);
  /* O zoom encolhe a unidade de viewport junto com o resto: a 80%, o .shell de
     100dvh ocupava 80% da tela e sobrava uma faixa branca embaixo — quanto menor
     o zoom, menos área útil, que é o contrário do que se espera dele. Dividir a
     altura pelo fator devolve a tela inteira em qualquer zoom. */
  document.documentElement.style.setProperty('--zoom', pct/100);
  const label = document.getElementById('zoomLabel');
  if(label) label.textContent = pct+'%';
  localStorage.setItem('ir-zoom', pct);
  if(typeof irFluidAgendar==='function') irFluidAgendar();
}
function irZoomIn(){ irApplyZoom((parseInt(localStorage.getItem('ir-zoom'),10)||100) + IR_ZOOM_STEP); }
function irZoomOut(){ irApplyZoom((parseInt(localStorage.getItem('ir-zoom'),10)||100) - IR_ZOOM_STEP); }

const IR_TAB_LABELS = {
  dashboard:['Dashboard Inventário','Visão geral do ciclo ativo.'],
  ciclo:['Net','Perdas e ganhos do CD (QRY410), por ano/mês — independente do ciclo rotativo.'],
  produtividade:['Produtividade','Assertividade e produtividade da equipe.'],
  setores:['Overview','Resumo por setor (rua) e ruas mais divergentes.'],
  divergencias:['Divergências','Itens com saldo final diferente do sistêmico.'],
  indicadores:['Indicadores','Todos os KPIs, com a fórmula de cada um.'],
  importacao:['Importação','Importe as planilhas e abra ou atualize um ciclo.'],
  configuracoes:['Configurações','Ajustes do app.'],
  gestaoInventario:['Gestão de Inventário','Inventário + local com contagem errada, desconsiderados da acurácia com justificativa.'],
  exportar:['Exportar','Exporte toda a base, as regras/lógicas e os indicadores do sistema.'],
};
/* Reversa e Insumos repetem as abas do Rotativo (menos Net, que vai para outro
   app). Por enquanto abrem "em construção" — chave: reversa_<aba>, insumo_<aba>. */
const IR_AREAS_EXTRA = {reversa:'Reversa', insumo:'Insumos'};
const IR_ABAS_AREA = ['dashboard','produtividade','setores','divergencias','indicadores'];
for(const [area, nomeArea] of Object.entries(IR_AREAS_EXTRA)){
  for(const aba of IR_ABAS_AREA){
    IR_TAB_LABELS[area+'_'+aba] = [nomeArea+' · '+IR_TAB_LABELS[aba][0], 'Em construção.'];
  }
}
function irTabEhAreaExtra(tab){ return /^(reversa|insumo)_/.test(tab||''); }
/* Abas que não são do ciclo rotativo: sem ciclo e sem contagem, o filtro de
   ciclo e mês do topo não tem sobre o que agir. Hoje nenhuma aba está nesse
   caso — Transitórios, que era a única, virou módulo próprio (../transitorios/). */
const IR_TAB_SEM_CICLO = new Set(['exportar']);
/* Menu Inventário > Rotativo / Reversa / Insumos. Ao abrir o app tudo começa
   recolhido (pedido do usuário); cada grupo abre e fecha pelo título. O estado
   vale só enquanto a página está aberta — não é lembrado no próximo acesso. */
IR.menuAbertos = new Set();
function irAplicarGrupos(){
  document.querySelectorAll('.nav-group').forEach(g=>{
    const aberto = IR.menuAbertos.has(g.dataset.grupo);
    g.classList.toggle('fechado', !aberto);
    const h = g.querySelector(':scope > .nav-group-h');
    if(h) h.setAttribute('aria-expanded', String(aberto));
  });
}
function irToggleGrupo(chave){
  if(IR.menuAbertos.has(chave)) IR.menuAbertos.delete(chave); else IR.menuAbertos.add(chave);
  irAplicarGrupos();
}
/* Área (rotativo / reversa / insumo) e aba-base de uma aba. */
function irAreaDaAba(tab){ const m = /^(reversa|insumo)_/.exec(tab||''); return m ? m[1] : 'rotativo'; }
function irBaseDaAba(tab){ return String(tab||'').replace(/^(reversa|insumo)_/, ''); }
function irSetInvTipo(area){
  const base = IR_ABAS_AREA.includes(irBaseDaAba(IR.currentTab)) ? irBaseDaAba(IR.currentTab) : 'dashboard';
  const tab = area==='rotativo' ? base : area+'_'+base;
  IR.menuAbertos.add('inventario'); IR.menuAbertos.add(area);
  irSwitchTab(tab);
}
function irRenderEmConstrucao(area){
  return `<div class="empty-state panel"><div class="eicon">🛠️</div><h3>${irEsc(area)} — em construção</h3><p>Os indicadores desta aba vão aparecer aqui.</p></div>`;
}
function irSwitchTab(tab){
  if(tab==='exportar') tab = 'dashboard'; // aba Exportar retirada do menu
  IR.currentTab = tab;
  document.querySelectorAll('.nav-item').forEach(b=>b.classList.toggle('active', b.dataset.tab===irBaseDaAba(tab)));
  irAplicarGrupos();
  const [title, sub] = IR_TAB_LABELS[tab] || [tab, ''];
  document.getElementById('tabTitle').textContent = title;
  document.getElementById('tabSubtitle').textContent = sub;
  // Filtro de ciclo e mês só faz sentido onde existe ciclo. Em Transitórios ele
  // ficava no topo sem efeito nenhum sobre a tela, sugerindo um recorte que a
  // aba não faz.
  const filtros = document.getElementById('topbarFilters');
  if(filtros) filtros.hidden = IR_TAB_SEM_CICLO.has(tab);
  const areaExtra = irTabEhAreaExtra(tab);
  // Net é independente do ciclo rotativo (QRY410 é por ano, não por ciclo): troca
  // Ciclo/Mês (que não têm efeito nenhum sobre a Net) pelo Ano/Mês da própria QRY410
  // no topo — mesmo lugar de sempre, só que com o filtro certo pra essa aba.
  const netTab = (tab==='ciclo');
  const filtroCiclo = document.getElementById('tbFilterCiclo');
  if(filtroCiclo) filtroCiclo.hidden = netTab || areaExtra || (tab==='divergencias' && !IR.divModoAuditoria);
  // Filtro "Inventário" (Rotativo / Reversa / Insumos): troca de área mantendo a aba.
  const filtroInv = document.getElementById('tbFilterInv');
  const baseAba = irBaseDaAba(tab);
  if(filtroInv) filtroInv.hidden = netTab || !IR_ABAS_AREA.includes(baseAba);
  const selInv = document.getElementById('invTipoSelect');
  if(selInv) selInv.value = irAreaDaAba(tab);
  const filtroProdData = document.getElementById('tbFilterProdData');
  if(filtroProdData) filtroProdData.hidden = netTab || areaExtra || irBaseDaAba(tab)==='divergencias';
  const filtroNetAno = document.getElementById('tbFilterNetAno');
  if(filtroNetAno) filtroNetAno.hidden = !netTab;
  const filtroNetMes = document.getElementById('tbFilterNetMes');
  if(filtroNetMes) filtroNetMes.hidden = true; // o mês fica dentro da Central de Ajustes
  if(netTab) irRenderNetTopFiltro();
  irRenderCycleBadge();
  IR._desenhoLivre = true; // troca de aba sempre desenha
  try{ irRenderView(); } finally { IR._desenhoLivre = false; }
  irCloseSidebarMobile();
}
function irRenderCycleBadge(){
  const badge = document.getElementById('cycleBadge');
  if(!badge) return;
  if(!IR.ciclos.length){ badge.innerHTML = 'Nenhum ciclo ativo'; return; }
  // Sempre em dropdown, mesmo com um único ciclo — assim o seletor não "aparece do
  // nada" quando o segundo ciclo for processado.
  // Ordena por ano E número: só pelo número, "Ciclo 4/2025" subia acima do
  // "Ciclo 3/2026" e o ciclo em curso aparecia no meio da lista.
  /* Todos os ciclos, agrupados por ano — o do ano corrente primeiro. Antes a lista
     era só do ano do ciclo mais novo, e ciclo de ano fechado se alcançava pela aba
     Histórico; sem ela, este seletor é o único caminho, e esconder ano anterior
     deixaria o dado preso no banco. O agrupamento por ano evita que a lista vire uma
     fileira longa sem separação quando houver vários anos. */
  const ordenados = IR.ciclos.slice().sort((a,b)=>irCicloOrdem(b)-irCicloOrdem(a));
  const porAno = new Map();
  for(const c of ordenados){
    const ano = irCicloAno(c) || '—';
    if(!porAno.has(ano)) porAno.set(ano, []);
    porAno.get(ano).push(c);
  }
  const opcao = c=>`<option value="${c.id}" ${IR.cicloAtivo && c.id===IR.cicloAtivo.id ? 'selected' : ''}>${irCicloLabel(c)} — ${irCicloStatus(c)==='aberto'?'Aberto':'Encerrado'}</option>`;
  const grupos = Array.from(porAno.entries())
    .map(([ano, lista]) => porAno.size>1
      ? `<optgroup label="${irEsc(ano)}">${lista.map(opcao).join('')}</optgroup>`
      : lista.map(opcao).join('')).join('');
  badge.innerHTML = `<select id="cycleFilterSelect" onchange="irFiltrarCiclo(this.value)" title="Filtrar por ciclo">${grupos}</select>`;
  irRenderMonthFilter();
}
// Filtro de mês do topbar — lista os meses que o ciclo ativo realmente tem contagem
// (derivado de contadosPorDia), e aplica o intervalo do mês escolhido no mesmo
// prodFilters.de/ate que a aba Produtividade já usa. "Todos" limpa o filtro.
function irRenderMonthFilter(){
  const sel = document.getElementById('monthFilterSelect');
  if(!sel) return;
  const dias = ((IR.indicadores||{}).contadosPorDia)||[];
  const meses = Array.from(new Set(dias.map(d=>String(d.dia).slice(0,7)))).sort();
  // Só marca o mês quando o período é exatamente o mês inteiro (o filtro de data
  // do topo pode estar num dia só — aí o Mês fica em "Todos").
  const de = String(IR.prodFilters.de||''), ate = String(IR.prodFilters.ate||'');
  const mesInteiro = m=>{ const [y, mm] = m.split('-').map(Number); return de===m+'-01' && ate===m+'-'+String(new Date(y, mm, 0).getDate()).padStart(2,'0'); };
  const atual = (de && mesInteiro(de.slice(0,7))) ? de.slice(0,7) : '';
  sel.innerHTML = `<option value="">Todos</option>` + meses.map(m=>{
    const nome = new Date(m+'-01T00:00:00').toLocaleDateString('pt-BR',{month:'long', year:'numeric'});
    return `<option value="${m}" ${m===atual?'selected':''}>${irEsc(nome.charAt(0).toUpperCase()+nome.slice(1))}</option>`;
  }).join('');
}
function irSetMonthFilter(mes){
  if(!mes){ IR.prodFilters.de = ''; IR.prodFilters.ate = ''; }
  else{
    const [ano, m] = mes.split('-').map(Number);
    IR.prodFilters.de = mes+'-01';
    IR.prodFilters.ate = mes+'-'+String(new Date(ano, m, 0).getDate()).padStart(2,'0');
  }
  irRenderView();
}
async function irFiltrarCiclo(cicloId){
  IR.cicloAtivo = IR.ciclos.find(c=>c.id===cicloId);
  IR.calMesIdx = null;
  // Meses disponíveis mudam junto com o ciclo — limpa o filtro pra não deixar um mês
  // do ciclo anterior aplicado (e inexistente) no novo.
  IR.prodFilters.de = ''; IR.prodFilters.ate = '';
  await irLoadCicloData(cicloId);
  irRenderCycleBadge();
  irRenderView();
}
/* Gráficos que desenham na LARGURA REAL do painel (1 unidade = 1 px), em vez de
   esticar um desenho de largura fixa. Esticado, o texto do gráfico crescia junto com
   o painel — e, com o zoom da tela diminuído, o painel fica largo em px e o texto do
   gráfico ficava grande enquanto o resto do app encolhia. Medido no elemento real. */
IR._fluid = {};
function irFluid(key, build, altura){
  IR._fluid[key] = build;
  // Desenha uma vez só, já na largura real (irFluidAjustar logo após a tela montar).
  return `<div class="ir-fluid" data-k="${key}" style="min-height:${altura}px"></div>`;
}
function irFluidAjustar(){
  // Lê todas as larguras primeiro e só depois escreve: intercalar leitura e escrita
  // obrigava o navegador a recalcular o layout da página a cada gráfico.
  const alvos = [];
  document.querySelectorAll('#viewRoot .ir-fluid').forEach(el=>{
    const b = IR._fluid[el.dataset.k];
    const w = Math.floor(el.clientWidth);
    if(!b) return;
    if(w<160){ if(!el.dataset.w) alvos.push([el, b, 760]); return; } // escondido: desenha num tamanho padrão
    if(String(w)===el.dataset.w) return;
    alvos.push([el, b, w]);
  });
  for(const [el, b, w] of alvos){ el.dataset.w = w; el.innerHTML = b(w); }
}
let _irFluidT = null;
function irFluidAgendar(){ clearTimeout(_irFluidT); _irFluidT = setTimeout(irFluidAjustar, 60); }
window.addEventListener('resize', irFluidAgendar);
function irRenderView(){
  IR._msAbertos = Array.from(document.querySelectorAll('details.ms-drop[open]')).map(d=>d.id);
  irSyncProdDatas();
  const root = document.getElementById('viewRoot');
  /* A aba de Divergencias usa a identidade do modulo Projetos (roxo e
     navy). A troca e so de variaveis de cor, num galho so da arvore:
     as outras abas continuam com o azul e o laranja da marca. Fica antes
     de qualquer saida da funcao para valer tambem no aviso de "nenhum
     ciclo importado". */
  if(root) root.classList.toggle('tema-projetos', IR.currentTab==='divergencias' && !!IR.divModoAuditoria);
  // Transitórios não depende de ciclo importado: é um controle próprio, não uma
  // leitura da contagem.
  const SEM_CICLO = new Set(['importacao','configuracoes','exportar','gestaoInventario']);
  const needsCiclo = !SEM_CICLO.has(IR.currentTab) && !irTabEhAreaExtra(IR.currentTab);
  if(needsCiclo && !IR.cicloAtivo){
    root.innerHTML = IR.initErro
      ? irEmptyState('Não foi possível ler os dados salvos',
          'Os ciclos continuam no navegador — o que falhou foi a leitura. Detalhe: '+irEsc(IR.initErro),
          'location.reload()', 'Tentar de novo')
      : irEmptyState('Nenhum ciclo importado ainda', 'Importe as planilhas na aba Importação para abrir o primeiro ciclo.', "irSwitchTab('importacao')", 'Ir para Importação');
    return;
  }
  const renderers = {
    dashboard: irRenderDashboard, ciclo: irRenderGestaoCiclo, produtividade: irRenderProdutividadeAba,
    setores: irRenderSetores,
    divergencias: irRenderDivergencias,
    indicadores: irRenderIndicadores,
    importacao: irRenderImportacao, configuracoes: irRenderConfiguracoes,
    exportar: irRenderExportar, gestaoInventario: irRenderGestaoInventario
  };
  root.innerHTML = irTabEhAreaExtra(IR.currentTab)
    ? irRenderEmConstrucao(IR_TAB_LABELS[IR.currentTab][0])
    : (renderers[IR.currentTab] || (()=>''))();
  if(IR.currentTab==='dashboard') irScrollVBarsToEnd();
  irFitKpiNumbers();
  irFluidAjustar();
  if(IR.currentTab==='dashboard') irGuardarFotoDash();
  irRenderTopMulti();
}
/* "Foto" do Dashboard: a última tela desenhada fica guardada no aparelho e
   aparece na hora na próxima abertura (logo depois da permissão), enquanto os
   dados são lidos; em seguida a tela de verdade é desenhada por cima. Só o
   Dashboard. */
const IR_FOTO_KEY = 'ir-foto-dash';
let _irFotoT = null;
function irGuardarFotoDash(){
  clearTimeout(_irFotoT);
  _irFotoT = setTimeout(()=>{
    try{
      const root = document.getElementById('viewRoot');
      if(!root || IR.currentTab!=='dashboard' || !IR.cicloAtivo) return;
      const html = root.innerHTML;
      if(html.length > 1500000) return; // grande demais para guardar
      localStorage.setItem(IR_FOTO_KEY, JSON.stringify({v:IR_APP_VERSION, c:IR.cicloAtivo.id, h:html}));
    }catch(e){}
  }, 1500);
}
function irMostrarFotoDash(){
  try{
    let alvo = 'dashboard';
    try{ const h = decodeURIComponent(location.hash.slice(1)); if(h) alvo = h; }catch(e){}
    if(alvo!=='dashboard') return;
    const f = JSON.parse(localStorage.getItem(IR_FOTO_KEY)||'null');
    if(!f || !f.h) return; // vale mesmo de versão anterior: é só a imagem até a tela nova chegar
    const root = document.getElementById('viewRoot');
    if(root && /Carregando/.test(root.textContent||'')){ root.innerHTML = f.h; irMarca('foto da última tela'); }
  }catch(e){}
}
/* Marcas de tempo para o modo de medição (?tempos=1). */
function irMarca(nome){ try{ performance.mark('ldm:'+nome); }catch(e){} }
/* Encolhe o numero de cada tile de KPI ate ele caber na largura real disponivel.
   O grid dos blocos e auto-fit, entao a largura da tile muda de forma pouco previsivel
   conforme a tela (medido: 76px a 1500px, 86px a 1280px, 111px a 1920px) — chutar o
   tamanho da fonte pelo numero de caracteres errava nos dois sentidos, ora quebrando o
   numero no meio ("1.170.9 / 41"), ora deixando-o transbordar da tile. Aqui a medicao e
   feita no elemento real, entao vale pra qualquer valor, formato e largura de tela. */
function irFitKpiNumbers(){
  document.querySelectorAll('#viewRoot .kpi-tile').forEach(tile=>{
    const num = tile.querySelector('.num');
    if(!num) return;
    num.style.fontSize = ''; // volta ao tamanho da classe antes de medir
    const cs = getComputedStyle(tile);
    const util = tile.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    if(util<=0) return;
    let size = parseFloat(getComputedStyle(num).fontSize);
    while(num.scrollWidth > util+1 && size > 9){
      size -= 0.5;
      num.style.fontSize = size+'px';
    }
  });
}
// Reajusta ao redimensionar a janela — a largura da tile muda junto.
addEventListener('resize', ()=>{
  clearTimeout(IR._fitKpiTimer);
  IR._fitKpiTimer = setTimeout(irFitKpiNumbers, 120);
});
// Gráficos "por dia" (Peças/Valor/Locais Divergentes por Dia) abrem rolados pro dia
// mais recente por padrão — é o que interessa de cara, sem precisar arrastar a barra.
function irScrollVBarsToEnd(){
  document.querySelectorAll('#viewRoot .bi-vbars-scroll').forEach(el=>{ el.scrollLeft = el.scrollWidth; });
}

/* ============================================================
   IMPORTAÇÃO
   ============================================================ */
/* Como cada base é reconhecida pelo NOME do arquivo. Um lugar só, usado pelo
   import manual e pela pasta conectada — dois lugares seria dois lugares pra
   esquecer de atualizar quando alguém renomeia uma extração.

   Os padrões são frouxos de propósito: o nome que sai do Snowflake é editado por
   quem baixa. "QRY0390" vira "QRY390 - Estoque Atual" e a 410 vira "Net - Livro
   Fiscal", sem número nenhum — por isso o apelido entra no padrão junto do
   código. */
const IR_PAT = {
  p390:  /0?390/i,
  p160:  /0?160/i,
  p410:  /(^|[^0-9])410([^0-9]|$)|livro\s*fiscal|\bnet\b/i,
  p843:  /0?843/i,
  pCong: /congelad|espelho/i,
  p278:  /278/i,
  p051:  /0?051|zbiq/i
};
const IR_FILE_TYPES = [
  // QRY0390 é opcional: o estoque é rotativo (vivo) e hoje não entra em nenhum cálculo
  // de indicador — não faz sentido travar o processamento do ciclo esperando por ela.
  {key:'f390', label:'QRY0390', desc:'Estoque por Local (opcional)', pattern:IR_PAT.p390, optional:true},
  {key:'f843', label:'QRY0843', desc:'Produtividade (peças, locais, itens e divergências)', pattern:IR_PAT.p843},
  {key:'fCong', label:'Base Congelada', desc:'Locais congelados do ciclo (planilha manual)', pattern:IR_PAT.pCong},
  {key:'f278', label:'SIGEQ278', desc:'Preço de custo/compra por item (automático do Almoxarifado)', pattern:IR_PAT.p278, optional:true},
  {key:'f051', label:'ZBIQ0051', desc:'Item pai x componente (kits/múltiplos), S/N de valoração', pattern:IR_PAT.p051}
];
// Slots que aceitam vários arquivos dentro do MESMO ciclo (concatenados e deduplicados
// no worker) — úteis quando a extração de origem tem limite de linhas/tempo e precisa
// ser feita em pedaços. Cada arquivo ocupa uma "parte" numerada; reimportar na mesma
// parte troca o arquivo daquela parte. Isso NÃO tem relação com ciclo/ano — ciclos
// diferentes (ex: 2026 e 2027) são sempre importados um de cada vez, trocando os campos
// "Número do ciclo" e "Data de abertura" mais abaixo.
const IR_MULTI_KEYS = new Set(['f843', 'fCong', 'f278', 'f051']);
const IR_MULTI_DEFAULT_SLOTS = 4;
function irRenderImportacao(){
  const f = IR.files;
  const filled = (k)=> IR_MULTI_KEYS.has(k) ? (f[k]||[]).some(Boolean) : !!f[k];
  const allSelected = IR_FILE_TYPES.every(t=>t.optional || filled(t.key));
  const faltando = IR_FILE_TYPES.filter(t=>!t.optional && !filled(t.key));
  /* Uma LINHA por planilha, não um card. Com cinco cards abertos e quatro partes
     cada, a tela de importação passava de oitocentos pixels pra mostrar quatro
     nomes de arquivo. As partes ficam escondidas até serem necessárias — quem
     divide extração em pedaços é a exceção, não a regra. */
  const linha = (t)=>{
    const multi = IR_MULTI_KEYS.has(t.key);
    const slots = multi ? (f[t.key]||[]) : [];
    const arquivos = multi ? slots.filter(Boolean) : (f[t.key] ? [f[t.key]] : []);
    const ok = arquivos.length>0;
    const aberto = IR.importExpandido === t.key;
    // Um único filho na coluna do arquivo: nome e contagem de partes juntos, senão
    // o grid ganha uma célula extra e as ações caem pra linha de baixo.
    const resumo = !ok
      ? `<span class="imp-arquivo"><span class="imp-vazio">${t.optional?'opcional':'faltando'}</span></span>`
      : `<span class="imp-arquivo">
           <span class="imp-nome mono" title="${irEsc(arquivos.map(a=>a.name).join(' · '))}">${irEsc(arquivos[0].name)}</span>
           ${arquivos.length>1 ? `<span class="imp-partes">+${arquivos.length-1} parte${arquivos.length>2?'s':''}</span>` : ''}
         </span>`;
    const acoes = multi
      ? `<button class="btn-link" onclick="irImportToggle('${t.key}')">${aberto?'Fechar':'Partes'} ${aberto?'▾':'▸'}</button>`
      : (ok ? `<button class="btn-link" onclick="document.getElementById('ir-file-${t.key}').click()">Trocar</button>
              <button class="btn-link" onclick="irRemoveFile('${t.key}')">Remover</button>`
            : `<button class="btn-link" onclick="document.getElementById('ir-file-${t.key}').click()">Selecionar</button>`);
    let html = `<div class="imp-linha ${ok?'ok':(t.optional?'opt':'falta')}"
        ondragover="event.preventDefault()" ondrop="${multi?`irOnDropMultiKey(event,'${t.key}')`:`irOnDropSingle(event,'${t.key}')`}">
      <span class="imp-status">${ok?'✓':(t.optional?'·':'!')}</span>
      <span class="imp-label">${irEsc(t.label)}</span>
      <span class="imp-desc">${irEsc(t.desc)}</span>
      ${resumo}
      <span class="imp-acoes">${acoes}</span>
    </div>`;
    if(!multi) html = `<input type="file" id="ir-file-${t.key}" accept=".xlsx,.xls,.csv" style="display:none" onchange="irOnFile('${t.key}', this.files[0])">` + html;
    if(multi && aberto){
      html += `<div class="imp-partes-lista">
        <p class="field-hint">Extração que não sai de uma vez pode ser dividida aqui — todas as partes são do mesmo ciclo. Reimportar na mesma parte substitui o arquivo.</p>
        ${slots.map((file,i)=>`<div class="dz-period-row ${file?'has-file':''}">
          <span class="dz-period-label">Parte ${i+1}</span>
          <input type="file" id="ir-file-${t.key}-${i}" accept=".xlsx,.xls,.csv" style="display:none" onchange="irSetSlotFile('${t.key}', ${i}, this.files[0])">
          ${file
            ? `<span class="dz-file mono">${irEsc(file.name)}</span>
               <button class="btn-link" onclick="document.getElementById('ir-file-${t.key}-${i}').click()">Trocar</button>
               <button class="btn-link" onclick="irRemoveSlot('${t.key}', ${i})">Remover</button>`
            : `<button class="btn-link" onclick="document.getElementById('ir-file-${t.key}-${i}').click()">Selecionar</button>`}
        </div>`).join('')}
        <button class="btn-link" onclick="irAddSlot('${t.key}')">+ Adicionar parte</button>
      </div>`;
    }
    return html;
  };
  return `
    ${irRenderAvisoJanela()}
    ${irRenderPastaPanel()}
    <details class="panel imp-manual" ${IR.pastaHandle && IR.pastaPerm==='granted' ? '' : 'open'}
        ondragover="event.preventDefault()" ondrop="irOnDropMulti(event)">
      <summary>Importar planilhas à mão${IR.pastaHandle ? ' (sem usar a pasta conectada)' : ''}</summary>
      <input type="file" id="ir-file-all" accept=".xlsx,.xls,.csv" multiple style="display:none" onchange="irOnPickMultiAll(this.files)">
      <div class="imp-drop" ondragover="event.preventDefault()" ondrop="irOnDropMulti(event)"
           onclick="document.getElementById('ir-file-all').click()">
        <span class="imp-drop-icone">📂</span>
        <strong>Arraste todas as planilhas de uma vez</strong>
        <span>Cada arquivo é reconhecido pelo nome e vai pro lugar certo, inclusive quando vem em partes. Ou clique pra escolher.</span>
      </div>
      ${faltando.length ? '' : `<p class="field-hint imp-pronto">Todas as planilhas obrigatórias estão aqui.</p>`}
      <div class="imp-lista">${IR_FILE_TYPES.filter(t=>t.key!=='f390' && t.key!=='f278').map(linha).join('')}</div>
      ${irRenderCicloDetectado()}
      <div class="two-col" style="margin-top:4px;">
        <div><label>Número do ciclo</label><input type="number" id="ir-inp-ciclo" min="1" value="${(()=>{
          const det = IR.cicloDetectado;
          if(det && det.numero) return det.numero;
          if(IR.cicloAtivo) return IR.cicloAtivo.numero;
          const anoAtual = new Date().getFullYear();
          const doAno = IR.ciclos.filter(c=>irCicloAno(c)===anoAtual);
          return doAno.length ? Math.max(...doAno.map(c=>c.numero))+1 : 1;
        })()}"></div>
        <div><label>Data de abertura</label><input type="date" id="ir-inp-abertura" value="${
          (IR.cicloDetectado && IR.cicloDetectado.dataAbertura) || (IR.cicloAtivo ? IR.cicloAtivo.dataAbertura : new Date().toISOString().slice(0,10))}"></div>
      </div>
      <div class="two-col">
        <div><label>Data prevista de término</label><input type="date" id="ir-inp-termino" value="${
          (IR.cicloDetectado && IR.cicloDetectado.dataPrevistaTermino) || (IR.cicloAtivo ? (IR.cicloAtivo.dataPrevistaTermino||'') : '')}"></div>
        <div></div>
      </div>
      ${IR.processing ? `
        <div class="progress-wrap">
          <div class="progress-stage">${irEsc(IR.progress.stage)}</div>
          <div class="progress-track"><div class="progress-fill orange" style="width:${IR.progress.pct}%"></div></div>
        </div>` : allSelected
          ? `<div class="form-actions"><button class="btn btn-primary" style="font-size:14px;padding:11px 28px;" onclick="irProcessar()">PROCESSAR CICLO</button></div>`
          : `<p class="field-hint" style="margin-top:14px;">Faltam ${faltando.map(t=>irEsc(t.label)).join(', ')} pra liberar o processamento.</p>`
      }
    </details>
  `; // QRY0390 e QRY410 entram só pela pasta conectada (automático); sem textos de diagnóstico no rodapé.
}
/* Uma linha dizendo o que o navegador realmente guardou. Quando um ciclo "some"
   da tela, é isso que separa as duas causas possíveis: o banco esvaziou de fato
   (navegador descartou os dados) ou o app não conseguiu ler o que continua lá. */
function irRenderDiagBanco(){
  const b = IR.bancoInfo || {};
  const partes = [
    `${irFmtInt((IR.ciclos||[]).length)} ciclo(s) salvos`,
    b.versao!=null ? `banco v${b.versao}` : null,
    b.persistente==null ? null : (b.persistente ? 'armazenamento protegido' : 'armazenamento não protegido — o navegador pode apagar')
  ].filter(Boolean);
  return `<p class="field-hint" style="margin-top:10px;">${irEsc(partes.join(' · '))}</p>`;
}
/* O painel de "último processamento" saiu da tela: KPIs e o diagnóstico linha a
   linha da 843 são coisa de investigação, não de rotina. O que ficou é o único
   pedaço que não era diagnóstico — o aviso de que a janela do ciclo está
   descartando contagem. Sem ele o número simplesmente congela a cada nova
   importação, sem nenhuma pista do porquê, que foi exatamente o que levou a
   criar esse bloco. */
function irRenderAvisoJanela(){
  const m = IR.importMeta;
  if(!m || m.totalLinhas843 == null) return '';
  const hoje = new Date().toISOString().slice(0,10);
  const janelaVencida = m.janelaTermino && m.janelaTermino < hoje;
  const perdendoContagem = m.dataMaisRecenteForaDaJanela && m.dataMaisRecenteAceita &&
                           m.dataMaisRecenteForaDaJanela > m.dataMaisRecenteAceita;
  if(!janelaVencida && !perdendoContagem) return '';
  const d = s => s ? irFmtDate(s) : '—';
  /* Sem a data que ficou de fora não há o que citar: o aviso ficava com um
     travessão no meio da frase ("traz contagem de até —"), que não diz nada.
     Nesse caso só a janela vencida é fato, e é só isso que o texto afirma. */
  const detalhe = perdendoContagem && m.dataMaisRecenteForaDaJanela
    ? `, e a 843 traz contagem de até <b>${d(m.dataMaisRecenteForaDaJanela)}</b> que ficou de fora por estar depois do término previsto`
    : ', que já venceu';
  return `<div class="callout callout-warn">
    <strong>⚠️ A janela deste ciclo está barrando contagens.</strong>
    O ciclo vai de <b>${d(m.janelaAbertura)}</b> até <b>${d(m.janelaTermino)}</b>${detalhe}.
    Tudo que for contado a partir de agora vai continuar sendo ignorado e os números não vão mudar.
    <b>Corrija o Término Previsto do ciclo</b> na tela de ciclos e reprocesse.
  </div>`;
}
/* O destino das linhas da QRY0843, em uma linha.

   "Contei no dia X e o dia X não apareceu no gráfico" não tinha resposta na tela:
   o processamento já contava quantas linhas caíram em cada filtro, mas nenhum
   desses números chegava a lugar nenhum. Aqui eles aparecem, junto com a última
   data do arquivo e a última aceita — que é o par que resolve a dúvida na hora:
   se a última do arquivo é maior que a aceita, o dia existe e foi descartado; se
   as duas são menores que o dia procurado, o arquivo é que não tem aquele dia. */
function irRenderDestino843(){
  const m = IR.importMeta;
  if(!m || m.totalLinhas843 == null) return '';
  // Linha não liquidada deixou de ser descartada: ela é gravada e alimenta só a
  // produtividade individual. Chamá-la de "descartada" aqui seria mentira.
  const desc = [
    ['fora da janela do ciclo', m.linhasForaDaJanela],
    ['motivo fora do Net', m.linhasForaDoNet],
    ['sem data utilizável', m.linhasSemDataDescartadas]
  ].filter(([,n])=>n>0);
  const total = m.totalLinhas843||0;
  const naoLiq = m.linhasNaoLiquidadas||0;
  const aceitas = total - desc.reduce((s,[,n])=>s+n,0);
  const d = s => s ? irFmtDate(s) : '—';
  return `<p class="field-hint" style="margin-top:10px;">
    QRY0843: ${irFmtInt(total)} linhas · ${irFmtInt(aceitas)} aceitas${m.dataMaisRecenteAceita?' (última contagem em '+d(m.dataMaisRecenteAceita)+')':''}${
      desc.length?' · descartadas: '+desc.map(([r,n])=>irFmtInt(n)+' '+r).join(', '):''}${
      naoLiq?' · '+irFmtInt(naoLiq)+' ainda não liquidadas (contam só na produtividade individual)':''}.${
      m.dataMaisRecenteNoArquivo ? ' Data mais recente no arquivo: <b>'+d(m.dataMaisRecenteNoArquivo)+'</b>.' : ''}
  </p>`;
}
/* Aviso do ciclo lido da 843. Diz de onde veio a leitura e se ela vai criar um
   ciclo novo ou regravar um que já existe — regravar por engano era o risco de
   deixar o número no chute do usuário. */
function irRenderCicloDetectado(){
  const cabecalho = '<p class="field-hint imp-secao"><strong>Ciclo deste processamento</strong></p>';
  if(IR.detectandoCiclo) return cabecalho+'<p class="field-hint">Lendo a QRY0843 pra identificar o ciclo...</p>';
  const d = IR.cicloDetectado;
  if(!d) return cabecalho;
  if(d.erro) return cabecalho+`<p class="field-hint neg">Não deu pra identificar o ciclo: ${irEsc(d.erro)} — preencha à mão.</p>`;
  const existente = IR.ciclos.find(c=>c.numero===d.numero && irCicloAno(c)===d.ano);
  const fonte = d.origem==='obs'
    ? `Obs Inventário (${irFmtInt((d.votos[0]||{}).linhas||0)} de ${irFmtInt(d.linhas)} linhas)`
    : `trimestre das contagens (Q${d.trimestre})`;
  return cabecalho+`<div class="det-ciclo ${existente?'regrava':''}">
    <strong>Ciclo ${d.numero}/${d.ano}</strong>
    <span>${irFmtDate(d.dataAbertura)} a ${irFmtDate(d.dataPrevistaTermino)} · identificado pela ${irEsc(fonte)}</span>
    <span>${existente ? 'Já existe — processar vai <strong>regravar</strong> esse ciclo.' : 'Ciclo novo — será criado na lista de ciclos.'}</span>
  </div>`;
}
function irImportToggle(key){ IR.importExpandido = IR.importExpandido===key ? null : key; irRenderView(); }
function irClassifyFile(file){
  const t = IR_FILE_TYPES.find(t=>t.pattern.test(file.name));
  return t ? t.key : null;
}
function irOnFile(key, file){ if(!file) return; IR.files[key] = file; irRenderView(); }
function irRemoveFile(key){ IR.files[key] = null; irRenderView(); }
// Slots multi-arquivo: cada posição do array é uma "parte" do mesmo ciclo — pode estar
// vazia (null) até o usuário selecionar um arquivo pra ela. Reimportar na mesma posição substitui.
function irSetSlotFile(key, index, file){
  if(!file) return;
  if(!IR.files[key]) IR.files[key] = [];
  IR.files[key][index] = file;
  irRenderView();
  if(key==='f843') irDetectarCiclo843();
}
/* Lê a 843 anexada num worker e pré-preenche o ciclo. O usuário continua podendo
   trocar na mão — a detecção é sugestão, não trava. */
function irDetectarCiclo843(){
  const bufsPromise = IR.files.f843.filter(Boolean).map(f=>f.arrayBuffer());
  if(!bufsPromise.length){ IR.cicloDetectado = null; irRenderView(); return; }
  IR.detectandoCiclo = true; IR.cicloDetectado = null; irRenderView();
  Promise.all(bufsPromise).then(bufs=>{
    const worker = irNovoWorker();
    worker.onmessage = ev=>{
      if(ev.data.type!=='done843detect') return;
      worker.terminate();
      IR.detectandoCiclo = false;
      IR.cicloDetectado = ev.data.erro ? {erro:ev.data.erro}
        : Object.assign({}, ev.data, {dataPrevistaTermino: irTerminoDoCiclo(ev.data)});
      irRenderView();
    };
    worker.onerror = ()=>{ worker.terminate(); IR.detectandoCiclo=false; irRenderView(); };
    worker.postMessage({type:'detect843', bufs843:bufs}, bufs);
  }).catch(()=>{ IR.detectandoCiclo=false; irRenderView(); });
}
function irRemoveSlot(key, index){
  IR.files[key].splice(index, 1);
  if(!IR.files[key].length) IR.files[key].push(null);
  irRenderView();
  if(key==='f843') irDetectarCiclo843();
}
function irAddSlot(key){
  IR.files[key].push(null);
  irRenderView();
}
// Encaixa arquivos soltos nas primeiras partes vazias; cria partes novas se faltar espaço.
function irAssignFilesToSlots(key, files){
  if(!files.length) return;
  if(!IR.files[key]) IR.files[key] = [];
  const arr = IR.files[key];
  let fi = 0;
  for(let i=0; i<arr.length && fi<files.length; i++){
    if(!arr[i]) arr[i] = files[fi++];
  }
  while(fi<files.length) arr.push(files[fi++]);
  irRenderView();
}
function irOnDropMultiKey(e, key){
  e.preventDefault();
  irAssignFilesToSlots(key, Array.from(e.dataTransfer.files||[]));
}
function irOnDropSingle(e, key){
  e.preventDefault();
  const file = e.dataTransfer.files[0];
  if(file) irOnFile(key, file);
}
// Identifica cada arquivo pelo nome e joga no slot certo — usado tanto ao arrastar
// quanto ao escolher vários arquivos de uma vez pelo seletor nativo do sistema.
function irClassifyAndAssignFiles(files){
  if(!files.length) return;
  let matched = 0, unmatched = [];
  const porChave = {};
  for(const file of files){
    const key = irClassifyFile(file);
    if(key && IR_MULTI_KEYS.has(key)){ (porChave[key]=porChave[key]||[]).push(file); matched++; }
    else if(key){ IR.files[key] = file; matched++; }
    else unmatched.push(file.name);
  }
  for(const key in porChave) irAssignFilesToSlots(key, porChave[key]);
  irRenderView();
  if(matched) irShowToast(matched+' arquivo(s) reconhecido(s) automaticamente.');
  if(unmatched.length) irShowToast('Não consegui identificar: '+unmatched.join(', ')+'. Selecione manualmente.', true);
}
function irOnDropMulti(e){
  e.preventDefault();
  irClassifyAndAssignFiles(Array.from(e.dataTransfer.files || []));
}
function irOnPickMultiAll(fileList){
  irClassifyAndAssignFiles(Array.from(fileList || []));
}
/* Processa UM ciclo. Separado da tela de propósito: a importação por pasta
   precisa rodar vários ciclos em fila, um atrás do outro, sem ler input nenhum.
   Devolve uma promessa que resolve true/false — é o que a fila espera pra saber
   se continua ou para. */
/* SIGEQ278 (custo dos itens) vem sozinha da prateleira do Almoxarifado da Oficina.
   Só usa arquivo importado à mão quando ele existe; sem ele, busca no Almoxarifado. */
async function irAlmoxArquivos(id){
  const A = window.LDM_ALMOX; if(!A) return [];
  try{
    const p = await A.pacote(id);
    return (p.arquivos||[]).filter(a=>a && a.blob).map(a=>new File([a.blob], a.nome, {lastModified:a.modificado}));
  }catch(e){ return []; }
}
async function irProcessarCiclo(op){
  if(IR.processing) return false;
  if(!(op.files278||[]).some(Boolean)){
    const doAlmox = await irAlmoxArquivos('SIGEQ278');
    if(doAlmox.length) op = Object.assign({}, op, {files278: doAlmox});
  }
  return irProcessarCicloArquivos(op);
}
function irProcessarCicloArquivos(op){
  if(IR.processing) return Promise.resolve(false);
  const files843 = (op.files843||[]).filter(Boolean), filesCong = (op.filesCong||[]).filter(Boolean),
        files278 = (op.files278||[]).filter(Boolean), files051 = (op.files051||[]).filter(Boolean);
  if(!(files843.length && filesCong.length && files278.length && files051.length)){
    // Antes falhava calado — a fila só dizia "parei no Ciclo X", sem dizer QUAL
    // arquivo faltou. Quem via a mensagem não tinha como saber se era a 843, a
    // Base Congelada, a SIGEQ278 ou a ZBIQ0051 que não foi encontrada pra esse
    // ciclo (ex.: o arquivo existe, mas mora na pasta de outro ciclo e foi
    // excluído da escolha).
    const faltam = [];
    if(!files843.length) faltam.push('QRY0843');
    if(!filesCong.length) faltam.push('Base Congelada');
    if(!files278.length) faltam.push('SIGEQ278 (não está no Almoxarifado)');
    if(!files051.length) faltam.push('ZBIQ0051');
    irShowToast('Ciclo '+(op.numero||'?')+': não achei '+faltam.join(', ')+' pra processar.', true);
    return Promise.resolve(false);
  }
  const numero = op.numero, dataAbertura = op.dataAbertura, dataPrevistaTermino = op.dataPrevistaTermino;
  if(!numero || !dataAbertura){ irShowToast('Informe o número do ciclo e a data de abertura.', true); return Promise.resolve(false); }

  // Ciclo é identificado por número + ano (não só o número) — evita que
  // "Ciclo 1" de um ano novo sobrescreva o "Ciclo 1" de um ano anterior.
  const anoNovo = irCicloAno({dataAbertura});
  const existente = IR.ciclos.find(c=>c.numero===numero && irCicloAno(c)===anoNovo);
  const cicloId = existente ? existente.id : 'ciclo-'+numero+'-'+anoNovo+'-'+Date.now().toString(36);
  const ciclo = {
    id: cicloId, numero, dataAbertura, dataPrevistaTermino: dataPrevistaTermino||null,
    dataEncerramento: existente ? existente.dataEncerramento : null,
    status: existente ? existente.status : 'aberto'
  };

  IR.processing = true; IR.progress = {stage:'Lendo arquivos...', pct:0};
  irRenderView();
  let _fim; const _p = new Promise(r=>{ _fim = r; });
  (async ()=>{
  try{
    const [buf390, bufs843, bufsCongelada, bufs278, bufs051] = await Promise.all([
      op.f390 ? op.f390.arrayBuffer() : Promise.resolve(null),
      Promise.all(files843.map(file=>file.arrayBuffer())),
      Promise.all(filesCong.map(file=>file.arrayBuffer())),
      Promise.all(files278.map(file=>file.arrayBuffer())),
      Promise.all(files051.map(file=>file.arrayBuffer()))
    ]);
    const worker = irNovoWorker();
    worker.onmessage = async (e)=>{
      const msg = e.data;
      if(msg.type==='progress'){ IR.progress = {stage:msg.stage, pct:msg.pct}; irUpdateProgressUI(); }
      else if(msg.type==='error'){
        IR.processing=false; worker.terminate();
        irShowToast('Erro no processamento: '+msg.message, true); irRenderView(); _fim(false);
      } else if(msg.type==='done'){
        IR.processing = false; worker.terminate();
        await irSaveCiclo(ciclo);
        // Processar um ciclo fecha os anteriores no registro, não só na exibição.
        // A data de encerramento vira a abertura deste, que é o que de fato
        // aconteceu: o ciclo anterior acabou quando o novo começou.
        const ordemNovo = irCicloOrdem(ciclo);
        for(const velho of IR.ciclos){
          if(irCicloOrdem(velho) >= ordemNovo || velho.status === 'encerrado') continue;
          velho.status = 'encerrado';
          if(!velho.dataEncerramento) velho.dataEncerramento = ciclo.dataAbertura;
          await irSaveCiclo(velho);
        }
        if(op.limparFiles) IR.files = {f390:null, f843:[null,null,null,null], fCong:[null,null,null,null], f278:[null,null,null,null], f051:[null,null,null,null]};
        IR.ciclos = await irGetAllCiclos();
        IR.cicloAtivo = IR.ciclos.find(c=>c.id===cicloId);
        await irLoadCicloData(cicloId);
        irShowToast('✓ Ciclo '+numero+'/'+anoNovo+' processado: '+irFmtInt(msg.totalLocais)+' locais, '+irFmtInt(msg.totalDivergencias)+' itens divergentes.');
        if(op.abrirDashboard) irSwitchTab('dashboard'); else irRenderView();
        _fim(true);
      }
    };
    worker.onerror = (err)=>{ IR.processing=false; irShowToast('Erro no worker: '+err.message, true); irRenderView(); _fim(false); };
    worker.postMessage({
      type:'process', buf390, bufs843, bufsCongelada, bufs278, bufs051,
      cicloId, cicloNumero:numero, dataAbertura, dataPrevistaTermino,
      prioridadeConfig: IR.prioridadeConfig
    }, [...(buf390 ? [buf390] : []), ...bufs843, ...bufsCongelada, ...bufs278, ...bufs051]);
  }catch(err){
    IR.processing=false; irShowToast('Erro ao ler arquivos: '+err.message, true); irRenderView(); _fim(false);
  }
  })();
  return _p;
}
// Botão PROCESSAR CICLO da importação manual: lê os campos da tela e delega.
async function irProcessar(){
  const f = IR.files;
  const numero = parseInt(document.getElementById('ir-inp-ciclo').value, 10);
  const dataAbertura = document.getElementById('ir-inp-abertura').value;
  const dataPrevistaTermino = document.getElementById('ir-inp-termino').value;
  return irProcessarCiclo({
    numero, dataAbertura, dataPrevistaTermino, f390:f.f390,
    files843:f.f843, filesCong:f.fCong, files278:f.f278, files051:f.f051,
    limparFiles:true, abrirDashboard:true
  });
}
function irUpdateProgressUI(){
  const stageEl = document.querySelector('.progress-stage');
  const fillEl = document.querySelector('.progress-fill');
  if(stageEl && fillEl){ stageEl.textContent = IR.progress.stage; fillEl.style.width = IR.progress.pct+'%'; }
  else irRenderView();
}
function irUpdateProgressUI410(){
  const stageEl = document.querySelector('.progress-stage');
  const fillEl = document.querySelector('.progress-fill');
  if(stageEl && fillEl){ stageEl.textContent = IR.net410Progress.stage; fillEl.style.width = IR.net410Progress.pct+'%'; }
  else irRenderView();
}

/* ============================================================
   DASHBOARD EXECUTIVO
   ============================================================ */
function irKpiTile(icon, val, label, cls, hint){
  // Valores longos (ex.: "R$ 114.927.853,46") quebravam no meio do número com o
  // tamanho de fonte padrão — reduz a fonte quando o texto passa de um limiar, em vez
  // de deixar o overflow-wrap partir dígitos no meio.
  // Limiares medidos no navegador: na largura de tela mais apertada a tile util fica
  // com ~84px, e a fonte mono 800 ocupa ~10,2px/char a 17px, ~8,4 a 14px, ~7,2 a 12px.
  // Dai os cortes abaixo — sem eles o numero quebrava no meio (ex.: "1.170.9 / 41").
  const tamanho = String(val).replace(/<[^>]*>/g,'').length;
  const numCls = tamanho>12 ? 'num-xs' : (tamanho>10 ? 'num-sm' : (tamanho>8 ? 'num-md' : ''));
  return `<div class="kpi-tile"><div class="kt-icon">${icon}</div><div class="num mono ${numCls} ${cls||''}">${val}</div><div class="label">${label}</div>${hint?`<div class="meta-hint">${hint}</div>`:''}</div>`;
}
function irKpiBlock(theme, icon, title, tilesHtml){
  return `<div class="kpi-block theme-${theme}">
    <div class="kpi-block-header"><span class="bh-icon">${icon}</span>${title}</div>
    <div class="kpi-block-body">${tilesHtml}</div>
    <span class="rivet tl"></span><span class="rivet tr"></span><span class="rivet bl"></span><span class="rivet br"></span>
  </div>`;
}
const IR_INDICADORES_VERSION = 34; // mantido em sincronia com worker.js
/* Versão do app, em sincronia com o CACHE_VERSION do sw.js. Ela vai na URL do
   Worker porque o navegador guarda js/worker.js no cache HTTP por conta própria:
   depois de um deploy, a página já vinha nova e o Worker continuava sendo o
   antigo, então o ciclo era reprocessado com o motor velho e o número não mudava.
   Com a versão na query, cada deploy é uma URL nova e o cache não alcança. */
const IR_APP_VERSION = 'v354';
function irNovoWorker(){ return new Worker('js/worker.js?v=' + IR_APP_VERSION); }
/* Ciclo calculado por um motor antigo é recalculado sozinho, com os dados que já
   estão no navegador.

   Os indicadores ficam gravados por ciclo. Quando uma regra de cálculo muda, o
   número na tela continua o da régua velha até alguém lembrar de reprocessar a
   planilha — e nada na tela diz isso. Como a base congelada, as contagens e as
   divergências estão no IndexedDB, dá pra refazer a conta sem pedir o arquivo. */
async function irRecalcularSeMotorAntigo(){
  if(IR._recalculando) return;
  /* Todos os ciclos, não só o aberto. A acurácia anual e o comparativo somam os
     indicadores gravados de cada ciclo: se um ciclo continuasse na régua antiga,
     o número do ano seria uma mistura de duas réguas — pior que um número velho,
     porque não dá pra saber de qual regra ele veio. O ciclo ativo vai primeiro,
     que é o que está na tela. */
  const pendentes = [];
  for(const c of (IR.ciclos||[])){
    const ind = await irGetIndicadores(c.id);
    if(ind && (ind._v !== IR_INDICADORES_VERSION || (ind.obsInv||'AIR') !== irInvObsChave())) pendentes.push(c);
  }
  if(!pendentes.length) return;
  const ativoId = (IR.cicloAtivo||{}).id;
  pendentes.sort((a,b)=> (b.id===ativoId) - (a.id===ativoId));
  IR._recalculando = true;
  irShowToast('Regra de cálculo mudou — recalculando '+pendentes.length+' ciclo(s)...');
  let falhou = 0;
  for(const c of pendentes){
    const ok = await irRecalcularCiclo(c.id);
    if(!ok) falhou++;
    if(c.id === ativoId){
      // Atualiza a tela assim que o ciclo aberto fica pronto, sem esperar o resto.
      IR.indicadores = await irGetIndicadores(c.id);
      irRenderView();
    }
  }
  IR.comparativoCiclos = null;
  await irCarregarComparativoCiclos();
  IR._recalculando = false;
  irRenderView();
  irShowToast(falhou
    ? (pendentes.length-falhou)+' ciclo(s) recalculado(s); '+falhou+' sem dados salvos — reprocesse na Importação.'
    : 'Ciclo(s) recalculado(s).', !!falhou);
}
function irRecalcularCiclo(cicloId){
  return new Promise(resolve=>{
    const w = irNovoWorker();
    w.onmessage = (e)=>{
      const m = e.data;
      if(m.type === 'doneRecalculo'){ w.terminate(); resolve(true); }
      else if(m.type === 'erroRecalculo'){ w.terminate(); resolve(false); }
    };
    w.onerror = ()=>{ w.terminate(); resolve(false); };
    w.postMessage({type:'recalcular', cicloId});
  });
}
// Versão no rodapé do menu: sem ela não dá pra saber, olhando a tela, se o
// navegador está com a build nova depois de um deploy.
function irMostrarVersao(){
  const el = document.getElementById('sidebarVersao');
  if(el) el.textContent = IR_APP_VERSION + ' · motor ' + IR_INDICADORES_VERSION;
}
// Filtro de data — só afeta a Produtividade, por isso fica logo acima do gráfico
// dela em vez de junto com o seletor de Ciclo (que é global pro Dashboard inteiro).
function irRenderDashDateFilterBar(){
  return `<div class="panel dash-filter-bar">
    <div class="dash-filter-group">
      <label>Período</label>
      <input type="date" value="${irEsc(IR.prodFilters.de)}" onchange="irProdSetFilter('de', this.value)">
      <span class="dash-filter-sep">–</span>
      <input type="date" value="${irEsc(IR.prodFilters.ate)}" onchange="irProdSetFilter('ate', this.value)">
      ${(IR.prodFilters.de||IR.prodFilters.ate) ? `<button class="btn-link" onclick="irProdSetFilter('de','');IR.prodFilters.ate='';irRenderView();">Limpar</button>` : ''}
    </div>
    <div class="dash-filter-group dash-filter-scope">
      <label>Aplicar período em</label>
      <button type="button" class="dash-filter-chip ${IR.dashFilters.applyProdDate?'active':''}" onclick="irToggleDashDateScope('applyProdDate')">Produtividade</button>
    </div>
  </div>`;
}
/* ============================================================
   DASHBOARD EXECUTIVO — layout "E1" (foto do CD no topo, cartões brancos
   sobrepostos, faixa com os demais indicadores e os painéis do ciclo).
   Todos os números vêm de IR.indicadores — os mesmos 12 da aba Indicadores.
   ============================================================ */
// Barra dos cartões de acurácia: escala de 90% a 100% (de 0 a 100 as três
// barras ficavam praticamente do mesmo tamanho e não diziam nada).
function irDxPos(v){ return Math.max(2, Math.min(100, ((v||0)-0.90)/0.10*100)).toFixed(1)+'%'; }
// Ciclo imediatamente anterior ao ativo (qualquer ano), pro "▲/▼ p.p." dos cartões.
function irDxCicloAnterior(){
  const c = IR.cicloAtivo;
  if(!c || !IR.comparativoCiclos) return null;
  const ant = IR.comparativoCiclos
    .filter(p => p.ind && irCicloOrdem(p.ciclo) < irCicloOrdem(c))
    .sort((a,b)=>irCicloOrdem(b.ciclo)-irCicloOrdem(a.ciclo))[0];
  return ant ? ant.ind : null;
}
function irDxDelta(atual, anterior){
  if(atual==null || anterior==null) return '';
  const d = (atual-anterior)*100;
  const cls = d>=0 ? 'up' : 'down';
  return `<span class="dx-delta ${cls}" title="vs. ciclo anterior">${d>=0?'▲':'▼'} ${irFmtNum(Math.abs(d),1)} p.p.</span>`;
}
function irDxCard(rot, v, opts){
  const naMeta = opts.meta!=null ? v>=opts.meta : null;
  const chip = naMeta==null ? (opts.chip?`<span class="dx-chip neutro">${opts.chip}</span>`:'')
    : `<span class="dx-chip ${naMeta?'ok':'nok'}">${naMeta?'Na meta':'Abaixo da meta'}</span>`;
  const largura = opts.meta!=null ? irDxPos(v) : (Math.max(0,Math.min(1,v||0))*100).toFixed(1)+'%';
  return `<article class="dx-card">
    <div class="dx-card-top"><span class="dx-card-rot">${irEsc(rot)}</span>${chip}</div>
    <div class="dx-card-val"><span class="dx-num ${naMeta===false?'bad':''}">${irFmtPct(v)}</span>${opts.delta||''}</div>
    <div class="dx-bar"><i style="width:${largura};background:${opts.cor};"></i>${opts.meta!=null?`<b style="left:${irDxPos(opts.meta)};"></b>`:''}</div>
    <span class="dx-card-hint">${opts.hint||''}</span>
  </article>`;
}
function irRenderDashboard(){
  const ind = IR.indicadores;
  if(!ind) return irEmptyState('Sem indicadores', 'Processe o ciclo na Importação.', "irSwitchTab('importacao')", 'Ir para Importação');
  if(IR.comparativoCiclos===null) irCarregarComparativoCiclos(); // async — re-renderiza quando chegar
  const meta = ind.meta;
  const ant = irDxCicloAnterior();
  // Base das acurácias = SALDO DO SISTEMA (rodada 1), não o total contado — sem
  // mostrar a base, 1 − divergentes ÷ contadas não reproduz o número do cartão.
  const metaTxt = 'meta '+irFmtPct(meta);
  const basePecas = ind.pecasSaldoLogico ? ' · base '+irFmtInt(ind.pecasSaldoLogico)+' pç' : '';
  const baseLocal = ' · base '+irFmtInt(ind.locaisContadosAcuracia!=null?ind.locaisContadosAcuracia:ind.locaisContadosTotal)+' locais';
  const baseValor = ind.valorSaldoLogico ? ' · base '+irFmtMoneyCompact(ind.valorSaldoLogico) : '';
  const cards = [
    irDxCard('Acurácia Peças', ind.acuraciaPecas, {meta, cor:'var(--dx-pecas)', delta:irDxDelta(ind.acuraciaPecas, ant&&ant.acuraciaPecas), hint:metaTxt+basePecas}),
    irDxCard('Acurácia Local', ind.acuraciaLocal, {meta, cor:'var(--dx-local)', delta:irDxDelta(ind.acuraciaLocal, ant&&ant.acuraciaLocal), hint:metaTxt+baseLocal}),
    irDxCard('Acurácia Valor', ind.acuraciaValor, {meta, cor:'var(--dx-valor)', delta:irDxDelta(ind.acuraciaValor, ant&&ant.acuraciaValor), hint:metaTxt+baseValor}),
    irDxCard('Andamento do Ciclo', ind.andamentoCiclo, {cor:'var(--orange)',
      chip: ind.diasRestantes==null ? '' : irFmtInt(ind.diasRestantes)+' dias restantes',
      hint: irFmtInt(ind.locaisConcluidos)+' de '+irFmtInt(ind.locaisCongelados)+' locais concluídos'})
  ].join('');
  const tile = (rot, val, hint, cls) => `<div class="dx-tile"><span class="dx-tile-rot">${irEsc(rot)}</span><span class="dx-tile-val ${cls||''}">${val}</span><span class="dx-tile-hint">${hint}</span></div>`;
  const faixa = [
    tile('Peças Contadas', irFmtInt(ind.pecasContadas), 'valor '+irFmtMoneyCompact(ind.valorFisicoTotal)),
    tile('Itens Contados', irFmtInt(ind.itensContados), 'local × item'),
    tile('Peças Divergentes', irFmtInt(ind.pecasDivergentes), 'valor '+irFmtMoneyCompact(ind.valorDivergenteAbsoluto), 'bad'),
    tile('Itens Divergentes', irFmtInt(ind.itensDivergentes), irFmtInt(ind.locaisDivergentes||0)+' locais', 'bad'),
    tile('Recontagens', irFmtInt(ind.qtdRecontagens), 'cancelamento '+irFmtPct(ind.taxaCancelamento||0)),
    tile('Tempo Médio', irFmtNum(ind.tempoMedioContagemMin,1)+' min', 'por contagem'),
    tile('Dias Restantes', ind.diasRestantes===null?'—':irFmtInt(ind.diasRestantes), 'dias úteis'),
    tile('Eficiência', irFmtPct(ind.eficiencia), 'qualidade × velocidade', ind.eficiencia>=0.8?'good':(ind.eficiencia<0.5?'bad':''))
  ].join('');
  return `<div class="dx">
    <section class="dx-hero">
      <div class="dx-hero-in">
        <div class="dx-marca">
          <span class="brand-logo dx-logo" aria-hidden="true"><img src="brand/Logo_LDM_icon.png" alt=""></span>
          <div class="dx-marca-txt"><b>Oficina LDM</b><span>Inventário Rotativo · CD Cajamar</span></div>
        </div>
        <div class="dx-hero-row">
          <div class="dx-hero-tit">
            <h2>Dashboard Inventário</h2>
            <span class="dx-tag">Loja do Mecânico · Lugar de quem faz</span>
            ${irDashAtualizacaoTxt()}
          </div>
        </div>
      </div>
    </section>
    <div class="dx-body">
      <section class="dx-cards">${cards}</section>
      <section class="dx-faixa">${faixa}</section>
      <div class="bi-grid-2 dx-grid-mensal">
        ${irRenderAcuraciaMensalPanel()}
        ${irRenderStatusInventarioPanel(ind)}
      </div>
      ${irRenderCiclosCards()}
      ${irRenderLogTablePanel(ind)}
      ${irRenderContadosPorDiaPanel(ind)}
      ${irRenderDivergentesPorDiaPanel(ind)}
      <div class="dx-report"><button type="button" class="dx-report-bt" onclick="irGerarRelatorioEmail()" title="Gera a imagem do boletim do ciclo e abre o e-mail com os destinatários salvos em Configurações">✉ Report</button></div>
    </div>
  </div>`;
}
/* Aba Produtividade: a seção que antes ficava no fim do Dashboard (assertividade +
   indicadores de produtividade). O layout antigo da aba (irRenderProdutividade) fica sem uso. */
function irRenderProdutividadeAba(){
  return `<div class="dx">
    <section class="dx-secao dx-secao-aba">
      <div class="dx-secao-h"><span class="dx-secao-traco"></span><h2>Produtividade</h2></div>
      <div class="dx-secao-corpo">
        ${irRenderDashProdSecao()}
      </div>
    </section>
  </div>`;
}
/* ============================================================
   ASSERTIVIDADE DAS CONTAGENS POR COLABORADOR
   A rodada 1 é o sistema (saldo lógico), não uma pessoa. Cada contagem física
   (rodada 2 em diante) é julgada contra a quantidade ACEITA do item no local:
   a da rodada final, desde que ela tenha sido confirmada por outra rodada
   (o sistema ou outra contagem chegou ao mesmo número). Acertou = contou o
   mesmo que a quantidade aceita. Item × local sem confirmação (a última
   contagem não bateu com nada) fica de fora — não dá pra saber quem errou.
   Exemplos (sistema → contagens):
     10 → 10            : 1ª contagem acertou (bateu com o sistema)
     10 → 8 → 8         : as duas acertaram (sistema estava errado)
     10 → 8 → 10        : a 1ª errou, a 2ª acertou
   ============================================================ */
const IR_ASSERT_MIN = 30; // contagens mínimas para entrar no ranking
function irAssertividade(){
  const cid = (IR.cicloAtivo||{}).id;
  if(!cid || IR._cicloPesadoId !== cid) return null;
  if(IR._assertCache && IR._assertCache.cid===cid && IR._assertCache.n===IR.contagens.length && IR._assertCache.v===IR._prodExclVer) return IR._assertCache.r;
  const grupos = new Map(); // local|item -> Map(rodada -> {q, u})
  for(const c of IR.contagens||[]){
    if(!c.item) continue;
    const k = c.local+'|'+c.item;
    let g = grupos.get(k); if(!g){ g = new Map(); grupos.set(k, g); }
    g.set(c.idConferencia, {q:c.qtFis||0, u:c.usuario||'', d:irDiaDaContagem(c)});
  }
  const porUsuario = new Map();
  let julgadas = 0, acertos = 0, inconclusivos = 0;
  for(const g of grupos.values()){
    const rodadas = Array.from(g.keys()).sort((a,b)=>a-b);
    const fisicas = rodadas.filter(r=>r>=2);
    if(!fisicas.length) continue;
    const ult = rodadas[rodadas.length-1];
    const aceita = g.get(ult).q;
    // Confirmada: alguma rodada anterior (sistema incluído) chegou ao mesmo número.
    const confirmada = rodadas.some(r=>r!==ult && g.get(r).q===aceita);
    if(!confirmada){ inconclusivos++; continue; }
    for(const r of fisicas){
      const {q, u, d} = g.get(r);
      if(!u) continue;
      if(typeof irProdUsuarioConta==='function' && !irProdUsuarioConta(u, d)) continue; // quem não conta na produtividade
      const certo = q===aceita;
      const pu = porUsuario.get(u) || {usuario:u, contagens:0, acertos:0};
      pu.contagens++; if(certo) pu.acertos++;
      porUsuario.set(u, pu);
      julgadas++; if(certo) acertos++;
    }
  }
  const lista = Array.from(porUsuario.values()).map(p=>({...p, erros:p.contagens-p.acertos, pct:p.contagens?p.acertos/p.contagens:0}));
  const r = {lista, julgadas, acertos, inconclusivos, pct: julgadas?acertos/julgadas:null};
  IR._assertCache = {cid, n:(IR.contagens||[]).length, v:IR._prodExclVer, r};
  return r;
}
function irRenderAssertividadePanel(){
  const a = irAssertividade();
  const head = `<div class="dx-panel-h"><h3>Assertividade das contagens</h3>
    <div class="cmp-legend"><span><span class="cmp-dot" style="background:var(--success);"></span>acertou</span><span><span class="cmp-dot" style="background:var(--danger);"></span>errou</span><span><span class="dx-meta-leg"></span>meta 97%</span></div></div>`;
  if(!a) return `<div class="panel" id="dxAssert">${head}<p class="field-hint">Carregando as contagens do ciclo...</p></div>`;
  if(!a.julgadas) return `<div class="panel" id="dxAssert">${head}<p class="field-hint">Ainda não há contagens físicas confirmadas neste ciclo.</p></div>`;
  const meta = IR_META_ACURACIA;
  const ranking = a.lista.filter(p=>p.contagens>=IR_ASSERT_MIN).sort((x,y)=> y.pct-x.pct || y.contagens-x.contagens);
  const poucas = a.lista.length - ranking.length;
  const mx = Math.max(1, ...ranking.map(p=>p.contagens));
  const lin = (p, i) => `<div class="as-lin" title="${irEsc(p.usuario)}: ${irFmtInt(p.acertos)} de ${irFmtInt(p.contagens)} contagens certas">
      <span class="as-pos">${i+1}</span>
      <span class="as-nome">${irEsc(p.usuario)}</span>
      <div class="as-bar"><i class="ok" style="width:${(p.acertos/mx*100).toFixed(1)}%;"></i><i class="nok" style="width:${(p.erros/mx*100).toFixed(1)}%;"></i></div>
      <span class="as-qt">${irFmtInt(p.contagens)} <small>cont.</small></span>
      <span class="as-pct ${p.pct>=meta?'good':'bad'}">${irFmtPct(p.pct)}</span>
    </div>`;
  const melhor = ranking[0];
  return `<div class="panel as-panel" id="dxAssert">
    ${head}
    <div class="as-topo">
      <div class="as-kpi"><span>Assertividade geral</span><b class="${a.pct>=meta?'good':'bad'}">${irFmtPct(a.pct)}</b><small>${irFmtInt(a.acertos)} de ${irFmtInt(a.julgadas)} contagens certas</small></div>
      ${melhor?`<div class="as-kpi"><span>Mais efetivo</span><b>${irEsc(melhor.usuario)}</b><small>${irFmtPct(melhor.pct)} em ${irFmtInt(melhor.contagens)} contagens</small></div>`:''}
      <div class="as-kpi"><span>Colaboradores no ranking</span><b>${irFmtInt(ranking.length)}</b><small>com ${IR_ASSERT_MIN}+ contagens no ciclo</small></div>
    </div>
    <div class="as-lista">${ranking.map(lin).join('')}</div>
    <p class="field-hint" style="margin-top:8px;">Contagem certa = bateu com a quantidade aceita do item no local (a final, confirmada pelo sistema ou por outra contagem). A 1ª rodada é o sistema e não entra. ${a.inconclusivos?irFmtInt(a.inconclusivos)+' item(ns) sem confirmação ficaram de fora.':''}${poucas?' '+irFmtInt(poucas)+' colaborador(es) com menos de '+IR_ASSERT_MIN+' contagens não aparecem.':''}</p>
  </div>`;
}
/* Acurácia mensal em LINHAS — um ponto por mês do ano do ciclo ativo, somando
   todos os ciclos daquele ano (cada ciclo traz ind.porMes do motor). A % do mês
   é recalculada dos totais (divergente ÷ base), não média de percentuais. */
function irAcuraciaMensalDoAno(){
  const c = IR.cicloAtivo;
  const ano = c ? irCicloAno(c) : null;
  const fontes = (IR.comparativoCiclos||[])
    .filter(p => p.ind && irCicloAno(p.ciclo)===ano)
    .map(p => (c && p.ciclo.id===c.id) ? IR.indicadores : p.ind);
  if(IR.indicadores && !(IR.comparativoCiclos||[]).some(p=>c && p.ciclo.id===c.id)) fontes.push(IR.indicadores);
  const mapa = new Map();
  for(const ind of fontes){
    for(const m of (ind && ind.porMes) || []){
      if(ano && String(m.mes).slice(0,4)!==String(ano)) continue;
      const g = mapa.get(m.mes) || {mes:m.mes, pb:0, pd:0, vb:0, vd:0, lb:0, ld:0};
      g.pb += (m.pecasSaldoLogico || m.pecasContadas || 0); g.pd += m.pecasDivergentes||0;
      g.vb += (m.valorSaldoLogico || m.valorContado || 0);  g.vd += m.valorDivergente||0;
      g.lb += m.locaisContados||0; g.ld += m.locaisDivergentes||0;
      mapa.set(m.mes, g);
    }
  }
  const acc = (b,d) => b>0 ? Math.max(0, 1-d/b) : null;
  return {ano, rows: Array.from(mapa.values()).sort((a,b)=>a.mes.localeCompare(b.mes))
    .map(g => ({mes:g.mes, pecas:acc(g.pb,g.pd), local:acc(g.lb,g.ld), valor:acc(g.vb,g.vd)}))};
}
/* Gráfico de Acurácia mensal (modelo "A8" aprovado): linhas com o nome e o
   último valor na ponta de cada uma, meta tracejada clara, mês sem o ano no
   eixo e balão com o detalhe ao passar o mouse no ponto. Cores padrão do app:
   Peças laranja, Local azul, Valor preto. */
const IR_MES_NOME = ['Janeiro','Fevereiro','Março','Abril','Maio','Junho','Julho','Agosto','Setembro','Outubro','Novembro','Dezembro'];
function irMesCurto(mes){ const i = parseInt(String(mes||'').slice(5,7),10)-1; return IR_MES_ABREV[i] || String(mes||''); }
const IR_ACC_SERIES = [['pecas','Peças','var(--dx-pecas)'],['local','Local','var(--dx-local)'],['valor','Valor','var(--dx-valor)']];
function irBuildAcuraciaLinhasSvg(rows, meta, W){
  W = W || 560; const H = 290, padL = 40, padR = 24, padT = 14, padB = 30;
  const plotW = W-padL-padR, plotH = H-padT-padB;
  const vals = rows.flatMap(r=>[r.pecas,r.local,r.valor]).filter(v=>v!=null);
  // Eixo começa logo abaixo do menor valor — de 0 a 100 as linhas ficariam
  // coladas no topo e a distância até a meta sumiria.
  const menor = Math.min(meta, ...vals);
  let min = menor >= 0.95 ? Math.floor((menor-0.01)*100)/100 : Math.floor((menor-0.005)*20)/20;
  min = Math.max(0, Math.min(min, 0.95));
  const y = v => padT + (1-(Math.max(min,v)-min)/(1-min))*plotH;
  const n = rows.length;
  const x = i => n<=1 ? padL+plotW/2 : padL + i*(plotW/(n-1));
  const passo = (1-min) > 0.25 ? 0.10 : ((1-min) > 0.1 ? 0.05 : 0.01);
  let grid = '';
  for(let t=1; t>=min-1e-9; t-=passo){
    const yy = y(t).toFixed(1);
    grid += `<line x1="${padL}" y1="${yy}" x2="${W-padR}" y2="${yy}" class="dx-ln-grid"/>
      <text x="${padL-8}" y="${(+yy+4).toFixed(1)}" text-anchor="end" class="dx-ln-ax">${Math.round(t*100)}%</text>`;
  }
  const metaY = y(meta).toFixed(1);
  const linhas = IR_ACC_SERIES.map(([k,rot,cor])=>{
    const pts = rows.map((r,i)=>r[k]==null?null:[x(i), y(r[k]), r]).filter(Boolean);
    if(!pts.length) return '';
    const d = pts.map((p,i)=>(i?'L':'M')+p[0].toFixed(1)+' '+p[1].toFixed(1)).join(' ');
    return `<path d="${d}" fill="none" style="stroke:${cor}" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round"/>
      ${pts.map(p=>`<circle cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="4.5" style="fill:${cor}" class="dx-ln-pt"
        onmouseenter="irAccTip(event,'${p[2].mes}','${k}',${p[2][k]},${meta})" onmousemove="irMoveDiaTooltip(event)" onmouseleave="irHideDiaTooltip()"></circle>`).join('')}`;
  }).join('');
  const xl = rows.map((r,i)=>`<text x="${x(i).toFixed(1)}" y="${H-8}" text-anchor="middle" class="dx-ln-ax dx-ln-mes">${irMesCurto(r.mes)}</text>`).join('');
  return `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" class="dx-ln" role="img" aria-label="Acurácia mensal de peças, local e valor">
    ${grid}
    <line x1="${padL}" y1="${metaY}" x2="${W-padR}" y2="${metaY}" class="dx-ln-meta"/>
    ${linhas}${xl}
  </svg>`;
}
// Balão do ponto: mês por extenso · indicador, valor e distância da meta.
function irAccTip(ev, mes, k, v, meta){
  const tt = document.getElementById('irChartTooltip');
  if(!tt) return;
  const rot = ({pecas:'Peças', local:'Local', valor:'Valor'})[k] || k;
  const i = parseInt(String(mes).slice(5,7),10)-1;
  const d = (v-meta)*100;
  const st = d >= 0 ? `<span class="good">na meta</span>` : `<span class="bad">${irFmtNum(-d,1)} p.p. abaixo da meta</span>`;
  tt.innerHTML = `<div class="ct-title">${irEsc((IR_MES_NOME[i]||mes)+' · '+rot)}</div>
    <div class="dx-tip-v">${irFmtPct(v)}</div><div class="dx-tip-s">${st} · meta ${irFmtNum(meta*100,0)}%</div>`;
  tt.classList.remove('hidden');
  irMoveDiaTooltip(ev);
}
function irRenderAcuraciaMensalPanel(){
  const meta = (IR.indicadores && IR.indicadores.meta) || IR_META_ACURACIA;
  const {ano, rows} = irAcuraciaMensalDoAno();
  if(!rows.length){
    const msg = IR.comparativoCiclos===null ? 'Carregando acurácia mensal...' : 'Sem contagem concluída por mês — reprocesse o ciclo na Importação.';
    return `<div class="panel"><h3>Acurácia mensal</h3><p class="field-hint">${irEsc(msg)}</p></div>`;
  }
  const ac = irAcuraciaDoAno(ano);
  // Resumo do ano ao lado do gráfico: acumulado (mesma conta do resto do app) e
  // em quantos meses o indicador fechou na meta.
  const resumo = [['pecas','Peças','var(--dx-pecas)', ac&&ac.pecas],['local','Local','var(--dx-local)', ac&&ac.locais],['valor','Valor','var(--dx-valor)', ac&&ac.valor]]
    .map(([k,rot,cor,v])=>{
      const comDado = rows.filter(r=>r[k]!=null);
      const naMeta = comDado.filter(r=>r[k]>=meta).length;
      return `<div class="dx-ano" style="border-left-color:${cor};">
        <span class="dx-ano-rot">${rot}</span>
        <span class="dx-ano-v ${v!=null && v<meta?'bad':''}">${v==null?'—':irFmtPct(v)}</span>
        <span class="dx-ano-h">${naMeta} de ${comDado.length} ${comDado.length===1?'mês':'meses'} na meta</span>
      </div>`;
    }).join('');
  return `<div class="panel dx-mensal">
    <div class="dx-panel-h"><h3>Acurácia mensal</h3>
      <div class="cmp-legend"><span><span class="dx-meta-leg"></span>Meta ${irFmtNum(meta*100,0)}%</span></div>
    </div>
    <div class="dx-mensal-corpo">
      <div class="dx-mensal-graf">${irFluid("mensal", w=>irBuildAcuraciaLinhasSvg(rows, meta, w), 290)}</div>
      <div class="dx-mensal-ano">${resumo}</div>
    </div>
    ${irRenderTotaisAnoAcc(ac)}
  </div>`;
}
/* Totais do ano abaixo do gráfico (modelo "T1"): por indicador, o inventariado
   (base da acurácia) e o divergente, com a barra na proporção real. Mesmos
   totais de irAcuraciaDoAno — o % aqui é exatamente 100% − acurácia do ano. */
function irRenderTotaisAnoAcc(ac){
  if(!ac) return '';
  const linhas = [
    ['Peças','var(--dx-pecas)', ac.pecasBase, ac.pecasDivergentes, irFmtInt],
    ['Local','var(--dx-local)', ac.locaisBase, ac.locaisDivergentes, irFmtInt],
    ['Valor','var(--dx-valor)', ac.valorBase, ac.valorDivergente, irFmtMoneyCompact]
  ].filter(([,,base])=>base!=null && base>0).map(([rot,cor,base,div,fmt])=>{
    const p = Math.max(0, Math.min(1, (div||0)/base));
    return `<div class="dx-tot">
      <span class="dx-tot-rot" style="color:${cor};">${rot}</span>
      <div class="dx-tot-n"><span>Inventariado</span><b>${fmt(base)}</b></div>
      <div class="dx-tot-n"><span>Divergente</span><b class="bad">${fmt(div||0)}</b></div>
      <div class="dx-tot-bar"><i style="background:${cor};"></i><em style="width:${(p*100).toFixed(2)}%;"></em></div>
      <span class="dx-tot-p">${irFmtPct(p)}</span>
    </div>`;
  }).join('');
  return linhas ? `<div class="dx-totais">${linhas}</div>` : '';
}
/* ============================================================
   Acurácia mensal — Peças, Locais e Valor (modelo "A3" aprovado)
   Por mês: duas colunas na MESMA escala (contado x divergente) e, no rodapé,
   uma faixa 95%→100% com a marca da meta mostrando a acurácia do mês.
   Cada métrica usa a cor padrão do Dashboard (Peças laranja, Locais azul,
   Valor grafite); a coluna de divergência usa o vermelho de alerta — no caso
   de Peças, um vermelho mais escuro, porque o laranja padrão e o vermelho
   padrão são indistinguíveis lado a lado (inclusive para daltônicos).
   ============================================================ */
/* rotContado de Peças/Valor mostra o SISTÊMICO (base da acurácia: 1 − divergente ÷
   sistêmico), não a física contada — senão a % não bate com as duas barras visíveis
   (pedido explícito do usuário, que reparou a conta não fechando com "contado" na
   tela). Peças/Valor físico contado continua disponível nos KPIs do topo e nas
   tabelas por Rua/Log. Locais não muda: a base da Acurácia Local já É o total de
   locais contados, sem número escondido. */
const IR_MES_ABREV = ['jan','fev','mar','abr','mai','jun','jul','ago','set','out','nov','dez'];
function irMesLabel(mes){
  const [a,m] = String(mes||'').split('-');
  const i = parseInt(m,10)-1;
  return (IR_MES_ABREV[i]||m||'?')+'/'+String(a||'').slice(2);
}
// Total do período = soma bruta dos meses, não média das % mensais (mesma
// metodologia ponderada por volume usada no resto do app — ver irCalcLogTotal).
function irEvolucaoMensalTotal(rows, cfg, fmtVal){
  const totalContado = rows.reduce((s,r)=>s+(r.contado||0),0);
  const totalDivergente = rows.reduce((s,r)=>s+(r.divergente||0),0);
  const totalAcuracia = totalContado>0 ? Math.max(0,1-totalDivergente/totalContado) : null;
  return `<p class="field-hint mes-total">Total do período: ${irEsc(cfg.rotContado)} ${irEsc(fmtVal(totalContado))} · ${irEsc(cfg.rotDiv)} ${irEsc(fmtVal(totalDivergente))} · Acurácia ${totalAcuracia==null?'—':irFmtPct(totalAcuracia)}</p>`;
}
// Impacto de locais que tiveram trabalho de campo iniciado (Data Início Contagem
// preenchida na 843) e terminaram CANCELADOS — o colaborador foi lá, começou a contar,
// mas foi interrompido (ex.: precisava coletar) e o local não fechou naquela rodada.
// Pedido explícito do usuário: quantificar o tempo perdido pra levar pra conversa com
// quem pede a interrupção ("perdemos X horas porque pediram pra cancelar o local").
function irRenderCancelamentoImpactoPanel(ind){
  const tentativas = ind.tentativasCanceladas||0;
  if(!tentativas) return '';
  const comHorario = ind.sessoesComHorarioRegistrado||0;
  const afetados = ind.locaisComCancelamento||0;
  const bateram = ind.locaisCanceladosAposBater||0;
  const horas = ind.horasPerdidasCancelamento||0;
  const diasPerdidos = horas/8;
  // Dias úteis já decorridos do ciclo — serve pra traduzir os dias perdidos em
  // "quantas pessoas em tempo integral isso consumiu" no mesmo período.
  const c = IR.cicloAtivo;
  const hoje = new Date();
  const diasDecorridos = (c && c.dataAbertura)
    ? irDiasUteisEntre(new Date(c.dataAbertura+'T12:00:00'), hoje) : null;
  const pessoasEquivalentes = (diasDecorridos>0) ? diasPerdidos/diasDecorridos : null;
  // Quatro números, não doze. Os outros — tentativas, média por tentativa, sem
  // horário, cobertura da medição, pessoas equivalentes — são aferição do próprio
  // indicador, não o indicador: interessam quando se duvida do número, e aí se
  // olha na aba Indicadores.
  return `<div class="panel">
    <h3>Impacto de cancelamentos</h3>
    <div class="kpi-blocks">
      ${irKpiBlock('black','⏱️','Cancelamento por interrupção',
        irKpiTile('📍', irFmtInt(ind.locaisComCancelamento||0), 'Locais Afetados', '', '') +
        irKpiTile('📊', irFmtPct(ind.taxaCancelamento||0), 'Taxa', (ind.taxaCancelamento||0)>0.1?'bad':'', 'sobre os locais do ciclo') +
        irKpiTile('💥', irFmtInt(bateram), 'Contagem Jogada Fora', bateram>0?'bad':'', 'bateu e foi cancelada') +
        irKpiTile('📅', horas?irFmtNum(diasPerdidos,1)+' dias':'—', 'Produtividade Perdida', '', 'jornada de 8h')
      )}
    </div>
  </div>`;
}

/* Quantos itens divergiram em peça sem preço encontrado. Era uma tabela inteira
   no Dashboard; virou uma linha na Importação, que é onde se resolve — o
   problema é de base (SIGEQ278/ZBIQ0051), não de inventário. Componentes "N" da
   051 não entram: são zerados por design, não é lacuna de dado. */
function irItensSemPrecoResumo(){
  const ind = IR.indicadores;
  if(!ind) return null;
  const total = ind.itensSemPrecoTotal || (ind.itensSemPreco||[]).length || 0;
  return total > 0 ? total : null;
}
/* Meta diária de posições contadas. Usada no gráfico de Contados por Dia (linha
   da meta) e no calendário. Estava logo antes do calendário e foi removida sem
   querer junto com a tabela de itens sem preço na v148 — como os dois painéis só
   tocam nela quando existe contagem por dia, a falta só aparecia com dado real. */
const IR_META_DIARIA = 962;
function irRenderCalendarioPanel(ind){
  const rows = ind.contadosPorDia||[];
  if(!rows.length) return '';
  const porDia = new Map(rows.map(r=>[r.dia, r.total]));
  const meses = Array.from(new Set(rows.map(r=>r.dia.slice(0,7)))).sort();
  if(IR.calMesIdx===undefined || IR.calMesIdx===null) IR.calMesIdx = meses.length-1;
  IR.calMesIdx = Math.max(0, Math.min(meses.length-1, IR.calMesIdx));
  const mes = meses[IR.calMesIdx];
  const diasSemana = ['Dom','Seg','Ter','Qua','Qui','Sex','Sáb'];
  const [ano, mesNum] = mes.split('-').map(Number);
  const primeiroDia = new Date(ano, mesNum-1, 1);
  const ultimoDia = new Date(ano, mesNum, 0).getDate();
  const offset = primeiroDia.getDay();
  const cells = [];
  for(let i=0;i<offset;i++) cells.push('<div class="ir-cal-cell filler"></div>');
  for(let d=1; d<=ultimoDia; d++){
    const diaStr = mes+'-'+String(d).padStart(2,'0');
    const total = porDia.get(diaStr);
    if(total===undefined){
      cells.push(`<div class="ir-cal-cell neutral"><div class="cal-day">${d}</div></div>`);
    } else {
      const bateu = total>=IR_META_DIARIA;
      cells.push(`<div class="ir-cal-cell ${bateu?'good':'bad'}" title="${irFmtInt(total)} de ${irFmtInt(IR_META_DIARIA)}">
        <div class="cal-day">${d}</div>
        <div class="cal-icon">${bateu?'✅':'⚠️'}</div>
        <div class="cal-total mono">${irFmtInt(total)}</div>
      </div>`);
    }
  }
  const nomeMesRaw = primeiroDia.toLocaleDateString('pt-BR', {month:'long', year:'numeric'});
  const nomeMes = nomeMesRaw.charAt(0).toUpperCase()+nomeMesRaw.slice(1);
  const mesHtml = `<div class="ir-cal-month">
    <div class="ir-cal-month-nav">
      <button class="btn-cal-nav" onclick="irCalNavMonth(-1)" ${IR.calMesIdx<=0?'disabled':''} aria-label="Mês anterior">‹</button>
      <div class="ir-cal-month-title">${irEsc(nomeMes)}</div>
      <button class="btn-cal-nav" onclick="irCalNavMonth(1)" ${IR.calMesIdx>=meses.length-1?'disabled':''} aria-label="Próximo mês">›</button>
    </div>
    <div class="ir-cal-grid ir-cal-head">${diasSemana.map(d=>`<div class="ir-cal-dow">${d}</div>`).join('')}</div>
    <div class="ir-cal-grid">${cells.join('')}</div>
  </div>`;
  return `<div class="panel">
    <h3>Calendário de Metas</h3>
    <p class="panel-sub">Meta diária: ${irFmtInt(IR_META_DIARIA)} posições contadas · verde = bateu a meta, vermelho = abaixo da meta, cinza = sem contagem.</p>
    ${mesHtml}
  </div>`;
}
function irCalNavMonth(delta){
  IR.calMesIdx = (IR.calMesIdx||0) + delta;
  irRenderView();
}
function irRenderLogTablePanel(ind){
  const rows = irFiltrarLogsValidos(ind.porLog).map(r=>({
    ...r, locaisPendentes: irPendentesDaLinha(r)
  }));
  // Sem log válido a tabela sumia da tela sem explicação. Agora o painel continua
  // no lugar dizendo por que está vazio — some do Dashboard é o pior sintoma
  // possível pra quem usa o número todo dia.
  if(!rows.length){
    const logsNaBase = Array.from(new Set((ind.porLog||[]).map(r=>r.chave))).filter(Boolean);
    return `<div class="panel">
      <h3>Acurácia por Log</h3>
      <p class="field-hint">Nenhum dos logs considerados (${IR_LOGS_VALIDOS.join(', ')}) tem local contado neste ciclo.${logsNaBase.length?` Grupo Classe encontrado na base congelada: ${irEsc(logsNaBase.slice(0,12).join(', '))}.`:' A base congelada não trouxe Grupo Classe — reprocesse o ciclo na Importação.'}</p>
    </div>`;
  }
  const total = irCalcLogTotal(rows);
  total.locaisPendentes = rows.reduce((s,r)=>s+r.locaisPendentes, 0);
  const meta = ind.meta;
  // Guarda cada linha para o balão (irLogTip) achar os números pelo índice.
  IR._logCards = [...rows, total];
  // Modelo "L1": um cartão por log + um de Total. Mesmos números da tabela
  // antiga; o detalhe de cada acurácia aparece no balão ao passar o mouse.
  const acc = (r, idx, k, rot, cor) => {
    const v = r[k];
    const ok = v!=null && v>=meta;
    return `<div class="lc-acc ${ok?'ok':'nok'}">
      <span class="lc-acc-rot"><i style="background:${cor};"></i>${rot}</span>
      <b>${v==null?'—':irFmtPct(v)}</b>
    </div>`;
  };
  const card = (r, idx) => {
    const orc = r.locaisOrcados||0, cont = r.locaisContados||0;
    const pct = orc>0 ? cont/orc : 0;
    return `<div class="lc-card ${r.isTotal?'lc-total':''}" onmouseenter="irLogTip(event,${idx})" onmousemove="irMoveDiaTooltip(event)" onmouseleave="irHideDiaTooltip()">
      <div class="lc-top"><span class="lc-nome">${r.isTotal?'Total':irEsc(r.chave)}</span><span class="lc-pc">${irFmtInt(r.pecasContadas)} pç</span></div>
      <div class="lc-loc">
        <div class="lc-loc-l"><span>Contados</span><b>${irFmtInt(cont)} de ${irFmtInt(orc)}</b></div>
        <div class="lc-bar"><i style="width:${(Math.min(1,pct)*100).toFixed(1)}%;"></i></div>
        <div class="lc-loc-l lc-sub"><span>${irFmtPct(pct)} contado</span><span>${irFmtInt(r.locaisPendentes)} pendentes</span></div>
      </div>
      ${acc(r, idx, 'acuraciaPecas', 'Peças', 'var(--dx-pecas)')}
      ${acc(r, idx, 'acuraciaPosicoes', 'Posições', 'var(--dx-local)')}
      ${acc(r, idx, 'acuraciaValor', 'Valor', 'var(--dx-valor)')}
      <div class="lc-div"><span>Divergentes</span><span><b>${irFmtInt(r.locaisDivergentes)}</b> locais · <b>${irFmtInt(r.pecasDivergentes)}</b> pç</span></div>
    </div>`;
  };
  return `<div class="panel">
    <div class="dx-panel-h"><h3>Acurácia por Log</h3>
      <div class="cmp-legend">
        <span><span class="cmp-dot" style="background:var(--dx-pecas);"></span>Peças</span>
        <span><span class="cmp-dot" style="background:var(--dx-local);"></span>Posições</span>
        <span><span class="cmp-dot" style="background:var(--dx-valor);"></span>Valor</span>
        <span><span class="dx-meta-leg"></span>Meta ${irFmtNum(meta*100,0)}%</span>
      </div>
    </div>
    <div class="lc-grid">${IR._logCards.map((r,i)=>card(r,i)).join('')}</div>
    ${irRenderLogForaDaTabela(ind, rows)}
  </div>`;
}
/* Balão do cartão do log inteiro: ao passar o mouse em qualquer parte do cartão
   aparecem as três acurácias (Peças, Posições e Valor), cada uma com a conta
   completa, a régua da meta e a distância até ela. */
function irLogTip(ev, idx){
  const r = (IR._logCards||[])[idx];
  const tt = document.getElementById('irChartTooltip');
  if(!r || !tt) return;
  const meta = (IR.indicadores && IR.indicadores.meta) || IR_META_ACURACIA;
  const nome = r.isTotal ? 'Total dos logs' : r.chave;
  const pos = x => Math.max(0, Math.min(100, (x-0.90)/0.10*100)).toFixed(1);
  const orc = r.locaisOrcados||0, cont = r.locaisContados||0, pct = orc>0 ? cont/orc : 0;
  const bloco = (titulo, cor, v, linhas) => {
    const d = v==null ? null : (v-meta)*100;
    const st = d==null ? '' : (d>=0
      ? `<span class="lt-pill ok">na meta · +${irFmtNum(d,1)} p.p.</span>`
      : `<span class="lt-pill nok">${irFmtNum(-d,1)} p.p. abaixo da meta</span>`);
    return `<div class="lt-col" style="--c:${cor};">
      <div class="lt-h"><span class="lt-dot" style="background:${cor};"></span><span>Acurácia ${titulo}</span></div>
      <div class="lt-v"><b class="${d!=null && d<0?'bad':''}">${v==null?'—':irFmtPct(v)}</b></div>
      <div>${st}</div>
      <div class="lt-regua"><i style="width:${v==null?0:pos(v)}%;background:${cor};"></i><em style="left:${pos(meta)}%;"></em></div>
      <div class="lt-esc"><span>90%</span><span>meta ${irFmtNum(meta*100,0)}%</span><span>100%</span></div>
      <div class="lt-rows">${linhas.map(([a,b,c])=>`<div><span>${a}</span><b class="${c||''}">${b}</b></div>`).join('')}</div>
    </div>`;
  };
  const basePc = r.pecasSaldoLogico || r.pecasContadas || 0;
  const baseVl = r.vlSaldoLogico || r.vlFisicoTotal || 0;
  tt.innerHTML = `<div class="lt-big">
    <div class="lt-big-h"><b>${irEsc(nome)}</b>
      <span>${irFmtInt(cont)} de ${irFmtInt(orc)} locais contados · ${irFmtPct(pct)} · ${irFmtInt(r.locaisPendentes)} pendentes</span></div>
    <div class="lt-cols">
      ${bloco('Peças','var(--dx-pecas)', r.acuraciaPecas, [['Base do sistema', irFmtInt(basePc)+' pç'], ['Contadas', irFmtInt(r.pecasContadas)+' pç'], ['Divergentes', irFmtInt(r.pecasDivergentes)+' pç', 'bad']])}
      ${bloco('Posições','var(--dx-local)', r.acuraciaPosicoes, [['Locais orçados', irFmtInt(r.locaisOrcados)], ['Locais contados', irFmtInt(r.locaisContados)], ['Locais divergentes', irFmtInt(r.locaisDivergentes), 'bad']])}
      ${bloco('Valor','var(--dx-valor)', r.acuraciaValor, [['Base do sistema', irFmtMoney(baseVl)], ['Valor contado', irFmtMoney(r.vlFisicoTotal||0)], ['Valor divergente', irFmtMoney(r.valorDivergenteAbsoluto||0), 'bad']])}
    </div>
  </div>`;
  tt.classList.add('lt-wrap','lt-wrap-big');
  tt.classList.remove('hidden');
  irMoveDiaTooltip(ev);
}
/* O que a tabela deixou de fora, com nome e número.

   A tabela só lista LOG 1, 2, 3 e 6. Local em qualquer outro Grupo Classe (ou sem
   Grupo Classe nenhum) sai da tabela mas continua no KPI do topo — então o TOTAL
   daqui fica abaixo do KPI e parece conta errada. Esta linha fecha a diferença:
   listado + fora = KPI. */
function irRenderLogForaDaTabela(ind, listadas){
  const dentro = new Set(listadas.map(r=>r.chave));
  const fora = (ind.porLog||[]).filter(r=>!dentro.has(r.chave));
  const pecas = fora.reduce((s,r)=>s+(r.pecasContadas||0),0);
  const div = fora.reduce((s,r)=>s+(r.pecasDivergentes||0),0);
  if(!pecas && !div) return '';
  const nomes = fora.filter(r=>(r.pecasContadas||0)>0 || (r.pecasDivergentes||0)>0)
    .map(r=>r.chave).slice(0,8).join(', ');
  return `<p class="field-hint" style="margin-top:10px;">Fora da tabela: ${irFmtInt(pecas)} peças contadas e ${irFmtInt(div)} divergentes${nomes?' em '+irEsc(nomes):''} — a tabela lista só ${IR_LOGS_VALIDOS.join(', ')}, mas o KPI "Acurácia Peças" do topo inclui tudo. ${irFmtInt((ind.pecasDivergentes||0))} divergentes no ciclo = ${irFmtInt(div)} fora + ${irFmtInt((ind.pecasDivergentes||0)-div)} nos logs listados.</p>`;
}
function irHeatStyle(val, meta){
  const t = Math.max(0, Math.min(1, meta>0 ? val/meta : val));
  const r = Math.round(200 + (31-200)*t), g = Math.round(56 + (138-56)*t), b = Math.round(18 + (82-18)*t);
  return `background:rgba(${r},${g},${b},.14); color:rgb(${r},${g},${b});`;
}
/* ============================================================
   SETORES (Resumo por Rua + Ruas mais divergentes)
   ============================================================ */
function irRenderSetores(){
  const ind = IR.indicadores;
  if(!ind) return irEmptyState('Sem indicadores', 'Processe o ciclo na Importação.', "irSwitchTab('importacao')", 'Ir para Importação');
  return `
    ${irRenderPorRuaPanel(ind)}
    ${irRenderRuasMaisDivergentesPanel(ind)}
  `;
}
function irRenderPorRuaPanel(ind){
  // Cada rua em duas linhas, uma embaixo da outra: Picking e Não picking (classe do
  // local na Base Congelada). Ciclo calculado antes disso cai no resumo antigo.
  // Nível escolhido no filtro "Agrupar": 1 = X1, 2 = X1 X2 (rua), 3 = X1 X2 X3.
  const nivel = irRuaNivel();
  const fonte = (nivel===1 && ind.porRuaTipoX1) || (nivel===3 && ind.porRuaTipoX3) || ind.porRuaTipo || ind.porRua || [];
  const ordTipo = {picking:0, nao:1, sem:2};
  const rows = fonte.filter(r=>r.chave!=='(sem rua)').map(r=>{ const [rua, tipo] = String(r.chave).split('|'); return {...r, rua, tipo:tipo||''}; })
    .map(r=>({...r, locaisPendentes: irPendentesDaLinha(r)}));
  // Ordenação por clique no título (padrão: rua A→Z, Picking antes de Não picking).
  const o = (IR.tabOrdem||{}).resumoRua;
  const porRua = (a,b)=> a.rua.localeCompare(b.rua, 'pt-BR', {numeric:true}) || (ordTipo[a.tipo]??9)-(ordTipo[b.tipo]??9);
  rows.sort((a,b)=>{
    if(!o) return porRua(a,b);
    if(o.col==='rua') return o.dir*-1*porRua(a,b);
    if(o.col==='tipo') return o.dir*-1*((ordTipo[a.tipo]??9)-(ordTipo[b.tipo]??9)) || porRua(a,b);
    return o.dir*((a[o.col]||0)-(b[o.col]||0)) || porRua(a,b);
  });
  if(!rows.length) return '';
  const meta = ind.meta;
  // Pendente aqui usa a mesma regra do módulo de Inventário: local sem NENHUMA linha
  // Liquidada na 843 ainda, cruzado pela rua (X1) da base congelada.
  const rowsComPendentes = rows;
  const totalPendentes = rowsComPendentes.reduce((s,r)=>s+r.locaisPendentes,0);
  // A exportação lista os locais um a um, e pra isso precisa da base congelada em
  // memória. O número da coluna não precisa — e é por isso que ele não some mais.
  const podeExportar = irLocaisPendentesContagem().length > 0;
  const comPendente = rowsComPendentes.filter(r=>r.locaisPendentes>0);
  return `<div class="panel">
    <div class="dx-panel-h"><h3>Resumo por Rua</h3><label class="ca-md-met">Agrupar <select onchange="irSetRuaNivel(this.value)">${[[1,'X1'],[2,'X1 · X2'],[3,'X1 · X2 · X3']].map(([v,t])=>`<option value="${v}" ${nivel===v?'selected':''} ${v!==2 && !(v===1?ind.porRuaTipoX1:ind.porRuaTipoX3)?'disabled':''}>${t}</option>`).join('')}</select></label></div>
    ${totalPendentes>0 ? `<div class="form-actions pend-acoes" style="margin:0 0 12px;">
        <button class="btn-link" id="irPendBtn" onclick="irExportarLocaisPendentesCsv()">${(()=>{ const m = comPendente.filter(r=>!IR.pendDesmarcadas.has(r.chave)); const n = m.reduce((t,r)=>t+r.locaisPendentes,0); return '📤 Baixar locais pendentes ('+irFmtInt(n)+')'+(m.length && m.length<comPendente.length ? ' · '+m.length+' de '+comPendente.length+' ruas' : ''); })()}</button>
      </div>
      ${podeExportar?'':`<p class="field-hint" style="margin:-4px 0 12px;">A lista endereço a endereço precisa da base congelada deste ciclo, que não está salva — reprocesse o ciclo na Importação para liberar o download.</p>`}`
    :''}
    <div class="table-wrap"><div class="table-scroll" style="max-height:520px;"><table class="table-grouped tbl-sticky-head">
      <thead>
        <tr class="grupo"><th colspan="3" class="grupo-cor">Região</th><th colspan="4">Locais</th><th colspan="2">Peças</th><th colspan="3">Acurácias</th></tr>
        <tr class="cols">
          <th class="pend-col">${totalPendentes>0?`<input type="checkbox" ${comPendente.some(r=>IR.pendDesmarcadas.has(r.chave))?'':'checked'} onchange="irPendMarcarTodas(this.checked)" title="Marcar/desmarcar todas">`:''}</th>
          ${irThOrd('resumoRua','rua','Rua')}${irThOrd('resumoRua','tipo','Tipo')}${irThOrd('resumoRua','locaisOrcados','Orçados')}${irThOrd('resumoRua','locaisContados','Contados')}${irThOrd('resumoRua','locaisDivergentes','Divergentes')}${irThOrd('resumoRua','locaisPendentes','Pendentes')}
          ${irThOrd('resumoRua','pecasContadas','Contadas')}${irThOrd('resumoRua','pecasDivergentes','Divergentes')}
          ${irThOrd('resumoRua','acuraciaPecas','Peças')}${irThOrd('resumoRua','acuraciaPosicoes','Posições')}${irThOrd('resumoRua','acuraciaValor','Valor')}
        </tr>
      </thead>
      <tbody>${rowsComPendentes.map(r=>`<tr>
        ${/* Toda linha tem a caixa, inclusive a que não tem pendente — só que
             desabilitada. Antes a linha sem pendente vinha sem caixa nenhuma, e a
             coluna ficava com buracos que parecem falha de renderização. */''}
        <td class="pend-col">${r.locaisPendentes>0
          ? `<input type="checkbox" class="pend-chk" ${IR.pendDesmarcadas.has(r.chave)?'':'checked'} value="${irEsc(r.chave)}" data-pend="${r.locaisPendentes}" onchange="irPendMarcar(this)">`
          : `<input type="checkbox" disabled title="Nenhum local pendente nesta rua">`}</td>
        <td class="mono">${irEsc(r.rua)}</td>
        <td>${r.tipo ? {picking:'Picking', nao:'Não picking', sem:'Sem classe'}[r.tipo] : ''}</td>
        <td class="mono">${irFmtInt(r.locaisOrcados)}</td>
        <td class="mono">${irFmtInt(r.locaisContados)}</td>
        <td class="mono">${irFmtInt(r.locaisDivergentes)}</td>
        <td class="mono">${irFmtInt(r.locaisPendentes)}</td>
        <td class="mono">${irFmtInt(r.pecasContadas)}</td>
        <td class="mono">${irFmtInt(r.pecasDivergentes)}</td>
        <td class="mono" style="${irHeatStyle(r.acuraciaPecas, meta)}">${irFmtPct(r.acuraciaPecas)}</td>
        <td class="mono" style="${irHeatStyle(r.acuraciaPosicoes, meta)}">${irFmtPct(r.acuraciaPosicoes)}</td>
        <td class="mono" style="${irHeatStyle(r.acuraciaValor, meta)}">${irFmtPct(r.acuraciaValor)}</td>
      </tr>`).join('')}</tbody>
      <tfoot><tr style="font-weight:700;border-top:2px solid var(--line);">
        <td class="pend-col"></td>
        <td class="mono">${(ind.porRua||[]).some(r=>r.chave==='(sem rua)' && ((r.pecasContadas||0)>0 || (r.pecasDivergentes||0)>0)) ? 'TOTAL DAS RUAS LISTADAS' : 'TOTAL'}</td><td></td>
        <td class="mono">${irFmtInt(rowsComPendentes.reduce((s,r)=>s+r.locaisOrcados,0))}</td>
        <td class="mono">${irFmtInt(rowsComPendentes.reduce((s,r)=>s+r.locaisContados,0))}</td>
        <td class="mono">${irFmtInt(rowsComPendentes.reduce((s,r)=>s+r.locaisDivergentes,0))}</td>
        <td class="mono">${irFmtInt(totalPendentes)}</td>
        <td class="mono">${irFmtInt(rowsComPendentes.reduce((s,r)=>s+r.pecasContadas,0))}</td>
        <td class="mono">${irFmtInt(rowsComPendentes.reduce((s,r)=>s+r.pecasDivergentes,0))}</td>
        <td colspan="3"></td>
      </tr></tfoot>
    </table></div></div>
    ${(()=>{ // Mesmo caso da tabela por log: "(sem rua)" sai da lista mas conta no KPI.
      const sr = (ind.porRua||[]).find(r=>r.chave==='(sem rua)');
      if(!sr || (!(sr.pecasContadas||0) && !(sr.pecasDivergentes||0))) return '';
      return `<p class="field-hint" style="margin-top:10px;">Fora da tabela: ${irFmtInt(sr.pecasContadas||0)} peças contadas e ${irFmtInt(sr.pecasDivergentes||0)} divergentes em endereços sem X1 na base congelada — o KPI "Acurácia Peças" do topo inclui esses.</p>`;
    })()}
  </div>`;
}
// Só esses 4 logs têm base congelada confiável hoje (os demais — LOG 4, COFRE, ESC,
// MOVI, INV etc. — ficam de fora até o usuário corrigir a base congelada deles).
const IR_LOGS_VALIDOS = ['LOG 1','LOG 2','LOG 3','LOG 6'];
function irFiltrarLogsValidos(porLog){
  return (porLog||[]).filter(r=>IR_LOGS_VALIDOS.includes(r.chave) && r.locaisContados>0)
    .slice().sort((a,b)=>IR_LOGS_VALIDOS.indexOf(a.chave)-IR_LOGS_VALIDOS.indexOf(b.chave));
}
// Total agregado dos logs válidos — recalculado a partir dos totais brutos (peças/
// locais/valor), não é média das porcentagens, pra manter a mesma metodologia
// ponderada por volume usada em cada acurácia individual.
function irCalcLogTotal(rows){
  const sum = k => rows.reduce((s,r)=>s+(r[k]||0), 0);
  const pecasContadas = sum('pecasContadas'), pecasDivergentes = sum('pecasDivergentes');
  // Denominador da acurácia é o saldo do sistema, igual ao KPI do topo.
  const pecasSaldoLogico = sum('pecasSaldoLogico') || pecasContadas;
  const vlFisicoTotal = sum('vlFisicoTotal'), valorDivergenteAbsoluto = sum('valorDivergenteAbsoluto');
  const vlSaldoLogico = sum('vlSaldoLogico') || vlFisicoTotal;
  const locaisContados = sum('locaisContados'), locaisDivergentes = sum('locaisDivergentes');
  return {
    // "TOTAL" sozinho lia como total do ciclo, e não é: a tabela só soma os logs
    // considerados. Com LOG 4, LOG 5 ou local sem Grupo Classe no ciclo, esse
    // número fica abaixo do KPI do topo e parece erro de cálculo.
    chave: 'TOTAL DOS LOGS LISTADOS', isTotal: true,
    acuraciaPecas: pecasSaldoLogico>0 ? Math.max(0,1-pecasDivergentes/pecasSaldoLogico) : 1,
    acuraciaValor: vlSaldoLogico>0 ? Math.max(0,1-valorDivergenteAbsoluto/vlSaldoLogico) : 1,
    acuraciaPosicoes: locaisContados>0 ? Math.max(0,1-locaisDivergentes/locaisContados) : 1,
    pecasContadas, pecasSaldoLogico, pecasDivergentes, vlFisicoTotal, vlSaldoLogico, valorDivergenteAbsoluto,
    locaisContados, locaisDivergentes, locaisOrcados: sum('locaisOrcados')
  };
}
/* Gráfico de barras (Acurácias por Log) pro boletim — SVG estático com o
   rótulo da % acima de cada barra, cores fixas (vira imagem). */
function irBuildLogBarChartSvg(rows, opts){
  opts = opts||{};
  const colors = opts.colors || {pecas:'#FA4616', posicoes:'#001A72', valor:'#1D1F2A', grid:'#E4E7EE', axis:'#6B7280'};
  const meta = opts.meta!=null ? opts.meta : IR_META_ACURACIA;
  // W fixo = largura real do conteúdo dentro de .rp-panel-pad no boletim (920 de
  // .rp-page − 2×40 de padding do .rp-body − 2×20 de padding do .rp-panel-pad).
  // Usando esse valor exato (em vez de escalar por aspect-ratio) o SVG desenha 1:1
  // com o espaço disponível — sem sobrar espaço em branco e sem depender do
  // navegador calcular "height:auto" corretamente antes da captura do html2canvas.
  const W = 800, H = 280;
  const padL = 14, padR = 14, padT = 46, padB = 34;
  const plotW = W-padL-padR, plotH = H-padT-padB;
  const n = rows.length, groupW = plotW/n;
  const barW = Math.min(40, groupW/3*0.62), gap = 5;
  const series = [
    {key:'acuraciaPecas', color:colors.pecas},
    {key:'acuraciaPosicoes', color:colors.posicoes},
    {key:'acuraciaValor', color:colors.valor}
  ];
  let bars = '', labels = '', xLabels = '';
  rows.forEach((r,i)=>{
    const groupX = padL + i*groupW + (groupW-(barW*3+gap*2))/2;
    series.forEach((s,si)=>{
      const val = Math.max(0,Math.min(1,r[s.key]));
      const bh = val*plotH;
      const bx = groupX + si*(barW+gap);
      const by = padT+plotH-bh;
      bars += `<rect x="${bx.toFixed(1)}" y="${by.toFixed(1)}" width="${barW.toFixed(1)}" height="${bh.toFixed(1)}" fill="${s.color}" rx="2"/>`;
      labels += `<text x="${(bx+barW/2).toFixed(1)}" y="${(by-6).toFixed(1)}" font-size="14.5" text-anchor="middle" fill="${s.color}" font-weight="700">${irFmtPct(val)}</text>`;
    });
    xLabels += `<text x="${(padL+i*groupW+groupW/2).toFixed(1)}" y="${H-12}" font-size="14" text-anchor="middle" fill="${colors.axis}" font-weight="600">${r.isTotal?'Total':irEsc(r.chave)}</text>`;
  });
  const gridLines = [0,0.25,0.5,0.75,1].map(t=>{
    const y = padT+plotH-t*plotH;
    return `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${W-padR}" y2="${y.toFixed(1)}" stroke="${colors.grid}" stroke-width="1"/>`;
  }).join('');
  const metaY = padT + plotH*(1-meta);
  const metaLine = `<line x1="${padL}" y1="${metaY.toFixed(1)}" x2="${W-padR}" y2="${metaY.toFixed(1)}" stroke="#6B7280" stroke-width="1.5" stroke-dasharray="5 4"/>
    <text x="${W-padR}" y="${(padT-28).toFixed(1)}" font-size="13" text-anchor="end" fill="#6B7280" font-weight="700">- - Meta ${(meta*100).toFixed(0)}%</text>`;
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" height="${H}" style="display:block;">${gridLines}${metaLine}${bars}${labels}${xLabels}</svg>`;
}
/* Gráfico de barras (Contados por Dia) pro boletim, com a mesma linha de
   meta tracejada do painel do Dashboard — SVG estático, cores fixas. */
function irBuildContadosPorDiaSvg(rows, meta, opts){
  opts = opts||{};
  const colors = opts.colors || {bar:'#FA4616', grid:'#E4E7EE', axis:'#6B7280', label:'#1D1F2A', meta:'#001A72'};
  const campo = opts.campo || 'total';
  const fmt = opts.fmt || irFmtInt;
  // W fixo = mesma largura útil do painel do boletim (ver comentário em irBuildLogBarChartSvg).
  const W = 800, H = 260;
  const padL = 14, padR = 14, padT = 36, padB = 32;
  const plotW = W-padL-padR, plotH = H-padT-padB;
  // Slot mínimo por dia (data "dd/mm" + valor acima, sem colar no vizinho) — é uma
  // imagem estática (sem como rolar como no Dashboard ao vivo), então em vez de
  // espremer todo mundo até ficar ilegível, mostra só os últimos N dias, que são os
  // mais relevantes pro acompanhamento do ciclo. Rótulo em R$ é bem mais largo que um
  // inteiro simples ("R$ 1.234,56" vs "12") — precisa de mais espaço por dia, senão os
  // rótulos vizinhos colam um no outro. O compacto ("R$643,7K") é mais curto que o
  // cheio, mas ainda mais largo que um inteiro puro — errar pro lado de menos dias
  // é sempre melhor que rótulo colando no vizinho.
  const MIN_SLOT = opts.minSlot || (fmt===irFmtMoney ? 56 : (fmt===irFmtMoneyCompact ? 50 : 34));
  const maxDias = Math.max(1, Math.floor(plotW/MIN_SLOT));
  const rowsVisiveis = rows.length > maxDias ? rows.slice(rows.length-maxDias) : rows;
  const omitidos = rows.length - rowsVisiveis.length;
  const n = rowsVisiveis.length;
  const max = Math.max(1, meta, ...rowsVisiveis.map(r=>r[campo]));
  const barW = Math.min(50, plotW/n*0.7);
  let bars = '', labels = '', xLabels = '';
  rowsVisiveis.forEach((r,i)=>{
    const cx = padL + (i+0.5)*(plotW/n);
    const bh = (r[campo]/max)*plotH;
    const bx = cx-barW/2, by = padT+plotH-bh;
    bars += `<rect x="${bx.toFixed(1)}" y="${by.toFixed(1)}" width="${barW.toFixed(1)}" height="${bh.toFixed(1)}" fill="${colors.bar}" rx="2"/>`;
    // Sem rótulo em dias com valor zero — só polui (um "R$ 0,00" atrás do outro,
    // grudados, ilegível) e não carrega informação nenhuma.
    if(r[campo]){
      labels += `<text x="${cx.toFixed(1)}" y="${(by-6).toFixed(1)}" font-size="12.5" text-anchor="middle" fill="${colors.label}" font-weight="700">${fmt(r[campo])}</text>`;
    }
    const dia = new Date(r.dia+'T00:00:00');
    xLabels += `<text x="${cx.toFixed(1)}" y="${H-12}" font-size="12.5" text-anchor="middle" fill="${colors.axis}" font-weight="600">${String(dia.getDate()).padStart(2,'0')}/${String(dia.getMonth()+1).padStart(2,'0')}</text>`;
  });
  // meta null/undefined = sem linha de meta (gráficos que não têm uma meta diária,
  // como os de divergência — só faz sentido pra "Contados por Dia").
  const metaY = padT+plotH-(meta/max)*plotH;
  const metaLine = (meta!==null && meta!==undefined) ? `<line x1="${padL}" y1="${metaY.toFixed(1)}" x2="${W-padR}" y2="${metaY.toFixed(1)}" stroke="${colors.meta}" stroke-width="1.5" stroke-dasharray="5 4"/>
    <text x="${W-padR}" y="${(metaY-6).toFixed(1)}" font-size="12.5" text-anchor="end" fill="${colors.meta}" font-weight="700">Meta ${irFmtInt(meta)}</text>` : '';
  const notaOmitidos = omitidos>0 ? `<text x="${padL}" y="14" font-size="11" fill="${colors.axis}">Mostrando os últimos ${n} de ${rows.length} dias</text>` : '';
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" height="${H}" style="display:block;">${notaOmitidos}${bars}${labels}${xLabels}${metaLine}</svg>`;
}
/* Gráfico de colunas com linha de base no zero — pra série que tem mês positivo E
   negativo (Net da 410 por mês), diferente do resto dos gráficos de barra do app
   (que partem sempre de 0 pra cima). Barra positiva sobe da base, negativa desce;
   rótulo fica do lado de fora da barra (acima se positiva, abaixo se negativa). */
function irBuildColunasComBaseZeroSvg(rows, opts){
  opts = opts||{};
  const corPos = opts.corPos||'#001A72', corNeg = opts.corNeg||'#C0392B', corAxis = opts.corAxis||'#6B7280', corLabel = opts.corLabel||'#1D1F2A';
  const campo = opts.campo||'valor', fmt = opts.fmt||irFmtMoney, xLabel = opts.xLabel||(r=>r.label);
  // W/H por parâmetro (mesma ideia do irBuildAcuraciaCiclosSvg): o boletim usa o
  // padrão 800x260 (largura fixa da página impressa), mas um painel de tela cheia
  // (aba Net) pode pedir um W maior pra desenhar já perto do tamanho real do
  // painel — sem isso o SVG ficava pequeno e centralizado, sobrando vão vazio.
  const W = opts.W||800, H = opts.H||260;
  const padL = 14, padR = 14, padT = 34, padB = 30;
  const plotW = W-padL-padR, plotH = H-padT-padB;
  const n = rows.length;
  const maxAbs = Math.max(1, ...rows.map(r=>Math.abs(r[campo])));
  const baseY = padT + plotH/2;
  const slot = plotW/n;
  const barW = Math.min(56, slot*0.62);
  // Rótulo encolhe quando a coluna aperta (ex.: gráfico em meia largura, lado a
  // lado com outro painel) — sem isso, valores de colunas vizinhas invadiam um
  // o espaço do outro e ficavam ilegíveis sobrepostos.
  const fonteRotulo = slot<60 ? 10.5 : (slot<90 ? 12 : 13);
  let bars = '', labels = '', xLabels = '';
  const baseLine = `<line x1="${padL}" y1="${baseY.toFixed(1)}" x2="${W-padR}" y2="${baseY.toFixed(1)}" stroke="${corAxis}" stroke-width="1"/>`;
  rows.forEach((r,i)=>{
    const cx = padL + (i+0.5)*slot;
    const v = r[campo];
    const bh = Math.abs(v)/maxAbs*(plotH/2-8);
    const cor = v>=0 ? corPos : corNeg;
    const by = v>=0 ? baseY-bh : baseY;
    bars += `<rect x="${(cx-barW/2).toFixed(1)}" y="${by.toFixed(1)}" width="${barW.toFixed(1)}" height="${bh.toFixed(1)}" fill="${cor}" rx="2"/>`;
    const labelY = v>=0 ? by-6 : by+bh+14;
    labels += `<text x="${cx.toFixed(1)}" y="${labelY.toFixed(1)}" font-size="${fonteRotulo}" text-anchor="middle" fill="${corLabel}" font-weight="700">${fmt(v)}</text>`;
    xLabels += `<text x="${cx.toFixed(1)}" y="${H-10}" font-size="12.5" text-anchor="middle" fill="${corAxis}" font-weight="600">${irEsc(xLabel(r))}</text>`;
  });
  // Sem height fixo: só viewBox+width:100% (mesmo padrão dos outros gráficos SVG
  // do app) deixa a altura seguir a proporção certa — um height em pixel fixo
  // junto de width:100% forçava letterbox (sobrava vão em branco nas laterais)
  // sempre que o container real não tivesse exatamente a proporção W:H.
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" style="display:block;">${baseLine}${bars}${labels}${xLabels}</svg>`;
}
/* Gráfico de barras agrupadas (3 séries por ciclo: Peças/Locais/Valor) — "Comparativo
   de Acurácias entre Ciclos" do Dashboard. Ciclo sem indicadores ainda (não processado)
   entra com barras cinza vazias, só pra manter o eixo com todos os ciclos cadastrados. */
// Clareia um hex misturando com branco na proporção p (0-1) — usado pro ponto
// do meio do gradiente das barras (cor sólida nas pontas, clareia no meio).
function irMixHexBranco(hex, p){
  const n = parseInt(hex.slice(1),16);
  let r=(n>>16)&255, g=(n>>8)&255, b=n&255;
  r = Math.round(r+(255-r)*p); g = Math.round(g+(255-g)*p); b = Math.round(b+(255-b)*p);
  return '#'+[r,g,b].map(x=>x.toString(16).padStart(2,'0')).join('');
}
function irBuildAcuraciaCiclosSvg(rows, opts){
  opts = opts||{};
  const meta = opts.meta!=null ? opts.meta : 0.97;
  const cores = {pecas:'#FA4616', locais:'#001A72', valor:'#1D1F2A', vazio:'#D8DCE3', axis:'#6B7280', label:'#1D1F2A', line:'#E4E7EE', meta:'#6B7280'};
  // Gradiente sutil: cor sólida nas pontas da barra, clareia um pouco no meio
  // (efeito "brilho") — opção 5 do mockup aprovado pelo usuário. Ids com
  // sufixo aleatório porque esse gráfico aparece 2x na mesma página (Dashboard
  // + painel de Acurácia do Ano) e um <linearGradient> com o mesmo id nos
  // dois faz um pisar no do outro.
  const gradSufixo = Math.random().toString(36).slice(2,9);
  const gradDefs = ['pecas','locais','valor'].map(k=>
    `<linearGradient id="acgrad_${k}_${gradSufixo}" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="${cores[k]}"/>
      <stop offset="50%" stop-color="${irMixHexBranco(cores[k], 0.28)}"/>
      <stop offset="100%" stop-color="${cores[k]}"/>
    </linearGradient>`
  ).join('');
  // Largura do desenho por parâmetro: o mesmo gráfico aparece num painel de meia
  // largura, e escalar 800px pra dentro de ~560 encolhia o rótulo junto (13px
  // viravam 9). Desenhar já no tamanho de destino mantém o texto legível.
  const W = opts.W||800, H = opts.H||260;
  // padT abre a faixa do rótulo da meta: com menos, ele encostava no valor de
  // uma barra perto de 100%, desenhado logo abaixo do topo da área útil.
  const padL = 10, padR = 10, padT = 46, padB = 32;
  const plotW = W-padL-padR, plotH = H-padT-padB;
  const n = Math.max(1, rows.length);
  const slot = plotW/n;
  const barW = Math.min(30, slot*0.16);
  // O vão entre as 3 barras acompanha a largura do cartão: afinar aproxima os
  // centros das barras, e o rótulo ("100.0%") é mais largo que elas — com vão
  // fixo os percentuais de barras vizinhas se encostavam.
  const gap = Math.max(8, Math.min(22, (slot*0.74 - 3*barW)/2));
  // Um cartão com borda própria por ciclo — mesmo padrão dos gráficos
  // "Divergentes por Dia" do Dashboard: deixa nítido onde um ciclo termina e o
  // outro começa, em vez de só um grupo de barras soltas lado a lado.
  let cards = '', bars = '', labels = '', xLabels = '';
  rows.forEach((r,i)=>{
    const cardX = padL+i*slot+3;
    cards += `<rect x="${cardX.toFixed(1)}" y="${(padT-18).toFixed(1)}" width="${(slot-6).toFixed(1)}" height="${(H-padB-(padT-18)).toFixed(1)}" rx="8" style="fill:none;stroke:${cores.line};stroke-width:1"/>`;
    const cx = padL + (i+0.5)*slot;
    const series = [{v:r.pecas, cor:cores.pecas, k:'pecas'}, {v:r.locais, cor:cores.locais, k:'locais'}, {v:r.valor, cor:cores.valor, k:'valor'}];
    const totalW = series.length*barW + (series.length-1)*gap;
    let bx = cx - totalW/2;
    series.forEach(s=>{
      const tem = s.v!==null && s.v!==undefined;
      const bh = tem ? Math.max(0,Math.min(1,s.v))*plotH : plotH*0.015;
      const by = padT+plotH-bh;
      bars += `<rect x="${bx.toFixed(1)}" y="${by.toFixed(1)}" width="${barW.toFixed(1)}" height="${bh.toFixed(1)}" fill="${tem?`url(#acgrad_${s.k}_${gradSufixo})`:cores.vazio}" rx="3"/>`;
      if(tem){
        labels += `<text x="${(bx+barW/2).toFixed(1)}" y="${(by-7).toFixed(1)}" font-size="11.5" text-anchor="middle" fill="${s.cor}" font-weight="800">${(s.v*100).toFixed(1)}%</text>`;
      }
      bx += barW+gap;
    });
    xLabels += `<text x="${cx.toFixed(1)}" y="${H-10}" font-size="14" text-anchor="middle" fill="${cores.axis}" font-weight="800">${irEsc(r.label)}</text>`;
  });
  const metaY = padT + plotH*(1-meta);
  const metaLine = `<line x1="${padL}" y1="${metaY.toFixed(1)}" x2="${W-padR}" y2="${metaY.toFixed(1)}" stroke="${cores.meta}" stroke-width="1.5" stroke-dasharray="5 4" opacity=".6"/>
    <text x="${padL}" y="${(padT-28).toFixed(1)}" font-size="13" text-anchor="start" fill="${cores.meta}" font-weight="700">- - Meta ${(meta*100).toFixed(0)}%</text>`;
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" style="display:block;height:auto;"><defs>${gradDefs}</defs>${metaLine}${cards}${bars}${labels}${xLabels}</svg>`;
}
function irRenderComparativoCiclosPanel(){
  // Só os ciclos do ano em curso. Misturar 2025 com 2026 numa barra ao lado da
  // outra sugere comparação que não existe: mudam meta, escopo e equipe entre um
  // ano e outro, e o ciclo velho só empurrava os do ano pra fora da tela.
  const ano = irCicloAno(IR.cicloAtivo);
  const pares = (IR.comparativoCiclos||[]).filter(({ciclo}) => irCicloAno(ciclo) === ano);
  if(!pares.length) return '';
  const rows = pares.map(({ciclo,ind})=>({
    label: irCicloLabel(ciclo),
    pecas: ind?ind.acuraciaPecas:null, locais: ind?ind.acuraciaLocal:null, valor: ind?ind.acuraciaValor:null
  }));
  // "Contado" é o físico; "base" é o saldo lógico que entra no denominador da
  // acurácia. Eram a mesma variável, e o tile "Contado" acabava exibindo o saldo
  // lógico com rótulo de físico. São dois acumuladores separados.
  let pecasContadas=0, pecasDivergentes=0, locaisContados=0, locaisDivergentes=0, valorContado=0, valorBase=0, valorDivergente=0, saldoLogico=0;
  let temValorContado=false;
  for(const {ind} of pares){
    if(!ind) continue;
    pecasContadas += ind.pecasContadas||0; pecasDivergentes += ind.pecasDivergentes||0;
    saldoLogico += (ind.pecasSaldoLogico!=null ? ind.pecasSaldoLogico : (ind.pecasContadas||0));
    locaisContados += ind.locaisContadosTotal||0;
    // locaisDivergentes é campo novo — ciclo processado antes dele existir cai no
    // fallback (soma de "locais" do divergentesPorDia, já existia e é equivalente).
    locaisDivergentes += ind.locaisDivergentes!=null ? ind.locaisDivergentes : (ind.divergentesPorDia||[]).reduce((s,d)=>s+(d.locais||0),0);
    // valorFisicoTotal também é novo, sem fallback confiável — só soma quando existe,
    // pra não mostrar R$ 0,00 como se fosse um valor real (ciclo precisa reprocessar).
    const baseVal = ind.valorSaldoLogico!=null ? ind.valorSaldoLogico : ind.valorFisicoTotal;
    if(baseVal!=null){ temValorContado = true; valorBase += baseVal; valorContado += (ind.valorFisicoTotal||0); }
    valorDivergente += ind.valorDivergenteAbsoluto||0;
  }
  return `<div class="panel">
    <h3>Comparativo de Acurácias entre Ciclos — ${irEsc(String(ano))}</h3>
    <p class="panel-sub">Peças, Locais e Valor de cada ciclo de ${irEsc(String(ano))}, com a meta de ${irFmtPct(IR_META_ACURACIA)}.</p>
    ${irBuildAcuraciaCiclosSvg(rows, {meta:IR_META_ACURACIA})}
    <div class="cmp-legend">
      <span><span class="cmp-dot" style="background:#FA4616;"></span>Peças</span>
      <span><span class="cmp-dot" style="background:#001A72;"></span>Locais</span>
      <span><span class="cmp-dot" style="background:#1D1F2A;"></span>Valor</span>
    </div>
    <div class="kpi-blocks" style="margin-top:14px;">
      ${irKpiBlock('orange','📦','Peças',
        irKpiTile('🎯', saldoLogico>0?irFmtPct(1-pecasDivergentes/saldoLogico):'—', 'Acurácia Geral', '', 'ciclos de '+ano+(saldoLogico>0?' · base: '+irFmtInt(saldoLogico)+' pç':'')) +
        irKpiTile('📦', irFmtInt(pecasContadas), 'Contadas', '', 'ciclos de '+ano) +
        irKpiTile('⚠️', irFmtInt(pecasDivergentes), 'Divergentes', 'bad', ''))}
      ${irKpiBlock('blue','📍','Locais',
        irKpiTile('🎯', locaisContados>0?irFmtPct(1-locaisDivergentes/locaisContados):'—', 'Acurácia Geral', '', 'ciclos de '+ano) +
        irKpiTile('📍', irFmtInt(locaisContados), 'Contados', '', 'ciclos de '+ano) +
        irKpiTile('⚠️', irFmtInt(locaisDivergentes), 'Divergentes', 'bad', ''))}
      ${irKpiBlock('black','💰','Valor',
        irKpiTile('🎯', temValorContado&&valorBase>0?irFmtPct(1-valorDivergente/valorBase):'—', 'Acurácia Geral', '', temValorContado?'ciclos de '+ano+' · base: '+irFmtMoneyInt(valorBase):'reprocesse o ciclo pra habilitar') +
        irKpiTile('💰', temValorContado?irFmtMoneyCompact(valorContado):'—', 'Contado', '', temValorContado?irFmtMoneyInt(valorContado):'') +
        irKpiTile('⚠️', irFmtMoneyCompact(valorDivergente), 'Divergente', 'bad', irFmtMoneyInt(valorDivergente)))}
    </div>
  </div>`;
}
/* Gráfico de rosca (donut) genérico — usado no "Status do Inventário" do
   Dashboard e no boletim. Cores em hex/var explícitos por parâmetro (não
   depende do tema) pra funcionar igual em qualquer contexto. */
/* Velocímetro (meio-círculo) — usado no painel "Saúde do Estoque" do Dashboard. */
function irGaugeSvg(pct, opts){
  opts = opts||{};
  const size = opts.size||220, stroke = opts.stroke||22;
  const p = Math.max(0, Math.min(1, pct));
  const cx = size/2, cy = size*0.56, r = (size-stroke)/2 - 4;
  const color = opts.color||'var(--orange)', track = opts.track||'var(--surface2)', textColor = opts.textColor||'var(--ink)';
  const angle = Math.PI - p*Math.PI;
  const polar = ang=>({x:cx+r*Math.cos(ang), y:cy-r*Math.sin(ang)});
  const startPt = polar(Math.PI), endPt = polar(0), valPt = polar(angle);
  const bgArc = `M${startPt.x.toFixed(1)},${startPt.y.toFixed(1)} A${r},${r} 0 0 1 ${endPt.x.toFixed(1)},${endPt.y.toFixed(1)}`;
  // O arco do velocímetro nunca passa de 180°, então o large-arc-flag é sempre 0
  // (só seria 1 se o trecho desenhado pudesse ultrapassar meia volta).
  const valArc = `M${startPt.x.toFixed(1)},${startPt.y.toFixed(1)} A${r},${r} 0 0 1 ${valPt.x.toFixed(1)},${valPt.y.toFixed(1)}`;
  return `<svg viewBox="0 0 ${size} ${(size*0.62).toFixed(0)}" width="${size}" height="${(size*0.62).toFixed(0)}">
    <path d="${bgArc}" fill="none" stroke="${track}" stroke-width="${stroke}" stroke-linecap="round"/>
    ${p>0 ? `<path d="${valArc}" fill="none" stroke="${color}" stroke-width="${stroke}" stroke-linecap="round"/>` : ''}
    <text x="${cx}" y="${cy-16}" text-anchor="middle" font-size="${Math.round(size*0.16)}" font-weight="800" fill="${textColor}">${irFmtPct(p)}</text>
    ${opts.label ? `<text x="${cx}" y="${cy+6}" text-anchor="middle" font-size="${Math.round(size*0.058)}" font-weight="700" fill="${color}">${irEsc(opts.label)}</text>` : ''}
  </svg>`;
}
// Saúde do Estoque = média das 3 acurácias já mostradas nos blocos (Peças/Local/Valor) —
// visão rápida de 1 número só pra saber se o ciclo está indo bem.
function irCalcSaudeEstoque(ind){ return (ind.acuraciaPecas + ind.acuraciaLocal + ind.acuraciaValor) / 3; }
function irRenderSaudeEstoquePanel(ind){
  const saude = irCalcSaudeEstoque(ind);
  const critico = ind.meta - 0.10;
  const cor = saude>=ind.meta ? 'var(--success)' : (saude>=critico ? 'var(--orange)' : 'var(--danger)');
  const statusTxt = saude>=ind.meta ? 'Saudável' : (saude>=critico ? 'Atenção' : 'Crítico');
  return `<div class="panel">
    <h3>Saúde do Estoque</h3>
    <p class="panel-sub">Média entre Acurácia Peças, Local e Valor — visão rápida da saúde geral do ciclo. Meta: ${irFmtPct(ind.meta)}.</p>
    <div class="gauge-row gauge-row-solo">
      ${irGaugeSvg(saude, {color:cor, label:statusTxt, size:300})}
    </div>
  </div>`;
}
function irDonutSvg(pct, opts){
  opts = opts||{};
  const size = opts.size||190, stroke = opts.stroke||28;
  const color = opts.color||'var(--orange)', track = opts.track||'var(--surface2)', textColor = opts.textColor||'var(--ink)';
  const r = (size-stroke)/2, c = size/2, circ = 2*Math.PI*r;
  const dash = Math.max(0,Math.min(1,pct))*circ;
  return `<svg viewBox="0 0 ${size} ${size}" width="${size}" height="${size}">
    <circle cx="${c}" cy="${c}" r="${r}" fill="none" stroke="${track}" stroke-width="${stroke}"/>
    <circle cx="${c}" cy="${c}" r="${r}" fill="none" stroke="${color}" stroke-width="${stroke}" stroke-linecap="round"
      stroke-dasharray="${dash.toFixed(2)} ${circ.toFixed(2)}" transform="rotate(-90 ${c} ${c})"/>
    <text x="${c}" y="${c+size*0.065}" text-anchor="middle" font-size="${Math.round(size*0.19)}" font-weight="800" fill="${textColor}">${irFmtPct(pct)}</text>
  </svg>`;
}
/* Acurácia do ANO, somando todos os ciclos daquele ano. Não é média das
   acurácias dos ciclos: um ciclo pequeno pesaria igual a um grande. Recalcula a
   partir dos totais — divergente sobre contado — que é a mesma conta do ciclo,
   só com a base maior. */
function irAcuraciaDoAno(ano){
  const pares = (IR.comparativoCiclos||[]).filter(({ciclo}) => irCicloAno(ciclo) === ano);
  if(!pares.length) return null;
  let pc=0, pd=0, lc=0, ld=0, vc=0, vd=0, temValor=false;
  for(const {ind} of pares){
    if(!ind) continue;
    // Base da acurácia = saldo lógico. Ciclo processado antes do motor 17 não tem
    // o campo; cai na física, que era o denominador de então — melhor um número
    // do ciclo velho na régua velha do que buraco na série.
    pc += (ind.pecasSaldoLogico!=null ? ind.pecasSaldoLogico : (ind.pecasContadas||0));
    pd += ind.pecasDivergentes||0;
    lc += ind.locaisContadosTotal||0;
    // locaisDivergentes é campo novo — ciclo antigo cai no equivalente que já existia.
    ld += ind.locaisDivergentes!=null ? ind.locaisDivergentes
        : (ind.divergentesPorDia||[]).reduce((x,d)=>x+(d.locais||0),0);
    // Base da acurácia de valor = valor do saldo lógico; ciclo antigo cai no físico.
    const baseValor = ind.valorSaldoLogico!=null ? ind.valorSaldoLogico : ind.valorFisicoTotal;
    if(baseValor!=null){ temValor = true; vc += baseValor; }
    vd += ind.valorDivergenteAbsoluto||0;
  }
  return {
    ano, ciclos: pares.length,
    pecas:  pc>0 ? 1-pd/pc : null,
    locais: lc>0 ? 1-ld/lc : null,
    valor:  (temValor && vc>0) ? 1-vd/vc : null,
    // Totais que geraram cada percentual — o painel mostra base x divergente lado a
    // lado, pra que o número possa ser conferido sem abrir outra tela. É a BASE da
    // conta (saldo lógico), não a quantidade física contada: rotulá-la como
    // "Contado" dava um par de números com que era impossível refazer o percentual.
    pecasBase: pc, pecasDivergentes: pd,
    locaisBase: lc, locaisDivergentes: ld,
    valorBase: temValor ? vc : null, valorDivergente: vd
  };
}
/* Acurácia anual num painel próprio, no lugar do medidor de Saúde do Estoque —
   que era média das três e escondia qual delas estava fora da meta. O título não
   leva o ano: ele muda sozinho todo janeiro, e carimbá-lo obrigaria a lembrar
   disso. O ano aparece como dado, no rodapé. */
function irRenderAcuraciaAnualPanel(){
  const ano = irCicloAno(IR.cicloAtivo);
  const ac = irAcuraciaDoAno(ano);
  if(!ac){
    // Nunca sumir em silêncio: sem isso, um painel vazio e um painel com bug
    // pareciam a mesma coisa (nada na tela), e não dava pra saber qual era.
    const total = (IR.comparativoCiclos||[]).length;
    const msg = IR.comparativoCiclos===null
      ? 'Carregando acurácia do ano...'
      : `Sem dados de acurácia do ano${ano?(' de '+ano):''} (${total} ciclo(s) carregado(s)).`;
    return `<div class="panel"><h3>Acurácia Anual</h3><p class="field-hint">${irEsc(msg)}</p></div>`;
  }
  const linha = (rot, v, cor, base, divergente) => `<div class="acan-row">
    <div class="acan-label">${irEsc(rot)}</div>
    <div class="acan-qt"><span class="k">Base</span><span class="n mono">${base}</span></div>
    <div class="acan-qt"><span class="k">Divergente</span><span class="n mono bad">${divergente}</span></div>
    <div class="acan-track">
      <div class="acan-fill" style="width:${v==null?0:Math.round(Math.max(0,Math.min(1,v))*100)}%;background:${cor};"></div>
      <div class="acan-meta" style="left:${Math.round(IR_META_ACURACIA*100)}%;"></div>
    </div>
    <div class="acan-val mono ${v!=null && v>=IR_META_ACURACIA ? 'good':'bad'}">${v==null?'—':irFmtPct(v)}</div>
  </div>`;
  return `<div class="panel">
    <h3>Acurácia Anual</h3>
    ${linha('Peças',  ac.pecas,  '#FA4616', irFmtInt(ac.pecasBase), irFmtInt(ac.pecasDivergentes))}
    ${linha('Locais', ac.locais, '#001A72', irFmtInt(ac.locaisBase), irFmtInt(ac.locaisDivergentes))}
    ${linha('Valor',  ac.valor,  '#1D1F2A', ac.valorBase==null?'—':irFmtMoneyCompact(ac.valorBase), irFmtMoneyCompact(ac.valorDivergente))}
    <p class="field-hint acan-pe">${irEsc(String(ano))} · ${irFmtInt(ac.ciclos)} ciclo(s) · meta ${irFmtPct(IR_META_ACURACIA)}</p>
    ${irRenderAcuraciaPorCiclo(ano)}
  </div>`;
}
/* O acumulado do ano e a quebra por ciclo moram no mesmo painel: eram o mesmo
   gráfico duas vezes na página, um embaixo do outro. O de cima diz onde o ano
   está; este diz qual ciclo puxou pra lá. */
function irRenderAcuraciaPorCiclo(ano){
  const pares = (IR.comparativoCiclos||[]).filter(({ciclo}) => irCicloAno(ciclo) === ano);
  if(!pares.length) return '';
  const rows = pares.map(({ciclo,ind})=>({
    label: irCicloLabel(ciclo),
    pecas: ind?ind.acuraciaPecas:null, locais: ind?ind.acuraciaLocal:null, valor: ind?ind.acuraciaValor:null
  }));
  return `<div class="acan-ciclos">
    ${irBuildAcuraciaCiclosSvg(rows, {meta:IR_META_ACURACIA, W:560, H:230})}
    <div class="cmp-legend">
      <span><span class="cmp-dot" style="background:#FA4616;"></span>Peças</span>
      <span><span class="cmp-dot" style="background:#001A72;"></span>Locais</span>
      <span><span class="cmp-dot" style="background:#1D1F2A;"></span>Valor</span>
    </div>
  </div>`;
}
function irRenderStatusInventarioPanel(ind){
  // Mesma base do KPI "Andamento" (locaisConcluidos ÷ locaisCongelados) — antes esse
  // donut usava locaisContadosTotal (inclui locais ainda "em contagem", não fechados),
  // o que fazia o % daqui não bater com o card de Andamento do Ciclo.
  const total = ind.locaisCongelados||0, concluidos = ind.locaisConcluidos||0;
  const pct = total>0 ? concluidos/total : 0;

  return `<div class="panel dx-status">
    <h3>Status do Inventário</h3>
    <p class="panel-sub">Percentual de locais concluídos em relação ao total orçado do ciclo.</p>
    <div class="status-donut-row">
      ${irDonutSvg(pct, {size:250, stroke:36})}
      <div class="status-donut-stats">
        <div class="status-donut-stat"><div class="n mono">${irFmtInt(total)}</div><div class="l">Locais totais (orçados)</div></div>
        <div class="status-donut-stat"><div class="n mono good">${irFmtInt(concluidos)}</div><div class="l">Locais concluídos</div></div>
        <div class="status-donut-stat"><div class="n mono bad">${irFmtInt(total-concluidos)}</div><div class="l">Ainda não concluídos</div></div>
      </div>
    </div>
    ${irRenderPioresRuas(ind)}
  </div>`;
}
/* Top 5 ruas com a pior acurácia de peças, no espaço que sobrava ao lado do donut.
   Só entra rua que já tem peça contada: rua ainda não contada fica em 100% (ou 0%)
   por falta de base e ocuparia o ranking sem significar nada. */
/* Ranking por PEÇAS DIVERGENTES, não por percentual de acurácia. Por percentual,
   uma rua com 3 peças contadas e 2 erradas (33%) ficava acima de uma com 133 mil
   peças e 9.436 erradas (92,9%) — o topo da lista enchia de rua irrelevante e a
   que realmente dói não aparecia. O volume absoluto é o que se cobra. A acurácia
   continua ali do lado, como leitura secundária. Vem do ciclo ativo (ind.porRua). */
/* Ruas que existem pra receber ajuste, não pra guardar estoque: a divergência
   delas é o próprio trabalho de acerto sendo registrado, não erro de contagem de
   ninguém. No ranking elas roubavam a vaga de uma rua operacional de verdade. Só
   saem DAQUI — no Resumo por Setor continuam, porque lá o número é o retrato do
   ciclo, não uma lista de quem cobrar. */
const IR_RUAS_AJUSTE = new Set(['AIR']);
function irRenderPioresRuas(ind){
  const rows = (ind.porRua||[])
    .filter(r => r.chave!=='(sem rua)' && !IR_RUAS_AJUSTE.has(String(r.chave||'').trim().toUpperCase())
                 && (r.pecasDivergentes||0) > 0)
    .slice().sort((a,b)=> (b.pecasDivergentes||0) - (a.pecasDivergentes||0)).slice(0,5);
  if(!rows.length) return '';
  const pior = Math.max(...rows.map(r => r.pecasDivergentes||0), 1);
  return `<div class="pior-ruas">
    <div class="pior-ruas-h">5 ruas com mais peças divergentes</div>
    ${rows.map(r=>`<div class="pior-rua">
      <div class="pr-nome">${irEsc(r.chave)}</div>
      <div class="pr-track"><div class="pr-fill" style="width:${Math.round((r.pecasDivergentes||0)/pior*100)}%;"></div></div>
      <div class="pr-val mono bad">${irFmtInt(r.pecasDivergentes)}</div>
      <div class="pr-sub">de ${irFmtInt(r.pecasContadas)} pç contadas · ${irFmtPct(r.acuraciaPecas)} de acurácia</div>
    </div>`).join('')}
  </div>`;
}
/* Contados por Dia e por Mês (modelo "opção 1" aprovado): barras laranja quando bateu
   a meta, cinza quando ficou abaixo, com o % da meta em cada barra e linha da meta
   fininha e clara. O rótulo da meta fica no topo do painel, longe dos números. */
function irBuildContadosBarrasSvg(itens, opts){
  opts = opts||{};
  const temSem = itens.some(it=>it.sem);
  const W = opts.W || 760, H = temSem ? 256 : 240, pL = 10, pR = 10, pT = 38, pB = temSem ? 46 : 30;
  const w = (W-pL-pR)/Math.max(1,itens.length);
  const mx = Math.max(1, ...itens.map(i=>Math.max(i.v, i.meta)))*1.08;
  const y = v => pT + (1-v/mx)*(H-pT-pB);
  const fixa = itens.every(i=>i.meta===itens[0].meta);
  let g = fixa ? `<line x1="${pL}" x2="${W-pR}" y1="${y(itens[0].meta).toFixed(1)}" y2="${y(itens[0].meta).toFixed(1)}" style="stroke:var(--ink-soft)" stroke-width="1" stroke-dasharray="4 4" opacity=".4"/>` : '';
  itens.forEach((it,i)=>{
    const bw = Math.min(70, w*.6), x = pL+i*w+(w-bw)/2, ok = it.v>=it.meta, cx = x+bw/2;
    const alt = Math.max(2, H-pB-y(it.v));
    g += `<g ${it.clique?`onclick="${it.clique}" style="cursor:pointer"`:''} ${it.tip?`onmouseenter="${it.tip}" onmousemove="irMoveDiaTooltip(event)" onmouseleave="irHideDiaTooltip()"`:''}>
      <rect x="${x.toFixed(1)}" y="${y(it.v).toFixed(1)}" width="${bw.toFixed(1)}" height="${alt.toFixed(1)}" rx="5" style="fill:${ok?'var(--orange)':'#C9CEDC'}"/>
      <rect x="${(pL+i*w).toFixed(1)}" y="${pT-30}" width="${w.toFixed(1)}" height="${H-pB-pT+30}" fill="transparent"/>
    </g>`;
    if(!fixa) g += `<line x1="${(pL+i*w+3).toFixed(1)}" x2="${(pL+(i+1)*w-3).toFixed(1)}" y1="${y(it.meta).toFixed(1)}" y2="${y(it.meta).toFixed(1)}" style="stroke:var(--ink-soft)" stroke-width="1" stroke-dasharray="4 4" opacity=".45"/>`;
    g += `<text x="${cx.toFixed(1)}" y="${(y(it.v)-18).toFixed(1)}" text-anchor="middle" font-size="12" font-weight="800" style="fill:var(--ink);paint-order:stroke;stroke:var(--surface);stroke-width:4px;stroke-linejoin:round;">${irFmtInt(it.v)}</text>
      <text x="${cx.toFixed(1)}" y="${(y(it.v)-5).toFixed(1)}" text-anchor="middle" font-size="10" font-weight="700" style="fill:${ok?'var(--success)':'var(--danger)'};paint-order:stroke;stroke:var(--surface);stroke-width:4px;stroke-linejoin:round;">${Math.round(it.v/it.meta*100)}%</text>
      <text x="${cx.toFixed(1)}" y="${H-(it.sem?27:10)}" text-anchor="middle" font-size="11" font-weight="600" style="fill:var(--ink-soft)">${irEsc(it.rot)}</text>${it.sem?`
      <text x="${cx.toFixed(1)}" y="${H-9}" text-anchor="middle" font-size="11.5" font-weight="700" letter-spacing=".06em" style="fill:${it.fds?'var(--orange)':'var(--dx-local,#001A72)'};font-family:Poppins,Inter,system-ui,sans-serif;text-transform:uppercase">${irEsc(it.sem)}</text>`:''}`;
  });
  return `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" style="display:block">${g}</svg>`;
}
/* Meta mensal fixa: meta diária × 21 dias úteis (média do mês). Uma linha reta só,
   igual à do gráfico por dia — por mês exato a linha ficava quebrada. */
const IR_DIAS_UTEIS_MES = 21;
const IR_META_MENSAL = IR_META_DIARIA * IR_DIAS_UTEIS_MES;
// Locais contados por mês do ano do ciclo ativo, somando todos os ciclos do ano
// (mesma fonte e mesma regra de mês da Acurácia mensal).
function irContadosMensalDoAno(){
  const c = IR.cicloAtivo, ano = c ? irCicloAno(c) : null;
  const fontes = (IR.comparativoCiclos||[])
    .filter(p => p.ind && irCicloAno(p.ciclo)===ano)
    .map(p => (c && p.ciclo.id===c.id) ? IR.indicadores : p.ind);
  if(IR.indicadores && !(IR.comparativoCiclos||[]).some(p=>c && p.ciclo.id===c.id)) fontes.push(IR.indicadores);
  const mapa = new Map();
  for(const ind of fontes) for(const m of (ind && ind.porMes) || []){
    if(ano && String(m.mes).slice(0,4)!==String(ano)) continue;
    mapa.set(m.mes, (mapa.get(m.mes)||0) + (m.locaisContados||0));
  }
  return {ano, rows: Array.from(mapa.entries()).sort((a,b)=>a[0].localeCompare(b[0])).map(([mes,total])=>({mes,total}))};
}
function irRenderContadosPorDiaPanel(ind){
  const rows = (ind.contadosPorDia||[]).slice(-10); // últimos 10 dias
  IR._porDiaRua = ind.porDiaRua||{};
  const itensDia = rows.map(r=>({
      rot: new Date(r.dia+'T00:00:00').toLocaleDateString('pt-BR',{day:'2-digit',month:'2-digit'}),
      sem: ['dom','seg','ter','qua','qui','sex','sáb'][new Date(r.dia+'T00:00:00').getDay()],
      fds: [0,6].includes(new Date(r.dia+'T00:00:00').getDay()),
      v: r.total, meta: IR_META_DIARIA, clique: `irAbrirDiaDrawer('${r.dia}')`}));
  const dia = rows.length ? irFluid('contDia', w=>irBuildContadosBarrasSvg(itensDia, {W:w}), 256)
    : '<p class="field-hint">Nenhuma contagem registrada ainda.</p>';
  const {ano, rows: meses} = irContadosMensalDoAno();
  const itensMes = meses.map(m=>({rot: irMesCurto(m.mes), v: m.total, meta: IR_META_MENSAL}));
  const mes = meses.length ? irFluid('contMes', w=>irBuildContadosBarrasSvg(itensMes, {W:w}), 240)
    : `<p class="field-hint">${IR.comparativoCiclos===null ? 'Carregando...' : 'Sem contagem por mês.'}</p>`;
  return `<div class="dx-conta-grid">
    <div class="panel">
      <div class="dx-panel-h"><h3>Contados por Dia (Locais) <small class="dx-ult">últimos 10 dias</small></h3>
        <div class="cmp-legend"><span><span class="dx-meta-leg"></span>Meta ${irFmtInt(IR_META_DIARIA)}</span></div></div>
      ${dia}
    </div>
    <div class="panel">
      <div class="dx-panel-h"><h3>Contados por Mês (Locais) <small class="dx-ult">${irEsc(String(ano||''))}</small></h3>
        <div class="cmp-legend"><span><span class="dx-meta-leg"></span>Meta ${irFmtInt(IR_META_MENSAL)} (${irFmtInt(IR_META_DIARIA)} × ${IR_DIAS_UTEIS_MES} dias úteis)</span></div></div>
      ${mes}
    </div>
  </div>`;
}
// Peças/Valor/Locais divergentes por dia — mesmo estilo do gráfico "Contados por
// Dia" (barras por dia da Data Fim/Situação da rodada final do local), mas sem a
// linha de meta, já que aqui não existe uma meta diária de divergência. Ajuda a
// responder "quando o Net desviou" com números concretos, não só o total do mês.
/* Cada dia mostra o par sistêmica (base) × divergente, na MESMA escala — a
   divergência aparece pequena perto da base, de propósito, porque é assim que
   ela é de verdade. A acurácia do dia (1 − divergente ÷ sistêmica) vira um
   balão acima do par, mesmo critério de meta usado no resto do app.
   Um gráfico por linha (não mais lado a lado): com duas barras por dia em vez
   de uma, o grid de 3 colunas ficava apertado demais pra ler. */
// Barras sistêmica x divergente lado a lado, por dia, com balão de acurácia
// acima do par e um cartão com borda própria em volta de cada dia (deixa
// nítido onde um dia termina e o outro começa). Compartilhado entre o
// Dashboard (rola, sem truncar os dias) e o boletim por e-mail (imagem
// estática de largura fixa — sem como rolar, então trunca pros últimos dias
// que couberem, como os outros gráficos do boletim já faziam).
function irBuildDivergentesComboSvg(rows, campoDiv, campoSist, fmt, opts){
  opts = opts||{};
  const slot = opts.slot || 76;
  const meta = opts.meta!=null ? opts.meta : 0.97;
  const cores = opts.colors || {sist:'var(--blue)', sistGradBottom:'color-mix(in srgb, var(--blue) 15%, white)', div:'var(--orange)', good:'var(--success)', goodBg:'var(--success-light)', bad:'var(--danger)', badBg:'var(--danger-light)', line:'var(--line)', axis:'var(--ink-soft)'};
  // Gradiente na barra sistêmica (azul escuro em cima, esmaece quase até o
  // branco embaixo) — pedido do usuário, opção 3 do mockup. Id com sufixo
  // aleatório porque há vários <svg> na mesma página (um por gráfico) e um
  // <linearGradient> com o mesmo id em dois deles faz um pisar no do outro.
  const gradId = 'irDivGrad'+Math.random().toString(36).slice(2,9);
  const diaLabel = (dia)=> new Date(dia+'T00:00:00').toLocaleDateString('pt-BR',{day:'2-digit',month:'2-digit'});
  const H = opts.semana ? 254 : 236, padT = 54, padB = opts.semana ? 46 : 28, padL = 4, padR = 10;
  const plotH = H - padT - padB;
  let rowsVisiveis = rows, omitidos = 0;
  if(opts.fixedW){
    const maxDias = Math.max(1, Math.floor((opts.fixedW-padL-padR)/slot));
    rowsVisiveis = rows.length > maxDias ? rows.slice(rows.length-maxDias) : rows;
    omitidos = rows.length - rowsVisiveis.length;
  }
  const n = rowsVisiveis.length;
  const W = padL + padR + slot*n;
  // Teto da escala: o maior valor sozinho pode ser um dia bem fora da curva
  // (ex.: lote grande importado de uma vez), e usar ele como teto "esmaga"
  // visualmente todos os outros dias contra o chão do gráfico. Com dados
  // suficientes (4+ dias), o teto vira 3x a mediana quando o maior valor
  // passa bem disso; o(s) dia(s) acima do teto ganham uma barra "cortada"
  // (marca de corte no topo), mas o rótulo sempre mostra o número real.
  const sistVals = rowsVisiveis.map(r=>r[campoSist]||0);
  const trueMax = Math.max(1, ...sistVals);
  let maxS = trueMax;
  if(sistVals.length>=4){
    const sorted = sistVals.slice().sort((a,b)=>a-b);
    const mid = Math.floor(sorted.length/2);
    const mediana = sorted.length%2 ? sorted[mid] : (sorted[mid-1]+sorted[mid])/2;
    if(mediana>0 && trueMax > mediana*3) maxS = mediana*3;
  }
  const barW = slot*(opts.barFrac||0.3), gap = slot*(opts.gapFrac||0.08), fLbl = opts.fontLbl||10;
  const base = padT + plotH;
  const corteMark = (xCentro)=> `<path d="M ${(xCentro-7).toFixed(1)} ${(padT+5).toFixed(1)} l 5 -6 l 4 6 l 5 -6" style="stroke:${cores.axis};stroke-width:1.4;fill:none;opacity:.6"/>`;
  let svg = `<defs><linearGradient id="${gradId}" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0%" style="stop-color:${cores.sist}"/>
    <stop offset="100%" style="stop-color:${cores.sistGradBottom||cores.sist}"/>
  </linearGradient></defs>`;
  for(let i=0;i<n;i++){
    const x = padL + i*slot + 3;
    svg += `<rect x="${x}" y="${padT-22}" width="${slot-6}" height="${base-(padT-22)}" rx="8" style="fill:none;stroke:${cores.line};stroke-width:1"/>`;
  }
  rowsVisiveis.forEach((r,i)=>{
    const sist = r[campoSist]||0, div = r[campoDiv]||0;
    const acc = sist>0 ? 1-div/sist : 1;
    const cx = padL + i*slot + slot/2;
    const hS = sist>0 ? Math.max(3, Math.round(Math.min(sist,maxS)/maxS*plotH)) : 0;
    const hD = div>0 ? Math.max(3, Math.round(Math.min(div,maxS)/maxS*plotH)) : 0;
    const xS = cx - barW - gap/2, xD = cx + gap/2;
    const good = acc>=meta;
    svg += `<rect x="${cx-27}" y="${padT-44}" width="54" height="19" rx="9.5" style="fill:${good?cores.goodBg:cores.badBg}"/>`;
    svg += `<text x="${cx}" y="${padT-30}" text-anchor="middle" font-size="11" font-weight="800" style="fill:${good?cores.good:cores.bad}">${irFmtPct(acc)}</text>`;
    svg += `<rect x="${xS}" y="${base-hS}" width="${barW}" height="${hS}" rx="3" fill="url(#${gradId})"/>`;
    svg += `<rect x="${xD}" y="${base-hD}" width="${barW}" height="${hD}" rx="3" style="fill:${cores.div}"/>`;
    if(sist>maxS) svg += corteMark(xS+barW/2);
    if(div>maxS) svg += corteMark(xD+barW/2);
    svg += `<text x="${xS+barW/2}" y="${base-hS-6}" text-anchor="middle" font-size="${fLbl}" font-weight="700" style="fill:${cores.sist}">${fmt(sist)}</text>`;
    svg += `<text x="${xD+barW/2}" y="${base-hD-6}" text-anchor="middle" font-size="${fLbl}" font-weight="700" style="fill:${cores.div}">${fmt(div)}</text>`;
    svg += `<text x="${cx}" y="${H-(opts.semana?26:8)}" text-anchor="middle" font-size="10.5" style="fill:${cores.axis}">${diaLabel(r.dia)}</text>`;
    if(opts.semana){
      const dw = new Date(r.dia+'T00:00:00').getDay();
      svg += `<text x="${cx}" y="${H-8}" text-anchor="middle" font-size="11.5" font-weight="700" letter-spacing=".06em" style="fill:${dw===0||dw===6?'var(--orange)':'var(--dx-local,#001A72)'};font-family:Poppins,Inter,system-ui,sans-serif;text-transform:uppercase">${['dom','seg','ter','qua','qui','sex','sáb'][dw]}</text>`;
    }
  });
  // preserveAspectRatio="none": o desenho estica pra preencher a largura do
  // elemento (100%) sem mexer na altura. No Dashboard isso faz o gráfico
  // ocupar o painel todo quando os dias cabem (min-width é o piso: só rola
  // quando não cabem mais). No boletim (fixedW) o container já tem largura
  // fixa e os dias já foram truncados pra caber, então não precisa de piso.
  if(opts.fluidW){ const svgF = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" style="display:block;">${svg}</svg>`; return { svgHtml: svgF, omitidos, total: rows.length, visiveis: n }; }
  const style = opts.fixedW ? `display:block;` : `width:100%;min-width:${W}px;height:${H}px;display:block;`;
  const svgHtml = `<svg width="${opts.fixedW?'100%':W}" height="${H}" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" style="${style}">${svg}</svg>`;
  return { svgHtml, omitidos, total: rows.length, visiveis: n };
}
function irRenderDivergentesPorDiaPanel(ind){
  const rows = (ind.divergentesPorDia||[]).slice(-7); // só os últimos 7 dias
  if(!rows.length) return '';
  const META = ind.meta;
  const legenda = `<div class="bi-combo-legend">
    <span><i style="background:var(--blue)"></i>Sistêmica</span>
    <span><i style="background:var(--orange)"></i>Divergente</span>
  </div>`;
  const chart = (campoDiv, campoSist, fmt, titulo, slot, fontLbl, linhas)=>{
    const rowsG = linhas || rows;
    // Cada dia ocupa a largura real do painel dividida pelos dias (nada de esticar).
    const desenha = w => {
      const sl = Math.max(52, (w-14)/rowsG.length);
      const fs = (sl>=96?10:(sl>=80?9.5:9)) - (fontLbl?1:0);
      return irBuildDivergentesComboSvg(rowsG, campoDiv, campoSist, fmt, {slot:sl, fluidW:w, meta:META, barFrac:0.4, gapFrac:0.05, fontLbl:fs, semana:true}).svgHtml;
    };
    return `<div class="panel">
      <h3>${titulo}</h3>
      ${legenda}
      ${irFluid('div_'+campoDiv, desenha, 254)}
    </div>`;
  };
  // Os três são parecidos: ficam lado a lado, com 7 dias cada e a mesma largura por dia.
  return `<div class="dx-div-grid">`
    + chart('pecas','sistema',irFmtInt,'Peças Divergentes (abs.)',66)
    + chart('valor','sistemaValor',irFmtMoneyCompact,'Valor Divergente (abs.)',66,8)
    + chart('locais','locaisTotal',irFmtInt,'Locais Divergentes',66)
    + irRenderItensDivPorDia(rows, chart)
    + `</div>`;
}
/* Itens divergentes por dia (item × local). O motor não grava esse número por
   dia, então ele sai daqui: cada local entra no dia da Data Situação da sua
   rodada final (mesma regra do motor para peças/valor/locais por dia) e cada
   par local × item do dia conta como 1 item; divergente quando a diferença ≠ 0.
   Precisa das contagens e divergências do ciclo, que carregam logo depois da
   tela abrir — até lá o quadro mostra "carregando". */
function irItensPorDiaMapa(){
  const cid = (IR.cicloAtivo||{}).id;
  if(!cid || IR._cicloPesadoId !== cid) return null;
  const obsK = irInvObsChave();
  if(IR._itensDiaCache && IR._itensDiaCache.cid===cid && IR._itensDiaCache.n===IR.divergencias.length && IR._itensDiaCache.obsK===obsK) return IR._itensDiaCache.mapa;
  const ca = IR.cicloAtivo, legado = !!(ca && irEhCicloLegadoAIR(ca.numero, ca.dataAbertura));
  const diaFinal = new Map(); // local -> {dia, rodada}
  for(const c of IR.contagens||[]){
    if(!(c.idConferencia>1) || !c.dataSituacao) continue;
    if(!legado && !irEhMotivoInv(c.motivo)) continue; // só as Obs do filtro do topo
    const at = diaFinal.get(c.local);
    if(!at || c.idConferencia>at.rodada) diaFinal.set(c.local, {dia:String(c.dataSituacao).slice(0,10), rodada:c.idConferencia});
  }
  const mapa = new Map(); // dia -> {itens, itensTotal}
  for(const d of IR.divergencias||[]){
    const f = diaFinal.get(d.local);
    if(!f) continue;
    const g = mapa.get(f.dia) || {itens:0, itensTotal:0};
    g.itensTotal++;
    if(d.diferenca!==0) g.itens++;
    mapa.set(f.dia, g);
  }
  IR._itensDiaCache = {cid, n:(IR.divergencias||[]).length, obsK, mapa};
  return mapa;
}
function irRenderItensDivPorDia(rows, chart){
  const mapa = irItensPorDiaMapa();
  if(!mapa) return `<div class="panel" id="dxItensDiv"><h3>Itens Divergentes</h3><div class="dx-skel" aria-hidden="true"></div></div>`;
  const comItens = rows.map(r=>({...r, itens:(mapa.get(r.dia)||{}).itens||0, itensTotal:(mapa.get(r.dia)||{}).itensTotal||0}));
  return chart.call(null, 'itens', 'itensTotal', irFmtInt, 'Itens Divergentes', 66, null, comItens).replace('<div class="panel">', '<div class="panel" id="dxItensDiv">');
}
/* ---------- Painel lateral do dia (clique na barra de Contados por Dia) ----------
   Ruas do dia (vêm prontas do cálculo) e, quando as contagens do ciclo estão
   carregadas, os locais um a um. Tabelas ordenáveis; clicar numa rua filtra os locais. */
function irDiaLocais(dia){
  const cid = (IR.cicloAtivo||{}).id;
  if(!cid || IR._cicloPesadoId !== cid) return null;
  const ca = IR.cicloAtivo, legado = !!(ca && irEhCicloLegadoAIR(ca.numero, ca.dataAbertura));
  const contados = irLocaisContadosSet();
  const fim = new Map();
  for(const c of IR.contagens||[]){
    if(!(c.idConferencia>=2) || !c.dataSituacao || c.liquidada===false) continue;
    if(!legado && !irEhMotivoInv(c.motivo)) continue;
    const at = fim.get(c.local);
    if(!at || c.idConferencia>at.rodada) fim.set(c.local, {dia:String(c.dataSituacao).slice(0,10), rodada:c.idConferencia, inv:c.inventario, usr:c.usuario});
  }
  const doDia = new Map();
  for(const [local, f] of fim) if(f.dia===dia && contados.has(local)) doDia.set(local, {local, usr:f.usr||'', rodada:f.rodada, pecas:0, pdiv:0, itens:0, vdiv:0, inv:f.inv});
  for(const c of IR.contagens||[]){ const o = doDia.get(c.local); if(o && c.idConferencia===o.rodada && c.inventario===o.inv) o.pecas += c.qtFis||0; }
  for(const d of IR.divergencias||[]){ const o = doDia.get(d.local); if(!o || !d.diferenca) continue; o.pdiv += Math.abs(d.diferenca); o.itens++; o.vdiv += Math.abs(d.vlDivergencia||0); }
  const loc = new Map((IR.locais||[]).map(l=>[l.idLocal, l]));
  return Array.from(doDia.values()).map(o=>{ const l = loc.get(o.local)||{}; return {...o, end:l.descricao||irDescLocal(o.local)||'', rua:irRuaDoLocal(l)||'(sem rua)'}; });
}
function irAbrirDiaDrawer(dia){
  IR._dd = {dia, rua:'', oR:{c:'locais', d:-1}, oL:{c:'pdiv', d:-1}, oI:{c:'abs', d:-1}, it:null};
  irDesenharDiaDrawer();
}
function irDdOrd(qual, c){ const o = IR._dd[qual]; if(o.c===c) o.d = -o.d; else { o.c = c; o.d = -1; } irDesenharDiaDrawer(); }
function irDdRua(r){ IR._dd.rua = IR._dd.rua===r ? '' : r; irDesenharDiaDrawer(); }
/* Itens divergentes do dia: do dia inteiro, de uma rua ou de um local. */
function irDdItens(tipo, val, ev){
  if(ev) ev.stopPropagation();
  const st = IR._dd; st.it = {tipo, val};
  irDesenharDiaDrawer();
  setTimeout(()=>{ const a = document.getElementById('ddItens'); if(a) a.scrollIntoView({behavior:'smooth', block:'start'}); }, 30);
}
function irDdItensFechar(){ IR._dd.it = null; irDesenharDiaDrawer(); }
function irDdFechar(){ const el = document.getElementById('irDiaDrawer'); if(el){ el.classList.remove('on'); el.innerHTML = ''; } IR._dd = null; }
function irDesenharDiaDrawer(){
  const st = IR._dd; if(!st) return;
  let el = document.getElementById('irDiaDrawer');
  if(!el){ el = document.createElement('div'); el.id = 'irDiaDrawer'; el.className = 'ca-drw'; document.body.appendChild(el); }
  const dia = st.dia, dt = new Date(dia+'T00:00:00');
  const ruas = ((IR._porDiaRua||{})[dia]||[]).slice();
  const locais = irDiaLocais(dia);
  const tot = ruas.reduce((a,r)=>({l:a.l+r.locais, p:a.p+r.pecasContadas, d:a.d+r.pecasDivergentes}), {l:0,p:0,d:0});
  const ord = (lst, o, txt)=> lst.sort((a,b)=>{ const x = a[o.c], y = b[o.c]; return (typeof x==='string' ? String(x).localeCompare(String(y),'pt-BR',{numeric:true}) : (x||0)-(y||0)) * o.d * (txt && txt.includes(o.c) ? -1 : 1); });
  ord(ruas, st.oR, ['rua']);
  const th = (qual, c, rot, num)=>{ const o = st[qual], on = o.c===c; return `<th class="th-ord${on?' on':''}${num?' num':''}" onclick="irDdOrd('${qual}','${c}')">${rot}<i>${on?(o.d>0?'▲':'▼'):'↕'}</i></th>`; };
  const fi = irFmtInt;
  const tabRuas = `<div class="ca-tab"><table><thead><tr>${th('oR','rua','Rua')}${th('oR','locais','Locais',1)}${th('oR','pecasContadas','Peças',1)}${th('oR','pecasDivergentes','Peças div.',1)}</tr></thead><tbody>
    ${ruas.length ? ruas.map(r=>`<tr class="clic${st.rua===r.rua?' on':''}" onclick='irDdRua(${JSON.stringify(r.rua).replace(/'/g,"&#39;")})'><td class="mono">${irEsc(r.rua)}</td><td class="num">${fi(r.locais)}</td><td class="num">${fi(r.pecasContadas)}</td><td class="num${r.pecasDivergentes&&locais?' dd-link':''}" ${r.pecasDivergentes&&locais?`onclick='irDdItens("rua", ${JSON.stringify(r.rua).replace(/'/g,"&#39;")}, event)' title="Ver os itens divergentes da rua"`:''} style="${r.pecasDivergentes?'color:#FE5000;font-weight:700':''}">${fi(r.pecasDivergentes)}</td></tr>`).join('') : '<tr><td colspan="4">Sem detalhe</td></tr>'}
    </tbody><tfoot><tr><td>Total</td><td class="num">${fi(tot.l)}</td><td class="num">${fi(tot.p)}</td><td class="num">${fi(tot.d)}</td></tr></tfoot></table></div>`;
  let tabLoc = '';
  if(locais){
    const lst = ord(locais.filter(l=>!st.rua || l.rua===st.rua), st.oL, ['end','rua','usr']);
    const mostra = lst.slice(0, 600);
    tabLoc = `<div class="dd-sub"><b>Locais${st.rua?' · '+irEsc(st.rua):''}</b><span>${fi(lst.length)} locais${st.rua?` · <button type="button" class="btn-link" onclick="irDdRua('${irEsc(st.rua)}')">ver todas as ruas</button>`:''}</span></div>
    <div class="ca-tab"><table><thead><tr>${th('oL','end','Endereço')}${th('oL','rua','Rua')}${th('oL','usr','Usuário')}${th('oL','pecas','Peças',1)}${th('oL','itens','Itens div.',1)}${th('oL','pdiv','Peças div.',1)}${th('oL','vdiv','Valor div.',1)}</tr></thead><tbody>
    ${mostra.length ? mostra.map(l=>`<tr><td class="mono">${irEsc(l.end||l.local)}</td><td class="mono">${irEsc(l.rua)}</td><td>${irEsc(irProdNome(l.usr))}</td><td class="num">${fi(l.pecas)}</td><td class="num">${fi(l.itens)}</td><td class="num${l.pdiv?' dd-link':''}" ${l.pdiv?`onclick="irDdItens('local','${irEsc(l.local)}', event)" title="Ver os itens divergentes do local"`:''} style="${l.pdiv?'color:#FE5000;font-weight:700':''}">${fi(l.pdiv)}</td><td class="num">${l.vdiv?'R$ '+fi(Math.round(l.vdiv)):'—'}</td></tr>`).join('') : '<tr><td colspan="7">Nenhum local.</td></tr>'}
    </tbody></table></div>${lst.length>mostra.length?`<p class="field-hint">Mostrando ${fi(mostra.length)} de ${fi(lst.length)}.</p>`:''}`;
  } else tabLoc = '<p class="field-hint">A lista local a local aparece quando as contagens do ciclo terminam de carregar.</p>';
  let tabIt = '';
  if(locais && st.it){
    const porLocal = new Map(locais.map(l=>[l.local, l]));
    const alvo = st.it.tipo==='local' ? locais.filter(l=>l.local===st.it.val) : (st.it.tipo==='rua' ? locais.filter(l=>l.rua===st.it.val) : locais);
    const ids = new Set(alvo.map(l=>l.local));
    const its = (IR.divergencias||[]).filter(d=>d.diferenca && ids.has(d.local)).map(d=>{ const l = porLocal.get(d.local)||{};
      return {item:String(d.item||''), nome:d.itemNome||'', end:l.end||d.local, rua:l.rua||'', usr:l.usr||'', sis:d.qtdeSistema||0, fis:d.qtdeFisica||0, dif:d.diferenca, abs:Math.abs(d.diferenca), val:d.vlDivergencia||0, mot:d.motivo||''}; });
    ord(its, st.oI, ['item','nome','end','rua','usr','mot']);
    const rot = st.it.tipo==='local' ? 'local '+((porLocal.get(st.it.val)||{}).end||st.it.val) : (st.it.tipo==='rua' ? 'rua '+st.it.val : 'dia inteiro');
    const tp = its.reduce((a,x)=>({f:a.f+Math.min(0,x.dif), s:a.s+Math.max(0,x.dif), v:a.v+x.val}), {f:0,s:0,v:0});
    const rs = v=> (v<0?'−':(v>0?'+':''))+'R$ '+fi(Math.round(Math.abs(v)));
    tabIt = `<div class="dd-sub" id="ddItens"><b>Itens divergentes · ${irEsc(rot)}</b><span>${fi(its.length)} itens · faltou ${fi(Math.abs(tp.f))} pç · sobrou ${fi(tp.s)} pç · net ${rs(tp.v)} · <button type="button" class="btn-link" onclick="irDdItensFechar()">fechar</button></span></div>
    <div class="ca-tab"><table><thead><tr>${th('oI','item','Item')}${th('oI','nome','Descrição')}${th('oI','end','Endereço')}${th('oI','usr','Usuário')}${th('oI','sis','Sistema',1)}${th('oI','fis','Físico',1)}${th('oI','dif','Diferença',1)}${th('oI','val','Valor',1)}</tr></thead><tbody>
    ${its.length ? its.slice(0,800).map(x=>`<tr><td class="mono">${irEsc(x.item)}</td><td class="dd-nome" title="${irEsc(x.nome)}">${irEsc(x.nome)}</td><td class="mono">${irEsc(x.end)}</td><td>${irEsc(irProdNome(x.usr))}</td><td class="num">${fi(x.sis)}</td><td class="num">${fi(x.fis)}</td><td class="num" style="color:${irCaCor(x.dif)};font-weight:700">${x.dif>0?'+':''}${fi(x.dif)}</td><td class="num" style="color:${irCaCor(x.val)}">${rs(x.val)}</td></tr>`).join('') : '<tr><td colspan="8">Nenhum item divergente.</td></tr>'}
    </tbody></table></div>`;
  }
  const pct = Math.round(tot.l/IR_META_DIARIA*100);
  el.innerHTML = `<div class="ca-dr-ov" onclick="irDdFechar()"></div><div class="ca-dr">
    <div class="ca-dr-h"><button type="button" onclick="irDdFechar()">✕</button><span class="mono">Contados por dia</span><b>${dt.toLocaleDateString('pt-BR')} · ${['domingo','segunda','terça','quarta','quinta','sexta','sábado'][dt.getDay()]}</b><small>${fi(tot.l)} locais · ${pct}% da meta de ${fi(IR_META_DIARIA)}</small></div>
    <div class="ca-dr-b">
      <div class="ca-dr-k"><div><span>Locais contados</span><b>${fi(tot.l)}</b></div><div><span>Peças contadas</span><b>${fi(tot.p)}</b></div><div class="${locais?'dd-clic':''}" ${locais?`onclick="irDdItens('dia','')" title="Ver os itens divergentes do dia"`:''}><span>Peças divergentes ${locais?'›':''}</span><b style="color:#FE5000">${fi(tot.d)}</b></div></div>
      <div class="dd-sub"><b>Ruas</b><span>clique numa rua para ver os locais dela</span></div>
      ${tabRuas}
      ${tabLoc}
      ${tabIt}
    </div></div>`;
  el.classList.add('on');
}
document.addEventListener('keydown', ev=>{ if(ev.key==='Escape' && IR._dd) irDdFechar(); });
function irShowDiaTooltip(ev, dia){
  const rows = (IR._porDiaRua||{})[dia]||[];
  const tt = document.getElementById('irChartTooltip');
  if(!tt) return;
  const totalLocais = rows.reduce((s,r)=>s+r.locais,0);
  const totalPecas = rows.reduce((s,r)=>s+r.pecasContadas,0);
  const totalDiv = rows.reduce((s,r)=>s+r.pecasDivergentes,0);
  const dataLabel = new Date(dia+'T00:00:00').toLocaleDateString('pt-BR');
  tt.innerHTML = `<div class="ct-title">${dataLabel}</div>
    <table><thead><tr><th>Rua</th><th>Locais</th><th>Peças</th><th>Peças Div.</th></tr></thead>
    <tbody>${rows.length ? rows.map(r=>`<tr><td>${irEsc(r.rua)}</td><td class="mono">${irFmtInt(r.locais)}</td><td class="mono">${irFmtInt(r.pecasContadas)}</td><td class="mono">${irFmtInt(r.pecasDivergentes)}</td></tr>`).join('') : '<tr><td colspan="4">Sem detalhe</td></tr>'}</tbody>
    <tfoot><tr><td>Total</td><td class="mono">${irFmtInt(totalLocais)}</td><td class="mono">${irFmtInt(totalPecas)}</td><td class="mono">${irFmtInt(totalDiv)}</td></tr></tfoot>
    </table>`;
  tt.classList.remove('hidden');
  irMoveDiaTooltip(ev);
}
function irMoveDiaTooltip(ev){
  const tt = document.getElementById('irChartTooltip');
  if(!tt || tt.classList.contains('hidden')) return;
  const pad = 14;
  let x = ev.clientX + pad, y = ev.clientY + pad;
  const rect = tt.getBoundingClientRect();
  if(x + rect.width > window.innerWidth) x = ev.clientX - rect.width - pad;
  if(y + rect.height > window.innerHeight) y = ev.clientY - rect.height - pad;
  if(x < 4) x = 4; if(y < 4) y = 4;
  // O balão vive dentro do body com zoom: left/top são medidos na escala do zoom,
  // então a posição na tela (px reais do mouse) precisa ser dividida por ele —
  // sem isso o balão aparecia deslocado do cursor quando o zoom não era 100%.
  const z = parseFloat(document.body.style.zoom) || 1;
  tt.style.left = (x/z)+'px';
  tt.style.top = (y/z)+'px';
}
function irHideDiaTooltip(){
  const tt = document.getElementById('irChartTooltip');
  if(tt){ tt.classList.add('hidden'); tt.classList.remove('lt-wrap','lt-wrap-big','ca-tip'); }
}
/* Ordenação por clique no título da coluna (tabelas simples). IR.tabOrdem[tabela] = {col, dir}. */
function irOrdenarTab(tab, col){
  IR.tabOrdem = IR.tabOrdem || {};
  const o = IR.tabOrdem[tab];
  IR.tabOrdem[tab] = (o && o.col===col) ? {col, dir:-o.dir} : {col, dir:-1};
  irRenderView();
}
function irThOrd(tab, col, rot){
  const o = (IR.tabOrdem||{})[tab];
  const on = o && o.col===col;
  return `<th class="th-ord${on?' on':''}" onclick="irOrdenarTab('${tab}','${col}')">${rot}<i>${on?(o.dir>0?'▲':'▼'):'↕'}</i></th>`;
}
function irRenderRuasMaisDivergentesPanel(ind){
  const base = (ind.porRua||[]).filter(r=>r.chave!=='(sem rua)');
  if(!base.length) return `<div class="panel"><h3>Ruas mais divergentes</h3><p class="field-hint">Nenhuma divergência registrada ainda.</p></div>`;
  const meta = ind.meta;
  const ordem = (IR.tabOrdem||{}).ruas || {col:'pecasDivergentes', dir:-1};
  const val = (r, c)=> c==='pctContado' ? (r.locaisOrcados>0 ? r.locaisContados/r.locaisOrcados : 0) : (c==='chave' ? r.chave : (r[c]||0));
  const rowsComPendentes = base.map(r=>({...r, locaisPendentes: irPendentesDaLinha(r)})).sort((a,b)=>{
    const x = val(a, ordem.col), y = val(b, ordem.col);
    const d = (typeof x==='string') ? String(x).localeCompare(String(y), 'pt-BR', {numeric:true}) : x-y;
    return d*ordem.dir || (b.pecasDivergentes-a.pecasDivergentes);
  });
  const th = (c, r)=> irThOrd('ruas', c, r);
  return `<div class="panel">
    <h3>Ruas mais divergentes</h3>
    <div class="table-wrap"><table class="table-grouped">
      <thead>
        <tr class="grupo"><th></th><th colspan="5">Locais</th><th colspan="2">Peças</th><th colspan="3">Valor</th><th colspan="3">Acurácias</th></tr>
        <tr class="cols">
          ${th('chave','Rua')}
          ${th('locaisOrcados','Orçados')}${th('locaisContados','Contados')}${th('pctContado','% Contado')}${th('locaisDivergentes','Divergentes')}${th('locaisPendentes','Pendentes')}
          ${th('pecasContadas','Contadas')}${th('pecasDivergentes','Divergentes')}
          ${th('vlFisicoTotal','Físico')}${th('valorDivergenteLiquido','Líquido')}${th('valorDivergenteAbsoluto','Absoluto')}
          ${th('acuraciaPecas','Peças')}${th('acuraciaPosicoes','Posições')}${th('acuraciaValor','Valor')}
        </tr>
      </thead>
      <tbody>${rowsComPendentes.map(r=>{
        const pct = r.locaisOrcados>0 ? r.locaisContados/r.locaisOrcados : 0;
        const liquido = r.valorDivergenteLiquido||0;
        const corLiquido = liquido<0 ? 'color:var(--danger);' : liquido>0 ? 'color:var(--success);' : '';
        return `<tr${r.pecasDivergentes===0?' style="color:var(--ink-soft);"':''}>
        <td class="mono">${irEsc(r.chave)}</td>
        <td class="mono">${irFmtInt(r.locaisOrcados)}</td>
        <td class="mono">${irFmtInt(r.locaisContados)}</td>
        <td class="mono">${irFmtPct(pct)}</td>
        <td class="mono">${irFmtInt(r.locaisDivergentes)}</td>
        <td class="mono">${irFmtInt(r.locaisPendentes)}</td>
        <td class="mono">${irFmtInt(r.pecasContadas)}</td>
        <td class="mono" style="font-weight:700;">${irFmtInt(r.pecasDivergentes)}</td>
        <td class="mono">${irFmtMoney(r.vlFisicoTotal)}</td>
        <td class="mono" style="${corLiquido}">${irFmtMoney(liquido)}</td>
        <td class="mono">${irFmtMoney(r.valorDivergenteAbsoluto)}</td>
        <td class="mono" style="${irHeatStyle(r.acuraciaPecas, meta)}">${irFmtPct(r.acuraciaPecas)}</td>
        <td class="mono" style="${irHeatStyle(r.acuraciaPosicoes, meta)}">${irFmtPct(r.acuraciaPosicoes)}</td>
        <td class="mono" style="${irHeatStyle(r.acuraciaValor, meta)}">${irFmtPct(r.acuraciaValor)}</td>
      </tr>`;}).join('')}</tbody>
    </table></div>
  </div>`;
}
// Calcula o saldo líquido por item (peças e valor) direto das divergências carregadas
// do ciclo ativo — não depende de campos cacheados nos indicadores, então funciona
// mesmo em ciclos processados antes desses campos existirem (sem precisar reprocessar).
// Mesma regra de "locais concluídos" usada nos KPIs de Acurácia (worker.js) — local
// ainda em contagem/recontagem pode mudar de rodada no próximo reprocessamento, então
// não é um saldo final. Sem esse filtro, "Itens mais Divergentes" somava rodadas
// intermediárias do mesmo local (cada recontagem reabre e reconta o item do zero),
// inflando o saldo de itens muito recontados bem acima do que a QRY0144 mostra.
const IR_LOCAIS_CONCLUIDO = new Set(['convergido','encerrado_sem_convergencia']);
function irSoLocaisConcluidos(divergencias){
  return (divergencias||[]).filter(d=>IR_LOCAIS_CONCLUIDO.has(d.statusLocal));
}
// Pequena duplicata de irEhCicloLegadoAIR (worker.js): o worker roda numa thread
// separada, sem acesso às funções daqui, e vice-versa — por isso a mesma regra
// (Ciclo 1 e 2 de 2026 fecharam por qualquer motivo, não só AIR) existe nos dois.
function irEhCicloLegadoAIR(cicloNumero, dataAbertura){
  const m = /^(\d{4})-\d{2}-\d{2}/.exec(String(dataAbertura||'').trim());
  const ano = m ? +m[1] : (isNaN(new Date(dataAbertura).getTime()) ? null : new Date(dataAbertura).getFullYear());
  const n = Number(cicloNumero);
  return ano===2026 && (n===1 || n===2);
}
function irCalcItemSaldo(divergencias){
  // Este ranking mede o TAMANHO DO ERRO de contagem por item — divergência
  // ABSOLUTA: Σ |físico − sistema|. Sobra num local e falta em outro não se
  // anulam; as duas foram erro. O saldo líquido (Net) continua calculado e
  // aparece ao lado como leitura complementar, mas não é o que ordena a lista.
  // Só motivo AIR (Inventário Rotativo) — o resto do boletim/dashboard (Acurácia,
  // Peças Divergentes etc.) também é só AIR, então essa lista não pode misturar
  // item que divergiu por auditoria ou ajuste de loja com o do ciclo rotativo.
  // Exceção: Ciclo 1/2 de 2026 fecharam por qualquer motivo (mesma regra do
  // worker.js), então não filtra motivo nesses dois.
  const ca = IR.cicloAtivo;
  const soAIR = !(ca && irEhCicloLegadoAIR(ca.numero, ca.dataAbertura));
  const map = new Map();
  for(const d of irSoLocaisConcluidos(divergencias)){
    if(d.diferenca===0) continue;
    if(soAIR && !irEhMotivoInv(d.motivo)) continue;
    let g = map.get(d.item);
    if(!g){ g = {item:d.item, descricao:d.itemNome, saldoQtd:0, saldoValor:0, absQtd:0, absValor:0, locais:new Set()}; map.set(d.item, g); }
    g.saldoQtd += d.diferenca;
    g.saldoValor += d.vlDivergencia;
    g.absQtd += Math.abs(d.diferenca);
    g.absValor += Math.abs(d.vlDivergencia);
    g.locais.add(d.local);
  }
  const itens = Array.from(map.values()).map(g=>({...g, locais:g.locais.size}));
  return {
    topItensAbsQtd:   itens.filter(i=>i.absQtd>0).sort((a,b)=>b.absQtd-a.absQtd).slice(0,20),
    topItensAbsValor: itens.filter(i=>i.absValor>0).sort((a,b)=>b.absValor-a.absValor).slice(0,20)
  };
}
// Busca as divergências do escopo escolhido pro painel "Itens mais Divergentes":
// só o ciclo ativo (padrão, já carregado em memória), um ano inteiro (soma de todos
// os ciclos abertos naquele ano) ou todos os ciclos já processados. É por isso que
// o saldo por item pode "não bater" com um relatório de fora (ex.: QRY0144) — aqui
// é sempre soma líquida (ganho − perda), mas só dentro do escopo escolhido.
async function irCarregarDivergenciasEscopo(escopo){
  if(escopo.tipo==='ano'){
    const ciclosDoAno = IR.ciclos.filter(c=>String(c.dataAbertura||'').slice(0,4)===String(escopo.ano));
    const listas = await Promise.all(ciclosDoAno.map(c=>irGetByCiclo(IR_STORES.divergencias, c.id)));
    return listas.flat();
  }
  if(escopo.tipo==='todos'){
    const listas = await Promise.all(IR.ciclos.map(c=>irGetByCiclo(IR_STORES.divergencias, c.id)));
    return listas.flat();
  }
  return IR.divergencias; // 'ciclo' — já está carregado em memória
}
async function irAtualizarItemDivSaldo(){
  const divs = await irCarregarDivergenciasEscopo(IR.itemDivFiltro);
  IR.itemDivSaldo = irCalcItemSaldo(divs);
  irRenderView();
}
function irOnItemDivEscopoChange(value){
  IR.itemDivFiltro = value.startsWith('ano:') ? {tipo:'ano', ano:value.slice(4)} : {tipo:value};
  irAtualizarItemDivSaldo();
}
function irItemDivEscopoLabel(){
  const f = IR.itemDivFiltro;
  if(f.tipo==='ano') return `no ano ${f.ano} (todos os ciclos)`;
  if(f.tipo==='todos') return 'em todos os ciclos já processados';
  return 'no ciclo atual';
}
function irRenderItemDivEscopoBar(){
  const anos = Array.from(new Set(IR.ciclos.map(c=>String(c.dataAbertura||'').slice(0,4)).filter(Boolean))).sort((a,b)=>b.localeCompare(a));
  const f = IR.itemDivFiltro;
  const valorAtual = f.tipo==='ano' ? 'ano:'+f.ano : f.tipo;
  return `<div class="panel dash-filter-bar" style="margin-bottom:14px;">
    <div class="dash-filter-group">
      <label>Escopo dos itens divergentes</label>
      <select onchange="irOnItemDivEscopoChange(this.value)">
        <option value="ciclo" ${valorAtual==='ciclo'?'selected':''}>Ciclo atual (${irEsc(irCicloLabel(IR.cicloAtivo))})</option>
        ${anos.map(a=>`<option value="ano:${a}" ${valorAtual==='ano:'+a?'selected':''}>Ano ${a} (todos os ciclos)</option>`).join('')}
        <option value="todos" ${valorAtual==='todos'?'selected':''}>Todos os ciclos já processados</option>
      </select>
    </div>
  </div>`;
}
// Alterna a lista "extra" (itens além dos primeiros visíveis) de um painel de itens
// mais divergentes — usado pra não deixar o Dashboard gigante por padrão.
function irToggleCollapse(id, btn){
  const el = document.getElementById(id);
  if(!btn.dataset.moreLabel) btn.dataset.moreLabel = btn.textContent;
  const abrir = el.style.display === 'none';
  el.style.display = abrir ? 'block' : 'none';
  btn.textContent = abrir ? 'Ver menos' : btn.dataset.moreLabel;
}
/* Descrição do item resumida à primeira e à última palavra ("DISCO … FORTG").
   A descrição inteira continua no title da linha, no hover. */
function irResumirDescricao(desc){
  const partes = String(desc||'').trim().split(/\s+/).filter(Boolean);
  if(partes.length<=2) return partes.join(' ');
  return partes[0]+' … '+partes[partes.length-1];
}
function irRenderTopItensPanel(saldo, kind){
  const isValor = kind==='valor';
  const itens = (isValor ? saldo.topItensAbsValor : saldo.topItensAbsQtd) || [];
  const titulo = isValor ? 'Itens mais Divergentes (Valor · ABS)' : 'Itens mais Divergentes (Peças · ABS)';
  const fmt = isValor ? irFmtMoney : irFmtInt;
  const getAbs = i => isValor ? i.absValor : i.absQtd;
  if(!itens.length) return `<div class="panel"><h3>${titulo}</h3><p class="field-hint">Nenhuma divergência registrada ainda.</p></div>`;
  const maxAbs = Math.max(1, ...itens.map(getAbs));
  const VISIVEL = 8;
  const row = i=>`<div class="bi-hbar-row${isValor?' bi-hbar-row-money':''}">
      <div class="bi-hbar-label" title="${irEsc(i.item)} — ${irEsc(i.descricao)}"><span class="mono">${irEsc(i.item)}</span> — ${irEsc(irResumirDescricao(i.descricao)||i.item)}</div>
      <div class="bi-hbar-track"><div class="bi-hbar-fill neg" style="width:${Math.round(getAbs(i)/maxAbs*100)}%;"></div></div>
      <div class="bi-hbar-val">${fmt(getAbs(i))}</div>
    </div>`;
  const visiveis = itens.slice(0, VISIVEL).map(row).join('');
  const resto = itens.slice(VISIVEL);
  const uid = 'ir-col-'+Math.random().toString(36).slice(2,9);
  const lista = resto.length
    ? `<button class="btn-link" style="margin:0 0 6px;" onclick="irToggleCollapse('${uid}', this)">Ver mais (+${resto.length})</button>
       ${visiveis}<div id="${uid}" style="display:none;">${resto.map(row).join('')}</div>`
    : visiveis;
  return `<div class="panel">
    <h3>${titulo}</h3>
    <p class="panel-sub">${isValor ? 'Divergência absoluta de valor por item' : 'Divergência absoluta de peças por item'}, ${irItemDivEscopoLabel()}.</p>
    ${lista}
  </div>`;
}
/* "Se mantivermos o ritmo de peças divergentes por dia": extrapola linear, não é
   previsão sofisticada. Pega a média diária de peças contadas e divergentes
   OBSERVADA até agora (total ÷ nº de dias com fechamento registrado) e projeta
   pros dias úteis que faltam (ind.diasRestantes já exclui fim de semana/feriado),
   somando ao total já realizado — "se o resto do ciclo se parecer com a média do
   que já rodou". */
function irCalcProjecaoAcuracia(ind){
  const dias = (ind.divergentesPorDia||[]).length;
  if(!dias || !ind.diasRestantes || !(ind.pecasContadas>0)) return null;
  const taxaDivDia = ind.pecasDivergentes / dias;
  const taxaContDia = ind.pecasContadas / dias;
  const divProjetado = ind.pecasDivergentes + taxaDivDia*ind.diasRestantes;
  const contProjetado = ind.pecasContadas + taxaContDia*ind.diasRestantes;
  if(!(contProjetado>0)) return null;
  const projetada = Math.max(0, Math.min(1, 1 - divProjetado/contProjetado));
  return {atual: ind.acuraciaPecas, projetada, diasRestantes: ind.diasRestantes, taxaDivDia, taxaContDia};
}
/* ============================================================
   RELATÓRIO PARA E-MAIL (impressão / salvar como PDF)
   ============================================================ */
// Helpers de markup do boletim (imagem gerada por html2canvas) — compartilhados entre
// o boletim geral (irGerarRelatorioEmail) e outros exports de imagem (ex.: produtividade).
const rpTile = (icon, val, label, cls, hint)=>`<div class="rp-tile">
  <div class="rp-tile-num ${cls||''}">${val}</div>
  <div class="rp-tile-label">${label}</div>
  ${hint?`<div class="rp-tile-hint">${hint}</div>`:''}
</div>`;
const rpBlock = (theme, icon, title, tilesHtml)=>`<div class="rp-block theme-${theme}">
  <div class="rp-block-header"><span class="rp-bh-icon">${icon}</span><span class="rp-bh-title">${title}</span></div>
  <div class="rp-block-body">${tilesHtml}</div>
</div>`;
// Sem o texto explicativo (nota) — pedido do usuário: o boletim é pra impressão/
// e-mail, sem espaço sobrando pra legenda; quem quiser o contexto lê no Dashboard.
const rpSectionTitle = (icon, texto)=>`<div class="rp-section-title"><span class="rp-st-icon">${icon}</span><span class="rp-st-text">${texto}</span></div>`;
function irGerarRelatorioEmail(){
  const ind = IR.indicadores, c = IR.cicloAtivo;
  if(!ind || !c){ irShowToast('Sem dados de ciclo pra gerar relatório.', true); return; }
  const metaHint = `Meta: ${irFmtPct(ind.meta)}`;
  const sectionTitle = rpSectionTitle;
  // Cor da célula de acurácia: amarelo bem em cima da meta, vermelho abaixo,
  // verde acima — pedido explícito do usuário (ex.: meta 97% → 97% = amarelo).
  const rpAcColor = (val, meta)=>{
    const diff = val - meta;
    if(Math.abs(diff) < 0.0015) return '#C9A227';
    return diff > 0 ? '#1F8A52' : '#C0392B';
  };
  const rpAcTd = (val, meta)=>`<td style="color:${rpAcColor(val, meta)};font-weight:700;">${irFmtPct(val)}</td>`;

  const blocoPecas = rpBlock('orange','📦','Peças',
    rpTile('🎯', irFmtPct(ind.acuraciaPecas), 'Acurácia Peças', ind.acuraciaPecas>=ind.meta?'good':'bad', metaHint) +
    rpTile('📦', irFmtInt(ind.pecasContadas), 'Peças Contadas', '', 'total físico') +
    rpTile('⚠️', irFmtInt(ind.pecasDivergentes), 'Peças Divergentes (abs.)', 'bad', irFmtInt(ind.itensDivergentes)+' itens')
  );
  const blocoLocais = rpBlock('blue','📍','Locais',
    rpTile('🎯', irFmtPct(ind.acuraciaLocal), 'Acurácia Local', ind.acuraciaLocal>=ind.meta?'good':'bad', metaHint) +
    rpTile('✅', irFmtInt(ind.locaisConcluidos), 'Concluídos', '', 'de '+irFmtInt(ind.locaisContadosTotal)+' contados<br>'+irFmtInt(ind.locaisDivergentes)+' divergentes') +
    rpTile('⏳', irFmtInt(ind.locaisPendentes), 'Pendentes', 'bad', irFmtInt(ind.qtdRecontagens)+' recontagens')
  );
  const blocoValor = rpBlock('black','💰','Valor',
    rpTile('🎯', irFmtPct(ind.acuraciaValor), 'Acurácia Valor', ind.acuraciaValor>=ind.meta?'good':'bad', metaHint) +
    rpTile('💰', irFmtMoneyCompact(ind.valorFisicoTotal), 'Valor Contado', '', 'total físico') +
    rpTile('⚠️', irFmtMoneyCompact(ind.valorDivergenteAbsoluto), 'Valor Divergente (abs.)', 'bad', 'soma absoluta')
  );
  const blocoCiclo = rpBlock('neutral','🔄','Ciclo',
    rpTile('📊', irFmtPct(ind.andamentoCiclo), 'Andamento', '', irFmtInt(ind.locaisConcluidos)+' de '+irFmtInt(ind.locaisCongelados)) +
    rpTile('📅', ind.diasRestantes===null?'—':irFmtInt(ind.diasRestantes), 'Dias Restantes', '', 'dias úteis · exclui feriados') +
    rpTile('⚡', irFmtPct(ind.eficiencia), 'Eficiência', ind.eficiencia>=0.8?'good':(ind.eficiencia<0.5?'bad':''), 'qualidade x velocidade')
  );

  const rua = (ind.porRua||[]).filter(r=>r.chave!=='(sem rua)').slice().sort((a,b)=>b.pecasDivergentes-a.pecasDivergentes);
  const top5Ruas = rua.slice(0, 5);
  const maxRuaDiv = Math.max(1, ...top5Ruas.map(r=>r.pecasDivergentes));
  const rowsLog = irFiltrarLogsValidos(ind.porLog);
  const rowsLogComTotal = rowsLog.length ? [...rowsLog, irCalcLogTotal(rowsLog)] : [];
  // Mesma base do KPI "Andamento" (locaisConcluidos), pra bater com o card de Ciclo.
  const pctContagem = ind.locaisCongelados>0 ? ind.locaisConcluidos/ind.locaisCongelados : 0;
  const rpDonutColors = {color:'#FA4616', track:'#EEF0F4', textColor:'#1D1F2A'};
  const rpLogColors = {pecas:'#FA4616', posicoes:'#001A72', valor:'#1D1F2A', grid:'#E4E7EE', axis:'#6B7280'};
  // Net mensal (QRY410) — a série do ano inteiro, ganho/perda de TODOS os ajustes do
  // CD (não só o ciclo rotativo). Diferente do "Divergente (líq.)" acima, que é só o
  // líquido do ciclo. Fica de fora se a 410 ainda não foi processada.
  const netMensalRows = (IR.net410Data && IR.net410Data.porMes || []).map(m=>({
    mes:m.mes, net:m.net, label: IR_MES_NOMES_ABREV[parseInt(m.mes.slice(5,7),10)-1]
  }));
  const netMensalTotal = netMensalRows.reduce((s,r)=>s+r.net,0);
  // Coluna de Total no fim do gráfico — a tabela logo abaixo já tinha essa coluna,
  // mas ela sai da largura fixa do boletim com muitos meses e fica de fora da
  // imagem gerada. No gráfico ela sempre aparece, porque as barras se reajustam.
  const netMensalRowsComTotal = netMensalRows.length ? [...netMensalRows, {mes:'total', net:netMensalTotal, label:'Total'}] : netMensalRows;
  // Motivos do Net do mês vigente — "vigente" é o mês de hoje se já tiver dado da
  // 410 processado; sem isso (dado ainda não chegou), cai no último mês disponível,
  // que no fim das contas é o mesmo "mês vigente" da operação.
  const mesHoje = new Date().toISOString().slice(0,7);
  const mesVigente = netMensalRows.find(r=>r.mes===mesHoje) || netMensalRows[netMensalRows.length-1];
  const mesVigenteFull = mesVigente ? (IR.net410Data.porMes||[]).find(m=>m.mes===mesVigente.mes) : null;
  // Só motivo que entra no Net — motivo "Não" (ex.: Baixa Insumo) não compõe o
  // número e só confundia aparecendo do lado do que realmente soma.
  const motivosMesTodos = mesVigenteFull ? (mesVigenteFull.porObs||[]).filter(o=>o.considerarNet).sort((a,b)=>Math.abs(b.totalGeral)-Math.abs(a.totalGeral)) : [];
  const motivosMes = motivosMesTodos.slice(0,12);
  // O Total usa ganhos/perdas/net já calculados pelo worker (mesmo campo que gera a
  // linha do mês na tabela "Net Mensal" acima) — e não a soma dos motivos exibidos:
  // porObs lista TODO motivo (inclusive "Não" considera Net, só pra transparência),
  // e somar tudo bateria errado com o Net de verdade, que é só dos motivos "Sim".
  const motivosMesTotal = mesVigenteFull
    ? {entrada: mesVigenteFull.ganhos, saida: mesVigenteFull.perdas, totalGeral: mesVigenteFull.net}
    : {entrada:0, saida:0, totalGeral:0};
  const topItensValor = ((IR.itemDivSaldo && IR.itemDivSaldo.topItensAbsValor) || []).slice(0, 10);
  const maxItemValor = Math.max(1, ...topItensValor.map(i=>i.absValor));
  const topItensQtd = ((IR.itemDivSaldo && IR.itemDivSaldo.topItensAbsQtd) || []).slice(0, 10);
  const maxItemQtd = Math.max(1, ...topItensQtd.map(i=>i.absQtd));
  const html = `<div class="rp-page">
    <div class="rp-hero">
      <div class="rp-hero-top">
        <img src="brand/Logo_LDM_hor_branco.png" alt="Loja do Mecânico" class="rp-hero-logo">
        <div class="rp-hero-status">${irCicloStatus(c)==='aberto'?'Ciclo em andamento':'Ciclo encerrado'}</div>
      </div>
      <div class="rp-hero-badge">Boletim de Inventário</div>
      <h1>Andamento do ${irCicloLabel(c)}</h1>
      <p>Loja do Mecânico · Centro de Distribuição Cajamar</p>
    </div>
    <div class="rp-body">

    <div class="rp-blocks">
      ${blocoPecas}${blocoLocais}${blocoValor}${blocoCiclo}
    </div>

    ${netMensalRows.length ? `${sectionTitle('📈','Net Mensal em Colunas','QRY410 — mesmo valor da tabela abaixo, um mês por coluna pra facilitar a leitura lado a lado')}
    <div class="rp-panel rp-panel-pad">
      ${irBuildColunasComBaseZeroSvg(netMensalRowsComTotal, {campo:'net', fmt:irFmtMoneyCompact, xLabel:r=>r.label, corPos:'#001A72', corNeg:'#C0392B'})}
      <div class="table-wrap" style="margin-top:14px;"><table class="rp-table">
        <thead><tr><th>Indicador</th>${netMensalRows.map(r=>`<th>${irEsc(r.label)}</th>`).join('')}<th>Total ${irEsc(String(IR.net410AnoSel||''))}</th></tr></thead>
        <tbody><tr><td>Net</td>${netMensalRows.map(r=>`<td style="color:${r.net>=0?'#001A72':'#C0392B'};font-weight:700;">${irFmtMoney(r.net)}</td>`).join('')}<td style="font-weight:800;">${irFmtMoney(netMensalTotal)}</td></tr></tbody>
      </table></div>
    </div>` : ''}

    ${motivosMes.length ? `${sectionTitle('🔖','Motivos do Net — '+irEsc(mesVigente.label+'/'+mesVigente.mes.slice(0,4)),'quebra do Net do mês vigente por motivo da observação WMS')}
    <div class="rp-panel"><table class="rp-table">
      <thead><tr><th>Motivo</th><th>Entrada</th><th>Saída</th><th>Total</th></tr></thead>
      <tbody>${motivosMes.map(o=>`<tr>
        <td><span class="mono">${irEsc(o.id)}</span> — ${irEsc(irLegenda410(o.id, IR.net410Legenda))}</td>
        <td style="color:#1F8A52;">${irFmtMoney(o.entrada)}</td>
        <td style="color:#C0392B;">${irFmtMoney(o.saida)}</td>
        <td style="color:${o.totalGeral>=0?'#001A72':'#C0392B'};font-weight:700;">${irFmtMoney(o.totalGeral)}</td>
      </tr>`).join('')}
      <tr>
        <td style="font-weight:800;">Net do mês</td>
        <td style="color:#1F8A52;font-weight:800;">${irFmtMoney(motivosMesTotal.entrada)}</td>
        <td style="color:#C0392B;font-weight:800;">${irFmtMoney(motivosMesTotal.saida)}</td>
        <td style="color:${motivosMesTotal.totalGeral>=0?'#001A72':'#C0392B'};font-weight:800;">${irFmtMoney(motivosMesTotal.totalGeral)}</td>
      </tr></tbody>
    </table></div>` : ''}

    ${sectionTitle('🟡','Status do Inventário','percentual de locais contados')}
    <div class="rp-panel rp-panel-pad">
      <div class="rp-donut-row">
        ${irDonutSvg(pctContagem, rpDonutColors)}
        <div class="rp-donut-stats">
          <div class="rp-donut-stat"><div class="n">${irFmtInt(ind.locaisCongelados)}</div><div class="l">Locais totais (orçados)</div></div>
          <div class="rp-donut-stat"><div class="n good">${irFmtInt(ind.locaisConcluidos)}</div><div class="l">Locais concluídos</div></div>
          <div class="rp-donut-stat"><div class="n bad">${irFmtInt(ind.locaisCongelados-ind.locaisConcluidos)}</div><div class="l">Ainda não concluídos</div></div>
        </div>
        ${top5Ruas.length ? `<div class="rp-month-list">
          <div class="rp-month-title">5 Ruas mais divergentes</div>
          <div class="rp-month-row">
            <div></div><div></div>
            <div class="rp-month-val-head">Peças div.<span class="rp-month-val-sub">Acurácia</span></div>
          </div>
          ${top5Ruas.map(r=>`<div class="rp-month-row">
            <div class="rp-month-label">${irEsc(r.chave)}</div>
            <div class="rp-month-track"><div class="rp-month-fill" style="width:${Math.round(r.pecasDivergentes/maxRuaDiv*100)}%;"></div></div>
            <div class="rp-month-val">${irFmtInt(r.pecasDivergentes)}<span class="rp-month-val-sub">${irFmtPct(r.acuraciaPecas)}</span></div>
          </div>`).join('')}
        </div>` : ''}
      </div>
    </div>

    ${rowsLog.length ? `${sectionTitle('📊','Acurácias por Log','peças, posições e valores — rótulo mostra a % de cada barra')}
    <div class="rp-panel rp-panel-pad">
      ${irBuildLogBarChartSvg(rowsLogComTotal, {colors:rpLogColors})}
      <p class="rp-chart-legend">
        <span style="color:${rpLogColors.pecas};">■</span> Peças &nbsp;
        <span style="color:${rpLogColors.posicoes};">■</span> Posições &nbsp;
        <span style="color:${rpLogColors.valor};">■</span> Valores
      </p>
    </div>

    ${sectionTitle('📶','Contagem por Log','% de locais contados sobre o orçado, por log')}
    <div class="rp-panel rp-panel-pad">
      ${rowsLog.map(r=>`<div class="rp-hbar-row">
        <div class="rp-hbar-label">${irEsc(r.chave)}</div>
        <div class="rp-hbar-track"><div class="rp-hbar-fill" style="width:${Math.round(Math.min(1,r.pctContado)*100)}%;"></div></div>
        <div class="rp-hbar-val">${irFmtPct(r.pctContado)}</div>
      </div>`).join('')}
    </div>` : ''}

    ${ind.contadosPorDia && ind.contadosPorDia.length ? `${sectionTitle('📅','Contados por Dia','locais contados por dia · linha tracejada = meta diária')}
    <div class="rp-panel rp-panel-pad">
      ${irBuildContadosPorDiaSvg(ind.contadosPorDia, IR_META_DIARIA)}
    </div>` : ''}

    ${ind.divergentesPorDia && ind.divergentesPorDia.length ? (()=>{
      // Mesmo gráfico pareado (sistêmica x divergente) do Dashboard, só que com
      // cores em hex fixo (não var(--...)) — o boletim vira imagem via
      // html2canvas, que não resolve variável de CSS de forma confiável — e
      // largura fixa (800, igual aos outros gráficos do boletim): sem como
      // rolar numa imagem estática, então trunca pros últimos dias que couberem.
      const rpComboCores = {good:'#1F8A52', goodBg:'rgba(31,138,82,.10)', bad:'#C0392B', badBg:'rgba(200,56,18,.10)', line:'#E4E7EE', axis:'#6B7280'};
      const rpComboLegend = (corSist, corDiv)=>`<div style="display:flex;gap:14px;font-size:11px;font-weight:600;color:#6B7280;margin-bottom:8px;">
        <span style="display:inline-flex;align-items:center;gap:5px;"><i style="width:9px;height:9px;border-radius:2px;display:inline-block;background:${corSist};"></i>Sistêmica</span>
        <span style="display:inline-flex;align-items:center;gap:5px;"><i style="width:9px;height:9px;border-radius:2px;display:inline-block;background:${corDiv};"></i>Divergente</span>
      </div>`;
      const rpComboNota = (omitidos, total)=> omitidos>0 ? `<div style="font-size:11px;color:#6B7280;margin-bottom:6px;">Mostrando os últimos ${total-omitidos} de ${total} dias</div>` : '';
      // Largura por dia igual nos 3 (ver mesmo ajuste no Dashboard).
      const rpSistCores = {sist:'#001A72', sistGradBottom:'#C9D3EC', div:'#FA4616'};
      const pecas = irBuildDivergentesComboSvg(ind.divergentesPorDia,'pecas','sistema',irFmtInt,{slot:104, meta:ind.meta, fixedW:800, colors:{...rpComboCores, ...rpSistCores}});
      const valor = irBuildDivergentesComboSvg(ind.divergentesPorDia,'valor','sistemaValor',irFmtMoneyCompact,{slot:104, meta:ind.meta, fixedW:800, colors:{...rpComboCores, ...rpSistCores}});
      const locais = irBuildDivergentesComboSvg(ind.divergentesPorDia,'locais','locaisTotal',irFmtInt,{slot:104, meta:ind.meta, fixedW:800, colors:{...rpComboCores, ...rpSistCores}});
      return `${sectionTitle('⚠️','Peças Divergentes por Dia (abs.)','soma da diferença absoluta, por dia de fechamento do local')}
    <div class="rp-panel rp-panel-pad">
      ${rpComboNota(pecas.omitidos, pecas.total)}${rpComboLegend('#001A72','#FA4616')}${pecas.svgHtml}
    </div>
    ${sectionTitle('💰','Valor Divergente por Dia (abs.)','soma do valor divergente absoluto (QRY0843), por dia de fechamento do local')}
    <div class="rp-panel rp-panel-pad">
      ${rpComboNota(valor.omitidos, valor.total)}${rpComboLegend('#001A72','#FA4616')}${valor.svgHtml}
    </div>
    ${sectionTitle('📍','Locais Divergentes por Dia','locais fechados com pelo menos 1 item divergente, por dia')}
    <div class="rp-panel rp-panel-pad">
      ${rpComboNota(locais.omitidos, locais.total)}${rpComboLegend('#001A72','#FA4616')}${locais.svgHtml}
    </div>`;
    })() : ''}

    ${sectionTitle('🛣️','10 Ruas mais divergentes','por peças divergentes (abs.)')}
    <div class="rp-panel"><table class="rp-table">
      <thead><tr><th>Rua</th><th>Peças div. (abs.)</th><th>Locais divergentes</th><th>Valor div. (abs.)</th><th>Acurácia Peças</th><th>Acurácia Locais</th><th>Acurácia Valor</th></tr></thead>
      <tbody>${rua.slice(0, 10).map(r=>`<tr>
        <td>${irEsc(r.chave)}</td>
        <td>${irFmtInt(r.pecasDivergentes)}</td>
        <td>${irFmtInt(r.locaisDivergentes)}</td>
        <td>${irFmtMoney(r.valorDivergenteAbsoluto)}</td>
        ${rpAcTd(r.acuraciaPecas, ind.meta)}
        ${rpAcTd(r.acuraciaPosicoes, ind.meta)}
        ${rpAcTd(r.acuraciaValor, ind.meta)}
      </tr>`).join('') || '<tr><td colspan="7">Sem divergências registradas.</td></tr>'}</tbody>
    </table></div>

    ${topItensQtd.length ? `${sectionTitle('🏷️','Itens mais Divergentes (Peças · ABS)','maior divergência absoluta de peças, '+irItemDivEscopoLabel())}
    <div class="rp-panel rp-panel-pad">
      ${topItensQtd.map(i=>`<div class="rp-hbar-row rp-hbar-row-item">
        <div class="rp-hbar-label" title="${irEsc(i.item)} — ${irEsc(i.descricao)}"><span class="mono">${irEsc(i.item)}</span> — ${irEsc(irResumirDescricao(i.descricao)||i.item)}</div>
        <div class="rp-hbar-track"><div class="rp-hbar-fill" style="width:${Math.round(i.absQtd/maxItemQtd*100)}%;"></div></div>
        <div class="rp-hbar-val">${irFmtInt(i.absQtd)}</div>
      </div>`).join('')}
    </div>` : ''}

    ${topItensValor.length ? `${sectionTitle('🏷️','Itens mais Divergentes (Valor · ABS)','maior divergência absoluta de valor, '+irItemDivEscopoLabel())}
    <div class="rp-panel rp-panel-pad">
      ${topItensValor.map(i=>`<div class="rp-hbar-row rp-hbar-row-item">
        <div class="rp-hbar-label" title="${irEsc(i.item)} — ${irEsc(i.descricao)}"><span class="mono">${irEsc(i.item)}</span> — ${irEsc(irResumirDescricao(i.descricao)||i.item)}</div>
        <div class="rp-hbar-track"><div class="rp-hbar-fill" style="width:${Math.round(i.absValor/maxItemValor*100)}%;"></div></div>
        <div class="rp-hbar-val">${irFmtMoney(i.absValor)}</div>
      </div>`).join('')}
    </div>` : ''}

    </div>
  </div>`;
  // Destinatários salvos em Configurações (Para/Cc) — com eles configurados, o
  // rascunho de e-mail já sai pronto (assunto + números do ciclo no corpo), sem
  // redigitar quem recebe toda vez. Sem envio automático: continua exigindo o
  // clique manual no e-mail aberto, só o preenchimento é que fica automático.
  const emailCfg = IR.boletimEmail || {};
  const hora = new Date().getHours();
  const saudacao = hora<12 ? 'Bom dia' : (hora<18 ? 'Boa tarde' : 'Boa noite');
  // Os números (Acurácia Peças/Local/Valor, Locais concluídos) saíram daqui —
  // já estão na imagem do boletim, repetir em texto era redundante.
  // Corpo bem curto de propósito: um mailto com Para + Cc (muitos endereços) +
  // corpo longo pode passar do limite de tamanho de URL que o Windows aceita ao
  // abrir o programa de e-mail padrão — o excesso é cortado sem aviso, e o que
  // sobra pode embaralhar onde "Para" termina e "Cc" começa. Corpo curto dá mais
  // folga pra lista de destinatários não ser cortada.
  const corpo = `${saudacao}, segue o boletim do ${c.numero}º ciclo.

[Cole a imagem aqui — Ctrl+V]`;
  // A imagem é o próprio Dashboard, exatamente como está na tela (mesmos
  // indicadores e formato), sem o menu nem o botão Report. Fora do Dashboard,
  // cai no boletim montado acima.
  irBaixarBoletimImagem(irReportDashHtml() || html, `Boletim_Ciclo_${c.numero}_${new Date().toISOString().slice(0,10)}.png`, {
    para: emailCfg.para, cc: emailCfg.cc, assunto: `Boletim Inventário — ${irCicloLabel(c)}`, corpo
  });
}
function irReportDashHtml(){
  if(IR.currentTab!=='dashboard') return '';
  const dash = document.querySelector('#viewRoot .dx');
  if(!dash) return '';
  const clone = dash.cloneNode(true);
  clone.querySelectorAll('.dx-report, .ir-dados-novos, script').forEach(e=>e.remove());
  const w = Math.round(dash.offsetWidth);
  const fundo = getComputedStyle(document.body).backgroundColor || '#F6F7FA';
  return `<div class="rp-page rp-dash" style="width:${w+32}px;max-width:none;padding:16px;box-sizing:border-box;background:${fundo}">${clone.outerHTML}</div>`;
}
/* Converte cada SVG de um bloco em <img> PNG antes da captura.

   O html2canvas desenha SVG inline pela conta dele e erra a escala quando o
   viewBox não bate com a caixa: no boletim as curvas saíam comprimidas num canto
   e o eixo com os dias sumia — a rosca, que é quadrada e bate com o viewBox,
   saía certa. Rasterizar aqui tira o SVG do caminho dele: o que chega é uma
   imagem comum, que ele sabe desenhar.

   Serializar exige um SVG que se baste sozinho: dentro de um data: URI não há
   folha de estilo nem variável CSS. Por isso os gráficos são desenhados com
   atributos literais (fill, font-size, stroke), sem class e sem var(). */
/* O SVG vira imagem sozinho, fora da página: cor por classe ou variável de CSS
   (var(--line), .rgx-grade…) se perde e tudo sai preto, linhas somem. Copia o
   estilo que a tela calculou para cada elemento, direto no clone. Fonte da web
   também não carrega dentro da imagem: fica com Arial/Helvetica de reserva. */
const IR_SVG_PROPS = ['fill','fill-opacity','stroke','stroke-width','stroke-opacity','stroke-dasharray','stroke-linecap','stroke-linejoin','paint-order','stop-color','stop-opacity','opacity','font-size','font-weight','font-style','text-anchor','dominant-baseline','letter-spacing','visibility','display'];
function irSvgEstilosInline(orig, clone){
  const a = [orig, ...orig.querySelectorAll('*')], b = [clone, ...clone.querySelectorAll('*')];
  for(let i=0; i<a.length && i<b.length; i++){
    let cs; try{ cs = getComputedStyle(a[i]); }catch(e){ continue; }
    const partes = IR_SVG_PROPS.map(p=>{ const v = cs.getPropertyValue(p); return v ? p+':'+v : ''; }).filter(Boolean);
    const fam = cs.getPropertyValue('font-family');
    if(fam) partes.push('font-family:'+fam.replace(/;/g,'')+', Arial, Helvetica, sans-serif');
    // Mantém o estilo original e acrescenta o calculado por cima (o que vier depois vale):
    // sem isso, estilo escrito só no style (ex.: stop-color do degradê) se perdia.
    const orig = b[i].getAttribute('style');
    b[i].setAttribute('style', (orig ? orig.replace(/;?\s*$/, ';') : '') + partes.join(';'));
  }
}
async function irRasterizarSVGs(raiz, escala){
  const svgs = Array.from(raiz.querySelectorAll('svg'));
  for(const svg of svgs){
    const vb = (svg.getAttribute('viewBox')||'').split(/\s+/).map(Number);
    const w = Number(svg.getAttribute('width')) || vb[2] || svg.clientWidth;
    const h = Number(svg.getAttribute('height')) || vb[3] || svg.clientHeight;
    if(!w || !h) continue;
    const clone = svg.cloneNode(true);
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    clone.setAttribute('width', w); clone.setAttribute('height', h);
    irSvgEstilosInline(svg, clone);
    const texto = new XMLSerializer().serializeToString(clone);
    const url = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(texto);
    try{
      const img = await new Promise((ok, falhou)=>{
        const i = new Image();
        i.onload = ()=>ok(i); i.onerror = falhou;
        i.src = url;
      });
      const cv = document.createElement('canvas');
      cv.width = w * escala; cv.height = h * escala;
      const ctx = cv.getContext('2d');
      ctx.drawImage(img, 0, 0, cv.width, cv.height);
      const saida = document.createElement('img');
      saida.src = cv.toDataURL('image/png');
      saida.width = w; saida.height = h;
      // Herda a classe do SVG pra o CSS da folha continuar mandando no tamanho.
      // Escalar agora é seguro: é PNG a 3x, não mais um SVG pra ele interpretar.
      saida.className = svg.getAttribute('class') || '';
      saida.style.cssText = svg.getAttribute('style') || '';
      saida.style.display = 'block';
      svg.replaceWith(saida);
    }catch(err){ /* falhou a rasterização: deixa o SVG como está */ }
  }
}
async function irBaixarBoletimImagem(html, nomeArquivo, email){
  if(typeof html2canvas==='undefined'){ irShowToast('Não consegui carregar o gerador de imagem (sem internet?).', true); return; }
  const area = document.getElementById('irPrintArea');
  area.innerHTML = html;
  // Cobre a tela inteira (em vez de posicionar fora da viewport, que causava o
  // html2canvas "vazar" pedaços do menu/sidebar na imagem capturada) — assim a
  // captura fica isolada, só com o conteúdo do boletim.
  // align-items:flex-start é essencial aqui: sem isso, o align-items:stretch padrão do
  // flex esticava (e limitava) a altura do .rp-page à viewport, cortando o boletim pela
  // metade na imagem capturada pelo html2canvas.
  area.style.cssText = 'display:flex; justify-content:center; align-items:flex-start; position:fixed; inset:0; z-index:9999; overflow:auto; background:#F6F7FA;';
  irShowToast('Gerando boletim...');
  // O zoom da tela (document.body.style.zoom, o controle no canto inferior) é uma
  // propriedade CSS não padrão que o html2canvas não sabe medir — com ele diferente
  // de 100% a métrica de texto do canvas saía errada e as palavras vinham coladas,
  // sem espaço, na imagem capturada. Zera o zoom só durante a captura e restaura
  // (mesmo em caso de erro) logo depois.
  const zoomOriginal = document.body.style.zoom;
  document.body.style.zoom = 1;
  try{
    await new Promise(r=>setTimeout(r, 60)); // deixa o layout assentar antes de capturar
    const alvo = area.querySelector('.rp-page');
    await irRasterizarSVGs(alvo, 3);
    const canvas = await html2canvas(alvo, {
      backgroundColor:'#F6F7FA', scale:3, useCORS:true,
      width: alvo.scrollWidth, height: alvo.scrollHeight,
      windowWidth: alvo.scrollWidth, windowHeight: alvo.scrollHeight
    });
    const blob = await new Promise(resolve=>canvas.toBlob(resolve, 'image/png'));
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = nomeArquivo;
    document.body.appendChild(a); a.click(); a.remove();
    URL.revokeObjectURL(url);

    /* Copia a imagem pra área de transferência — o mailto não anexa arquivo
       (limitação do próprio protocolo, nenhuma página consegue contornar isso),
       mas com a imagem já copiada o usuário só precisa clicar no corpo do
       e-mail aberto e colar com Ctrl+V, em vez de ir procurar o arquivo baixado
       na pasta de downloads. Alguns navegadores bloqueiam a cópia de imagem sem
       um gesto do usuário bem recente — o clique no botão do boletim conta como
       esse gesto, mas o try/catch segura qualquer falha e cai pro download. */
    let copiou = false;
    try{
      if(navigator.clipboard && window.ClipboardItem){
        await navigator.clipboard.write([new ClipboardItem({'image/png': blob})]);
        copiou = true;
      }
    }catch(clipErr){ /* segue só com o arquivo baixado */ }

    // Por enquanto (pedido do usuário) só baixa e copia a imagem: não abre e-mail
    // nem a tela de compartilhar. Para voltar a abrir o e-mail, troque para true.
    const IR_ABRIR_EMAIL = false;
    if(!IR_ABRIR_EMAIL){
      irShowToast(copiou ? '✓ Imagem baixada e copiada — cole com Ctrl+V onde quiser.' : '✓ Imagem baixada na pasta Downloads.');
      return;
    }
    const numero = IR.cicloAtivo ? IR.cicloAtivo.numero : '';
    const assunto = (email && email.assunto) || `Boletim Inventário — Ciclo ${numero}`;
    let compartilhou = false;
    /* Com destinatários configurados o mailto ganha da folha de compartilhamento:
       ela anexa a imagem sozinha, mas não deixa preencher quem recebe — e o
       pedido aqui é justamente não redigitar os responsáveis todo dia. O corpo
       já vem pronto (saudação, números, marcador de onde colar a imagem e
       despedida) — só acrescenta onde a imagem ficou disponível. */
    if(email && (email.para || email.cc)){
      // RFC 6068 separa endereços por vírgula; o usuário digita com ponto e
      // vírgula, que é o que o Outlook mostra. Normaliza pra vírgula.
      const lista = v => (v||'').split(/[;,]/).map(x=>x.trim()).filter(Boolean).join(',');
      const q = [];
      if(email.cc) q.push('cc='+encodeURIComponent(lista(email.cc)));
      q.push('subject='+encodeURIComponent(assunto));
      q.push('body='+encodeURIComponent(email.corpo||''));
      window.open('mailto:'+encodeURIComponent(lista(email.para))+'?'+q.join('&'), '_blank');
      irShowToast(copiou
        ? '✓ E-mail aberto — clique no corpo e cole a imagem (Ctrl+V), depois envie.'
        : '✓ Boletim baixado e e-mail aberto — anexe a imagem e envie.');
      return;
    }
    // Se o navegador suportar compartilhar arquivo (Web Share API), abre direto
    // a folha de compartilhamento nativa — o usuário escolhe o e-mail e já
    // manda com a imagem anexada, só falta escolher os destinatários.
    // Tela de compartilhamento do Windows desligada por enquanto (pedido do usuário):
    // a imagem é só baixada e copiada, e abre o rascunho de e-mail.
    const IR_USAR_COMPARTILHAR = false;
    if(IR_USAR_COMPARTILHAR && navigator.canShare){
      try{
        const file = new File([blob], nomeArquivo, {type:'image/png'});
        if(navigator.canShare({files:[file]})){
          await navigator.share({files:[file], title:assunto, text:assunto});
          compartilhou = true;
        }
      }catch(shareErr){
        if(shareErr && shareErr.name==='AbortError') compartilhou = true; // usuário cancelou, não é erro
      }
    }
    if(!compartilhou){
      // Sem suporte a compartilhar arquivo: abre um rascunho de e-mail vazio
      // (sem destinatário) pra o usuário só preencher quem recebe e anexar a
      // imagem que já foi baixada — o mailto não permite anexar automaticamente.
      const corpo = `Segue o boletim do Ciclo ${numero}.\n\nAnexe o arquivo "${nomeArquivo}" (baixado agora na pasta de downloads) antes de enviar.`;
      window.open(`mailto:?subject=${encodeURIComponent(assunto)}&body=${encodeURIComponent(corpo)}`, '_blank');
      irShowToast('✓ Boletim baixado e rascunho de e-mail aberto — anexe a imagem e adicione os destinatários.');
    } else {
      irShowToast('✓ Boletim pronto — escolha os destinatários na tela de compartilhamento.');
    }
  }catch(err){
    irShowToast('Erro ao gerar o boletim: '+err.message, true);
  }finally{
    document.body.style.zoom = zoomOriginal;
    area.style.cssText = '';
    area.innerHTML = '';
  }
}
/* ============================================================
   QRY410 — PERDAS E GANHOS NO CD
   Independente do ciclo rotativo (por ano, não por cicloId) — ver worker.js
   runPipeline410() pras regras de negócio (Id Depósito 21 fora, só Lógica 301/302, Saída = negativo,
   legenda de motivos que entram ou não no Net).
   ============================================================ */
function irOnFile410(file){ if(!file) return; IR.net410File = file; irRenderView(); }
function irOnDropFile410(e){ e.preventDefault(); const file = e.dataTransfer.files[0]; if(file) irOnFile410(file); }
function irRemoveFile410(){ IR.net410File = null; irRenderView(); }
async function irSetNet410Ano(ano){
  ano = parseInt(ano, 10);
  IR.net410AnoSel = ano;
  if(IR.caS){ IR.caS.meses = null; IR.caS.dias = []; }
  IR.net410Data = await irGetNet410(ano);
  irSetNet410MesDefault();
  irRenderNetTopFiltro();
  irRenderView();
}
// Mês "atual" = o mês mais recente com movimento nos dados importados (não a data de
// hoje — a QRY410 pode não ter sido atualizada até o mês corrente).
function irSetNet410MesDefault(){
  const rows = (IR.net410Data && IR.net410Data.porMes) || [];
  IR.net410MesSel = rows.length ? rows[rows.length-1].mes : null;
}
function irSetNet410Mes(mes){ IR.net410MesSel = mes; irRenderNetTopFiltro(); irRenderView(); }
// Filtro de Ano/Mês da aba Net — fica no topo do site (mesmo lugar do Ciclo/Mês das
// outras abas, só que trocado quando a aba ativa é a Net), não dentro do corpo da
// página. Selects vivem no index.html (#netAnoFilterSelect/#netMesFilterSelect);
// aqui só populam as opções e mantêm o valor selecionado em dia com o estado.
function irRenderNetTopFiltro(){
  const selAno = document.getElementById('netAnoFilterSelect');
  const selMes = document.getElementById('netMesFilterSelect');
  if(!selAno || !selMes) return;
  const anos = IR.net410Anos||[];
  selAno.innerHTML = anos.map(a=>`<option value="${a}" ${a===IR.net410AnoSel?'selected':''}>${a}</option>`).join('');
  const meses = (IR.net410Data && IR.net410Data.porMes) || [];
  const mesAtual = IR.net410MesSel && meses.some(m=>m.mes===IR.net410MesSel) ? IR.net410MesSel : (meses.length ? meses[meses.length-1].mes : null);
  selMes.innerHTML = meses.map(m=>`<option value="${m.mes}" ${m.mes===mesAtual?'selected':''}>${irEsc(IR_MES_NOMES[parseInt(m.mes.slice(5,7),10)-1]||m.mes)}</option>`).join('');
  selMes.disabled = !meses.length;
}
function irProcessar410(){
  if(IR.net410Processing || !IR.net410File) return Promise.resolve(false);
  IR.net410Processing = true; IR.net410Progress = {stage:'Lendo arquivo...', pct:0};
  irRenderView();
  const file = IR.net410File;
  let _fim; const _p = new Promise(r=>{ _fim = r; });
  file.arrayBuffer().then(buf410=>{
    const worker = irNovoWorker();
    worker.onmessage = async (e)=>{
      const msg = e.data;
      if(msg.type==='progress'){ IR.net410Progress = {stage:msg.stage, pct:msg.pct}; irUpdateProgressUI410(); }
      else if(msg.type==='error410'){
        IR.net410Processing=false; worker.terminate();
        irShowToast('Erro no processamento da QRY410: '+msg.message, true); irRenderView(); _fim(false);
      } else if(msg.type==='done410'){
        IR.net410Processing = false; worker.terminate();
        for(const ano of msg.anos) await irSaveNet410(ano, msg.resumos[ano]);
        // Tudo que foi derivado da 410 antiga precisa cair aqui, senão a tela
        // segue mostrando o número da importação anterior até dar F5.
        IR.div410Cache = null;
        IR.est390Meta = await irGetEstoqueMeta();
        IR.est390Ficha = await irGetConfig('estoque390-ficha');
        const ign = await irGetConfig('auditoria-ignorar-virtuais');
        if(ign!=null) IR.audIgnorarVirtuais = ign;
        IR.audPrefixos = await irGetConfig('auditoria-prefixos');
        IR.net410Anos = await irGetAllNet410Anos();
        IR.net410File = null;
        IR.net410AnoSel = msg.anos[0];
        IR.net410Data = await irGetNet410(IR.net410AnoSel);
        irSetNet410MesDefault();
        irShowToast('✓ QRY410 processada: '+msg.anos.map(a=>a+'').join(', ')+'.');
        irRenderView(); _fim(true);
      }
    };
    worker.onerror = (err)=>{ IR.net410Processing=false; irShowToast('Erro no worker (QRY410): '+err.message, true); irRenderView(); _fim(false); };
    worker.postMessage({type:'process410', buf410}, [buf410]);
  }).catch(err=>{
    IR.net410Processing=false; irShowToast('Erro ao ler arquivo: '+err.message, true); irRenderView(); _fim(false);
  });
  return _p;
}
/* Painel de importação da QRY410 — fica na aba Importação (não na Net) pra não mexer
   no layout do Dashboard/Net com mais um dropzone. Processamento independente do
   'PROCESSAR CICLO' (ver irProcessar410). */
/* ---------- IMPORTAÇÃO DA QRY0390 (ESTOQUE ATUAL) ---------- */
function irOnFile390Est(f){ if(!f) return; IR.est390File = f; irRenderView(); }
function irOnDropFile390Est(e){ e.preventDefault(); const f = e.dataTransfer.files[0]; if(f) irOnFile390Est(f); }
function irRemoveFile390Est(){ IR.est390File = null; irRenderView(); }
/* Devolve uma promessa que resolve quando o worker termina (ou falha). Sem isso
   não dá pra encadear 390 -> 160 -> 410 na ordem certa: as três são assíncronas
   e disparar as três de uma vez faria a 160 ler fichas que a 390 ainda não
   gravou. Resolve também no erro — quem encadeia decide se segue. */
function irProcessarEst390(){
  if(IR.est390Processing || !IR.est390File) return Promise.resolve(false);
  IR.est390Processing = true; IR.est390Progress = {stage:'Lendo arquivo...', pct:0};
  irRenderView();
  let _fim; const _p = new Promise(r=>{ _fim = r; });
  IR.est390File.arrayBuffer().then(buf=>{
    const worker = irNovoWorker();
    worker.onmessage = async ev=>{
      const msg = ev.data;
      if(msg.type==='progress'){ IR.est390Progress = {stage:msg.stage, pct:msg.pct}; irUpdateProgressUI390(); }
      else if(msg.type==='error390'){
        IR.est390Processing = false; worker.terminate();
        irShowToast('Erro na QRY0390: '+msg.message, true); irRenderView(); _fim(false);
      } else if(msg.type==='done390'){
        IR.est390Processing = false; worker.terminate();
        IR.est390Ficha = await irGetConfig('estoque390-ficha');
        IR._itemInfo = null; IR._descLocalTodosCiclos = null; IR._descLocal = null;
        IR.est390File = null;
        irShowToast(irFmtInt(msg.itens)+' itens e '+irFmtInt(msg.locais)+' endereços fichados.');
        irRenderView(); _fim(true);
      }
    };
    worker.onerror = ()=>{ worker.terminate(); IR.est390Processing=false; irShowToast('Falha no processamento da QRY0390.', true); irRenderView(); _fim(false); };
    worker.postMessage({type:'process390', buf390:buf}, [buf]);
  }).catch(err=>{ IR.est390Processing=false; irShowToast('Erro ao ler a QRY0390: '+err.message, true); irRenderView(); _fim(false); });
  return _p;
}
function irUpdateProgressUI390(){
  const st = document.getElementById('ir-390-stage'), fi = document.getElementById('ir-390-fill');
  if(st && fi){ st.textContent = IR.est390Progress.stage; fi.style.width = IR.est390Progress.pct+'%'; }
}

/* As três bases que não pertencem a ciclo nenhum, num painel só. Antes eram três
   painéis inteiros, cada um com título, parágrafo explicativo e dropzone — três
   maneiras visualmente diferentes de fazer a mesma coisa, empilhadas embaixo do
   bloco do ciclo. Aqui viram três cartões iguais, na ordem em que precisam ser
   importadas, cada um mostrando o que já tem carregado. */
const IR_AVULSAS = [
  {id:'390', icone:'📦', titulo:'QRY0390', sub:'Estoque por endereço', input:'ir-file-390-est',
   onFile:'irOnFile390Est', onDrop:'irOnDropFile390Est', remove:'irRemoveFile390Est',
   processa:'irProcessarEst390', botao:'Processar estoque', arquivo:()=>IR.est390File,
   rodando:()=>IR.est390Processing, prog:()=>IR.est390Progress, idStage:'ir-390-stage', idFill:'ir-390-fill'},
  {id:'410', icone:'📄', titulo:'QRY410', sub:'Perdas e ganhos', input:'ir-file-410',
   onFile:'irOnFile410', onDrop:'irOnDropFile410', remove:'irRemoveFile410',
   processa:'irProcessar410', botao:'Processar QRY410', arquivo:()=>IR.net410File,
   rodando:()=>IR.net410Processing, prog:()=>IR.net410Progress, idStage:'ir-410-stage', idFill:'ir-410-fill'}
];
// O que cada base já tem no banco — uma linha, para saber se vale reimportar.
function irAvulsaEstado(id){
  if(id==='390'){
    const f = IR.est390Ficha;
    return f ? irFmtInt(f.locais)+' endereços · '+irFmtInt(f.itens)+' itens · '+irFmtDate(f.importadoEm) : 'nunca importada';
  }
  const anos = IR.net410Anos || [];
  if(!anos.length) return 'nunca importada';
  // Linhas lidas e hora da importação. É o que responde "reimportei e o número não
  // mudou": se o total de linhas sai igual duas vezes seguidas, o arquivo é o
  // mesmo — a planilha atualizou a consulta mas não foi salva, ou a extração não
  // trouxe nada novo. Sem esse número, não dá pra separar isso de um bug na tela.
  const d = IR.net410Data;
  const partes = ['anos: '+anos.join(', ')];
  if(d && d.totalLinhas != null) partes.push(irFmtInt(d.totalLinhas)+' linhas em '+d.ano);
  // Data do movimento mais recente DENTRO do arquivo. É o que responde de vez
  // "reimportei e não mudou": a 410 vem de um dataflow com atualização própria,
  // então o arquivo pode estar salvo hoje e mesmo assim não ter movimento novo.
  // Sem esse dado, a única saída era abrir a planilha e procurar a última data.
  const ultimo = irNet410UltimoMovimento(d);
  if(ultimo) partes.push('movimento até '+irFmtDate(ultimo));
  if(d && d.processedAt) partes.push('lida '+irFmtDataHora(d.processedAt));
  return partes.join(' · ');
}
function irNet410UltimoMovimento(d){
  const dias = (d && d.porDia) || [];
  return dias.length ? dias[dias.length-1].dia : null;
}
// Data e hora curtas, pra comparar duas importações seguidas.
/* Quando os dados do ciclo foram atualizados no app e qual a contagem mais recente
   que eles trazem (topo do Dashboard). */
function irDashAtualizacaoTxt(){
  const m = IR.importMeta || {};
  let ult = m.ultimaContagemEm || '';
  if(!ult && IR._cicloPesadoId===(IR.cicloAtivo||{}).id){
    if(IR._ultCont && IR._ultCont.n===(IR.contagens||[]).length) ult = IR._ultCont.v;
    else { for(const c of IR.contagens||[]) if(c.dataSituacao && c.dataSituacao>ult) ult = c.dataSituacao; IR._ultCont = {n:(IR.contagens||[]).length, v:ult}; }
  }
  if(!m.processedAt && !ult) return '';
  const p = [];
  if(m.processedAt) p.push('Atualizado em <b>'+irFmtDataHora(m.processedAt)+'</b>');
  if(ult) p.push('última contagem <b>'+irFmtDataHora(ult)+'</b>');
  return `<span class="dx-atualiz">🕒 ${p.join(' · ')}</span>`;
}
function irFmtDataHora(s){
  const dt = new Date(s);
  if(isNaN(dt.getTime())) return '—';
  return dt.toLocaleDateString('pt-BR') + ' ' + dt.toLocaleTimeString('pt-BR', {hour:'2-digit', minute:'2-digit'});
}
function irRenderBasesAvulsas(){
  const cartao = b=>{
    const arq = b.arquivo(), rodando = b.rodando(), prog = b.prog();
    return `<div class="av-card ${arq?'has-file':''}">
      <div class="av-top">
        <span class="av-icone">${b.icone}</span>
        <div class="av-nome"><strong>${irEsc(b.titulo)}</strong><span>${irEsc(b.sub)}</span></div>
      </div>
      <div class="av-estado">${irEsc(irAvulsaEstado(b.id))}</div>
      <input type="file" id="${b.input}" accept=".xlsx,.xls,.csv" style="display:none" onchange="${b.onFile}(this.files[0])">
      ${rodando ? `
        <div class="progress-wrap av-prog">
          <div class="progress-stage" id="${b.idStage}">${irEsc(prog.stage)}</div>
          <div class="progress-track"><div class="progress-fill orange" id="${b.idFill}" style="width:${prog.pct}%"></div></div>
        </div>`
      : arq ? `
        <div class="av-arquivo mono">${irEsc(arq.name)}</div>
        <div class="av-acoes">
          <button class="btn btn-primary" onclick="${b.processa}()">${irEsc(b.botao)}</button>
          <button class="btn-link" onclick="${b.remove}()">Remover</button>
        </div>`
      : `<div class="av-acoes"><button class="btn btn-secondary" onclick="document.getElementById('${b.input}').click()">Selecionar</button></div>`}
    </div>`;
  };
  return `<div class="panel">
    <div class="ofe-head"><h3>Bases fora do ciclo</h3></div>
    <div class="av-grid" ondragover="event.preventDefault()">${IR_AVULSAS.map(cartao).join('')}</div>
  </div>`;
}

/* ============================================================
   PASTA CONECTADA (File System Access API)
   ============================================================
   O import manual continua sendo o caminho oficial. Isto aqui só tira do
   usuário a parte chata: achar sete arquivos em duas pastas, toda semana, na
   ordem certa. Ele autoriza a pasta uma vez, o navegador guarda a permissão e
   o dash passa a ler os arquivos sozinho.

   Só existe em navegador baseado em Chromium (Chrome/Edge no desktop) e pode
   ser desligado por política de grupo. Por isso NADA aqui é obrigatório: se a
   API não existe, o botão não aparece e a tela de importação segue igual. */
const IR_PASTA_SUPORTA = typeof window !== 'undefined' && typeof window.showDirectoryPicker === 'function';
/* Cada base e como reconhecê-la pelo nome do arquivo. Os padrões do bloco do
   ciclo são os mesmos do IR_FILE_TYPES de propósito — um só lugar pra errar. */
/* A ordem da lista é a de PROCESSAMENTO (390 -> 160 -> 410, ver irPastaAtualizar).
   A de RECONHECIMENTO pelo nome é outra: o "160" é o padrão mais solto de todos e
   apareceria por acaso no nome de uma 843 ou congelada ("... 160 locais"), então
   ele só é testado depois de todos os outros. */
const IR_PASTA_BASES = [
  {id:'390', label:'QRY0390', desc:'Estoque por endereço', pattern:IR_PAT.p390, auto:true},
  {id:'160', label:'QRY0160', desc:'Tempo parado no endereço', pattern:IR_PAT.p160, auto:true},
  {id:'410', label:'QRY410',  desc:'Perdas e ganhos',      pattern:IR_PAT.p410, auto:true},
  {id:'843', label:'QRY0843', desc:'Ajustes do ciclo',     pattern:IR_PAT.p843, slot:'f843'},
  {id:'cong',label:'Base Congelada', desc:'Locais do ciclo', pattern:IR_PAT.pCong, slot:'fCong'},
  {id:'278', label:'SIGEQ278', desc:'Custo médio',         pattern:IR_PAT.p278, slot:'f278'},
  {id:'051', label:'ZBIQ0051', desc:'Item pai × componente', pattern:IR_PAT.p051, slot:'f051'}
];
const IR_PASTA_ORDEM_RECONHECER = ['390','410','843','cong','278','051','160'];
// .csv entra porque é o formato da atualização automática (Power BI -> Power Automate).
function irPastaBaseDe(nome){
  if(!/\.(xlsx?|csv)$/i.test(nome)) return null;
  const id = IR_PASTA_ORDEM_RECONHECER.find(id=>IR_PASTA_BASES.find(x=>x.id===id).pattern.test(nome));
  return id || null;
}
/* Base grande em partes. A consulta automática ao Power BI traz no máximo cerca de
   1 milhão de células por vez, e a QRY0390 passa disso — ela chega como
   "QRY0390_parte1.csv", "QRY0390_parte2.csv"... na mesma pasta. Aqui as partes
   viram um arquivo só antes de ir pro worker, que continua lendo uma planilha. */
const IR_PARTE_RE = /[\s_\-]*parte[\s_\-]*(\d+)(?=\.[^.]+$)/i;
function irPastaRaizParte(nome){ return nome.replace(IR_PARTE_RE, '').toLowerCase(); }
function irPastaPartesDe(baseId){
  const arq = (IR.pastaArquivos||{})[baseId];
  if(!arq || !IR_PARTE_RE.test(arq.file.name)) return null;
  const raiz = irPastaRaizParte(arq.file.name);
  const partes = ((IR.pastaTodos||{})[baseId]||[])
    .filter(x=>x.pasta===arq.pasta && IR_PARTE_RE.test(x.file.name) && irPastaRaizParte(x.file.name)===raiz)
    .map(x=>x.file)
    .sort((a,b)=>parseInt(a.name.match(IR_PARTE_RE)[1],10) - parseInt(b.name.match(IR_PARTE_RE)[1],10));
  return partes.length > 1 ? partes : null;
}
/* Junta as partes num CSV só: cabeçalho da primeira, só as linhas de dados das
   demais. Partes com cabeçalho diferente não são a mesma consulta — juntar daria
   colunas trocadas sem ninguém perceber, então para com erro. */
async function irPastaJuntarPartes(partes){
  if(!partes.every(f=>/\.csv$/i.test(f.name))) throw new Error('as partes precisam ser todas .csv');
  let cabecalho = null;
  const blocos = [];
  for(const f of partes){
    let t = await f.text();
    if(t.charCodeAt(0) === 0xFEFF) t = t.slice(1);
    const fim = t.indexOf('\n');
    const cab = (fim < 0 ? t : t.slice(0, fim)).replace(/\r$/, '');
    const corpo = fim < 0 ? '' : t.slice(fim + 1).replace(/\s+$/, '');
    if(cabecalho === null) cabecalho = cab;
    else if(cab !== cabecalho) throw new Error(f.name+' tem colunas diferentes da primeira parte');
    if(corpo) blocos.push(corpo);
  }
  const nome = partes[0].name.replace(IR_PARTE_RE, '');
  const maisNova = Math.max(...partes.map(f=>f.lastModified));
  return new File([cabecalho + '\n' + blocos.join('\n') + '\n'], nome, {type:'text/csv', lastModified:maisNova});
}
/* Autorização da pasta. O handle sobrevive a fechar o navegador, mas a
   permissão pode voltar pra "prompt" — e reconceder exige clique do usuário,
   não dá pra fazer sozinho no carregamento da página. */
async function irPastaPermissao(handle, pedir){
  if(!handle || !handle.queryPermission) return 'granted';
  let st = await handle.queryPermission({mode:'read'});
  if(st !== 'granted' && pedir) st = await handle.requestPermission({mode:'read'});
  return st;
}
async function irPastaCarregar(){
  if(!IR_PASTA_SUPORTA) return;
  try{
    const h = await irGetConfig('pasta-handle');
    if(!h) return;
    IR.pastaHandle = h;
    IR.pastaUltimo = await irGetConfig('pasta-ultimo') || {};
    IR.pastaPerm = await irPastaPermissao(h, false);
    if(IR.pastaPerm === 'granted') await irPastaSincronizar();
  }catch(err){ IR.pastaErro = String(err && err.message || err); }
  irPastaAutoRefreshIniciar();
}
async function irPastaConectar(){
  if(!IR_PASTA_SUPORTA) return;
  try{
    const h = await window.showDirectoryPicker({mode:'read', id:'inv-bases'});
    IR.pastaHandle = h; IR.pastaPerm = 'granted'; IR.pastaErro = null;
    await irSetConfig('pasta-handle', h);
    irShowToast('Pasta conectada: '+h.name);
    await irPastaSincronizar();
    irPastaAutoRefreshIniciar();
  }catch(err){
    // Cancelar o seletor é AbortError e não é erro nenhum.
    if(err && err.name === 'AbortError') return;
    IR.pastaErro = 'Não consegui abrir a pasta ('+(err && err.name || 'erro')+'). Se a mensagem falar em política, o TI desligou esse recurso no Edge.';
    irRenderView();
  }
}
async function irPastaReautorizar(){
  if(!IR.pastaHandle) return;
  IR.pastaPerm = await irPastaPermissao(IR.pastaHandle, true);
  if(IR.pastaPerm === 'granted') await irPastaSincronizar(); else irRenderView();
}
async function irPastaDesconectar(){
  IR.pastaHandle = null; IR.pastaArquivos = null; IR.pastaTodos = null;
  IR.pastaCiclos = null; IR.pastaErro = null;
  await irSetConfig('pasta-handle', null);
  irPastaAutoRefreshParar();
  irRenderView();
}
/* Varredura automática em segundo plano, pensada pra tela fixa (TV, painel de
   setor): ninguém vai clicar em "Buscar novidades" ali. Com a pasta já
   conectada e a permissão concedida, relê sozinha a cada 15 minutos. Se a
   permissão cair (ver irPastaPermissao), a varredura falha em silêncio — só
   um clique humano resolve isso, não dá pra automatizar essa parte. */
const IR_PASTA_AUTO_REFRESH_MS = 15*60*1000;
let irPastaAutoTimer = null;
function irPastaAutoRefreshIniciar(){
  if(irPastaAutoTimer || !IR.pastaHandle) return;
  irPastaAutoTimer = setInterval(()=>{ irPastaSincronizar().catch(()=>{}); }, IR_PASTA_AUTO_REFRESH_MS);
}
function irPastaAutoRefreshParar(){
  if(irPastaAutoTimer){ clearInterval(irPastaAutoTimer); irPastaAutoTimer = null; }
}
/* Varre a pasta escolhida e as subpastas de primeiro nível — é o formato
   recomendado (_Atual + uma pasta por ciclo) sem obrigar ninguém a ele: quem
   deixar tudo solto na raiz também funciona.

   Quando a mesma base aparece em dois lugares, vence a MAIS RECENTE. É o que
   resolve a pasta do ciclo fechado esquecida ao lado da do ciclo aberto. */
/* Varre a pasta escolhida e as subpastas até IR_PASTA_NIVEIS de profundidade.
   Não dá pra assumir uma estrutura: cada área organiza do seu jeito — por
   finalidade ("01. Inventário Rotativo", "02. Endereços Transitórios", "03.
   Net"), por ciclo, ou tudo solto. Varrer fundo cobre todas, e o limite de
   pastas visitadas evita passear por uma árvore gigante do OneDrive.

   Quando a mesma base aparece em mais de um lugar, vence a MAIS RECENTE — é o
   que resolve o ciclo fechado ao lado do aberto. Por isso a tabela mostra o
   caminho de cada arquivo: é ali que se enxerga uma escolha errada. */
const IR_PASTA_NIVEIS = 4;
const IR_PASTA_MAX_DIRS = 600;
async function irPastaVarrer(){
  const h = IR.pastaHandle;
  if(!h) return;
  const achados = {};
  const todos = {};
  let visitadas = 0, estourou = false;
  const guardar = (base, file, caminho)=>{
    // Lista completa: cada ciclo tem a sua 843/congelada, e todas precisam
    // sobreviver à varredura. O "vence o mais recente" abaixo continua valendo
    // só para as bases fora do ciclo (390, 160, 410), que são foto única.
    (todos[base] = todos[base] || []).push({file, pasta:caminho});
    const atual = achados[base];
    if(!atual){ achados[base] = {file, pasta:caminho, copias:1}; return; }
    achados[base].copias++;
    if(file.lastModified > atual.file.lastModified){ achados[base].file = file; achados[base].pasta = caminho; return; }
    if(file.lastModified < atual.file.lastModified) return;
    // Empate de data: é o mesmo arquivo copiado pra mais de uma pasta de ciclo.
    // Sem critério, ficava a primeira alfabética — "Ciclo 1" ganhava do "Ciclo 3"
    // e o caminho exibido apontava a pasta errada. Compara numérico, então
    // "Ciclo 3" > "Ciclo 10" > "Ciclo 1" e o caminho bate com o ciclo em curso.
    if(caminho.localeCompare(atual.pasta, 'pt-BR', {numeric:true}) > 0){
      achados[base].file = file; achados[base].pasta = caminho;
    }
  };
  const lerDir = async (dir, caminho, profundidade)=>{
    if(visitadas++ > IR_PASTA_MAX_DIRS){ estourou = true; return; }
    const subs = [];
    for await (const entry of dir.values()){
      if(entry.kind === 'file'){
        const base = irPastaBaseDe(entry.name);
        if(!base) continue;
        // Arquivo temporário do Excel (~$algo.xlsx) não é planilha de verdade.
        if(entry.name.startsWith('~$')) continue;
        try{ guardar(base, await entry.getFile(), caminho); }catch(err){ /* só na nuvem ou sem permissão */ }
      } else if(entry.kind === 'directory' && profundidade > 0
                && !entry.name.startsWith('.') && !entry.name.startsWith('~')){
        subs.push(entry);
      }
    }
    for(const sub of subs) await lerDir(sub, caminho + ' › ' + sub.name, profundidade - 1);
  };
  try{
    await lerDir(h, h.name, IR_PASTA_NIVEIS);
    IR.pastaArquivos = achados;
    IR.pastaTodos = todos;
    IR.pastaVarridoEm = new Date().toISOString();
    IR.pastaErro = estourou
      ? 'A pasta tem muitas subpastas; parei em '+IR_PASTA_MAX_DIRS+'. Se faltar alguma base, conecte uma pasta mais específica.'
      : null;
  }catch(err){
    IR.pastaErro = 'Não consegui ler a pasta: '+(err && err.message || err);
  }
  irRenderView();
}
// Novo = nunca importado por aqui, ou com data de modificação diferente da última vez.
function irPastaNovo(baseId){
  const a = (IR.pastaArquivos||{})[baseId];
  if(!a) return false;
  const u = (IR.pastaUltimo||{})[baseId];
  return !u || u.modificadoEm !== a.file.lastModified || u.nome !== a.file.name
    || (u.partes||1) !== ((irPastaPartesDe(baseId)||[]).length || 1);
}
function irPastaPendentes(){
  return IR_PASTA_BASES.filter(b=>irPastaNovo(b.id));
}
async function irPastaMarcar(baseId){
  const a = (IR.pastaArquivos||{})[baseId];
  if(!a) return;
  IR.pastaUltimo = Object.assign({}, IR.pastaUltimo||{}, {
    [baseId]: {nome:a.file.name, modificadoEm:a.file.lastModified, importadoEm:new Date().toISOString(),
               partes:(irPastaPartesDe(baseId)||[]).length || 1}
  });
  await irSetConfig('pasta-ultimo', IR.pastaUltimo);
}
/* Processa o que mudou, na ordem 390 -> 160 -> 410, uma de cada vez. A ordem
   não é estética: a 160 lê as fichas que a 390 grava, e disparar as duas juntas
   faria a 160 subir sem preço e sem classe local.

   O bloco do ciclo NÃO é processado sozinho de propósito: ele depende do número
   do ciclo e da data de abertura, que são decisão de quem importa. O que dá pra
   automatizar é encher os campos de arquivo — o usuário confere e clica. */
async function irPastaAtualizar(forcar){
  if(IR.pastaProcessando) return;
  const pend = irPastaPendentes();
  if(!forcar && !pend.length){ irShowToast('Nenhuma base nova na pasta.'); return; }
  IR.pastaProcessando = true; irRenderView();
  const feitas = [];
  try{
    for(const base of IR_PASTA_BASES){
      if(!base.auto) continue;
      // "Reimportar tudo" ignora a data do arquivo. A checagem por data economiza
      // processamento, mas cria um beco: se a planilha atualizou a consulta sem
      // salvar, a data não muda, a base fica "em dia" e não há como forçar —
      // exatamente a situação de reimportar três vezes e o número não mudar.
      if(!forcar && !irPastaNovo(base.id)) continue;
      if(!IR.pastaArquivos[base.id]) continue;
      const arq = IR.pastaArquivos[base.id];
      let arquivo = arq.file;
      const partes = irPastaPartesDe(base.id);
      if(partes){
        try{ arquivo = await irPastaJuntarPartes(partes); }
        catch(err){ irShowToast('Erro ao juntar as partes da '+base.label+': '+err.message, true); break; }
      }
      let ok = false;
      if(base.id === '390'){ IR.est390File = arquivo; ok = await irProcessarEst390(); }
      else if(base.id === '160'){ IR.est160File = arquivo; ok = await irProcessar160(); }
      else if(base.id === '410'){ IR.net410File = arquivo; ok = await irProcessar410(); }
      if(ok){ await irPastaMarcar(base.id); feitas.push(base.label); }
      else break; // uma base que falhou derruba as seguintes, que dependem dela
    }
    // Bloco do ciclo: só preenche os campos.
    let slots = 0;
    for(const base of IR_PASTA_BASES){
      if(base.auto || !base.slot) continue;
      const arq = (IR.pastaArquivos||{})[base.id];
      if(!arq) continue;
      if(IR_MULTI_KEYS.has(base.slot)) irAssignFilesToSlots(base.slot, [arq.file]);
      else IR.files[base.slot] = arq.file;
      slots++;
    }
    if(feitas.length) irShowToast('Atualizado: '+feitas.join(', ')+'.');
    if(slots && !(IR.pastaCiclos||[]).length) irShowToast(slots+' arquivo(s) do ciclo prontos — confira o número do ciclo e clique em PROCESSAR CICLO.');
  } finally {
    IR.pastaProcessando = false; irRenderView();
  }
}
/* "Dados de 03/11 15:12": a hora do arquivo MAIS ANTIGO entre as bases automáticas
   encontradas. É o que responde "está fresquinho?" — se uma das três parou de
   chegar, é ela que puxa a hora pra trás e denuncia o atraso. */
function irPastaDadosDe(){
  const datas = IR_PASTA_BASES.filter(b=>b.auto && (IR.pastaArquivos||{})[b.id])
    .map(b=>IR.pastaArquivos[b.id].file.lastModified);
  if(!datas.length) return '';
  const d = new Date(Math.min(...datas));
  return d.toLocaleDateString('pt-BR',{day:'2-digit',month:'2-digit'})+' '+d.toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'});
}
function irPastaQuando(baseId){
  const a = (IR.pastaArquivos||{})[baseId];
  if(!a) return '';
  const d = new Date(a.file.lastModified);
  return d.toLocaleDateString('pt-BR') + ' ' + d.toLocaleTimeString('pt-BR', {hour:'2-digit', minute:'2-digit'});
}
function irRenderPastaPanel(){
  if(!IR_PASTA_SUPORTA) return '';
  if(!IR.pastaHandle){
    return `<div class="panel pasta-panel">
      <div class="ofe-head"><h3>Pasta conectada</h3></div>
      <p class="field-hint">Autorize a pasta das planilhas uma vez e o dash passa a buscar os arquivos sozinho — sem procurar arquivo a cada importação.</p>
      ${IR.pastaErro ? `<p class="pasta-erro">${irEsc(IR.pastaErro)}</p>` : ''}
      <div class="form-actions"><button class="btn btn-primary" onclick="irPastaConectar()">Conectar pasta</button></div>
    </div>`;
  }
  if(IR.pastaPerm !== 'granted'){
    return `<div class="panel pasta-panel">
      <div class="ofe-head"><h3>Pasta conectada</h3></div>
      <p class="field-hint">O navegador precisa que você confirme o acesso a <strong>${irEsc(IR.pastaHandle.name)}</strong> nesta sessão.</p>
      <div class="form-actions">
        <button class="btn btn-primary" onclick="irPastaReautorizar()">Permitir acesso</button>
        <button class="btn btn-secondary" onclick="irPastaDesconectar()">Desconectar</button>
      </div>
    </div>`;
  }
  const pend = irPastaPendentes();
  const linha = b=>{
    const arq = (IR.pastaArquivos||{})[b.id];
    const novo = irPastaNovo(b.id);
    return `<tr class="${novo?'pasta-novo':''}">
      <td><strong>${irEsc(b.label)}</strong><span class="pasta-desc">${irEsc(b.desc)}</span></td>
      <td class="mono">${arq
        ? irEsc(arq.file.name) + '<span class="pasta-caminho">' + irEsc(arq.pasta)
          + (irPastaPartesDe(b.id) ? ` <em class="pasta-copias">${irPastaPartesDe(b.id).length} partes, juntadas na importação</em>`
             : arq.copias > 1 ? ` <em class="pasta-copias">+${arq.copias-1} em outra pasta</em>` : '') + '</span>'
        : '<span class="pasta-falta">não encontrado</span>'}</td>
      <td class="mono">${arq ? irEsc(irPastaQuando(b.id)) : '—'}</td>
      <td>${!arq ? '—' : novo
        ? `<span class="pasta-tag nova">${b.auto ? 'atualiza' : 'preenche'}</span>`
        : '<span class="pasta-tag ok">em dia</span>'}</td>
    </tr>`;
  };
  const pendCiclos = irPastaCiclosPendentes().length;
  const ocupado = IR.pastaProcessando || IR.processing || IR.pastaLendoCiclos;
  return `<div class="panel pasta-panel">
    <div class="pc-topo">
      <span class="pc-ic">📁</span>
      <span class="pc-tx">
        <strong class="mono">${irEsc(IR.pastaHandle.name)}</strong>
        <span>${irPastaDadosDe() ? 'Dados de '+irEsc(irPastaDadosDe())+' · ' : ''}${IR.pastaVarridoEm ? 'Lida às '+irEsc(new Date(IR.pastaVarridoEm).toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'})) : 'Ainda não lida'}${
          pendCiclos ? ' · '+pendCiclos+' ciclo(s) novo(s)' : ''}${
          pend.length ? ' · '+pend.length+' base(s) fora do ciclo pra atualizar' : ''}</span>
      </span>
      <span class="pc-bt">
        <button class="btn btn-primary" onclick="irPastaSincronizar()" ${ocupado?'disabled':''}>${
          ocupado ? 'Trabalhando...' : 'Buscar novidades'}</button>
        <button class="btn-link" onclick="irPastaConectar()">Trocar pasta</button>
        <button class="btn-link" onclick="irPastaDesconectar()">Desconectar</button>
      </span>
    </div>
    ${IR.pastaErro ? `<p class="pasta-erro">${irEsc(IR.pastaErro)}</p>` : ''}
    ${irRenderPastaCiclos()}
    <details class="pc-det">
      <summary>Bases fora do ciclo (QRY0390, QRY0160, QRY410)</summary>
      <div class="table-wrap"><table class="pasta-table">
        <thead><tr><th>Base</th><th>Arquivo na pasta</th><th>Modificado em</th><th>Situação</th></tr></thead>
        <tbody>${IR_PASTA_BASES.map(linha).join('')}</tbody>
      </table></div>
      <div class="form-actions">
        <button class="btn btn-secondary" onclick="irPastaAtualizar(true)" ${ocupado?'disabled':''}
          title="Reprocessa 390, 160 e 410 mesmo que a data do arquivo não tenha mudado">Reimportar bases fora do ciclo</button>
      </div>
    </details>
  </div>`;
}

/* ============================================================
   PASTA -> CICLOS (importação em lote)
   ============================================================
   A varredura já sabia achar as planilhas; o que ela fazia era jogar fora todas
   menos a mais recente de cada base — e por isso a importação continuava sendo
   ciclo a ciclo, na mão, toda vez.

   Aqui a lista completa (IR.pastaTodos) é agrupada POR CICLO: cada QRY0843
   encontrada é lida num worker, que devolve número, ano e janela de datas; as
   843 que caem no mesmo ciclo viram partes de um grupo só. A congelada, a
   SIGEQ278 e a ZBIQ0051 são encaixadas em cada grupo pela pasta em que estão e,
   quando isso não decide, pela data do arquivo.

   O que já foi importado fica registrado por ASSINATURA dos arquivos (nome,
   tamanho e data). Arquivo que não mudou não reprocessa — sem isso, abrir o
   dash reprocessaria anos de ciclo toda vez. */
const IR_PASTA_CICLO_BASES = [
  {id:'843',  slot:'files843',  label:'QRY0843'},
  {id:'cong', slot:'filesCong', label:'Base Congelada'},
  {id:'278',  slot:'files278',  label:'SIGEQ278'},
  {id:'051',  slot:'files051',  label:'ZBIQ0051'}
];
function irPastaChaveArq(file){ return file.name+'|'+file.size+'|'+file.lastModified; }
function irPastaCicloChave(g){ return g.numero+'/'+g.ano; }
// "Ciclo 3 - 2026", "Ciclo 3/2026", "ciclo 03 — 2026" — pega o segmento da
// pasta que tem "Ciclo N" seguido de um ano de 4 dígitos perto, não importa
// o separador entre eles. null quando a pasta não segue esse padrão (arquivo
// solto na raiz, por exemplo) — aí quem decide é a detecção por conteúdo.
function irPastaCicloFromPath(caminho){
  const m = String(caminho||'').match(/ciclo\s*0*(\d{1,2})[^0-9]{0,6}(20\d{2})/i);
  if(!m) return null;
  const numero = parseInt(m[1],10), ano = parseInt(m[2],10);
  if(numero<1 || numero>4) return null;
  return {numero, ano};
}
// Lê UMA 843 e devolve o ciclo dela. O resultado fica em cache pela assinatura do
// arquivo: reler dez planilhas grandes a cada abertura do dash é caro e inútil.
function irPastaDetectar843(file){
  return file.arrayBuffer().then(buf=>new Promise(res=>{
    const w = irNovoWorker();
    w.onmessage = ev=>{ if(ev.data.type!=='done843detect') return; w.terminate(); res(ev.data); };
    w.onerror = ()=>{ w.terminate(); res({erro:'não consegui ler o arquivo'}); };
    w.postMessage({type:'detect843', bufs843:[buf]}, [buf]);
  })).catch(err=>({erro:String(err && err.message || err)}));
}
/* Escolhe os arquivos de uma base (congelada/278/051) para um ciclo.

   1. Mesma pasta da 843 — é o caso da pasta por ciclo, e o mais confiável.
   2. Se a pasta é compartilhada por mais de um ciclo (tudo solto na raiz), a
      pasta não distingue nada: vale a data do arquivo.
   3. A congelada é do ciclo: fora da janela dele, não serve. A 278 e a 051 são
      tabelas de preço/estrutura e valem a mais recente até o fim do ciclo. */
function irPastaEscolherBase(baseId, g, pastasCompartilhadas, pastasDeOutros){
  let lista = (IR.pastaTodos||{})[baseId] || [];
  if(!lista.length) return [];
  const compartilhada = Array.from(g.pastas).some(p=>pastasCompartilhadas.has(p));
  if(!compartilhada){
    const mesma = lista.filter(a=>g.pastas.has(a.pasta));
    if(mesma.length) return mesma;
    /* Arquivo que mora na pasta de OUTRO ciclo é daquele ciclo, não deste — sem
       isso, um ciclo sem congelada roubava a congelada do ciclo seguinte e
       processava com a base errada, o que é pior do que não processar. */
    lista = lista.filter(a=>!pastasDeOutros.has(a.pasta));
    if(!lista.length) return [];
  }
  const dia = 86400000;
  const inicio = new Date(g.dataAbertura+'T00:00:00').getTime();
  const fim = new Date((g.dataPrevistaTermino||g.dataAbertura)+'T23:59:59').getTime() + 60*dia;
  const ate = lista.filter(a=>a.file.lastModified <= fim);
  const cand = ate.length ? ate : lista;
  const maisNovo = arr => arr.slice().sort((a,b)=>b.file.lastModified-a.file.lastModified)[0];
  if(baseId === 'cong'){
    const janela = cand.filter(a=>a.file.lastModified >= inicio - 30*dia);
    return janela.length ? [maisNovo(janela)] : [];
  }
  return irPastaComPartes(maisNovo(cand), lista);
}
/* A SIGEQ278 automática chega em partes (SIGEQ278_parte1.csv...). Escolher só "a
   mais nova" pegaria uma parte e deixaria o preço de dois terços dos itens de
   fora. Quando o escolhido é uma parte, vão junto as irmãs da mesma pasta — o
   worker já lê várias planilhas da mesma base e junta as linhas. */
function irPastaComPartes(escolhido, lista){
  if(!IR_PARTE_RE.test(escolhido.file.name)) return [escolhido];
  const raiz = irPastaRaizParte(escolhido.file.name);
  return lista.filter(a=>a.pasta===escolhido.pasta && IR_PARTE_RE.test(a.file.name)
      && irPastaRaizParte(a.file.name)===raiz)
    .sort((a,b)=>parseInt(a.file.name.match(IR_PARTE_RE)[1],10) - parseInt(b.file.name.match(IR_PARTE_RE)[1],10));
}
// Monta IR.pastaCiclos a partir da varredura. Não processa nada.
async function irPastaMapearCiclos(){
  const todos = IR.pastaTodos || {};
  const lista843 = todos['843'] || [];
  IR.pastaLendoCiclos = true; irRenderView();
  try{
    if(IR.pastaDeteccao == null) IR.pastaDeteccao = (await irGetConfig('pasta-deteccao')) || {};
    if(IR.pastaImportados == null) IR.pastaImportados = (await irGetConfig('pasta-ciclos')) || {};
    const cache = IR.pastaDeteccao;
    let mudouCache = false;
    const grupos = new Map();
    for(const arq of lista843){
      const chave = irPastaChaveArq(arq.file);
      let det = cache[chave];
      // Detecção gravada antes do fim de trimestre existir não sabe corrigir a
      // janela do ciclo aberto — vale reler o arquivo uma vez.
      if(det && !det.erro && !det.fimTrimestre) det = null;
      if(!det){ det = await irPastaDetectar843(arq.file); cache[chave] = det; mudouCache = true; }
      if(det.erro || !det.numero || !det.ano) continue;
      // A pasta (quando organizada como "Ciclo N - AAAA") só decide quando o
      // CONTEÚDO não tem um voto claro (origem 'trimestre' — nenhuma Obs
      // Inventário bateu com "N CICLO", só o chute pela data). Uma contagem
      // que avança pros primeiros dias do trimestre seguinte caindo nesse
      // chute é o caso que a pasta resolve. Mas se o conteúdo TEM uma
      // observação explícita (origem 'obs'), ela é a fonte mais confiável que
      // existe — é o que o WMS gravou — e vale mais que o nome da pasta: um
      // arquivo pode ter sido salvo na pasta errada (caso real: 843 de
      // verdade do Ciclo 4, mas salva dentro de "Ciclo 3 - AAAA" por engano).
      const daPasta = det.origem!=='obs' ? irPastaCicloFromPath(arq.pasta) : null;
      const numero = daPasta ? daPasta.numero : det.numero;
      const ano = daPasta ? daPasta.ano : det.ano;
      const termino = irTerminoDoCiclo(det);
      const k = numero+'/'+ano;
      let g = grupos.get(k);
      if(!g){
        g = {numero, ano, dataAbertura:det.dataAbertura,
             dataPrevistaTermino:termino, origem: daPasta ? 'pasta' : det.origem,
             pastas:new Set(), arquivos:{'843':[]}};
        grupos.set(k, g);
      }
      if(det.dataAbertura < g.dataAbertura) g.dataAbertura = det.dataAbertura;
      if(termino > g.dataPrevistaTermino) g.dataPrevistaTermino = termino;
      g.pastas.add(arq.pasta);
      g.arquivos['843'].push(arq);
    }
    // Pasta que guarda 843 de mais de um ciclo não serve pra decidir nada.
    const contaPorPasta = new Map();
    for(const g of grupos.values()){
      for(const p of g.pastas) contaPorPasta.set(p, (contaPorPasta.get(p)||0)+1);
    }
    const compartilhadas = new Set(Array.from(contaPorPasta.entries()).filter(([,n])=>n>1).map(([p])=>p));
    for(const g of grupos.values()){
      const deOutros = new Set();
      for(const outro of grupos.values()){
        if(outro === g) continue;
        for(const p of outro.pastas) if(!g.pastas.has(p)) deOutros.add(p);
      }
      for(const b of IR_PASTA_CICLO_BASES){
        if(b.id === '843') continue;
        g.arquivos[b.id] = irPastaEscolherBase(b.id, g, compartilhadas, deOutros);
      }
      g.assinatura = IR_PASTA_CICLO_BASES
        .map(b=>(g.arquivos[b.id]||[]).map(a=>irPastaChaveArq(a.file)).sort().join(','))
        .join(' :: ');
    }
    IR.pastaCiclos = Array.from(grupos.values())
      .sort((a,b)=>(a.ano-b.ano) || (a.numero-b.numero));
    if(mudouCache) await irSetConfig('pasta-deteccao', cache);
  }catch(err){
    IR.pastaErro = 'Não consegui identificar os ciclos da pasta: '+(err && err.message || err);
  } finally {
    IR.pastaLendoCiclos = false; irRenderView();
  }
}
function irPastaCicloFaltando(g){
  return IR_PASTA_CICLO_BASES.filter(b=>!(g.arquivos[b.id]||[]).length).map(b=>b.label);
}
function irPastaCicloEstado(g){
  if(IR.pastaFilaAtual === irPastaCicloChave(g)) return 'processando';
  if(irPastaCicloFaltando(g).length) return 'incompleto';
  const reg = (IR.pastaImportados||{})[irPastaCicloChave(g)];
  return reg && reg.assinatura === g.assinatura ? 'importado' : 'pendente';
}
async function irPastaMarcarCiclo(g){
  IR.pastaImportados = Object.assign({}, IR.pastaImportados||{}, {
    [irPastaCicloChave(g)]: {assinatura:g.assinatura, importadoEm:new Date().toISOString()}
  });
  await irSetConfig('pasta-ciclos', IR.pastaImportados);
}
function irPastaCiclosPendentes(){
  return (IR.pastaCiclos||[]).filter(g=>irPastaCicloEstado(g)==='pendente');
}
/* A fila. Do ciclo mais antigo pro mais novo — é a ordem que o encerramento
   automático espera (processar um ciclo fecha os anteriores). Um erro para a
   fila: insistir nos seguintes só empilha mensagem de erro. */
async function irPastaProcessarCiclos(forcarChave){
  if(IR.pastaProcessando || IR.processing) return;
  const fila = (IR.pastaCiclos||[]).filter(g=>{
    if(irPastaCicloFaltando(g).length) return false;
    return forcarChave ? irPastaCicloChave(g)===forcarChave : irPastaCicloEstado(g)==='pendente';
  });
  if(!fila.length){ if(!forcarChave) irShowToast('Nenhum ciclo novo na pasta.'); return; }
  IR.pastaProcessando = true;
  try{
    for(const g of fila){
      IR.pastaFilaAtual = irPastaCicloChave(g);
      // O aviso de janela é do ciclo que acabou de rodar; deixá-lo na tela
      // durante o próximo faz a fila parecer estar barrando contagem que não é dela.
      IR.importMeta = null;
      irRenderView();
      const ok = await irProcessarCiclo({
        numero:g.numero, dataAbertura:g.dataAbertura, dataPrevistaTermino:g.dataPrevistaTermino,
        f390:null,
        files843:g.arquivos['843'].map(a=>a.file),
        filesCong:(g.arquivos['cong']||[]).map(a=>a.file),
        files278:(g.arquivos['278']||[]).map(a=>a.file),
        files051:(g.arquivos['051']||[]).map(a=>a.file),
        limparFiles:false, abrirDashboard:false
      });
      if(!ok){
        // irProcessarCiclo já mostrou o motivo específico (arquivo faltando, erro do
        // worker etc.) num toast — só que o toast seguinte sempre SOBRESCREVIA esse
        // texto com uma mensagem genérica, apagando a única pista de causa que o
        // usuário via na tela. Reaproveita o texto do toast de erro que já está lá.
        const toastEl = document.getElementById('toast');
        const motivo = toastEl && toastEl.classList.contains('error') ? toastEl.textContent : '';
        const temMaisNaFila = fila.indexOf(g) < fila.length-1;
        irShowToast((motivo || ('Falha ao processar o Ciclo '+irPastaCicloChave(g)+'.'))
          + (temMaisNaFila ? ' Os demais ciclos da fila não foram processados.' : ''), true);
        break;
      }
      await irPastaMarcarCiclo(g);
    }
  } finally {
    IR.pastaProcessando = false; IR.pastaFilaAtual = null; irRenderView();
  }
}
/* Ponto de entrada único: relê a pasta, atualiza as bases fora do ciclo (390,
   160, 410 — a ordem importa e quem cuida disso é o irPastaAtualizar) e só então
   processa os ciclos novos. É o que roda ao conectar a pasta, ao abrir o dash
   com uma pasta já conectada e no botão "Buscar novidades". */
async function irPastaSincronizar(){
  if(IR.pastaProcessando || IR.processing) return;
  await irPastaVarrer();
  if(IR.pastaPerm && IR.pastaPerm !== 'granted') return;
  if(irPastaPendentes().length) await irPastaAtualizar();
  await irPastaMapearCiclos();
  await irPastaProcessarCiclos();
}
function irPastaAnoToggle(ano){
  const fechados = new Set(IR.pastaAnosFechados || []);
  if(fechados.has(ano)) fechados.delete(ano); else fechados.add(ano);
  IR.pastaAnosFechados = Array.from(fechados);
  irRenderView();
}
function irPastaCicloLinha(g){
  const estado = irPastaCicloEstado(g);
  const faltando = irPastaCicloFaltando(g);
  const marca = {importado:'✓', pendente:'•', incompleto:'!', processando:'⟳'}[estado];
  const reg = (IR.pastaImportados||{})[irPastaCicloChave(g)];
  const partes = (g.arquivos['843']||[]).length;
  let situacao;
  if(estado === 'processando'){
    // Estas duas classes são as que o irUpdateProgressUI() procura pra mexer no
    // texto e na barra sem redesenhar a tela inteira a cada mensagem do worker.
    situacao = `<span class="progress-stage">${irEsc(IR.progress.stage||'Processando...')}</span>
      <span class="pc-bar"><i class="progress-fill" style="width:${IR.progress.pct||0}%"></i></span>`;
  } else if(estado === 'incompleto'){
    situacao = 'Falta '+irEsc(faltando.join(' e '))+' na pasta';
  } else if(estado === 'importado'){
    situacao = 'Importado'+(reg && reg.importadoEm ? ' em '+irEsc(new Date(reg.importadoEm).toLocaleDateString('pt-BR')) : '')
      +' · '+partes+' planilha(s) da 843';
  } else {
    situacao = 'Pronto pra importar · '+partes+' planilha(s) da 843';
  }
  const acao = estado === 'processando' ? ''
    : estado === 'incompleto' ? ''
    : `<button class="btn-link" onclick="irPastaProcessarCiclos('${irPastaCicloChave(g)}')" ${IR.pastaProcessando?'disabled':''}>${estado==='importado'?'Reprocessar':'Importar'}</button>`;
  return `<div class="pc-linha ${estado}">
    <span class="pc-mk">${marca}</span>
    <span class="pc-nm"><strong>Ciclo ${g.numero}/${g.ano}</strong>
      <em>${irEsc(irFmtDate(g.dataAbertura))} a ${irEsc(irFmtDate(g.dataPrevistaTermino))}</em></span>
    <span class="pc-st">${situacao}</span>
    <span class="pc-ac">${acao}</span>
  </div>`;
}
function irRenderPastaCiclos(){
  const ciclos = IR.pastaCiclos || [];
  if(IR.pastaLendoCiclos && !ciclos.length) return `<p class="field-hint">Lendo as planilhas da pasta pra identificar os ciclos...</p>`;
  if(!ciclos.length) return `<p class="field-hint">Nenhuma QRY0843 reconhecida na pasta. Confira se o nome do arquivo tem "843".</p>`;
  const anos = Array.from(new Set(ciclos.map(g=>g.ano))).sort((a,b)=>b-a);
  const anoCorrente = anos[0];
  const fechados = new Set(IR.pastaAnosFechados || []);
  return anos.map(ano=>{
    const doAno = ciclos.filter(g=>g.ano===ano).sort((a,b)=>b.numero-a.numero);
    const aberto = ano===anoCorrente ? !fechados.has(ano) : fechados.has(ano);
    const importados = doAno.filter(g=>irPastaCicloEstado(g)==='importado').length;
    if(!aberto){
      return `<div class="pc-ano-fechado" onclick="irPastaAnoToggle(${ano})">
        <strong>› ${ano}</strong><span>${importados} de ${doAno.length} ciclo(s) importado(s)</span></div>`;
    }
    return `<div class="pc-ano" onclick="irPastaAnoToggle(${ano})"><h4>${ano}</h4>
        <span>${ano===anoCorrente?'ano corrente':''}</span></div>
      <div class="pc-lista">${doAno.map(irPastaCicloLinha).join('')}</div>`;
  }).join('');
}

/* ---------- IMPORTAÇÃO DA QRY0160 (PENDÊNCIA DE MOVIMENTAÇÃO) ---------- */
function irOnFile160(f){ if(!f) return; IR.est160File = f; irRenderView(); }
function irOnDropFile160(e){ e.preventDefault(); const f = e.dataTransfer.files[0]; if(f) irOnFile160(f); }
function irRemoveFile160(){ IR.est160File = null; irRenderView(); }
function irProcessar160(){
  if(IR.est160Processing || !IR.est160File) return Promise.resolve(false);
  IR.est160Processing = true; IR.est160Progress = {stage:'Lendo arquivo...', pct:0};
  irRenderView();
  let _fim; const _p = new Promise(r=>{ _fim = r; });
  IR.est160File.arrayBuffer().then(buf=>{
    const worker = irNovoWorker();
    worker.onmessage = async ev=>{
      const msg = ev.data;
      if(msg.type==='progress'){ IR.est160Progress = {stage:msg.stage, pct:msg.pct}; irUpdateProgressUI160(); }
      else if(msg.type==='error160'){
        IR.est160Processing = false; worker.terminate();
        irShowToast('Erro na QRY0160: '+msg.message, true); irRenderView(); _fim(false);
      } else if(msg.type==='done160'){
        IR.est160Processing = false; worker.terminate();
        IR.est390Meta = await irGetEstoqueMeta();
        IR.est390Locais = null; IR.est160File = null;
        irShowToast(irFmtInt(msg.locais)+' endereços com data de movimento.');
        irRenderView(); _fim(true);
      }
    };
    worker.onerror = ()=>{ worker.terminate(); IR.est160Processing=false; irShowToast('Falha no processamento da QRY0160.', true); irRenderView(); _fim(false); };
    worker.postMessage({type:'process160', buf160:buf}, [buf]);
  }).catch(err=>{ IR.est160Processing=false; irShowToast('Erro ao ler a QRY0160: '+err.message, true); irRenderView(); _fim(false); });
  return _p;
}
function irUpdateProgressUI160(){
  const st = document.getElementById('ir-160-stage'), fi = document.getElementById('ir-160-fill');
  if(st && fi){ st.textContent = IR.est160Progress.stage; fi.style.width = IR.est160Progress.pct+'%'; }
}
function irRenderNet410Panel(){
  const d = IR.net410Data;
  const anos = IR.net410Anos;
  return `<div class="panel">
    <h3>Perdas e Ganhos no CD (QRY410)</h3>
    <p class="panel-sub">Independente do ciclo rotativo — organizado por ano. Inventário Rotativo (AIR) é só mais um dos motivos que compõem o Net, junto com auditorias, curvas etc. Importe/atualize a QRY410 na aba Importação.</p>
    ${anos.length ? `<div class="two-col" style="max-width:340px;">
      <div><label>Ano</label><select onchange="irSetNet410Ano(this.value)">
        ${anos.map(a=>`<option value="${a}" ${a===IR.net410AnoSel?'selected':''}>${a}</option>`).join('')}
      </select></div>
      <div></div>
    </div>` : `<p class="field-hint">Nenhuma QRY410 processada ainda — importe na aba <a href="#" onclick="irSwitchTab('importacao');return false;">Importação</a>.</p>`}
  </div>
  ${d ? irRenderNet410Resultado(d) : ''}`;
}
const IR_MES_NOMES = ['Janeiro','Fevereiro','Março','Abril','Maio','Junho','Julho','Agosto','Setembro','Outubro','Novembro','Dezembro'];
const IR_MES_NOMES_ABREV = ['Jan','Fev','Mar','Abr','Mai','Jun','Jul','Ago','Set','Out','Nov','Dez'];
// Gráfico de colunas do Net mês a mês — barra pra cima (verde) quando positivo, pra
// baixo (vermelho) quando negativo, em volta de uma linha de base no zero.
function irBuildNetMensalBarSvg(rows, opts){
  opts = opts||{};
  // Positivo não é sinônimo de "bom" aqui (é só o sentido do saldo) — por isso não
  // usa verde. Azul (mesmo tom de "Locais/Posições" no resto do app) pra positivo,
  // vermelho pra negativo.
  const colors = opts.colors || {pos:'#001A72', neg:'#C0392B', grid:'#E4E7EE', axis:'#6B7280', label:'#1D1F2A'};
  const W = 800, H = 320;
  const padL = 14, padR = 14, padT = 26, padB = 46;
  const plotW = W-padL-padR, plotH = H-padT-padB;
  const n = rows.length;
  const maxAbs = Math.max(1, ...rows.map(r=>Math.abs(r.net)));
  const baseY = padT + plotH/2;
  // Fator 0.86 (em vez de ir até a metade inteira do plotH) garante uma folga fixa
  // entre a ponta da maior barra e o rótulo do mês no eixo X — sem isso, o rótulo de
  // valor de uma barra grande (ex.: Net de março bem negativo) ficava colado ou
  // em cima do nome do mês.
  const barMaxH = (plotH/2)*0.86;
  const barW = Math.min(56, plotW/n*0.6);
  let bars = '', labels = '', xLabels = '';
  rows.forEach((r,i)=>{
    const cx = padL + (i+0.5)*(plotW/n);
    const h = Math.abs(r.net)/maxAbs*barMaxH;
    const pos = r.net>=0;
    const by = pos ? baseY-h : baseY;
    const color = pos ? colors.pos : colors.neg;
    bars += `<rect x="${(cx-barW/2).toFixed(1)}" y="${by.toFixed(1)}" width="${barW.toFixed(1)}" height="${h.toFixed(1)}" fill="${color}" rx="2"/>`;
    const labelY = pos ? by-6 : by+h+16;
    labels += `<text x="${cx.toFixed(1)}" y="${labelY.toFixed(1)}" font-size="11" text-anchor="middle" fill="${colors.label}" font-weight="700">${irFmtMoney(r.net)}</text>`;
    xLabels += `<text x="${cx.toFixed(1)}" y="${H-14}" font-size="12" text-anchor="middle" fill="${colors.axis}" font-weight="600">${IR_MES_NOMES_ABREV[parseInt(r.mes.slice(5,7),10)-1]}</text>`;
  });
  const zeroLine = `<line x1="${padL}" y1="${baseY.toFixed(1)}" x2="${W-padR}" y2="${baseY.toFixed(1)}" stroke="${colors.grid}" stroke-width="1.5"/>`;
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" height="${H}" style="display:block;">${zeroLine}${bars}${labels}${xLabels}</svg>`;
}
// Tabela do Net com um mês por coluna (visão compacta, lado a lado) — usada na aba Net
// e reaproveitada no boletim, pra bater o ano do ciclo em uma linha só, mês a mês.
function irBuildNetMensalColunasTable(d, tableCls){
  const rows = d.porMes||[];
  if(!rows.length) return '';
  return `<div class="table-wrap"><table class="${tableCls||''}">
    <thead><tr><th>Indicador</th>${rows.map(m=>`<th>${IR_MES_NOMES_ABREV[parseInt(m.mes.slice(5,7),10)-1]}</th>`).join('')}<th>Total ${d.ano}</th></tr></thead>
    <tbody><tr>
      <td style="font-weight:700;">Net</td>
      ${rows.map(m=>`<td class="mono" style="color:${m.net>=0?'var(--blue)':'var(--danger)'};font-weight:700;">${irFmtMoney(m.net)}</td>`).join('')}
      <td class="mono" style="color:${d.totalNet>=0?'var(--blue)':'var(--danger)'};font-weight:700;">${irFmtMoney(d.totalNet)}</td>
    </tr></tbody>
  </table></div>`;
}
function irRenderNet410Resultado(d){
  const rows = d.porMes||[];
  return `
    <div class="panel">
      <h3>Net mensal em colunas — ${d.ano}</h3>
      <p class="panel-sub">Mesmo valor de Net da tabela abaixo, só que com um mês por coluna pra facilitar a leitura lado a lado.</p>
      ${irBuildNetMensalBarSvg(rows)}
      ${irBuildNetMensalColunasTable(d, 'table-wide')}
    </div>
    <div class="panel">
      <h3>Net mensal — ${d.ano}</h3>
      <p class="panel-sub">Só considera motivos válidos pro Net (ver tabela por Obs abaixo). ${irFmtInt(d.linhasExcluidasDeposito21)} linha(s) do Id Depósito 21 ficaram de fora. ${d.temColunaLogica ? 'Só Lógica 301/302: '+irFmtInt(d.linhasExcluidasLogica||0)+' linha(s) de outras lógicas ficaram de fora.' : (d.linhasExcluidasLogica===undefined ? '<strong>Reimporte a QRY410 pra aplicar a regra de só Lógica 301/302.</strong>' : '<strong>Arquivo sem a coluna Lógica — não deu pra filtrar 301/302.</strong>')} Total de linhas do ano: ${irFmtInt(d.totalLinhas)}.</p>
      <div class="table-wrap"><table>
        <thead><tr><th>Mês</th><th>Net</th><th>Net Absoluto</th><th>Ganhos</th><th>Perdas</th></tr></thead>
        <tbody>${rows.map(m=>`<tr>
          <td>${irEsc(IR_MES_NOMES[parseInt(m.mes.slice(5,7),10)-1]||m.mes)}</td>
          <td class="mono" style="color:${m.net>=0?'var(--blue)':'var(--danger)'};font-weight:700;">${irFmtMoney(m.net)}</td>
          <td class="mono">${irFmtMoney(m.netAbs)}</td>
          <td class="mono" style="color:var(--success);">${irFmtMoney(m.ganhos)}</td>
          <td class="mono" style="color:var(--danger);">${irFmtMoney(m.perdas)}</td>
        </tr>`).join('') || '<tr><td colspan="5" style="text-align:center;color:var(--ink-soft);">Sem movimentos no ano</td></tr>'}</tbody>
        <tfoot><tr style="font-weight:700;">
          <td>Acumulado</td>
          <td class="mono" style="color:${d.totalNet>=0?'var(--blue)':'var(--danger)'};">${irFmtMoney(d.totalNet)}</td>
          <td class="mono">${irFmtMoney(d.totalNetAbs)}</td>
          <td class="mono" style="color:var(--success);">${irFmtMoney(d.totalGanhos)}</td>
          <td class="mono" style="color:var(--danger);">${irFmtMoney(d.totalPerdas)}</td>
        </tr></tfoot>
      </table></div>
    </div>
    <div class="panel">
      <h3>Por motivo (Obs) — ${d.ano}</h3>
      <p class="panel-sub">Todos os motivos que apareceram no ano, considerados ou não pro Net (regra: sem legenda cadastrada conta como considerado).</p>
      <div class="table-wrap"><table class="table-wide">
        <thead><tr><th>Obs</th><th>Legenda</th><th>Considerar Net?</th><th>Saída</th><th>Entrada</th><th>Total Geral</th></tr></thead>
        <tbody>${(d.porObs||[]).map(o=>`<tr>
          <td class="mono">${irEsc(o.id)}</td>
          <td>${irEsc(o.legenda)||'—'}</td>
          <td><span class="tag ${o.considerarNet?'tag-good':'tag-muted'}">${o.considerarNet?'SIM':'NÃO'}</span></td>
          <td class="mono" style="color:var(--danger);">${o.saida?irFmtMoney(o.saida):'—'}</td>
          <td class="mono" style="color:var(--success);">${o.entrada?irFmtMoney(o.entrada):'—'}</td>
          <td class="mono" style="font-weight:700;">${irFmtMoney(o.totalGeral)}</td>
        </tr>`).join('') || '<tr><td colspan="6" style="text-align:center;color:var(--ink-soft);">Sem movimentos no ano</td></tr>'}</tbody>
      </table></div>
    </div>
    ${irRenderNet410PorObsMesTable(d)}
    <h3 style="margin:20px 0 -6px;">Itens que mais impactam no ano — ${d.ano}</h3>
    <div class="bi-grid-2">
      ${irRenderNet410ItensPanel(d.topItensPositivos, false, 'Soma do valor no ano ('+d.ano+'), só motivos considerados pro Net.')}
      ${irRenderNet410ItensPanel(d.topItensNegativos, true, 'Soma do valor no ano ('+d.ano+'), só motivos considerados pro Net.')}
    </div>
    ${irRenderNet410ItensMesSection(d)}
  `;
}
// Ordem fixa pedida pro operacional pros códigos principais; depois deles
// entra QUALQUER outro código considerado que tiver movimento no mês (ASR,
// TID, PAR...). Antes a tabela só mostrava esses 6 e o Total Geral não
// batia com o gráfico (ex.: ASR somava no Net e não aparecia aqui).
// "Considerar Net" vem do próprio processamento (o mesmo que o gráfico usou).
const IR_NET410_ORDEM_OBS = ['AEE','INV','ADE','AIR','LIT','AIN'];
function irRenderNet410PorObsMesTable(d){
  const mes = IR.net410MesSel;
  const mObj = (d.porMes||[]).find(m=>m.mes===mes);
  const doMes = (mObj && mObj.porObs) || [];
  const legendaViva = IR.net410Legenda||[];
  const comNet = o=>({id:o.id, legenda:o.legenda||((legendaViva.find(l=>l.id===o.id)||{}).legenda)||'', saida:o.saida||0, entrada:o.entrada||0, net:(o.saida||0)+(o.entrada||0)});
  const considerados = doMes.filter(o=>o.considerarNet!==false);
  // Os 6 da ordem fixa aparecem sempre (zerados se não teve movimento), como antes.
  for(const codigo of IR_NET410_ORDEM_OBS){
    if(doMes.some(o=>o.id===codigo)) continue;
    const leg = legendaViva.find(l=>l.id===codigo);
    if(leg && leg.considerarNet===false) continue;
    considerados.push({id:codigo, saida:0, entrada:0});
  }
  const ordem = c=>{ const i = IR_NET410_ORDEM_OBS.indexOf(c.id); return i<0 ? IR_NET410_ORDEM_OBS.length : i; };
  const linhas = considerados.map(comNet)
    .sort((x,y)=> ordem(x)-ordem(y) || Math.abs(y.net)-Math.abs(x.net));
  // Lançamentos do mês que NÃO entram no Net (legenda = não considerar) —
  // listados à parte pra explicar diferença contra a dinâmica da 410.
  const foraNet = doMes.filter(o=>o.considerarNet===false).map(comNet)
    .filter(o=>o.saida || o.entrada).sort((x,y)=>Math.abs(y.net)-Math.abs(x.net));
  const totalSaida = linhas.reduce((s,o)=>s+o.saida,0);
  const totalEntrada = linhas.reduce((s,o)=>s+o.entrada,0);
  const totalNet = totalSaida+totalEntrada;
  const mesLabel = mObj ? (IR_MES_NOMES[parseInt(mes.slice(5,7),10)-1]+'/'+mes.slice(0,4)) : '—';
  return `
    <div class="panel">
      <h3>Net por Observação (R$) — ${irEsc(mesLabel)}</h3>
      <p class="panel-sub">Só observações com Considerar Net = SIM. Respeita o mês selecionado acima (não é o total bruto do ano).</p>
      <div class="table-wrap"><table class="table-wide">
        <thead><tr><th>OBS</th><th>Saída</th><th>Entrada</th><th>Net</th></tr></thead>
        <tbody>${linhas.length ? linhas.map(o=>`<tr>
          <td class="mono">${irEsc(o.id)}</td>
          <td class="mono" style="color:var(--danger);">${o.saida?irFmtMoney(o.saida):'—'}</td>
          <td class="mono" style="color:var(--success);">${o.entrada?irFmtMoney(o.entrada):'—'}</td>
          <td class="mono" style="font-weight:700;color:${o.net>=0?'var(--blue)':'var(--danger)'};">${irFmtMoney(o.net)}</td>
        </tr>`).join('') : '<tr><td colspan="4" style="text-align:center;color:var(--ink-soft);">Sem movimentos no mês selecionado</td></tr>'}</tbody>
        <tfoot><tr style="font-weight:700;">
          <td>Total Geral</td>
          <td class="mono" style="color:var(--danger);">${totalSaida?irFmtMoney(totalSaida):'—'}</td>
          <td class="mono" style="color:var(--success);">${totalEntrada?irFmtMoney(totalEntrada):'—'}</td>
          <td class="mono" style="color:${totalNet>=0?'var(--blue)':'var(--danger)'};">${irFmtMoney(totalNet)}</td>
        </tr></tfoot>
      </table></div>
      ${foraNet.length ? `<p class="field-hint" style="margin-top:10px;"><strong>Fora do Net neste mês</strong> (Considerar Net = NÃO em Configurações): ${foraNet.map(o=>`${irEsc(o.id)}${o.legenda?' ('+irEsc(o.legenda)+')':''} ${irFmtMoney(o.net)}`).join(' · ')}</p>` : ''}
    </div>`;
}
/* ============================================================
   Net — Detalhe por Lógica (301/302)
   Visão linha a linha da própria QRY410 (não agregada), restrita às Lógicas
   301/302 — pra investigar um lançamento específico sem abrir a planilha.
   Filtros e ordenação são próprios dessa tabela (não mexem no Mês/Ano do
   resto da aba). Alimentada por g.linhasLogica no worker.js.
   ============================================================ */
const IR_NET410_DET_COLS = [
  {key:'item', lbl:'Item'}, {key:'nome', lbl:'Nome'},
  {key:'idDepto', lbl:'Id Depto'}, {key:'depto', lbl:'Nome Depto'},
  {key:'dtMov', lbl:'Dt.Mov.', tipo:'data'}, {key:'logica', lbl:'Lógica'},
  {key:'qtd', lbl:'Quantidade', tipo:'num'}, {key:'valor', lbl:'Vl.Mov.', tipo:'money'},
  {key:'numDoc', lbl:'Num Doc'}, {key:'observacao', lbl:'Observação'},
  {key:'obsWms', lbl:'Observação WMS'}, {key:'usuario', lbl:'Usuário'},
  {key:'dataHora', lbl:'Data/Hora', tipo:'data'},
  {key:'netAnoValor', lbl:'Net Ano Valor', tipo:'money'}, {key:'netAnoPecas', lbl:'Net Ano Peças', tipo:'num'},
  {key:'mes', lbl:'Mês', tipo:'mes'},
  {key:'netMesValor', lbl:'Net Mês Valor', tipo:'money'}, {key:'netMesPecas', lbl:'Net Mês Peças', tipo:'num'}
];
function irNet410DetSetFiltro(key, val){ IR.net410DetFiltro[key] = val; irRenderView(); }
function irNet410DetSort(col){
  const s = IR.net410DetSort || {col:'dtMov', dir:'desc'};
  IR.net410DetSort = (s.col===col) ? {col, dir: s.dir==='desc'?'asc':'desc'} : {col, dir:'desc'};
  irRenderView();
}
function irNet410DetTrimestre(mes){ return Math.ceil(parseInt(mes.slice(5,7),10)/3); }
function irNet410DetMesLabel(mes){ return IR_MES_NOMES_ABREV[parseInt(mes.slice(5,7),10)-1]+'/'+mes.slice(0,4); }
function irRenderNet410DetalheLogicaPanel(d){
  const todas = (d && d.linhasLogica) || [];
  const f = IR.net410DetFiltro;
  // Opções dos filtros — só os valores que de fato aparecem nos dados, pra não
  // oferecer opção que sempre vai dar lista vazia.
  const mesesDisp = Array.from(new Set(todas.map(l=>l.mes))).sort();
  const deptosDisp = Array.from(new Set(todas.map(l=>l.depto).filter(Boolean))).sort();
  const prefixosDisp = Array.from(new Set(todas.map(l=>(l.obsWms||l.observacao||'').slice(0,3).toUpperCase()).filter(Boolean))).sort();
  if(f.mes==null) f.mes = mesesDisp.length ? mesesDisp[mesesDisp.length-1] : 'todos';
  const linhas = todas.filter(l=>{
    if(f.mes!=='todos' && l.mes!==f.mes) return false;
    if(f.trimestre!=='todos' && irNet410DetTrimestre(l.mes)!==parseInt(f.trimestre,10)) return false;
    if(f.logica!=='todas' && l.logica!==f.logica) return false;
    if(f.obsPrefixo!=='todos' && (l.obsWms||l.observacao||'').slice(0,3).toUpperCase()!==f.obsPrefixo) return false;
    if(f.depto!=='todos' && l.depto!==f.depto) return false;
    return true;
  });
  const s = IR.net410DetSort || {col:'dtMov', dir:'desc'};
  const dir = s.dir==='desc' ? -1 : 1;
  const colSort = IR_NET410_DET_COLS.find(c=>c.key===s.col) || {};
  const ordenadasTodas = linhas.slice().sort((a,b)=>{
    const va = a[s.col], vb = b[s.col];
    if(colSort.tipo==='num' || colSort.tipo==='money') return dir*((va||0)-(vb||0));
    return dir*String(va||'').localeCompare(String(vb||''));
  });
  // Teto de segurança: muita linha de uma vez (ex.: filtro "Todos" no Mês, ano
  // inteiro) deixava a rolagem pesada. Mostra as primeiras 1.000 (já no critério
  // de ordenação escolhido) e avisa pra estreitar o filtro em vez de travar o
  // navegador tentando desenhar tudo de uma vez.
  const LIMITE_LINHAS = 1000;
  const ordenadas = ordenadasTodas.slice(0, LIMITE_LINHAS);
  const seta = k => s.col===k ? (s.dir==='desc'?' ▼':' ▲') : '';
  const fmtCel = (l, c) => {
    const v = l[c.key];
    if(c.tipo==='money') return `<td class="mono" style="color:${v>=0?'var(--blue)':'var(--danger)'};">${irFmtMoney(v)}</td>`;
    if(c.tipo==='num') return `<td class="mono">${irFmtInt(v)}</td>`;
    if(c.tipo==='data') return `<td class="mono">${v ? irEsc(v.replace('T',' ')) : '—'}</td>`;
    if(c.tipo==='mes') return `<td class="mono">${irEsc(irNet410DetMesLabel(v))}</td>`;
    return `<td>${irEsc(v)||'—'}</td>`;
  };
  const selectFiltro = (key, label, opcoes) => `<div>
    <label>${label}</label>
    <select onchange="irNet410DetSetFiltro('${key}', this.value)">
      <option value="todos" ${f[key]==='todos'?'selected':''}>Todos</option>
      ${opcoes.map(o=>`<option value="${irEsc(o.v)}" ${f[key]===o.v?'selected':''}>${irEsc(o.lbl)}</option>`).join('')}
    </select>
  </div>`;
  return `
    <div class="panel">
      <h3>Net — Detalhe por Lógica (301/302)</h3>
      <p class="panel-sub">Linha a linha da própria 410 (não agregada), só Lógicas 301 e 302. Net Ano/Mês é o saldo do item no período, somando todos os motivos considerados pro Net — não só esta linha. Clique no título da coluna pra ordenar.</p>
      <div class="net-det-filtros" style="margin-bottom:12px;">
        ${selectFiltro('mes', 'Mês', mesesDisp.map(m=>({v:m, lbl:irNet410DetMesLabel(m)})))}
        ${selectFiltro('trimestre', 'Trimestre', [1,2,3,4].map(t=>({v:String(t), lbl:t+'º Trimestre'})))}
        ${selectFiltro('logica', 'Lógica', ['301','302'].map(l=>({v:l, lbl:l})))}
        ${selectFiltro('obsPrefixo', 'Prefixo da Obs', prefixosDisp.map(p=>({v:p, lbl:p})))}
        ${selectFiltro('depto', 'Depto', deptosDisp.map(dp=>({v:dp, lbl:dp})))}
      </div>
      <p class="field-hint" style="margin-bottom:8px;">${ordenadasTodas.length>LIMITE_LINHAS
        ? `Mostrando as primeiras ${irFmtInt(LIMITE_LINHAS)} de ${irFmtInt(ordenadasTodas.length)} linha(s), ordenado por ${irEsc((IR_NET410_DET_COLS.find(c=>c.key===s.col)||{}).lbl||'')} — estreite o filtro pra ver o restante.`
        : `${irFmtInt(ordenadasTodas.length)} linha(s) de ${irFmtInt(todas.length)} no ano.`}</p>
      <div class="table-wrap"><div class="table-scroll" style="max-height:520px;"><table class="table-wide table-dense tbl-sticky-head">
        <thead><tr>${IR_NET410_DET_COLS.map(c=>`<th onclick="irNet410DetSort('${c.key}')" style="cursor:pointer;white-space:nowrap;">${irEsc(c.lbl)}${seta(c.key)}</th>`).join('')}</tr></thead>
        <tbody>${ordenadas.length ? ordenadas.map(l=>`<tr>${IR_NET410_DET_COLS.map(c=>fmtCel(l,c)).join('')}</tr>`).join('') : `<tr><td colspan="${IR_NET410_DET_COLS.length}" style="text-align:center;color:var(--ink-soft);">Sem linhas com esse filtro</td></tr>`}</tbody>
      </table></div></div>
    </div>`;
}
function irRenderNet410ItensPanel(items, negativos, subtitulo){
  items = items||[];
  const titulo = negativos ? 'Itens que mais impactam negativamente' : 'Itens que mais impactam positivamente';
  const cls = negativos ? 'neg' : 'pos';
  if(!items.length) return `<div class="panel"><h3>${titulo}</h3><p class="field-hint">Nenhum.</p></div>`;
  const maxAbs = Math.max(1, ...items.map(i=>Math.abs(i.saldoValor)));
  return `<div class="panel">
    <h3>${titulo}</h3>
    <p class="panel-sub">${irEsc(subtitulo)}</p>
    ${items.map(i=>`<div class="bi-hbar-row bi-hbar-row-money bi-hbar-row-item">
      <div class="bi-hbar-label" title="${irEsc(i.item)} — ${irEsc(i.nome)}"><span class="mono bi-hbar-item-cod">${irEsc(i.item)}</span> ${irEsc(i.nome)}</div>
      <div class="bi-hbar-track"><div class="bi-hbar-fill ${cls}" style="width:${Math.round(Math.abs(i.saldoValor)/maxAbs*100)}%;"></div></div>
      <div class="bi-hbar-val">${i.saldoValor>0?'+':''}${irFmtMoney(i.saldoValor)}</div>
    </div>`).join('')}
  </div>`;
}
/* "Por que o Net do mês está tão negativo?" — mesmo ranking de itens, mas só do mês
   selecionado (padrão: o mês mais recente com movimento nos dados importados). */
function irRenderNet410ItensMesSection(d){
  const meses = d.porMes||[];
  if(!meses.length) return '';
  const mesSel = IR.net410MesSel && meses.some(m=>m.mes===IR.net410MesSel) ? IR.net410MesSel : meses[meses.length-1].mes;
  const m = meses.find(x=>x.mes===mesSel);
  const mesLabel = IR_MES_NOMES[parseInt(mesSel.slice(5,7),10)-1]||mesSel;
  return `
    <div class="two-col" style="max-width:340px;margin:20px 0 4px;">
      <div><label>Itens que mais impactam no mês</label><select onchange="irSetNet410Mes(this.value)">
        ${meses.map(x=>`<option value="${x.mes}" ${x.mes===mesSel?'selected':''}>${irEsc(IR_MES_NOMES[parseInt(x.mes.slice(5,7),10)-1]||x.mes)} (Net: ${irFmtMoney(x.net)})</option>`).join('')}
      </select></div>
      <div></div>
    </div>
    <div class="bi-grid-2">
      ${irRenderNet410ItensPanel(m.topItensPositivos, false, 'Soma do valor em '+mesLabel+', só motivos considerados pro Net.')}
      ${irRenderNet410ItensPanel(m.topItensNegativos, true, 'Soma do valor em '+mesLabel+', só motivos considerados pro Net.')}
    </div>
  `;
}
/* ============================================================
   GESTÃO DO CICLO
   ============================================================ */
/* Aba "Net" — reconstruída a pedido do usuário. Independente do ciclo rotativo
   (QRY410 é ano-a-ano, não por ciclo — por isso não tem filtro de Ciclo, só
   Ano/Mês). irRenderNetDistorcaoPanel (auditoria "por que o Net está
   distorcido") continua definida mais abaixo, só não é mais chamada daqui. */
function irRenderGestaoCiclo(){
  // Central de Ajustes (modelo CD1) — js/central-ajustes.js. O layout antigo segue abaixo, sem uso.
  if(typeof irRenderCentralAjustes==='function') return irRenderCentralAjustes();
  const anos = IR.net410Anos||[];
  if(!anos.length){
    return `<div class="panel">
      <h3>Net</h3>
      <p class="field-hint">Nenhuma QRY410 processada ainda — importe na aba <a href="#" onclick="irSwitchTab('importacao');return false;">Importação</a>.</p>
    </div>`;
  }
  const d = IR.net410Data;
  const meses = (d && d.porMes) || [];
  const mesSel = IR.net410MesSel && meses.some(m=>m.mes===IR.net410MesSel) ? IR.net410MesSel : (meses.length ? meses[meses.length-1].mes : null);
  const mObj = meses.find(m=>m.mes===mesSel);
  const mesLabel = mObj ? (IR_MES_NOMES[parseInt(mesSel.slice(5,7),10)-1]+'/'+mesSel.slice(0,4)) : '—';
  // Gráfico de colunas do ano, com uma coluna "Total" no fim — mesmo padrão já
  // usado no boletim por e-mail (irBuildColunasComBaseZeroSvg).
  const netMensalRows = meses.map(m=>({mes:m.mes, net:m.net, label: IR_MES_NOMES_ABREV[parseInt(m.mes.slice(5,7),10)-1]}));
  const netMensalTotal = netMensalRows.reduce((s,r)=>s+r.net,0);
  const netMensalRowsComTotal = netMensalRows.length ? [...netMensalRows, {mes:'total', net:netMensalTotal, label:'Total'}] : netMensalRows;
  // Top 10 itens que mais impactam o Net no mês selecionado (positivo/negativo).
  const topPos = ((mObj && mObj.topItensPositivos) || []).slice(0, 10);
  const topNeg = ((mObj && mObj.topItensNegativos) || []).slice(0, 10);
  // Base processada antes da regra "só Lógica 301/302" não tem o contador —
  // o Net dela ainda soma todas as lógicas até a QRY410 ser reimportada.
  const avisoLogica = d && d.linhasExcluidasLogica===undefined
    ? `<div class="panel" style="border-left:4px solid var(--orange);"><p class="field-hint" style="margin:0;"><strong>Reimporte a QRY410</strong> pra aplicar a regra nova: o Net passa a somar só as Lógicas 301 e 302. Os números abaixo ainda são da regra antiga (todas as lógicas).</p></div>`
    : (d && !d.temColunaLogica ? `<div class="panel" style="border-left:4px solid var(--orange);"><p class="field-hint" style="margin:0;"><strong>A QRY410 importada não tem a coluna Lógica</strong> — não deu pra filtrar só 301/302; o Net abaixo soma todas as lógicas.</p></div>` : '');
  // Lançamentos 301/302 que a leitura não conseguiu encaixar direito — antes
  // sumiam sem aviso e o Net não batia com a dinâmica da 410.
  const exemplosDiag = d ? [
    ...(d.exemplosSentidoInferido||[]).map(x=>({...x, motivo:'Sentido não reconhecido — usado o sinal do Vl.Mov.'})),
    ...(d.exemplosSemData||[]).map(x=>({...x, motivo:'Dt.Mov. vazia ou ilegível — fora de todos os meses'}))
  ] : [];
  const avisoDiag = exemplosDiag.length ? `<div class="panel" style="border-left:4px solid var(--orange);">
      <h3>Lançamentos com dado incompleto na QRY410</h3>
      <p class="panel-sub">${d.linhasSentidoInferido ? irFmtInt(d.linhasSentidoInferido)+' linha(s) sem Sentido reconhecível (total '+irFmtMoney(d.valorSentidoInferido)+') — agora entram pelo sinal do Vl.Mov. ' : ''}${d.linhasSemData ? irFmtInt(d.linhasSemData)+' linha(s) 301/302 sem Dt.Mov. legível (total '+irFmtMoney(d.valorSemData)+') — não entram em nenhum mês.' : ''} Até 20 exemplos de cada:</p>
      <div class="table-wrap"><table class="gi-tabela">
        <thead><tr><th>Motivo</th><th>Mês</th><th>Item</th><th>Lógica</th><th>Sentido</th><th>Vl.Mov.</th><th>Dt.Mov.</th><th>Obs WMS</th><th>Num Doc</th></tr></thead>
        <tbody>${exemplosDiag.map(x=>`<tr><td>${irEsc(x.motivo)}</td><td class="mono">${irEsc(x.mes||'—')}</td><td class="mono">${irEsc(x.item)}</td><td class="mono">${irEsc(x.logica)}</td><td>${irEsc(x.sentido||'(vazio)')}</td><td class="mono">${irFmtMoney(x.vlMov)}</td><td class="mono">${irEsc(x.dtMov||'(vazio)')}</td><td>${irEsc(x.obsWms)}</td><td class="mono">${irEsc(x.numDoc)}</td></tr>`).join('')}</tbody>
      </table></div>
    </div>` : '';
  return `${avisoLogica}${avisoDiag}
    <div class="bi-grid-2">
      ${netMensalRows.length ? `<div class="panel">
        <h3>Net Mensal em Colunas — ${d.ano}</h3>
        <p class="panel-sub">Ganho/perda líquido dos ajustes do CD (só Lógica 301/302), mês a mês, com o total do ano na última coluna. Independente do ciclo rotativo — filtre Ano/Mês no topo da tela.</p>
        ${irBuildColunasComBaseZeroSvg(netMensalRowsComTotal, {campo:'net', fmt:irFmtMoneyCompact, xLabel:r=>r.label, corPos:'#001A72', corNeg:'#C0392B', W:620, H:260})}
      </div>` : `<div class="panel"><h3>Net Mensal em Colunas</h3><p class="field-hint">Sem movimentos no ano selecionado.</p></div>`}
      ${irRenderNet410PorObsMesTable(d)}
    </div>
    ${irRenderNet410DetalheLogicaPanel(d)}
    <h3 style="margin:20px 0 -6px;">Itens que mais impactam o Net — ${irEsc(mesLabel)}</h3>
    <div class="bi-grid-2">
      ${irRenderNet410ItensPanel(topPos, false, 'Os 10 itens que mais aumentaram o Net em '+mesLabel+', só motivos considerados pro Net.')}
      ${irRenderNet410ItensPanel(topNeg, true, 'Os 10 itens que mais reduziram o Net em '+mesLabel+', só motivos considerados pro Net.')}
    </div>
  `;
}
// Tabela Net Entrada/Saída por Departamento (coluna "Nome Depto" da QRY410) — mesmo
// padrão da tabela por Observação: só motivo considerado pro Net, mês selecionado
// acima, linhas em ordem alfabética pra ficar estável entre meses.
function irRenderNet410PorDeptoMesTable(d){
  const mes = IR.net410MesSel;
  const mObj = (d && d.porMes || []).find(m=>m.mes===mes);
  const linhas = ((mObj && mObj.porDepto) || []).slice()
    .sort((a,b)=>a.id.localeCompare(b.id))
    .map(o=>({...o, net:o.saida+o.entrada}));
  const totalSaida = linhas.reduce((s,o)=>s+o.saida,0);
  const totalEntrada = linhas.reduce((s,o)=>s+o.entrada,0);
  const totalNet = totalSaida+totalEntrada;
  const mesLabel = mObj ? (IR_MES_NOMES[parseInt(mes.slice(5,7),10)-1]+'/'+mes.slice(0,4)) : '—';
  return `
    <div class="panel">
      <h3>Net por Departamento — ${irEsc(mesLabel)}</h3>
      <p class="panel-sub">Só observações com Considerar Net = SIM. Respeita o mês selecionado acima.</p>
      <div class="table-wrap"><table class="table-wide">
        <thead><tr><th>Depto</th><th>Saída</th><th>Entrada</th><th>Net</th></tr></thead>
        <tbody>${linhas.length ? linhas.map(o=>`<tr>
          <td>${irEsc(o.id)}</td>
          <td class="mono" style="color:var(--danger);">${o.saida?irFmtMoney(o.saida):'—'}</td>
          <td class="mono" style="color:var(--success);">${o.entrada?irFmtMoney(o.entrada):'—'}</td>
          <td class="mono" style="font-weight:700;color:${o.net>=0?'var(--blue)':'var(--danger)'};">${irFmtMoney(o.net)}</td>
        </tr>`).join('') : '<tr><td colspan="4" style="text-align:center;color:var(--ink-soft);">Sem movimentos no mês selecionado</td></tr>'}</tbody>
        <tfoot><tr style="font-weight:700;">
          <td>Total Geral</td>
          <td class="mono" style="color:var(--danger);">${totalSaida?irFmtMoney(totalSaida):'—'}</td>
          <td class="mono" style="color:var(--success);">${totalEntrada?irFmtMoney(totalEntrada):'—'}</td>
          <td class="mono" style="color:${totalNet>=0?'var(--blue)':'var(--danger)'};">${irFmtMoney(totalNet)}</td>
        </tr></tfoot>
      </table></div>
    </div>`;
}
async function irEncerrarCiclo(){
  if(!confirm('Encerrar o ciclo '+IR.cicloAtivo.numero+'? Ele ficará registrado no histórico.')) return;
  IR.cicloAtivo.status = 'encerrado';
  IR.cicloAtivo.dataEncerramento = new Date().toISOString().slice(0,10);
  await irSaveCiclo(IR.cicloAtivo);
  IR.ciclos = await irGetAllCiclos();
  irShowToast('Ciclo encerrado.');
  irRenderView();
}

/* Versão condensada da Produtividade pro Dashboard: mesmo filtro de data (compartilha
   IR.prodFilters com a aba Produtividade completa), KPIs resumidos e top 5 do ranking —
   pensada pra caber numa tela só e servir de print rápido pro grupo. */
function irRenderDashProdutividade(){
  const contagens = irProdContagensBase(IR.dashFilters.applyProdDate);
  const p = irCalcProdutividade(contagens);
  return `<div class="panel">
    <h3>Produtividade</h3>
    <p class="panel-sub">Locais contados por colaborador, hora a hora${IR.dashFilters.applyProdDate ? ', no período selecionado acima' : ' (filtro de data desativado pra este painel)'}.</p>
    <div class="form-actions" style="margin:-6px 0 12px;"><button class="btn-link" onclick="irSwitchTab('produtividade')">Ver produtividade completa →</button></div>
    <div class="kpi-grid" style="margin-bottom:14px;">
      <div class="kpi-card orange"><div class="num mono">${irFmtInt(p.totalLocais)}</div><div class="label">Locais contados</div></div>
      <div class="kpi-card"><div class="num mono">${irFmtInt(p.totalItens)}</div><div class="label">Itens contados</div></div>
      <div class="kpi-card"><div class="num mono">${irFmtInt(p.totalPecas)}</div><div class="label">Peças contadas</div></div>
      <div class="kpi-card"><div class="num mono">${irFmtNum(p.itensPorHomemHora,1)}</div><div class="label">Itens / Homem-Hora</div></div>
    </div>
    ${irRenderProdMatriz(p, {limit:8})}
  </div>`;
}
/* ============================================================
   PRODUTIVIDADE
   ============================================================ */
function irProdSetFilter(key, val){ IR.prodFilters[key] = val; irRenderView(); }
function irProdToggleAbertura(){ IR.prodFilters.incluirAbertura = !IR.prodFilters.incluirAbertura; irRenderView(); }
function irToggleDashDateScope(key){ IR.dashFilters[key] = !IR.dashFilters[key]; irRenderView(); }
/* A produtividade individual é a única tela que enxerga contagem não liquidada:
   ela mede o esforço do conferente no dia em que ele contou, e uma contagem ainda
   em aberto já consumiu tempo de alguém. Como o status pode virar liquidado ou
   cancelado numa base seguinte, é esperado que o número se ajuste junto.
   O recorte de ajuste AIR vale aqui também — contagem de ADE ou AIC é esforço de
   outro programa, não do rotativo. */
/* Situação da linha na Produtividade: entra LIQUIDADO e entra CANCELADO, e só
   isso. Cancelado entra porque o conferente foi até o endereço e contou — o
   trabalho aconteceu, e descontá-lo da produtividade dele puniria o colaborador
   por uma interrupção que não foi ele quem causou. Linha em aberto (nem liquidada
   nem cancelada) fica fora: ainda não é um resultado, e vira liquidada ou
   cancelada na próxima base, quando então passa a contar.
   Nas acurácias nada disso entra — lá é só Liquidado, filtrado na ingestão da
   843 (situacaoLocal e situacaoInventario ambos 'Liquidado'). */
function irProdLinhaVale(c){
  if(c.liquidada!==false) return true; // liquidada (ou base antiga, que só gravava liquidada)
  return String(c.situacaoLocal||'').trim()==='Cancelado'
      || String(c.situacaoInventario||'').trim()==='Cancelado';
}
function irProdContagensBase(applyDate){
  const {de, ate, incluirAbertura} = IR.prodFilters;
  return IR.contagens.filter(c=>{
    if(!irEhMotivoInv(c.motivo)) return false;
    if(!irProdLinhaVale(c)) return false;
    if((incluirAbertura ? c.idConferencia<1 : c.idConferencia<=1) || !c.usuario || !c.dataInicioContagem) return false;
    if(typeof irProdUsuarioConta==='function' && !irProdUsuarioConta(c.usuario, irDiaDaContagem(c))) return false;
    if(!applyDate) return true;
    const dia = c.dataInicioContagem.slice(0,10);
    if(de && dia<de) return false;
    if(ate && dia>ate) return false;
    return true;
  });
}
function irProdContagensFiltradas(){ return irProdContagensBase(true); }
const IR_HORA_INICIO = 6;  // 06:00 — início do expediente de inventário
const IR_HORA_FIM = 21;    // último bloco de hora do expediente (21:00–22:00)
/* Calcula ranking, matriz colaborador x hora e homem-hora a partir de um conjunto de
   contagens já filtrado. "Hora-homem" = nº de blocos de hora distintos (data+hora) em
   que cada colaborador registrou ao menos 1 contagem, somado entre todos — aproximação
   simples (sem ponto eletrônico), sinalizada na tela. A matriz colaborador x hora usa
   só a hora do dia (sem data), fixada na janela 06h–22h de expediente, somando os dias
   do período filtrado na mesma coluna. */
/* Taxa de recontagem e taxa de erro por colaborador.

   A unidade das duas é a VISITA (local + Nº Inventário), a mesma do resto do
   módulo — não a linha de item, senão quem conta endereço cheio pareceria pior
   que quem conta endereço vazio.

   • Recontagem: o colaborador contou uma rodada e DEPOIS dela veio outra na
     mesma visita. É o retrabalho que a contagem dele gerou. Olha a PRIMEIRA
     rodada dele na visita: quem só entrou na rodada final não gerou recontagem
     nenhuma, e quem contou a primeira e voltou pra corrigir gerou sim.
   • Erro: a visita fechou com divergência (algum item com física ≠ sistêmica,
     pela regra de sempre — rodada 1 é o sistema, a última é o físico). Visita
     recontada por duas pessoas conta pras duas, igual ao resto da aba, que
     mede esforço de quem participou e não deduplicação. */
/* Retrabalho = contagem que ERROU: a pessoa contou uma rodada que não foi a
   final do local e o que ela contou ficou diferente do resultado final
   (algum item com quantidade diferente, a mais ou a menos). Se a recontagem
   confirmou o número dela, ela acertou — o erro foi de quem veio antes ou do
   sistema — e não conta contra ela. Local ainda em recontagem (rodada final
   não liquidada) fica de fora até fechar. */
function irProdTaxasPorUsuario(contagens){
  // Quantidade por item em cada rodada de cada visita, da base inteira
  // (a recontagem pode ter acontecido fora do período filtrado).
  const rodadas = new Map(); // visita -> Map(rodada -> {itens:Map(item->qt), liq:bool})
  for(const c of (IR.contagens||[])){
    if(!(c.idConferencia>=2)) continue;
    const v = c.local+'|'+c.inventario;
    let rv = rodadas.get(v); if(!rv){ rv = new Map(); rodadas.set(v, rv); }
    let r = rv.get(c.idConferencia); if(!r){ r = {itens:new Map(), liq:true}; rv.set(c.idConferencia, r); }
    if(c.liquidada===false) r.liq = false;
    if(c.item) r.itens.set(c.item, (r.itens.get(c.item)||0) + (c.qtFis||0));
  }
  const iguais = (a, b)=>{
    const ks = new Set([...a.keys(), ...b.keys()]);
    for(const k of ks) if(Math.abs((a.get(k)||0) - (b.get(k)||0)) > 1e-9) return false;
    return true;
  };
  const visitasDivergentes = new Set();
  for(const d of (IR.divergencias||[])) if(d.diferenca) visitasDivergentes.add(d.local+'|'+d.inventario);
  // Por usuário: rodadas que ele contou em cada visita.
  const porUsuario = new Map();
  for(const c of contagens){
    if(!c.usuario || !(c.idConferencia>=2)) continue;
    const v = c.local+'|'+c.inventario;
    let u = porUsuario.get(c.usuario);
    if(!u){ u = new Map(); porUsuario.set(c.usuario, u); }
    if(!u.has(v)) u.set(v, new Set());
    u.get(v).add(c.idConferencia);
  }
  const out = new Map();
  for(const [usuario, visitas] of porUsuario){
    let recontadas = 0, divergentes = 0;
    for(const [v, suas] of visitas){
      if(visitasDivergentes.has(v)) divergentes++;
      const rv = rodadas.get(v); if(!rv) continue;
      const final = Math.max(...rv.keys());
      const rf = rv.get(final);
      if(!rf.liq) continue; // ainda em recontagem
      const errou = Array.from(suas).some(r=> r<final && rv.has(r) && !iguais(rv.get(r).itens, rf.itens));
      if(errou) recontadas++;
    }
    out.set(usuario, {visitas: visitas.size, recontadas, divergentes});
  }
  return out;
}
function irCalcProdutividade(contagens){
  const porUsuario = new Map();
  const horasPorUsuario = new Map();
  const matrizLocais = new Map(); // usuario -> Map(horaDia -> Set(locais))
  // Aqui a métrica é "local CONTADO" (esforço de cada colaborador), não "local
  // fechado" — um local recontado por mais de um colaborador conta pra todos que
  // participaram, de propósito (cada um fez trabalho real ali). Por isso o total
  // somado das linhas pode passar do total único de locais do ciclo — são métricas
  // diferentes: essa é "quem trabalhou onde", não deduplicação de local.
  for(const c of contagens){
    // Hora do bloco = Data Fim Contagem (quando o local foi de fato finalizado), não
    // Início — Início é só quando o colaborador abriu a contagem, podendo ficar em
    // aberto além do horário de trabalho dele (ex.: local pendurado, retomado depois
    // por outra pessoa ou fechado só no dia seguinte), o que jogava contagens pra
    // horários que ele nem estava trabalhando mais.
    const dataRef = c.dataFimContagem || c.dataInicioContagem;
    const horaCompleta = dataRef.slice(0,13); // YYYY-MM-DDTHH (p/ homem-hora)
    const horaDia = parseInt(dataRef.slice(11,13), 10); // 0-23 (p/ matriz)
    if(!porUsuario.has(c.usuario)) porUsuario.set(c.usuario, {usuario:c.usuario, locais:new Set(), itens:0, pecas:0, contagens:0, minutos:0, nMin:0, horas:new Set()});
    const gu = porUsuario.get(c.usuario);
    gu.locais.add(c.local); gu.itens++; gu.pecas += (c.qtFis||0); gu.contagens++; gu.horas.add(horaCompleta);
    if(c.dataInicioContagem && c.dataFimContagem){
      const ini=new Date(c.dataInicioContagem).getTime(), fim=new Date(c.dataFimContagem).getTime();
      if(fim>ini){ gu.minutos += (fim-ini)/60000; gu.nMin++; }
    }
    if(!horasPorUsuario.has(c.usuario)) horasPorUsuario.set(c.usuario, new Set());
    horasPorUsuario.get(c.usuario).add(horaCompleta);
    if(horaDia>=IR_HORA_INICIO && horaDia<=IR_HORA_FIM){
      if(!matrizLocais.has(c.usuario)) matrizLocais.set(c.usuario, new Map());
      const mu = matrizLocais.get(c.usuario);
      if(!mu.has(horaDia)) mu.set(horaDia, new Set());
      mu.get(horaDia).add(c.local);
    }
  }
  const taxas = irProdTaxasPorUsuario(contagens);
  const ranking = Array.from(porUsuario.values()).map(g=>{
    const t = taxas.get(g.usuario) || {visitas:0, recontadas:0, divergentes:0};
    return {
      usuario:g.usuario, locais:g.locais.size, itens:g.itens, pecas:g.pecas, contagens:g.contagens,
      tempoMedioMin: g.nMin>0 ? g.minutos/g.nMin : 0, horasAtivas: g.horas.size,
      visitas: t.visitas,
      taxaRecontagem: t.visitas ? t.recontadas/t.visitas : null,
      taxaErro: t.visitas ? t.divergentes/t.visitas : null
    };
  }).sort((a,b)=>b.locais-a.locais);
  const horasOrdenadas = [];
  for(let h=IR_HORA_INICIO; h<=IR_HORA_FIM; h++) horasOrdenadas.push(h);
  const matrizColaboradorHora = ranking.map(r=>({
    usuario: r.usuario,
    porHora: horasOrdenadas.map(h=>{
      const set = matrizLocais.has(r.usuario) ? matrizLocais.get(r.usuario).get(h) : null;
      return set ? set.size : 0;
    }),
    total: r.locais, pecas: r.pecas
  }));
  let horasHomem = 0;
  for(const set of horasPorUsuario.values()) horasHomem += set.size;
  const totalItens = contagens.length;
  const totalPecas = contagens.reduce((s,c)=>s+(c.qtFis||0),0);
  const totalLocais = new Set(contagens.map(c=>c.local)).size;
  return {
    ranking, horasOrdenadas, matrizColaboradorHora, horasHomem,
    itensPorHomemHora: horasHomem>0 ? totalItens/horasHomem : 0,
    pecasPorHomemHora: horasHomem>0 ? totalPecas/horasHomem : 0,
    totalItens, totalPecas, totalLocais
  };
}
function irRenderProdMatriz(p, opts){
  opts = opts||{};
  const linhas = opts.limit ? p.matrizColaboradorHora.slice(0, opts.limit) : p.matrizColaboradorHora;
  if(!linhas.length) return '<p class="field-hint">Nenhuma contagem no período selecionado.</p>';
  const horaLabel = h => String(h).padStart(2,'0')+'h';
  const totalPorHora = p.horasOrdenadas.map((h,i)=>linhas.reduce((s,r)=>s+r.porHora[i],0));
  const totalLocaisLinhas = linhas.reduce((s,r)=>s+r.total,0);
  const totalPecasLinhas = linhas.reduce((s,r)=>s+r.pecas,0);
  return `<div class="table-wrap"><table>
    <thead><tr>
      <th>Colaborador</th>
      ${p.horasOrdenadas.map(h=>`<th class="mono">${horaLabel(h)}</th>`).join('')}
      <th>Locais</th><th>Peças</th>
    </tr></thead>
    <tbody>
      ${linhas.map(r=>`<tr>
        <td>${irEsc(r.usuario.replace(/^MECA_/,''))}</td>
        ${r.porHora.map(v=>`<td class="mono">${v>0?irFmtInt(v):'—'}</td>`).join('')}
        <td class="mono" style="font-weight:700;">${irFmtInt(r.total)}</td>
        <td class="mono">${irFmtInt(r.pecas)}</td>
      </tr>`).join('')}
      <tr>
        <td style="font-weight:700;">Total</td>
        ${totalPorHora.map(v=>`<td class="mono" style="font-weight:700;">${irFmtInt(v)}</td>`).join('')}
        <td class="mono" style="font-weight:700;">${irFmtInt(opts.limit ? totalLocaisLinhas : p.totalLocais)}</td>
        <td class="mono" style="font-weight:700;">${irFmtInt(opts.limit ? totalPecasLinhas : p.totalPecas)}</td>
      </tr>
    </tbody>
  </table></div>`;
}
/* ============================================================
   PRODUTIVIDADE — análise completa
   Responde 5 perguntas: quanto a equipe produziu, qual a produtividade por
   hora, quem está acima/abaixo da meta, se a produção tem qualidade e se a
   capacidade fecha a meta do ciclo.

   Tudo sai dos dados que já existem no módulo (QRY0843 + Base Congelada).
   Dependências que a base AINDA NÃO tem, e que ficam declaradas na tela em vez
   de estimadas:
     • Ponto eletrônico / escala  -> homem-hora é aproximado por blocos de hora
       com registro de contagem, e "homem-hora disponível" não existe.
     • Turno                      -> filtro fica visível e desabilitado.
     • Tempo improdutivo          -> indicador aparece como indisponível.
     • Complexidade da posição    -> só há SKUs e peças por local; o índice
       composto fica preparado, sem peso inventado.
   ============================================================ */
const IR_PROD_META_PADRAO = {locaisPorHH:null, horasDia:8};
/* Semáforo padrão de atingimento: >=100% verde, 80–100% amarelo, <80% vermelho. */
function irProdSemaforo(pct){
  if(pct>=1) return {cls:'good', dot:'🟢', txt:'Acima da meta'};
  if(pct>=0.8) return {cls:'warn', dot:'🟡', txt:'Próximo da meta'};
  return {cls:'bad', dot:'🔴', txt:'Abaixo da meta'};
}
function irProdSetFiltroSel(key, val){ IR.prodFilters[key] = val; irRenderView(); }
function irProdSort(col){
  const s = IR.prodSort || {col:'locaisHora', dir:'desc'};
  IR.prodSort = (s.col===col) ? {col, dir: s.dir==='desc'?'asc':'desc'} : {col, dir:'desc'};
  irRenderView();
}
/* Setor (X1 da base congelada) de cada local, pro filtro por área. */
function irProdSetorPorLocal(){
  if(IR._setorPorLocal && IR._setorPorLocalCiclo===(IR.cicloAtivo||{}).id) return IR._setorPorLocal;
  const m = new Map();
  for(const l of (IR.locais||[])) m.set(l.idLocal, l.x1 || '(sem setor)');
  IR._setorPorLocal = m;
  IR._setorPorLocalCiclo = (IR.cicloAtivo||{}).id;
  return m;
}
/* Contagens da aba já com TODOS os filtros aplicados (período, colaborador, setor). */
function irProdContagensAnalise(){
  const {usuario, setor} = IR.prodFilters;
  const setorPorLocal = irProdSetorPorLocal();
  return irProdContagensFiltradas().filter(c=>{
    if(usuario && c.usuario!==usuario) return false;
    if(setor && (setorPorLocal.get(c.local)||'(sem setor)')!==setor) return false;
    return true;
  });
}
/* Histórico de rodadas por local — usa a base INTEIRA do ciclo (não a filtrada),
   porque saber se um local precisou de recontagem depende de todas as rodadas
   dele, mesmo as que caíram fora do período ou de outro colaborador. */
function irProdRodadasPorLocal(){
  const max = new Map();
  for(const c of (IR.contagens||[])){
    if(c.idConferencia<2) continue;
    const atual = max.get(c.local)||0;
    if(c.idConferencia>atual) max.set(c.local, c.idConferencia);
  }
  return max;
}
/* Núcleo de cálculo da aba. Recebe as contagens já filtradas e devolve tudo que
   os painéis precisam — por colaborador, por dia, por hora e consolidado. */
function irCalcProdAnalitica(contagens){
  const maxRodadaPorLocal = irProdRodadasPorLocal();
  const setorPorLocal = irProdSetorPorLocal();
  const porUsuario = new Map();
  const porDia = new Map();     // 'YYYY-MM-DD' -> {locais:Set, itens, pecas, blocos:Set}
  const porHora = new Map();    // 0-23 -> {locais:Set, itens, pecas, blocos:Set}
  const blocosGlobais = new Set();

  for(const c of contagens){
    // Mesma referência de horário já usada no módulo: Data Fim Contagem é quando o
    // local foi de fato finalizado (Início pode ficar pendurado fora do expediente).
    const dataRef = c.dataFimContagem || c.dataInicioContagem;
    if(!dataRef) continue;
    const dia = dataRef.slice(0,10);
    const bloco = dataRef.slice(0,13);           // YYYY-MM-DDTHH
    const hora = parseInt(dataRef.slice(11,13), 10);
    const blocoUsuario = c.usuario+'|'+bloco;    // homem-hora = usuário x bloco de hora

    if(!porUsuario.has(c.usuario)) porUsuario.set(c.usuario, {
      usuario:c.usuario, locais:new Set(), itens:0, pecas:0, contagens:0,
      blocos:new Set(), minutos:0, nMin:0,
      locaisPrimeira:new Set(), locaisPrimeiraOk:new Set(), locaisRecontagem:new Set()
    });
    const gu = porUsuario.get(c.usuario);
    gu.locais.add(c.local); gu.itens++; gu.pecas += (c.qtFis||0); gu.contagens++;
    gu.blocos.add(bloco);
    if(c.dataInicioContagem && c.dataFimContagem){
      const ini=new Date(c.dataInicioContagem).getTime(), fim=new Date(c.dataFimContagem).getTime();
      if(fim>ini){ gu.minutos += (fim-ini)/60000; gu.nMin++; }
    }
    // Qualidade: entre os locais em que o colaborador fez a PRIMEIRA contagem física
    // (rodada 2), quantos fecharam sem precisar de outra rodada.
    if(c.idConferencia===2){
      gu.locaisPrimeira.add(c.local);
      if((maxRodadaPorLocal.get(c.local)||2)<=2) gu.locaisPrimeiraOk.add(c.local);
    }
    if(c.idConferencia>=3) gu.locaisRecontagem.add(c.local);

    if(!porDia.has(dia)) porDia.set(dia, {dia, locais:new Set(), itens:0, pecas:0, blocos:new Set()});
    const gd = porDia.get(dia);
    gd.locais.add(c.local); gd.itens++; gd.pecas += (c.qtFis||0); gd.blocos.add(blocoUsuario);

    if(hora>=IR_HORA_INICIO && hora<=IR_HORA_FIM){
      if(!porHora.has(hora)) porHora.set(hora, {hora, locais:new Set(), itens:0, pecas:0, blocos:new Set()});
      const gh = porHora.get(hora);
      gh.locais.add(c.local); gh.itens++; gh.pecas += (c.qtFis||0); gh.blocos.add(blocoUsuario);
    }
    blocosGlobais.add(blocoUsuario);
  }

  const colaboradores = Array.from(porUsuario.values()).map(g=>{
    const hh = g.blocos.size;
    const locais = g.locais.size;
    const primeira = g.locaisPrimeira.size;
    return {
      usuario:g.usuario, locais, itens:g.itens, pecas:g.pecas, contagens:g.contagens,
      horasHomem: hh,
      locaisHora: hh>0 ? locais/hh : 0,
      itensHora:  hh>0 ? g.itens/hh : 0,
      pecasHora:  hh>0 ? g.pecas/hh : 0,
      tempoMedioMin: g.nMin>0 ? g.minutos/g.nMin : 0,
      minPorLocal: locais>0 ? hh*60/locais : 0,
      recontagens: g.locaisRecontagem.size,
      pctRecontagem: locais>0 ? g.locaisRecontagem.size/locais : 0,
      locaisPrimeira: primeira,
      pctPrimeira: primeira>0 ? g.locaisPrimeiraOk.size/primeira : null,
      // Contexto de complexidade que a base JÁ permite medir (SKUs e peças por posição).
      itensPorLocal: locais>0 ? g.itens/locais : 0,
      pecasPorLocal: locais>0 ? g.pecas/locais : 0
    };
  });

  const horasHomem = blocosGlobais.size;
  const totalLocais = new Set(contagens.map(c=>c.local)).size;
  const totalItens = contagens.length;
  const totalPecas = contagens.reduce((s,c)=>s+(c.qtFis||0),0);

  const dias = Array.from(porDia.values()).map(d=>({
    dia:d.dia, locais:d.locais.size, itens:d.itens, pecas:d.pecas, horasHomem:d.blocos.size,
    locaisHora: d.blocos.size>0 ? d.locais.size/d.blocos.size : 0,
    itensHora:  d.blocos.size>0 ? d.itens/d.blocos.size : 0,
    pecasHora:  d.blocos.size>0 ? d.pecas/d.blocos.size : 0
  })).sort((a,b)=>a.dia.localeCompare(b.dia));

  const horas = [];
  for(let h=IR_HORA_INICIO; h<=IR_HORA_FIM; h++){
    const g = porHora.get(h);
    horas.push({
      hora:h,
      locais: g?g.locais.size:0, itens: g?g.itens:0, pecas: g?g.pecas:0,
      horasHomem: g?g.blocos.size:0,
      locaisHora: (g&&g.blocos.size>0) ? g.locais.size/g.blocos.size : 0
    });
  }

  // Recontagem no nível da equipe: locais do recorte que precisaram de mais de uma
  // rodada física, sobre os locais do recorte.
  let locaisRecontados = 0;
  for(const local of new Set(contagens.map(c=>c.local))){
    if((maxRodadaPorLocal.get(local)||2)>=3) locaisRecontados++;
  }
  const setores = Array.from(new Set((IR.locais||[]).map(l=>l.x1||'(sem setor)'))).sort();

  return {
    colaboradores, dias, horas, horasHomem, totalLocais, totalItens, totalPecas,
    locaisRecontados, pctRecontagem: totalLocais>0 ? locaisRecontados/totalLocais : 0,
    locaisHora: horasHomem>0 ? totalLocais/horasHomem : 0,
    itensHora:  horasHomem>0 ? totalItens/horasHomem  : 0,
    pecasHora:  horasHomem>0 ? totalPecas/horasHomem  : 0,
    minPorLocal: totalLocais>0 ? horasHomem*60/totalLocais : 0,
    minPorItem:  totalItens>0  ? horasHomem*60/totalItens  : 0,
    setores, setorPorLocal
  };
}
/* Meta de locais/homem-hora. Quando não há meta cadastrada em Configurações, a
   referência é a média da própria equipe no recorte — e a tela diz isso, pra
   ninguém ler como meta oficial. */
function irProdMetaLocaisHH(a){
  const cfg = IR.prodMeta || IR_PROD_META_PADRAO;
  if(cfg.locaisPorHH>0) return {valor:cfg.locaisPorHH, origem:'cadastrada'};
  return {valor:a.locaisHora, origem:'media'};
}
/* Meta diária de locais do ciclo = locais congelados / dias úteis do ciclo. */
function irProdMetaDiaria(ind){
  const c = IR.cicloAtivo;
  if(!c || !c.dataAbertura || !c.dataPrevistaTermino) return null;
  const dias = irDiasUteisEntre(new Date(c.dataAbertura+'T12:00:00'), new Date(c.dataPrevistaTermino+'T12:00:00'));
  if(!dias) return null;
  return (ind.locaisCongelados||0)/dias;
}

/* ---------- CABEÇALHO DA ABA ---------- */
function irRenderProdHeader(ind){
  const c = IR.cicloAtivo;
  return `<div class="panel prod-hero">
    <img src="brand/Logo_LDM_hor_2.png" alt="Loja do Mecânico" class="prod-hero-logo">
    <div class="prod-hero-titles">
      <h2>Produtividade do Inventário</h2>
      <p>${c?irEsc(irCicloLabel(c)):'Sem ciclo'} · Centro de Distribuição Cajamar</p>
    </div>
    <div class="prod-hero-meta">
      <span>Atualizado em</span>
      <strong class="mono">${new Date().toLocaleString('pt-BR')}</strong>
    </div>
  </div>`;
}
/* ---------- FILTROS ---------- */
function irRenderProdFiltros(a){
  const f = IR.prodFilters;
  const usuarios = Array.from(new Set(irProdContagensBase(false).map(c=>c.usuario))).sort();
  const temFiltro = f.de||f.ate||f.usuario||f.setor;
  return `<div class="panel dash-filter-bar prod-filtros">
    <div class="dash-filter-group">
      <label>Período</label>
      <input type="date" value="${irEsc(f.de)}" onchange="irProdSetFilter('de', this.value)">
      <span class="dash-filter-sep">–</span>
      <input type="date" value="${irEsc(f.ate)}" onchange="irProdSetFilter('ate', this.value)">
    </div>
    <div class="dash-filter-group">
      <label>Colaborador</label>
      <select onchange="irProdSetFiltroSel('usuario', this.value)">
        <option value="">Todos (${usuarios.length})</option>
        ${usuarios.map(u=>`<option value="${irEsc(u)}" ${f.usuario===u?'selected':''}>${irEsc(String(u).replace(/^MECA_/,''))}</option>`).join('')}
      </select>
    </div>
    <div class="dash-filter-group">
      <label>Área / Setor</label>
      <select onchange="irProdSetFiltroSel('setor', this.value)">
        <option value="">Todos</option>
        ${a.setores.map(s=>`<option value="${irEsc(s)}" ${f.setor===s?'selected':''}>${irEsc(s)}</option>`).join('')}
      </select>
    </div>
    <div class="dash-filter-group">
      <label>Turno</label>
      <select disabled title="A base atual não traz turno."><option>Indisponível na base</option></select>
    </div>
    <label class="prod-filtro-check">
      <input type="checkbox" ${f.incluirAbertura?'checked':''} onchange="irProdToggleAbertura()">
      Incluir rodada 1 (abertura)
    </label>
    ${temFiltro ? `<button class="btn-link" onclick="irProdLimparFiltros()">Limpar filtros</button>` : ''}
    <button class="btn btn-secondary" style="margin-left:auto;" onclick="irCompartilharProdutividade()">📤 Compartilhar produtividade</button>
  </div>`;
}
function irProdLimparFiltros(){
  IR.prodFilters.de=''; IR.prodFilters.ate=''; IR.prodFilters.usuario=''; IR.prodFilters.setor='';
  irRenderView();
}
/* ---------- 6 CARDS PRINCIPAIS ---------- */
function irRenderProdCards(a, ind, meta, metaDiaria){
  // Comparação com o período anterior de mesmo tamanho — só quando há um período
  // fechado nos filtros, senão não existe "anterior" com que comparar.
  const comp = irProdComparativoAnterior();
  const deltaTxt = comp
    ? `<div class="delta ${comp.delta>=0?'down':'up'}">${comp.delta>=0?'▲':'▼'} ${irFmtPct(Math.abs(comp.delta))} vs. anterior</div>`
    : `<div class="sub">sem período para comparar</div>`;
  // Sem meta cadastrada, a referência É a média da equipe — comparar a equipe com
  // ela mesma daria 100% sempre, o que não informa nada. Nesse caso o card mostra a
  // origem da referência em vez de um atingimento falso.
  const temMeta = meta.origem==='cadastrada';
  const pctMeta = temMeta && meta.valor>0 ? a.locaisHora/meta.valor : 0;
  const sem = irProdSemaforo(pctMeta);
  const realizadoDia = a.dias.length ? a.totalLocais/a.dias.length : 0;
  const gapDia = metaDiaria!=null ? realizadoDia-metaDiaria : null;
  return `<div class="kpi-grid prod-cards">
    <div class="kpi-card orange">
      <div class="num mono">${irFmtInt(a.totalLocais)}</div>
      <div class="label">Posições inventariadas</div>
      ${deltaTxt}
    </div>
    <div class="kpi-card ${temMeta?sem.cls:'orange'}">
      <div class="num mono">${irFmtNum(a.locaisHora,1)}</div>
      <div class="label">Posições / Homem-hora</div>
      <div class="sub">${temMeta
        ? `${sem.dot} ${irFmtPct(pctMeta)} da meta (${irFmtNum(meta.valor,1)})`
        : 'sem meta cadastrada'}</div>
    </div>
    <div class="kpi-card">
      <div class="num mono">${irFmtNum(a.itensHora,1)}</div>
      <div class="label">Itens / Homem-hora</div>
      <div class="sub">${irFmtInt(a.totalItens)} itens no recorte</div>
    </div>
    <div class="kpi-card">
      <div class="num mono">${irFmtNum(a.pecasHora,1)}</div>
      <div class="label">Peças / Homem-hora</div>
      <div class="sub">${irFmtInt(a.totalPecas)} peças no recorte</div>
    </div>
    <div class="kpi-card ${metaDiaria!=null?irProdSemaforo(metaDiaria>0?realizadoDia/metaDiaria:0).cls:''}">
      <div class="num mono">${metaDiaria!=null&&metaDiaria>0?irFmtPct(realizadoDia/metaDiaria):'—'}</div>
      <div class="label">Atingimento da meta diária</div>
      <div class="sub">${metaDiaria!=null
        ? `${irFmtNum(realizadoDia,0)}/dia · meta ${irFmtNum(metaDiaria,0)} · gap ${gapDia>=0?'+':''}${irFmtNum(gapDia,0)}`
        : 'sem datas no ciclo'}</div>
    </div>
    <div class="kpi-card">
      <div class="num mono">${irFmtNum(a.minPorLocal,1)}</div>
      <div class="label">Tempo médio / posição</div>
      <div class="sub">minutos</div>
    </div>
  </div>`;
}
/* Período anterior de mesmo tamanho, pro delta do card 1. Só existe quando os dois
   extremos do filtro estão preenchidos. */
function irProdComparativoAnterior(){
  const {de, ate} = IR.prodFilters;
  if(!de || !ate) return null;
  const d0 = new Date(de+'T12:00:00'), d1 = new Date(ate+'T12:00:00');
  if(isNaN(d0)||isNaN(d1)||d1<d0) return null;
  const dias = Math.round((d1-d0)/86400000)+1;
  const antFim = new Date(d0); antFim.setDate(antFim.getDate()-1);
  const antIni = new Date(antFim); antIni.setDate(antIni.getDate()-dias+1);
  const iso = d => d.toISOString().slice(0,10);
  const dentro = (c, ini, fim) => {
    const dia = (c.dataFimContagem||c.dataInicioContagem||'').slice(0,10);
    return dia>=ini && dia<=fim;
  };
  const base = irProdContagensBase(false);
  const atual = new Set(base.filter(c=>dentro(c, de, ate)).map(c=>c.local)).size;
  const anterior = new Set(base.filter(c=>dentro(c, iso(antIni), iso(antFim))).map(c=>c.local)).size;
  if(!anterior) return null;
  return {atual, anterior, delta:(atual-anterior)/anterior};
}
/* ---------- EVOLUÇÃO DA PRODUTIVIDADE (dia a dia) ---------- */
function irRenderProdEvolucao(a, metaDiaria){
  if(!a.dias.length) return '';
  const media = a.totalLocais/a.dias.length;
  const W=1080, padL=64, padR=16, padT=22, padB=42, H=300;
  const plotW=W-padL-padR, plotH=H-padT-padB;
  const max = Math.max(...a.dias.map(d=>d.locais), metaDiaria||0, media)*1.12 || 1;
  const step = plotW/a.dias.length;
  const bw = Math.min(26, Math.max(6, step*0.5));
  let grid='', bars='';
  for(let i=0;i<=4;i++){
    const v=max*i/4, y=padT+plotH-(v/max)*plotH;
    grid += `<line x1="${padL}" x2="${W-padR}" y1="${y.toFixed(1)}" y2="${y.toFixed(1)}" class="mes-grid"/>`
         +  `<text x="${padL-8}" y="${(y+3.5).toFixed(1)}" text-anchor="end" class="mes-axis">${irFmtInt(v)}</text>`;
  }
  const passo = Math.ceil(a.dias.length/14);
  a.dias.forEach((d,i)=>{
    const cx = padL+step*i+step/2;
    const h = (d.locais/max)*plotH;
    const tip = `${irFmtDate(d.dia)}
Locais: ${irFmtInt(d.locais)}
Homem-hora: ${irFmtInt(d.horasHomem)}
Locais/HH: ${irFmtNum(d.locaisHora,1)}
Itens/HH: ${irFmtNum(d.itensHora,1)}
Peças/HH: ${irFmtNum(d.pecasHora,1)}${metaDiaria?`
% da meta: ${irFmtPct(d.locais/metaDiaria)}`:''}`;
    bars += `<rect x="${(cx-bw/2).toFixed(1)}" y="${(padT+plotH-h).toFixed(1)}" width="${bw.toFixed(1)}" height="${h.toFixed(1)}" rx="3" fill="var(--prod-bar)"><title>${irEsc(tip)}</title></rect>`;
    if(i%passo===0) bars += `<text x="${cx.toFixed(1)}" y="${H-22}" text-anchor="middle" class="mes-mon">${irEsc(d.dia.slice(8,10)+'/'+d.dia.slice(5,7))}</text>`;
  });
  const linha = (v, cls, rot) => {
    if(!v) return '';
    const y = padT+plotH-(v/max)*plotH;
    return `<line x1="${padL}" x2="${W-padR}" y1="${y.toFixed(1)}" y2="${y.toFixed(1)}" class="${cls}"/>`
      + `<text x="${W-padR}" y="${(y-6).toFixed(1)}" text-anchor="end" class="prod-ref-lbl">${irEsc(rot)}</text>`;
  };
  return `<div class="panel">
    <h3>📈 Evolução da produtividade</h3>
    <p class="panel-sub">Locais por dia · meta diária e média da equipe.</p>
    <div class="mes-legend">
      <span class="mes-lg"><span class="mes-sw" style="background:var(--prod-bar)"></span>Locais inventariados</span>
      <span class="mes-lg"><span class="mes-sw prod-sw-meta"></span>Meta diária${metaDiaria?' ('+irFmtNum(metaDiaria,0)+')':' indisponível'}</span>
      <span class="mes-lg"><span class="mes-sw prod-sw-media"></span>Média da equipe (${irFmtNum(media,0)})</span>
    </div>
    <div class="mes-chart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Locais inventariados por dia">
      ${grid}${bars}
      <line x1="${padL}" x2="${W-padR}" y1="${padT+plotH}" y2="${padT+plotH}" class="mes-grid"/>
      ${linha(media,'prod-linha-media','média')}
      ${linha(metaDiaria,'prod-linha-meta','meta')}
    </svg></div>
  </div>`;
}
/* ---------- RANKING DE PRODUTIVIDADE ---------- */
const IR_PROD_COLS = [
  {key:'usuario',      lbl:'Colaborador', tipo:'txt'},
  {key:'locais',       lbl:'Locais'},
  {key:'itens',        lbl:'Itens'},
  {key:'pecas',        lbl:'Peças'},
  {key:'horasHomem',   lbl:'Homem-hora'},
  {key:'locaisHora',   lbl:'Locais/Hora'},
  {key:'itensHora',    lbl:'Itens/Hora'},
  {key:'pecasHora',    lbl:'Peças/Hora'},
  {key:'meta',         lbl:'Meta'},
  {key:'pctMeta',      lbl:'% Meta'},
  {key:'recontagens',  lbl:'Recontagens'},
  {key:'pctPrimeira',  lbl:'% 1ª Contagem'}
];
function irRenderProdRanking(a, meta){
  if(!a.colaboradores.length) return `<div class="panel"><h3>🏅 Ranking de produtividade</h3><p class="field-hint">Sem contagens no recorte selecionado.</p></div>`;
  const s = IR.prodSort || {col:'locaisHora', dir:'desc'};
  const linhas = a.colaboradores.map(r=>({
    ...r, meta: meta.valor, pctMeta: meta.valor>0 ? r.locaisHora/meta.valor : 0
  })).sort((x,y)=>{
    const dir = s.dir==='desc' ? -1 : 1;
    if(s.col==='usuario') return dir*String(x.usuario).localeCompare(String(y.usuario));
    const vx = x[s.col]==null?-1:x[s.col], vy = y[s.col]==null?-1:y[s.col];
    return dir*(vx-vy);
  });
  const seta = k => s.col===k ? (s.dir==='desc'?' ▼':' ▲') : '';
  return `<div class="panel">
    <h3>🏅 Ranking de produtividade</h3>
    <p class="panel-sub">Ordenado por <strong>${irEsc((IR_PROD_COLS.find(c=>c.key===s.col)||{}).lbl||'Locais/Hora')}</strong> · clique na coluna para reordenar.</p>
    <div class="table-wrap"><table class="prod-rank">
      <thead><tr>
        <th>#</th>
        ${IR_PROD_COLS.map(c=>`<th class="prod-th" onclick="irProdSort('${c.key}')">${irEsc(c.lbl)}${seta(c.key)}</th>`).join('')}
      </tr></thead>
      <tbody>${linhas.map((r,i)=>{
        const sem = irProdSemaforo(r.pctMeta);
        return `<tr>
          <td class="mono">${i+1}</td>
          <td>${sem.dot} ${irEsc(String(r.usuario).replace(/^MECA_/,''))}</td>
          <td class="mono">${irFmtInt(r.locais)}</td>
          <td class="mono">${irFmtInt(r.itens)}</td>
          <td class="mono">${irFmtInt(r.pecas)}</td>
          <td class="mono">${irFmtInt(r.horasHomem)}</td>
          <td class="mono" style="font-weight:700;">${irFmtNum(r.locaisHora,1)}</td>
          <td class="mono">${irFmtNum(r.itensHora,1)}</td>
          <td class="mono">${irFmtNum(r.pecasHora,1)}</td>
          <td class="mono">${irFmtNum(r.meta,1)}</td>
          <td class="mono prod-${sem.cls}">${irFmtPct(r.pctMeta)}</td>
          <td class="mono">${irFmtInt(r.recontagens)}</td>
          <td class="mono">${r.pctPrimeira==null?'—':irFmtPct(r.pctPrimeira)}</td>
        </tr>`;
      }).join('')}</tbody>
    </table></div>
    <p class="field-hint" style="margin-top:8px;">🟢 ≥100% · 🟡 80–100% · 🔴 &lt;80% · meta ${irFmtNum(meta.valor,1)} locais/HH ${meta.origem==='media'?'(média da equipe)':'(cadastrada)'}</p>
  </div>`;
}
/* ---------- RITMO DA OPERAÇÃO (hora a hora) ---------- */
function irRenderProdRitmo(a){
  const horas = a.horas;
  const temDado = horas.some(h=>h.locais>0);
  if(!temDado) return '';
  const comDado = horas.filter(h=>h.locais>0);
  const pico = comDado.reduce((m,h)=>h.locaisHora>m.locaisHora?h:m, comDado[0]);
  const vale = comDado.reduce((m,h)=>h.locaisHora<m.locaisHora?h:m, comDado[0]);
  const W=1080, padL=64, padR=16, padT=22, padB=42, H=300;
  const plotW=W-padL-padR, plotH=H-padT-padB;
  const max = Math.max(...horas.map(h=>h.locais))*1.12 || 1;
  const maxProd = Math.max(...horas.map(h=>h.locaisHora)) || 1;
  const step = plotW/horas.length;
  const bw = Math.min(26, step*0.5);
  let grid='', bars='', pts=[];
  for(let i=0;i<=4;i++){
    const v=max*i/4, y=padT+plotH-(v/max)*plotH;
    grid += `<line x1="${padL}" x2="${W-padR}" y1="${y.toFixed(1)}" y2="${y.toFixed(1)}" class="mes-grid"/>`
         +  `<text x="${padL-8}" y="${(y+3.5).toFixed(1)}" text-anchor="end" class="mes-axis">${irFmtInt(v)}</text>`;
  }
  horas.forEach((h,i)=>{
    const cx=padL+step*i+step/2, hh=(h.locais/max)*plotH;
    const tip = `${String(h.hora).padStart(2,'0')}h
Locais: ${irFmtInt(h.locais)}
Itens: ${irFmtInt(h.itens)}
Peças: ${irFmtInt(h.pecas)}
Homem-hora: ${irFmtInt(h.horasHomem)}
Locais/HH: ${h.horasHomem?irFmtNum(h.locaisHora,1):'sem base'}`;
    bars += `<rect x="${(cx-bw/2).toFixed(1)}" y="${(padT+plotH-hh).toFixed(1)}" width="${bw.toFixed(1)}" height="${hh.toFixed(1)}" rx="3" fill="var(--prod-bar)"><title>${irEsc(tip)}</title></rect>`
         +  `<text x="${cx.toFixed(1)}" y="${H-22}" text-anchor="middle" class="mes-mon">${String(h.hora).padStart(2,'0')}h</text>`;
    if(h.horasHomem>0) pts.push([cx, padT+plotH-(h.locaisHora/maxProd)*plotH*0.9]);
  });
  const linha = pts.length>1 ? `<polyline points="${pts.map(p=>p[0].toFixed(1)+','+p[1].toFixed(1)).join(' ')}" class="prod-linha-prod"/>` : '';
  return `<div class="panel">
    <h3>⏱️ Ritmo da operação</h3>
    <p class="panel-sub">Volume por hora (06h–21h) · linha = locais/HH, escala própria.</p>
    <div class="mes-legend">
      <span class="mes-lg"><span class="mes-sw" style="background:var(--prod-bar)"></span>Locais inventariados</span>
      <span class="mes-lg"><span class="mes-sw prod-sw-prod"></span>Locais / homem-hora</span>
      <span class="mes-legend-right">Passe o mouse para ver itens, peças e homem-hora da hora</span>
    </div>
    <div class="mes-chart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Ritmo da operação por hora">
      ${grid}${bars}
      <line x1="${padL}" x2="${W-padR}" y1="${padT+plotH}" y2="${padT+plotH}" class="mes-grid"/>
      ${linha}
    </svg></div>
    <div class="prod-destaques">
      ${pico.hora!==vale.hora ? `
      <div class="prod-destaque good"><span>🟢 Pico de produtividade</span><strong>${String(pico.hora).padStart(2,'0')}h · ${irFmtNum(pico.locaisHora,1)} locais/HH</strong></div>
      <div class="prod-destaque bad"><span>🔴 Menor produtividade</span><strong>${String(vale.hora).padStart(2,'0')}h · ${irFmtNum(vale.locaisHora,1)} locais/HH</strong></div>`
      : `<div class="prod-destaque"><span>Ritmo ao longo do dia</span><strong>Uniforme — nenhuma hora se destaca</strong></div>`}
      <div class="prod-destaque"><span>Maior volume</span><strong>${(()=>{const m=comDado.reduce((x,h)=>h.locais>x.locais?h:x,comDado[0]);return String(m.hora).padStart(2,'0')+'h · '+irFmtInt(m.locais)+' locais';})()}</strong></div>
    </div>
  </div>`;
}
/* ---------- CAPACIDADE OPERACIONAL ---------- */
function irRenderProdCapacidade(a, meta){
  const capacidade = a.horasHomem*meta.valor;
  const util = capacidade>0 ? a.totalLocais/capacidade : 0;
  const gap = a.totalLocais-capacidade;
  return `<div class="panel">
    <h3>🧰 Capacidade operacional</h3>
    <p class="panel-sub">Capacidade teórica = homem-hora × meta locais/HH.</p>
    <div class="kpi-grid">
      <div class="kpi-card"><div class="num mono">${irFmtInt(a.colaboradores.length)}</div><div class="label">Colaboradores ativos</div></div>
      <div class="kpi-card"><div class="num mono">${irFmtInt(a.horasHomem)}</div><div class="label">Homem-hora utilizado</div><div class="sub">disponível: sem escala na base</div></div>
      <div class="kpi-card"><div class="num mono">${irFmtInt(capacidade)}</div><div class="label">Capacidade teórica (locais)</div></div>
      <div class="kpi-card orange"><div class="num mono">${irFmtInt(a.totalLocais)}</div><div class="label">Produção realizada</div></div>
      <div class="kpi-card ${irProdSemaforo(util).cls}"><div class="num mono">${irFmtPct(util)}</div><div class="label">Capacidade utilizada</div></div>
      <div class="kpi-card ${gap>=0?'good':'bad'}"><div class="num mono">${gap>=0?'+':''}${irFmtInt(gap)}</div><div class="label">Gap de produção</div></div>
    </div>
    <div class="prod-barra"><div class="prod-barra-fill ${irProdSemaforo(util).cls}" style="width:${Math.min(100,util*100).toFixed(1)}%;"></div></div>
    <p class="field-hint">${irFmtPct(util)} da capacidade teórica.</p>
  </div>`;
}
/* ---------- PROJEÇÃO DE FECHAMENTO ---------- */
function irRenderProdProjecao(a, ind){
  const metaCiclo = ind.locaisCongelados||0;
  const realizado = ind.locaisConcluidos||0;
  const diasTrab = a.dias.length;
  const diasRest = ind.diasRestantes;
  const mediaDia = diasTrab>0 ? a.totalLocais/diasTrab : 0;
  const falta = Math.max(0, metaCiclo-realizado);
  const necessarioDia = (diasRest && diasRest>0) ? falta/diasRest : null;
  const projecao = (diasRest!=null) ? realizado + mediaDia*diasRest : null;
  const ok = projecao!=null && projecao>=metaCiclo;
  return `<div class="panel">
    <h3>🎯 Projeção de fechamento</h3>
    <p class="panel-sub">Projeção = realizado + (média diária × dias úteis restantes).</p>
    <div class="kpi-grid">
      <div class="kpi-card"><div class="num mono">${irFmtInt(metaCiclo)}</div><div class="label">Meta do ciclo</div><div class="sub">locais congelados</div></div>
      <div class="kpi-card orange"><div class="num mono">${irFmtInt(realizado)}</div><div class="label">Realizado</div><div class="sub">${metaCiclo>0?irFmtPct(realizado/metaCiclo):'—'} da meta</div></div>
      <div class="kpi-card"><div class="num mono">${irFmtInt(diasTrab)}</div><div class="label">Dias trabalhados</div><div class="sub">no recorte</div></div>
      <div class="kpi-card"><div class="num mono">${diasRest==null?'—':irFmtInt(diasRest)}</div><div class="label">Dias restantes</div><div class="sub">dias úteis</div></div>
      <div class="kpi-card"><div class="num mono">${irFmtNum(mediaDia,0)}</div><div class="label">Média diária atual</div><div class="sub">necessário: ${necessarioDia==null?'—':irFmtNum(necessarioDia,0)}/dia</div></div>
      <div class="kpi-card ${projecao==null?'':(ok?'good':'bad')}">
        <div class="num mono">${projecao==null?'—':irFmtInt(projecao)}</div>
        <div class="label">Projeção de fechamento</div>
        <div class="sub">${projecao==null?'sem data de término no ciclo':(ok?'🟢 Meta projetada':'🔴 Risco de não atingimento')} · gap ${projecao==null?'—':(projecao-metaCiclo>=0?'+':'')+irFmtInt(projecao-metaCiclo)}</div>
      </div>
    </div>
  </div>`;
}
/* ---------- PRODUTIVIDADE × QUALIDADE (dispersão com 4 quadrantes) ---------- */
function irRenderProdQualidade(a, meta){
  const pts = a.colaboradores.filter(c=>c.pctPrimeira!=null && c.horasHomem>0);
  if(pts.length<2) return `<div class="panel"><h3>🎯 Produtividade × Qualidade</h3><p class="field-hint">São necessários ao menos 2 colaboradores com primeira contagem registrada no recorte.</p></div>`;
  const mediaQual = pts.reduce((s,c)=>s+c.pctPrimeira,0)/pts.length;
  const W=1080, padL=64, padR=20, padT=20, padB=44, H=380;
  const plotW=W-padL-padR, plotH=H-padT-padB;
  const maxX = Math.max(...pts.map(c=>c.locaisHora), meta.valor)*1.15 || 1;
  const minY = Math.min(...pts.map(c=>c.pctPrimeira), mediaQual)*0.98;
  const maxY = 1;
  const spanY = Math.max(0.02, maxY-minY);
  const px = v => padL + (v/maxX)*plotW;
  const py = v => padT + plotH - ((v-minY)/spanY)*plotH;
  const cutX = px(meta.valor), cutY = py(mediaQual);
  // O rótulo fica ancorado no lado externo do quadrante e some quando o quadrante
  // é estreito demais pra caber o texto — melhor sem legenda do que com legenda
  // vazando por cima do quadrante vizinho.
  const quad = (x,y,w,h,cls,txt,dir) => {
    const rect = `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${Math.max(0,w).toFixed(1)}" height="${Math.max(0,h).toFixed(1)}" class="prod-quad ${cls}"/>`;
    if(w < txt.length*6.2 + 16) return rect;
    const tx = dir==='end' ? x+w-8 : x+8;
    return rect + `<text x="${tx.toFixed(1)}" y="${(y+16).toFixed(1)}" text-anchor="${dir||'start'}" class="prod-quad-lbl">${irEsc(txt)}</text>`;
  };
  const bolas = pts.map(c=>{
    const x=px(c.locaisHora), y=py(c.pctPrimeira);
    const tip = `${String(c.usuario).replace(/^MECA_/,'')}
Locais/HH: ${irFmtNum(c.locaisHora,1)}
1ª contagem correta: ${irFmtPct(c.pctPrimeira)}
Locais: ${irFmtInt(c.locais)} · Homem-hora: ${irFmtInt(c.horasHomem)}`;
    return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="6" class="prod-dot"><title>${irEsc(tip)}</title></circle>`;
  }).join('');
  return `<div class="panel">
    <h3>🎯 Produtividade × Qualidade</h3>
    <p class="panel-sub">X = locais/HH · Y = % 1ª contagem · cortes na meta (${irFmtNum(meta.valor,1)}) e na média de qualidade (${irFmtPct(mediaQual)}).</p>
    <div class="mes-chart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Dispersão produtividade x qualidade">
      ${quad(cutX, padT, padL+plotW-cutX, cutY-padT, 'q-ref', 'Referência — rápido e certo', 'end')}
      ${quad(padL, padT, cutX-padL, cutY-padT, 'q-opo', 'Oportunidade de ganho')}
      ${quad(cutX, cutY, padL+plotW-cutX, padT+plotH-cutY, 'q-risco', 'Velocidade com risco', 'end')}
      ${quad(padL, cutY, cutX-padL, padT+plotH-cutY, 'q-acao', 'Prioridade de ação')}
      <line x1="${cutX.toFixed(1)}" x2="${cutX.toFixed(1)}" y1="${padT}" y2="${padT+plotH}" class="prod-corte"/>
      <line x1="${padL}" x2="${padL+plotW}" y1="${cutY.toFixed(1)}" y2="${cutY.toFixed(1)}" class="prod-corte"/>
      ${bolas}
      <line x1="${padL}" x2="${padL+plotW}" y1="${padT+plotH}" y2="${padT+plotH}" class="mes-grid"/>
      <text x="${padL}" y="${H-14}" class="mes-mon">0</text>
      <text x="${padL+plotW}" y="${H-14}" text-anchor="end" class="mes-mon">${irFmtNum(maxX,1)} locais/HH</text>
      <text x="${padL-8}" y="${(padT+10)}" text-anchor="end" class="mes-axis">${irFmtPct(maxY)}</text>
      <text x="${padL-8}" y="${(padT+plotH)}" text-anchor="end" class="mes-axis">${irFmtPct(minY)}</text>
    </svg></div>
  </div>`;
}
/* ---------- RECONTAGEM ---------- */
function irRenderProdRecontagem(a){
  const comRec = a.colaboradores.filter(c=>c.recontagens>0).sort((x,y)=>y.pctRecontagem-x.pctRecontagem);
  const mediaPorColab = a.colaboradores.length ? a.colaboradores.reduce((s,c)=>s+c.recontagens,0)/a.colaboradores.length : 0;
  const pior = comRec[0];
  const max = Math.max(1, ...a.colaboradores.map(c=>c.pctRecontagem));
  return `<div class="panel">
    <h3>🔁 Recontagem</h3>
    <p class="panel-sub">Local recontado = precisou de mais de uma rodada física.</p>
    <div class="kpi-grid">
      <div class="kpi-card"><div class="num mono">${irFmtInt(a.locaisRecontados)}</div><div class="label">Locais recontados</div></div>
      <div class="kpi-card ${a.pctRecontagem>0.1?'bad':''}"><div class="num mono">${irFmtPct(a.pctRecontagem)}</div><div class="label">% de recontagem</div><div class="sub">sobre os locais do recorte</div></div>
      <div class="kpi-card"><div class="num mono">${irFmtNum(mediaPorColab,1)}</div><div class="label">Média por colaborador</div></div>
      <div class="kpi-card ${pior?'bad':''}"><div class="num mono" style="font-size:16px;">${pior?irEsc(String(pior.usuario).replace(/^MECA_/,'')):'—'}</div><div class="label">Maior índice</div><div class="sub">${pior?irFmtPct(pior.pctRecontagem)+' dos locais dele':'sem recontagens no recorte'}</div></div>
    </div>
    ${a.colaboradores.length ? `<div class="table-wrap"><table>
      <thead><tr><th>Colaborador</th><th>Locais</th><th>Recontagens</th><th>% Recontagem</th><th style="width:34%;"></th></tr></thead>
      <tbody>${a.colaboradores.slice().sort((x,y)=>y.pctRecontagem-x.pctRecontagem).map(c=>`<tr>
        <td>${irEsc(String(c.usuario).replace(/^MECA_/,''))}</td>
        <td class="mono">${irFmtInt(c.locais)}</td>
        <td class="mono">${irFmtInt(c.recontagens)}</td>
        <td class="mono">${irFmtPct(c.pctRecontagem)}</td>
        <td><div class="prod-barra mini"><div class="prod-barra-fill ${c.pctRecontagem>0.1?'bad':'warn'}" style="width:${(c.pctRecontagem/max*100).toFixed(1)}%;"></div></div></td>
      </tr>`).join('')}</tbody>
    </table></div>` : ''}
  </div>`;
}
/* ---------- TEMPO E EFICIÊNCIA + COMPLEXIDADE ---------- */
function irRenderProdTempo(a){
  return `<div class="panel">
    <h3>⏳ Tempo e eficiência</h3>
    <div class="kpi-grid">
      <div class="kpi-card"><div class="num mono">${irFmtInt(a.horasHomem)}</div><div class="label">Homem-hora total</div></div>
      <div class="kpi-card"><div class="num mono">${irFmtInt(a.horasHomem)}</div><div class="label">Homem-hora produtivo</div></div>
      <div class="kpi-card"><div class="num mono">—</div><div class="label">Homem-hora improdutivo</div><div class="sub">indisponível na base</div></div>
      <div class="kpi-card"><div class="num mono">${irFmtNum(a.minPorLocal,1)}</div><div class="label">Tempo médio / posição</div><div class="sub">minutos</div></div>
      <div class="kpi-card"><div class="num mono">${irFmtNum(a.minPorItem,2)}</div><div class="label">Tempo médio / item</div><div class="sub">minutos</div></div>
      <div class="kpi-card"><div class="num mono">${irFmtNum(a.dias.length?a.horasHomem/a.dias.length:0,1)}</div><div class="label">Homem-hora / dia</div></div>
    </div>
    <p class="field-hint">Tempo improdutivo exige apontamento de pausa/deslocamento — fora da QRY0843.</p>
  </div>
  <div class="panel">
    <h3>🧩 Produtividade ajustada por complexidade</h3>
    <p class="panel-sub">Índice pendente de dados e de pesos. Abaixo, a densidade real por colaborador.</p>
    <div class="table-wrap"><table>
      <thead><tr><th>Componente</th><th>Situação na base atual</th></tr></thead>
      <tbody>
        <tr><td>SKUs (itens distintos) na posição</td><td>✅ disponível — QRY0843</td></tr>
        <tr><td>Peças na posição</td><td>✅ disponível — QRY0843 (QT_FIS)</td></tr>
        <tr><td>Necessidade de recontagem</td><td>✅ disponível — rodadas por local</td></tr>
        <tr><td>Quantidade de endereços por posição</td><td>❌ não disponível</td></tr>
        <tr><td>Altura / acessibilidade da posição</td><td>❌ não disponível</td></tr>
        <tr><td>Peso da complexidade no índice</td><td>❌ não definido pela operação</td></tr>
      </tbody>
    </table></div>
    ${a.colaboradores.length ? `<div class="table-wrap" style="margin-top:10px;"><table>
      <thead><tr><th>Colaborador</th><th>Itens / posição</th><th>Peças / posição</th><th>Locais/Hora</th></tr></thead>
      <tbody>${a.colaboradores.slice().sort((x,y)=>y.pecasPorLocal-x.pecasPorLocal).map(c=>`<tr>
        <td>${irEsc(String(c.usuario).replace(/^MECA_/,''))}</td>
        <td class="mono">${irFmtNum(c.itensPorLocal,1)}</td>
        <td class="mono">${irFmtNum(c.pecasPorLocal,1)}</td>
        <td class="mono">${irFmtNum(c.locaisHora,1)}</td>
      </tr>`).join('')}</tbody>
    </table></div>` : ''}
  </div>`;
}
/* ---------- DIAGNÓSTICO AUTOMÁTICO ---------- */
function irRenderProdDiagnostico(a, ind, meta, metaDiaria){
  if(!a.colaboradores.length) return '';
  // Diagnóstico em linhas curtas "rótulo -> número": o número é o que decide, o
  // texto só nomeia o que está sendo medido.
  const fatos = [];
  const alertas = [];
  const temMeta = meta.origem==='cadastrada';
  const pctMeta = temMeta && meta.valor>0 ? a.locaisHora/meta.valor : 0;
  const sem = irProdSemaforo(pctMeta);
  alertas.push(temMeta
    ? {cls:sem.cls, txt:`${sem.dot} ${irFmtPct(pctMeta)} da meta`}
    : {cls:'warn', txt:'🟡 Sem meta cadastrada'});
  fatos.push({lbl:'Ritmo da equipe', val:irFmtNum(a.locaisHora,1)+' locais/HH',
              sub: temMeta ? `meta ${irFmtNum(meta.valor,1)}` : 'referência: média da equipe'});

  const comDado = a.horas.filter(h=>h.horasHomem>0);
  if(comDado.length>1){
    const pico = comDado.reduce((m,h)=>h.locaisHora>m.locaisHora?h:m, comDado[0]);
    const vale = comDado.reduce((m,h)=>h.locaisHora<m.locaisHora?h:m, comDado[0]);
    if(pico.hora!==vale.hora){
      fatos.push({lbl:'Melhor hora', val:String(pico.hora).padStart(2,'0')+'h', sub:irFmtNum(pico.locaisHora,1)+' locais/HH', cls:'good'});
      fatos.push({lbl:'Pior hora',   val:String(vale.hora).padStart(2,'0')+'h', sub:irFmtNum(vale.locaisHora,1)+' locais/HH', cls:'bad'});
    }
  }
  const abaixo = a.colaboradores.filter(c=>meta.valor>0 && c.locaisHora/meta.valor<0.8);
  fatos.push({lbl:'Abaixo de 80% da meta', val:irFmtInt(abaixo.length)+' de '+irFmtInt(a.colaboradores.length),
              sub: abaixo.length ? abaixo.slice(0,3).map(c=>String(c.usuario).replace(/^MECA_/,'')).join(', ')+(abaixo.length>3?'…':'') : 'nenhum',
              cls: abaixo.length?'bad':'good'});
  alertas.push(abaixo.length
    ? {cls:'bad', txt:`🔴 ${abaixo.length} abaixo de 80%`}
    : {cls:'good', txt:'🟢 Todos acima de 80%'});

  fatos.push({lbl:'Recontagem', val:irFmtPct(a.pctRecontagem), sub:irFmtInt(a.locaisRecontados)+' locais',
              cls: a.pctRecontagem>0.1?'bad':''});
  if(a.pctRecontagem>0.1) alertas.push({cls:'bad', txt:`🔴 Recontagem ${irFmtPct(a.pctRecontagem)}`});

  const metaCiclo = ind.locaisCongelados||0, realizado = ind.locaisConcluidos||0;
  const mediaDia = a.dias.length ? a.totalLocais/a.dias.length : 0;
  if(ind.diasRestantes!=null && metaCiclo>0){
    const projecao = realizado + mediaDia*ind.diasRestantes;
    const ok = projecao>=metaCiclo;
    fatos.push({lbl:'Projeção do ciclo', val:irFmtPct(projecao/metaCiclo),
                sub:`${irFmtInt(projecao)} de ${irFmtInt(metaCiclo)}`, cls: ok?'good':'bad'});
    alertas.push(ok
      ? {cls:'good', txt:'🟢 Projeção bate a meta'}
      : {cls:'bad',  txt:`🔴 Faltam ${irFmtInt(metaCiclo-projecao)} locais`});
  }
  const ordem = a.colaboradores.slice().sort((x,y)=>y.locaisHora-x.locaisHora);
  const melhor = ordem[0], menor = ordem[ordem.length-1];
  if(melhor && menor && melhor!==menor){
    fatos.push({lbl:'Maior produtividade', val:irFmtNum(melhor.locaisHora,1), sub:String(melhor.usuario).replace(/^MECA_/,''), cls:'good'});
    fatos.push({lbl:'Menor produtividade', val:irFmtNum(menor.locaisHora,1), sub:String(menor.usuario).replace(/^MECA_/,''), cls:'bad'});
  }
  return `<div class="panel">
    <h3>🧠 Diagnóstico</h3>
    <div class="prod-alertas">${alertas.map(al=>`<span class="prod-alerta ${al.cls}">${irEsc(al.txt)}</span>`).join('')}</div>
    <div class="prod-fatos">${fatos.map(f=>`<div class="prod-fato ${f.cls||''}">
      <span class="prod-fato-lbl">${irEsc(f.lbl)}</span>
      <strong class="mono">${irEsc(f.val)}</strong>
      <span class="prod-fato-sub">${irEsc(f.sub||'')}</span>
    </div>`).join('')}</div>
  </div>`;
}
/* Aba "Produtividade" — em reconstrução, a pedido do usuário. As funções que
   montavam os painéis antigos (irRenderProdHeader, irRenderProdCards,
   irRenderProdDiagnostico, irRenderProdEvolucao, irRenderProdRanking,
   irRenderProdRitmo, irRenderProdCapacidade, irRenderProdProjecao,
   irRenderProdQualidade, irRenderProdRecontagem, irRenderProdTempo,
   irRenderPodio, irRenderProdMatriz) continuam no arquivo — inclusive porque
   irRenderProdMatriz também é usada pelo painel condensado do Dashboard, que
   não foi mexido — só não são mais chamadas daqui.*/
/* Meta de locais por colaborador por dia útil — acordada com a operação. */
const IR_PROD_META_LOCAIS_DIA = 60;
/* Faixas do semáforo de qualidade, por visita do colaborador. */
const IR_PROD_FAIXA_RECONTAGEM = {ok:0.08, medio:0.15};
const IR_PROD_FAIXA_ERRO = {ok:0.03, medio:0.07};
function irProdFaixa(v, f){
  if(v==null) return '';
  return v<=f.ok ? 'ok' : (v<=f.medio ? 'medio' : 'ruim');
}
function irProdNome(u){ return String(u||'').replace(/^MECA_/,''); }
/* Dias úteis distintos com contagem no recorte — denominador do "locais por
   pessoa por dia". Usa o dia real contado, não o calendário do ciclo: com filtro
   de período aplicado, o calendário diria 64 dias e a média despencaria. */
function irProdDiasComContagem(contagens){
  const dias = new Set();
  for(const c of contagens){
    const d = (c.dataFimContagem || c.dataInicioContagem || '').slice(0,10);
    if(d) dias.add(d);
  }
  return dias.size;
}
// Barra de filtro de data da Produtividade — própria função porque precisa
// aparecer tanto no caso normal quanto no "sem contagem no período" (senão a
// pessoa filtra um período vazio e fica sem jeito de ajustar/limpar na tela).
function irRenderProdFiltroData(){
  return `<div class="panel dash-filter-bar">
    <div class="dash-filter-group">
      <label>Período</label>
      <input type="date" value="${irEsc(IR.prodFilters.de)}" onchange="irProdSetFilter('de', this.value)">
      <span class="dash-filter-sep">–</span>
      <input type="date" value="${irEsc(IR.prodFilters.ate)}" onchange="irProdSetFilter('ate', this.value)">
      ${(IR.prodFilters.de||IR.prodFilters.ate) ? `<button class="btn-link" onclick="irProdSetFilter('de','');irProdSetFilter('ate','');">Limpar</button>` : ''}
    </div>
  </div>`;
}
function irRenderProdutividade(){
  const c = IR.cicloAtivo;
  if(!c) return irEmptyState('Sem ciclo ativo', 'Processe o ciclo na Importação.', "irSwitchTab('importacao')", 'Ir para Importação');
  const contagens = irProdContagensFiltradas();
  const p = irCalcProdutividade(contagens);
  if(!p.ranking.length){
    return `${irRenderProdFiltroData()}
      <div class="panel"><h3>Produtividade</h3>
      <p class="field-hint">Nenhuma contagem no período selecionado. Ajuste o filtro de data no topo da tela.</p></div>`;
  }
  const dias = irProdDiasComContagem(contagens) || 1;
  const pessoas = p.ranking.length;
  const locaisPessoaDia = p.totalLocais/pessoas/dias;
  const tempos = p.ranking.map(r=>r.tempoMedioMin).filter(v=>v>0).sort((a,b)=>a-b);
  const tempoMediano = tempos.length ? tempos[Math.floor(tempos.length/2)] : 0;
  const locaisHora = p.horasHomem>0 ? p.totalLocais/p.horasHomem : 0;
  const periodo = (IR.prodFilters.de||IR.prodFilters.ate)
    ? `${IR.prodFilters.de?irFmtDate(IR.prodFilters.de):'início'} a ${IR.prodFilters.ate?irFmtDate(IR.prodFilters.ate):'hoje'}`
    : 'ciclo inteiro';
  const tile = (n, l, h, cls) => `<div class="pv-k"><div class="pv-n ${cls||''}">${n}</div>
    <div class="pv-l">${irEsc(l)}</div><div class="pv-h">${irEsc(h)}</div></div>`;
  const kpis = `<div class="pv-kpis">
    ${tile(irFmtInt(p.totalLocais), 'Locais contados', dias+(dias===1?' dia com contagem':' dias com contagem'))}
    ${tile(irFmtInt(pessoas), 'Colaboradores', 'ativos no período')}
    ${tile(irFmtNum(locaisPessoaDia,0), 'Locais / pessoa / dia',
        'meta '+IR_PROD_META_LOCAIS_DIA+'/dia', locaisPessoaDia>=IR_PROD_META_LOCAIS_DIA?'good':'neg')}
    ${tile(irFmtNum(tempoMediano,1)+' min', 'Tempo médio / local', 'mediana da equipe')}
    ${tile(irFmtNum(locaisHora,1), 'Locais por hora', 'média da equipe')}
    ${tile(irFmtInt(p.horasHomem), 'Homem-hora', 'blocos de hora com contagem')}
  </div>`;

  const maxLocais = Math.max(1, ...p.ranking.map(r=>r.locais));
  const pill = (v, f) => v==null ? '<span class="pv-pill">—</span>'
    : `<span class="pv-pill ${irProdFaixa(v,f)}">${irFmtPct(v)}</span>`;
  // Acertividade é só a taxa de erro ao contrário (1 − erro): a classificação de
  // cor (ok/médio/ruim) continua vindo do erro bruto — é o mesmo corte, só o
  // número mostrado na tela é o positivo, melhor pra conversa de feedback com o
  // colaborador ("96% de acerto" em vez de "4% de erro").
  const pillAcerto = erro => erro==null ? '<span class="pv-pill">—</span>'
    : `<span class="pv-pill ${irProdFaixa(erro, IR_PROD_FAIXA_ERRO)}">${irFmtPct(1-erro)}</span>`;
  const linhas = p.ranking.map((r,i)=>{
    const lh = r.horasAtivas>0 ? r.locais/r.horasAtivas : 0;
    return `<tr>
      <td><span class="pv-pos">${irMedalha(i)}</span>${irEsc(irProdNome(r.usuario))}</td>
      <td class="n"><span class="pv-bar"><i style="width:${(r.locais/maxLocais*100).toFixed(1)}%"></i></span><span class="mono">${irFmtInt(r.locais)}</span></td>
      <td class="n mono">${irFmtInt(r.pecas)}</td>
      <td class="n mono">${r.tempoMedioMin>0?irFmtNum(r.tempoMedioMin,1)+' min':'—'}</td>
      <td class="n mono">${irFmtNum(lh,1)}</td>
      <td class="n">${pill(r.taxaRecontagem, IR_PROD_FAIXA_RECONTAGEM)}</td>
      <td class="n">${pillAcerto(r.taxaErro)}</td>
    </tr>`;
  }).join('');
  const somaVisitas = p.ranking.reduce((s,r)=>s+(r.visitas||0),0);
  const somaRec = p.ranking.reduce((s,r)=>s+(r.visitas||0)*(r.taxaRecontagem||0),0);
  const somaErr = p.ranking.reduce((s,r)=>s+(r.visitas||0)*(r.taxaErro||0),0);
  const rodape = `<tr class="pv-tot">
    <td>Equipe</td>
    <td class="n mono">${irFmtInt(p.totalLocais)}</td>
    <td class="n mono">${irFmtInt(p.totalPecas)}</td>
    <td class="n mono">${irFmtNum(tempoMediano,1)} min</td>
    <td class="n mono">${irFmtNum(locaisHora,1)}</td>
    <td class="n">${pill(somaVisitas?somaRec/somaVisitas:null, IR_PROD_FAIXA_RECONTAGEM)}</td>
    <td class="n">${pillAcerto(somaVisitas?somaErr/somaVisitas:null)}</td>
  </tr>`;

  return `
    ${irRenderProdFiltroData()}
    <div class="panel">
      <div class="ofe-head"><h3>Produtividade</h3>
        <span class="field-hint">${irEsc(irCicloLabel(c))} · ${irEsc(periodo)}</span></div>
      ${kpis}
    </div>
    <div class="panel">
      <div class="ofe-head"><h3>Pódio</h3>
        <span class="field-hint">Os 3 com mais locais contados no período</span></div>
      ${irRenderPodio(p.ranking)}
    </div>
    <div class="panel">
      <div class="ofe-head"><h3>Ranking da equipe</h3>
        <span class="field-hint">Recontagem: verde ≤8% · amarelo ≤15% · vermelho &gt;15% &nbsp;|&nbsp; Acertividade: verde ≥97% · amarelo ≥93% · vermelho &lt;93%</span></div>
      <div class="table-wrap"><table class="pv-tab">
        <thead><tr><th>Colaborador</th><th class="n">Locais contados</th><th class="n">Peças</th>
          <th class="n">Tempo médio</th><th class="n">Locais/h</th>
          <th class="n">Taxa recontagem</th><th class="n">Acertividade</th></tr></thead>
        <tbody>${linhas}${rodape}</tbody>
      </table></div>
      <p class="field-hint" style="margin-top:10px;">As duas taxas são por visita (local + Nº Inventário). Recontagem = visitas do colaborador em que veio outra rodada depois da dele. Acertividade = visitas dele que fecharam sem divergência, sobre o total de visitas.</p>
    </div>
    <div class="panel">
      <div class="ofe-head"><h3>Produção por hora</h3>
        <span class="field-hint">Locais contados por colaborador em cada hora do dia</span></div>
      ${irRenderProdMatriz(p)}
    </div>
    <div class="form-actions" style="margin-top:4px;">
      <button class="btn btn-secondary" onclick="irExportarRankingImagem()">🏆 Exportar ranking como imagem</button>
    </div>
  `;
}
// Medalha pros 3 primeiros do ranking; do 4º em diante volta pro número da posição.
function irMedalha(i){
  return i===0 ? '🥇' : i===1 ? '🥈' : i===2 ? '🥉' : (i+1);
}
const IR_PODIO_META = [
  {medalha:'🥇', titulo:'1º lugar', cls:'ouro'},
  {medalha:'🥈', titulo:'2º lugar', cls:'prata'},
  {medalha:'🥉', titulo:'3º lugar', cls:'bronze'}
];
/* Pódio dos 3 primeiros colaboradores por locais contados. Ordem visual 2º–1º–3º
   (como pódio de verdade), com o 1º no degrau mais alto. Abaixo de 3 colaboradores
   no período, mostra só quem existe, sem inventar posição vazia. */
function irRenderPodio(ranking){
  if(!ranking || !ranking.length) return '';
  const top = ranking.slice(0,3);
  const ordemVisual = top.length===3 ? [1,0,2] : top.map((_,i)=>i);
  return `<div class="podio">${ordemVisual.map(i=>{
    const r = top[i], m = IR_PODIO_META[i];
    return `<div class="podio-card ${m.cls} ${i===0?'campeao':''}">
      <div class="podio-medalha">${m.medalha}</div>
      <div class="podio-pos">${m.titulo}</div>
      <div class="podio-nome">${irEsc(String(r.usuario).replace(/^MECA_/,''))}</div>
      <div class="podio-num mono">${irFmtInt(r.locais)}</div>
      <div class="podio-lbl">locais contados</div>
      <div class="podio-sub mono">${irFmtInt(r.itens)} itens · ${irFmtInt(r.pecas||0)} peças</div>
    </div>`;
  }).join('')}</div>`;
}
/* Exporta só o ranking (pódio + lista completa) como imagem, respeitando o mesmo
   filtro de data/abertura da aba. Reusa o pipeline de captura do boletim. */
function irExportarRankingImagem(){
  const c = IR.cicloAtivo;
  if(!c){ irShowToast('Sem ciclo ativo.', true); return; }
  const p = irCalcProdutividade(irProdContagensFiltradas());
  if(!p.ranking.length){ irShowToast('Sem contagens no período selecionado.', true); return; }
  const maxLocais = Math.max(1, ...p.ranking.map(r=>r.locais));
  const periodoTxt = (IR.prodFilters.de||IR.prodFilters.ate)
    ? `Período: ${IR.prodFilters.de?irFmtDate(IR.prodFilters.de):'início'} a ${IR.prodFilters.ate?irFmtDate(IR.prodFilters.ate):'hoje'}`
    : 'Ciclo inteiro';
  const html = `<div class="rp-page">
    <div class="rp-hero">
      <div class="rp-hero-top">
        <img src="brand/Logo_LDM_hor_branco.png" alt="Loja do Mecânico" class="rp-hero-logo">
        <div class="rp-hero-status">${irEsc(periodoTxt)}</div>
      </div>
      <div class="rp-hero-badge">Ranking da Equipe</div>
      <h1>${irEsc(irCicloLabel(c))}</h1>
      <p>Loja do Mecânico · Centro de Distribuição Cajamar</p>
      <div class="rp-hero-meta"><span>Gerado em ${new Date().toLocaleString('pt-BR')}</span></div>
    </div>
    <div class="rp-body">
      ${rpSectionTitle('🏆','Pódio','os 3 colaboradores com mais locais contados no período')}
      ${irRenderPodio(p.ranking)}
      ${rpSectionTitle('📋','Ranking completo','por locais contados')}
      <div class="rp-panel"><table class="rp-table rp-table-dense">
        <thead><tr><th>#</th><th>Colaborador</th><th>Locais</th><th>Itens</th><th>Peças</th><th>Horas ativas</th><th>Min/contagem</th></tr></thead>
        <tbody>${p.ranking.map((r,i)=>`<tr>
          <td style="font-weight:700;">${irMedalha(i)}</td>
          <td>${irEsc(String(r.usuario).replace(/^MECA_/,''))}</td>
          <td style="font-weight:700;">${irFmtInt(r.locais)}</td>
          <td>${irFmtInt(r.itens)}</td>
          <td>${irFmtInt(r.pecas||0)}</td>
          <td>${irFmtInt(r.horasAtivas)}h</td>
          <td>${irFmtNum(r.tempoMedioMin,1)}</td>
        </tr>`).join('')}</tbody>
      </table></div>
      ${rpSectionTitle('⏰','Locais por colaborador, hora a hora','janela 06h–22h de expediente')}
      <div class="rp-panel">${irBuildProdMatrizRpTable(p)}</div>
      <p class="rp-footer">Gerado automaticamente pelo módulo Inventário.</p>
    </div>
  </div>`;
  irBaixarBoletimImagem(html, `Ranking_Ciclo_${c.numero}_${new Date().toISOString().slice(0,10)}.png`);
}
/* Tabela da matriz colaborador x hora no formato de imagem (rp-table), pro botão
   "Compartilhar produtividade" — mesma matriz de irRenderProdMatriz, mas com o
   markup usado nos exports de imagem (boletim). */
function irBuildProdMatrizRpTable(p){
  if(!p.matrizColaboradorHora.length) return '<p style="padding:16px;color:#6B7280;">Nenhuma contagem no período selecionado.</p>';
  const horaLabel = h => String(h).padStart(2,'0')+'h';
  const totalPorHora = p.horasOrdenadas.map((h,i)=>p.matrizColaboradorHora.reduce((s,r)=>s+r.porHora[i],0));
  return `<table class="rp-table rp-table-dense">
    <thead><tr><th>Colaborador</th>${p.horasOrdenadas.map(h=>`<th>${horaLabel(h)}</th>`).join('')}<th>Locais</th><th>Peças</th></tr></thead>
    <tbody>
      ${p.matrizColaboradorHora.map(r=>`<tr>
        <td>${irEsc(r.usuario.replace(/^MECA_/,''))}</td>
        ${r.porHora.map(v=>`<td>${v>0?irFmtInt(v):'—'}</td>`).join('')}
        <td style="font-weight:700;">${irFmtInt(r.total)}</td>
        <td>${irFmtInt(r.pecas)}</td>
      </tr>`).join('')}
      <tr>
        <td style="font-weight:700;">Total</td>
        ${totalPorHora.map(v=>`<td style="font-weight:700;">${irFmtInt(v)}</td>`).join('')}
        <td style="font-weight:700;">${irFmtInt(p.totalLocais)}</td>
        <td style="font-weight:700;">${irFmtInt(p.totalPecas)}</td>
      </tr>
    </tbody>
  </table>`;
}
/* Gera e baixa uma imagem só com a produtividade da equipe (fora do boletim
   principal) — respeita o mesmo filtro de data/abertura da aba Produtividade. */
function irCompartilharProdutividade(){
  const c = IR.cicloAtivo;
  if(!c){ irShowToast('Sem ciclo ativo.', true); return; }
  const contagens = irProdContagensFiltradas();
  const p = irCalcProdutividade(contagens);
  if(!p.ranking.length){ irShowToast('Sem contagens no período selecionado.', true); return; }
  const agora = new Date().toLocaleString('pt-BR');
  const periodoTxt = (IR.prodFilters.de||IR.prodFilters.ate)
    ? `Período: ${IR.prodFilters.de?irFmtDate(IR.prodFilters.de):'início'} a ${IR.prodFilters.ate?irFmtDate(IR.prodFilters.ate):'hoje'}`
    : 'Ciclo inteiro';
  const html = `<div class="rp-page">
    <div class="rp-hero">
      <div class="rp-hero-top">
        <img src="brand/Logo_LDM_hor_branco.png" alt="Loja do Mecânico" class="rp-hero-logo">
        <div class="rp-hero-status">${irEsc(periodoTxt)}</div>
      </div>
      <div class="rp-hero-badge">Produtividade da Equipe</div>
      <h1>${irEsc(irCicloLabel(c))}</h1>
      <p>Loja do Mecânico · Centro de Distribuição Cajamar</p>
      <div class="rp-hero-meta"><span>Gerado em ${agora}</span></div>
    </div>
    <div class="rp-body">
      <div class="rp-blocks">
        ${rpBlock('orange','👥','Equipe',
          rpTile('🧑‍🔧', irFmtInt(p.ranking.length), 'Colaboradores ativos', '', '') +
          rpTile('📍', irFmtInt(p.totalLocais), 'Locais contados', '', '') +
          rpTile('📦', irFmtInt(p.totalPecas), 'Peças contadas', '', '')
        )}
        ${rpBlock('blue','⚡','Ritmo',
          rpTile('🔢', irFmtInt(p.totalItens), 'Itens contados', '', '') +
          rpTile('⏱️', irFmtNum(p.itensPorHomemHora,1), 'Itens / Homem-Hora', '', '') +
          rpTile('⏱️', irFmtNum(p.pecasPorHomemHora,1), 'Peças / Homem-Hora', '', '')
        )}
      </div>
      ${rpSectionTitle('⏰','Locais por colaborador, hora a hora','janela 06h–22h de expediente')}
      <div class="rp-panel">${irBuildProdMatrizRpTable(p)}</div>
      <p class="rp-footer">Gerado automaticamente pelo módulo Inventário.</p>
    </div>
  </div>`;
  irBaixarBoletimImagem(html, `Produtividade_Ciclo_${c.numero}_${new Date().toISOString().slice(0,10)}.png`);
}

/* ============================================================
   DIVERGÊNCIAS
   ============================================================ */
// Descrição completa só cabe truncada — junta palavras do início até ~42 caracteres
// (o suficiente pra identificar o item na maioria dos casos, sem quebrar a linha) e
// fecha com a última palavra; o texto completo fica no title (tooltip ao passar o
// mouse). Só corta quando realmente precisa — descrições curtas passam inteiras.
function irTruncDesc(nome){
  const s = String(nome||'').trim();
  if(!s) return '—';
  const partes = s.split(/\s+/);
  if(partes.length<=2) return irEsc(s);
  const LIMITE = 42;
  let out = partes[0], i = 1;
  while(i<partes.length-1 && (out+' '+partes[i]).length<=LIMITE){ out += ' '+partes[i]; i++; }
  if(i>=partes.length-1) return irEsc(s);
  return irEsc(out+' … '+partes[partes.length-1]);
}
// Evidência = a prova documental de cada lançamento que formou o saldo do item (Num
// Doc, quem fez, quando, sentido, qtd, valor e a Observação WMS original) — pra
// responder "evidencie essa divergência" sem precisar abrir a QRY410 original.
function irBuildMovEvidenciaTable(movs){
  const row = (m)=>{
    const dh = m.dataHora ? new Date(m.dataHora) : null;
    // getUTC* — mesmo motivo do resto da 410: SheetJS monta a data com componentes
    // UTC, então ler com getters locais desloca a hora em fusos negativos (Brasil).
    const dhLabel = dh ? `${String(dh.getUTCDate()).padStart(2,'0')}/${String(dh.getUTCMonth()+1).padStart(2,'0')}/${dh.getUTCFullYear()} ${String(dh.getUTCHours()).padStart(2,'0')}:${String(dh.getUTCMinutes()).padStart(2,'0')}` : '—';
    return `<tr>
      <td class="mono">${irEsc(m.numDoc||'—')}</td>
      <td>${irEsc(m.usuario||'—')}</td>
      <td class="mono">${dhLabel}</td>
      <td>${irEsc(m.sentido||'—')}</td>
      <td class="mono">${irFmtInt(m.qtd)}</td>
      <td class="mono">${irFmtMoney(m.valor)}</td>
      <td style="font-size:11px;">${irEsc(m.obsWms||'—')}</td>
    </tr>`;
  };
  return `<div class="table-wrap" style="margin:0 0 4px 24px;">
    <table>
      <thead><tr><th>Num Doc</th><th>Usuário</th><th>Data/Hora</th><th>Sentido</th><th>Qtd</th><th>Valor</th><th>Observação WMS</th></tr></thead>
      <tbody>${movs.map(row).join('')}</tbody>
    </table>
  </div>`;
}
function irToggleMovEvidencia(uid, btn){
  const el = document.getElementById(uid);
  if(!el) return;
  const abrindo = el.style.display==='none';
  el.style.display = abrindo ? '' : 'none';
  if(abrindo){
    btn.dataset.labelVer = btn.dataset.labelVer || btn.textContent;
    btn.textContent = 'Ocultar';
  } else {
    btn.textContent = btn.dataset.labelVer || 'Ver';
  }
}
// "Gerar Auditoria" — pega os Top N itens que já estão na tela (mesmo período/
// filtro que o usuário está vendo) e cruza CADA UM com TODOS os locais onde ele
// está divergente no ciclo ativo (não só o "local mais divergente" já mostrado na
// tabela) — um item pode ter mais de um local divergente, e o local pode até se
// repetir entre itens diferentes; a lista final é o que se entrega pro colaborador
// ir auditar fisicamente.
function irGerarAuditoriaNet(){
  const input = document.getElementById('ir-net-audit-n');
  const n = Math.max(1, parseInt(input && input.value, 10) || 10);
  IR.netAuditoriaN = n;
  const itens = (IR._netComCoberturaAtual || []).slice(0, n);
  if(!itens.length){ irShowToast('Sem itens nesse período pra gerar auditoria.', true); return; }
  const linhas = [];
  for(const i of itens){
    const locais = (IR.divergencias||[]).filter(d=>d.item===i.item && d.diferenca!==0)
      .sort((a,b)=>Math.abs(b.vlDivergencia)-Math.abs(a.vlDivergencia));
    if(!locais.length){
      linhas.push({item:i.item, nome:i.nome, saldoValor:i.saldoValor, local:null});
    } else {
      // Um item pode aparecer em mais de um local (e o local pode se repetir entre
      // itens diferentes) — lista TODOS, sem esconder nenhum, pra garantir que o
      // auditor não deixe de conferir uma posição.
      for(const l of locais) linhas.push({item:i.item, nome:i.nome, saldoValor:i.saldoValor, local:l.local, qtdeSistema:l.qtdeSistema, qtdeFisica:l.qtdeFisica, diferenca:l.diferenca, vlDivergencia:l.vlDivergencia});
    }
  }
  IR.netAuditoriaGerada = {geradoEm: new Date().toLocaleString('pt-BR'), mesLabel: IR._netMesLabelAtual, n, itensCount: itens.length, linhas};
  irRenderView();
}
function irRenderAuditoriaNetGerada(){
  const g = IR.netAuditoriaGerada;
  const row = (l)=>`<tr>
    <td class="mono">${irEsc(l.item)}</td>
    <td title="${irEsc(l.nome||'')}">${irTruncDesc(l.nome)}</td>
    <td class="mono" style="color:${l.saldoValor>=0?'var(--blue)':'var(--danger)'};font-weight:700;">${l.saldoValor>=0?'+':''}${irFmtMoney(l.saldoValor)}</td>
    <td class="mono">${l.local ? irEsc(l.local) : '<span class="field-hint">fora do ciclo atual</span>'}</td>
    <td class="mono">${l.qtdeSistema!==undefined?irFmtInt(l.qtdeSistema):'—'}</td>
    <td class="mono">${l.qtdeFisica!==undefined?irFmtInt(l.qtdeFisica):'—'}</td>
    <td class="mono" style="color:${l.diferenca>0?'var(--success)':(l.diferenca<0?'var(--danger)':'var(--ink)')};font-weight:700;">${l.diferenca!==undefined?(l.diferenca>0?'+':'')+irFmtInt(l.diferenca):'—'}</td>
  </tr>`;
  return `<div class="panel" style="background:var(--surface2);margin-bottom:16px;">
    <div style="display:flex;justify-content:space-between;align-items:baseline;flex-wrap:wrap;gap:8px;margin-bottom:4px;">
      <h3 style="margin:0;">Auditoria Direcionada — Top ${g.n} de ${irEsc(g.mesLabel)}</h3>
      <button class="btn btn-secondary" onclick="irBaixarAuditoriaNetImagem()">📥 Baixar / Compartilhar</button>
    </div>
    <p class="field-hint" style="margin-bottom:12px;">Gerado em ${irEsc(g.geradoEm)} · ${g.itensCount} ${g.itensCount===1?'item':'itens'} · ${g.linhas.length} ${g.linhas.length===1?'local a conferir':'locais a conferir'}.</p>
    <div class="table-wrap"><table class="table-dense">
      <thead><tr><th>Item</th><th>Descrição</th><th>Saldo no período</th><th>Local</th><th>Qtde Sistema</th><th>Qtde Física</th><th>Diferença</th></tr></thead>
      <tbody>${g.linhas.map(row).join('')}</tbody>
    </table></div>
  </div>`;
}
async function irBaixarAuditoriaNetImagem(){
  const g = IR.netAuditoriaGerada;
  if(!g) return;
  const c = IR.cicloAtivo;
  const row = (l)=>`<tr>
    <td>${irEsc(l.item)}</td>
    <td>${irEsc(l.nome||'')}</td>
    <td>${l.saldoValor>=0?'+':''}${irFmtMoney(l.saldoValor)}</td>
    <td>${l.local ? irEsc(l.local) : 'fora do ciclo atual'}</td>
    <td>${l.qtdeSistema!==undefined?irFmtInt(l.qtdeSistema):'—'}</td>
    <td>${l.qtdeFisica!==undefined?irFmtInt(l.qtdeFisica):'—'}</td>
    <td>${l.diferenca!==undefined?(l.diferenca>0?'+':'')+irFmtInt(l.diferenca):'—'}</td>
  </tr>`;
  const html = `<div class="rp-page">
    <div class="rp-hero">
      <div class="rp-hero-top">
        <img src="brand/Logo_LDM_hor_branco.png" alt="Loja do Mecânico" class="rp-hero-logo">
      </div>
      <div class="rp-hero-badge">Auditoria Direcionada</div>
      <h1>Top ${g.n} itens de ${irEsc(g.mesLabel)}</h1>
      <p>Loja do Mecânico · Centro de Distribuição Cajamar${c?' · '+irEsc(irCicloLabel(c)):''}</p>
    </div>
    <div class="rp-body">
      <p class="rp-footer" style="margin:0 0 14px;">Gerado em ${irEsc(g.geradoEm)} · ${g.itensCount} itens · ${g.linhas.length} locais a conferir</p>
      <div class="rp-panel"><table class="rp-table">
        <thead><tr><th>Item</th><th>Descrição</th><th>Saldo no período</th><th>Local</th><th>Qtde Sistema</th><th>Qtde Física</th><th>Diferença</th></tr></thead>
        <tbody>${g.linhas.map(row).join('')}</tbody>
      </table></div>
      <p class="rp-footer">Gerado automaticamente pelo módulo Inventário.</p>
    </div>
  </div>`;
  irBaixarBoletimImagem(html, `Auditoria_Direcionada_${new Date().toISOString().slice(0,10)}.png`);
}
async function irIgnorarNet410Item(item, nome){
  await irSaveNet410Ignorado(item, nome);
  IR.net410Ignorados = await irGetNet410IgnoradosAll();
  irShowToast(`"${nome||item}" não vai mais aparecer nessa análise — gerenciar em Configurações.`);
  irRenderView();
}
// Um item entra na análise com qualquer movimento (Observação WMS) batendo com algum
// padrão ignorado (ex.: "SALDO") — não precisa bater com TODOS os movimentos do item,
// já que um único ajuste desse tipo já é motivo suficiente pra não confiar no saldo do
// período todo pra esse item.
function irItemTemPadraoIgnorado(item, padroes){
  if(!padroes.length) return false;
  const movs = item.movimentos||[];
  return movs.some(mv=>{
    const obs = String(mv.obsWms||'').toUpperCase();
    return padroes.some(p=>obs.includes(p.padrao.toUpperCase()));
  });
}
async function irAdicionarNet410Padrao(){
  const input = document.getElementById('ir-net410-padrao-novo');
  const texto = input ? input.value.trim() : '';
  if(!texto){ irShowToast('Informe um trecho da Observação WMS.', true); return; }
  await irSaveNet410PadraoIgnorado(texto);
  IR.net410Padroes = await irGetNet410PadroesIgnoradosAll();
  if(input) input.value = '';
  irShowToast(`Itens com "${texto}" na Observação WMS não vão mais aparecer na análise do Net.`);
  irRenderView();
}
async function irRemoverNet410PadraoUI(id){
  await irRemoverNet410PadraoIgnorado(id);
  IR.net410Padroes = await irGetNet410PadroesIgnoradosAll();
  irShowToast('Padrão removido — itens com esse trecho voltam a aparecer na análise.');
  irRenderView();
}
function irSetDivNetMes(mes){ IR.divNetMesSel = mes; IR.divNetDiaSel = null; irRenderView(); }
function irSetDivNetDia(dia){ IR.divNetDiaSel = dia || null; irRenderView(); }
function irToggleNetItensResto(uid, btn){
  const el = document.getElementById(uid);
  if(!el) return;
  const abrindo = el.style.display==='none';
  el.style.display = abrindo ? '' : 'none';
  btn.textContent = abrindo ? 'Ver menos' : btn.dataset.labelFechado;
}
// Maiores ganhos/perdas separados por valor e por peças — em vez de uma lista só
// misturando os dois sinais ordenada por |saldo| (confuso: um ganho grande e uma
// perda grande apareciam lado a lado sem destaque visual do sinal). Mesmo estilo de
// barra horizontal já usado em "Itens mais Divergentes" do Dashboard, pra manter a
// linguagem visual consistente e a linha sempre de 1 altura só.
function irRenderNetTopLists(comCobertura){
  const VISIVEL = 6;
  const bloco = (titulo, campo, fmt)=>{
    const pos = comCobertura.filter(i=>i[campo]>0).sort((a,b)=>b[campo]-a[campo]);
    const neg = comCobertura.filter(i=>i[campo]<0).sort((a,b)=>a[campo]-b[campo]);
    const maxAbs = Math.max(1, ...pos.map(i=>i[campo]), ...neg.map(i=>Math.abs(i[campo])));
    const row = (i, cls)=>`<div class="bi-hbar-row bi-hbar-row-money">
      <div class="bi-hbar-label" title="${irEsc(i.item)} — ${irEsc(i.nome||'')}"><span class="mono">${irEsc(i.item)}</span> — ${irEsc(i.nome||i.item)}</div>
      <div class="bi-hbar-track"><div class="bi-hbar-fill ${cls}" style="width:${Math.round(Math.abs(i[campo])/maxAbs*100)}%;"></div></div>
      <div class="bi-hbar-val">${i[campo]>0?'+':''}${fmt(i[campo])}</div>
    </div>`;
    const list = (items, cls)=>{
      if(!items.length) return '<p class="field-hint">Nenhum.</p>';
      const visiveis = items.slice(0, VISIVEL).map(i=>row(i,cls)).join('');
      const resto = items.slice(VISIVEL);
      if(!resto.length) return visiveis;
      const uid = 'ir-nettop-'+Math.random().toString(36).slice(2,9);
      return `<button class="btn-link" style="margin:0 0 6px;" onclick="irToggleCollapse('${uid}', this)">Ver mais (+${resto.length})</button>
        ${visiveis}<div id="${uid}" style="display:none;">${resto.map(i=>row(i,cls)).join('')}</div>`;
    };
    return `<div><h4 style="margin:0 0 10px;font-size:13px;">${titulo}</h4>
      <div class="bi-grid-2">
        <div><p class="field-hint" style="margin-bottom:6px;font-weight:700;color:var(--success);">MAIORES GANHOS</p>${list(pos,'pos')}</div>
        <div><p class="field-hint" style="margin-bottom:6px;font-weight:700;color:var(--danger);">MAIORES PERDAS</p>${list(neg,'neg')}</div>
      </div>
    </div>`;
  };
  return `<div class="panel">
    ${bloco('Por Valor (R$)', 'saldoValor', irFmtMoney)}
    <div class="divider" style="height:1px;background:var(--line);margin:18px 0;"></div>
    ${bloco('Por Quantidade (peças)', 'saldoQtd', irFmtInt)}
  </div>`;
}
// "Por que o Net está distorcido?" — a 410 acumula TODOS os ajustes do CD (o
// Inventário Rotativo/AIR é só um dos motivos), então quando o Net do mês está
// estranhamente alto ou baixo, o auditor precisa saber rápido quais itens específicos
// explicam a maior parte do número — não só uma lista de "top itens" arbitrária, mas
// itens suficientes pra cobrir a maior parte do Net, com local e quantidade pra ir
// direto validar fisicamente.
function irRenderNetDistorcaoPanel(){
  if(!IR.net410Anos.length){
    return `<div class="panel"><p class="field-hint">Nenhuma QRY410 processada ainda — importe na aba <a href="#" onclick="irSwitchTab('importacao');return false;">Importação</a> pra usar essa análise.</p></div>`;
  }
  const d = IR.net410Data;
  if(!d) return '';
  const meses = d.porMes||[];
  if(!meses.length) return `<div class="panel"><p class="field-hint">Sem movimentos no ano ${d.ano}.</p></div>`;
  if(!IR.divNetMesSel || !meses.some(m=>m.mes===IR.divNetMesSel)) IR.divNetMesSel = meses[meses.length-1].mes;
  const mSel = meses.find(mm=>mm.mes===IR.divNetMesSel);
  // Dia é opcional — "ver as divergências de ontem" sem esperar o mês fechar. Os
  // dias do seletor são só os que tiveram movimento dentro do mês escolhido.
  const diasDoMes = (d.porDia||[]).filter(dd=>dd.dia.slice(0,7)===IR.divNetMesSel).sort((a,b)=>a.dia.localeCompare(b.dia));
  if(IR.divNetDiaSel && !diasDoMes.some(dd=>dd.dia===IR.divNetDiaSel)) IR.divNetDiaSel = null;
  const m = IR.divNetDiaSel ? diasDoMes.find(dd=>dd.dia===IR.divNetDiaSel) : mSel;
  const mesLabel = IR.divNetDiaSel
    ? new Date(IR.divNetDiaSel+'T00:00:00').toLocaleDateString('pt-BR')
    : IR_MES_NOMES[parseInt(mSel.mes.slice(5,7),10)-1]+'/'+mSel.mes.slice(0,4);
  const pctAIR = m.net!==0 ? Math.abs(m.netAIR/m.net) : 0;

  // Itens ignorados (motivo já conhecido, ex.: troca de identidade já identificada)
  // saem da análise inteira — não só da lista, também da cobertura acumulada e da
  // movimentação bruta, senão eles continuariam pesando nos % mesmo escondidos.
  const ignoradosSet = new Set((IR.net410Ignorados||[]).map(i=>i.item));
  const padroes = IR.net410Padroes||[];

  // Junta os itens positivos e negativos do mês, ordena por |saldo| — são os que
  // mais pesam na distorção do Net, seja puxando pra cima ou pra baixo.
  const todosOrdenados = [...(m.topItensPositivos||[]), ...(m.topItensNegativos||[])]
    .filter(i=>!ignoradosSet.has(i.item) && !irItemTemPadraoIgnorado(i, padroes))
    .sort((a,b)=>Math.abs(b.saldoValor)-Math.abs(a.saldoValor));
  // Cobertura acumulada usa a MOVIMENTAÇÃO BRUTA (soma de |saldo| de todos os itens),
  // não o Net do mês — quando dois itens grandes se cancelam (ex.: +19.452 de um lado,
  // -19.452 do outro, sobrando quase nada de Net), usar o Net pequeno como base faria
  // a % de cada item explodir pra bem além de 100%, o que não significa nada. A soma
  // bruta sempre vai de 0% a 100% de forma sensata.
  const totalMovimentoBruto = todosOrdenados.reduce((s,i)=>s+Math.abs(i.saldoValor), 0);
  let acumulado = 0;
  const comCobertura = todosOrdenados.map(i=>{
    acumulado += Math.abs(i.saldoValor);
    return {...i,
      pctDoNet: m.netAbs>0 ? Math.abs(i.saldoValor)/m.netAbs : 0,
      pctAcumulado: totalMovimentoBruto>0 ? acumulado/totalMovimentoBruto : 0};
  });
  // Cache pro botão "Gerar Auditoria" — evita recalcular tudo de novo só pra pegar
  // os top N itens do período que já está na tela.
  IR._netComCoberturaAtual = comCobertura;
  IR._netMesLabelAtual = mesLabel;
  // Cancelamento forte = a movimentação bruta é bem maior que o Net final, ou seja,
  // ganhos e perdas grandes quase se anulam — vale alertar, porque é o padrão clássico
  // de item com contagem trocada (ex.: duas variantes de cor do mesmo modelo).
  const cancelamentoForte = m.netAbs>0 && totalMovimentoBruto >= m.netAbs*3;
  // Mostra itens até cobrir 90% da movimentação bruta do mês (com pelo menos 5, pra dar
  // contexto mesmo quando 1-2 itens já dominam) — o resto fica atrás de "ver mais",
  // sem sumir, mas sem poluir a leitura principal.
  const COBERTURA_ALVO = 0.90;
  let corte = comCobertura.findIndex(i=>i.pctAcumulado>=COBERTURA_ALVO);
  if(corte===-1) corte = comCobertura.length-1;
  corte = Math.max(corte, Math.min(4, comCobertura.length-1));
  const visiveis = comCobertura.slice(0, corte+1);
  const resto = comCobertura.slice(corte+1);

  // Itens processados com uma versão anterior da 410 (antes de Ganhos/Saldo no
  // Ano/Quantidade existirem) não têm esses campos — sem isso não dá pra mostrar
  // as colunas novas, então avisa em vez de exibir tudo vazio silenciosamente.
  const dadosDesatualizados = comCobertura.some(i=>i.ganhos===undefined || i.saldoAno===undefined);

  // Local mais divergente pro item no ciclo ATIVO (a 410 não tem local/endereço —
  // só a QRY0843 do ciclo em andamento tem isso). Ajuda o auditor a saber pra onde ir
  // fisicamente validar. Pode não achar nada se o item não estiver no ciclo atual.
  const localMaisDivergente = (item)=>{
    const divs = (IR.divergencias||[]).filter(d=>d.item===item && d.diferenca!==0);
    if(!divs.length) return null;
    divs.sort((a,b)=>Math.abs(b.vlDivergencia)-Math.abs(a.vlDivergencia));
    return divs[0];
  };

  const row = (i)=>{
    // Motivo principal = maior |valor| dentre TODOS os motivos do item (AIR incluso),
    // já vem ordenado do worker — substitui as antigas colunas separadas "AIR" e
    // "Outros motivos", que ficavam as duas vazias quando o item não tinha nenhum
    // motivo classificado nos dados (sinal de reprocessamento pendente).
    const motivoTop = (i.porObs||[])[0];
    const ehAIR = motivoTop && motivoTop.id==='AIR';
    const local = localMaisDivergente(i.item);
    const outrosLocais = local ? (IR.divergencias||[]).filter(d=>d.item===i.item && d.diferenca!==0).length - 1 : 0;
    // Compensado no ano = o mês pesa no Net mas ao longo do ano esse item se anula
    // (ou quase) — ganho de um mês/ciclo cobrindo perda de outro. É essa comparação
    // que permite justificar um Net mensal alto sem estar "sujo".
    const compensado = i.saldoAno!==undefined && Math.abs(i.saldoValor)>0 && Math.abs(i.saldoAno) < Math.abs(i.saldoValor)*0.3;
    const uid = 'ir-mov-'+irEsc(i.item)+'-'+Math.random().toString(36).slice(2,7);
    const movs = i.movimentos||[];
    const linhaPrincipal = `<tr>
      <td class="mono">${irEsc(i.item)}</td>
      <td title="${irEsc(i.nome||'')}">${irTruncDesc(i.nome)}</td>
      <td class="mono" style="color:var(--blue);">${i.ganhos?'+'+irFmtMoney(i.ganhos):'—'}</td>
      <td class="mono" style="font-weight:700;color:${i.saldoValor>=0?'var(--blue)':'var(--danger)'};white-space:nowrap;">${i.saldoValor>=0?'+':''}${irFmtMoney(i.saldoValor)} <span class="field-hint">(${i.saldoQtd!==undefined?(i.saldoQtd>0?'+':'')+irFmtInt(i.saldoQtd)+' pçs':'—'})</span></td>
      <td class="mono" style="font-weight:700;color:${i.saldoAno>=0?'var(--ink)':'var(--danger)'};">${i.saldoAno!==undefined?(i.saldoAno>=0?'+':'')+irFmtMoney(i.saldoAno):'—'}${compensado?' <span class="tag tag-muted">compensado</span>':''}</td>
      <td class="mono">${irFmtPct(i.pctDoNet)}</td>
      <td class="mono" style="font-weight:700;">${irFmtPct(i.pctAcumulado)}</td>
      <td style="font-size:11.5px;">${motivoTop ? `<span style="color:${ehAIR?'var(--orange)':'var(--ink)'};font-weight:700;">${irEsc(irLegenda410(motivoTop.id, IR.net410Legenda))}</span><br>${irFmtMoney(motivoTop.valor)}` : '—'}</td>
      <td style="font-size:11.5px;">${local ? `${irEsc(local.local)}<div class="field-hint">dif. ${local.diferenca>0?'+':''}${irFmtInt(local.diferenca)} pçs${outrosLocais>0?' · +'+outrosLocais:''}</div>` : '<span class="field-hint">fora do ciclo atual</span>'}</td>
      <td><span class="tag ${ehAIR?'tag-good':'tag-muted'}">${ehAIR?'Validar no inventário':'Não é do inventário'}</span></td>
      <td>${movs.length ? `<button class="btn-link" onclick="irToggleMovEvidencia('${uid}', this)">Ver ${movs.length}</button>` : '<span class="field-hint">—</span>'}</td>
      <td><button class="btn-link" title="Já sei o motivo — esconder esse item da análise" onclick="irIgnorarNet410Item('${irEsc(i.item)}','${irEsc((i.nome||'').replace(/'/g,"\\'"))}')">Ignorar</button></td>
    </tr>`;
    if(!movs.length) return linhaPrincipal;
    return linhaPrincipal + `<tr id="${uid}" style="display:none;"><td colspan="12" style="padding:0 0 10px;">${irBuildMovEvidenciaTable(movs)}</td></tr>`;
  };

  const periodoCurto = IR.divNetDiaSel ? 'dia' : 'mês';
  const thead = `<thead><tr><th>Item</th><th>Descrição</th><th>Ganhos no ${periodoCurto}</th><th>Saldo no ${periodoCurto}</th><th>Saldo no ano</th><th>% do Net</th><th>% Acum. movimentação</th><th>Motivo principal</th><th>Local mais divergente (ciclo atual)</th><th>Ação sugerida</th><th>Evidência</th><th></th></tr></thead>`;
  let tabela;
  if(!comCobertura.length){
    tabela = `<p class="field-hint">Nenhum item com saldo válido pro Net nesse ${periodoCurto==='dia'?'dia':'mês'}.</p>`;
  } else {
    const uid = 'ir-net-resto-'+Math.random().toString(36).slice(2,9);
    const coberturaVisivel = visiveis.length ? irFmtPct(visiveis[visiveis.length-1].pctAcumulado) : '0%';
    // Botão de "ver mais" ANTES da tabela — pra recolher de novo sem precisar rolar
    // até o fim de uma lista que pode ter centenas de linhas.
    tabela = `<p class="field-hint" style="margin-bottom:8px;">Esses <strong>${visiveis.length}</strong> ${visiveis.length===1?'item explica':'itens explicam'} <strong>${coberturaVisivel}</strong> da movimentação de ${irEsc(mesLabel)} (${irFmtMoney(totalMovimentoBruto)} em ganhos e perdas somados em módulo).</p>
    ${resto.length ? `<button class="btn-link" style="margin-bottom:8px;" data-label-fechado="Ver mais ${resto.length} até 100% da movimentação" onclick="irToggleNetItensResto('${uid}', this)">Ver mais ${resto.length} até 100% da movimentação</button>` : ''}
    <div class="table-wrap"><table class="table-wide table-dense">
      ${thead}
      <tbody>${visiveis.map(row).join('')}</tbody>
      ${resto.length ? `<tbody id="${uid}" style="display:none;">${resto.map(row).join('')}</tbody>` : ''}
    </table></div>`;
  }

  return `<div class="panel">
    <div class="form-actions" style="align-items:flex-end;flex-wrap:wrap;gap:10px;margin-bottom:14px;padding-bottom:14px;border-bottom:1px solid var(--line);">
      <div style="max-width:160px;"><label>Top N itens</label><input type="number" id="ir-net-audit-n" min="1" max="100" value="${IR.netAuditoriaN}"></div>
      <button class="btn btn-primary" onclick="irGerarAuditoriaNet()">🔍 Gerar Auditoria</button>
      <p class="field-hint" style="margin:0 0 8px;max-width:38ch;">Monta a lista dos itens mais divergentes do período com todos os locais onde cada um está divergente no ciclo atual — pra entregar pro colaborador auditar fisicamente.</p>
    </div>
    ${IR.netAuditoriaGerada ? irRenderAuditoriaNetGerada() : ''}
    ${dadosDesatualizados ? `<p class="field-hint" style="color:var(--danger);margin-bottom:12px;">⚠️ Alguns dados desse ano foram processados antes de Ganhos, Saldo no Ano e Quantidade existirem nessa análise — aparecem como "—" abaixo. Reimporte a QRY410 na aba <a href="#" onclick="irSwitchTab('importacao');return false;">Importação</a> pra atualizar.</p>` : ''}
    ${cancelamentoForte ? `<p class="field-hint" style="color:var(--orange);margin-bottom:12px;">⚠️ A movimentação bruta de ${irEsc(mesLabel)} (${irFmtMoney(totalMovimentoBruto)}) é bem maior que o Net final (${irFmtMoney(m.netAbs)}) — sinal de que ganhos e perdas grandes estão se cancelando. Vale checar se não é troca de contagem entre itens parecidos (ex.: mesma peça em cores/variações diferentes).</p>` : ''}
    ${ignoradosSet.size ? `<p class="field-hint" style="margin-bottom:12px;">${ignoradosSet.size} ${ignoradosSet.size===1?'item ignorado não aparece':'itens ignorados não aparecem'} nessa análise (motivo já conhecido) — <a href="#" onclick="irSwitchTab('configuracoes');return false;">gerenciar em Configurações</a>.</p>` : ''}
    ${padroes.length ? `<p class="field-hint" style="margin-bottom:12px;">Itens com "${padroes.map(p=>irEsc(p.padrao)).join('", "')}" na Observação WMS não aparecem nessa análise — <a href="#" onclick="irSwitchTab('configuracoes');return false;">gerenciar em Configurações</a>.</p>` : ''}
    <div class="two-col" style="max-width:620px;margin-bottom:14px;grid-template-columns:1fr 1fr 1fr;">
      <div><label>Ano</label><select onchange="irSetNet410Ano(this.value)">
        ${IR.net410Anos.map(a=>`<option value="${a}" ${a===IR.net410AnoSel?'selected':''}>${a}</option>`).join('')}
      </select></div>
      <div><label>Mês</label><select onchange="irSetDivNetMes(this.value)">
        ${meses.map(mm=>`<option value="${mm.mes}" ${mm.mes===IR.divNetMesSel?'selected':''}>${irEsc(IR_MES_NOMES[parseInt(mm.mes.slice(5,7),10)-1])}</option>`).join('')}
      </select></div>
      <div><label>Dia (opcional)</label><select onchange="irSetDivNetDia(this.value)">
        <option value="">Mês inteiro</option>
        ${diasDoMes.map(dd=>`<option value="${dd.dia}" ${dd.dia===IR.divNetDiaSel?'selected':''}>${new Date(dd.dia+'T00:00:00').toLocaleDateString('pt-BR')}</option>`).join('')}
      </select></div>
    </div>
    <div class="kpi-grid">
      <div class="kpi-card ${m.net>=0?'good':'bad'}"><div class="num mono">${irFmtMoney(m.net)}</div><div class="label">Net de ${irEsc(mesLabel)}</div></div>
      <div class="kpi-card orange"><div class="num mono">${irFmtMoney(m.netAIR)}</div><div class="label">Vindo do Inventário (AIR)</div></div>
      <div class="kpi-card"><div class="num mono">${irFmtMoney(m.netOutros)}</div><div class="label">Vindo de outros motivos</div></div>
      <div class="kpi-card"><div class="num mono">${irFmtPct(pctAIR)}</div><div class="label">% do Net vindo do inventário</div></div>
    </div>
    ${irRenderNetTopLists(comCobertura)}
    ${tabela}
  </div>`;
}
/* ============================================================
   DIVERGÊNCIAS — ofensores do Net

   A tela responde uma coisa só: o Net do período está em X; quais itens
   causaram isso. Uma linha por ITEM.

   Um item só é OFENSOR quando a perda (ou a sobra) sobrevive ao ano. Perder
   R$ 5.000 no mês e ganhar os mesmos R$ 5.000 em outro ciclo do ano deixa o
   ano em zero — houve erro de contagem, mas não houve perda: o item vira
   COMPENSADO e sai da lista.

   Rotina do auditor: abre a tela, lê os ofensores de perda e de ganho, marca,
   gera a auditoria e imprime. A auditoria lista os locais onde o item TEM
   SALDO hoje (QRY0390) — é onde ele vai conferir.
   ============================================================ */
const IR_DIV_CORTE_PADRAO = 1000;   // |Net R$| mínimo para o item ser ofensor
const IR_DIV_CORTE_QTD_PADRAO = 10; // |Net peças| mínimo quando o corte é por quantidade
// Corte vigente e o campo do item ao qual ele se aplica. Trocar a base troca as
// duas coisas de uma vez: o que é ofensor e o que a tabela ordena por padrão.
function irDivBase(){
  return (IR.divBase==='qtd')
    ? {campo:'netQtd', campoAno:'netQtdAno', corte: IR.divCorteQtd==null?IR_DIV_CORTE_QTD_PADRAO:IR.divCorteQtd,
       lbl:'peças', fmt:irFmtInt, passo:1}
    : {campo:'netValor', campoAno:'netValorAno', corte: IR.divCorte==null?IR_DIV_CORTE_PADRAO:IR.divCorte,
       lbl:'R$', fmt:irFmtMoney, passo:100};
}
function irDivSetBase(base){
  IR.divBase = base;
  IR.divOrdem = {col: base==='qtd'?'absQtd':'absValor', dir:'desc'};
  irRenderView();
}
// Chips de sentido: clicar liga/desliga. Nunca deixa a tabela sem nenhum ligado —
// desligar o último volta a ligar todos, senão a tela some sem explicação.
function irDivToggleSentido(s){
  const atual = new Set(IR.divSentidos || ['perda','ganho','compensado']);
  if(atual.has(s)) atual.delete(s); else atual.add(s);
  IR.divSentidos = atual.size ? Array.from(atual) : ['perda','ganho','compensado'];
  irRenderView();
}

function irDivSetEscopo(value){
  IR.divEscopo = value.startsWith('ano:') ? {tipo:'ano', ano:value.slice(4)}
              : value.startsWith('mes:') ? {tipo:'mes', mes:value.slice(4)}
              : value.startsWith('ciclo:') ? {tipo:'ciclo', cicloId:value.slice(6)}
              : value==='ciclos' ? {tipo:'ciclos', cicloIds:(IR.divEscopo.cicloIds && IR.divEscopo.cicloIds.length)
                    ? IR.divEscopo.cicloIds
                    : [IR.divEscopo.cicloId || (IR.cicloAtivo||{}).id].filter(Boolean)}
              : value==='periodo' ? {tipo:'periodo', de:IR.divEscopo.de || '', ate:IR.divEscopo.ate || ''}
              : {tipo:'ciclo'};
  IR.divEscopoDados = null; IR.divSelecionados = new Set(); IR.divAuditoria = null;
  irRenderView(); // o render dispara a carga do novo escopo e desenha quando estiver pronto
}
// Intervalo livre de datas. Vazio de um lado é aberto daquele lado: só "até"
// pega tudo desde o começo, só "de" pega dali em diante.
/* Liga e desliga um ciclo na seleção múltipla. Nunca deixa vazio: desmarcar o
   último volta a marcar o ciclo ativo, senão a tela some sem explicação. */
function irDivToggleCiclo(id){
  const atual = new Set(IR.divEscopo.cicloIds || []);
  if(atual.has(id)) atual.delete(id); else atual.add(id);
  const ids = atual.size ? Array.from(atual) : [(IR.cicloAtivo||{}).id].filter(Boolean);
  IR.divEscopo = {tipo:'ciclos', cicloIds: ids};
  IR.divEscopoDados = null; IR.divSelecionados = new Set(); IR.divAuditoria = null;
  irRenderView();
}
function irDivSetPeriodo(campo, valor){
  const e = IR.divEscopo;
  IR.divEscopo = {tipo:'periodo', de: e.de||'', ate: e.ate||'', [campo]: valor};
  IR.divSelecionados = new Set(); IR.divAuditoria = null;
  IR.divEscopoDados = null;
  irRenderView();
}
function irDivSetCorte(v){
  const n = parseFloat(String(v).replace(/\./g,'').replace(',','.'));
  const val = isNaN(n) ? 0 : Math.max(0, n);
  if(IR.divBase==='qtd') IR.divCorteQtd = val; else IR.divCorte = val;
  irRenderView();
}
function irDivSetBusca(v){ IR.divBusca = String(v||'').trim(); irRenderView(); }
/* Cabeçalho clicável: 1º clique ordena decrescente, 2º inverte. */
function irDivOrdenar(col){
  const o = IR.divOrdem || {col:'absValor', dir:'desc'};
  IR.divOrdem = (o.col===col) ? {col, dir: o.dir==='desc'?'asc':'desc'} : {col, dir:'desc'};
  irRenderView();
}
function irDivAnoDoEscopo(){
  const e = IR.divEscopo;
  if(e.tipo==='ano') return String(e.ano);
  if(e.tipo==='mes') return String(e.mes).slice(0,4);
  if(e.tipo==='periodo' && (e.de || e.ate)) return String(e.de || e.ate).slice(0,4);
  if(e.tipo==='ciclos'){
    const cs = irDivCiclosSelecionados();
    if(cs.length) return String(irCicloAno(cs[0])||'');
  }
  const c = e.cicloId ? IR.ciclos.find(x=>x.id===e.cicloId) : IR.cicloAtivo;
  return String((c||{}).dataAbertura||'').slice(0,4);
}
function irDivCiclosDoAno(ano){
  return IR.ciclos.filter(c=>String(c.dataAbertura||'').slice(0,4)===String(ano));
}
/* Anos que o escopo toca. Um intervalo de datas pode atravessar o ano e uma
   seleção de ciclos também — o cache precisa carregar todos, senão a metade de
   fora some sem aviso. */
function irDivAnosDoEscopo(){
  const e = IR.divEscopo;
  if(e.tipo==='periodo' && (e.de || e.ate))
    return Array.from(new Set([e.de, e.ate].filter(Boolean).map(d=>String(d).slice(0,4)))).sort();
  if(e.tipo==='ciclos')
    return Array.from(new Set(irDivCiclosSelecionados().map(c=>String(irCicloAno(c)||'')).filter(Boolean))).sort();
  const a = irDivAnoDoEscopo();
  return a ? [a] : [];
}
function irDivCiclosSelecionados(){
  const ids = new Set(IR.divEscopo.cicloIds || []);
  return (IR.ciclos||[]).filter(c=>ids.has(c.id));
}
async function irCarregarDivEscopo(){
  const e = IR.divEscopo;
  const anos = irDivAnosDoEscopo();
  const chave = anos.join(',');
  if(chave && (!IR.divAnoCache || IR.divAnoCache.ano!==chave)){
    const ciclos = anos.flatMap(a=>irDivCiclosDoAno(a));
    const listas = await Promise.all(ciclos.map(c=>irGetByCiclo(IR_STORES.divergencias, c.id)));
    IR.divAnoCache = {ano: chave, divs: listas.flat()};
  }
  if(e.tipo==='ciclos'){
    const ids = new Set(e.cicloIds || []);
    IR.divEscopoDados = ((IR.divAnoCache||{}).divs || []).filter(d=>ids.has(d.cicloId));
  }
  else if(e.tipo==='ciclo' && (!e.cicloId || e.cicloId===(IR.cicloAtivo||{}).id)) IR.divEscopoDados = IR.divergencias;
  else if(e.tipo==='ciclo') IR.divEscopoDados = await irGetByCiclo(IR_STORES.divergencias, e.cicloId);
  else IR.divEscopoDados = (IR.divAnoCache||{}).divs || [];
  // A 410 do(s) mesmo(s) ano(s) — é dela que sai o preço congelado. Esperada aqui
  // dentro, e não em paralelo: quem carregava depois fazia a tela desenhar com o
  // preço da 278, e dois segundos mais tarde trocar tudo com o preço da 410.
  const anos410 = Array.from(new Set(anos.concat([String(new Date().getFullYear())])));
  const falta410 = anos410.filter(a=>!(IR.div410Cache||{})[a]);
  if(falta410.length) await irDivCarregar410(falta410);
  // A ficha da 390 entra aqui, e não só na hora de gerar a auditoria: ela é a
  // terceira fonte de preço, então sem ela a lista mostrava R$ 0,00 num item que
  // a auditoria, gerada depois, já valorava — dois números diferentes na mesma tela.
  await irCarregarItemInfo();
}
/* A aba só desenha quando os dois caches estão prontos: as divergências do escopo
   e a QRY410 dos anos que ele toca. Antes ela desenhava na hora com o que tinha em
   memória (só o ciclo ativo, valorado pela 278) e se redesenhava sozinha quando o
   resto chegava — o número piscava e trocava na frente do usuário. */
function irDivEscopoPronto(){
  if(!IR.divAnoCache || IR.divEscopoDados===null || !IR._itemInfo) return false;
  const anos = irDivAnosDoEscopo();
  if(IR.divAnoCache.ano !== anos.join(',')) return false;
  const anos410 = Array.from(new Set(anos.concat([String(new Date().getFullYear())])));
  return anos410.every(a=>!!(IR.div410Cache||{})[a]);
}
function irDivCarregando(){
  return `<div class="panel div-carregando"><span class="div-spinner"></span>Carregando divergências e preços do período...</div>`;
}
/* Dia do fechamento da visita. Ciclos processados antes do campo existir caem no
   fallback pelas contagens do ciclo carregado. */
function irDivDiaDa(d){
  if(d.diaFechamento) return d.diaFechamento;
  return irDivDiaPorLocalLegado().get(d.local) || '';
}
function irDivDiaPorLocalLegado(){
  if(IR._divDiaLegado && IR._divDiaLegadoCiclo===(IR.cicloAtivo||{}).id) return IR._divDiaLegado;
  const fim = new Map();
  for(const c of (IR.contagens||[])){
    if(c.idConferencia<2 || !c.dataSituacao || c.liquidada===false) continue;
    const a = fim.get(c.local);
    if(!a || c.idConferencia>a.rodada) fim.set(c.local, {rodada:c.idConferencia, dia:c.dataSituacao.slice(0,10)});
  }
  const m = new Map();
  for(const [local, v] of fim) m.set(local, v.dia);
  IR._divDiaLegado = m; IR._divDiaLegadoCiclo = (IR.cicloAtivo||{}).id;
  return m;
}
function irDivMesesDisponiveis(){
  const base = (IR.divAnoCache||{}).divs || IR.divergencias || [];
  return Array.from(new Set(base.map(d=>irDivDiaDa(d).slice(0,7)).filter(Boolean))).sort();
}
function irDivDiasDisponiveis(){
  const base = (IR.divAnoCache||{}).divs || IR.divergencias || [];
  return Array.from(new Set(base.map(d=>irDivDiaDa(d)).filter(Boolean))).sort();
}
/* ---------- PREÇO UNITÁRIO DA DIVERGÊNCIA ----------
   A SIGEQ278 é custo MÉDIO: quando o item zera no CD o preço some, e a
   divergência daquele item vira R$ 0 — some justo o que mais interessa. A QRY410
   congela o preço no momento do lançamento, então ela é a fonte boa.

   Preço implícito da 410 = |valor lançado| ÷ |quantidade lançada| no item/mês.
   A cascata, do mais específico pro mais genérico:
     1. preço da 410 no MÊS em que o local fechou;
     2. último preço da 410 no ano antes desse mês;
     3. preço da 278 que veio no processamento;
     4. zero (componente de kit que não valora).
   Cada divergência guarda de onde veio o preço, pra tabela poder mostrar. */
/* Descrição do endereço, com duas fontes. A Base Congelada só tem os locais DESTE
   ciclo; a auditoria, porém, lista todo endereço onde o item tem saldo hoje
   (QRY0390), e boa parte deles não foi congelada — apareciam com um traço, como se
   o local estivesse faltando. A QRY0843 traz a descrição de tudo que foi contado,
   então serve de segunda fonte; o que sobra é rotulado, não deixado em branco. */
function irDescLocalMapa(){
  if(IR._descLocal && IR._descLocalCiclo===(IR.cicloAtivo||{}).id) return IR._descLocal;
  const m = new Map(IR._descLocalTodosCiclos || []);
  for(const c of (IR.contagens||[])) if(c.local && c.descricaoLocal && !m.has(c.local)) m.set(c.local, c.descricaoLocal);
  for(const l of (IR.locais||[])) if(l.idLocal && l.descricao) m.set(l.idLocal, l.descricao);
  IR._descLocal = m; IR._descLocalCiclo = (IR.cicloAtivo||{}).id;
  return m;
}
/* Terceira fonte: a Base Congelada de TODOS os ciclos já importados. Um endereço
   que não entrou no ciclo atual quase sempre entrou em algum anterior, e a
   descrição dele serve igual. Roda uma vez, sob demanda. */
async function irCarregarDescLocaisTodosCiclos(){
  if(IR._descLocalTodosCiclos || IR._descLocalCarregando) return;
  IR._descLocalCarregando = true;
  try{
    const m = new Map();
    for(const c of (IR.ciclos||[])){
      const ls = await irGetByCiclo(IR_STORES.locais, c.id);
      for(const l of ls) if(l.idLocal && l.descricao && !m.has(l.idLocal)) m.set(l.idLocal, l.descricao);
    }
    IR._descLocalTodosCiclos = m;
    IR._descLocal = null; // força remontar o mapa com a fonte nova
  }catch(err){ IR._descLocalTodosCiclos = new Map(); }
  finally{ IR._descLocalCarregando = false; }
}
function irDescLocal(local){ return irDescLocalMapa().get(local) || ''; }
/* EAN e descrição do item, vindos da QRY0390 importada à parte. É a única base com
   código de barras, e como ela não depende de ciclo, a auditoria passa a ter EAN
   mesmo em ciclo processado antes disso existir. */
async function irCarregarItemInfo(){
  if(IR._itemInfo || IR._itemInfoLoading) return;
  IR._itemInfoLoading = true;
  try{
    const linhas = await irGetItemInfoTodos();
    IR._itemInfo = new Map(linhas.map(l=>[l.item, l]));
  }catch(err){ IR._itemInfo = new Map(); }
  finally{ IR._itemInfoLoading = false; }
}
function irItemInfo(item){ return (IR._itemInfo && IR._itemInfo.get(irDivNormItem(item))) || null; }
function irDivNormItem(v){
  const s = String(v ?? '').trim();
  if(s==='') return '';
  const n = Number(s);
  return (Number.isFinite(n) && Number.isInteger(n)) ? String(n) : s;
}
async function irDivCarregar410(anos){
  if(IR._div410Loading) return;
  IR._div410Loading = true;
  try{
    const cache = Object.assign({}, IR.div410Cache||{});
    for(const ano of anos) cache[ano] = (await irGetNet410(Number(ano))) || {vazio:true};
    IR.div410Cache = cache;
  }catch(err){
    IR.div410Cache = Object.assign({}, IR.div410Cache||{}, {erro:String(err)});
  }finally{
    IR._div410Loading = false;
  }
}
// item -> {porMes: Map(mes -> preço), meses: [mes ordenado]}
function irDivPrecos410(){
  const anos = Object.keys(IR.div410Cache||{}).filter(k=>/^\d{4}$/.test(k));
  const chave = anos.sort().join(',');
  if(IR._precos410 && IR._precos410Chave===chave) return IR._precos410;
  const mapa = new Map();
  for(const ano of anos){
    const dados = (IR.div410Cache||{})[ano];
    for(const linha of ((dados||{}).porMes || [])){
      for(const i of (linha.topItensPositivos||[]).concat(linha.topItensNegativos||[])){
        const k = irDivNormItem(i.item);
        const qtd = Math.abs(i.saldoQtd||0);
        if(!k || qtd < 0.005) continue;
        const preco = Math.abs(i.saldoValor||0) / qtd;
        if(!(preco > 0)) continue;
        if(!mapa.has(k)) mapa.set(k, {porMes:new Map(), meses:[]});
        mapa.get(k).porMes.set(linha.mes, preco);
      }
    }
  }
  for(const g of mapa.values()) g.meses = Array.from(g.porMes.keys()).sort();
  IR._precos410 = mapa; IR._precos410Chave = chave;
  return mapa;
}
// Preço a usar numa linha de divergência, com a origem junto.
function irDivPrecoDa(d){
  const g = irDivPrecos410().get(irDivNormItem(d.item));
  if(g){
    const mes = irDivDiaDa(d).slice(0,7);
    if(g.porMes.has(mes)) return {preco: g.porMes.get(mes), origem:'410'};
    // Último preço lançado ANTES do fechamento — o item pode ter zerado depois.
    let anterior = null;
    for(const m of g.meses){ if(m <= mes) anterior = m; else break; }
    if(anterior) return {preco: g.porMes.get(anterior), origem:'410 ant.'};
  }
  if(d.precoUnitario) return {preco: d.precoUnitario, origem:'278'};
  // Terceira fonte: o preço unitário da QRY0390, que é o custo de hoje e existe
  // pra praticamente todo item com saldo. Sem ela, item fora da 410 e sem preço
  // na 278 aparecia divergindo R$ 0,00 — e um item de valor zero era tratado
  // como se não tivesse divergência de dinheiro nenhuma.
  const info = irItemInfo(d.item);
  if(info && info.valorUnitario) return {preco: info.valorUnitario, origem:'390'};
  return {preco: 0, origem: (info && info.valoriza==='N') ? 'não valora' : 'sem preço'};
}
function irDivValorDa(d){
  const {preco, origem} = irDivPrecoDa(d);
  return {valor: d.diferenca * preco, preco, origem};
}

/* Todas as linhas de um item no ANO, valoradas e marcadas se estão dentro ou fora
   do período filtrado. É o que responde "cadê a contrapartida" sem trocar o filtro. */
function irDivLinhasDoAno(item){
  const noPeriodo = new Set(irDivDivsDoEscopo().map(d=>d.id));
  return irDivLinhasValidas((IR.divAnoCache||{}).divs || IR.divergencias)
    .filter(d=>d.item===item)
    .map(d=>{
      const v = irDivValorDa(d);
      return Object.assign({}, d, {vlDivergencia:v.valor, precoUsado:v.preco, precoOrigem:v.origem,
        foraDoPeriodo: !noPeriodo.has(d.id)});
    })
    .sort((a,b)=>String(b.diaFechamento||'').localeCompare(String(a.diaFechamento||''))
                 || Math.abs(b.vlDivergencia)-Math.abs(a.vlDivergencia));
}
function irDivAgruparPorItem(divs){
  const map = new Map();
  for(const d of divs){
    let g = map.get(d.item);
    if(!g){ g = {item:d.item, descricao:d.itemNome, ean:d.ean||'', netQtd:0, netValor:0, absQtd:0, absValor:0, locais:[], origens:new Set()}; map.set(d.item, g); }
    const v = irDivValorDa(d);
    g.netQtd += d.diferenca;
    g.netValor += v.valor;
    // Absoluto: sobra num local e falta em outro são DOIS erros de contagem, não
    // um que cancela o outro — pedido explícito do usuário pra não deixar um item
    // sumir da aba só porque o saldo líquido fechou perto de zero.
    g.absQtd += Math.abs(d.diferenca);
    g.absValor += Math.abs(v.valor);
    g.locais.push(Object.assign({}, d, {vlDivergencia: v.valor, precoUsado: v.preco, precoOrigem: v.origem}));
    g.origens.add(v.origem);
    if(!g.descricao && d.itemNome) g.descricao = d.itemNome;
    if(!g.ean && d.ean) g.ean = d.ean;
  }
  return map;
}
/* Núcleo: Net do escopo + Net do ano, e a classificação em ofensor/compensado. */
/* Motivo que não conta pro Net (ANF de nota fiscal, BAI de insumo, QBR de quebra,
   EPI, INP de pallets) não é divergência de estoque e não pode aparecer na aba. O
   worker já barra na importação, mas a checagem também roda aqui: ciclo processado
   antes dessa regra continua no banco com essas linhas, e reprocessar é decisão do
   usuário. A legenda é a mesma editável em Configurações. */
function irDivMotivoConta(d){
  if(!d.motivo) return true; // divergência antiga, gravada antes do motivo existir
  const m = (IR.net410Legenda||[]).find(x=>x.id===d.motivo);
  return !m || m.considerarNet !== false;
}
// AIR é o ajuste do próprio ciclo rotativo; qualquer outro motivo que conte pro Net
// (ADE, AIC...) é inventário de outro programa, não deste ciclo — por isso as duas
// coisas não podem ficar misturadas na mesma tabela/cartão/auditoria.
function irDivEhAIR(d){
  return irEhMotivoInv(d.motivo);
}
function irDivTipoBate(d){
  const t = IR.divTipo||'inventario';
  if(t==='todos') return true;
  return t==='inventario' ? irDivEhAIR(d) : !irDivEhAIR(d);
}
function irDivSetTipo(tipo){
  if(IR.divTipo===tipo) return;
  IR.divTipo = tipo;
  IR.divSelecionados = null; IR.divAuditoria = null; // seleção/auditoria do outro recorte não faz sentido aqui
  irRenderView();
}
function irDivLinhasValidas(lista){
  return irSoLocaisConcluidos(lista || []).filter(d=>d.diferenca!==0 && irDivMotivoConta(d) && irDivTipoBate(d));
}
// Divergências do período escolhido no filtro do topo. Isolado porque a
// conciliação com a QRY410 precisa exatamente do mesmo recorte.
function irDivDivsDoEscopo(){
  const e = IR.divEscopo;
  let divs = irDivLinhasValidas(IR.divEscopoDados || IR.divergencias);
  if(e.tipo==='mes') divs = divs.filter(d=>irDivDiaDa(d).slice(0,7)===e.mes);
  if(e.tipo==='periodo'){
    if(e.de)  divs = divs.filter(d=>irDivDiaDa(d) >= e.de);
    if(e.ate) divs = divs.filter(d=>irDivDiaDa(d) <= e.ate);
  }
  return divs;
}
function irDivCalcItens(){
  // O corte pode ser em R$ ou em peças — é a base escolhida nos chips que decide
  // qual dos dois define quem é ofensor.
  const base = irDivBase();
  const corte = base.corte;
  const divs = irDivDivsDoEscopo();
  const noEscopo = irDivAgruparPorItem(divs);
  const noAno = irDivAgruparPorItem(irDivLinhasValidas((IR.divAnoCache||{}).divs));
  const busca = (IR.divBusca||'').toLowerCase();
  const itens = Array.from(noEscopo.values()).map(g=>{
    const a = noAno.get(g.item) || {netQtd:g.netQtd, netValor:g.netValor, absQtd:g.absQtd, absValor:g.absValor};
    const noPeriodo = base.campo==='netQtd' ? g.netQtd : g.netValor;
    const noPeriodoAbs = base.campo==='netQtd' ? g.absQtd : g.absValor;
    const noAnoBase = base.campo==='netQtd' ? a.netQtd : a.netValor;
    // Relevância é pelo ABSOLUTO, não pelo saldo líquido: um item que perde 2.688
    // num local e "acha" 2.688 em outro, no MESMO dia, fecha líquido zero e some da
    // tela inteira — mas os dois erros de contagem são reais e precisam aparecer.
    // Pedido explícito do usuário: "se o Net do item zera, ele deve constar, mas
    // posso retirar quando não quiser ver" — por isso continua visível (como
    // compensado), nunca mais invisível.
    const relevante = noPeriodoAbs >= corte;
    /* Compensado = pesou no escopo, mas o ano desmancha. Erro de contagem houve;
       perda não. Não é ofensor.

       A conta é pelo VALOR: item que ganhou 15 mil num ciclo e perdeu 15 mil em
       outro fecha o ano em zero e sai da lista, mesmo que as peças não batam.

       Mas item que não tem preço em fonte nenhuma vale zero SEMPRE, no período e
       no ano — pelo valor ele seria "compensado" por construção, e sumia da
       auditoria mesmo tendo peça divergente de verdade. Quando não há valor em
       lugar nenhum, quem decide é a quantidade do ano. */
    const zero = base.campo==='netQtd' ? 0.5 : 0.005;
    const temBase = Math.abs(noPeriodo) > zero || Math.abs(noAnoBase) > zero;
    const compensado = relevante && (temBase
      ? Math.abs(noAnoBase) < Math.max(corte, zero)
      : Math.abs(a.netQtd) < 0.5);
    return {...g,
      nLocais: g.locais.length,
      netQtdAno: a.netQtd, netValorAno: a.netValor,
      relevante, compensado,
      ofensor: relevante && !compensado,
      sentido: noPeriodo<0 ? 'perda' : 'ganho'
    };
  }).filter(i=>{
    if(!busca) return true;
    return String(i.item).toLowerCase().includes(busca) || String(i.descricao||'').toLowerCase().includes(busca);
  });
  const o = IR.divOrdem || {col:'absValor', dir:'desc'};
  const dir = o.dir==='desc' ? -1 : 1;
  itens.sort((x,y)=>{
    if(o.col==='item') return dir*String(x.item).localeCompare(String(y.item));
    if(o.col==='descricao') return dir*String(x.descricao||'').localeCompare(String(y.descricao||''));
    if(o.col==='situacao') return dir*String(x.ofensor?x.sentido:'compensado').localeCompare(String(y.ofensor?y.sentido:'compensado'));
    // Colunas numéricas ordenam pelo valor COM SINAL: 1º clique traz o maior ganho
    // no topo e a maior perda no fim, 2º clique inverte. Ordenar por módulo
    // embaralhava perda e ganho na mesma ponta.
    return dir*((x[o.col]||0) - (y[o.col]||0));
  });
  const ofensores = itens.filter(i=>i.ofensor);
  const somaBase = arr => arr.reduce((s,i)=>s+(base.campo==='netQtd'?i.netQtd:i.netValor), 0);
  return {
    itens, ofensores, base,
    perdas: ofensores.filter(i=>i.sentido==='perda'),
    ganhos: ofensores.filter(i=>i.sentido==='ganho'),
    perdaBase: somaBase(ofensores.filter(i=>i.sentido==='perda')),
    ganhoBase: somaBase(ofensores.filter(i=>i.sentido==='ganho')),
    perdaQtd: ofensores.filter(i=>i.sentido==='perda').reduce((s,i)=>s+i.netQtd,0),
    ganhoQtd: ofensores.filter(i=>i.sentido==='ganho').reduce((s,i)=>s+i.netQtd,0),
    compensados: itens.filter(i=>i.compensado),
    netValor: Array.from(noEscopo.values()).reduce((s,i)=>s+i.netValor,0),
    netQtd: Array.from(noEscopo.values()).reduce((s,i)=>s+i.netQtd,0),
    totalItens: noEscopo.size,
    // Cada LINHA divergente é um par item x local: o mesmo item divergindo em três
    // endereços são três divergências pro auditor, não uma.
    totalLinhas: divs.length,
    totalLocais: new Set(divs.map(d=>d.local)).size,
    perdaOfensores: ofensores.filter(i=>i.netValor<0).reduce((s,i)=>s+i.netValor,0),
    ganhoOfensores: ofensores.filter(i=>i.netValor>0).reduce((s,i)=>s+i.netValor,0),
    nPerda: ofensores.filter(i=>i.netValor<0).length,
    nGanho: ofensores.filter(i=>i.netValor>0).length,
    corte
  };
}
/* Net do mês corrente, sempre — independe do período escolhido no filtro. É o
   número que o auditor precisa ver ao abrir a tela, mesmo olhando outro recorte. */
function irDivNetMesVigente(){
  const mes = new Date().toISOString().slice(0,7);
  // O Net do mês é o do livro fiscal — mesmo número do gráfico Net Mensal. Sai da
  // QRY410 direto, não da contagem: são bases diferentes e não fecham entre si.
  const dados = (IR.div410Cache||{})[mes.slice(0,4)];
  const linha = ((dados||{}).porMes || []).find(m=>m.mes===mes);
  if(linha){
    const itens = (linha.topItensPositivos||[]).concat(linha.topItensNegativos||[]);
    return {
      mes, fonte:'410',
      valor: linha.net,
      qtd: itens.reduce((s,i)=>s+(i.saldoQtd||0), 0),
      itens: itens.length
    };
  }
  const divs = irDivLinhasValidas((IR.divAnoCache||{}).divs || IR.divergencias)
    .filter(d=>irDivDiaDa(d).slice(0,7)===mes);
  return {
    mes, fonte:'contagem',
    valor: divs.reduce((s,d)=>s+irDivValorDa(d).valor,0),
    qtd: divs.reduce((s,d)=>s+d.diferenca,0),
    itens: new Set(divs.map(d=>d.item)).size
  };
}

/* ---------- ITENS SIMILARES TROCADOS ----------
   Assinatura de troca de contagem: no MESMO local, o item A sobra exatamente o
   que o item B falta, e os dois se parecem. É o que o estoque aponta depois; aqui
   sai no mesmo dia da contagem.

   A semelhança é medida de dois jeitos, e basta um: descrições que compartilham
   boa parte das palavras, ou códigos vizinhos (mesmo prefixo). Item trocado
   costuma ser variante do mesmo produto — cor, voltagem, capacidade. */
function irDivTokens(desc){
  return String(desc||'').toUpperCase()
    .replace(/[^A-Z0-9]+/g,' ').trim().split(' ')
    .filter(t=>t.length>=3);
}
function irDivSemelhanca(a, b){
  const A = new Set(irDivTokens(a)), B = new Set(irDivTokens(b));
  if(!A.size || !B.size) return 0;
  let inter = 0;
  for(const t of A) if(B.has(t)) inter++;
  return inter / (A.size + B.size - inter);   // Jaccard
}
/* Palavras iguais no COMEÇO da descrição. A família do produto vem na frente
   ("COMPRESSOR DE AR ...", "SERRA CIRCULAR ...") e a especificação depois, então
   prefixo separa variante de produto diferente melhor que contagem de palavras:
   "COMPRESSOR DE AR 3HP 15/175L" e "COMPRESSOR DE AR 2HP 10/100L" dividem só 2 de
   6 palavras — Jaccard baixo — mas são claramente o mesmo produto. */
function irDivPrefixoComum(a, b){
  const A = String(a||'').toUpperCase().replace(/[^A-Z0-9]+/g,' ').trim().split(' ').filter(Boolean);
  const B = String(b||'').toUpperCase().replace(/[^A-Z0-9]+/g,' ').trim().split(' ').filter(Boolean);
  let n = 0;
  while(n<A.length && n<B.length && A[n]===B[n]) n++;
  return n;
}
const IR_DIV_PREFIXO_MIN = 2;
function irDivCodigosVizinhos(a, b){
  const x = String(a).replace(/\D/g,''), y = String(b).replace(/\D/g,'');
  if(x.length!==y.length || x.length<4) return false;
  return x.slice(0,-2)===y.slice(0,-2);       // diferem só nos 2 últimos dígitos
}
const IR_DIV_SEMELHANCA_MIN = 0.45;
/* Id Inventário da divergência. Ciclos processados antes do campo existir têm o
   id no formato ciclo|local|inventario|item — dá pra recuperar de lá. */
function irDivInventario(d){
  if(d.inventario) return d.inventario;
  const p = String(d.id||'').split('|');
  return p.length>=4 ? p[2] : '';
}
function irDivSimSetFiltro(k, v){
  if(!IR.divSimFiltro) IR.divSimFiltro = {de:'', ate:''};
  IR.divSimFiltro[k] = v;
  irRenderView();
}
function irDivSimToggleDesc(){ IR.divSimExigeDesc = IR.divSimExigeDesc===false; irRenderView(); }
function irDivSimLimpar(){ IR.divSimFiltro = {de:'', ate:''}; irRenderView(); }
/* Cabeçalho clicável da tabela de similares. Mesma convenção da tabela de
   ofensores: 1º clique ordena decrescente, 2º inverte. */
function irDivSimOrdenar(col){
  const o = IR.divSimOrdem || {col:'dia', dir:'desc'};
  IR.divSimOrdem = (o.col===col) ? {col, dir: o.dir==='desc'?'asc':'desc'} : {col, dir:'desc'};
  irRenderView();
}
// Colunas da tabela de similares. num = ordena por número (e por MÓDULO quando o
// sinal não é o que interessa, como no desequilíbrio: o maior impacto no topo).
const IR_SIM_COLS = [
  {key:'dia',           lbl:'Dia'},
  {key:'local',         lbl:'Local'},
  {key:'inventario',    lbl:'Inventário'},
  {key:'qtd',           lbl:'Qtde',            num:true},
  {key:'itemSobra',     lbl:'Sobrou'},
  {key:'itemFalta',     lbl:'Faltou'},
  {key:'semelhanca',    lbl:'Semelhança',      num:true},
  {key:'desequilibrio', lbl:'Desequilíbrio R$', num:true, abs:true}
];
function irDivSimOrdenarPares(pares){
  const o = IR.divSimOrdem || {col:'dia', dir:'desc'};
  const col = IR_SIM_COLS.find(c=>c.key===o.col) || IR_SIM_COLS[0];
  const dir = o.dir==='desc' ? -1 : 1;
  return pares.slice().sort((x,y)=>{
    const a = x[col.key], b = y[col.key];
    const cmp = col.num
      ? (col.abs ? Math.abs(a||0)-Math.abs(b||0) : (a||0)-(b||0))
      : String(a||'').localeCompare(String(b||''));
    // Desempate estável pelo risco: dentro do mesmo dia, o par mais caro primeiro.
    return dir*cmp || y.risco-x.risco;
  });
}
/* Pares de troca. Dois cuidados que a primeira versão não tinha:

   1. O par é dentro da mesma VISITA (local + Id Inventário). Agrupar só por local
      fazia o mesmo item parear consigo mesmo, quando o local foi inventariado duas
      vezes — sobrando num inventário e faltando no outro.
   2. Semelhança de DESCRIÇÃO é obrigatória. Código vizinho virou só um selo: dois
      códigos seguidos podem ser produtos sem nenhuma relação.

   Este painel ignora o filtro de período do topo — ele tem o próprio de/até,
   porque a pergunta aqui é "o que trocaram ontem", não "o que pesa no ciclo". */
function irDivParesSimilares(){
  const f = IR.divSimFiltro || {de:'', ate:''};
  let divs = irDivLinhasValidas((IR.divAnoCache||{}).divs || IR.divergencias);
  if(f.de)  divs = divs.filter(d=>irDivDiaDa(d) >= f.de);
  if(f.ate) divs = divs.filter(d=>irDivDiaDa(d) <= f.ate);
  const porVisita = new Map();
  for(const d of divs){
    const chave = d.local+'|'+irDivInventario(d);
    if(!porVisita.has(chave)) porVisita.set(chave, []);
    porVisita.get(chave).push(d);
  }
  const pares = [];
  // Diagnóstico do funil. Sem ele, uma tabela vazia não diz se o problema é o
  // filtro de data, a quantidade que não espelha ou a descrição que não bate.
  const diag = {divs:divs.length, visitas:porVisita.size, visitasComOsDois:0,
                qtdEspelhada:0, reprovadosPelaDescricao:0, mesmoCodigo:0, semDia:0};
  for(const d of divs) if(!irDivDiaDa(d)) diag.semDia++;
  const exigeDesc = IR.divSimExigeDesc !== false;
  for(const [chave, lista] of porVisita){
    if(lista.length<2) continue;
    const sobra = lista.filter(d=>d.diferenca>0);
    const falta = lista.filter(d=>d.diferenca<0);
    if(sobra.length && falta.length) diag.visitasComOsDois++;
    const usados = new Set();
    for(const a of sobra){
      for(const b of falta){
        if(usados.has(b.id)) continue;
        if(a.item === b.item){ diag.mesmoCodigo++; continue; }   // mesmo código não é troca
        if(a.diferenca !== -b.diferenca) continue;               // troca é 1 pra 1
        diag.qtdEspelhada++;
        const sem = irDivSemelhanca(a.itemNome, b.itemNome);
        const pref = irDivPrefixoComum(a.itemNome, b.itemNome);
        // Basta um dos dois: mesma família no início da descrição, ou muitas
        // palavras em comum. Código vizinho sozinho não entra — dois códigos
        // seguidos podem ser martelo e luva.
        const pareceu = pref >= IR_DIV_PREFIXO_MIN || sem >= IR_DIV_SEMELHANCA_MIN;
        if(!pareceu){ diag.reprovadosPelaDescricao++; if(exigeDesc) continue; }
        usados.add(b.id);
        const vA = irDivValorDa(a).valor, vB = irDivValorDa(b).valor;
        pares.push({
          idSobra:a.id, idFalta:b.id,
          local: a.local, inventario: irDivInventario(a), dia: irDivDiaDa(a),
          itemSobra:a.item, nomeSobra:a.itemNome, itemFalta:b.item, nomeFalta:b.itemNome,
          qtd: a.diferenca,
          valorSobra: vA, valorFalta: vB,
          desequilibrio: vA + vB,
          risco: Math.max(Math.abs(vA), Math.abs(vB)),
          semelhanca: sem, prefixo: pref, vizinhos: irDivCodigosVizinhos(a.item, b.item)
        });
        break;
      }
    }
  }
  pares.sort((x,y)=>String(y.dia).localeCompare(String(x.dia)) || y.risco-x.risco);
  return {pares, diag};
}

/* Rótulo do período + os ciclos que ele realmente cobre. Filtrar "janeiro" com o
   seletor de ciclo em 3/2026 não olha o ciclo 3: olha o que fechou em janeiro,
   que é outro ciclo. O título tem que dizer isso, senão engana. */
function irDivPeriodoLabel(){
  const base = irDivEscopoLabel();
  if(IR.divEscopo.tipo==='ciclo') return base;
  const ids = new Set(irDivDivsDoEscopo().map(d=>d.cicloId).filter(Boolean));
  if(!ids.size) return base;
  const nomes = IR.ciclos.filter(c=>ids.has(c.id)).map(c=>irCicloLabel(c));
  return nomes.length ? base+' · '+nomes.join(' + ') : base;
}
function irDivEscopoLabel(){
  const e = IR.divEscopo;
  if(e.tipo==='ano') return 'ano '+e.ano;
  if(e.tipo==='mes') return irMesLabel(e.mes);
  if(e.tipo==='ciclos'){
    const cs = irDivCiclosSelecionados();
    return cs.length ? cs.map(c=>irCicloLabel(c)).join(' + ') : 'selecione os ciclos';
  }
  if(e.tipo==='periodo'){
    if(e.de && e.ate) return irFmtDate(e.de)+' a '+irFmtDate(e.ate);
    if(e.de)  return 'de '+irFmtDate(e.de);
    if(e.ate) return 'até '+irFmtDate(e.ate);
    return 'todo o histórico';
  }
  const c = e.cicloId ? IR.ciclos.find(x=>x.id===e.cicloId) : IR.cicloAtivo;
  return c ? irCicloLabel(c) : 'ciclo atual';
}
function irDivToggleItem(item){
  if(!IR.divSelecionados) IR.divSelecionados = new Set();
  if(IR.divSelecionados.has(item)) IR.divSelecionados.delete(item); else IR.divSelecionados.add(item);
  irRenderView();
}
function irDivMarcarTodos(){
  const {ofensores} = irDivCalcItens();
  IR.divSelecionados = new Set(ofensores.map(i=>i.item));
  irRenderView();
}
function irDivLimparSelecao(){ IR.divSelecionados = new Set(); IR.divAuditoria = null; irRenderView(); }
function irDivExpandir(item){
  IR.divExpandido = IR.divExpandido===item ? null : item;
  irRenderView();
}

/* ---------- AUDITORIA — locais com saldo (QRY0390) ---------- */
async function irDivGerarAuditoria(){
  const sel = Array.from(IR.divSelecionados||[]);
  if(!sel.length){ irShowToast('Marque ao menos um item.', true); return; }
  try{
    await irCarregarDescLocaisTodosCiclos();
    await irCarregarItemInfo();
    const {itens} = irDivCalcItens();
    const porItem = new Map(itens.map(i=>[i.item, i]));
    const cicloId = (IR.cicloAtivo||{}).id;
    const linhas = [];
    let semEstoque = 0, semDescricao = 0, ocultosVirtuais = 0;
    for(const item of sel){
      const g = porItem.get(item);
      if(!g) continue;
      const info = irItemInfo(item) || {};
      const ean = g.ean || info.ean || '';
      const descricaoItem = g.descricao || info.descricao || '';
      // Onde o item divergiu no período — é o endereço que o auditor confere
      // primeiro, e ele não é necessariamente um dos que têm saldo hoje.
      const ondeDivergiu = g.locais.filter(d=>d.diferenca!==0);
      // Onde foi a ÚLTIMA divergência dentro do filtro: é o endereço mais fresco,
      // e o primeiro lugar onde o auditor deve olhar.
      const porData = ondeDivergiu.slice().sort((a,b)=>
        String(irDivDiaDa(b)).localeCompare(String(irDivDiaDa(a))));
      // O endereço de correção não é onde a peça estava: procura o último ANTES
      // dele. Se todos forem de correção, aí sim mostra o que tem.
      const ult = porData.find(d=>!irAudEhCorrecao(d.local)) || porData[0];
      const ultimaDiv = ult
        ? ult.local + (irDescLocal(ult.local) ? ' · '+irDescLocal(ult.local) : '') + ' · ' + irFmtDate(irDivDiaDa(ult))
        : '';
      // Estoque atual: primeiro a ficha da QRY0390 avulsa, que é a foto de hoje e
      // já vem com a descrição do endereço; o do ciclo entra só como reserva, pra
      // quem ainda não importou a 390 nova.
      let est = null;
      if(info.locais && info.locais.length) est = {locais: info.locais};
      else { try{ est = cicloId ? await irGetEstoqueItem(cicloId, item) : null; }catch(err){ est = null; } }
      // Sem saldo na QRY0390 o item zerou no CD — não há endereço de estoque pra
      // conferir. Em vez de uma linha vazia, a auditoria manda o auditor pro LOCAL
      // DO AJUSTE: é lá que a peça estava, e é o lugar mais provável de ela ainda
      // estar (caiu atrás, foi pro endereço vizinho, ficou no chão do corredor).
      if(!est || !est.locais || !est.locais.length){
        semEstoque++;
        for(const d of ondeDivergiu){
          linhas.push({item, ean, descricao:descricaoItem, local:d.local, descricaoLocal:irDescLocal(d.local),
            saldo:null, diferenca:g.netQtd, valor:g.netValor, ultimaDiv});
        }
        if(!ondeDivergiu.length){
          linhas.push({item, ean, descricao:descricaoItem, local:'', descricaoLocal:'',
            saldo:null, diferenca:g.netQtd, valor:g.netValor, ultimaDiv});
        }
        continue;
      }
      const posicoes = IR.audIgnorarVirtuais===false ? est.locais
        : est.locais.filter(x=>!irAudEhVirtual(x.local, x.desc));
      if(!posicoes.length && est.locais.length) ocultosVirtuais += est.locais.length;
      for(const s of (posicoes.length ? posicoes : est.locais)){
        // A QRY0390 nova traz a descrição do endereço junto com o saldo — é a
        // fonte mais confiável, porque cobre todo o CD e não só o que foi
        // congelado em algum ciclo.
        const desc = s.desc || irDescLocal(s.local);
        if(!desc) semDescricao++;
        // Endereço sem descrição em nenhuma base fica em branco de propósito: o
        // código do local já basta pro auditor achar, e um rótulo no lugar da
        // descrição só polui a folha impressa.
        linhas.push({item, ean, descricao:descricaoItem, local:s.local,
          descricaoLocal: desc, saldo:s.qtd, diferenca:g.netQtd, valor:g.netValor, ultimaDiv});
      }
    }
    /* Ordem da folha: descrição do endereço. O auditor confere andando pelo CD, e a
       ordem que interessa a ele é a do corredor — BLM 010 005, 010 007, 010 009 —, não
       a ordem em que os itens foram marcados na tela. Endereço sem descrição vai pro
       fim: sem rótulo não dá pra encaixar na rota, e no meio da lista ele só quebra a
       sequência. Dentro da mesma descrição, desempata pelo código do local e pelo item,
       pra folha sair igual toda vez que for gerada. */
    linhas.sort((a,b)=>{
      const da = String(a.descricaoLocal||''), db = String(b.descricaoLocal||'');
      if(!da !== !db) return da ? -1 : 1;
      return da.localeCompare(db, 'pt-BR')
          || String(a.local||'').localeCompare(String(b.local||''), 'pt-BR')
          || String(a.item||'').localeCompare(String(b.item||''), 'pt-BR');
    });
    IR.divAuditoria = {
      geradoEm: new Date().toLocaleString('pt-BR'),
      escopo: irDivEscopoLabel(),
      itens: sel.length, linhas, semEstoque, semDescricao, ocultosVirtuais,
      // Sem ficha da 390 não há EAN nem saldo por endereço — é a causa mais comum
      // de a folha sair capenga, e o aviso evita procurar bug onde não tem.
      semFicha: !(IR._itemInfo && IR._itemInfo.size)
    };
    irRenderView();
    const el = document.querySelector('.aud-panel');
    if(el) el.scrollIntoView({behavior:'smooth', block:'start'});
  }catch(err){
    irShowToast('Falha ao gerar auditoria: '+(err && err.message || err), true);
  }
}
function irDivImprimirAuditoria(){ window.print(); }
function irDivExportarAuditoria(){
  const g = IR.divAuditoria;
  if(!g || !g.linhas.length){ irShowToast('Nada para exportar.', true); return; }
  const data = (document.getElementById('ir-aud-data')||{}).value || '';
  const cols = g.tipo==='similares'
    ? [['dia','Dia'],['local','Local'],['descricaoLocal','Desc. Local'],['inventario','Inv.'],
       ['itemSobra','Sobrou'],['nomeSobra','Descrição (sobrou)'],['itemFalta','Faltou'],
       ['nomeFalta','Descrição (faltou)'],['qtd','Qtde'],['desequilibrio','Desequil.'],
       ['ondeConferir','Onde Conferir']]
    : [['item','Item'],['ean','EAN'],['descricao','Descrição'],['local','Local'],
       ['descricaoLocal','Desc. Local'],['saldo','Qtde'],['diferenca','Qtde Div.'],['valor','Valor Div.'],
       ['ultimaDiv','Últ. Divergência']];
  const cab = cols.map(c=>c[1]).concat(['Contagem','Data']);
  const linhas = g.linhas.map(l=>cols.map(([k])=>l[k]==null?'':l[k]).concat(['', data]));
  // Colunas de dinheiro saem formatadas como moeda na planilha — número cru vira
  // texto ambíguo na mão de quem abre o arquivo.
  const moeda = cab.map(h=>/Valor|Desequil/.test(h));
  irDivBaixarPlanilha(cab, linhas, (g.tipo==='similares'?'auditoria_similares_':'auditoria_')+String(g.escopo).replace(/\W+/g,'_'), moeda);
}
/* Excel de um item: onde ele divergiu, com a descrição do local. */
function irDivExportarItem(item){
  const {itens} = irDivCalcItens();
  const g = itens.find(i=>i.item===item);
  if(!g){ irShowToast('Item fora do recorte atual.', true); return; }
  const cab = ['Item','Descrição','Local','Descrição do Local','Rua','Log','Dia do Fechamento','Motivo',
    'Qtde Sistema','Qtde Física','Diferença','Valor Divergente'];
  const linhas = g.locais.slice().sort((a,b)=>Math.abs(b.vlDivergencia)-Math.abs(a.vlDivergencia)).map(d=>{
    const l = {descricao: irDescLocal(d.local)};
    return [g.item, g.descricao||'', d.local, l.descricao||'', l.x1||'', l.grupoClasse||'',
      irDivDiaDa(d), d.motivo||'', d.qtdeSistema, d.qtdeFisica, d.diferenca, d.vlDivergencia];
  });
  irDivBaixarPlanilha(cab, linhas, 'item_'+String(item).replace(/\W+/g,'_'));
}
/* .xlsx pelo SheetJS que o app já carrega; CSV quando ele não estiver disponível. */
/* Borda fina em volta de TODA célula — cabeçalho e dados. Sem ela a folha da
   auditoria sai como um bloco de texto corrido, e quem está conferindo endereço por
   endereço perde a linha no meio do caminho. Quem escreve o estilo é o
   xlsx-js-style carregado no index.html; a build community do xlsx descarta .s. */
const IR_XLS_BORDA = {style:'thin', color:{rgb:'FF9AA1B4'}};
const IR_XLS_GRADE = {top:IR_XLS_BORDA, bottom:IR_XLS_BORDA, left:IR_XLS_BORDA, right:IR_XLS_BORDA};
// Monta o workbook (cabeçalho congelado, autofiltro, borda, moeda) — compartilhado
// entre o download direto (irDivBaixarPlanilha) e o export que também abre e-mail
// (irDivExportarHojeEEnviar), que precisa dos bytes antes de decidir o que fazer com eles.
function irDivMontarPlanilha(cabecalho, linhas, colsMoeda){
  const ws = XLSX.utils.aoa_to_sheet([cabecalho, ...linhas]);
  ws['!cols'] = cabecalho.map(h=>({wch: /Descrição/.test(h) ? 40 : Math.max(12, h.length+2)}));
  // Cabeçalho congelado: rolando 300 linhas de auditoria, sem isso não dá pra saber
  // mais qual coluna é qual.
  ws['!freeze'] = {xSplit:0, ySplit:1, topLeftCell:'A2', activePane:'bottomLeft', state:'frozen'};
  ws['!autofilter'] = {ref: XLSX.utils.encode_range({s:{r:0,c:0}, e:{r:linhas.length, c:cabecalho.length-1}})};
  for(let c=0;c<cabecalho.length;c++){
    for(let r=0;r<=linhas.length;r++){
      // Célula vazia não existe na planilha e por isso não ganharia borda — a coluna
      // "Contagem", que é justamente onde o auditor escreve à mão, sairia sem grade.
      // Então cria a célula em branco só pra ela receber a moldura.
      const end = XLSX.utils.encode_cell({r, c});
      if(!ws[end]) ws[end] = {t:'s', v:''};
      const cel = ws[end];
      cel.s = r===0
        ? {font:{bold:true, sz:10, color:{rgb:'FFFFFFFF'}}, fill:{fgColor:{rgb:'FF001A72'}},
           alignment:{horizontal:'center', vertical:'center', wrapText:true}, border:IR_XLS_GRADE}
        : {font:{sz:10}, alignment:{vertical:'center'}, border:IR_XLS_GRADE};
      if(r>0 && colsMoeda && colsMoeda[c] && typeof cel.v === 'number'){
        cel.t = 'n'; cel.z = 'R$ #,##0.00;[Red]-R$ #,##0.00';
      }
    }
  }
  // Garante que o range da planilha cobre as células em branco que acabamos de criar.
  ws['!ref'] = XLSX.utils.encode_range({s:{r:0,c:0}, e:{r:linhas.length, c:cabecalho.length-1}});
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Dados');
  return wb;
}
function irDivBaixarPlanilha(cabecalho, linhas, nomeBase, colsMoeda){
  if(typeof XLSX!=='undefined' && XLSX.utils){
    XLSX.writeFile(irDivMontarPlanilha(cabecalho, linhas, colsMoeda), nomeBase+'.xlsx');
    return;
  }
  const esc = v => typeof v==='string' ? '"'+v.replace(/"/g,'""')+'"' : String(v==null?'':v).replace('.', ',');
  const csv = '﻿'+cabecalho.join(';')+'\n'+linhas.map(r=>r.map(esc).join(';')).join('\n');
  const blob = new Blob([csv], {type:'text/csv;charset=utf-8;'});
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = nomeBase+'.csv'; a.click();
  URL.revokeObjectURL(a.href);
}
/* Botão do boletim: planilha das divergências FECHADAS HOJE (diaFechamento = hoje),
   pra anexar no e-mail pros stakeholders sem precisar abrir a aba e filtrar na mão.
   Mesmo padrão de envio do boletim por imagem (irBaixarBoletimImagem): baixa o
   arquivo, tenta compartilhar nativo com o arquivo já anexado e, sem suporte, abre
   um rascunho de e-mail (com os destinatários salvos em Configurações, se houver)
   pedindo pra anexar o que acabou de baixar — mailto não anexa arquivo sozinho. */
async function irDivExportarHojeEEnviar(){
  if(typeof XLSX==='undefined' || !XLSX.utils){ irShowToast('Exportação de planilha indisponível neste navegador.', true); return; }
  await irCarregarDescLocaisTodosCiclos();
  const hoje = new Date().toISOString().slice(0,10);
  const divsHoje = irDivLinhasValidas(IR.divergencias).filter(d=>irDivDiaDa(d)===hoje);
  if(!divsHoje.length){ irShowToast('Nenhuma divergência fechada hoje ('+irFmtDate(hoje)+') no ciclo ativo.', true); return; }
  const linhas = divsHoje.slice()
    .sort((a,b)=>Math.abs(b.vlDivergencia)-Math.abs(a.vlDivergencia))
    .map(d=>[d.item, d.itemNome||'', d.local, irDescLocal(d.local)||'', d.motivo||'',
      d.qtdeSistema, d.qtdeFisica, d.diferenca, d.vlDivergencia]);
  const cab = ['Item','Descrição','Local','Descrição do Local','Motivo','Qtde Sistema','Qtde Física','Diferença','Valor Divergente'];
  const wb = irDivMontarPlanilha(cab, linhas, cab.map(h=>h==='Valor Divergente'));
  const nomeArquivo = 'Divergencias_'+hoje+'.xlsx';
  const bytes = XLSX.write(wb, {type:'array', bookType:'xlsx'});
  const blob = new Blob([bytes], {type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = nomeArquivo;
  document.body.appendChild(a); a.click(); a.remove();
  URL.revokeObjectURL(a.href);

  const assunto = 'Divergências do dia — '+irFmtDate(hoje);
  if(navigator.canShare){
    try{
      const file = new File([blob], nomeArquivo, {type:blob.type});
      if(navigator.canShare({files:[file]})){
        await navigator.share({files:[file], title:assunto, text:assunto});
        irShowToast('✓ Planilha pronta — escolha os destinatários na tela de compartilhamento.');
        return;
      }
    }catch(shareErr){
      if(shareErr && shareErr.name==='AbortError'){ irShowToast('Envio cancelado.'); return; }
    }
  }
  const emailCfg = IR.boletimEmail || {};
  const corpo = `Segue a planilha com as divergências fechadas hoje (${irFmtDate(hoje)}).\n\nAnexe o arquivo "${nomeArquivo}" (baixado agora na pasta de downloads) antes de enviar.`;
  const lista = v => (v||'').split(/[;,]/).map(x=>x.trim()).filter(Boolean).join(',');
  const q = ['subject='+encodeURIComponent(assunto), 'body='+encodeURIComponent(corpo)];
  if(emailCfg.cc) q.push('cc='+encodeURIComponent(lista(emailCfg.cc)));
  window.open('mailto:'+encodeURIComponent(lista(emailCfg.para))+'?'+q.join('&'), '_blank');
  irShowToast('✓ Planilha baixada e e-mail aberto — anexe o arquivo e envie.');
}

/* ---------- RENDER ---------- */
// Alterna a tela inteira (cartões Net, tabela, similares, auditoria) entre só o
// ajuste do ciclo rotativo (AIR) e os demais motivos que contam pro Net. É a
// primeira decisão da tela porque muda o que TODO o resto mostra.
function irRenderDivTipoToggle(){
  const t = IR.divTipo||'inventario';
  return `<div class="panel" style="display:flex;align-items:center;gap:12px;">
    <strong style="font-size:13px;color:var(--ink-muted,#6B7280);">Ver</strong>
    <div class="conc-chips" style="margin:0;">
      <button class="conc-chip ${t==='inventario'?'on':''}" onclick="irDivSetTipo('inventario')">Inventário Rotativo</button>
      <button class="conc-chip ${t==='geral'?'on':''}" onclick="irDivSetTipo('geral')">Geral</button>
      <button class="conc-chip ${t==='todos'?'on':''}" onclick="irDivSetTipo('todos')">Inventário Rotativo e Geral</button>
    </div>
  </div>`;
}
function irRenderDivFiltros(){
  const e = IR.divEscopo;
  const b = irDivBase();
  const meses = irDivMesesDisponiveis();
  const dias = irDivDiasDisponiveis();
  const anos = Array.from(new Set(IR.ciclos.map(c=>String(c.dataAbertura||'').slice(0,4)).filter(Boolean))).sort((a,b)=>b.localeCompare(a));
  const val = e.tipo==='ano' ? 'ano:'+e.ano : e.tipo==='mes' ? 'mes:'+e.mes
            : e.tipo==='ciclos' ? 'ciclos'
            : e.tipo==='periodo' ? 'periodo' : 'ciclo:'+(e.cicloId || (IR.cicloAtivo||{}).id || '');
  return `<div class="panel ofe-filtros">
    <div class="ofe-filtro">
      <label>Período</label>
      <select onchange="irDivSetEscopo(this.value)">
        <optgroup label="Ciclo">${IR.ciclos.map(c=>`<option value="ciclo:${irEsc(c.id)}" ${val==='ciclo:'+c.id?'selected':''}>${irEsc(irCicloLabel(c))}</option>`).join('')}</optgroup>
        <optgroup label="Mês">${meses.map(m=>`<option value="mes:${m}" ${val==='mes:'+m?'selected':''}>${irEsc(irMesLabel(m))}</option>`).join('')}</optgroup>
        <optgroup label="Ano">${anos.map(a=>`<option value="ano:${a}" ${val==='ano:'+a?'selected':''}>${a}</option>`).join('')}</optgroup>
        <optgroup label="Vários"><option value="ciclos" ${val==='ciclos'?'selected':''}>Somar ciclos</option></optgroup>
        <optgroup label="Datas"><option value="periodo" ${val==='periodo'?'selected':''}>Escolher de/até</option></optgroup>
      </select>
    </div>
    ${e.tipo==='ciclos' ? `
      <div class="ofe-filtro"><label>Ciclos</label>
        <div class="conc-chips" style="margin:0;">
          ${IR.ciclos.map(c=>`<button class="conc-chip ${(e.cicloIds||[]).includes(c.id)?'on':''}" onclick="irDivToggleCiclo('${irEsc(c.id)}')">${irEsc(irCicloLabel(c))}</button>`).join('')}
        </div>
      </div>
    ` : ''}
    ${e.tipo==='periodo' ? `
      <div class="ofe-filtro"><label>De</label>
        <input type="date" min="${dias[0]||''}" max="${dias[dias.length-1]||''}" value="${irEsc(e.de||'')}" onchange="irDivSetPeriodo('de', this.value)"></div>
      <div class="ofe-filtro"><label>Até</label>
        <input type="date" min="${dias[0]||''}" max="${dias[dias.length-1]||''}" value="${irEsc(e.ate||'')}" onchange="irDivSetPeriodo('ate', this.value)"></div>
      ${(e.de||e.ate)?`<button class="btn-link" onclick="irDivSetEscopo('periodo');irDivSetPeriodo('de','');irDivSetPeriodo('ate','')">Limpar datas</button>`:''}
    ` : ''}
    <div class="ofe-filtro">
      <label>Analisar por</label>
      <div class="conc-chips" style="margin:0;">
        <button class="conc-chip ${IR.divBase!=='qtd'?'on':''}" onclick="irDivSetBase('valor')">Valor R$</button>
        <button class="conc-chip ${IR.divBase==='qtd'?'on':''}" onclick="irDivSetBase('qtd')">Quantidade</button>
      </div>
    </div>

    <div class="ofe-filtro">
      <label>Corte (${b.lbl})</label>
      <input type="number" min="0" step="${b.passo}" value="${b.corte}" onchange="irDivSetCorte(this.value)">
    </div>
    <div class="ofe-filtro ofe-filtro-busca">
      <label>Item</label>
      <input type="text" placeholder="código ou descrição" value="${irEsc(IR.divBusca||'')}" oninput="irDivSetBusca(this.value)">
    </div>
  </div>`;
}
function irRenderDivResumo(c){
  const cell = (rot, val, cls, sub) => `<div class="ofe-num ${cls||''}">
    <span class="ofe-num-lbl">${irEsc(rot)}</span>
    <strong class="mono">${val}</strong>
    ${sub?`<span class="ofe-num-sub">${irEsc(sub)}</span>`:''}
  </div>`;
  const mv = irDivNetMesVigente();
  const ind = irDivIndevido(c);
  return `<div class="panel ofe-resumo">
    ${cell('Net de '+irMesLabel(mv.mes), (mv.valor>0?'+':'')+irFmtMoney(mv.valor), mv.valor<0?'neg':'pos', irFmtInt(mv.qtd)+' peças · '+(mv.fonte==='410'?'QRY410':'contagem'))}
    ${cell('Ganho indevido', '+'+irFmtMoney(ind.ganho), 'pos', irFmtInt(ind.nGanho)+(ind.nGanho===1?' item':' itens')+' · +'+irFmtInt(ind.ganhoQtd)+' peças')}
    ${cell('Perda indevida', irFmtMoney(ind.perda), 'neg', irFmtInt(ind.nPerda)+(ind.nPerda===1?' item':' itens')+' · '+irFmtInt(ind.perdaQtd)+' peças')}
    ${cell('Divergências no período', irFmtInt(c.totalLinhas), '', irFmtInt(c.totalItens)+' itens · '+irFmtInt(c.totalLocais)+' locais')}
    ${cell('Divergências similares', irFmtInt(ind.nPares), '', irFmtMoney(ind.valorPares)+' em jogo')}
  </div>`;
}
/* Indevido = o que sobrou depois de tirar tudo que se equaliza. Duas equalizações:
   a contrapartida no ano (o item perdeu num ciclo e achou em outro, e o corte já
   tira esses da lista) e a troca entre similares (a peça não sumiu, foi contada no
   código errado). O que resta é ganho ou perda que ninguém explica — é o número
   que vira prejuízo. */
function irDivIndevido(c){
  const pares = irDivParesSimilares().pares;
  const explicado = new Map();
  for(const p of pares){
    explicado.set(p.idSobra, (explicado.get(p.idSobra)||0) + p.valorSobra);
    explicado.set(p.idFalta, (explicado.get(p.idFalta)||0) + p.valorFalta);
  }
  const r = {ganho:0, perda:0, ganhoQtd:0, perdaQtd:0, nGanho:0, nPerda:0,
             nPares:pares.length, valorPares:pares.reduce((s,p)=>s+p.risco,0)};
  for(const i of c.ofensores){
    let troca = 0, trocaQtd = 0;
    for(const d of i.locais) if(explicado.has(d.id)){ troca += explicado.get(d.id); trocaQtd += d.diferenca; }
    const valor = i.netValor - troca;
    const qtd = i.netQtd - trocaQtd;
    if(Math.abs(valor) < 0.005) continue;
    if(valor > 0){ r.ganho += valor; r.ganhoQtd += qtd; r.nGanho++; }
    else { r.perda += valor; r.perdaQtd += qtd; r.nPerda++; }
  }
  return r;
}
const IR_OFE_COLS = [
  {key:'item',        lbl:'Item'},
  {key:'descricao',   lbl:'Descrição'},
  {key:'absValor',    lbl:'Valor R$ ÷ net',   num:true},
  {key:'absQtd',      lbl:'Peças ÷ net',      num:true},
  {key:'netValorAno', lbl:'Net R$ (ano)',     num:true, ano:true},
  {key:'netQtdAno',   lbl:'Net peças (ano)',  num:true, ano:true},
  {key:'nLocais',     lbl:'Locais',           num:true},
  {key:'situacao',    lbl:'Situação'}
];
function irRenderDivTabela(c){
  const sel = IR.divSelecionados || new Set();
  // Chips de sentido, multi-seleção: perda, ganho e compensado entram e saem da
  // lista sem mexer no cálculo — o corte e a base continuam os mesmos.
  const on = new Set(IR.divSentidos || ['perda','ganho','compensado']);
  const lista = c.itens.filter(i=>{
    if(!i.relevante) return false;
    if(i.compensado) return on.has('compensado');
    return on.has(i.sentido);
  });
  const o = IR.divOrdem || {col:'absValor', dir:'desc'};
  const seta = k => o.col===k ? (o.dir==='desc'?' ▾':' ▴') : '';
  // Absoluto é o número grande (é ele que diz o tamanho do erro); o Net do ANO
  // some pequeno do lado só pra comparar — quando os dois batem, o item é um
  // ofensor normal; quando o Net do ano é bem menor que o absoluto, foi aquele
  // Net que escondia o problema até agora (é o caso "compensado"). Sempre o do
  // ano, nunca o do período filtrado: filtrar por mês não pode fazer um item
  // compensado no ano parecer um ofensor novo só porque um mês sozinho pesou.
  const numAbs = (abs, net, fmt) => `<td class="mono">${fmt(abs)}<span class="ofe-net-sub ${net<0?'neg':(net>0?'pos':'')}">net ${net>0?'+':''}${fmt(net)}</span></td>`;
  const linha = i=>{
    const aberto = IR.divExpandido===i.item;
    // Item sem preço nem na 410 nem na 278: componente de kit que não valora.
    // Ele diverge em peça, mas não em dinheiro — e o selo diz isso.
    const semPreco = i.origens && i.origens.size===1 && i.origens.has('zero');
    const tag = semPreco
      ? '<span class="ofe-tag comp">não valora</span>'
      : i.compensado
      ? '<span class="ofe-tag comp">compensado</span>'
      : `<span class="ofe-tag ${i.netValor<0?'perda':'ganho'}">${i.netValor<0?'perda':'ganho'}</span>`;
    let html = `<tr class="${sel.has(i.item)?'sel':''} ${i.compensado?'comp':''}">
      <td><input type="checkbox" ${sel.has(i.item)?'checked':''} onchange="irDivToggleItem('${irEsc(i.item)}')"></td>
      <td class="mono">${irEsc(i.item)}</td>
      <td title="${irEsc(i.descricao||'')}">${irEsc(irResumirDescricao(i.descricao))}</td>
      ${numAbs(i.absValor, i.netValorAno, irFmtMoney)}
      ${numAbs(i.absQtd, i.netQtdAno, irFmtInt)}
      <td class="mono ofe-ano ${i.netValorAno<0?'neg':(i.netValorAno>0?'pos':'')}">${i.netValorAno>0?'+':''}${irFmtMoney(i.netValorAno)}</td>
      <td class="mono ofe-ano ${i.netQtdAno<0?'neg':(i.netQtdAno>0?'pos':'')}">${i.netQtdAno>0?'+':''}${irFmtInt(i.netQtdAno)}</td>
      <td class="mono"><button class="btn-link" onclick="irDivExpandir('${irEsc(i.item)}')">${irFmtInt(i.nLocais)} ${aberto?'▾':'▸'}</button></td>
      <td>${tag}</td>
      <td><button class="btn-link" onclick="irDivExportarItem('${irEsc(i.item)}')">Excel</button></td>
    </tr>`;
    if(aberto){
      // O ANO inteiro, não só o período: a contrapartida quase sempre está num dia
      // fora do filtro, e sem ela não dá pra dizer se a divergência é real.
      const locais = irDivLinhasDoAno(i.item);
      html += `<tr class="ofe-detalhe"><td></td><td colspan="9">
        <table class="ofe-sub"><thead><tr>
          <th>Local</th><th>Descrição do Local</th><th>Dia</th><th>Inv.</th><th>Motivo</th><th>Sistema</th><th>Físico</th><th>Diferença</th><th>Valor</th><th>Preço unit.</th>
        </tr></thead><tbody>${locais.map(d=>{
          const l = {descricao: irDescLocal(d.local)};
          return `<tr class="${d.foraDoPeriodo?'ofe-fora':''}">
            <td class="mono">${irEsc(d.local)}</td>
            <td>${irEsc(l.descricao||'—')}</td>
            <td class="mono">${irFmtDate(irDivDiaDa(d))}</td>
            <td class="mono">${irEsc(d.inventario||'')}</td>
            <td class="mono">${irEsc(d.motivo||'')}</td>
            <td class="mono">${irFmtInt(d.qtdeSistema)}</td>
            <td class="mono">${irFmtInt(d.qtdeFisica)}</td>
            <td class="mono ${d.diferenca<0?'neg':'pos'}">${d.diferenca>0?'+':''}${irFmtInt(d.diferenca)}</td>
            <td class="mono ${d.vlDivergencia<0?'neg':'pos'}">${d.vlDivergencia>0?'+':''}${irFmtMoney(d.vlDivergencia)}</td>
            <td class="mono">${irFmtMoney(d.precoUsado||0)}<span class="sim-desc">${irEsc(d.precoOrigem||'')}</span></td>
          </tr>`;
        }).join('')}</tbody></table>
      </td></tr>`;
    }
    return html;
  };
  const chip = (k, lbl, n, cls) => `<button class="conc-chip ${cls||''} ${on.has(k)?'on':''}" onclick="irDivToggleSentido('${k}')">${irEsc(lbl)} <b>${irFmtInt(n)}</b></button>`;
  return `<div class="panel">
    <div class="ofe-head">
      <h3>Divergências</h3>
      <div class="ofe-acoes">
        ${sel.size?`<button class="btn-link" onclick="irDivLimparSelecao()">Limpar (${sel.size})</button>`:''}
        <button class="btn btn-secondary" onclick="irDivMarcarTodos()">Marcar todos</button>
        <button class="btn btn-secondary" onclick="irDivExportarHojeEEnviar()">📧 Exportar divergências de hoje</button>
        <button class="btn btn-primary" onclick="irDivGerarAuditoria()">Gerar auditoria (${sel.size})</button>
      </div>
    </div>
    <div class="conc-chips">
      ${chip('perda','Perdas', c.perdas.length, 'perda')}
      ${chip('ganho','Ganhos', c.ganhos.length, 'ganho')}
      ${chip('compensado','Compensados', c.compensados.length)}
    </div>
    ${lista.length ? `<div class="table-wrap"><div class="table-scroll" style="max-height:620px;">
      <table class="ofe-table">
        <thead><tr>
          <th></th>
          ${IR_OFE_COLS.map(col=>`<th class="${col.num?'num':''} ${col.ano?'ofe-ano':''}" onclick="irDivOrdenar('${col.key}')">${irEsc(col.lbl)}${seta(col.key)}</th>`).join('')}
          <th></th>
        </tr></thead>
        <tbody>${lista.map(linha).join('')}</tbody>
      </table>
    </div></div>` : `<p class="field-hint">${
      'Nenhum item acima de '+c.base.fmt(c.corte)+' em '+c.base.lbl+' neste período.'}</p>`}
  </div>`;
}
function irRenderDivAuditoria(){
  const g = IR.divAuditoria;
  if(!g) return '';
  const sim = g.tipo==='similares';
  return `<div class="panel aud-panel">
    <div class="ofe-head">
      <h3>${sim?'Auditoria de troca entre similares':'Auditoria de validação'}</h3>
      <div class="ofe-acoes">
        <button class="btn-link" onclick="irDivFecharAuditoria()">Voltar às divergências</button>
        <button class="btn btn-secondary" onclick="irDivExportarAuditoria()">Excel</button>
        <button class="btn btn-primary" onclick="irDivImprimirAuditoria()">Imprimir</button>
      </div>
    </div>
    <div class="aud-cab">
      <div class="ofe-filtro"><label>Data</label><input type="date" id="ir-aud-data" value="${new Date().toISOString().slice(0,10)}"></div>
      <label class="ofe-check"><input type="checkbox" ${IR.audIgnorarVirtuais!==false?'checked':''} onchange="irAudToggleVirtuais()">
        Ocultar ${irEsc(irAudPrefixos('virtual').join(', '))}</label>
      ${g.semFicha ? `<span class="aud-alerta">Sem a QRY0390 importada: a folha sai sem EAN e sem saldo por endereço. Importe o estoque na aba Importação.</span>` : ''}
      <span class="field-hint">${sim
        ? `${irFmtInt(g.itens)} ${g.itens===1?'par':'pares'} · ${irEsc(g.escopo)}`
        : `${irFmtInt(g.itens)} ${g.itens===1?'item':'itens'} · ${irFmtInt(g.linhas.length)} ${g.linhas.length===1?'local':'locais'} · ${irEsc(g.escopo)}${g.semEstoque?` · ${irFmtInt(g.semEstoque)} sem saldo no CD, apontados pro local do ajuste`:''}${g.ocultosVirtuais?` · ${irFmtInt(g.ocultosVirtuais)} só em endereço virtual`:''}`}</span>
    </div>
    <div class="table-wrap"><div class="table-scroll" style="max-height:520px;">
      <table class="aud-table ${sim?'aud-t-sim':'aud-t-item'}">
        ${sim ? `<thead><tr><th>Dia</th><th>Local</th><th>Desc. Local</th><th>Inv.</th>
          <th>Sobrou</th><th>Descrição</th><th>Faltou</th><th>Descrição</th>
          <th class="num">Qtde</th><th class="num">Desequil.</th><th>Onde conferir</th><th>Confere</th></tr></thead>
        <tbody>${g.linhas.map(l=>`<tr>
          <td class="mono">${irFmtDate(l.dia)}</td>
          <td class="mono">${irEsc(l.local)}</td>
          <td>${irEsc(l.descricaoLocal||'')}</td>
          <td class="mono">${irEsc(l.inventario||'')}</td>
          <td class="mono">${irEsc(l.itemSobra)}</td>
          <td class="aud-desc">${irEsc(l.nomeSobra)}</td>
          <td class="mono">${irEsc(l.itemFalta)}</td>
          <td class="aud-desc">${irEsc(l.nomeFalta)}</td>
          <td class="mono">${irFmtInt(l.qtd)}</td>
          <td class="mono ${l.desequilibrio<0?'neg':'pos'}">${Math.abs(l.desequilibrio)<0.005?'':(l.desequilibrio>0?'+':'')+irFmtMoney(l.desequilibrio)}</td>
          <td class="aud-ult">${irEsc(l.ondeConferir||'')}${l.correcao?`<span class="sim-desc">${irEsc(l.correcao)}</span>`:''}</td>
          <td class="aud-vazio"></td>
        </tr>`).join('')}</tbody>` : `<thead><tr><th>Item</th><th>EAN</th><th>Descrição</th><th>Local</th><th>Desc. Local</th>
          <th class="num">Qtde</th><th class="num">Qtde Div.</th><th class="num">Valor Div.</th>
          <th>Últ. divergência</th><th>Contagem</th></tr></thead>
        <tbody>${g.linhas.map(l=>`<tr>
          <td class="mono">${irEsc(l.item)}</td>
          <td class="mono">${irEsc(l.ean||'')}</td>
          <td class="aud-desc">${irEsc(l.descricao||'')}</td>
          <td class="mono">${irEsc(l.local||'')}</td>
          <td>${irEsc(l.descricaoLocal||'')}</td>
          <td class="mono">${l.saldo!=null?irFmtInt(l.saldo):''}</td>
          <td class="mono ${l.diferenca<0?'neg':'pos'}">${l.diferenca>0?'+':''}${irFmtInt(l.diferenca)}</td>
          <td class="mono ${l.valor<0?'neg':'pos'}">${l.valor>0?'+':''}${irFmtMoney(l.valor)}</td>
          <td class="aud-ult">${irEsc(l.ultimaDiv||'')}</td>
          <td class="aud-vazio"></td>
        </tr>`).join('')}</tbody>`}
      </table>
    </div></div>
  </div>`;
}
/* Painel de troca entre similares. Fica abaixo da tabela de ofensores: é outro
   tipo de erro — não é perda, é contagem trocada — e pede outra ação. */
function irRenderDivSimilares(){
  const f = IR.divSimFiltro || {de:'', ate:''};
  const {pares, diag} = irDivParesSimilares();
  const risco = pares.reduce((s,p)=>s+p.risco,0);
  const desiq = pares.reduce((s,p)=>s+Math.abs(p.desequilibrio),0);
  const ontem = new Date(Date.now()-86400000).toISOString().slice(0,10);
  const oSim = IR.divSimOrdem || {col:'dia', dir:'desc'};
  const pl = (n, um, muitos) => n===1 ? um : muitos;
  const setaSim = k => oSim.col===k ? (oSim.dir==='desc'?' ▾':' ▴') : '';
  const filtros = `<div class="sim-filtros">
    <div class="ofe-filtro"><label>De</label><input type="date" value="${irEsc(f.de)}" onchange="irDivSimSetFiltro('de', this.value)"></div>
    <div class="ofe-filtro"><label>Até</label><input type="date" value="${irEsc(f.ate)}" onchange="irDivSimSetFiltro('ate', this.value)"></div>
    <button class="btn btn-secondary" onclick="irDivSimSetFiltro('de','${ontem}');irDivSimSetFiltro('ate','${ontem}')">Ontem</button>
    <label class="ofe-check"><input type="checkbox" ${IR.divSimExigeDesc!==false?'checked':''} onchange="irDivSimToggleDesc()"> Exigir descrição parecida</label>
    ${(f.de||f.ate)?`<button class="btn-link" onclick="irDivSimLimpar()">Limpar</button>`:''}
  </div>`;
  return `<div class="panel">
    <div class="ofe-head">
      <h3>Itens similares trocados</h3>
      <div class="ofe-acoes">
        <span class="field-hint">${irFmtInt(pares.length)} ${pares.length===1?'par':'pares'} · ${irFmtMoney(risco)} em jogo · ${irFmtMoney(desiq)} de desequilíbrio</span>
        <button class="btn btn-secondary" onclick="irDivExportarSimilares()">Excel</button>
        <button class="btn btn-primary" onclick="irDivGerarAuditoriaSimilares()">Gerar auditoria</button>
      </div>
    </div>
    ${filtros}
    ${pares.length ? `<div class="table-wrap"><div class="table-scroll" style="max-height:460px;">
      <table class="sim-table">
        <thead><tr>
          ${IR_SIM_COLS.map(col=>`<th class="${col.num?'num':''}" onclick="irDivSimOrdenar('${col.key}')">${irEsc(col.lbl)}${setaSim(col.key)}</th>`).join('')}
        </tr></thead>
        <tbody>${irDivSimOrdenarPares(pares).map(p=>`<tr>
          <td class="mono">${irFmtDate(p.dia)}</td>
          <td class="mono">${irEsc(p.local)}</td>
          <td class="mono">${irEsc(p.inventario||'—')}</td>
          <td class="mono">${irFmtInt(p.qtd)}</td>
          <td><span class="mono">${irEsc(p.itemSobra)}</span><span class="sim-desc" title="${irEsc(p.nomeSobra||'')}">${irEsc(irResumirDescricao(p.nomeSobra))}</span></td>
          <td><span class="mono">${irEsc(p.itemFalta)}</span><span class="sim-desc" title="${irEsc(p.nomeFalta||'')}">${irEsc(irResumirDescricao(p.nomeFalta))}</span></td>
          <td class="mono">${irFmtPct(p.semelhanca)}<span class="sim-desc">${irFmtInt(p.prefixo)} palavras iguais no início${p.vizinhos?' · código vizinho':''}</span></td>
          <td class="mono ${Math.abs(p.desequilibrio)<0.01?'':(p.desequilibrio<0?'neg':'pos')}">${Math.abs(p.desequilibrio)<0.01?'—':(p.desequilibrio>0?'+':'')+irFmtMoney(p.desequilibrio)}</td>
        </tr>`).join('')}</tbody>
      </table>
    </div></div>` : `<div class="sim-diag">
      <p class="field-hint">Nenhum par com assinatura de troca${(f.de||f.ate)?' no período filtrado':''}. Onde a busca parou:</p>
      <ul class="sim-funil">
        <li><b>${irFmtInt(diag.divs)}</b> ${pl(diag.divs,'divergência','divergências')} no filtro${diag.semDia?` <span class="field-hint">(${irFmtInt(diag.semDia)} sem dia de fechamento — reprocesse o ciclo)</span>`:''}</li>
        <li><b>${irFmtInt(diag.visitas)}</b> ${pl(diag.visitas,'visita','visitas')} (local + inventário)</li>
        <li><b>${irFmtInt(diag.visitasComOsDois)}</b> com sobra <i>e</i> falta na mesma visita</li>
        <li><b>${irFmtInt(diag.qtdEspelhada)}</b> ${pl(diag.qtdEspelhada,'par','pares')} em que um sobra exatamente o que o outro falta</li>
        <li><b>${irFmtInt(diag.reprovadosPelaDescricao)}</b> ${diag.reprovadosPelaDescricao===1?'reprovado':'reprovados'} por descrição diferente</li>
      </ul>
    </div>`}
  </div>`;
}
/* Auditoria da troca: o auditor vai ao endereço e confere os DOIS códigos de uma
   vez. Não usa a QRY0390 — o par já diz onde olhar, e o que interessa é confirmar
   qual etiqueta está em qual peça. */
async function irDivGerarAuditoriaSimilares(){
  const {pares} = irDivParesSimilares();
  if(!pares.length){ irShowToast('Nenhum par de similares no filtro.', true); return; }
  try{
    await irCarregarDescLocaisTodosCiclos();
    await irCarregarItemInfo();
    /* O par sai do endereço onde a contagem bateu, e às vezes esse endereço é de
       correção — não adianta mandar o auditor pra lá. "Onde conferir" traz as
       posições em que os dois códigos têm saldo hoje, que é onde as etiquetas
       podem estar trocadas de verdade. */
    const ondeConferir = p => {
      const pos = [];
      for(const it of [p.itemSobra, p.itemFalta]){
        const info = irItemInfo(it);
        for(const l of ((info && info.locais) || [])){
          if(irAudEhCorrecao(l.local, l.desc)) continue;
          if(IR.audIgnorarVirtuais!==false && irAudEhVirtual(l.local, l.desc)) continue;
          pos.push(l.local + (l.desc ? ' · '+l.desc : ''));
          if(pos.length>=4) break;
        }
      }
      return Array.from(new Set(pos)).join(' | ');
    };
    IR.divAuditoria = {
      tipo:'similares',
      geradoEm: new Date().toLocaleString('pt-BR'),
      escopo: irDivSimEscopoLabel(),
      itens: pares.length,
      linhas: irDivSimOrdenarPares(pares).map(p=>({
        dia:p.dia, local:p.local, descricaoLocal:irDescLocal(p.local), inventario:p.inventario,
        itemSobra:p.itemSobra, nomeSobra:p.nomeSobra||'', itemFalta:p.itemFalta, nomeFalta:p.nomeFalta||'',
        qtd:p.qtd, desequilibrio:p.desequilibrio,
        correcao: irAudEhCorrecao(p.local) ? 'endereço de correção' : '',
        ondeConferir: ondeConferir(p)
      }))
    };
    irRenderView();
    const el = document.querySelector('.aud-panel');
    if(el) el.scrollIntoView({behavior:'smooth', block:'start'});
  }catch(err){
    irShowToast('Falha ao gerar auditoria: '+(err && err.message || err), true);
  }
}
function irDivSimEscopoLabel(){
  const f = IR.divSimFiltro || {};
  if(f.de && f.ate) return irFmtDate(f.de)+' a '+irFmtDate(f.ate);
  if(f.de) return 'de '+irFmtDate(f.de);
  if(f.ate) return 'até '+irFmtDate(f.ate);
  return 'todo o período carregado';
}
function irDivExportarSimilares(){
  const {pares} = irDivParesSimilares();
  if(!pares.length){ irShowToast('Nada para exportar.', true); return; }
  const cab = ['Dia','Local','Inventário','Qtde Trocada','Item que Sobrou','Descrição (sobrou)',
    'Item que Faltou','Descrição (faltou)','Valor Sobra','Valor Falta','Desequilíbrio','Semelhança','Palavras Iguais no Início','Código Vizinho'];
  const linhas = pares.map(p=>[p.dia, p.local, p.inventario, p.qtd, p.itemSobra, p.nomeSobra||'',
    p.itemFalta, p.nomeFalta||'', p.valorSobra, p.valorFalta, p.desequilibrio,
    Math.round(p.semelhanca*100)/100, p.prefixo, p.vizinhos?'SIM':'']);
  const f = IR.divSimFiltro || {};
  const sufixo = (f.de||f.ate) ? (f.de||'inicio')+'_a_'+(f.ate||'hoje') : 'todos';
  irDivBaixarPlanilha(cab, linhas, 'similares_trocados_'+sufixo);
}
/* Endereços que não servem de destino de auditoria.

   CORREÇÃO (AIR, AIN, AEE, REC ...): não é onde a peça está, é onde o ajuste foi
   lançado. Apontar o auditor pra lá é mandá-lo conferir o próprio lançamento.

   VIRTUAL (DS, GAI): endereço de passagem, guarda o que vai entrar e sair. O saldo
   ali é real mas não é conferível como prateleira.

   As duas listas são editáveis e o filtro pode ser desligado inteiro — tem dia em
   que é justamente no transitório que se quer olhar. */
const IR_AUD_PREF_CORRECAO_PADRAO = ['AIR','AIN','AEE','REC','INS','ARI'];
const IR_AUD_PREF_VIRTUAL_PADRAO  = ['DS','GAI'];
function irAudPrefixos(tipo){
  const salvo = IR.audPrefixos && IR.audPrefixos[tipo];
  return salvo || (tipo==='correcao' ? IR_AUD_PREF_CORRECAO_PADRAO : IR_AUD_PREF_VIRTUAL_PADRAO);
}
// Prefixo do endereço = primeira palavra da descrição (AIR LOG 001 00 -> AIR).
// Quando não há descrição, não dá pra classificar e o endereço passa.
function irAudPrefixoDe(local, desc){
  const d = String(desc || irDescLocal(local) || '').trim();
  return d ? d.split(/\s+/)[0].toUpperCase() : '';
}
function irAudEhCorrecao(local, desc){ return irAudPrefixos('correcao').includes(irAudPrefixoDe(local, desc)); }
function irAudEhVirtual(local, desc){ return irAudPrefixos('virtual').includes(irAudPrefixoDe(local, desc)); }
async function irAudToggleVirtuais(){
  IR.audIgnorarVirtuais = IR.audIgnorarVirtuais===false;
  await irSetConfig('auditoria-ignorar-virtuais', IR.audIgnorarVirtuais);
  irShowToast(IR.audIgnorarVirtuais ? 'Endereços virtuais ocultos.' : 'Endereços virtuais visíveis.');
  irRenderView();
}
function irDivFecharAuditoria(){ IR.divAuditoria = null; irRenderView(); }
function irRenderDivergencias(){
  // Visão principal: Central de Divergências (formato da aba Net). A tela antiga
  // (filtros por ciclo, seleção e folha de auditoria) abre pelo botão "Auditoria".
  if(!IR.divModoAuditoria) return irRenderCentralDivergencias();
  return `<div class="cd-voltar"><button type="button" class="btn btn-secondary" onclick="irCdAuditoria(false)">← Central de Divergências</button></div>` + irRenderDivergenciasAuditoria();
}
function irRenderDivergenciasAuditoria(){
  if(!IR.divergencias.length) return irEmptyState('Sem divergências carregadas', 'Processe o ciclo na Importação.', "irSwitchTab('importacao')", 'Ir para Importação');
  if(!irDivEscopoPronto()){
    // Uma carga por vez: o placeholder rerenderiza, e sem a trava ele dispararia
    // uma nova leitura a cada passada.
    if(!IR._divCarregando){
      IR._divCarregando = true;
      irCarregarDivEscopo().finally(()=>{ IR._divCarregando = false; irRenderView(); });
    }
    return irRenderDivTipoToggle() + irRenderDivFiltros() + irDivCarregando();
  }
  // Gerada a auditoria, ela toma a tela: é a folha que o auditor vai imprimir, e
  // deixar as divergências embaixo só fazia rolar página até achar.
  if(IR.divAuditoria) return irRenderDivTipoToggle() + irRenderDivAuditoria();
  const c = irDivCalcItens();
  return `
    ${irRenderDivTipoToggle()}
    ${irRenderDivFiltros()}
    ${irRenderDivResumo(c)}
    ${irRenderDivTabela(c)}
    ${irRenderDivSimilares()}
  `;
}
// Locais pendentes de CONTAGEM no ciclo VIGENTE — cruza a Base Congelada com a
// QRY0843: se existe qualquer linha do local com Situação Local e Situação Inventário
// = Liquidado, o local foi contado (entrou em campo, teve rodada liquidada), mesmo que
// ainda não tenha convergido (rodadas ainda divergindo). "Pendente" aqui é só quem não
// tem NENHUMA linha liquidada — quem ninguém foi contar ainda. Não confundir com
// "concluído" (usado na Acurácia), que exige convergência das rodadas, não só contagem.
// rua (opcional) filtra pela coluna X1 da base congelada, usado pelo botão por
// setor em "Resumo por Setor" — ordenado por DESCRIÇÃO do local, não pelo código.
/* Pendentes de uma linha das tabelas por rua/log: orçados menos contados, da
   PRÓPRIA linha.

   Antes esse número era contado ao vivo, varrendo a base congelada do ciclo em
   memória (IR.locais). Dá no mesmo enquanto ela está carregada — contado é o
   local com rodada física, pendente é o resto —, mas quando ela não está, a
   varredura não acha nada e a coluna inteira exibe zero. Zero é uma resposta
   plausível, então ninguém desconfia: a tabela mostrava "122 orçados, 2
   contados, 0 pendentes" na mesma linha.

   Pela subtração o número nasce das duas colunas ao lado, não pode contradizê-las
   e não depende de nada estar carregado. A varredura continua viva só onde ela é
   de fato necessária: a exportação, que lista endereço por endereço. */
function irRuaNivel(){
  if(IR.ruaNivel) return IR.ruaNivel;
  let n = 2; try{ n = parseInt(localStorage.getItem('ir-rua-nivel'), 10) || 2; }catch(e){}
  return IR.ruaNivel = [1,2,3].includes(n) ? n : 2;
}
function irSetRuaNivel(v){ IR.ruaNivel = parseInt(v, 10) || 2; try{ localStorage.setItem('ir-rua-nivel', String(IR.ruaNivel)); }catch(e){} irRenderView(); }
function irPendentesDaLinha(r){
  return Math.max(0, (r.locaisOrcados||0) - (r.locaisContados||0));
}
function irLocaisPendentesContagem(rua){
  // Usa IR.contagens, não IR.divergencias — local confirmado VAZIO (Liquidado, sem
  // nenhum item) é um local válido e contado, mas não gera nenhuma linha em
  // divergencias (o loop que monta divergencias pula linha sem item). Usar só
  // divergencias marcava esses locais como "pendente" por engano, mesmo já contados.
  // Só rodada FÍSICA (idConferencia >= 2) conta como "local contado". A rodada 1 é o
  // congelamento automático do sistema na abertura do inventário — local que só tem
  // rodada 1 foi aberto e liquidado sem ninguém contar, então continua pendente.
  return irLocaisPendentesPor(irRuaDoLocal, rua);
}
/* Mesma regra de pendente, recortando por qualquer campo da base congelada —
   a rua (X1 + X2) pro Resumo por Setor, 'grupoClasse' pra Acurácia por Log. */
function irLocaisContadosSet(){
  // Memoizado por ciclo: montar esse Set varre TODAS as contagens do ciclo (milhões
  // de linhas na base real) e ele era remontado uma vez por rua e por log, a cada
  // render do Dashboard.
  const cicloId = (IR.cicloAtivo||{}).id;
  if(IR._contadosSet && IR._contadosSetCiclo===cicloId && IR._contadosSetN===(IR.contagens||[]).length) return IR._contadosSet;
  /* Só contagem liquidada e de ajuste AIR fecha local. Liquidada porque contagem em
     aberto ainda pode virar cancelada; AIR porque o indicador de contados/pendentes
     é do ciclo rotativo — local visitado só por uma auditoria (ADE) continua
     pendente pro ciclo, e sem esse recorte a lista de pendentes contradizia a
     coluna da tabela, que já sai do recorte AIR. */
  IR._contadosSet = new Set((IR.contagens||[])
    .filter(c=>c.idConferencia>=2 && c.liquidada!==false && irEhMotivoInv(c.motivo))
    .map(c=>c.local));
  IR._contadosSetCiclo = cicloId;
  IR._contadosSetN = (IR.contagens||[]).length;
  return IR._contadosSet;
}
function irLocaisPendentesPor(campo, valor){
  const contadosSet = irLocaisContadosSet();
  // campo pode ser coluna ou função: a rua é X1 + X2, não uma coluna só.
  const valorDe = typeof campo === 'function' ? campo : (l => l[campo]);
  let base = (IR.locais||[]).filter(l=>!contadosSet.has(l.idLocal));
  if(valor) base = base.filter(l=>valorDe(l)===valor);
  return base.sort((a,b)=>String(a.descricao||'').localeCompare(String(b.descricao||''), undefined, {numeric:true}));
}
/* Seleção por linha no Resumo por Setor: quem cobra a contagem cobra rua por rua,
   e baixar o CD inteiro pra filtrar no Excel depois é trabalho jogado fora. */
function irPendRuasMarcadas(){
  return Array.from(document.querySelectorAll('.pend-chk:checked')).map(c=>c.value);
}
function irPendAtualizarBotao(){
  const btn = document.getElementById('irPendBtn');
  if(!btn) return;
  const n = Array.from(document.querySelectorAll('.pend-chk:checked'))
    .reduce((s,c)=>s + (parseInt(c.dataset.pend,10)||0), 0);
  const todas = document.querySelectorAll('.pend-chk').length;
  const marcadas = document.querySelectorAll('.pend-chk:checked').length;
  btn.textContent = '📤 Baixar locais pendentes ('+irFmtInt(n)+')'
    + (marcadas && marcadas<todas ? ' · '+marcadas+' de '+todas+' ruas' : '');
  btn.disabled = n === 0;
}
/* A escolha fica guardada fora da tela: a tabela é redesenhada quando chegam
   dados novos, e antes disso cada redesenho voltava todas as ruas para marcadas. */
IR.pendDesmarcadas = IR.pendDesmarcadas || new Set();
function irPendMarcar(el){
  if(el.checked) IR.pendDesmarcadas.delete(el.value); else IR.pendDesmarcadas.add(el.value);
  const cab = document.querySelector('thead .pend-col input');
  if(cab) cab.checked = !document.querySelector('.pend-chk:not(:checked)');
  irPendAtualizarBotao();
}
function irPendMarcarTodas(marcar){
  document.querySelectorAll('.pend-chk').forEach(c=>{ c.checked = !!marcar; if(marcar) IR.pendDesmarcadas.delete(c.value); else IR.pendDesmarcadas.add(c.value); });
  const cab = document.querySelector('thead .pend-col input');
  if(cab) cab.checked = !!marcar;
  irPendAtualizarBotao();
}
/* ============================================================
   EXPORTAR TUDO — todo ciclo gravado + bases independentes de ciclo,
   uma aba por tabela, num .xlsx só (aba Configurações).
   ============================================================ */
// Achata qualquer linha pra virar coluna de planilha: campo primitivo vai
// direto, array/objeto (ex.: locais, movimentos, porObs) vira uma coluna de
// texto (JSON) — garante que NENHUMA estrutura aninhada quebra a exportação,
// só fica menos legível naquela coluna específica.
// Excel não aceita célula com mais de 32.767 caracteres — e a biblioteca, em vez
// de cortar, ABORTA o arquivo inteiro ("Text length must not exceed 32767").
// Uma lista aninhada grande virando JSON numa célula só bastava pra exportação
// não sair. Corta com aviso no fim, em vez de perder o arquivo todo.
const IR_XLS_MAX_TEXTO = 32000;
function irTextoCelulaExport(s){
  return s.length > IR_XLS_MAX_TEXTO ? s.slice(0, IR_XLS_MAX_TEXTO)+' …(truncado: '+s.length+' caracteres)' : s;
}
function irValorCelulaExport(v){
  if(v===null || v===undefined || typeof v==='number' || typeof v==='boolean') return v;
  if(typeof v==='string') return irTextoCelulaExport(v);
  if(v instanceof Date) return v.toISOString();
  return irTextoCelulaExport(JSON.stringify(v));
}
function irAchatarLinhaExport(obj){
  const out = {};
  for(const k in obj) out[k] = irValorCelulaExport(obj[k]);
  return out;
}
// Uma aba por tabela. Cabeçalho = união de TODAS as chaves vistas em TODAS as
// linhas (não só a primeira) — schemas de ciclos antigos e novos divergem (o
// app ganhou campo novo várias vezes nesta planilha), então confiar só na
// primeira linha deixaria colunas de fora quando o dado existisse só mais
// adiante na lista. Sem estilo de célula: só cabeçalho congelado e largura
// de coluna, que são O(colunas), não O(linhas × colunas).
// Aba montada em modo "dense" (lista de linhas): no modo padrão o SheetJS
// guarda cada célula como propriedade de um objeto só ("A1", "B1"...), e aba
// com milhões de células estourava o limite do navegador ("RangeError: Too
// many properties to enumerate") — foi o erro da Contagens.
function irAdicionarAbaExport(wb, nomeAba, linhas){
  const nome = String(nomeAba).replace(/[\\\/\?\*\[\]:]/g,'').slice(0,31) || 'Dados';
  if(!linhas || !linhas.length){
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['(sem dados)']], {dense:true}), nome);
    return;
  }
  const colunas = new Set();
  for(const l of linhas) for(const k in l) colunas.add(k);
  const cabecalho = Array.from(colunas);
  // Quebra em várias abas ("Contagens", "Contagens (2)"...) por dois tetos:
  // o Excel corta acima de 1.048.576 linhas, e o SheetJS monta o XML de cada
  // aba como um texto só — passando de ~512 MB o navegador aborta ("Invalid
  // string length"). O tamanho da linha é estimado por amostra, mirando
  // ~150 MB de XML por aba.
  const amostra = linhas.slice(0, 500);
  let chars = 0;
  for(const l of amostra) for(const h of cabecalho){
    const v = l[h];
    chars += 40 + (v==null ? 0 : Math.min(IR_XLS_MAX_TEXTO, typeof v==='object' ? 200 : String(v).length*1.2));
  }
  const POR_ABA = Math.max(1000, Math.min(1000000, Math.floor(150e6 / Math.max(1, chars/amostra.length))));
  for(let i=0, parte=1; i<linhas.length; i+=POR_ABA, parte++){
    const aoa = [cabecalho];
    const fim = Math.min(linhas.length, i+POR_ABA);
    for(let r=i; r<fim; r++){
      const l = linhas[r];
      aoa.push(cabecalho.map(h=>irValorCelulaExport(l[h])));
    }
    const ws = XLSX.utils.aoa_to_sheet(aoa, {dense:true});
    ws['!cols'] = cabecalho.map(h=>({wch: Math.min(40, Math.max(10, h.length+2))}));
    ws['!freeze'] = {xSplit:0, ySplit:1, topLeftCell:'A2', activePane:'bottomLeft', state:'frozen'};
    const sufixo = parte>1 ? ' ('+parte+')' : '';
    XLSX.utils.book_append_sheet(wb, ws, nome.slice(0, 31-sufixo.length)+sufixo);
  }
}
// Status da exportação na própria tela (o toast some em 2,6s — erro ou
// andamento sumiam antes de o usuário ver).
function irExportStatus(msg, erro){
  IR.exportStatus = {msg, erro:!!erro};
  const el = document.getElementById('ir-export-status');
  if(el){ el.textContent = msg; el.className = 'field-hint'+(erro?' export-erro':''); }
}
const irEsperar = ms => new Promise(r=>setTimeout(r, ms));
/* A base inteira num .xlsx só passava de ~900 MB (SheetJS grava sem
   compressão por padrão) e levava minutos: no PC a aba ficava sem memória e
   o download nunca saía. Agora sai em vários arquivos menores, comprimidos,
   cada um liberado da memória antes de montar o próximo:
   1) documentação + indicadores, 2) um por ciclo, 3) um por ano da NET410,
   4) bases independentes de ciclo. */
async function irGravarArquivoExport(wb, nomeArquivo, n, total){
  irExportStatus('Gravando arquivo '+n+' de '+total+': '+nomeArquivo+'...');
  await irEsperar(30); // deixa a tela atualizar antes do trabalho pesado
  XLSX.writeFile(wb, nomeArquivo, {compression:true});
  await irEsperar(600); // o navegador descarta download disparado em rajada
}
async function irExportarTudoXlsx(){
  if(IR._exportandoTudo) return;
  if(typeof XLSX==='undefined' || !XLSX.utils){
    irExportStatus('A biblioteca de planilha não carregou (sem acesso ao cdn.jsdelivr.net?) — recarregue a página.', true);
    irShowToast('Biblioteca de planilha não carregou — recarregue a página.', true); return;
  }
  IR._exportandoTudo = true;
  IR.exportStatus = {msg:'Lendo a base...', erro:false};
  irRenderView();
  try{
    const hoje = new Date().toISOString().slice(0,10);
    const prefixo = 'inventario_rotativo_'+hoje+'_';
    const ciclos = (IR.ciclos && IR.ciclos.length) ? IR.ciclos : await irGetAllCiclos();
    const anosNet = await irGetAllNet410Anos();
    const total = 2 + ciclos.length + anosNet.length;
    let n = 0;

    // 1) Documentação (regras/lógicas e catálogo — a referência de COMO cada
    //    número é calculado) + indicadores de todos os ciclos.
    irExportStatus('Montando documentação e indicadores...');
    let wb = XLSX.utils.book_new();
    irAdicionarAbaExport(wb, 'Regras e Logicas',
      IR_REGRAS_CATALOGO.map(r=>({Categoria:r.categoria, Regra:r.regra, Detalhe:r.detalhe, Fonte:r.fonte})));
    const indAtivo = IR.indicadores;
    irAdicionarAbaExport(wb, 'Indicadores (catalogo)',
      irIndicadoresCatalogo(indAtivo || {}).map(([nome,valor,formula])=>({
        Indicador:nome, ['Valor (ciclo ativo)']: indAtivo ? valor : '—', Formula:formula})));
    irAdicionarAbaExport(wb, 'Gestao de Inventario',
      ((await irGetConfig(IR_CFG_EXCLUSOES)) || []).flatMap(e=>{
        const d = irDetalheExclusao(e);
        // Uma linha por usuário, igual à tela.
        return (d.usuarios.length ? d.usuarios : [null]).map(u=>({['Nº Inventário']:e.inventario, Local:e.local, ['Endereço']:irDescLocal(e.local)||'',
          ['Usuário']:u?irProdNome(u.usuario):'', Rodada:u?u.rodadas.map(r=>r+'ª').join(', ')+(u.final?' · final':''):'',
          ['Peças div. desconsideradas (ciclo ativo)']:d.aplicada?d.pecas:'', ['Valor div. desconsiderado (ciclo ativo)']:d.aplicada?d.valor:'',
          ['Situação (ciclo ativo)']:d.situacao.txt, Justificativa:e.justificativa, ['Cadastrado em']:e.criadoEm||''}));
      }));
    irAdicionarAbaExport(wb, 'Ciclos', ciclos.map(irAchatarLinhaExport));
    const resumoIndicadores=[], porRua=[], porSetor=[], porLog=[];
    for(const c of ciclos){
      const ind = await irGetIndicadores(c.id);
      if(!ind) continue;
      const label = irCicloLabel(c);
      // Campos em lista viram abas próprias; os números soltos (acurácias,
      // totais etc.) viram uma linha só na aba de resumo.
      const {porRua:pr, porSetor:ps, porLog:pl, porDia, porDiaRua, divergentesPorDia, porMes,
        rankingProdutividade, contadosPorDia, topItensPositivos, topItensNegativos, ...resumo} = ind;
      resumoIndicadores.push({Ciclo:label, ...resumo});
      for(const r of (pr||[])) porRua.push({Ciclo:label, ...r});
      for(const r of (ps||[])) porSetor.push({Ciclo:label, ...r});
      for(const r of (pl||[])) porLog.push({Ciclo:label, ...r});
    }
    irAdicionarAbaExport(wb, 'Indicadores - Resumo', resumoIndicadores);
    irAdicionarAbaExport(wb, 'Indicadores - Por Rua', porRua);
    irAdicionarAbaExport(wb, 'Indicadores - Por Setor', porSetor);
    irAdicionarAbaExport(wb, 'Indicadores - Por Log', porLog);
    await irGravarArquivoExport(wb, prefixo+'1_documentacao_indicadores.xlsx', ++n, total);

    // 2) Um arquivo por ciclo: base congelada, contagens e divergências.
    for(const c of ciclos){
      const label = irCicloLabel(c);
      irExportStatus('Montando ciclo '+label+'...');
      const [locais, contagens, divergencias] = await Promise.all([
        irGetByCiclo(IR_STORES.locais, c.id),
        irGetByCiclo(IR_STORES.contagens, c.id),
        irGetByCiclo(IR_STORES.divergencias, c.id)
      ]);
      wb = XLSX.utils.book_new();
      irAdicionarAbaExport(wb, 'Base Congelada', locais.map(l=>({Ciclo:label, ...l})));
      irAdicionarAbaExport(wb, 'Contagens', contagens.map(l=>({Ciclo:label, ...l})));
      irAdicionarAbaExport(wb, 'Divergencias', divergencias.map(l=>({Ciclo:label, ...l})));
      const nomeCiclo = String(label).normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^A-Za-z0-9]+/g,'_').replace(/^_|_$/g,'');
      await irGravarArquivoExport(wb, prefixo+'2_ciclo_'+(nomeCiclo||c.id)+'.xlsx', ++n, total);
    }

    // 3) NET410 (Perdas e Ganhos no CD) — um arquivo por ano.
    const legendaNet = (await irGetNet410LegendaAll()||[]).map(irAchatarLinhaExport);
    for(const ano of anosNet){
      irExportStatus('Montando NET410 '+ano+'...');
      const d = await irGetNet410(ano);
      wb = XLSX.utils.book_new();
      const netResumoAnos=[], netPorMes=[], netPorObsMes=[], netPorDeptoMes=[], netItensMes=[], netMovimentos=[], netDetalhe=[];
      if(d){
        const {porMes, porDia, porObs, porDepto, topItensPositivos, topItensNegativos, linhasLogica, ...resumo} = d;
        netResumoAnos.push({Ano:ano, ...resumo});
        for(const m of (porMes||[])){
          // Listas do mês viram abas próprias (uma linha por item/movimento) —
          // como JSON numa célula só passavam do limite do Excel.
          const {porObs:po, porDepto:pd, topItensPositivos:tp, topItensNegativos:tn, ...mresumo} = m;
          netPorMes.push({Ano:ano, ...mresumo});
          for(const o of (po||[])) netPorObsMes.push({Ano:ano, Mes:m.mes, ...o});
          for(const o of (pd||[])) netPorDeptoMes.push({Ano:ano, Mes:m.mes, ...o});
          for(const it of [...(tp||[]), ...(tn||[])]){
            const {movimentos, porObs:obsItem, ...campos} = it;
            netItensMes.push({Ano:ano, Mes:m.mes, ...campos,
              Motivos: (obsItem||[]).map(o=>o.id+': '+(Math.round((o.valor||0)*100)/100)).join(' | ')});
            for(const mv of (movimentos||[])) netMovimentos.push({Ano:ano, Mes:m.mes, Item:it.item, Nome:it.nome, ...mv});
          }
        }
        for(const l of (linhasLogica||[])) netDetalhe.push({Ano:ano, ...l});
      }
      irAdicionarAbaExport(wb, 'NET410 - Resumo Anual', netResumoAnos);
      irAdicionarAbaExport(wb, 'NET410 - Por Mes', netPorMes);
      irAdicionarAbaExport(wb, 'NET410 - Por Obs-Mes', netPorObsMes);
      irAdicionarAbaExport(wb, 'NET410 - Por Depto-Mes', netPorDeptoMes);
      irAdicionarAbaExport(wb, 'NET410 - Itens por Mes', netItensMes);
      irAdicionarAbaExport(wb, 'NET410 - Movimentos', netMovimentos);
      irAdicionarAbaExport(wb, 'NET410 - Detalhe 301-302', netDetalhe);
      irAdicionarAbaExport(wb, 'NET410 - Legenda', legendaNet);
      await irGravarArquivoExport(wb, prefixo+'3_net410_'+ano+'.xlsx', ++n, total);
    }

    // 4) Bases independentes de ciclo.
    irExportStatus('Montando bases (estoque, EAN, locais)...');
    wb = XLSX.utils.book_new();
    irAdicionarAbaExport(wb, 'Estoque Atual (Local)', (await irGetEstoqueLocais()||[]).map(irAchatarLinhaExport));
    irAdicionarAbaExport(wb, 'Item Info (EAN)', (await irGetItemInfoTodos()||[]).map(irAchatarLinhaExport));
    irAdicionarAbaExport(wb, 'Local Info', (await irGetLocalInfoTodos()||[]).map(irAchatarLinhaExport));
    await irGravarArquivoExport(wb, prefixo+'4_bases.xlsx', ++n, total);
    wb = null;

    irExportStatus('Concluído: '+total+' arquivo(s) gerado(s) na pasta Downloads.');
    irShowToast('Exportação completa gerada.');
  }catch(err){
    console.error(err);
    irExportStatus('Erro ao gerar a exportação: '+(err.message||err), true);
    irShowToast('Erro ao gerar a exportação: '+(err.message||err), true);
  }finally{
    IR._exportandoTudo = false;
    irRenderView();
  }
}
/* ============================================================
   GESTÃO DE INVENTÁRIO — (Nº Inventário + Local) desconsiderados da acurácia.
   Pra contagem errada de um local específico, com justificativa: só aquele
   inventário daquele local sai da conta, sem mexer na observação (que afetaria
   todos os locais do inventário). A lista fica no IndexedDB (IR_CFG_EXCLUSOES)
   e é aplicada pelo motor (worker.js, calcularIndicadores).
   ============================================================ */
async function irCarregarExclusoes(){
  try{ IR.exclusoesInv = (await irGetConfig(IR_CFG_EXCLUSOES)) || []; }
  catch(err){ IR.exclusoesInv = []; }
  irRenderView();
}
// O campo Local aceita o código (ex.: 708184) ou o endereço (ex.: PP 003 090 05).
function irResolverLocalDigitado(txt){
  const t = String(txt||'').trim();
  if(!t) return '';
  const mapa = irDescLocalMapa();
  if(mapa.has(t)) return t;
  const norm = s => String(s||'').toUpperCase().replace(/\s+/g,' ').trim();
  const alvo = norm(t);
  for(const [id, desc] of mapa) if(norm(desc)===alvo) return id;
  return t;
}
// Detalhe de uma exclusão no ciclo ativo, pela mesma regra do motor: a rodada
// AIR de maior Nº Inventário é a que fecha o local — só ela pode ser
// desconsiderada. Traz as peças/valor que saíram da conta e quem contou.
function irDetalheExclusao(e){
  const local = String(e.local).trim();
  const inv = irNumInventario(e.inventario);
  const linhas = (IR.divergencias||[]).filter(d=>String(d.local).trim()===local && irEhMotivoInv(d.motivo));
  // Quem contou as rodadas físicas (2ª em diante) desse inventário nesse local;
  // a rodada 1 é o sistema. A última rodada é a que valeu como física.
  const rodadasPorUsuario = new Map();
  for(const c of (IR.contagens||[])){
    if(c.idConferencia<2 || !c.usuario || String(c.local).trim()!==local || irNumInventario(c.inventario)!==inv) continue;
    if(!rodadasPorUsuario.has(c.usuario)) rodadasPorUsuario.set(c.usuario, new Set());
    rodadasPorUsuario.get(c.usuario).add(c.idConferencia);
  }
  const rodadaFinal = Math.max(0, ...Array.from(rodadasPorUsuario.values()).flatMap(r=>Array.from(r)));
  const usuarios = Array.from(rodadasPorUsuario, ([usuario, r])=>({usuario, rodadas:Array.from(r).sort((a,b)=>a-b), final:r.has(rodadaFinal)}))
    .sort((a,b)=>a.rodadas[0]-b.rodadas[0]);
  const det = {usuarios, aplicada:false, pecas:0, valor:0, saldo:0, itens:0, pecasConcluidas:0, saldoConcluido:0};
  if(!linhas.length){ det.situacao = {cls:'tag-muted', txt:'Não encontrado no ciclo ativo'}; return det; }
  const fechamento = Math.max(...linhas.map(d=>irNumInventario(d.inventario)));
  if(inv!==fechamento){ det.situacao = {cls:'tag-muted', txt:'Sem efeito — o local fechou no inventário '+fechamento}; return det; }
  const concluido = new Set(['convergido','encerrado_sem_convergencia']);
  for(const d of linhas){
    if(irNumInventario(d.inventario)!==fechamento) continue;
    const dif = Math.abs(d.diferenca||0);
    det.pecas += dif;
    det.valor += Math.abs(d.vlDivergencia||0);
    det.saldo += d.qtdeSistema||0;
    if(dif) det.itens++;
    // Só local concluído entra na acurácia — é o que a exclusão de fato tirou da conta.
    if(concluido.has(d.statusLocal)){ det.pecasConcluidas += dif; det.saldoConcluido += d.qtdeSistema||0; }
  }
  det.aplicada = true;
  det.situacao = {cls:'tag-good', txt:'Aplicada · '+irFmtInt(det.pecas)+' pç divergente(s) fora da conta'};
  return det;
}
function irSituacaoExclusao(e){ return irDetalheExclusao(e).situacao; }
async function irAdicionarExclusao(){
  const inv = (document.getElementById('ir-gi-inv').value||'').trim();
  const localTxt = (document.getElementById('ir-gi-local').value||'').trim();
  const just = (document.getElementById('ir-gi-just').value||'').trim();
  if(!inv || !localTxt){ irShowToast('Informe o Nº do inventário e o local.', true); return; }
  if(irNumInventario(inv)<0){ irShowToast('Nº do inventário inválido.', true); return; }
  if(!just){ irShowToast('A justificativa é obrigatória.', true); return; }
  const local = irResolverLocalDigitado(localTxt);
  const lista = (IR.exclusoesInv||[]).slice();
  if(lista.some(e=>irNumInventario(e.inventario)===irNumInventario(inv) && String(e.local).trim()===local)){
    irShowToast('Esse inventário + local já está cadastrado.', true); return;
  }
  lista.push({id: Date.now().toString(36)+Math.random().toString(36).slice(2,6),
    inventario: inv, local, justificativa: just, criadoEm: new Date().toISOString()});
  await irSalvarExclusoesERecalcular(lista, 'Local desconsiderado');
}
async function irRemoverExclusao(id){
  await irSalvarExclusoesERecalcular((IR.exclusoesInv||[]).filter(e=>e.id!==id), 'Exclusão removida');
}
// Grava a lista e recalcula todos os ciclos (o ativo primeiro) — a acurácia
// anual e o comparativo somam todos, então nenhum pode ficar na lista antiga.
async function irSalvarExclusoesERecalcular(lista, msg){
  if(IR._recalculando){ irShowToast('Aguarde o recálculo em andamento terminar.', true); return; }
  await irSetConfig(IR_CFG_EXCLUSOES, lista);
  IR.exclusoesInv = lista;
  IR._recalculando = true;
  irRenderView();
  irShowToast(msg+' — recalculando a acurácia dos ciclos...');
  const ativoId = (IR.cicloAtivo||{}).id;
  const ciclos = (IR.ciclos||[]).slice().sort((a,b)=> (b.id===ativoId) - (a.id===ativoId));
  let falhou = 0;
  try{
    for(const c of ciclos){
      if(!(await irRecalcularCiclo(c.id))) falhou++;
      if(c.id===ativoId){ IR.indicadores = await irGetIndicadores(c.id); irRenderView(); }
    }
    IR.comparativoCiclos = null;
    await irCarregarComparativoCiclos();
  }finally{
    IR._recalculando = false;
    irRenderView();
  }
  irShowToast(falhou ? 'Salvo. '+falhou+' ciclo(s) sem dados salvos não foram recalculados.' : 'Salvo — acurácia recalculada.', !!falhou);
}
function irRenderGestaoInventario(){
  if(IR.exclusoesInv===undefined){ irCarregarExclusoes(); return '<div class="panel"><p class="field-hint">Carregando...</p></div>'; }
  const lista = (IR.exclusoesInv||[]).slice().sort((a,b)=>String(b.criadoEm||'').localeCompare(String(a.criadoEm||'')));
  const ind = IR.indicadores;
  const ocupado = !!IR._recalculando;
  const dets = new Map(lista.map(e=>[e.id, irDetalheExclusao(e)]));
  const aplicadas = lista.filter(e=>dets.get(e.id).aplicada);
  const tot = aplicadas.reduce((t,e)=>{ const d=dets.get(e.id);
    t.pecas+=d.pecas; t.valor+=d.valor; t.itens+=d.itens; t.pecasConc+=d.pecasConcluidas; t.saldoConc+=d.saldoConcluido; return t; },
    {pecas:0, valor:0, itens:0, pecasConc:0, saldoConc:0});
  // Acurácia Peças como seria SEM a gestão: devolve à conta o que a exclusão tirou.
  let impacto = null;
  const ca = IR.cicloAtivo;
  if(ind && ind.pecasSaldoLogico!=null && !(ca && irEhCicloLegadoAIR(ca.numero, ca.dataAbertura))){
    const base = ind.pecasSaldoLogico + tot.saldoConc;
    const sem = base>0 ? Math.max(0, Math.min(1, 1-(ind.pecasDivergentes+tot.pecasConc)/base)) : 1;
    impacto = {sem, com: ind.acuraciaPecas, pp: (ind.acuraciaPecas-sem)*100};
  }
  // Por usuário: locais/peças desconsiderados em que ele contou alguma rodada física.
  const porUsuario = new Map();
  for(const e of aplicadas){
    const d = dets.get(e.id);
    for(const u of d.usuarios){
      let g = porUsuario.get(u.usuario);
      if(!g){ g = {usuario:u.usuario, locais:0, finais:0, pecas:0, valor:0}; porUsuario.set(u.usuario, g); }
      g.locais++; if(u.final) g.finais++; g.pecas += d.pecas; g.valor += d.valor;
    }
  }
  const rankUsuarios = Array.from(porUsuario.values()).sort((a,b)=>b.pecas-a.pecas || b.locais-a.locais);
  const kc = (rot, val, sub, cor, cls)=>`<div class="ca-kpi ${cls||''}"><span>${rot}</span><b style="color:${cor}">${val}</b><small>${sub||''}</small></div>`;
  const kpis = `<div class="ca-kpis gi-kpis">
    ${kc('Locais desconsiderados', irFmtInt(aplicadas.length), irFmtInt(lista.length)+' cadastrado(s) no total', '#FE5000', 'destaque')}
    ${kc('Peças divergentes', irFmtInt(tot.pecas), irFmtInt(tot.itens)+' item(ns) divergente(s)', '#001A72')}
    ${kc('Valor divergente', irFmtMoneyInt(tot.valor), 'desconsiderado no ciclo ativo', '#001A72')}
    ${kc('Usuários envolvidos', irFmtInt(rankUsuarios.length), 'contaram alguma rodada física', '#001A72')}
    ${impacto ? kc('Acurácia peças sem a gestão', irFmtPct(impacto.sem), 'se as contagens erradas valessem', '#FE5000')
      + kc('Acurácia peças com a gestão', irFmtPct(impacto.com), `impacto ${(impacto.pp>=0?'+':'')+irFmtNum(impacto.pp,2)} p.p.`, '#1E8E4E') : ''}
  </div>`;
  const pnl = (t, corpo, dir)=>`<div class="panel ca-panel"><div class="dx-panel-h"><h3>${t}</h3>${dir?`<div class="cmp-legend">${dir}</div>`:''}</div>${corpo}</div>`;
  const cab = `<section class="dx-hero ca-hero gi-hero"><div class="dx-hero-in">
      <div class="dx-marca"><span class="brand-logo dx-logo" aria-hidden="true"><img src="brand/Logo_LDM_icon.png" alt=""></span><div class="dx-marca-txt"><b>Oficina LDM</b><span>Inventário · CD Cajamar</span></div></div>
      <div class="dx-hero-row"><div class="dx-hero-tit"><h2>Gestão de Inventário</h2><span class="dx-tag">Contagens desconsideradas da acurácia</span></div></div>
    </div></section>`;
  const form = pnl('Desconsiderar contagem da acurácia', `<div class="gi-form gi-form-ca">
      <div><label>Nº Inventário</label><input type="text" id="ir-gi-inv" placeholder="ex.: 485919"></div>
      <div><label>Local (código ou endereço)</label><input type="text" id="ir-gi-local" placeholder="ex.: 708184 ou PP 003 090 05"></div>
      <div><label>Justificativa</label><input type="text" id="ir-gi-just" placeholder="ex.: contagem lançada no endereço errado"></div>
      <div class="gi-form-bt"><button class="btn btn-primary" ${ocupado?'disabled':''} onclick="irAdicionarExclusao()">${ocupado?'Recalculando...':'Desconsiderar'}</button></div>
    </div>`);
  const tabLocais = lista.length ? `<div class="ca-tab"><table class="gi-ca">
      <thead><tr><th>Nº Inv.</th><th>Local</th><th>Endereço</th><th>Usuário</th><th>Rodada</th><th class="num">Peças div.</th><th class="num">Valor div.</th><th>Justificativa</th><th>Cadastro</th><th></th></tr></thead>
      <tbody>${lista.map(e=>{
        const d = dets.get(e.id);
        const porUsuario = d.usuarios.length ? d.usuarios : [null];
        const semEfeito = d.aplicada ? '' : ` title="${irEsc(d.situacao.txt)}"`;
        const dtCad = e.criadoEm ? new Date(e.criadoEm) : null;
        const cad = dtCad ? dtCad.toLocaleDateString('pt-BR')+' '+dtCad.toLocaleTimeString('pt-BR', {hour:'2-digit', minute:'2-digit'}) : '—';
        return porUsuario.map(u=>`<tr>
          <td><span class="ca-cod">${irEsc(e.inventario)}</span></td>
          <td class="mono">${irEsc(e.local)}</td>
          <td title="${irEsc(irDescLocal(e.local)||'')}">${irEsc(irDescLocal(e.local)||'—')}</td>
          <td>${u ? (u.final?'<b>':'')+irEsc(irProdNome(u.usuario))+(u.final?'</b>':'') : '—'}</td>
          <td>${u ? u.rodadas.map(r=>r+'ª').join(', ')+(u.final?' · final':'') : '—'}</td>
          <td class="num"${semEfeito}><b style="color:#FE5000">${d.aplicada ? irFmtInt(d.pecas) : '—'}</b></td>
          <td class="num"${semEfeito}><b style="color:#FE5000">${d.aplicada ? irFmtMoney(d.valor) : '—'}</b></td>
          <td class="gi-just" title="${irEsc(e.justificativa)}">${irEsc(e.justificativa)}</td>
          <td>${irEsc(cad)}</td>
          <td class="num"><button class="btn-link gi-rem" title="Remover inventário ${irEsc(e.inventario)} + local ${irEsc(e.local)}" ${ocupado?'disabled':''} onclick="irRemoverExclusao('${irEsc(e.id)}')">Remover</button></td>
        </tr>`).join('');
      }).join('')}</tbody>
    </table></div>` : '<p class="field-hint">Nenhum local desconsiderado.</p>';
  const tabUsr = rankUsuarios.length ? pnl('Desconsiderados por usuário', `<div class="ca-tab"><table>
      <thead><tr><th>Usuário</th><th class="num">Locais</th><th class="num">Na rodada final</th><th class="num">Peças div.</th><th class="num">Valor div.</th></tr></thead>
      <tbody>${rankUsuarios.map(g=>`<tr>
        <td><b>${irEsc(irProdNome(g.usuario))}</b></td>
        <td class="num">${irFmtInt(g.locais)}</td>
        <td class="num">${irFmtInt(g.finais)}</td>
        <td class="num"><b style="color:#FE5000">${irFmtInt(g.pecas)}</b></td>
        <td class="num"><b style="color:#FE5000">${irFmtMoney(g.valor)}</b></td>
      </tr>`).join('')}</tbody>
    </table></div>`) : '';
  return `${cab}<div class="dx-body ca-wrap">
    ${kpis}
    ${form}
    ${pnl('Locais desconsiderados', tabLocais, `<span class="ca-dim-n">${irFmtInt(lista.length)}</span>`)}
    ${tabUsr}
  </div>`;
}
/* ============================================================
   ABA EXPORTAR (Sistema) — exportação completa + referência de regras e
   indicadores na própria tela. Tudo que o módulo tem, no detalhe máximo.
   ============================================================ */
function irRenderExportar(){
  const ind = IR.indicadores;
  const catInd = ind ? irIndicadoresCatalogo(ind) : null;
  // Agrupa o catálogo de regras por categoria, mantendo a ordem de aparição.
  const porCategoria = [];
  for(const r of IR_REGRAS_CATALOGO){
    let g = porCategoria.find(x=>x.cat===r.categoria);
    if(!g){ g = {cat:r.categoria, itens:[]}; porCategoria.push(g); }
    g.itens.push(r);
  }
  return `
    <div class="panel">
      <h3>Exportar base completa</h3>
      <p class="panel-sub">Gera arquivos Excel (.xlsx) com TUDO que está salvo no navegador, uma aba por tabela, separados pra não estourar a memória: 1) documentação + indicadores, 2) um por ciclo, 3) um por ano da Net, 4) bases. Conteúdo: regras e lógicas, catálogo de indicadores, todo ciclo gravado (base congelada, contagens, divergências), os indicadores por ciclo (resumo, por rua, por setor, por log), a Net (QRY410) e as bases independentes de ciclo (estoque atual, EAN, info de local).</p>
      <p class="field-hint" style="margin-bottom:12px;">Em base grande pode demorar um pouco — não feche a aba enquanto gera. Se o navegador perguntar, permita o download de vários arquivos.</p>
      <div class="form-actions">
        <button class="btn btn-primary" ${IR._exportandoTudo?'disabled':''} onclick="irExportarTudoXlsx()">${IR._exportandoTudo?'Gerando...':'📥 Exportar tudo (.xlsx)'}</button>
      </div>
      <p id="ir-export-status" class="field-hint${IR.exportStatus&&IR.exportStatus.erro?' export-erro':''}" style="margin-top:10px;">${IR.exportStatus?irEsc(IR.exportStatus.msg):''}</p>
    </div>
    <div class="panel">
      <h3>Indicadores — o que o sistema calcula</h3>
      <p class="panel-sub">Todos os indicadores do módulo, com a fórmula de cada um.${ind?'':' Importe/processe um ciclo pra ver os valores; as fórmulas abaixo valem sempre.'}</p>
      <div class="table-wrap"><table>
        <thead><tr><th>Indicador</th>${ind?'<th>Valor (ciclo ativo)</th>':''}<th>Fórmula</th></tr></thead>
        <tbody>${(catInd || irIndicadoresCatalogo({})).map(([nome,valor,formula])=>`<tr>
          <td><strong>${irEsc(nome)}</strong></td>
          ${ind?`<td class="mono">${valor}</td>`:''}
          <td class="field-hint">${irEsc(formula)}</td>
        </tr>`).join('')}</tbody>
      </table></div>
    </div>
    <div class="panel">
      <h3>Regras e lógicas do sistema</h3>
      <p class="panel-sub">Todas as regras de negócio que o módulo aplica pra montar os números — por categoria. É o mesmo conteúdo que vai na aba "Regras e Logicas" do Excel.</p>
      ${porCategoria.map(g=>`
        <h4 style="margin:18px 0 6px;color:var(--ink);font-size:13px;">${irEsc(g.cat)}</h4>
        <div class="table-wrap"><table>
          <thead><tr><th style="width:200px;">Regra</th><th>Detalhe</th><th style="width:150px;">Fonte</th></tr></thead>
          <tbody>${g.itens.map(r=>`<tr>
            <td><strong>${irEsc(r.regra)}</strong></td>
            <td class="field-hint">${irEsc(r.detalhe)}</td>
            <td class="mono" style="font-size:11px;">${irEsc(r.fonte)}</td>
          </tr>`).join('')}</tbody>
        </table></div>
      `).join('')}
    </div>`;
}
function irExportarLocaisPendentesCsv(rua){
  if(!IR.cicloAtivo){ irShowToast('Nenhum ciclo ativo.', true); return; }
  // Sem argumento, exporta o que estiver marcado na tabela; com argumento, só
  // aquela rua (usado por quem chama a função direto).
  const ruas = rua ? [rua] : irPendRuasMarcadas();
  const filtro = ruas.length ? new Set(ruas) : null;
  const pendentes = irLocaisPendentesContagem()
    .filter(l => !filtro || filtro.has(irRuaDoLocal(l)) || filtro.has(irRuaTipoDoLocal(l)) || filtro.has(irChaveNivelLocal(l, irRuaNivel())));
  if(!pendentes.length){
    // Distingue "não há pendente" de "não dá pra listar": o segundo caso tem
    // pendente na tela e some sem explicação se o aviso for o mesmo.
    irShowToast(irLocaisPendentesContagem().length===0
      ? 'A base congelada deste ciclo não está salva — reprocesse o ciclo na Importação para baixar a lista.'
      : 'Nenhum local pendente nas ruas marcadas.', true);
    return;
  }
  const header = 'Rua;Local;Descrição';
  const lines = pendentes.map(l=>{
    const desc = '"'+String(l.descricao||'').replace(/"/g,'""')+'"';
    return irRuaDoLocal(l)+';'+l.idLocal+';'+desc;
  });
  const csv = '﻿'+header+'\n'+lines.join('\n');
  const blob = new Blob([csv], {type:'text/csv;charset=utf-8;'});
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'locais_pendentes_ciclo_'+IR.cicloAtivo.numero
    + (ruas.length===1 ? '_'+String(ruas[0]).replace('|','_') : '') + '.csv';
  a.click();
  URL.revokeObjectURL(a.href);
}

/* ============================================================
   HISTÓRICO
   ============================================================ */
/* ============================================================
   COMPARATIVO ENTRE CICLOS
   ============================================================ */
/* ============================================================
   CARTÕES DOS CICLOS (aba Comparativo)
   ============================================================ */
/* Um cartão por ciclo do ano em curso. O ano vem do ciclo selecionado no topo —
   trocar o filtro troca o conjunto de cartões. */
function irRenderCiclosCards(){
  const pares = IR.comparativoCiclos;
  if(pares===null || pares===undefined) return '<div class="panel"><p class="field-hint">Carregando ciclos...</p></div>';
  const ano = irCicloAno(IR.cicloAtivo);
  /* Só ciclo processado vira cartão. Ciclo que ainda não começou não tem nada pra
     mostrar, e o grid se ajusta sozinho ao que existe (auto-fit no CSS): com três
     ciclos, três cartões ocupam a largura toda. */
  const doAno = pares.filter(({ciclo,ind}) => ind && irCicloAno(ciclo)===ano)
    .sort((a,b)=>a.ciclo.numero-b.ciclo.numero);
  if(!ano || !doAno.length) return '';
  const pct = v => v==null ? '—' : irFmtPct(v);
  const cls = v => v==null ? '' : (v>=IR_META_ACURACIA ? 'good' : 'neg');
  const cards = doAno.map(({ciclo,ind}, i)=>{
    const aberto = irCicloStatus(ciclo)==='aberto';
    const per = irPeriodoTrimestre(ciclo) || {inicio: ciclo.dataAbertura, fim: ciclo.dataPrevistaTermino};
    const anterior = i>0 ? doAno[i-1].ind : null; // null quando o anterior não rodou
    const delta = (anterior && ind.acuraciaPecas!=null && anterior.acuraciaPecas!=null)
      ? ind.acuraciaPecas-anterior.acuraciaPecas : null;
    const orcados = ind.locaisCongelados||0;
    const contados = ind.locaisContadosTotal||0;
    const divergentes = ind.locaisDivergentes!=null ? ind.locaisDivergentes
      : (ind.divergentesPorDia||[]).reduce((s,d)=>s+(d.locais||0),0);
    const base = ind.pecasSaldoLogico!=null ? ind.pecasSaldoLogico : (ind.pecasContadas||0);
    // Base do valor é o saldo do sistema — mesma base da acurácia de valor.
    const baseValor = ind.valorSaldoLogico!=null ? ind.valorSaldoLogico : (ind.valorFisicoTotal||0);
    /* As três acurácias ficam lado a lado no topo, mesma fonte e mesmo padrão
       (número grande + rótulo + barra com a marca da meta). */
    const kpiAcc = (rot, v) => `<div class="cc-acc">
      <p class="cc-big ${cls(v)}">${pct(v)}</p>
      <span class="cc-lbl">Acurácia ${irEsc(rot)}</span>
      <span class="cc-bar"><i style="width:${((v||0)*100).toFixed(1)}%"></i><span class="cc-meta" style="left:${(IR_META_ACURACIA*100).toFixed(1)}%"></span></span>
    </div>`;
    const linha = (rot, valor, classe) => `<div class="cc-lin"><span>${irEsc(rot)}</span><b class="${classe||''}">${valor}</b></div>`;
    const sub = (rot) => `<div class="cc-grupo">${irEsc(rot)}</div>`;
    return `<div class="cc-card ${aberto?'aberto':''}">
      <div class="cc-top"><h4>Ciclo ${ind && ciclo.numero}</h4>
        <span class="cc-tag ${aberto?'ab':'en'}">${aberto?'aberto':'encerrado'}</span></div>
      <p class="cc-per">${irEsc(irFmtDate(per.inicio))} a ${irEsc(irFmtDate(per.fim))}</p>
      <div class="cc-kpi">
        ${kpiAcc('Peças', ind.acuraciaPecas)}
        ${kpiAcc('Local', ind.acuraciaLocal)}
        ${kpiAcc('Valor', ind.acuraciaValor)}
      </div>
      ${sub('Peças')}
      ${linha('Sistêmicas', irFmtInt(base))}
      ${linha('Contadas', irFmtInt(ind.pecasContadas||0))}
      ${linha('Divergentes', irFmtInt(ind.pecasDivergentes||0), 'neg')}
      ${sub('Locais')}
      ${linha('Orçados', irFmtInt(orcados))}
      ${linha('Contados', irFmtInt(contados)+(orcados?` <em>${irFmtPct(contados/orcados)}</em>`:''))}
      ${linha('Divergentes', irFmtInt(divergentes)+(contados?` <em>${irFmtPct(divergentes/contados)}</em>`:''), 'neg')}
      ${sub('Valor')}
      ${linha('Sistêmico', irFmtMoney(baseValor))}
      ${linha('Contado', irFmtMoney(ind.valorFisicoTotal||0))}
      ${linha('Divergente', irFmtMoney(ind.valorDivergenteAbsoluto||0), 'neg')}
      ${sub('Operação')}
      ${linha('Recontagens', irFmtInt(ind.qtdRecontagens||0))}
      ${linha('Cancelamento', ind.taxaCancelamento!=null?irFmtPct(ind.taxaCancelamento):'—', 'neg')}
      ${delta==null?'' : `<div class="cc-rod">
        <span>vs. ciclo anterior</span>
        <span class="mono ${delta>=0?'good':'neg'}">${(delta>=0?'+':'−')+irFmtNum(Math.abs(delta)*100,1)+' p.p.'}</span>
      </div>`}
    </div>`;
  }).join('');
  return `<div class="panel">
    <div class="ofe-head"><h3>Ciclos ${ano||''}</h3></div>
    <div class="cc-grid">${cards}</div>
  </div>`;
}

/* ============================================================
   INDICADORES (detalhado, com fórmula)
   ============================================================ */
// Catálogo de indicadores do ciclo: [nome, valor formatado, fórmula]. Função
// compartilhada entre a aba Indicadores e a exportação completa (aba Exportar),
// pra as duas mostrarem exatamente a mesma lista com a mesma fórmula.
function irIndicadoresCatalogo(ind){
  return [
    ['Acurácia Peças', irFmtPct(ind.acuraciaPecas), IR_KPI_FORMULAS.acuraciaPecas],
    ['Acurácia Local', irFmtPct(ind.acuraciaLocal), IR_KPI_FORMULAS.acuraciaLocal],
    ['Acurácia Valor', irFmtPct(ind.acuraciaValor), IR_KPI_FORMULAS.acuraciaValor],
    ['Andamento do Ciclo', irFmtPct(ind.andamentoCiclo), IR_KPI_FORMULAS.andamentoCiclo],
    ['Peças Contadas', irFmtInt(ind.pecasContadas), 'Soma do QT_FIS da última contagem de cada item, nos locais liquidados (QRY0843).'],
    ['Itens Contados', irFmtInt(ind.itensContados), 'Nº de pares (local, item) verificados na QRY0843, com valor cruzado da SIGEQ278/ZBIQ0051.'],
    ['Peças Divergentes', irFmtInt(ind.pecasDivergentes), 'Soma de |Diferença| entre rodada final e rodada 1 (sistêmico), derivado da QRY0843.'],
    ['Itens Divergentes', irFmtInt(ind.itensDivergentes), 'Nº de pares (local, item) da QRY0843 com Diferença ≠ 0.'],
    ['Qtd. de Recontagens', irFmtInt(ind.qtdRecontagens), IR_KPI_FORMULAS.qtdRecontagens],
    ['Tempo Médio por Contagem', irFmtNum(ind.tempoMedioContagemMin,1)+' min', IR_KPI_FORMULAS.tempoMedioContagem],
    ['Dias Restantes', ind.diasRestantes===null?'—':irFmtInt(ind.diasRestantes), IR_KPI_FORMULAS.diasRestantes],
    ['Eficiência', irFmtPct(ind.eficiencia), IR_KPI_FORMULAS.eficiencia]
  ];
}
function irRenderIndicadores(){
  const ind = IR.indicadores;
  if(!ind) return irEmptyState('Sem indicadores', 'Processe o ciclo na Importação.', "irSwitchTab('importacao')", 'Ir para Importação');
  const rows = irIndicadoresCatalogo(ind);
  return `<div class="panel"><h3>Todos os indicadores</h3>
    <div class="table-wrap"><table><thead><tr><th>Indicador</th><th>Valor</th><th>Fórmula</th></tr></thead>
    <tbody>${rows.map(([l,v,f])=>`<tr><td>${l}</td><td class="mono">${v}</td><td class="field-hint">${irEsc(f)}</td></tr>`).join('')}</tbody>
    </table></div>
  </div>
  ${irRenderComposicaoDivergenciaPanel()}`;
}
/* De onde vêm as peças divergentes, parcela por parcela.

   Quando o número do dashboard não bate com o de outra planilha, a pergunta é
   sempre a mesma: o que um conta que o outro não conta. Responder isso lendo
   código não serve pra quem opera; responder somando linha por linha na mão é
   inviável. Este painel quebra o total em partes que se somam de volta ao total,
   e mede quanto cada regra discutível está pesando — com o número que a acurácia
   teria sem ela. */
const IR_DIV_CONCLUIDO = new Set(['convergido','encerrado_sem_convergencia']);
/* Número do inventário, pra achar a rodada de fechamento — mesma regra do motor. */
function irNumInventario(v){
  const n = parseInt(String(v||'').replace(/\D+/g,''), 10);
  return isNaN(n) ? -1 : n;
}
function irComposicaoDivergencia(){
  const concluidas = (IR.divergencias||[]).filter(d=>IR_DIV_CONCLUIDO.has(d.statusLocal));
  if(!concluidas.length) return null;
  /* A base é a MESMA do KPI: só ajuste AIR e só a rodada de fechamento. Sem isso o
     painel decomporia um total diferente do que está no dashboard — que é
     exatamente o tipo de contradição que ele existe pra resolver. O que ficou de
     fora vira número no rodapé, pra continuar visível. */
  const air = concluidas.filter(d=>irEhMotivoInv(d.motivo));
  const ultima = new Map();
  for(const d of air){
    const n = irNumInventario(d.inventario);
    if(!ultima.has(d.local) || n > ultima.get(d.local)) ultima.set(d.local, n);
  }
  const divs = air.filter(d=>irNumInventario(d.inventario) === ultima.get(d.local));
  if(!divs.length) return null;
  const absD = d => Math.abs(d.diferenca||0);
  const foraMotivo = concluidas.filter(d=>!irEhMotivoInv(d.motivo))
    .reduce((s,d)=>s+absD(d),0);
  const foraRodada = air.filter(d=>irNumInventario(d.inventario) !== ultima.get(d.local))
    .reduce((s,d)=>s+absD(d),0);
  const abs = d => Math.abs(d.diferenca||0);
  const total = divs.reduce((s,d)=>s+abs(d),0);
  const contadas = divs.reduce((s,d)=>s+(d.qtdeFisica||0),0);
  // Mesmo denominador do KPI do topo: o saldo do sistema.
  const saldo = divs.reduce((s,d)=>s+(d.qtdeSistema||0),0);
  const soma = f => divs.filter(f).reduce((s,d)=>s+abs(d),0);
  const conta = f => divs.filter(f).length;

  // Partes que se somam ao total: cada item cai em exatamente uma.
  const sobraPura  = d => (d.qtdeSistema||0)===0 && (d.qtdeFisica||0)>0;
  const faltaTotal = d => (d.qtdeFisica||0)===0 && (d.qtdeSistema||0)>0;
  const sobraParc  = d => (d.diferenca||0)>0 && !sobraPura(d);
  const faltaParc  = d => (d.diferenca||0)<0 && !faltaTotal(d);
  const partes = [
    ['Sobra pura — item sem linha na Rodada 1 (sistema = 0)', sobraPura],
    ['Falta total — item sumiu na rodada final (física = 0)', faltaTotal],
    ['Sobra parcial — contou mais do que o sistema tinha', sobraParc],
    ['Falta parcial — contou menos do que o sistema tinha', faltaParc]
  ].map(([rot,f])=>({rot, pecas:soma(f), itens:conta(f)}));

  // Regras que outra planilha pode não aplicar. Não se somam entre si (um item
  // pode cair em duas), por isso cada uma é medida sozinha, contra o total.
  const hipoteses = [
    ['Itens que o sistema não tinha no local (sobra pura)', sobraPura],
    ['Locais encerrados sem as rodadas baterem', d=>d.statusLocal==='encerrado_sem_convergencia']
  ].map(([rot,f])=>{
    const pecas = soma(f);
    const saldoFora = divs.filter(f).reduce((s,d)=>s+(d.qtdeSistema||0),0);
    const restoSaldo = saldo - saldoFora;
    return {rot, pecas, itens:conta(f),
      divSem: total - pecas,
      accSem: restoSaldo>0 ? Math.max(0, Math.min(1, 1-(total-pecas)/restoSaldo)) : null};
  });
  return {total, contadas, saldo, itens:divs.length, partes, hipoteses, foraMotivo, foraRodada,
    acuracia: saldo>0 ? Math.max(0, Math.min(1, 1-total/saldo)) : null};
}
function irRenderComposicaoDivergenciaPanel(){
  const c = irComposicaoDivergencia();
  if(!c) return `<div class="panel"><h3>Composição da divergência de peças</h3>
    <p class="field-hint">As divergências linha a linha deste ciclo não estão salvas no navegador — reprocesse o ciclo na Importação para abrir esta análise.</p></div>`;
  const pct = n => c.total>0 ? irFmtPct(n/c.total) : '—';
  return `<div class="panel">
    <h3>Composição da divergência de peças</h3>
    <p class="panel-sub">As ${irFmtInt(c.total)} peças divergentes, quebradas por origem. As quatro primeiras somam o total.</p>
    <div class="table-wrap"><table>
      <thead><tr><th>Origem</th><th>Peças</th><th>% do total</th><th>Itens</th></tr></thead>
      <tbody>${c.partes.map(p=>`<tr>
        <td>${irEsc(p.rot)}</td>
        <td class="mono">${irFmtInt(p.pecas)}</td>
        <td class="mono">${pct(p.pecas)}</td>
        <td class="mono">${irFmtInt(p.itens)}</td>
      </tr>`).join('')}</tbody>
      <tfoot><tr style="font-weight:700;border-top:2px solid var(--line);">
        <td>TOTAL</td><td class="mono">${irFmtInt(c.total)}</td><td class="mono">100,0%</td><td class="mono">${irFmtInt(c.itens)}</td>
      </tr></tfoot>
    </table></div>
    <p class="panel-sub" style="margin-top:18px;">Quanto cada regra pesa, e o que a acurácia seria sem ela. Aqui as linhas se sobrepõem — um item pode entrar em mais de uma.</p>
    <div class="table-wrap"><table>
      <thead><tr><th>Regra</th><th>Peças</th><th>Divergência sem ela</th><th>Acurácia sem ela</th></tr></thead>
      <tbody>${c.hipoteses.map(h=>`<tr>
        <td>${irEsc(h.rot)}</td>
        <td class="mono">${irFmtInt(h.pecas)}</td>
        <td class="mono">${irFmtInt(h.divSem)}</td>
        <td class="mono">${h.accSem==null?'—':irFmtPct(h.accSem)}</td>
      </tr>`).join('')}</tbody>
    </table></div>
    <p class="field-hint" style="margin-top:10px;">Hoje: ${irFmtInt(c.saldo)} peças de saldo do sistema (base da acurácia) · ${irFmtInt(c.contadas)} contadas · ${irFmtInt(c.total)} divergentes · ${c.acuracia==null?'—':irFmtPct(c.acuracia)} de acurácia.${
      (c.foraMotivo||c.foraRodada) ? ' Fora do recorte do ciclo rotativo: '+irFmtInt(c.foraMotivo)+' peças em ajustes que não são AIR e '+irFmtInt(c.foraRodada)+' em rodadas anteriores do mesmo local.' : ''}</p>
  </div>`;
}

/* ============================================================
   CONFIGURAÇÕES
   ============================================================ */
function irRenderConfiguracoes(){
  const p = IR.prioridadeConfig || {valor:0.5, quantidade:0.2, recontagens:0.15, reincidencia:0.15};
  const soma = p.valor+p.quantidade+p.recontagens+p.reincidencia;
  const temaAtivo = localStorage.getItem('ir-app-theme') || 'padrao';
  return `
  ${typeof irRenderProdPessoasPanel==='function' ? irRenderProdPessoasPanel() : ''}
  <div class="panel">
    <h3>Aparência — Tema visual</h3>
    <p class="field-hint" style="margin-bottom:14px;">Experimente os temas e escolha o que preferir — o modo claro/escuro (botão no rodapé do menu) continua funcionando dentro de qualquer um deles.</p>
    <div class="theme-picker-grid">
      ${IR_APP_THEMES.map(t=>`<button type="button" class="theme-picker-card ${temaAtivo===t.key?'active':''}" onclick="irSetAppTheme('${t.key}')">
        <span class="theme-picker-swatch" style="background:${t.swatch};"></span>
        <span class="theme-picker-label">${irEsc(t.label)}</span>
        ${temaAtivo===t.key ? '<span class="theme-picker-check">✓</span>' : ''}
      </button>`).join('')}
    </div>
  </div>
  <div class="panel">
    <h3>Boletim por e-mail — destinatários</h3>
    <p class="field-hint" style="margin-bottom:12px;">Salvos aqui, todo clique em "Report" já abre o rascunho preenchido com esses destinatários — só falta anexar a imagem e enviar.</p>
    <div class="two-col">
      <div><label>Para</label><input type="text" id="ir-cfg-email-para" placeholder="fulano@lojadomecanico.com.br" value="${irEsc((IR.boletimEmail||{}).para||'')}"></div>
      <div><label>Cc (responsáveis)</label><input type="text" id="ir-cfg-email-cc" placeholder="ciclano@lojadomecanico.com.br; beltrano@lojadomecanico.com.br" value="${irEsc((IR.boletimEmail||{}).cc||'')}"></div>
    </div>
    <p class="field-hint" style="margin-top:8px;">Vários endereços: separe por ponto e vírgula ou vírgula.</p>
    <div class="form-actions"><button class="btn btn-primary" onclick="irSalvarBoletimEmailConfig()">Salvar destinatários</button></div>
  </div>
  ${irRenderCiclosConfig()}
  ${irRenderNet410LegendaConfig()}
  ${irRenderNet410PadroesConfig()}`;
}
/* Ciclos gravados na base, com exclusão. Serve pra tirar um ciclo importado por
   engano — enquanto ele existe, entra nas visões por ano e distorce o Net. */
function irRenderCiclosConfig(){
  const ciclos = (IR.ciclos||[]).slice().sort((a,b)=>String(b.dataAbertura||'').localeCompare(String(a.dataAbertura||'')));
  if(!ciclos.length) return '';
  return `<div class="panel">
    <h3>Ciclos gravados</h3>
    <p class="field-hint" style="margin-bottom:12px;">Excluir remove o ciclo e tudo que depende dele — locais congelados, contagens, divergências, indicadores e estoque. Não tem como desfazer; é preciso importar de novo.</p>
    <div class="table-wrap"><table>
      <thead><tr><th>Ciclo</th><th>Abertura</th><th>Término previsto</th><th>Status</th><th></th></tr></thead>
      <tbody>${ciclos.map(c=>`<tr>
        <td><strong>${irEsc(irCicloLabel(c))}</strong>${c.id===(IR.cicloAtivo||{}).id?' <span class="tag tag-orange">ativo</span>':''}</td>
        <td class="mono">${irFmtDate(c.dataAbertura)}</td>
        <td class="mono">${irFmtDate(c.dataPrevistaTermino)}</td>
        <td>${irEsc(c.status||'—')}</td>
        <td>${IR.cicloParaExcluir===c.id
          ? `<button class="btn-link" style="color:var(--danger);font-weight:800;" onclick="irExcluirCicloUI('${irEsc(c.id)}')">Confirmar exclusão</button>
             <button class="btn-link" onclick="irConfirmarExcluirCiclo('${irEsc(c.id)}')">Cancelar</button>`
          : `<button class="btn-link" style="color:var(--danger);" onclick="irConfirmarExcluirCiclo('${irEsc(c.id)}')">Excluir</button>`}</td>
      </tr>`).join('')}</tbody>
    </table></div>
  </div>`;
}
/* Confirmação na própria linha, não no confirm() do navegador: o Chrome oferece
   "não permitir que esta página crie mais diálogos" e, depois disso, todo
   confirm() volta falso — o botão parava de funcionar sem dizer nada. */
function irConfirmarExcluirCiclo(cicloId){
  IR.cicloParaExcluir = IR.cicloParaExcluir===cicloId ? null : cicloId;
  irRenderView();
}
async function irExcluirCicloUI(cicloId){
  const c = (IR.ciclos||[]).find(x=>x.id===cicloId);
  if(!c) return;
  IR.cicloParaExcluir = null;
  try{
    await irDeleteCiclo(cicloId);
    IR.ciclos = await irGetAllCiclos();
    IR.divAnoCache = null;
    if((IR.cicloAtivo||{}).id===cicloId){
      IR.cicloAtivo = IR.ciclos[0] || null;
      if(IR.cicloAtivo) await irLoadCicloData(IR.cicloAtivo.id);
      else { IR.divergencias=[]; IR.locais=[]; IR.contagens=[]; IR.indicadores=null; }
      irRenderCycleBadge();
    }
    irShowToast(irCicloLabel(c)+' excluído.');
    irRenderView();
  }catch(err){
    irShowToast('Falha ao excluir: '+(err && err.message || err), true);
  }
}
/* Meta de produtividade usada na aba Produtividade. Enquanto estiver vazia, a aba
   usa a média da própria equipe como referência e diz isso na tela — meta chutada
   valeria menos que nenhuma. */
function irRenderProdMetaConfig(){
  const m = IR.prodMeta || {};
  return `<div class="panel">
    <h3>Meta de produtividade do inventário</h3>
    <p class="field-hint" style="margin-bottom:12px;">Usada nos cards, no ranking e na capacidade da aba Produtividade. Deixe em branco enquanto a operação não definir a meta — a aba passa a usar a média da equipe como referência, sinalizando que não é meta oficial.</p>
    <div class="two-col">
      <div>
        <label>Meta de locais por homem-hora</label>
        <input type="number" id="ir-prod-meta-hh" min="0" step="0.1" value="${m.locaisPorHH>0?m.locaisPorHH:''}" placeholder="ex.: 12">
      </div>
      <div>
        <label>Jornada considerada (horas/dia)</label>
        <input type="number" id="ir-prod-meta-jornada" min="1" max="24" step="0.5" value="${m.horasDia||8}">
      </div>
    </div>
    <div class="form-actions"><button class="btn btn-primary" onclick="irSalvarProdMetaConfig()">Salvar meta</button></div>
  </div>`;
}
async function irSalvarProdMetaConfig(){
  const raw = document.getElementById('ir-prod-meta-hh').value;
  const locaisPorHH = raw==='' ? null : parseFloat(raw);
  const horasDia = parseFloat(document.getElementById('ir-prod-meta-jornada').value) || 8;
  if(locaisPorHH!==null && !(locaisPorHH>0)){ irShowToast('A meta de locais/homem-hora precisa ser maior que zero (ou vazia).', true); return; }
  const cfg = {locaisPorHH, horasDia};
  await irSaveProdMetaConfig(cfg);
  IR.prodMeta = {key:'prod-meta', ...cfg};
  irShowToast(locaisPorHH===null ? 'Meta removida — a aba volta a usar a média da equipe.' : 'Meta salva.');
  irRenderView();
}
// Padrões de Observação WMS (ex.: "SALDO") que escondem qualquer item que os carregue
// da análise "Por que o Net está distorcido" — diferente do ignorado item por item,
// vale pra qualquer item futuro que carregue esse mesmo tipo de ajuste.
function irRenderNet410PadroesConfig(){
  const lista = (IR.net410Padroes||[]).slice().sort((a,b)=>(a.criadoEm||'').localeCompare(b.criadoEm||''));
  const row = (p)=>`<tr>
    <td class="mono">${irEsc(p.padrao)}</td>
    <td class="field-hint">${p.criadoEm ? new Date(p.criadoEm).toLocaleDateString('pt-BR') : '—'}</td>
    <td><button class="btn-link" onclick="irRemoverNet410PadraoUI('${irEsc(p.id)}')">Remover</button></td>
  </tr>`;
  return `<div class="panel">
    <h3>Padrões de Observação ignorados na análise do Net</h3>
    <p class="field-hint" style="margin-bottom:12px;">Qualquer item com esse trecho na Observação WMS de algum movimento fica fora da análise "Por que o Net está distorcido", em qualquer mês — útil pra tipos de ajuste recorrentes (ex.: "SALDO INCLUIDO INDEVIDAMENTE...") que aparecem em itens diferentes com o tempo.</p>
    <div class="form-actions" style="margin-bottom:12px;">
      <input type="text" id="ir-net410-padrao-novo" placeholder="Ex.: SALDO" style="max-width:280px;">
      <button class="btn btn-secondary" onclick="irAdicionarNet410Padrao()">Adicionar padrão</button>
    </div>
    ${lista.length ? `<div class="table-wrap"><table>
      <thead><tr><th>Trecho da Observação</th><th>Adicionado em</th><th></th></tr></thead>
      <tbody>${lista.map(row).join('')}</tbody>
    </table></div>` : `<p class="field-hint">Nenhum padrão cadastrado.</p>`}
  </div>`;
}
// Itens ignorados na análise "Por que o Net está distorcido" — marcados manualmente
// no painel de Divergências quando o motivo já é conhecido. Aqui dá pra ver a lista
// completa e trazer o item de volta pra análise a qualquer momento.
function irRenderNet410IgnoradosConfig(){
  const lista = (IR.net410Ignorados||[]).slice().sort((a,b)=>(a.criadoEm||'').localeCompare(b.criadoEm||''));
  const row = (i)=>`<tr>
    <td class="mono">${irEsc(i.item)}</td>
    <td>${irEsc(i.nome||'—')}</td>
    <td class="field-hint">${i.criadoEm ? new Date(i.criadoEm).toLocaleDateString('pt-BR') : '—'}</td>
    <td><button class="btn-link" onclick="irRestaurarNet410Item('${irEsc(i.item)}')">Restaurar</button></td>
  </tr>`;
  return `<div class="panel">
    <h3>Itens ignorados na análise do Net</h3>
    <p class="field-hint" style="margin-bottom:12px;">Itens marcados como "já sei o motivo" no painel "Por que o Net está distorcido" — ficam fora dos rankings e da cobertura até você restaurar aqui.</p>
    ${lista.length ? `<div class="table-wrap"><table>
      <thead><tr><th>Item</th><th>Descrição</th><th>Ignorado em</th><th></th></tr></thead>
      <tbody>${lista.map(row).join('')}</tbody>
    </table></div>` : `<p class="field-hint">Nenhum item ignorado.</p>`}
  </div>`;
}
async function irRestaurarNet410Item(item){
  await irRemoverNet410Ignorado(item);
  IR.net410Ignorados = await irGetNet410IgnoradosAll();
  irRenderView();
}
// Legenda de motivos da 410 (AIR/ADE/LOJA/...) — editável aqui em vez de fixa no
// código, pra dar conta de motivo novo ou mudança de classificação sem precisar
// mexer em código. "Considera no Net" só vale a partir do próximo processamento da
// QRY410 (é usado durante a importação); o nome/legenda já atualiza na hora nos
// painéis que buscam ao vivo (ex.: "Motivo principal" em Divergências).
function irRenderNet410LegendaConfig(){
  const lista = (IR.net410Legenda||[]).slice().sort((a,b)=>a.id.localeCompare(b.id));
  const row = (l)=>`<tr>
    <td class="mono">${irEsc(l.id)}</td>
    <td><input type="text" value="${irEsc(l.legenda)}" onchange="irSetLegenda410Campo('${irEsc(l.id)}','legenda',this.value)"></td>
    <td style="text-align:center;"><input type="checkbox" ${l.considerarNet?'checked':''} onchange="irSetLegenda410Campo('${irEsc(l.id)}','considerarNet',this.checked)"></td>
    <td style="text-align:center;"><input type="checkbox" ${irLegendaValidar(l)?'checked':''} ${l.considerarNet?'':'disabled'} onchange="irSetLegenda410Campo('${irEsc(l.id)}','validar',this.checked)"></td>
    <td><button class="btn-link" onclick="irRemoverLegenda410('${irEsc(l.id)}')">Remover</button></td>
  </tr>`;
  return `<div class="panel">
    <h3>Legenda de motivos da QRY410</h3>
    <p class="field-hint" style="margin-bottom:12px;">Mapeia o código no início da "Observação WMS" (ex.: AIR, ADE, LOJA) pro nome exibido nos painéis de Net, e se esse motivo entra no cálculo do Net. Código não listado aqui conta como "considera no Net" por padrão. "Considera no Net" só vale a partir da próxima vez que reimportar a QRY410.</p>
    <div class="table-wrap"><table>
      <thead><tr><th>Código</th><th>Legenda</th><th style="text-align:center;">Considera no Net</th><th style="text-align:center;">Validar ofensores</th><th></th></tr></thead>
      <tbody>${lista.map(row).join('')}</tbody>
    </table></div>
    <div class="two-col" style="margin-top:14px;">
      <div><label>Novo código</label><input type="text" id="ir-cfg-legenda-id" placeholder="Ex.: XYZ" style="text-transform:uppercase;"></div>
      <div><label>Legenda</label><input type="text" id="ir-cfg-legenda-nome" placeholder="Ex.: Motivo Novo"></div>
    </div>
    <div class="form-actions"><button class="btn btn-secondary" onclick="irAdicionarLegenda410()">Adicionar código</button></div>
  </div>`;
}
async function irSetLegenda410Campo(id, campo, valor){
  const item = (IR.net410Legenda||[]).find(l=>l.id===id);
  if(!item) return;
  item[campo] = valor;
  await irSaveNet410LegendaItem({...item});
  IR._caCache = null;
  irShowToast('Legenda salva.');
  if(campo==='considerarNet') irRenderView();
}
async function irRemoverLegenda410(id){
  IR.net410Legenda = (IR.net410Legenda||[]).filter(l=>l.id!==id);
  await irDeleteNet410LegendaItem(id);
  irRenderView();
}
async function irAdicionarLegenda410(){
  const id = document.getElementById('ir-cfg-legenda-id').value.trim().toUpperCase();
  const nome = document.getElementById('ir-cfg-legenda-nome').value.trim();
  if(!id){ irShowToast('Informe o código.', true); return; }
  if((IR.net410Legenda||[]).some(l=>l.id===id)){ irShowToast('Esse código já existe.', true); return; }
  const item = {id, legenda:nome, considerarNet:true};
  IR.net410Legenda = [...(IR.net410Legenda||[]), item];
  await irSaveNet410LegendaItem(item);
  irRenderView();
}
async function irSalvarPrioridadeConfig(){
  const valor = parseFloat(document.getElementById('ir-cfg-valor').value)/100;
  const quantidade = parseFloat(document.getElementById('ir-cfg-qtd').value)/100;
  const recontagens = parseFloat(document.getElementById('ir-cfg-reconta').value)/100;
  const reincidencia = parseFloat(document.getElementById('ir-cfg-reinc').value)/100;
  const soma = valor+quantidade+recontagens+reincidencia;
  if(Math.abs(soma-1)>0.01){ irShowToast('A soma dos pesos precisa ser 100% (atual: '+(soma*100).toFixed(0)+'%).', true); return; }
  const pesos = {valor, quantidade, recontagens, reincidencia};
  await irSavePrioridadeConfig(pesos);
  IR.prioridadeConfig = {key:'pesos', ...pesos};
  irShowToast('Pesos salvos. Serão aplicados no próximo processamento de ciclo.');
}
async function irSalvarBoletimEmailConfig(){
  const para = document.getElementById('ir-cfg-email-para').value.trim();
  const cc = document.getElementById('ir-cfg-email-cc').value.trim();
  const cfg = {para, cc};
  await irSetConfig('boletim-email', cfg);
  IR.boletimEmail = cfg;
  irShowToast('✓ Destinatários do boletim salvos.');
}

/* ============================================================
   DASHBOARD · SEÇÃO PRODUTIVIDADE (modelos PX1–PX8)
   Tudo sai das contagens do ciclo ativo, com as MESMAS regras da aba
   Produtividade: irProdContagensBase (AIR, rodada física, com usuário e
   início) e irCalcProdAnalitica (homem-hora = blocos de hora com contagem).
   O ciclo inteiro, sem os filtros da aba. Calculado uma vez e guardado
   enquanto as contagens não mudam.
   ============================================================ */
const IR_DP_SEM = ['dom','seg','ter','qua','qui','sex','sáb'];
function irDpDiaSem(dia){ return new Date(dia+'T00:00:00').getDay(); }
function irDpDiaRot(dia){ return new Date(dia+'T00:00:00').toLocaleDateString('pt-BR',{day:'2-digit',month:'2-digit'}); }
function irDpMin(iso){ return new Date(iso).getTime()/60000; }
/* Filtro de data da Produtividade (topo da tela). Abre em ONTEM (irProdOntemIni). */
function irSetProdData(campo, v){
  IR.prodFilters[campo] = v||'';
  if(IR.prodFilters.de && IR.prodFilters.ate && IR.prodFilters.de > IR.prodFilters.ate){
    if(campo==='de') IR.prodFilters.ate = IR.prodFilters.de; else IR.prodFilters.de = IR.prodFilters.ate;
  }
  irRenderView();
}
function irSyncProdDatas(){
  const de = document.getElementById('prodDataDe'), ate = document.getElementById('prodDataAte');
  if(de && de.value !== (IR.prodFilters.de||'')) de.value = IR.prodFilters.de||'';
  if(ate && ate.value !== (IR.prodFilters.ate||'')) ate.value = IR.prodFilters.ate||'';
  irRenderMonthFilter();
}
function irDashProdDados(){
  const cid = (IR.cicloAtivo||{}).id;
  if(!cid || IR._cicloPesadoId !== cid) return null;
  const chave = cid+'|'+IR.contagens.length+'|'+(IR.prodFilters.de||'')+'|'+(IR.prodFilters.ate||'')+'|'+IR._prodExclVer;
  if(IR._dpCache && IR._dpCache.k===chave) return IR._dpCache.r;
  // A 1ª rodada é o sistema: só rodada física (2 em diante) conta como produção.
  const ate = IR.prodFilters.ate||'';
  const diaDe = c=> (c.dataFimContagem || c.dataInicioContagem || '').slice(0,10);
  const tudo = irProdContagensBase(false).filter(c=>c.idConferencia>=2 && (!ate || diaDe(c)<=ate));
  const base = irProdContagensBase(true).filter(c=>c.idConferencia>=2);
  const a = irCalcProdAnalitica(base);
  const meta = irProdMetaLocaisHH(a);
  const assert = irAssertividade();
  const assertPor = new Map(((assert&&assert.lista)||[]).map(p=>[p.usuario, p]));

  const porUD = new Map();   // usuario|dia -> {locais:Set, blocos:Set}   (tendência)
  const porDia = new Map();  // dia -> {locais:Set, pessoas:Set}          (tendência)
  const sessoes = new Map(); // usuario|dia -> Map(local|rodada -> [ini, fim])
  for(const c of tudo){
    const ref = c.dataFimContagem || c.dataInicioContagem;
    if(!ref) continue;
    const dia = ref.slice(0,10);
    const kUD = c.usuario+'|'+dia;
    let ud = porUD.get(kUD); if(!ud){ ud = {locais:new Set(), blocos:new Set()}; porUD.set(kUD, ud); }
    ud.locais.add(c.local); ud.blocos.add(ref.slice(0,13));
    let pd = porDia.get(dia); if(!pd){ pd = {locais:new Set(), pessoas:new Set()}; porDia.set(dia, pd); }
    pd.locais.add(c.local); pd.pessoas.add(c.usuario);
    if(c.dataInicioContagem && c.dataFimContagem && c.dataInicioContagem.slice(0,10)===dia){
      let su = sessoes.get(kUD); if(!su){ su = new Map(); sessoes.set(kUD, su); }
      const ks = c.local+'|'+c.idConferencia;
      const ini = irDpMin(c.dataInicioContagem), fim = irDpMin(c.dataFimContagem);
      if(fim>=ini){
        const s = su.get(ks);
        if(!s) su.set(ks, [ini, fim]); else { s[0] = Math.min(s[0], ini); s[1] = Math.max(s[1], fim); }
      }
    }
  }
  const calor = new Map();   // dow|hora -> Set(usuario|dia|local)          (período)
  const diasPer = new Set();
  for(const c of base){
    const ref = c.dataFimContagem || c.dataInicioContagem;
    if(!ref) continue;
    const dia = ref.slice(0,10), hora = parseInt(ref.slice(11,13),10);
    diasPer.add(dia);
    const kc = irDpDiaSem(dia)+'|'+hora;
    let sc = calor.get(kc); if(!sc){ sc = new Set(); calor.set(kc, sc); }
    sc.add(c.usuario+'|'+dia+'|'+c.local);
  }
  const dias = Array.from(diasPer).sort();          // dias do período
  const diasTend = Array.from(porDia.keys()).sort(); // até a data final
  const diasPorDow = new Map();
  for(const d of dias){ const w = irDpDiaSem(d); diasPorDow.set(w, (diasPorDow.get(w)||0)+1); }
  const r = {a, base, meta, assertPor, porUD, porDia, dias, diasTend, calor, diasPorDow, sessoes};
  IR._dpCache = {k:chave, r};
  return r;
}
/* Período do filtro do topo, em letra pequena no canto de cada quadro. */
function irDpPeriodoTxt(){
  const {de, ate} = IR.prodFilters||{};
  const f = x=> x.slice(8,10)+'/'+x.slice(5,7);
  const sem = x=> ['dom','seg','ter','qua','qui','sex','sáb'][new Date(x+'T12:00:00').getDay()];
  if(de && ate) return de===ate ? f(de)+' · '+sem(de) : f(de)+' – '+f(ate);
  if(de) return 'desde '+f(de);
  if(ate) return 'até '+f(ate);
  return 'ciclo inteiro';
}
function irDpPainel(titulo, leg, corpo, extra){
  return `<div class="panel dp-panel"${extra||''}>
    <div class="dx-panel-h"><h3>${titulo}</h3><div class="dp-h-dir">${leg?`<div class="cmp-legend">${leg}</div>`:''}<span class="dp-per">${irDpPeriodoTxt()}</span></div></div>
    ${corpo}
  </div>`;
}
function irDpKpi(rot, val, sub, cls){
  return `<div class="as-kpi"><span>${rot}</span><b class="${cls||''}">${val}</b><small>${sub||''}</small></div>`;
}
function irDpLeg(cor, txt, linha){
  return `<span>${linha?`<span class="dx-meta-leg" style="border-color:${cor}"></span>`:`<span class="cmp-dot" style="background:${cor};"></span>`}${txt}</span>`;
}
const IR_DP_MIN_HH = 0; // sem trava: todo mundo que contou aparece
const IR_DP_POUCO_H = 2; // menos que isso: fica no fim da lista, em cinza, "pouco tempo"

/* PX1 — locais por hora-homem, por colaborador */
function irDpRanking(d){
  const todos = d.a.colaboradores.filter(c=>c.horasHomem>IR_DP_MIN_HH).sort((x,y)=>y.locaisHora-x.locaisHora);
  const lista = todos.filter(c=>c.horasHomem>=IR_DP_POUCO_H).concat(todos.filter(c=>c.horasHomem<IR_DP_POUCO_H));
  if(!lista.length) return irDpPainel('Produtividade por colaborador','', '<p class="field-hint">Sem horas de contagem suficientes no período escolhido.</p>');
  const metaV = d.meta.valor||0;
  const mx = Math.max(metaV*1.15, ...lista.map(c=>c.locaisHora));
  const lin = (c,i)=>{ const pouco = c.horasHomem<IR_DP_POUCO_H; return `<div class="dp-rk${pouco?' pouco':''}" title="${irEsc(c.usuario)}: ${irFmtInt(c.locais)} locais em ${irFmtNum(c.horasHomem,1)} h${pouco?' — pouco tempo contando, fora do ranking':''}">
      <span class="as-pos">${pouco?'–':i+1}</span><span class="as-nome">${irEsc(irProdNome(c.usuario))}${pouco?' <em class="dp-pouco" title="Menos de 2 h contando: fora do ranking">&lt; 2 h</em>':''}</span>
      <div class="dp-rk-bar"><i class="${!pouco && c.locaisHora>=metaV?'ok':''}" style="width:${(c.locaisHora/mx*100).toFixed(1)}%"></i>${metaV?`<em style="left:${(metaV/mx*100).toFixed(1)}%"></em>`:''}</div>
      <span class="as-qt">${irFmtNum(c.locaisHora,1)} <small>locais/h</small></span>
      <span class="as-qt">${c.horasHomem<IR_DP_POUCO_H ? irFmtNum(c.horasHomem,1) : irFmtInt(c.horasHomem)} <small>h</small></span>
    </div>`; };
  const m = lista[0];
  return irDpPainel('Produtividade por colaborador',
    irDpLeg('var(--dx-local,#001A72)','acima da meta')+irDpLeg('#9AA3BF','abaixo')+irDpLeg('var(--orange)', (d.meta.origem==='cadastrada'?'meta ':'média ')+irFmtNum(metaV,1)+'/h', true),
    `<div class="as-topo">
      ${irDpKpi('Média da equipe', irFmtNum(d.a.locaisHora,1)+' <small>locais/h</small>', d.meta.origem==='cadastrada'?'meta '+irFmtNum(metaV,1)+' locais/h':'sem meta cadastrada')}
      ${irDpKpi('Mais rápido', irEsc(irProdNome(m.usuario)), irFmtNum(m.locaisHora,1)+' locais/h · '+irFmtInt(m.horasHomem)+' h contando')}
      ${irDpKpi('Horas contando no período', irFmtInt(d.a.horasHomem)+' h', irFmtInt(d.a.colaboradores.length)+' colaboradores')}
    </div>
    <div class="as-lista">${lista.map(lin).join('')}</div>`);
}

/* PX2 — velocidade × assertividade (bolhas) */
function irDpDispersao(d){
  const pts = d.a.colaboradores.filter(c=>c.horasHomem>IR_DP_MIN_HH && d.assertPor.has(c.usuario))
    .map(c=>({n:irProdNome(c.usuario), v:c.locaisHora, a:d.assertPor.get(c.usuario).pct, h:c.horasHomem}));
  if(!pts.length) return irDpPainel('Velocidade × assertividade','', '<p class="field-hint">Sem colaboradores com horas suficientes no período escolhido.</p>');
  const metaV = d.meta.valor||0, metaA = IR_META_ACURACIA;
  const svg = W=>{
    const H = 420, pl = 52, pr = 20, pt = 30, pb = 40;
    const hMax = Math.max(...pts.map(p=>p.h));
    const raio = p=> 6 + 13*Math.sqrt(p.h/hMax);
    const rMax = Math.max(...pts.map(raio));
    // A área útil desconta o maior raio em cada borda: nenhuma bolha encosta ou passa do quadro.
    const x0 = pl + rMax, x1 = W - pr - rMax, y0 = pt + rMax, y1 = H - pb - rMax;
    const vMaxD = Math.max(metaV, ...pts.map(p=>p.v)), vMinD = Math.min(metaV, ...pts.map(p=>p.v));
    const passoV = vMaxD-vMinD > 40 ? 10 : 5;
    const vMax = Math.ceil(vMaxD/passoV)*passoV, vMin = Math.max(0, Math.floor(vMinD/passoV)*passoV);
    const aMin = Math.max(0, Math.floor(Math.min(metaA-0.02, ...pts.map(p=>p.a))*100)/100);
    const x = v=> x0 + (v-vMin)/((vMax-vMin)||1)*(x1-x0);
    const y = v=> y0 + (1-v)/((1-aMin)||1)*(y1-y0);
    let s = `<svg width="${W}" height="${H}" style="display:block;overflow:hidden">`;
    s += `<rect x="${x(metaV)}" y="${pt}" width="${Math.max(0,W-pr-x(metaV))}" height="${Math.max(0,y(metaA)-pt)}" fill="var(--success)" fill-opacity=".09"/>`;
    s += `<rect x="${pl}" y="${y(metaA)}" width="${Math.max(0,x(metaV)-pl)}" height="${Math.max(0,H-pb-y(metaA))}" fill="var(--danger)" fill-opacity=".08"/>`;
    s += `<line x1="${x(metaV)}" x2="${x(metaV)}" y1="${pt}" y2="${H-pb}" stroke="var(--orange)" stroke-dasharray="5 4"/>`;
    s += `<line x1="${pl}" x2="${W-pr}" y1="${y(metaA)}" y2="${y(metaA)}" stroke="var(--orange)" stroke-dasharray="5 4"/>`;
    s += `<line x1="${pl}" x2="${W-pr}" y1="${H-pb}" y2="${H-pb}" stroke="var(--line)"/>`;
    for(let k=0;k<=4;k++){ const v = aMin+(1-aMin)*k/4; s += `<text x="${pl-8}" y="${y(v)+4}" font-size="11" text-anchor="end" style="fill:var(--ink-soft)">${irFmtNum(v*100,0)}%</text>`; }
    for(let v=vMin; v<=vMax+0.001; v+=passoV){ s += `<text x="${x(v)}" y="${H-pb+18}" font-size="11" text-anchor="middle" style="fill:var(--ink-soft)">${irFmtNum(v,0)}</text>`; }
    s += `<text x="${W-pr}" y="${H-4}" font-size="11" text-anchor="end" style="fill:var(--ink-soft)">locais por hora →</text>`;
    // Nome das zonas fora da área dos pontos (faixa de cima), para nunca ficar por baixo de uma bolha.
    s += `<text x="${W-pr}" y="16" font-size="12" font-weight="800" text-anchor="end" style="fill:var(--success)">RÁPIDO E CERTO ↘</text>`;
    s += `<text x="${pl}" y="16" font-size="12" font-weight="800" style="fill:var(--danger)">↙ DEVAGAR E ERRANDO</text>`;
    const circ = pts.map(p=>({p, cx:x(p.v), cy:y(p.a), r:raio(p)}));
    const caixas = [];
    const bate = (b)=> b.x<pl || b.x+b.w>W-pr || b.y<pt || b.y+b.h>H-pb
      || caixas.some(o=> b.x<o.x+o.w && b.x+b.w>o.x && b.y<o.y+o.h && b.y+b.h>o.y)
      || circ.some(c=>{ const nx = Math.max(b.x, Math.min(c.cx, b.x+b.w)), ny = Math.max(b.y, Math.min(c.cy, b.y+b.h)); return (nx-c.cx)**2+(ny-c.cy)**2 < (c.r+1)**2; });
    let bolhas = '', rotulos = '';
    circ.sort((p,q)=>q.r-p.r).forEach(c=>{
      const cor = c.p.a<metaA ? 'var(--danger)' : (c.p.v>=metaV ? 'var(--success)' : 'var(--dx-local,#001A72)');
      bolhas += `<g><title>${irEsc(c.p.n)} · ${irFmtNum(c.p.v,1)} locais/h · ${irFmtPct(c.p.a)} certo · ${irFmtInt(c.p.h)} h</title><circle cx="${c.cx}" cy="${c.cy}" r="${c.r}" fill="${cor}" fill-opacity=".85" stroke="var(--surface)" stroke-width="2"/></g>`;
    });
    circ.slice().sort((p,q)=>p.cy-q.cy).forEach(c=>{
      const w = c.p.n.length*6.9 + 4, h = 14;
      const opc = [];
      for(const dy of [0, -16, 16, -30, 30]){
        opc.push({x:c.cx+c.r+4, y:c.cy-h/2+dy, a:'start'});
        opc.push({x:c.cx-c.r-4-w, y:c.cy-h/2+dy, a:'end'});
      }
      const ok = opc.find(o=>!bate({x:o.x, y:o.y, w, h}));
      if(!ok) return; // sem espaço: o nome fica no balão ao passar o mouse
      caixas.push({x:ok.x, y:ok.y, w, h});
      const tx = ok.a==='start' ? ok.x : ok.x+w;
      rotulos += `<text x="${tx.toFixed(1)}" y="${(ok.y+h-3).toFixed(1)}" font-size="11" font-weight="700" text-anchor="${ok.a}" style="fill:var(--ink)">${irEsc(c.p.n)}</text>`;
    });
    return s+bolhas+rotulos+'</svg>';
  };
  return irDpPainel('Velocidade × assertividade',
    irDpLeg('var(--success)','rápido e certo')+irDpLeg('var(--dx-local,#001A72)','certo, abaixo do ritmo')+irDpLeg('var(--danger)','abaixo de '+irFmtNum(metaA*100,0)+'%')+'<span>tamanho = horas contando</span>',
    irFluid('dpDisp', svg, 420));
}

/* PX3 — mapa de calor dia da semana × hora */
function irDpCalor(d){
  const horas = []; for(let h=IR_HORA_INICIO; h<=IR_HORA_FIM; h++) horas.push(h);
  const dows = [1,2,3,4,5,6,0].filter(w=>d.diasPorDow.get(w));
  if(!dows.length) return irDpPainel('Pico','', '<p class="field-hint">Sem contagens no período escolhido.</p>');
  const val = (w,h)=> (d.calor.get(w+'|'+h)||{size:0}).size / (d.diasPorDow.get(w)||1);
  let mx = 0; const porHora = horas.map(h=>dows.reduce((s,w)=>s+val(w,h),0));
  dows.forEach(w=>horas.forEach(h=>{ mx = Math.max(mx, val(w,h)); }));
  const porDow = dows.map(w=>({w, t:horas.reduce((s,h)=>s+val(w,h),0)}));
  const pico = horas[porHora.indexOf(Math.max(...porHora))];
  const melhorDow = porDow.slice().sort((p,q)=>q.t-p.t)[0];
  const ativas = horas.filter((h,i)=>porHora[i]>0);
  const fraca = ativas.length ? ativas.reduce((b,h)=> porHora[horas.indexOf(h)] < porHora[horas.indexOf(b)] ? h : b, ativas[0]) : null;
  const CORES = ['#FE5000','#001A72','#3A5BD9','#1E8E4E','#C8361B','#E8A33D','#8A6FD1'];
  const cor = i=> CORES[i % CORES.length];
  const um = dows.length===1;
  const svg = W=>{
    const H = 260, pl = 40, pr = 14, pt = 24, pb = 28;
    const hi = (mx||1)*1.18;
    const x = i=> pl + (W-pl-pr) * (horas.length>1 ? i/(horas.length-1) : .5);
    const y = v=> pt + (1 - v/hi) * (H-pt-pb);
    let g = `<svg width="${W}" height="${H}" style="display:block">`;
    for(let k=0;k<=4;k++){ const v = hi*k/4; g += `<line x1="${pl}" x2="${W-pr}" y1="${y(v)}" y2="${y(v)}" style="stroke:var(--line)" stroke-opacity=".7"/><text x="${pl-6}" y="${y(v)+4}" font-size="10" text-anchor="end" style="fill:var(--ink-soft)">${irFmtNum(v,0)}</text>`; }
    const iPico = horas.indexOf(pico);
    g += `<line x1="${x(iPico)}" x2="${x(iPico)}" y1="${pt-6}" y2="${H-pb}" stroke="#FE5000" stroke-dasharray="4 4" stroke-opacity=".55"/>`;
    horas.forEach((h,i)=>{ g += `<text x="${x(i)}" y="${H-8}" font-size="10.5" font-weight="${h===pico?800:500}" text-anchor="middle" style="fill:${h===pico?'var(--ink)':'var(--ink-soft)'}">${String(h).padStart(2,'0')}h</text>`; });
    dows.forEach((w,di)=>{
      const c = cor(di);
      const pts = horas.map((h,i)=>[x(i), y(val(w,h)), val(w,h), h]);
      const d = pts.map((p,i)=>(i?'L':'M')+p[0].toFixed(1)+','+p[1].toFixed(1)).join(' ');
      if(um) g += `<path d="${d} L${pts[pts.length-1][0].toFixed(1)},${y(0)} L${pts[0][0].toFixed(1)},${y(0)} Z" fill="${c}" fill-opacity=".08"/>`;
      g += `<path d="${d}" fill="none" stroke="${c}" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round"/>`;
      pts.forEach(p=>{
        g += `<g><title>${IR_DP_SEM[w].toUpperCase()} ${String(p[3]).padStart(2,'0')}h: ${irFmtNum(p[2],0)} locais (média por dia)</title><circle cx="${p[0]}" cy="${p[1]}" r="${p[3]===pico&&um?5:3.5}" style="fill:var(--surface)" stroke="${c}" stroke-width="2"/></g>`;
        if(um && p[2]>0) g += `<text x="${p[0]}" y="${p[1]-9}" font-size="10.5" font-weight="800" text-anchor="middle" fill="${p[3]===pico?'#FE5000':'var(--ink)'}">${irFmtNum(p[2],0)}</text>`;
      });
    });
    return g + '</svg>';
  };
  const leg = (um ? '' : dows.map((w,i)=>irDpLeg(cor(i), IR_DP_SEM[w].toUpperCase(), true)).join('')) + '<span>locais por hora · média por dia</span>';
  return irDpPainel('Pico', leg,
    `<div class="as-topo">
      ${irDpKpi('Horário de pico', String(pico).padStart(2,'0')+'h', irFmtNum(Math.max(...porHora)/dows.length,0)+' locais em média por dia')}
      ${irDpKpi('Dia da semana mais forte', IR_DP_SEM[melhorDow.w].toUpperCase(), irFmtNum(melhorDow.t,0)+' locais em média')}
      ${fraca!=null?irDpKpi('Horário mais fraco', String(fraca).padStart(2,'0')+'h', 'entre as horas com contagem'):''}
    </div>
    ${irFluid('dpPico', svg, 260)}`);
}

/* PX4 — linha do tempo do último dia com contagem */
/* Filtro "Equipe" (Turno do dia e Hora a hora): quem aparece. Vale enquanto a
   página está aberta e fica guardado no aparelho. */
IR.dpEquipeOff = IR.dpEquipeOff || (()=>{ try{ return new Set(JSON.parse(localStorage.getItem('ir-dp-equipe-off')||'[]')); }catch(e){ return new Set(); } })();
function irDpEquipeSalvar(){ try{ localStorage.setItem('ir-dp-equipe-off', JSON.stringify(Array.from(IR.dpEquipeOff))); }catch(e){} }
function irDpEquipeToggle(u, on){
  if(u==='*'){ if(on) IR.dpEquipeOff = new Set(); else IR.dpEquipeOff = new Set(IR._dpEquipeTodos||[]); }
  else if(on) IR.dpEquipeOff.delete(u); else IR.dpEquipeOff.add(u);
  irDpEquipeSalvar(); irRenderView();
}
function irDpEquipeFiltro(usuarios){
  IR._dpEquipeTodos = usuarios.slice();
  const ops = usuarios.slice().sort((a,b)=>irProdNome(a).localeCompare(irProdNome(b))).map(u=>({v:u, t:irProdNome(u), c:'', on:!IR.dpEquipeOff.has(u)}));
  const n = ops.filter(o=>o.on).length;
  return `<div class="dp-eqf">${irMsDrop('msDpEquipe', 'Equipe', ops, 'irDpEquipeToggle', {resumo: n===ops.length ? 'Todos' : n+' de '+ops.length})}</div>`;
}
const irDpHHMM = m=>{ const t = new Date(m*60000); return String(t.getHours()).padStart(2,'0')+':'+String(t.getMinutes()).padStart(2,'0'); };
function irDpTurno(d){
  const dia = d.dias[d.dias.length-1];
  if(!dia) return irDpPainel('Tempo de Ociosidade','', '<p class="field-hint">Sem contagens no período escolhido.</p>');
  const todas = [];
  for(const [k, su] of d.sessoes){
    const [u, dd] = k.split('|');
    if(dd!==dia) continue;
    const iv = Array.from(su.values()).sort((p,q)=>p[0]-q[0]);
    const m = [];
    for(const s of iv){ const ult = m[m.length-1]; if(ult && s[0] <= ult[1]+2) ult[1] = Math.max(ult[1], s[1]); else m.push([s[0], s[1]]); }
    if(!m.length) continue;
    const contando = m.reduce((t,s)=>t+(s[1]-s[0]),0);
    const turno = m[m.length-1][1]-m[0][0];
    todas.push({u, m, contando, turno, locais:iv.length, base0:irDpMin(dia+'T00:00:00')});
  }
  if(!todas.length) return irDpPainel('Tempo de Ociosidade','', '<p class="field-hint">Sem horários de início e fim no último dia.</p>');
  const filtro = irDpEquipeFiltro(todas.map(l=>l.u));
  const linhas = todas.filter(l=>!IR.dpEquipeOff.has(l.u)).sort((p,q)=>q.contando-p.contando);
  let hIni = 24, hFim = 0;
  linhas.forEach(l=>{ hIni = Math.min(hIni, Math.floor((l.m[0][0]-l.base0)/60)); hFim = Math.max(hFim, Math.ceil((l.m[l.m.length-1][1]-l.base0)/60)); });
  if(!linhas.length){ hIni = 8; hFim = 18; }
  hFim = Math.max(hFim, hIni+1);
  const xp = (min,b0)=> ((min-b0)/60 - hIni)/(hFim-hIni)*100;
  const horas = []; for(let h=hIni; h<=hFim; h++) horas.push(h);
  const grade = horas.map(h=>`<b style="left:${((h-hIni)/(hFim-hIni)*100).toFixed(2)}%"></b>`).join('')
    + horas.slice(0,-1).map(h=>`<b class="meia" style="left:${((h+0.5-hIni)/(hFim-hIni)*100).toFixed(2)}%"></b>`).join('')
    // linhas de 10 em 10 minutos (as de :30 já estão acima)
    + horas.slice(0,-1).flatMap(h=>[10,20,40,50].map(mi=>`<b class="min" style="left:${((h+mi/60-hIni)/(hFim-hIni)*100).toFixed(3)}%"></b>`)).join('');
  const lin = l=>{ const parado = l.turno>0 ? 1-l.contando/l.turno : 0;
    return `<div class="dp-tl">
      <span class="as-nome">${irEsc(irProdNome(l.u))}</span>
      <div class="dp-tl-trilho">${grade}${l.m.map(s=>`<i style="left:${xp(s[0],l.base0).toFixed(3)}%;width:${Math.max(0.15, xp(s[1],l.base0)-xp(s[0],l.base0)).toFixed(3)}%" title="${irDpHHMM(s[0])}–${irDpHHMM(s[1])} · ${irFmtInt(Math.max(1,Math.round(s[1]-s[0])))} min"></i>`).join('')}</div>
      <span class="as-qt">${irDpHHMM(l.m[0][0])}</span>
      <span class="as-qt">${irDpHHMM(l.m[l.m.length-1][1])}</span>
      <span class="as-qt">${Math.floor(l.contando/60)}h${String(Math.round(l.contando%60)).padStart(2,'0')}</span>
      <span class="as-pct ${parado>0.25?'bad':''}">${irFmtPct(parado)}</span>
    </div>`; };
  return irDpPainel('Tempo de Ociosidade', filtro + irDpLeg('var(--dx-local,#001A72)','contando')+irDpLeg('var(--surface2)','sem local aberto'),
    `<div class="dp-tl dp-tl-eixo"><span></span><div class="dp-tl-horas">${horas.map(h=>`<span style="left:${((h-hIni)/(hFim-hIni)*100).toFixed(2)}%">${String(h).padStart(2,'0')}h</span>`).join('')}</div><span class="as-qt"><small>início</small></span><span class="as-qt"><small>fim</small></span><span class="as-qt"><small>contando</small></span><span class="as-qt"><small>parado</small></span></div>
     <div class="as-lista dp-tl-lista">${linhas.map(lin).join('') || '<p class="field-hint">Ninguém marcado no filtro Equipe.</p>'}</div>`);
}

/* Produtividade hora a hora: colaboradores nas linhas, horas nas colunas; em cada
   quadro, locais, peças ou valor contados naquela hora (filtro discreto no
   cabeçalho). Mesmo filtro Equipe do Turno. Valor = peças × preço do item no ciclo. */
IR.dpHHMet = IR.dpHHMet || 'locais';
function irDpHHSetMet(m){ IR.dpHHMet = m; irRenderView(); }
function irDpPrecoItens(){
  const n = (IR.divergencias||[]).length;
  if(IR._dpPreco && IR._dpPreco.n===n && IR._dpPreco.c===(IR.cicloAtivo||{}).id) return IR._dpPreco.m;
  const m = new Map();
  for(const d of (IR.divergencias||[])){
    const p = d.precoUnitario || (d.qtdeSistema ? (d.vlSistema||0)/d.qtdeSistema : 0);
    if(p && !m.has(d.item)) m.set(d.item, p);
  }
  IR._dpPreco = {n, c:(IR.cicloAtivo||{}).id, m};
  return m;
}
function irDpHoraHora(d){
  const horas = []; for(let h=IR_HORA_INICIO; h<=IR_HORA_FIM; h++) horas.push(h);
  const met = IR.dpHHMet;
  const preco = met==='valor' ? irDpPrecoItens() : null;
  const por = new Map(); // usuario -> Map(hora -> {loc:Set, pc, vl})
  for(const c of d.base){
    const ref = c.dataFimContagem || c.dataInicioContagem; if(!ref || !c.usuario) continue;
    const h = parseInt(ref.slice(11,13),10); if(!(h>=IR_HORA_INICIO && h<=IR_HORA_FIM)) continue;
    let mu = por.get(c.usuario); if(!mu){ mu = new Map(); por.set(c.usuario, mu); }
    let g = mu.get(h); if(!g){ g = {loc:new Set(), pc:0, vl:0}; mu.set(h, g); }
    g.loc.add(c.local+'|'+ref.slice(0,10)+'|'+c.idConferencia);
    g.pc += (c.qtFis||0);
    if(preco) g.vl += (c.qtFis||0) * (preco.get(c.item)||0);
  }
  if(!por.size) return irDpPainel('Produtividade hora a hora','', '<p class="field-hint">Sem contagens no período escolhido.</p>');
  const filtro = irDpEquipeFiltro(Array.from(por.keys()));
  const val = g=> !g ? 0 : (met==='locais' ? g.loc.size : (met==='pecas' ? g.pc : g.vl));
  const fmt = v=> !v ? '' : (met==='valor' ? irFmtMoneyCompact(v) : irFmtInt(v));
  const usuarios = Array.from(por.keys()).filter(u=>!IR.dpEquipeOff.has(u))
    .map(u=>({u, t:horas.reduce((s,h)=>s+val(por.get(u).get(h)),0)})).sort((a,b)=>b.t-a.t);
  const cols = horas.filter(h=>usuarios.some(x=>val(por.get(x.u).get(h))>0));
  const hs = cols.length ? cols : horas;
  const totH = hs.map(h=>usuarios.reduce((s,x)=>s+val(por.get(x.u).get(h)),0));
  const totalG = totH.reduce((a,b)=>a+b,0);
  const mx = Math.max(1, ...usuarios.flatMap(x=>hs.map(h=>val(por.get(x.u).get(h)))));
  const iPico = totH.indexOf(Math.max(...totH));
  const cel = v=>{ if(!v) return '<td class="dp-hh-c"></td>'; const t = v/mx;
    return `<td class="dp-hh-c" style="background:rgba(254,80,0,${(0.08+t*0.85).toFixed(2)});color:${t>0.55?'#fff':'var(--ink)'}">${fmt(v)}</td>`; };
  const rot = {locais:'Locais', pecas:'Peças', valor:'Valor'};
  const seg = ['locais','pecas','valor'].map(m=>`<button type="button" class="${met===m?'on':''}" onclick="irDpHHSetMet('${m}')">${rot[m]}</button>`).join('');
  const tab = `<div class="dp-hh-wrap"><table class="dp-hh">
    <thead><tr><th></th>${hs.map((h,i)=>`<th class="${i===iPico?'pico':''}">${String(h).padStart(2,'0')}h</th>`).join('')}<th class="tot">Total</th></tr></thead>
    <tbody>${usuarios.map(x=>`<tr><th>${irEsc(irProdNome(x.u))}</th>${hs.map(h=>cel(val(por.get(x.u).get(h)))).join('')}<td class="tot">${fmt(x.t)||'0'}</td></tr>`).join('')}</tbody>
    <tfoot><tr><th>Equipe</th>${totH.map((v,i)=>`<td class="${i===iPico?'pico':''}">${fmt(v)}</td>`).join('')}<td class="tot">${fmt(totalG)||'0'}</td></tr></tfoot>
  </table></div>`;
  return irDpPainel('Produtividade hora a hora', filtro + `<div class="dp-hh-met">${seg}</div>`,
    `<div class="as-topo">
      ${irDpKpi('Hora de pico', hs[iPico]!=null ? String(hs[iPico]).padStart(2,'0')+'h' : '—', (fmt(totH[iPico])||'0')+' '+rot[met].toLowerCase())}
      ${irDpKpi('Média por hora', fmt(cols.length ? totalG/cols.length : 0) || '0', 'entre as '+cols.length+' horas com contagem')}
      ${irDpKpi(rot[met]+' no período', fmt(totalG) || '0', usuarios.length+' colaborador(es)')}
    </div>
    ${tab}`);
}


/* PX6 — equipe do dia × produção por pessoa */
function irDpEquipe(d){
  const dias = d.diasTend.slice(-10);
  if(!dias.length) return irDpPainel('Equipe do dia × produção','', '<p class="field-hint">Sem contagens no período escolhido.</p>');
  const rows = dias.map(dd=>{ const p = d.porDia.get(dd); return {dia:dd, locais:p.locais.size, pessoas:p.pessoas.size, pp:p.pessoas.size?p.locais.size/p.pessoas.size:0}; });
  const tLoc = rows.reduce((s,r)=>s+r.locais,0), tPes = rows.reduce((s,r)=>s+r.pessoas,0);
  const media = tPes ? tLoc/tPes : 0;
  const mx = Math.max(...rows.map(r=>r.locais),1);
  const melhor = rows.slice().sort((p,q)=>q.locais-p.locais)[0];
  const maxP = rows.slice().sort((p,q)=>q.pessoas-p.pessoas)[0];
  const col = r=>{ const w = irDpDiaSem(r.dia);
    return `<div class="dp-eq" title="${irDpDiaRot(r.dia)}: ${irFmtInt(r.locais)} locais · ${r.pessoas} pessoa(s)">
      <span class="dp-eq-pp ${r.pp>=media?'good':'bad'}">${irFmtInt(r.pp)}/pessoa</span>
      <div class="dp-eq-area"><div class="dp-eq-bar" style="height:${Math.max(2, r.locais/mx*86).toFixed(1)}%"><span>${irFmtInt(r.locais)}</span></div></div>
      <div class="dp-eq-pes">${'<i></i>'.repeat(Math.min(r.pessoas, 16))}${r.pessoas>16?'<small>+'+(r.pessoas-16)+'</small>':''}</div>
      <span class="dp-eq-dia">${irDpDiaRot(r.dia)}</span>
      <span class="dp-eq-sem${w===0||w===6?' fds':''}">${IR_DP_SEM[w].toUpperCase()}</span>
    </div>`; };
  return irDpPainel('Equipe do dia × produção', irDpLeg('var(--dx-local,#001A72)','locais contados')+'<span>● = 1 pessoa contando</span>',
    `<div class="as-topo">
      ${irDpKpi('Pessoas por dia (média)', irFmtNum(tPes/rows.length,1), 'máximo '+maxP.pessoas+' em '+irDpDiaRot(maxP.dia))}
      ${irDpKpi('Locais por pessoa/dia', irFmtInt(media), 'média dos últimos '+rows.length+' dias')}
      ${irDpKpi('Dia mais produtivo', irDpDiaRot(melhor.dia)+' · '+IR_DP_SEM[irDpDiaSem(melhor.dia)].toUpperCase(), irFmtInt(melhor.locais)+' locais com '+melhor.pessoas+' pessoa(s)')}
    </div>
    <div class="dp-eq-wrap">${rows.map(col).join('')}</div>`);
}

/* PX7 — retrabalho: recontagens que a contagem de cada um gerou */
function irDpRetrabalho(d){
  const tx = irProdTaxasPorUsuario(d.base);
  const horas = new Map(d.a.colaboradores.map(c=>[c.usuario, c.horasHomem]));
  const pouco = u=> (horas.get(u)||0) < IR_DP_POUCO_H;
  const lista = Array.from(tx.entries()).map(([u,t])=>({u, ...t, taxa:t.visitas?t.recontadas/t.visitas:0})).filter(x=>x.visitas>0)
    .sort((p,q)=> (pouco(p.u)-pouco(q.u)) || q.taxa-p.taxa);
  if(!lista.length) return irDpPainel('Retrabalho: contagens erradas','', '<p class="field-hint">Sem contagens suficientes no período escolhido.</p>');
  const tRec = lista.reduce((s,x)=>s+x.recontadas,0), tVis = lista.reduce((s,x)=>s+x.visitas,0);
  const minLocal = d.a.minPorLocal||0;
  const mx = Math.max(...lista.map(x=>x.taxa), 0.0001);
  const cls = t=> t>0.10?'bad':(t>0.05?'warn':'good');
  const lin = x=>`<div class="dp-rk dp-rt-lin${pouco(x.u)?' pouco':''}" title="${irEsc(x.u)}: ${irFmtInt(x.recontadas)} de ${irFmtInt(x.visitas)} locais contados ficaram diferentes do resultado final">
      <span class="as-nome">${irEsc(irProdNome(x.u))}${pouco(x.u)?' <em class="dp-pouco" title="Menos de 2 h contando: fora do ranking">&lt; 2 h</em>':''}</span>
      <div class="dp-rk-bar"><i class="${cls(x.taxa)}" style="width:${(x.taxa/mx*100).toFixed(1)}%"></i></div>
      <span class="as-qt">${irFmtInt(x.recontadas)} <small>erros</small></span>
      <span class="as-pct ${cls(x.taxa)}">${irFmtPct(x.taxa)}</span>
    </div>`;
  return irDpPainel('Retrabalho: contagens erradas', irDpLeg('var(--success)','até 5%')+irDpLeg('#E8A33D','5–10%')+irDpLeg('var(--danger)','acima de 10%'),
    `<div class="as-topo">
      ${irDpKpi('Contagens erradas', irFmtInt(tRec), 'locais em que a contagem ficou diferente do final', 'bad')}
      ${irDpKpi('Tempo perdido estimado', irFmtNum(tRec*minLocal/60,1)+' h', '≈ '+irFmtNum(minLocal,1)+' min por local')}
      ${irDpKpi('Taxa da equipe', irFmtPct(tVis?tRec/tVis:0), 'dos locais contados')}
    </div>
    <div class="as-lista">${lista.map(lin).join('')}</div>`);
}

/* PX8 — placar do último dia (só quem está na meta de assertividade do ciclo) */
function irDpPlacar(d){
  const dia = d.dias[d.dias.length-1];
  if(!dia) return irDpPainel('Placar do dia','', '<p class="field-hint">Sem contagens no período escolhido.</p>');
  const lista = [];
  for(const [k, ud] of d.porUD){
    const [u, dd] = k.split('|');
    if(dd!==dia) continue;
    const as = d.assertPor.get(u);
    if(as && as.contagens>=IR_ASSERT_MIN && as.pct<IR_META_ACURACIA) continue;
    lista.push({u, locais:ud.locais.size, lph: ud.blocos.size?ud.locais.size/ud.blocos.size:0, pct: as?as.pct:null});
  }
  lista.sort((p,q)=>q.locais-p.locais);
  if(!lista.length) return irDpPainel('Placar do dia','', '<p class="field-hint">Ninguém dentro da meta de assertividade no período escolhido.</p>');
  const pod = [lista[1], lista[0], lista[2]];
  const alt = [150, 190, 120], cor = ['var(--dx-local,#001A72)', 'var(--orange)', '#4A5275'], pos = [2,1,3];
  const degrau = (x,i)=> x ? `<div class="dp-pd">
      <span class="dp-pd-av" style="background:${cor[i]}">${irEsc(irProdNome(x.u).slice(0,2))}</span>
      <b class="as-nome">${irEsc(irProdNome(x.u))}</b>
      <small>${irFmtInt(x.locais)} locais · ${irFmtNum(x.lph,0)}/h${x.pct!=null?' · '+irFmtPct(x.pct)+' certo':''}</small>
      <div class="dp-pd-deg" style="height:${alt[i]}px;background:${cor[i]}">${pos[i]}º</div>
    </div>` : '<div class="dp-pd"></div>';
  const resto = lista.slice(3, 10).map((x,i)=>`<div class="dp-pd-r"><span><b>${i+4}º</b> ${irEsc(irProdNome(x.u))}</span><b>${irFmtInt(x.locais)} locais</b></div>`).join('');
  return irDpPainel('Placar do dia', `<span>só entra quem tem ${irFmtNum(IR_META_ACURACIA*100,0)}% ou mais de assertividade no ciclo</span>`,
    `<div class="dp-pd-wrap"><div class="dp-pd-pod">${pod.map(degrau).join('')}</div>${resto?`<div class="dp-pd-lista">${resto}</div>`:''}</div>`);
}

function irRenderDashProdSecao(){
  const d = irDashProdDados();
  if(!d) return `<div id="dxProd" class="dp-wrap"><div class="panel"><p class="field-hint">Carregando as contagens do ciclo...</p></div></div>`;
  return `<div id="dxProd" class="dp-wrap">
    ${irDpHoraHora(d)}
    ${irRenderAssertividadePanel()}
    <div class="dp-grid">${irDpRanking(d)}${irDpRetrabalho(d)}</div>
    ${irDpDispersao(d)}
    ${irDpCalor(d)}
    ${irDpTurno(d)}
    <div class="dp-grid">${irDpPlacar(d)}${irDpEquipe(d)}</div>
  </div>`;
}

/* ============================================================
   REDESENHO ESTÁVEL
   Tarefas automáticas (Almoxarifado, pasta conectada, nuvem, recálculo dos ciclos)
   terminam a qualquer momento e pediam um redesenho da tela inteira — a tela
   "rebobinava" e travava. Agora:
   • pedido feito até 1,5 s depois de um clique/tecla do usuário → desenha (é ação dele);
   • pedido de tarefa em segundo plano → não mexe na tela; aparece o aviso
     "Dados novos · atualizar" (na Importação/Configurações desenha normal, para
     acompanhar o progresso);
   • vários pedidos seguidos viram um só, e a posição da rolagem é mantida.
   ============================================================ */
(function(){
  const real = irRenderView;
  let ultimoGesto = 0, agendado = false;
  ['pointerdown','keydown','change','input'].forEach(ev=>document.addEventListener(ev, ()=>{ ultimoGesto = Date.now(); }, true));
  const telasLivres = new Set(['importacao','configuracoes','gestaoInventario']);
  function rolagens(){ const els = [document.scrollingElement, document.querySelector('.main'), document.getElementById('viewRoot')].filter(Boolean); return els.map(e=>[e, e.scrollTop]); }
  function desenhar(){
    agendado = false;
    const pos = rolagens();
    real();
    pos.forEach(([e, t])=>{ if(e.scrollTop !== t) e.scrollTop = t; });
  }
  irRenderView = function(){
    const doUsuario = Date.now() - ultimoGesto < 1500;
    // Tela esperando algo carregar ("Carregando…", "Atualizando…"): desenha sempre.
    const raiz = document.getElementById('viewRoot');
    const esperando = raiz && raiz.textContent.length < 4000 && /Carregando|Atualizando|Buscando/.test(raiz.textContent);
    if(IR._telaPronta && !doUsuario && !esperando && !telasLivres.has(IR.currentTab) && !IR._desenhoLivre){
      IR._dadosNovos = true; irAvisoDadosNovos(); return;
    }
    if(agendado) return;
    agendado = true;
    (window.requestAnimationFrame || setTimeout)(desenhar);
  };
})();
/* O aviso "Dados novos · atualizar" foi ocultado a pedido do usuário: os dados
   novos entram sozinhos na próxima troca de aba ou ação na tela. */
const IR_MOSTRAR_AVISO_DADOS_NOVOS = false;
function irAvisoDadosNovos(){
  if(!IR_MOSTRAR_AVISO_DADOS_NOVOS) return;
  let el = document.getElementById('irDadosNovos');
  if(!el){
    el = document.createElement('button');
    el.id = 'irDadosNovos'; el.type = 'button'; el.className = 'ir-dados-novos';
    el.textContent = 'Dados novos · atualizar';
    el.onclick = ()=>{ IR._dadosNovos = false; el.hidden = true; IR._desenhoLivre = true; try{ irRenderView(); } finally { setTimeout(()=>{ IR._desenhoLivre = false; }, 50); } };
    document.body.appendChild(el);
  }
  el.hidden = !IR._dadosNovos;
}
