/* ============================================================
   Web Worker — Inventário Rotativo
   Parsing (SheetJS) + cruzamento + cálculo de convergência,
   indicadores e prioridade de auditoria. Tudo fora da thread
   principal. Grava direto no IndexedDB (Workers têm acesso).
   ============================================================ */
importScripts('https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js');
importScripts('./rules.js');
importScripts('./db.js');

// Incrementar sempre que um campo novo for adicionado aos indicadores — a UI usa isso
// pra avisar quando os dados salvos são de antes do ciclo ser reprocessado.
const IR_INDICADORES_VERSION = 34;

/* A RUA de um endereço é X1 + X2, não X1 sozinho.

   Com só o X1, ruas diferentes que compartilham o prefixo caíam na mesma linha
   do ranking e da quebra por rua — "MZN" somava o que na operação são endereços
   de ruas distintas, e o número não batia com o que se vê no chão.

   Separador é o espaço, o mesmo formato do de-para de transitórios ("AIR LOG").
   Endereço sem X2 continua aparecendo só com o X1. */
function irRuaDoLocal(l){
  const x1 = String((l && l.x1) || '').trim();
  const x2 = String((l && l.x2) || '').trim();
  return [x1, x2].filter(Boolean).join(' ');
}

function parseNumber(v){
  if(v===undefined || v===null || v==='') return 0;
  if(typeof v === 'number') return v;
  let s = String(v).trim();
  if(!s) return 0;
  s = s.replace(/[^\d,.\-]/g,'');
  const hasComma = s.includes(','), hasDot = s.includes('.');
  if(hasComma && hasDot){
    if(s.lastIndexOf(',') > s.lastIndexOf('.')) s = s.replace(/\./g,'').replace(',','.');
    else s = s.replace(/,/g,'');
  } else if(hasComma){
    s = s.replace(/\./g,'').replace(',','.');
  }
  const n = parseFloat(s);
  return isNaN(n) ? 0 : n;
}
function parseDateVal(v){
  if(v===undefined || v===null || v==='') return null;
  if(v instanceof Date) return isNaN(v.getTime()) ? null : v;
  if(typeof v === 'number'){
    const d = XLSX.SSF.parse_date_code(v);
    if(!d) return null;
    return new Date(d.y, d.m-1, d.d, d.H||0, d.M||0, d.S||0);
  }
  const s = String(v).trim();
  let m = /^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?/.exec(s);
  if(m){
    let [, dd, mm, yy, H, M, S] = m;
    yy = yy.length===2 ? ('20'+yy) : yy;
    const d = new Date(+yy, +mm-1, +dd, +(H||0), +(M||0), +(S||0));
    return isNaN(d.getTime()) ? null : d;
  }
  // Com hora quando vier ("2026-11-03 15:20:00", formato da exportação automática):
  // sem ela, toda contagem caía à meia-noite.
  m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?/.exec(s);
  if(m) return new Date(+m[1], +m[2]-1, +m[3], +(m[4]||0), +(m[5]||0), +(m[6]||0));
  const d = new Date(s);
  return isNaN(d.getTime()) ? null : d;
}
function isSim(v){ return String(v||'').trim().toUpperCase()==='SIM'; }
// Normaliza código de item OU LOCAL pra cruzar QRY0843/Base Congelada/SIGEQ278/ZBIQ0051
// mesmo quando um export guarda o código como texto com zero à esquerda (ex.:
// "02831399") e outro como número puro (2831399) — sem isso o cruzamento falhava
// silenciosamente: pra item, o preço nunca batia (precoUnitarioDoItem caía no fallback
// 0, zerando o valor divergente); pra local, a Base Congelada e a QRY0843 nunca se
// encontravam pro mesmo endereço físico, inflando "locais pendentes" bem acima do real.
function irNormItemKey(v){
  const s = String(v ?? '').trim();
  if(s==='') return '';
  const n = Number(s);
  return (Number.isFinite(n) && Number.isInteger(n)) ? String(n) : s;
}

/* A exportação automática (Power BI -> Power Automate) nomeia a coluna como
   "Tabela[COLUNA]" ou "[COLUNA]". Compara só o que está dentro dos colchetes —
   o nome de verdade —, senão nenhuma coluna obrigatória era reconhecida. */
function irTirarTabelaDoCabecalho(h){
  const m = /^[^\[]*\[(.+)\]$/.exec(String(h ?? '').trim());
  return m ? m[1] : h;
}
function buildAliasResolver(headers, aliasMap){
  const resolved = {};
  const normHeaders = headers.map(h=>({raw:h, norm: irNormKey(irTirarTabelaDoCabecalho(h))}));
  for(const canon in aliasMap){
    let found = null;
    for(const cand of aliasMap[canon]){
      const nc = irNormKey(cand);
      const hit = normHeaders.find(h=>h.norm===nc);
      if(hit){ found = hit.raw; break; }
    }
    resolved[canon] = found;
  }
  return resolved;
}
/* Extração automatizada (ex.: QRY0390 via Snowflake) às vezes vem com uma linha de
   título/metadado acima do cabeçalho de verdade ("Relatório gerado em..."), o que
   empurra os nomes reais das colunas pra linha 2. Sem isso, o SheetJS lia a linha 1
   como cabeçalho — toda célula virava "__EMPTY_N" — e TODAS as colunas obrigatórias
   falhavam juntas ao mesmo tempo, mesmo com os nomes certos esperando logo abaixo
   (confirmado reproduzindo com o cabeçalho real que o usuário mandou). Escaneia até
   10 linhas e usa a primeira com pelo menos 3 células preenchidas como cabeçalho —
   uma linha de título real tem 1 célula só, um cabeçalho de verdade tem dezenas. */
function irAcharLinhaCabecalho(ws){
  const bruto = XLSX.utils.sheet_to_json(ws, {header:1, defval:null, raw:true});
  for(let i=0;i<Math.min(10, bruto.length);i++){
    const preenchidas = (bruto[i]||[]).filter(v=>v!==null && String(v).trim()!=='').length;
    if(preenchidas>=3) return i;
  }
  return 0;
}
/* Algumas extrações trazem mais de uma aba, e a aba com os dados nem sempre é a
   primeira nem é a maior — já vimos as duas formas:
     - QRY0390: aba "Planilha1" de resumo (pequena) na frente da aba com os dados
       de verdade (grande) — "usar a maior aba" resolvia.
     - Base Congelada: aba "Planilha1" que é um espelho histórico de TODOS os
       locais já congelados (maior, mas com outras colunas ou dado de outro
       ciclo) na frente da aba "Ciclo N" com os locais de verdade deste ciclo
       (menor) — "usar a maior aba" escolhia errado, e a Base Congelada falhava
       com "colunas obrigatórias não encontradas" mesmo tendo a aba certa do lado.
   Por isso, quando quem chama sabe quais colunas precisa (aliasMap + required),
   a escolha é pela aba cujo cabeçalho de fato resolve essas colunas — não pelo
   tamanho. Sem essa informação (chamadas antigas), cai no critério de tamanho
   como antes. */
function irAcharMelhorAba(wb, aliasMap, required){
  if(aliasMap && required && required.length){
    for(const nome of wb.SheetNames){
      const ws = wb.Sheets[nome];
      if(!ws || !ws['!ref']) continue;
      const linhaCabecalho = irAcharLinhaCabecalho(ws);
      const linhas = XLSX.utils.sheet_to_json(ws, {defval:null, raw:true, range: linhaCabecalho});
      if(!linhas.length) continue;
      const resolved = buildAliasResolver(Object.keys(linhas[0]), aliasMap);
      if(required.every(k=>resolved[k])) return nome;
    }
  }
  let melhor = wb.SheetNames[0], melhorArea = -1;
  for(const nome of wb.SheetNames){
    const ws = wb.Sheets[nome];
    const ref = ws && ws['!ref'];
    if(!ref) continue;
    const range = XLSX.utils.decode_range(ref);
    const area = (range.e.r-range.s.r+1) * (range.e.c-range.s.c+1);
    if(area > melhorArea){ melhorArea = area; melhor = nome; }
  }
  return melhor;
}
function sheetToRows(wb, aliasMap, required){
  const ws = wb.Sheets[irAcharMelhorAba(wb, aliasMap, required)];
  return XLSX.utils.sheet_to_json(ws, {defval:null, raw:true, range: irAcharLinhaCabecalho(ws)});
}
function getVal(row, key){ return key ? row[key] : null; }
function validateColumns(resolved, required, label){
  const missing = required.filter(k=>!resolved[k]);
  if(missing.length) throw new Error(`${label}: colunas obrigatórias não encontradas: ${missing.join(', ')}`);
}

/* QRY0390 — estoque atual. A extração virou automática (Snowflake) e trocou de
   layout: nomes em maiúsculo com underscore, item separado em pai e filho, e
   colunas que antes não existiam (descrição do endereço, EAN, valor unitário,
   LOG, curva, prédio). Os nomes antigos continuam na lista pra que uma extração
   velha ainda seja lida sem erro. */
const ALIAS_390 = {
  item: ['ID_ITEM_FILHO','Item'], itemPai: ['ITEM_PAI'],
  descricao: ['NOME_ITEM_FILHO','NOME_ITEM_PAI','Descrição','Descricao'],
  codTerceiro: ['Cod Terceiro'],
  local: ['ID_LOCAL','Local'],
  // Descrição do endereço: fecha a lacuna que fazia a auditoria imprimir o código
  // do local sem dizer onde ele fica.
  descLocal: ['DESC_LOCAL'],
  situacao: ['Situação','Situacao'],
  quantidade: ['QTDE','Quantidade'],
  qtdeDisp: ['QTDE_DISP'], qtdeRom: ['QTDE_ROM'],
  classeSku: ['CURVA_ABC','Classe Sku'],
  ean: ['EAN','Ean','Código de Barras','Codigo de Barras','Cod Barras','Cód.Barras','Cod.Barras'],
  valoriza: ['VALORIZA'], valorUnitario: ['VALOR_UNITARIO'], valorItemLocal: ['VALOR_ITEM_LOCAL'],
  log: ['LOG_ITEM'], x1: ['X1'], x2: ['X2'], predio: ['PREDIO'], classeLocal: ['CLAL','Classe Local'],
  setor: ['NM_SETOR'], familia: ['NM_FAMILIA'], marca: ['NM_MARCA'],
  atualizadoEm: ['ULTIMA_ATUALIZACAO']
};
const ALIAS_843 = {
  inventario: ['Inventario','Inventário'], local: ['Local'], descricaoLocal: ['Descrição Local'],
  dataSituacao: ['Data Situação','Data Situacao'],
  dataInicioContagem: ['Data Inicio Contagem','Data Início Contagem'], dataFimContagem: ['Data Fim Contagem'],
  obsInventario: ['Obs Inventario','Obs Inventário'], usuario: ['Usuário Conferencia','Usuario Conferencia'],
  situacaoInventario: ['Situação Inventario'], situacaoLocal: ['Situação Local'],
  idConferencia: ['Id Conferencia'], item: ['Id Item'], itemNome: ['Item Nome'], qtFis: ['QT_FIS']
};
const ALIAS_278 = {
  item: ['Item'], nomeItem: ['Nome item','Nome Item'],
  precoCusto: ['Preço de custo','Preco de custo'], precoCompra: ['Preço de compra','Preco de compra']
};
const ALIAS_051 = {
  itemPai: ['item_vol_multiplo'], itemComponente: ['item_componente'],
  qtde: ['qtde'], inInterface: ['in_interface'], usuario: ['usuario'], datahora: ['datahora']
};
const ALIAS_CONGELADA = {
  idLocal: ['Id Local'], descricao: ['Descrição','Descricao'], x1: ['X1'], x2: ['X2'],
  grupoClasse: ['Grupo Classe'], classeLocal: ['Classe Local'], regiao: ['Região','Regiao'],
  habilitado: ['Habilitado?','Habilitado'], estado: ['Estado'], noInventario: ['Inventario?','Inventário?'],
  qtdPecas: ['Qtd Peças','Qtd Pecas'], qtdItens: ['Qtd Itens'], pesoTotal: ['Peso Total'],
  filial: ['Filial'], predio: ['Predio','Prédio']
};
const ALIAS_410 = {
  item: ['Item'], nomeItem: ['Nome'], dtMov: ['Dt.Mov.','Dt Mov','Data Mov'],
  quantidade: ['Quantidade'], sentido: ['Sentido'], vlMov: ['Vl.Mov.','Vl Mov'],
  idDeposito: ['Id Deposito','Id Depósito'], deposito: ['Nome Deposito','Nome Depósito'], obsWms: ['Observacao WMS','Observação WMS'],
  depto: ['Nome Depto','Nome Departamento','Departamento'],
  // Lógica (301/302) e Id Depto — só usados pela tabela de detalhe "Net por
  // Lógica 301/302" (visão linha a linha da própria 410). Opcionais: se a
  // planilha não trouxer essas colunas, a tabela simplesmente fica vazia.
  logica: ['Logica','Lógica'], idDepto: ['Id Depto','Id Departamento'],
  /* A planilha tem DUAS colunas de observação. A WMS é a que traz o código do motivo
     (AIR, ADE, AIN...), e é por ela que a legenda classifica. Mas parte dos
     lançamentos vem com a WMS vazia e o motivo escrito só nesta outra — por exemplo
     "Saida de estoque em atendimento ao chamado #143474 - Estoque desbalanceado", que
     é baixa manual por chamado e não contagem de inventário. Lendo só a WMS, esses
     caíam no padrão "sem legenda, considera" e entravam no Net sem ninguém perceber. */
  observacao: ['Observacao','Observação'],
  // Evidência do lançamento (documento, quem fez, quando) — não entra em nenhum
  // cálculo, só fica junto do item pra provar o movimento quando alguém perguntar
  // "por que esse item mudou" (ex.: "item X, doc 460816, fulano, 13/08 17:38").
  numDoc: ['Num Doc','Num.Doc','Numero Doc'], usuario: ['Usuário','Usuario'], dataHora: ['Data/Hora','Data Hora'],
  // Central de Ajustes: fornecedor e descrição do local, quando a planilha trouxer (opcionais).
  fornecedor: ['Fornecedor','Nome Fornecedor','Nome Forncedor','Razao Social Fornecedor','Razão Social Fornecedor'],
  localDesc: ['Descricao Local','Descrição Local','Desc Local','Endereco','Endereço','Local']
};
// Classificação de motivos (extrai o código do início de "Observacao WMS" e casa com
// a legenda) mora em rules.js (irClassificarMotivo410) — compartilhada com a UI, e
// parametrizada pela lista editável em Configurações (net410_legenda no IndexedDB).

self.onmessage = async (e)=>{
  const msg = e.data;
  if(msg.type === 'process'){
    try{ await runPipeline(msg); }
    catch(err){ self.postMessage({type:'error', message: err.message||String(err)}); }
  } else if(msg.type === 'process410'){
    try{ await runPipeline410(msg); }
    catch(err){ self.postMessage({type:'error410', message: err.message||String(err)}); }
  } else if(msg.type === 'process390'){
    try{ await runPipeline390(msg); }
    catch(err){ self.postMessage({type:'error390', message: err.message||String(err)}); }
  } else if(msg.type === 'process160'){
    try{ await runPipeline160(msg); }
    catch(err){ self.postMessage({type:'error160', message: err.message||String(err)}); }
  } else if(msg.type === 'recalcular'){
    try{ await recalcularIndicadores(msg.cicloId); }
    catch(err){ self.postMessage({type:'erroRecalculo', message: err.message||String(err)}); }
  } else if(msg.type === 'detect843'){
    try{ self.postMessage({type:'done843detect', ...detectarCiclo843(msg.bufs843)}); }
    catch(err){ self.postMessage({type:'done843detect', erro: err.message||String(err)}); }
  }
};

/* Recalcula os indicadores de um ciclo com os dados que já estão no navegador.

   Regra de cálculo que muda não reaparece sozinha na tela: os indicadores ficam
   gravados por ciclo, e sem reprocessar a planilha o dashboard segue mostrando o
   número da régua antiga — sem nada avisando. Como a base congelada, as contagens
   e as divergências já estão no IndexedDB, dá pra refazer a conta ali mesmo, sem
   pedir o arquivo de novo.

   O que não dá pra refazer sai da leitura da planilha e não depende das regras de
   cálculo (cancelamentos, tempo perdido): é copiado do indicador antigo. */
async function recalcularIndicadores(cicloId){
  post('progress', {stage:'Relendo dados do ciclo...', pct:10});
  const ciclo = await irGetCiclo(cicloId);
  const antigo = (await irGetIndicadores(cicloId)) || {};
  const congelados = await irGetByCiclo(IR_STORES.locais, cicloId);
  const contagens = await irGetByCiclo(IR_STORES.contagens, cicloId);
  const divergencias = await irGetByCiclo(IR_STORES.divergencias, cicloId);
  if(!congelados.length || !divergencias.length){
    self.postMessage({type:'erroRecalculo', message:'Os dados deste ciclo não estão salvos no navegador — reprocesse as planilhas na Importação.'});
    return;
  }
  post('progress', {stage:'Refazendo status dos locais...', pct:45});
  // Mesmo critério do processamento: visita = local + Nº Inventário, só linha
  // liquidada, e o status do local é o melhor entre as visitas de ajuste AIR.
  const porVisita = new Map();
  for(const c of contagens){
    if(c.liquidada===false) continue;
    const chave = c.local+'|'+(c.inventario||'');
    if(!porVisita.has(chave)) porVisita.set(chave, []);
    porVisita.get(chave).push(c);
  }
  const STATUS_PRIORIDADE = {convergido:3, encerrado_sem_convergencia:2, em_contagem:1};
  const statusPorLocalAIR = new Map();
  // Ciclo 1 e 2 de 2026 (regra de quando fecharam): status do melhor de QUALQUER
  // motivo, não só AIR — ver irEhCicloLegadoAIR.
  const statusPorLocalTodoMotivo = new Map();
  for(const [chave, lista] of porVisita){
    if(!lista.some(c=>c.idConferencia>=2)) continue;
    const local = chave.split('|')[0];
    const maxRodada = Math.max(...lista.map(c=>c.idConferencia||0));
    const st = {status:'convergido', rodadas:maxRodada};
    const atualTodo = statusPorLocalTodoMotivo.get(local);
    if(!atualTodo || STATUS_PRIORIDADE[st.status]>STATUS_PRIORIDADE[atualTodo.status]) statusPorLocalTodoMotivo.set(local, st);
    if(!lista.some(c=>irEhMotivoInv(c.motivo))) continue;
    const atual = statusPorLocalAIR.get(local);
    if(!atual || STATUS_PRIORIDADE[st.status]>STATUS_PRIORIDADE[atual.status]) statusPorLocalAIR.set(local, st);
  }
  const pecasFisicasPorLocal = new Map();
  for(const d of divergencias) pecasFisicasPorLocal.set(d.local, (pecasFisicasPorLocal.get(d.local)||0) + (d.qtdeFisica||0));

  post('progress', {stage:'Recalculando indicadores...', pct:75});
  const cicloNumero = ciclo && ciclo.numero;
  const exclusoes = (await irGetConfig(IR_CFG_EXCLUSOES)) || [];
  const ind = calcularIndicadores({
    exclusoes,
    congelados, contagens: contagens.filter(c=>c.liquidada!==false), divergencias,
    statusPorLocal: irEhCicloLegadoAIR(cicloNumero, ciclo && ciclo.dataAbertura) ? statusPorLocalTodoMotivo : statusPorLocalAIR,
    pecasFisicasPorLocal, cicloNumero,
    dataAbertura: ciclo && ciclo.dataAbertura, dataPrevistaTermino: ciclo && ciclo.dataPrevistaTermino,
    locaisComCancelamento: antigo.locaisComCancelamento,
    tentativasCanceladas: antigo.tentativasCanceladas,
    minutosPerdidosCancelamento: (antigo.horasPerdidasCancelamento||0)*60,
    sessoesComHorarioRegistrado: antigo.sessoesComHorarioRegistrado,
    locaisCanceladosAposBater: antigo.locaisCanceladosAposBater,
    locaisCanceladosInterrompidos: antigo.locaisCanceladosInterrompidos
  });
  await irSaveIndicadores(cicloId, ind);
  post('progress', {stage:'Pronto', pct:100});
  self.postMessage({type:'doneRecalculo', cicloId});
}
/* Lê a QRY0843 anexada e diz de qual ciclo ela é, pra não depender do usuário
   lembrar de trocar o número na mão (e gravar por cima do ciclo errado).

   Duas fontes, nessa ordem:
     1. A Obs Inventário, que costuma trazer o ciclo por extenso ("AIR 3 CICLO
        2026", "AIR CICLO 2/2026"). É a fonte forte: é o que o WMS gravou.
     2. O trimestre da mediana das datas de contagem. Os ciclos são trimestrais,
        então Q1 = ciclo 1 e assim por diante. Vale quando a Obs não diz nada.

   As datas de abertura e término vêm sempre da menor e da maior data de
   contagem do arquivo — é o que o ciclo de fato ocupou. */
function detectarCiclo843(bufs){
  let rows = [];
  for(const buf of (bufs||[])){
    const wb = irLerPlanilha(buf);
    rows = rows.concat(sheetToRows(wb, ALIAS_843, ['local','item','idConferencia','qtFis','usuario']));
  }
  if(!rows.length) return {erro:'QRY0843: planilha vazia.'};
  const r = buildAliasResolver(Object.keys(rows[0]), ALIAS_843);
  const datas = [];
  const votos = new Map();      // número do ciclo -> quantas linhas o apontam
  const anos = new Map();
  let amostraObs = '';
  for(const row of rows){
    const d = parseDateVal(getVal(row, r.dataSituacao)) || parseDateVal(getVal(row, r.dataFimContagem))
           || parseDateVal(getVal(row, r.dataInicioContagem));
    if(d && !isNaN(d.getTime())) datas.push(d);
    const obs = String(getVal(row, r.obsInventario) ?? '').trim();
    if(!obs) continue;
    if(!amostraObs) amostraObs = obs;
    // "3 CICLO", "3º CICLO", "CICLO 3", "CICLO 3/2026" — um dígito colado ao rótulo.
    const m = obs.toUpperCase().match(/(\d)\s*[ºO°]?\s*CICLO|CICLO\s*[:\/-]?\s*(\d)/);
    if(m){
      const n = parseInt(m[1] || m[2], 10);
      if(n>=1 && n<=4) votos.set(n, (votos.get(n)||0)+1);
    }
    const ma = obs.match(/(20\d{2})/);
    if(ma) anos.set(ma[1], (anos.get(ma[1])||0)+1);
  }
  if(!datas.length) return {erro:'QRY0843: nenhuma data de contagem utilizável.'};
  datas.sort((a,b)=>a-b);
  const iso = d => d.toISOString().slice(0,10);
  const dataAbertura = iso(datas[0]);
  const dataPrevistaTermino = iso(datas[datas.length-1]);
  const mediana = datas[Math.floor(datas.length/2)];
  const trimestre = Math.floor(mediana.getUTCMonth()/3) + 1;

  let numero = trimestre, origem = 'trimestre';
  if(votos.size){
    // Empate é decidido pelo trimestre — arquivo com linhas de dois ciclos existe.
    const [top] = Array.from(votos.entries()).sort((a,b)=>b[1]-a[1] || (a[0]===trimestre?-1:1));
    numero = top[0]; origem = 'obs';
  }
  /* Fim do trimestre do ciclo. A última contagem do arquivo serve de término
     para ciclo fechado, mas no ciclo em curso ela é "hoje" — e a janela passa a
     barrar tudo que for contado a partir de amanhã. Quem decide qual dos dois
     usar é o app (irTerminoDoCiclo), que sabe se o ciclo ainda está aberto. */
  const fimTri = new Date(Date.UTC(mediana.getUTCFullYear(), trimestre*3, 0));
  return {
    numero, dataAbertura, dataPrevistaTermino, origem,
    fimTrimestre: iso(fimTri),
    linhas: rows.length, amostraObs,
    votos: Array.from(votos.entries()).map(([n,q])=>({numero:n, linhas:q})).sort((a,b)=>b.linhas-a.linhas),
    trimestre, ano: mediana.getUTCFullYear()
  };
}
function post(type, data){ self.postMessage({type, ...data}); }

/* Abre a planilha seja .xlsx/.xls ou .csv. O CSV é o que o Power Automate gera na
   atualização automática; lido como "array", o SheetJS trata os bytes como
   Latin-1 e os acentos viravam lixo ("EndereÃ§o"). Por isso o CSV é decodificado
   como UTF-8 antes. Planilha do Excel começa com a assinatura do zip ("PK") ou do
   formato antigo (D0 CF) — qualquer outra coisa é texto. */
function irLerPlanilha(buf, opts){
  const b = new Uint8Array(buf, 0, Math.min(4, buf.byteLength));
  const ehExcel = (b[0]===0x50 && b[1]===0x4B) || (b[0]===0xD0 && b[1]===0xCF);
  if(ehExcel) return XLSX.read(buf, {type:'array', cellDates: !(opts && opts.semCellDates)});
  let texto = new TextDecoder('utf-8').decode(buf);
  if(texto.charCodeAt(0) === 0xFEFF) texto = texto.slice(1);
  /* raw: o SheetJS adivinha data em CSV no formato americano — "03/11/2026" virava
     11 de março. Lido como texto, quem interpreta a data é o parseDateVal, que já
     entende dd/mm/aaaa e aaaa-mm-dd. Número puro ("12.5", "-3") volta a ser número,
     como numa planilha do Excel. */
  const wb = XLSX.read(texto, {type:'string', raw:true});
  for(const nome of wb.SheetNames){
    const ws = wb.Sheets[nome];
    for(const ref in ws){
      const c = ws[ref];
      if(ref[0] === '!' || !c || c.t !== 's') continue;
      if(/^-?\d+(\.\d+)?$/.test(c.v)){ c.t = 'n'; c.v = Number(c.v); }
    }
  }
  return wb;
}

/* QRY0160 — estoque por restrição. Mesma foto da 390, mas com DATA MOVIMENTO por
   item x endereço x unidade de estoque: é a única base que diz HÁ QUANTO TEMPO o
   saldo está ali, e sem isso não existe pendência de movimentação (D0, D+1, D+4).
   O que ela não tem — valor unitário e LOG — vem da ficha do item da 390. */
const ALIAS_160 = {
  item: ['Item'], descricao: ['Descrição item','Descricao item'], ean: ['EAN','Ean'],
  local: ['Local'], endereco: ['Endereço','Endereco'],
  x1: ['X1'], x2: ['X2'], x3: ['X3'], x4: ['X4'],
  restricao: ['Restrição','Restricao'], qtd: ['Qt'], qtdRom: ['Qt Rom'],
  operador: ['Operador'], dataMovimento: ['Data Movimento'], dataLimite: ['Data Limite'],
  numEstoque: ['Num. Estoque','Num Estoque']
};
async function runPipeline160({buf160}){
  post('progress', {stage:'Lendo QRY0160...', pct:5});
  const wb = irLerPlanilha(buf160);
  const rows = sheetToRows(wb, ALIAS_160, ['item','local','qtd','dataMovimento']);
  if(!rows.length) throw new Error('QRY0160: planilha vazia.');
  const r = buildAliasResolver(Object.keys(rows[0]), ALIAS_160);
  validateColumns(r, ['item','local','qtd','dataMovimento'], 'QRY0160');

  post('progress', {stage:'Lendo as fichas da QRY0390...', pct:12});
  const ficha = new Map((await irGetItemInfoTodos()).map(f=>[f.item, f]));
  const fichaLocal = new Map((await irGetLocalInfoTodos()).map(f=>[f.local, f]));

  post('progress', {stage:'Agregando '+rows.length+' linha(s) por endereço...', pct:20});
  const porLocal = new Map();
  let valorTotal = 0, pecasTotal = 0, semFicha = 0, semClasse = 0, n = 0;
  const itensVistos = new Set();
  for(const row of rows){
    if(++n % 20000 === 0) post('progress', {stage:'Linha '+n+' de '+rows.length+'...', pct:20+Math.round(n/rows.length*60)});
    const local = irNormItemKey(getVal(row, r.local));
    if(!local) continue;
    const item = irNormItemKey(getVal(row, r.item));
    const qtd = parseNumber(getVal(row, r.qtd));
    const f = item ? ficha.get(item) : null;
    if(item && !f) semFicha++;
    const valor = qtd * ((f && f.valorUnitario) || 0);
    const d = parseDateVal(getVal(row, r.dataMovimento));
    const dia = d && !isNaN(d.getTime()) ? isoDateTime(d).slice(0,10) : '';
    let g = porLocal.get(local);
    if(!g){
      const fl = fichaLocal.get(local) || {};
      g = {local,
        desc: String(getVal(row, r.endereco) ?? '').trim() || fl.desc || '',
        x1: String(getVal(row, r.x1) ?? '').trim() || fl.x1 || '',
        x2: String(getVal(row, r.x2) ?? '').trim() || fl.x2 || '',
        clal: fl.clal || '', predio: fl.predio || '', log:'',
        // porDia guarda peças E valor: o gráfico de acúmulo por idade é em reais,
        // e sem o valor por dia não dá pra montar sem reprocessar tudo de novo.
        qtd:0, valor:0, itens:0, porLog:{}, porDia:{}, porDiaValor:{}, _itens:new Set()};
      porLocal.set(local, g);
    }
    g.qtd += qtd; g.valor += valor;
    if(dia){
      g.porDia[dia] = (g.porDia[dia] || 0) + qtd;
      g.porDiaValor[dia] = (g.porDiaValor[dia] || 0) + valor;
    }
    const lg = (f && f.log) || 'S/CAD';
    g.porLog[lg] = (g.porLog[lg] || 0) + qtd;
    if(!g.log) g.log = lg;
    if(item){ g._itens.add(item); itensVistos.add(item); }
    valorTotal += valor; pecasTotal += qtd;
  }
  const linhas = Array.from(porLocal.values()).map(g=>{ g.itens = g._itens.size; delete g._itens; return g; });
  for(const l of linhas) if(!l.clal) semClasse++;

  post('progress', {stage:'Gravando estoque no IndexedDB...', pct:88});
  await irSalvarEstoqueLocais(linhas, {
    fonte:'160', semClasse, importadoEm: new Date().toISOString(),
    linhas: rows.length, locais: linhas.length, itens: itensVistos.size,
    valorTotal, pecasTotal, semFicha
  });
  post('progress', {stage:'Concluído.', pct:100});
  self.postMessage({type:'done160', locais: linhas.length, valorTotal, pecasTotal, semFicha, semClasse, itens: itensVistos.size});
}

/* ---------- QRY0390 — ESTOQUE ATUAL POR ENDEREÇO ----------
   A extração virou automática (Snowflake) e não depende mais de ciclo: é a foto
   do CD agora. Aqui ela é agregada por ENDEREÇO — 98 mil linhas de item x local
   viram 45 mil endereços — porque as duas perguntas que ela responde (o que está
   parado em transitório e quanto vale o estoque) são por endereço, não por linha.
   O detalhe item a item continua saindo do processamento do ciclo. */
async function runPipeline390({buf390}){
  post('progress', {stage:'Lendo QRY0390...', pct:5});
  const wb = irLerPlanilha(buf390);
  const rows = sheetToRows(wb, ALIAS_390, ['item','local','quantidade']);
  if(!rows.length) throw new Error('QRY0390: planilha vazia.');
  const r = buildAliasResolver(Object.keys(rows[0]), ALIAS_390);
  validateColumns(r, ['item','local','quantidade'], 'QRY0390');

  post('progress', {stage:'Agregando '+rows.length+' linha(s) por endereço...', pct:20});
  const porLocal = new Map();
  // Ficha do item: EAN e descrição. Gravada aqui porque a QRY0390 é a única base
  // com código de barras, e ela é atualizada sozinha — assim a auditoria tem EAN
  // sem depender de reprocessar ciclo nenhum.
  const porItem = new Map();
  let valorTotal = 0, pecasTotal = 0, atualizadoEm = '';
  let n = 0;
  for(const row of rows){
    if(++n % 20000 === 0) post('progress', {stage:'Linha '+n+' de '+rows.length+'...', pct:20+Math.round(n/rows.length*60)});
    const local = irNormItemKey(getVal(row, r.local));
    if(!local) continue;
    const item = irNormItemKey(getVal(row, r.item));
    if(item && !porItem.has(item)){
      porItem.set(item, {item,
        ean: String(getVal(row, r.ean) ?? '').trim(),
        descricao: String(getVal(row, r.descricao) ?? '').trim(),
        // Preço unitário da 390: terceira fonte de valor, depois da 410 e da 278.
        // VALORIZA diz se o item carrega valor — componente marcado como não
        // valorizado tem preço zero por regra, não por falta de dado.
        valorUnitario: parseNumber(getVal(row, r.valorUnitario)),
        valoriza: String(getVal(row, r.valoriza) ?? '').trim().toUpperCase(),
        log: String(getVal(row, r.log) ?? '').trim(),
        // Endereços onde o item tem saldo HOJE. Guardado aqui, e não só no
        // processamento do ciclo, pra auditoria enxergar o estoque atual sem
        // depender de quando o ciclo foi processado nem de a 390 ter sido anexada.
        locais: []});
    }
    const qtd = parseNumber(getVal(row, r.quantidade));
    // VALOR_ITEM_LOCAL só existe no layout novo; quando falta, o valor sai de
    // quantidade x valor unitário. Vai pelo alias (e não pelo nome cru) pra ser
    // achado também como "QRY0390[VALOR_ITEM_LOCAL]", o nome da exportação automática.
    const vUnit = parseNumber(getVal(row, r.valorUnitario));
    const valor = parseNumber(getVal(row, r.valorItemLocal)) || (qtd * vUnit);
    let g = porLocal.get(local);
    if(!g){
      g = {local,
        desc: String(getVal(row, r.descLocal) ?? '').trim(),
        x1: String(getVal(row, r.x1) ?? '').trim(),
        x2: String(getVal(row, r.x2) ?? '').trim(),
        clal: String(getVal(row, r.classeLocal) ?? '').trim(),
        predio: String(getVal(row, r.predio) ?? '').trim(),
        log: String(getVal(row, r.log) ?? '').trim(),
        // Peças por LOG dentro do mesmo endereço: um transitório recebe carga de
        // mais de um LOG, e o relatório de pendência abre justamente por LOG.
        qtd:0, valor:0, itens:0, porLog:{}, _itens:new Set()};
      porLocal.set(local, g);
    }
    g.qtd += qtd;
    g.valor += valor;
    if(item && qtd){
      const gi = porItem.get(item);
      gi.locais.push({local, qtd, desc: String(getVal(row, r.descLocal) ?? '').trim()});
    }
    const lg = String(getVal(row, r.log) ?? '').trim() || 'S/CAD';
    g.porLog[lg] = (g.porLog[lg] || 0) + qtd;
    if(item) g._itens.add(item);
    valorTotal += valor; pecasTotal += qtd;
    if(!atualizadoEm){
      const d = parseDateVal(getVal(row, r.atualizadoEm));
      if(d && !isNaN(d.getTime())) atualizadoEm = isoDateTime(d);
    }
  }
  const linhas = Array.from(porLocal.values()).map(g=>{
    g.itens = g._itens.size; delete g._itens; return g;
  });

  post('progress', {stage:'Gravando estoque no IndexedDB...', pct:88});
  // Agrega o saldo por endereço dentro do item (o mesmo item pode aparecer em
  // várias linhas do mesmo local, por lote) e ordena do maior saldo pro menor.
  const fichas = Array.from(porItem.values()).map(g=>{
    const m = new Map();
    for(const l of g.locais){
      if(!m.has(l.local)) m.set(l.local, {local:l.local, qtd:0, desc:l.desc});
      const x = m.get(l.local); x.qtd += l.qtd; if(!x.desc && l.desc) x.desc = l.desc;
    }
    g.locais = Array.from(m.values()).filter(x=>x.qtd!==0).sort((a,b)=>b.qtd-a.qtd);
    return g;
  });
  await irSalvarItemInfo(fichas);
  // Ficha do endereço: é daqui que sai a CLASSE LOCAL, que define o setor dono do
  // transitório. A QRY0160 não tem essa coluna, então ela consulta este dicionário.
  await irSalvarLocalInfo(linhas.map(l=>({
    local:l.local, desc:l.desc, x1:l.x1, x2:l.x2, clal:l.clal, predio:l.predio, log:l.log
  })));
  // A QRY0390 grava só as FICHAS (item e endereço). O agregado por endereço é da
  // QRY0160, que tem a data de movimento — se as duas escrevessem no mesmo lugar,
  // reimportar a 390 apagaria as datas e a tabela de transitórios voltava a zero.
  await irSetConfig('estoque390-ficha', {
    atualizadoEm, importadoEm: new Date().toISOString(),
    linhas: rows.length, locais: linhas.length, itens: porItem.size, valorTotal, pecasTotal
  });
  post('progress', {stage:'Concluído.', pct:100});
  self.postMessage({type:'done390', locais: linhas.length, itens: porItem.size, valorTotal, pecasTotal});
}

// Lê e concatena vários arquivos da mesma planilha, deduplicando linhas por uma chave
// composta (keyFields, nomes canônicos já resolvidos pelo alias). Usado nos slots que
// aceitam múltiplos arquivos por ciclo (extrações em pedaços, uploads repetidos etc).
function readMultiSheet(bufs, aliasMap, requiredCols, label, keyFields){
  let rowsRaw = [];
  for(const buf of bufs){
    const wb = irLerPlanilha(buf);
    rowsRaw = rowsRaw.concat(sheetToRows(wb, aliasMap, requiredCols));
  }
  if(!rowsRaw.length) throw new Error(label+': planilha vazia.');
  const resolved = buildAliasResolver(Object.keys(rowsRaw[0]), aliasMap);
  validateColumns(resolved, requiredCols, label);
  if(bufs.length > 1){
    const lastResolved = buildAliasResolver(Object.keys(rowsRaw[rowsRaw.length-1]), aliasMap);
    validateColumns(lastResolved, requiredCols, label+' (último arquivo)');
  }
  if(bufs.length === 1) return {rows: rowsRaw, resolved, duplicatas: 0};
  /* A ÚLTIMA ocorrência de uma chave vence, não a primeira. Os arquivos chegam na
     ordem em que o usuário anexa (o mais velho primeiro, o mais novo por último) —
     um arquivo exportado no meio de uma contagem grava a mesma linha com um estado
     mais antigo (ex.: Situação "Iniciado"); o arquivo seguinte, exportado depois,
     tem a MESMA chave (local+rodada+item+usuário+datas não mudam) só que já
     "Liquidado". Com a primeira ocorrência vencendo, ficava valendo o estado velho,
     a linha caía fora do filtro de liquidado, e a rodada seguinte da mesma visita
     ficava "órfã" — sistema contava como achado do nada (sistema 0) uma peça que já
     tinha Rodada 1 real, só que gravada num arquivo anterior. */
  const indexByKey = new Map();
  const rows = [];
  let duplicatas = 0;
  for(const row of rowsRaw){
    const key = keyFields.map(f=>String(getVal(row, resolved[f]) ?? '')).join('|');
    if(indexByKey.has(key)){
      rows[indexByKey.get(key)] = row;
      duplicatas++;
    } else {
      indexByKey.set(key, rows.length);
      rows.push(row);
    }
  }
  return {rows, resolved, duplicatas};
}

async function runPipeline({buf390, bufs843, bufsCongelada, bufs278, bufs051, cicloId, cicloNumero, dataAbertura, dataPrevistaTermino, prioridadeConfig}){
  post('progress', {stage:'Lendo planilhas...', pct:2});
  // QRY0390 (estoque atual) é opcional — o estoque é rotativo (vivo) e essa planilha
  // hoje não alimenta nenhum indicador calculado aqui, só é lida se o usuário mandar.
  let rows390 = [], r390 = null;
  if(buf390){
    const wb390 = irLerPlanilha(buf390);
    rows390 = sheetToRows(wb390, ALIAS_390, ['item','local','quantidade']);
    if(rows390.length){
      r390 = buildAliasResolver(Object.keys(rows390[0]), ALIAS_390);
      validateColumns(r390, ['item','local','quantidade'], 'QRY0390');
    }
  }

  // QRY0843, Base Congelada, SIGEQ278 e ZBIQ0051 podem vir em vários arquivos (a
  // extração de origem tem limite de período/linhas, ou os dados chegam em pedaços por
  // ciclo). Concatena tudo e deduplica por uma chave natural de cada planilha.
  post('progress', {stage:'Lendo QRY0843 ('+bufs843.length+' arquivo(s))...', pct:4});
  // Chave inclui "inventario": sem ele, duas visitas DIFERENTES do mesmo local (ex.:
  // uma cancelada e reaberta, ou um arquivo velho exportado no meio da contagem e um
  // novo já completo) podiam colidir em local+rodada+item+usuário+datas e a primeira
  // ocorrência "vencia" — mesmo sendo de um evento diferente, ou de uma extração
  // antiga e incompleta que não devia prevalecer sobre a mais nova.
  const m843 = readMultiSheet(bufs843, ALIAS_843, ['local','item','idConferencia','qtFis','usuario'], 'QRY0843',
    ['local','inventario','idConferencia','item','usuario','dataFimContagem','dataInicioContagem']);
  const rows843 = m843.rows, r843 = m843.resolved;

  post('progress', {stage:'Lendo Base Congelada ('+bufsCongelada.length+' arquivo(s))...', pct:5});
  const mCong = readMultiSheet(bufsCongelada, ALIAS_CONGELADA, ['idLocal','noInventario'], 'Base congelada', ['idLocal']);
  const rowsCong = mCong.rows, rCong = mCong.resolved;

  post('progress', {stage:'Lendo SIGEQ278 ('+bufs278.length+' arquivo(s))...', pct:6});
  const m278 = readMultiSheet(bufs278, ALIAS_278, ['item','precoCusto'], 'SIGEQ278', ['item']);
  const rows278 = m278.rows, r278 = m278.resolved;

  post('progress', {stage:'Lendo ZBIQ0051 ('+bufs051.length+' arquivo(s))...', pct:7});
  const m051 = readMultiSheet(bufs051, ALIAS_051, ['itemPai','itemComponente','inInterface'], 'ZBIQ0051', ['itemComponente']);
  const rows051 = m051.rows, r051 = m051.resolved;

  const duplicatasTotais = m843.duplicatas + mCong.duplicatas + m278.duplicatas + m051.duplicatas;
  if(duplicatasTotais) post('progress', {stage:'Removidas '+duplicatasTotais+' linha(s) duplicada(s) entre arquivos importados...', pct:8});

  // Estoque atual por ITEM x LOCAL. É o que permite a auditoria de validação mandar
  // o auditor conferir também os locais onde o item TEM SALDO hoje e que não foram
  // contados no ciclo — sem isso só dá pra apontar onde já se sabe que divergiu.
  post('progress', {stage:'Indexando estoque atual (QRY0390)...', pct:10});
  const estoquePorItemLocal = new Map(); // item -> Map(local -> qtd)
  const eanPorItem = new Map();          // item -> EAN (vem da QRY0390)
  const descLocal390 = new Map();        // local -> descrição (vem da QRY0390)
  if(r390){
    for(const row of rows390){
      const item = irNormItemKey(getVal(row, r390.item));
      const local = irNormItemKey(getVal(row, r390.local));
      if(!item || !local) continue;
      const qtd = parseNumber(getVal(row, r390.quantidade));
      const ean = String(getVal(row, r390.ean) ?? '').trim();
      if(ean && !eanPorItem.has(item)) eanPorItem.set(item, ean);
      const dl = String(getVal(row, r390.descLocal) ?? '').trim();
      if(dl && !descLocal390.has(local)) descLocal390.set(local, dl);
      if(!estoquePorItemLocal.has(item)) estoquePorItemLocal.set(item, new Map());
      const porLocal = estoquePorItemLocal.get(item);
      porLocal.set(local, (porLocal.get(local)||0) + qtd);
    }
  }

  // Valoração dos itens (seção 7.4 do fluxo de equalização, mesma lógica reaproveitada
  // aqui): a SIGEQ278 só traz o preço do ITEM PAI quando o item é um "múltiplo" (kit
  // com mais de um componente físico). A ZBIQ0051 diz, por componente, se ele é quem
  // "carrega" o valor do kit (in_interface = S) ou não (N). Um item que não aparece na
  // ZBIQ0051 não é um múltiplo — valora normalmente pelo próprio preço na 278.
  post('progress', {stage:'Indexando preços (SIGEQ278)...', pct:14});
  const precoPorItem = new Map(); // item -> preço de custo
  const nomePorItem278 = new Map(); // item -> nome (fallback quando a QRY0843 vem sem "Item Nome")
  for(const row of rows278){
    const item = irNormItemKey(getVal(row, r278.item));
    if(!item) continue;
    precoPorItem.set(item, parseNumber(getVal(row, r278.precoCusto)));
    const nome = String(getVal(row, r278.nomeItem) ?? '').trim();
    if(nome) nomePorItem278.set(item, nome);
  }
  const valoracaoPorComponente = new Map(); // item_componente -> {itemPai, inInterface}
  for(const row of rows051){
    const itemComponente = irNormItemKey(getVal(row, r051.itemComponente));
    if(!itemComponente) continue;
    valoracaoPorComponente.set(itemComponente, {
      itemPai: irNormItemKey(getVal(row, r051.itemPai)),
      inInterface: String(getVal(row, r051.inInterface) ?? '').trim().toUpperCase()
    });
  }
  function precoUnitarioDoItem(item){
    const val = valoracaoPorComponente.get(item);
    if(!val) return precoPorItem.get(item) || 0; // não está na 051: não é múltiplo, valora por si só na 278
    if(val.inInterface !== 'S') return 0; // componente "N" do kit: não valora (só o "S" carrega o valor, senão duplica entre os componentes)
    // "S" — PROCX aninhado: tenta o item pai primeiro; se não achar item pai cadastrado
    // OU o item pai não tiver preço na 278, cai pro preço do próprio item na 278.
    const precoPai = val.itemPai ? precoPorItem.get(val.itemPai) : undefined;
    if(precoPai) return precoPai;
    return precoPorItem.get(item) || 0;
  }

  post('progress', {stage:'Processando base congelada...', pct:20});
  const locais = rowsCong.map(row=>{
    const idLocal = irNormItemKey(getVal(row, rCong.idLocal));
    return {
      id: cicloId+'|'+idLocal, cicloId, idLocal,
      descricao: String(getVal(row, rCong.descricao) ?? '').trim(),
      x1: String(getVal(row, rCong.x1) ?? '').trim(),
      x2: String(getVal(row, rCong.x2) ?? '').trim(),
      grupoClasse: String(getVal(row, rCong.grupoClasse) ?? '').trim(),
      classeLocal: String(getVal(row, rCong.classeLocal) ?? '').trim(),
      regiao: String(getVal(row, rCong.regiao) ?? '').trim(),
      habilitado: isSim(getVal(row, rCong.habilitado)),
      estado: String(getVal(row, rCong.estado) ?? '').trim(),
      isCongelado: true,
      qtdPecas: parseNumber(getVal(row, rCong.qtdPecas)),
      qtdItens: parseNumber(getVal(row, rCong.qtdItens)),
      pesoTotal: parseNumber(getVal(row, rCong.pesoTotal)),
      filial: String(getVal(row, rCong.filial) ?? '').trim(),
      predio: String(getVal(row, rCong.predio) ?? '').trim()
    };
  }).filter(l=>l.idLocal);
  // "Locais Orçados" = universo inteiro da Base Congelada (todo o CD), não um flag
  // específico dela — a coluna "Inventário?" é usada pelo usuário para outra finalidade.

  post('progress', {stage:'Processando contagens (QRY0843)...', pct:35});
  // Legenda de motivos — a mesma da QRY410, editável em Configurações.
  const legendaMotivos = await irSeedNet410LegendaIfEmpty();
  const contagens = [];
  let idx843 = 0, linhasSemDataDescartadas = 0;
  // Diagnostico da ingestao da 843 — sem isso o usuario nao tem como saber POR QUE uma
  // linha nao entrou (janela do ciclo? nao-AIR? nao liquidada?), e o numero "congela"
  // sem explicacao quando a janela do ciclo ja passou.
  let linhasForaDaJanela = 0, linhasForaDoNet = 0, linhasNaoLiquidadas = 0;
  let dataMaisRecenteAceita = '', dataMaisRecenteForaDaJanela = '', dataMaisRecenteNoArquivo = '', ultimaContagemEm = '';
  for(const row of rows843){
    idx843++;
    const local = irNormItemKey(getVal(row, r843.local));
    const item = irNormItemKey(getVal(row, r843.item));
    const idConferencia = parseInt(parseNumber(getVal(row, r843.idConferencia)), 10) || 0;
    const obsInventario = String(getVal(row, r843.obsInventario) ?? '').trim();
    const situacaoInventario = String(getVal(row, r843.situacaoInventario) ?? '').trim();
    const situacaoLocal = String(getVal(row, r843.situacaoLocal) ?? '').trim();
    // "Id Item" vem vazio quando o local foi contado e confirmado SEM nenhum item (local
    // vazio) — isso ainda é um local válido e contado, só não gera uma linha de item.
    if(!local) continue;
    /* Data mais recente do ARQUIVO, medida antes de qualquer filtro. Sem ela não
       dá pra responder "por que o dia X não apareceu no gráfico": as datas que o
       processamento guardava eram só a da última linha ACEITA e a da última
       barrada pela janela, então uma linha do dia X descartada por não estar
       Liquidada não deixava rastro nenhum — e a resposta "o arquivo não tem esse
       dia" ficava indistinguível de "tem, mas foi descartada". */
    const dRefBruto = (isoDateTime(parseDateVal(getVal(row, r843.dataSituacao)))
      || isoDateTime(parseDateVal(getVal(row, r843.dataFimContagem)))
      || isoDateTime(parseDateVal(getVal(row, r843.dataInicioContagem))) || '').slice(0,10);
    if(dRefBruto > dataMaisRecenteNoArquivo) dataMaisRecenteNoArquivo = dRefBruto;
    // Todo motivo de ajuste entra, menos os que a legenda marca como fora do Net
    // (baixa de insumo, quebra, EPI, nota fiscal, pallets...). É a MESMA legenda
    // editável em Configurações que classifica a QRY410, então os dois lados do
    // app passam a concordar sobre o que é ajuste de estoque. Antes só "AIR"
    // entrava, e divergência real lançada com outro motivo sumia da aba.
    if(!irClassificarMotivo410(obsInventario, legendaMotivos).considerarNet){ linhasForaDoNet++; continue; }
    /* Antes a linha não liquidada era descartada aqui. Agora ela é GRAVADA, marcada
       com liquidada:false, e continua fora de tudo que não seja produtividade
       individual — divergência, acurácia, locais contados e pendentes seguem
       exigindo Liquidado/Liquidado. O motivo é medir o esforço do conferente no dia
       em que ele contou: uma contagem em aberto ainda não virou ajuste, mas o
       trabalho existiu. Ela pode virar liquidada ou cancelada numa base seguinte —
       é esperado que o número de produtividade se ajuste junto. */
    const liquidada = (situacaoLocal==='Liquidado' && situacaoInventario==='Liquidado');
    if(!liquidada) linhasNaoLiquidadas++;
    const dataSituacao = isoDateTime(parseDateVal(getVal(row, r843.dataSituacao)));
    const dataInicioContagem = isoDateTime(parseDateVal(getVal(row, r843.dataInicioContagem)));
    const dataFimContagem = isoDateTime(parseDateVal(getVal(row, r843.dataFimContagem)));
    // O QRY0843 às vezes vem com sobra de linhas de fora da janela do ciclo (ex.: uma
    // auditoria liquidada do ciclo anterior ainda no export). Sem isolar pela data do
    // ciclo (Abertura–Término Previsto), essas linhas contaminavam a acurácia do ciclo
    // atual com dado de outro ciclo — a mesma origem do bug de saldo inflado corrigido
    // isolando por Id Inventario, só que pra fora da janela em vez de duplicado dentro
    // dela. Fica de fora tudo que não caiu dentro do período oficial do ciclo.
    //
    // A data de referência tem cadeia de fallback (Situação → Fim → Início) porque nem
    // toda linha traz a Data Situação preenchida. Antes, quando nenhuma data parseava,
    // o filtro de janela era PULADO e a linha entrava no ciclo atual de qualquer jeito —
    // era assim que local contado só no ciclo anterior aparecia como "Contado" no ciclo
    // vigente, inflando os contados e escondendo pendente de verdade. Agora é o contrário:
    // sem nenhuma data utilizável não há como provar que a linha é deste ciclo, então ela
    // fica de fora (e é contabilizada em linhasSemDataDescartadas, pra não sumir calada).
    const diaRef = (dataSituacao || dataFimContagem || dataInicioContagem || '').slice(0,10);
    if(!diaRef){ linhasSemDataDescartadas++; continue; }
    if((dataAbertura && diaRef<dataAbertura) || (dataPrevistaTermino && diaRef>dataPrevistaTermino)){
      linhasForaDaJanela++;
      if(diaRef>dataMaisRecenteForaDaJanela) dataMaisRecenteForaDaJanela = diaRef;
      continue;
    }
    if(diaRef>dataMaisRecenteAceita) dataMaisRecenteAceita = diaRef;
    if(dataSituacao && dataSituacao>ultimaContagemEm) ultimaContagemEm = dataSituacao;
    contagens.push({
      id: cicloId+'|'+local+'|'+item+'|'+idConferencia+'|'+idx843,
      cicloId, inventario: String(getVal(row, r843.inventario) ?? '').trim(), local,
      descricaoLocal: String(getVal(row, r843.descricaoLocal) ?? '').trim(),
      dataSituacao, dataInicioContagem, dataFimContagem,
      obsInventario, situacaoInventario, situacaoLocal, liquidada,
      motivo: irClassificarMotivo410(obsInventario, legendaMotivos).id,
      usuario: String(getVal(row, r843.usuario) ?? '').trim(),
      idConferencia, item, itemNome: String(getVal(row, r843.itemNome) ?? '').trim(),
      qtFis: parseNumber(getVal(row, r843.qtFis))
    });
  }

  post('progress', {stage:'Calculando impacto de cancelamentos...', pct:38});
  // Rodada com trabalho de campo (Data Início Contagem preenchida) que terminou
  // CANCELADA — colaborador foi lá, começou a contar, mas o local não fechou porque
  // pediram pra ele parar (ex.: precisava coletar). Isso não entra em "contagens" (só
  // Liquidado entra ali) e por isso nunca aparecia em indicador nenhum — é um pedido
  // explícito do usuário pra medir o tempo perdido com esse tipo de interrupção.
  // Chave por (local + Id Conferência), não por linha, pra não contar a mesma rodada
  // várias vezes só porque ela tem uma linha por item.
  const cancelamentosPorSessao = new Map(); // "local|idConferencia" -> {local, dataInicioContagem, dataFimContagem}
  const visitasCanceladas = new Map(); // "local|inventario" -> {local, rodadas:Map(rodada -> Map(item -> qt))}
  for(const row of rows843){
    const local = irNormItemKey(getVal(row, r843.local));
    if(!local) continue;
    const obsInventario = String(getVal(row, r843.obsInventario) ?? '').trim();
    if(!irClassificarMotivo410(obsInventario, legendaMotivos).considerarNet) continue;
    const situacaoInventario = String(getVal(row, r843.situacaoInventario) ?? '').trim();
    const situacaoLocal = String(getVal(row, r843.situacaoLocal) ?? '').trim();
    if(situacaoLocal!=='Cancelado' && situacaoInventario!=='Cancelado') continue;
    const dataInicioContagem = isoDateTime(parseDateVal(getVal(row, r843.dataInicioContagem)));
    if(!dataInicioContagem) continue; // sem início registrado, sem evidência de trabalho de campo
    const dataSituacao = isoDateTime(parseDateVal(getVal(row, r843.dataSituacao)));
    const diaSituacao = (dataSituacao||dataInicioContagem).slice(0,10);
    if(dataAbertura && diaSituacao<dataAbertura) continue;
    if(dataPrevistaTermino && diaSituacao>dataPrevistaTermino) continue;
    const idConferencia = parseInt(parseNumber(getVal(row, r843.idConferencia)), 10) || 0;
    const chave = local+'|'+idConferencia;
    if(!cancelamentosPorSessao.has(chave)){
      cancelamentosPorSessao.set(chave, {
        local, dataInicioContagem,
        dataFimContagem: isoDateTime(parseDateVal(getVal(row, r843.dataFimContagem)))
      });
    }
    // Guarda as quantidades por item de cada rodada da visita cancelada, pra depois
    // saber se as rodadas chegaram a BATER antes do cancelamento (ver abaixo).
    const inv = String(getVal(row, r843.inventario) ?? '').trim();
    const chaveVisita = local+'|'+inv;
    if(!visitasCanceladas.has(chaveVisita)) visitasCanceladas.set(chaveVisita, {local, rodadas:new Map()});
    const vc = visitasCanceladas.get(chaveVisita);
    if(!vc.rodadas.has(idConferencia)) vc.rodadas.set(idConferencia, new Map());
    const item = irNormItemKey(getVal(row, r843.item));
    if(item) vc.rodadas.get(idConferencia).set(item, parseNumber(getVal(row, r843.qtFis)));
  }
  const locaisComCancelamentoSet = new Set();
  let tentativasCanceladas = 0, minutosPerdidosCancelamento = 0, sessoesComHorarioRegistrado = 0;
  for(const s of cancelamentosPorSessao.values()){
    locaisComCancelamentoSet.add(s.local);
    tentativasCanceladas++;
    if(s.dataFimContagem){
      const ini = new Date(s.dataInicioContagem).getTime(), fim = new Date(s.dataFimContagem).getTime();
      if(fim>ini){ minutosPerdidosCancelamento += (fim-ini)/60000; sessoesComHorarioRegistrado++; }
    }
  }
  // Separa o cancelamento em dois tipos, porque o custo dos dois é bem diferente:
  //  - INTERROMPIDO: começou a contar e cancelaram antes das rodadas baterem. Perdeu-se
  //    o tempo da contagem, mas o local ainda precisaria ser recontado de qualquer jeito.
  //  - CANCELADO DEPOIS DE BATER: as rodadas já tinham fechado (última bateu com a
  //    anterior) e mesmo assim o local foi cancelado — o trabalho estava PRONTO e foi
  //    jogado fora. É o desperdício mais caro, e o que interessa levar pra conversa.
  // "Bateu" usa o mesmo critério de convergência de sempre: as duas últimas rodadas da
  // visita têm exatamente os mesmos itens e as mesmas quantidades.
  const locaisCanceladosAposBater = new Set();
  const locaisCanceladosInterrompidos = new Set();
  for(const v of visitasCanceladas.values()){
    const rodadas = Array.from(v.rodadas.keys()).sort((a,b)=>a-b);
    let bateu = false;
    if(rodadas.length>=2 && rodadas[rodadas.length-1]>=2){
      const atual = v.rodadas.get(rodadas[rodadas.length-1]);
      const anterior = v.rodadas.get(rodadas[rodadas.length-2]);
      const itens = new Set([...atual.keys(), ...anterior.keys()]);
      bateu = itens.size>0;
      for(const it of itens){
        if((atual.get(it) ?? null) !== (anterior.get(it) ?? null)){ bateu = false; break; }
      }
    }
    if(bateu) locaisCanceladosAposBater.add(v.local);
    else locaisCanceladosInterrompidos.add(v.local);
  }
  // Um local com várias visitas canceladas pode cair nos dois grupos — nesse caso ele
  // conta como "após bater" (é o caso mais grave) e sai do grupo de interrompidos, pra
  // os dois números somarem exatamente o total de locais afetados.
  for(const l of locaisCanceladosAposBater) locaisCanceladosInterrompidos.delete(l);

  post('progress', {stage:'Calculando convergência por local...', pct:50});
  // Um local pode ser contado mais de uma vez no MESMO ciclo com um "Id Inventario"
  // diferente — não só o caso de sobra de auditoria antiga (já filtrado pela janela do
  // ciclo acima), mas também uma recontagem legítima: local com contagem errada, reaberto
  // com um Id Inventario novo pra corrigir. Cada (local + Id Inventario) é uma "visita"
  // independente — a Rodada 1/final de uma visita nunca se mistura com a de outra, e o
  // resultado das duas soma na acurácia (pedido explícito do usuário: as duas contagens
  // são reais e devem contar).
  const porVisitaBruto = new Map(); // chave "local|inventario" -> linhas
  const localDaVisita = new Map(); // chave -> local físico (pra agregar de volta)
  // Só linha liquidada: contagem em aberto ainda pode mudar de número.
  const contagensLiquidadas = contagens.filter(c=>c.liquidada!==false);
  for(const c of contagensLiquidadas){
    const chave = c.local+'|'+(c.inventario||'');
    if(!porVisitaBruto.has(chave)){ porVisitaBruto.set(chave, []); localDaVisita.set(chave, c.local); }
    porVisitaBruto.get(chave).push(c);
  }
  // A Rodada 1 é AUTOMÁTICA: quando o inventário do local é aberto, o WMS congela a
  // quantidade sistêmica e grava a rodada 1 sozinho — ninguém foi lá contar nada. Uma
  // visita que só tem rodada 1 (aberta e depois liquidada, sem nenhuma rodada física)
  // portanto NÃO é um local contado. Sem esse corte, estrutura inteira que ninguém
  // contou no ciclo (BLO, ESC, BAS, BRA, MZP...) aparecia como "contada", inflando
  // locais contados/concluídos e escondendo pendente real. O resto do app já tratava a
  // rodada 1 assim (produtividade, contados por dia, tempo médio) — só a conta de
  // contados/pendentes estava fora do padrão.
  let visitasSemContagemFisica = 0;
  for(const [chave, lista] of Array.from(porVisitaBruto)){
    if(lista.some(c=>c.idConferencia>=2)) continue;
    porVisitaBruto.delete(chave);
    localDaVisita.delete(chave);
    visitasSemContagemFisica++;
  }
  // Toda visita aqui já passou pelo filtro de Liquidado na ingestão da 843 (só entra
  // linha com Situação Local E Situação Inventário = Liquidado — ver o continue lá em
  // cima). Ou seja, ela já está FECHADA pelo WMS, mesmo que tenha levado várias rodadas
  // pra chegar lá. Antes o app também exigia que a última rodada "batesse" com a
  // penúltima pra virar "concluída" (senão ficava "em_contagem" pra sempre) — isso
  // criava um problema real: quando uma contagem errada era corrigida por uma
  // recontagem num Id Inventario NOVO (visita separada), essa recontagem raramente
  // tinha 2 rodadas internas batendo, então ficava excluída da Acurácia/Net pra sempre,
  // e só a rodada errada original (já convergida sozinha) entrava — sobrando um saldo
  // fantasma que já tinha sido corrigido na prática (ex.: +64 sem o -64 que cancelava).
  // Pedido explícito do usuário: "desconsidere locais em aberto, somente se estiver
  // liquidado" — Liquidado já é suficiente, não precisa mais bater rodada a rodada.
  const statusPorVisita = new Map(); // chave -> {status, rodadas}
  for(const [chave, lista] of porVisitaBruto){
    const rodadas = Array.from(new Set(lista.map(c=>c.idConferencia))).sort((a,b)=>a-b);
    const maxRodada = rodadas[rodadas.length-1] || 0;
    statusPorVisita.set(chave, {status:'convergido', rodadas: maxRodada});
  }
  // Status do LOCAL físico (usado por locaisConcluidos/andamentoCiclo/KPI de locais) =
  // o melhor status entre as visitas dele — se a recontagem convergiu, o local está
  // concluído, mesmo que a contagem original (errada) nunca tivesse batido sozinha.
  const STATUS_PRIORIDADE = {convergido:3, encerrado_sem_convergencia:2, em_contagem:1};
  const statusPorLocal = new Map(); // local -> {status, rodadas}
  /* Segundo mapa, só com visitas de ajuste AIR. É ele que alimenta os indicadores
     do ciclo (locais contados, concluídos, andamento): uma visita de ADE ou AIC é
     de outro programa de contagem, e contá-la como "local contado do ciclo" inflava
     o avanço com trabalho que não é do rotativo. O mapa completo continua sendo o
     que carimba o status em cada divergência, porque a aba Divergências enxerga
     todos os motivos. */
  const statusPorLocalAIR = new Map();
  const visitaEhAIR = new Map(); // chave -> bool
  for(const [chave, lista] of porVisitaBruto){
    visitaEhAIR.set(chave, lista.some(c=>irEhMotivoInv(c.motivo)));
  }
  for(const [chave, st] of statusPorVisita){
    const local = localDaVisita.get(chave);
    const atual = statusPorLocal.get(local);
    if(!atual || STATUS_PRIORIDADE[st.status]>STATUS_PRIORIDADE[atual.status]) statusPorLocal.set(local, st);
    if(visitaEhAIR.get(chave)){
      const atualAIR = statusPorLocalAIR.get(local);
      if(!atualAIR || STATUS_PRIORIDADE[st.status]>STATUS_PRIORIDADE[atualAIR.status]) statusPorLocalAIR.set(local, st);
    }
  }
  // Peças físicas + divergências — tudo derivado só da QRY0843, sem QRY0114. Por item
  // dentro de CADA VISITA: a Rodada 1 é a quantidade SISTÊMICA e a última rodada em que
  // o item foi de fato recontado é a quantidade FÍSICA final — nunca soma rodada, nunca
  // mistura visita diferente. A divergência de cada visita concluída soma na acurácia do
  // local (peças físicas e divergência dobram se o local tiver 2 visitas concluídas).
  const pecasFisicasPorLocal = new Map(); // local físico -> soma de todas as visitas
  const divergencias = [];
  for(const [chave, lista] of porVisitaBruto){
    const local = localDaVisita.get(chave);
    // A rodada final é a da VISITA, não a última em que cada item apareceu. Sem isso,
    // um item lançado por engano numa rodada intermediária ficava valendo mesmo depois
    // de a recontagem provar que ele não está ali: o contador copiava o conteúdo do
    // endereço vizinho, a rodada seguinte corrigia, e o dash continuava contando a
    // sobra fantasma. Item que não aparece na rodada final tem físico 0.
    let rodadaFinalVisita = -1;
    for(const c of lista) if(c.idConferencia > rodadaFinalVisita) rodadaFinalVisita = c.idConferencia;
    const porItem = new Map(); // item -> {sistema, final, itemNome}
    for(const c of lista){
      if(!c.item) continue; // local vazio, sem item nesta linha
      let g = porItem.get(c.item);
      if(!g){ g = {sistema:null, final:0, itemNome:c.itemNome}; porItem.set(c.item, g); }
      if(c.idConferencia===1) g.sistema = c.qtFis;
      if(c.idConferencia===rodadaFinalVisita) g.final = c.qtFis;
      if(c.itemNome) g.itemNome = c.itemNome;
    }
    let totalFisico = 0;
    const st = statusPorVisita.get(chave) || {status:'em_contagem', rodadas:0};
    // Dia em que a visita fechou = Data Situação da rodada de maior Id Conferência.
    // Fica gravado em cada divergência pra que os filtros por dia/mês/ano funcionem em
    // qualquer ciclo, sem precisar carregar as contagens daquele ciclo na memória.
    let rodadaTopo = -1, diaFechamento = '';
    for(const c of lista){
      if(c.idConferencia>=rodadaTopo && c.dataSituacao){ rodadaTopo = c.idConferencia; diaFechamento = c.dataSituacao.slice(0,10); }
    }
    // Motivo do ajuste (AIR, ADE, AIN...), gravado na divergência pra que a tela
    // possa filtrar por ele sem reler a planilha. Uma visita tem um motivo só —
    // é o mesmo inventário — então basta o da primeira linha que o trouxer.
    const motivoVisita = (lista.find(c=>c.motivo)||{}).motivo || '';
    for(const [item, g] of porItem){
      totalFisico += g.final;
      // REGRA: Rodada 1 é sempre a quantidade sistêmica, a última rodada é a física,
      // diferença = física − sistema. Sem exceção — se o item não tem linha na Rodada 1,
      // é porque o sistema não tinha esse item ali (sistema=0) e só o físico existia no
      // local: uma sobra real encontrada, não um dado ausente pra tratar como bug.
      const sistema = g.sistema ?? 0;
      const diferenca = g.final - sistema;
      const precoUnitario = precoUnitarioDoItem(item);
      // A QRY0843 às vezes vem sem "Item Nome" preenchido — nesse caso usa o nome
      // cadastrado na SIGEQ278 como alternativa, pra não sobrar código repetido no
      // lugar do nome nas listas de itens divergentes.
      const itemNome = g.itemNome || nomePorItem278.get(item) || '';
      // Componente "N" da 051 tem preço 0 por design (não carrega o valor do kit) — não
      // é uma lacuna de dado, então não deve aparecer no diagnóstico de "sem preço".
      const componenteSemValor = (valoracaoPorComponente.get(item)||{}).inInterface==='N';
      divergencias.push({
        id: cicloId+'|'+chave+'|'+item,
        // O Id Inventário fica em campo próprio: dois inventários do MESMO local são
        // eventos diferentes, e sem isso o mesmo item aparece sobrando num e faltando
        // no outro, virando um "par trocado" que não existe.
        cicloId, local, inventario: String(chave).split('|')[1] || '', item, itemNome,
        ean: eanPorItem.get(item) || '', motivo: motivoVisita,
        qtdeSistema: sistema, qtdeFisica: g.final, diferenca,
        precoUnitario, vlFisico: g.final*precoUnitario, vlDivergencia: diferenca*precoUnitario,
        // Valor do saldo lógico: é o denominador da Acurácia Valor, pela mesma
        // razão da de peças — item que sumiu inteiro zera o valor físico e faz a
        // conta estourar.
        vlSistema: sistema*precoUnitario,
        statusLocal: st.status, rodadasLocal: st.rodadas, diaFechamento,
        diagnostico: diferenca!==0 ? 'divergente' : 'correto', componenteSemValor
      });
    }
    pecasFisicasPorLocal.set(local, (pecasFisicasPorLocal.get(local)||0) + totalFisico);
  }

  post('progress', {stage:'Calculando prioridade de auditoria...', pct:78});
  // reincidência: item já teve divergência em ciclo anterior?
  const ciclosAnteriores = (await irGetAllCiclos()).filter(c=>c.id!==cicloId);
  const itensReincidentes = new Set();
  for(const c of ciclosAnteriores){
    const divsAnt = await irGetByCiclo(IR_STORES.divergencias, c.id);
    divsAnt.forEach(d=>{ if(d.diferenca!==0) itensReincidentes.add(d.item); });
  }
  const porItem = new Map();
  for(const d of divergencias){
    if(d.diferenca===0) continue;
    let g = porItem.get(d.item);
    if(!g) g = {valorAbs:0, qtdAbs:0, locais:new Set()};
    g.valorAbs += Math.abs(d.vlDivergencia);
    g.qtdAbs += Math.abs(d.diferenca);
    g.locais.add(d.local);
    porItem.set(d.item, g);
  }
  const maxValor = Math.max(1, ...Array.from(porItem.values()).map(g=>g.valorAbs));
  const maxQtd = Math.max(1, ...Array.from(porItem.values()).map(g=>g.qtdAbs));
  for(const d of divergencias){
    if(d.diferenca===0){ d.prioridade = 0; continue; }
    const g = porItem.get(d.item);
    const nValor = g.valorAbs/maxValor;
    const nQtd = g.qtdAbs/maxQtd;
    const nRecontagens = Math.min(1, Math.max(0, (d.rodadasLocal-2))/3);
    const nReincidencia = itensReincidentes.has(d.item) ? 1 : 0;
    d.prioridade = irCalcularPrioridade(prioridadeConfig, nValor, nQtd, nRecontagens, nReincidencia);
  }

  post('progress', {stage:'Calculando indicadores...', pct:90});
  const exclusoes = (await irGetConfig(IR_CFG_EXCLUSOES)) || [];
  const indicadores = calcularIndicadores({exclusoes, congelados: locais, contagens: contagensLiquidadas, divergencias,
    statusPorLocal: irEhCicloLegadoAIR(cicloNumero, dataAbertura) ? statusPorLocal : statusPorLocalAIR,
    pecasFisicasPorLocal, dataAbertura, dataPrevistaTermino, cicloNumero,
    locaisComCancelamento: locaisComCancelamentoSet.size, tentativasCanceladas, minutosPerdidosCancelamento, sessoesComHorarioRegistrado,
    locaisCanceladosAposBater: locaisCanceladosAposBater.size, locaisCanceladosInterrompidos: locaisCanceladosInterrompidos.size});

  // Só os itens que divergiram entram no store de estoque — guardar a QRY0390
  // inteira seria centenas de milhares de linhas sem uso.
  const itensDivergentes = new Set(divergencias.filter(d=>d.diferenca!==0).map(d=>d.item));
  const estoqueRows = [];
  for(const item of itensDivergentes){
    const porLocal = estoquePorItemLocal.get(item);
    if(!porLocal || !porLocal.size) continue;
    estoqueRows.push({
      id: cicloId+'|'+item, cicloId, item,
      locais: Array.from(porLocal.entries())
        .filter(([,q])=>q!==0)
        .map(([local, qtd])=>({local, qtd, desc: descLocal390.get(local) || ''}))
        .sort((a,b)=>b.qtd-a.qtd)
    });
  }

  post('progress', {stage:'Gravando dados no IndexedDB...', pct:95});
  await irClearCiclo(IR_STORES.estoqueItem, cicloId);
  await irClearCiclo(IR_STORES.locais, cicloId);
  await irClearCiclo(IR_STORES.contagens, cicloId);
  await irClearCiclo(IR_STORES.divergencias, cicloId);
  // Blocos grandes: o custo aqui é o commit de cada transação, não o tamanho dela.
  const grava = async (store, rows, rotulo)=>{
    await irBulkPutTudo(store, rows, (feito, total)=>{
      post('progress', {stage:'Gravando '+rotulo+' ('+feito.toLocaleString('pt-BR')+' de '+total.toLocaleString('pt-BR')+')...', pct:95});
    });
  };
  await grava(IR_STORES.locais, locais, 'base congelada');
  await grava(IR_STORES.contagens, contagens, 'contagens');
  await grava(IR_STORES.divergencias, divergencias, 'divergências');
  await grava(IR_STORES.estoqueItem, estoqueRows, 'estoque por item');
  await irSaveIndicadores(cicloId, indicadores);
  await irSaveImportMeta(cicloId, {
    totalLocaisCongelados: indicadores.locaisCongelados,
    totalContagens: contagens.length,
    totalDivergencias: divergencias.filter(d=>d.diferenca!==0).length,
    linhasSemDataDescartadas, visitasSemContagemFisica,
    totalLinhas843: rows843.length, linhasForaDaJanela, linhasForaDoNet, linhasNaoLiquidadas,
    dataMaisRecenteAceita, dataMaisRecenteForaDaJanela, dataMaisRecenteNoArquivo, ultimaContagemEm,
    janelaAbertura: dataAbertura || '', janelaTermino: dataPrevistaTermino || '',
    itensComEstoque390: estoqueRows.length, temQry390: !!r390,
    // Versão do motor que gerou estes números. Sem isso, um worker servido do cache
    // do navegador reprocessava com o código antigo e o resultado não mudava, sem
    // nenhum sinal na tela de que a correção não tinha rodado.
    motor: IR_INDICADORES_VERSION
  });

  post('progress', {stage:'Concluído.', pct:100});
  self.postMessage({type:'done', indicadores, totalDivergencias: divergencias.filter(d=>d.diferenca!==0).length, totalLocais: locais.length});
}

// d.toISOString() converte pra UTC — como parseDateVal monta o Date com os componentes
// LOCAIS (hora exata da planilha), isso deslocava todo horário em +3h (fuso do Brasil),
// jogando contagens pra coluna de hora errada na matriz de produtividade e, perto da
// virada do dia, até pro dia seguinte nos gráficos "por dia de fechamento". Monta a
// string manualmente, preservando o horário de parede sem passar por UTC.
function isoDateTime(d){
  if(!d) return '';
  const p = n => String(n).padStart(2,'0');
  return d.getFullYear()+'-'+p(d.getMonth()+1)+'-'+p(d.getDate())+'T'+p(d.getHours())+':'+p(d.getMinutes())+':'+p(d.getSeconds());
}

/* Número da rodada de inventário, pra comparar qual é a mais recente. Vem como
   texto e nem sempre é só dígito, então quando não dá pra ler como número cai
   pra comparação de texto — melhor um critério estável do que quebrar. */
function irNumInventario(v){
  const n = parseInt(String(v||'').replace(/\D+/g,''), 10);
  return isNaN(n) ? -1 : n;
}
/* Recorte dos indicadores do ciclo rotativo: só ajuste AIR e só a rodada de
   fechamento de cada local.

   AIR: ADE (auditoria) e AIC (curva) são outros programas de contagem. A
   divergência que eles encontram não é erro da equipe do rotativo e o volume
   deles não faz parte do escopo do ciclo — misturar responde outra pergunta. As
   divergências continuam gravadas com todos os motivos, porque a aba
   Divergências é auditoria do CD inteiro e depende disso; o recorte é só aqui.

   Rodada de fechamento: um local reauditado ganha um Nº Inventário novo. Somar
   as duas rodadas conta o mesmo erro duas vezes — a rodada intermediária já foi
   corrigida pela seguinte. Vale a de maior Nº Inventário. O saldo do sistema já
   é o da própria rodada (Id Conferência 1 dela), então não há o risco de contar
   venda e reposição do intervalo como erro de contagem. */
function irDivergenciasDoCiclo(divergencias){
  const air = divergencias.filter(d=>irEhMotivoInv(d.motivo));
  const ultima = new Map(); // local -> maior Nº Inventário entre as rodadas AIR
  for(const d of air){
    const n = irNumInventario(d.inventario);
    if(!ultima.has(d.local) || n > ultima.get(d.local)) ultima.set(d.local, n);
  }
  return air.filter(d=>irNumInventario(d.inventario) === ultima.get(d.local));
}
/* Ciclo 1 e 2 de 2026 fecharam e foram apresentados ao comitê ANTES da regra acima
   existir (#258, motor 17 — só AIR, só rodada de fechamento, saldo lógico no
   denominador). Reprocessar esses dois ciclos com a regra nova mudaria um número
   já publicado, então eles ficam travados na regra de quando fecharam (motor 16:
   peças divergentes sobre peças CONTADAS — física, não saldo lógico — todo
   motivo entra, só a rodada de fechamento de cada local). Ciclo 3 em diante usa
   a regra atual. */
function irEhCicloLegadoAIR(cicloNumero, dataAbertura){
  const m = /^(\d{4})-\d{2}-\d{2}/.exec(String(dataAbertura||'').trim());
  const ano = m ? +m[1] : (isNaN(new Date(dataAbertura).getTime()) ? null : new Date(dataAbertura).getFullYear());
  // cicloNumero pode chegar como string (ex.: vindo de IndexedDB/JSON) — Number()
  // evita que uma comparação estrita (1 !== '1') derrube a trava silenciosamente.
  const n = Number(cicloNumero);
  return ano===2026 && (n===1 || n===2);
}
/* Nenhuma fórmula reproduziu exatamente o número já publicado do Ciclo 1 e 2 —
   a planilha original ("Base Orçada"/Bseller) tinha correções manuais
   (Erros de Contagens.csv) que não dá pra refazer por código. Esses valores
   são o número literal de quando o ciclo fechou, não um cálculo.
   Ciclo 2: linha "Total" da Base Orçada real (97,8675% peças / 93,7234%
   locais / 92,2351% valor, 1.325.889 peças contadas, 28.274 divergentes,
   55.922 locais contados, 3.510 divergentes, R$131.391.330,63 físico,
   R$10.202.354,92 divergente).
   Ciclo 1: reprocessado com a QRY0843 real do ciclo pela regra atual (mesma
   do Ciclo 3/4 — só AIR, última rodada por local, saldo sistêmico como
   denominador): 96,7753% peças / 86,5103% locais, 1.646.455 contadas /
   1.641.718 sistêmicas / 52.941 divergentes, 56.584 locais contados / 7.633
   divergentes. Bate exatamente com o comparativo já publicado (96,8%/86,5%).
   Valor não trava (dado tratado como variável/não confiável, preço
   incompleto nas fontes que temos). */
function irValoresLegadoLiterais(cicloNumero, dataAbertura){
  if(!irEhCicloLegadoAIR(cicloNumero, dataAbertura)) return null;
  if(cicloNumero===2) return {
    acuraciaPecas: 0.978675439648417, acuraciaLocal: 0.9372340045062766, acuraciaValor: 0.922351384478401,
    pecasContadas: 1325889, pecasDivergentes: 28274,
    // pecasSaldoLogico (tile "Sistêmicas") NÃO entra aqui: a Base Orçada não
    // tem essa coluna separada da física, então fica o saldo sistêmico real
    // calculado (totalSaldoLogico), não um número travado.
    locaisContadosTotal: 55922, locaisDivergentes: 3510,
    valorFisicoTotal: 131391330.6318, valorDivergenteAbsoluto: 10202354.9151
  };
  if(cicloNumero===1) return {
    acuraciaPecas: 0.96775268346939, acuraciaLocal: 0.8651032093878128, acuraciaValor: 0.917,
    pecasContadas: 1646455, pecasDivergentes: 52941, pecasSaldoLogico: 1641718,
    locaisContadosTotal: 56584, locaisDivergentes: 7633
  };
  return null;
}
// Mesma ideia de irDivergenciasDoCiclo (só a rodada de fechamento de cada local),
// mas sem o recorte de motivo — motor 16 não separava AIR de ADE/AIC.
function irDivergenciasLatestAnyMotivo(divergencias){
  const ultima = new Map();
  for(const d of divergencias){
    const n = irNumInventario(d.inventario);
    if(!ultima.has(d.local) || n > ultima.get(d.local)) ultima.set(d.local, n);
  }
  return divergencias.filter(d=>irNumInventario(d.inventario) === ultima.get(d.local));
}
/* O escopo do ciclo é a BASE CONGELADA: local que está nela conta, local que não
   está não conta. É ela que define quais endereços o ciclo foi orçado pra cobrir, e
   por isso é o único norte confiável.

   Antes o escopo era uma lista de prefixos de endereço (AIN, TID, REV, TR...),
   montada pra tirar "endereço de ajuste" do cálculo por supor que a divergência
   lançada ali já tinha sido contada no endereço do erro. A suposição não valia pro
   AIR: ele é um endereço sistêmico usado justamente quando a posição está com pedido
   atrelado e o ajuste NÃO pode ser lançado no endereço físico — ou seja, é o único
   lançamento que existe, não uma segunda via. O efeito era descartar contagem boa:
   mês em que a equipe trabalhou só nesses endereços aparecia com zero peça e zero
   valor no painel mensal.

   O recorte do Inventário é: motivo AIR (irDivergenciasDoCiclo) e local presente na
   base congelada do ciclo. Transitório fica de fora porque não é congelado no ciclo —
   ele é assunto do módulo de Transitórios, não uma exceção escrita em código.

   A aba Divergências continua enxergando tudo, porque é auditoria do CD inteiro. */
function calcularIndicadores({congelados: congeladosTodos, contagens, divergencias: divergenciasTodas, statusPorLocal: statusPorLocalTodos, pecasFisicasPorLocal, dataAbertura, dataPrevistaTermino, cicloNumero,
  locaisComCancelamento, tentativasCanceladas, minutosPerdidosCancelamento, sessoesComHorarioRegistrado,
  locaisCanceladosAposBater, locaisCanceladosInterrompidos, exclusoes}){
  // Escopo do ciclo: a base congelada, inteira. Local fora dela não entra em
  // indicador nenhum; local dentro dela entra, seja qual for o prefixo do endereço.
  // A planilha tem 1 linha por (Local, Nº Inventário) — um local reaberto/recontado
  // no meio do ciclo ganha um Nº Inventário novo e aparece de novo, com o MESMO
  // idLocal. Sem este dedup, "Locais totais (orçados)" contava a mesma posição
  // física 2x (uma por reabertura), inflando o total acima do nº real de locais.
  const congelados = Array.from(new Map(congeladosTodos.map(l=>[l.idLocal, l])).values());
  const noCiclo = new Set(congeladosTodos.map(l=>l.idLocal));
  const statusPorLocal = new Map();
  for(const [local, st] of statusPorLocalTodos) if(noCiclo.has(local)) statusPorLocal.set(local, st);
  const locaisCongelados = congelados.length;
  // Taxa de recontagem/cancelamento: local que teve trabalho de campo cancelado (não
  // fechou porque foi interrompido) sobre o total de locais orçados do ciclo.
  const taxaCancelamento = locaisCongelados>0 ? (locaisComCancelamento||0)/locaisCongelados : 0;
  const horasPerdidasCancelamento = (minutosPerdidosCancelamento||0)/60;

  const clamp01 = (n)=>Math.max(0, Math.min(1, n));
  // Ciclo 1 e 2 de 2026: regra de quando fecharam (motor 16, pré-#258) — todo
  // motivo entra, toda rodada soma, física no denominador da Acurácia Peças. Não
  // dá pra reabrir número já publicado; statusPorLocal de legado (todo motivo) já
  // vem escolhido por quem chamou (runPipeline/recalcularIndicadores).
  const modoLegado = irEhCicloLegadoAIR(cicloNumero, dataAbertura);
  // Daqui pra baixo, "divergencias" é só o recorte do ciclo rotativo (ou, em
  // modoLegado, só o escopo da base congelada — sem recorte de motivo/rodada).
  const divergenciasRecorte = (modoLegado ? irDivergenciasLatestAnyMotivo(divergenciasTodas) : irDivergenciasDoCiclo(divergenciasTodas)).filter(d=>noCiclo.has(d.local));
  /* Gestão de Inventário: (Nº Inventário + Local) com contagem errada e
     justificada, cadastrados à mão, saem da ACURÁCIA (peças, local, valor e as
     quebras por rua/setor/log/mês). Aplicado DEPOIS de escolher a rodada de
     fechamento de cada local: só tem efeito se o inventário informado for o que
     fechou o local — excluir uma rodada intermediária não muda nada, porque ela
     já não entrava na conta. Andamento/concluídos não mudam: o local foi
     trabalhado, só o resultado da contagem não vale pra acurácia. */
  const chaveExclusao = (inv, local)=>irNumInventario(inv)+'|'+String(local==null?'':local).trim();
  const chavesExcluidas = new Set((exclusoes||[]).map(e=>chaveExclusao(e.inventario, e.local)));
  const locaisDesconsiderados = new Set();
  const divergencias = chavesExcluidas.size ? divergenciasRecorte.filter(d=>{
    if(!chavesExcluidas.has(chaveExclusao(d.inventario, d.local))) return true;
    locaisDesconsiderados.add(d.local);
    return false;
  }) : divergenciasRecorte;

  /* Base de cada item na Acurácia Peças/Valor = SALDO DO SISTEMA (a rodada 1, o que
     o WMS dizia ter antes da contagem). É a régua pedida pela operação: acurácia é
     quanto do saldo que o sistema afirmava ter se confirmou na contagem.

     Lado cego conhecido e aceito: item ACHADO do nada (sistema 0, físico 500) entra
     no numerador com base zero — pesa no erro sem somar na base. O clamp01 segura o
     resultado entre 0% e 100%. */
  const baseQtd = (d)=>(d.qtdeSistema||0);
  const valorSistema = (d)=> d.vlSistema!=null ? d.vlSistema : (d.qtdeSistema||0)*(d.precoUnitario||0);
  const baseValor = (d)=>valorSistema(d);

  // Acurácia Peças/Valor e Divergência Peças/Valor só podem considerar locais já
  // CONCLUÍDOS (rodadas bateram = "convergido", ou encerrado após 5 rodadas sem bater
  // = "encerrado_sem_convergencia" — mesmo critério já usado em locaisConcluidos/
  // andamentoCiclo). Local pendente/em contagem/em recontagem ainda pode mudar de
  // rodada no próximo reprocessamento, então não é um número final — incluir ele
  // nesses indicadores media divergência real (de local fechado) com instabilidade
  // temporária (de local que ainda está sendo trabalhado), distorcendo o resultado.
  const LOCAIS_CONCLUIDO = new Set(['convergido','encerrado_sem_convergencia']);
  const divergenciasConcluidas = divergencias.filter(d=>LOCAIS_CONCLUIDO.has(d.statusLocal));

  // Denominador da Acurácia Peças = peças físicas totais dos locais concluídos (última
  // rodada de contagem por local, derivada só da QRY0843: Rodada 1 sistêmica x rodada
  // final física — nunca soma rodada, sempre a última).
  const totalPecasFisicas = divergenciasConcluidas.reduce((s,d)=>s+d.qtdeFisica,0);
  const totalDiferencaAbs = divergenciasConcluidas.reduce((s,d)=>s+Math.abs(d.diferenca),0);
  /* Denominador = saldo SISTÊMICO de cada item (baseQtd = qtdeSistema), não a
     física contada. Item que sumiu inteiro (sistema 500, físico 0) põe 500 no
     numerador e 500 no denominador: erro de 100%, sem estourar. Item ACHADO do
     nada (sistema 0, físico 500) é o lado cego aceito: entra no numerador com
     base zero, pesando no erro sem somar na base — ver comentário na baseQtd
     acima. O clamp01 só segura o resultado final entre 0% e 100%. */
  const totalSaldoLogico = divergenciasConcluidas.reduce((s,d)=>s+baseQtd(d),0);
  const baseAcuraciaPecas = modoLegado ? totalPecasFisicas : totalSaldoLogico;
  const acuraciaPecas = clamp01(baseAcuraciaPecas>0 ? 1-(totalDiferencaAbs/baseAcuraciaPecas) : 1);
  const totalItensContados = divergenciasConcluidas.length;

  // "AIR" (X1) é tratado como um local normal, no mesmo padrão de qualquer outro —
  // entra em Acurácia Valor, na quebra por Rua e por Log sem nenhuma exclusão especial
  // (pedido explícito do usuário: "AIR local é como se fosse um local normal").
  // Acurácia Valor: valorado pela SIGEQ278 (preço de custo) cruzada com a ZBIQ0051
  // (S/N do componente no kit) — não mais pela QRY0114.
  const totalVlFisico = divergenciasConcluidas.reduce((s,d)=>s+d.vlFisico,0);
  const totalVlDivergenciaAbs = divergenciasConcluidas.reduce((s,d)=>s+Math.abs(d.vlDivergencia),0);
  const totalVlSaldoLogico = divergenciasConcluidas.reduce((s,d)=>s+baseValor(d),0);
  const acuraciaValor = clamp01(totalVlSaldoLogico>0 ? 1-(totalVlDivergenciaAbs/totalVlSaldoLogico) : 1);
  const valorDivergenteLiquido = divergenciasConcluidas.reduce((s,d)=>s+d.vlDivergencia,0);
  const valorDivergenteAbsoluto = totalVlDivergenciaAbs;

  // Itens que divergiram em peça mas cujo preço não foi encontrado na SIGEQ278/ZBIQ0051
  // (precoUnitario=0) — o valor divergente desses fica artificialmente R$ 0,00, mesmo
  // com peça/local realmente divergente. Lista pra diagnóstico direto (Dashboard), em
  // vez do usuário ter que adivinhar por que um dia com contagem aparece zerado.
  const semPrecoPorItem = new Map();
  for(const d of divergencias){
    if(d.diferenca===0 || d.precoUnitario>0 || d.componenteSemValor) continue;
    let g = semPrecoPorItem.get(d.item);
    if(!g){ g = {item:d.item, nome:d.itemNome, pecasDivergentes:0, locais:0}; semPrecoPorItem.set(d.item, g); }
    g.pecasDivergentes += Math.abs(d.diferenca);
    g.locais++;
  }
  const itensSemPreco = Array.from(semPrecoPorItem.values()).sort((a,b)=>b.pecasDivergentes-a.pecasDivergentes).slice(0,30);

  // Acurácia Local (Posições) é medida sobre os locais CONTADOS (liquidados), não sobre
  // o total orçado do CD — mesma regra da Acurácia Peças ("1 − divergência ÷ total contado").
  const locaisContadosTotal = statusPorLocal.size;
  // Local desconsiderado (Gestão de Inventário) sai também do denominador.
  let desconsideradosContados = 0;
  for(const l of locaisDesconsiderados) if(statusPorLocal.has(l)) desconsideradosContados++;
  const locaisContadosAcuracia = locaisContadosTotal - desconsideradosContados;
  const locaisComDivergencia = new Set(divergencias.filter(d=>d.diferenca!==0).map(d=>d.local));
  const acuraciaLocal = clamp01(locaisContadosAcuracia>0 ? 1-(locaisComDivergencia.size/locaisContadosAcuracia) : 1);

  let locaisConcluidos = 0, locaisPendentes = 0, locaisEmContagem = 0, locaisNaoIniciados = 0;
  for(const l of congelados){
    const st = statusPorLocal.get(l.idLocal);
    if(!st){ locaisNaoIniciados++; continue; }
    if(st.status==='convergido' || st.status==='encerrado_sem_convergencia') locaisConcluidos++;
    else locaisEmContagem++;
  }
  locaisPendentes = locaisCongelados - locaisConcluidos;
  const andamentoCiclo = locaisCongelados>0 ? locaisConcluidos/locaisCongelados : 0;

  const itensDivergentes = divergenciasConcluidas.filter(d=>d.diferenca!==0).length;

  let qtdRecontagens = 0;
  for(const [, st] of statusPorLocal) if(st.rodadas>2) qtdRecontagens++;

  const contagensFisicas = contagens.filter(c=>c.idConferencia>=2 && c.dataInicioContagem && c.dataFimContagem);
  let somaMin = 0, nMin = 0;
  for(const c of contagensFisicas){
    const ini = new Date(c.dataInicioContagem).getTime(), fim = new Date(c.dataFimContagem).getTime();
    if(fim>ini){ somaMin += (fim-ini)/60000; nMin++; }
  }
  const tempoMedioContagemMin = nMin>0 ? somaMin/nMin : 0;

  const hoje = new Date();
  const abertura = dataAbertura ? new Date(dataAbertura) : hoje;
  const termino = dataPrevistaTermino ? new Date(dataPrevistaTermino) : null;
  const diasDecorridos = Math.max(1, Math.round((hoje-abertura)/86400000));
  const diasRestantes = irDiasUteisEntre(hoje, termino);

  let eficiencia = 0;
  if(termino){
    const diasTotalPlanejados = Math.max(1, Math.round((termino-abertura)/86400000));
    const locaisEsperadosHoje = Math.min(locaisCongelados, locaisCongelados * Math.min(1, diasDecorridos/diasTotalPlanejados));
    const idxQualidade = Math.min(1, acuraciaLocal/IR_META_ACURACIA);
    const idxVelocidade = locaisEsperadosHoje>0 ? Math.min(1, locaisConcluidos/locaisEsperadosHoje) : 1;
    eficiencia = 0.6*idxQualidade + 0.4*idxVelocidade;
  }

  // Quebra por Rua (X1 da Base Congelada) e por Log (Grupo Classe) — espelha os
  // relatórios de referência do usuário. "Posições" aqui é medida sobre os locais
  // já contados no grupo (não sobre o total congelado), igual ao relatório de origem.
  const locaisContadosSet = new Set(Array.from(statusPorLocal.keys()));
  // Peças/Valor usam SÓ locais concluídos (mesmo denominador do KPI do topo:
  // divergenciasConcluidas, não pecasFisicasPorLocal — que somava a física de local
  // ainda em contagem no denominador, mesmo com o numerador já restrito, distorcendo
  // o percentual). Posições/Locais Divergentes continuam sobre TODOS os locais já
  // contados (qualquer status), igual à Acurácia Local do topo — local em recontagem
  // que ainda diverge é uma posição divergente de verdade até fechar.
  function calcAcuraciasSubset(divsTodos, divsConcluidos, baseLocais){
    const totalPecasGrupo = divsConcluidos.reduce((s,d)=>s+d.qtdeFisica,0);
    const totalDiferencaAbs = divsConcluidos.reduce((s,d)=>s+Math.abs(d.diferenca),0);
    // Mesmo denominador do KPI do topo: o saldo do sistema.
    const totalSaldoGrupo = divsConcluidos.reduce((s,d)=>s+baseQtd(d),0);
    const baseGrupo = modoLegado ? totalPecasGrupo : totalSaldoGrupo;
    const acuraciaPecas = clamp01(baseGrupo>0 ? 1-(totalDiferencaAbs/baseGrupo) : 1);
    const totalVlFisico = divsConcluidos.reduce((s,d)=>s+d.vlFisico,0);
    const totalVlDivergenciaAbs = divsConcluidos.reduce((s,d)=>s+Math.abs(d.vlDivergencia),0);
    const totalVlSaldoGrupo = divsConcluidos.reduce((s,d)=>s+baseValor(d),0);
    const acuraciaValor = clamp01(totalVlSaldoGrupo>0 ? 1-(totalVlDivergenciaAbs/totalVlSaldoGrupo) : 1);
    const locaisComDivergencia = new Set(divsTodos.filter(d=>d.diferenca!==0).map(d=>d.local));
    const acuraciaPosicoes = clamp01(baseLocais>0 ? 1-(locaisComDivergencia.size/baseLocais) : 1);
    return {
      acuraciaPecas, acuraciaValor, acuraciaPosicoes,
      pecasContadas: totalPecasGrupo, pecasDivergentes: totalDiferencaAbs,
      pecasSaldoLogico: totalSaldoGrupo,
      itensContados: divsConcluidos.length,
      locaisDivergentes: locaisComDivergencia.size,
      valorDivergenteLiquido: divsConcluidos.reduce((s,d)=>s+d.vlDivergencia,0),
      valorDivergenteAbsoluto: totalVlDivergenciaAbs,
      vlFisicoTotal: totalVlFisico, vlSaldoLogico: totalVlSaldoGrupo
    };
  }
  function agruparPor(campo, rotuloVazio, baseCongelados){
    const base = baseCongelados || congelados;
    // campo pode ser o nome da coluna ou uma função — a rua é X1 + X2 juntos, não
    // uma coluna só.
    const valorDe = typeof campo === 'function' ? campo : (l => l[campo]);
    const chaves = Array.from(new Set(base.map(l=>valorDe(l) || rotuloVazio)));
    return chaves.map(chave=>{
      const locaisDoGrupo = base.filter(l=>(valorDe(l)||rotuloVazio)===chave);
      const idsGrupo = new Set(locaisDoGrupo.map(l=>l.idLocal));
      const locaisOrcados = locaisDoGrupo.length;
      const locaisContados = locaisDoGrupo.filter(l=>locaisContadosSet.has(l.idLocal)).length;
      const divsGrupoTodos = divergencias.filter(d=>idsGrupo.has(d.local));
      const divsGrupoConcluidos = divergenciasConcluidas.filter(d=>idsGrupo.has(d.local));
      // Base da Acurácia Posições do grupo sem os locais desconsiderados (Gestão
      // de Inventário); a coluna "Locais Contados" continua mostrando o real.
      const desconsideradosNoGrupo = locaisDoGrupo.filter(l=>locaisDesconsiderados.has(l.idLocal) && locaisContadosSet.has(l.idLocal)).length;
      return {
        chave, locaisOrcados, locaisContados,
        pctContado: locaisOrcados>0 ? locaisContados/locaisOrcados : 0,
        ...calcAcuraciasSubset(divsGrupoTodos, divsGrupoConcluidos, locaisContados - desconsideradosNoGrupo)
      };
    }).sort((a,b)=>b.locaisOrcados-a.locaisOrcados);
  }
  // AIR entra na quebra por Rua normalmente, como qualquer outro local (sem exclusão).
  const porRua = agruparPor(irRuaDoLocal, '(sem rua)');
  // Mesma rua separada em Picking / Não picking pela classe do local (Resumo por Rua).
  const porRuaTipo = agruparPor(irRuaTipoDoLocal, '(sem rua)');
  // Mesmo resumo no nível X1 e no nível X3 (filtro "Agrupar" da tabela). Versão
  // indexada: no X3 são milhares de grupos e o agruparPor varre a base inteira por grupo.
  function agruparRapido(chaveDe, rotuloVazio){
    const locPorChave = new Map(), chaveDoLocal = new Map();
    for(const l of congelados){ const k = chaveDe(l) || rotuloVazio; chaveDoLocal.set(l.idLocal, k); if(!locPorChave.has(k)) locPorChave.set(k, []); locPorChave.get(k).push(l); }
    const dTodos = new Map(), dConc = new Map();
    const pos = (m, d)=>{ const k = chaveDoLocal.get(d.local); if(k===undefined) return; if(!m.has(k)) m.set(k, []); m.get(k).push(d); };
    divergencias.forEach(d=>pos(dTodos, d)); divergenciasConcluidas.forEach(d=>pos(dConc, d));
    return Array.from(locPorChave.entries()).map(([chave, ls])=>{
      const locaisOrcados = ls.length;
      const locaisContados = ls.filter(l=>locaisContadosSet.has(l.idLocal)).length;
      const descons = ls.filter(l=>locaisDesconsiderados.has(l.idLocal) && locaisContadosSet.has(l.idLocal)).length;
      return { chave, locaisOrcados, locaisContados, pctContado: locaisOrcados>0 ? locaisContados/locaisOrcados : 0,
        ...calcAcuraciasSubset(dTodos.get(chave)||[], dConc.get(chave)||[], locaisContados - descons) };
    });
  }
  const porRuaTipoX1 = agruparRapido(l=>irChaveNivelLocal(l, 1), '(sem rua)');
  const porRuaTipoX3 = agruparRapido(l=>irChaveNivelLocal(l, 3), '(sem rua)');
  // Setor é só o X1, sem o X2 — uma rua inteira (X1+X2) é fina demais pra "qual
  // setor tá pior": o X1 agrupa várias ruas, e é nele que dá pra comparar rápido
  // antes de abrir a tabela por rua pra achar a rua específica dentro do setor.
  const porSetor = agruparPor('x1', '(sem setor)');
  const porLog = agruparPor('grupoClasse', '(sem log)');

  // Locais distintos contados por dia. Cada local é contado UMA ÚNICA VEZ, no dia da
  // sua "Data Situação" na rodada final (maior Id Conferência) — esse é o campo que a
  // QRY0843 usa para marcar quando o status do local foi fechado, e é o mesmo critério
  // da base de referência do usuário (1 local = 1 dia). Usar a Data Início Contagem de
  // cada evento inflava/deslocava a contagem, pois um local pode ter linhas de contagem
  // em vários dias (recontagens) antes de fechar.
  const diaFinalPorLocal = new Map(); // local -> {dia, rodada}
  for(const c of contagens){
    if(c.idConferencia<=1 || !c.dataSituacao) continue;
    // Só as Obs escolhidas no filtro do topo: uma auditoria (ADE) no mesmo local
    // não pode puxar o "dia final" do local para o dia dela.
    if(!modoLegado && !irEhMotivoInv(c.motivo)) continue;
    // Mesmo norte do resto: só local da base congelada. Sem isso, "locais contados"
    // saía de um universo maior que o de peças/valor e que o de locais divergentes —
    // um mês podia mostrar local contado com zero peça e zero valor, e a Acurácia
    // Local vinha inflada por ter denominador maior que o numerador.
    if(!noCiclo.has(c.local)) continue;
    const dia = c.dataSituacao.slice(0,10);
    const atual = diaFinalPorLocal.get(c.local);
    if(!atual || c.idConferencia>atual.rodada) diaFinalPorLocal.set(c.local, {dia, rodada:c.idConferencia});
  }
  // Variante só do gráfico "Contados por Dia" (barras + tooltip por rua): aqui SÓ
  // conta local liquidado com ajuste de motivo AIR, igual ao recorte que fecha local
  // no Dashboard/Setores (irLocaisContadosSet). Local sem divergência ("sem
  // observação") ou liquidado com outro motivo não entra nessas barras — mas segue
  // entrando em Divergentes por Dia e na Evolução Mensal, que usam diaFinalPorLocal
  // sem esse recorte, de propósito.
  const diaFinalPorLocalAIR = new Map(); // local -> {dia, rodada}
  for(const c of contagens){
    if(c.idConferencia<2 || !c.dataSituacao) continue;
    if(!irEhMotivoInv(c.motivo)) continue;
    if(!noCiclo.has(c.local)) continue;
    const dia = c.dataSituacao.slice(0,10);
    const atual = diaFinalPorLocalAIR.get(c.local);
    if(!atual || c.idConferencia>atual.rodada) diaFinalPorLocalAIR.set(c.local, {dia, rodada:c.idConferencia});
  }
  const porDiaMap = new Map();
  for(const {dia} of diaFinalPorLocalAIR.values()){
    porDiaMap.set(dia, (porDiaMap.get(dia)||0)+1);
  }
  const contadosPorDia = Array.from(porDiaMap.entries())
    .map(([dia,total])=>({dia, total}))
    .sort((a,b)=>a.dia.localeCompare(b.dia));

  // Detalhe por dia x Rua (X1 + X2), para o tooltip do gráfico "Contados por Dia":
  // locais distintos (mesmo critério de dia final acima, recorte AIR), peças contadas
  // (soma do QT_FIS do dia) e peças divergentes (soma de |Diferença| das divergências
  // daquele dia, casadas pelo Local).
  const congeladosPorId = new Map(congelados.map(l=>[l.idLocal, l]));
  const diaRuaMap = new Map(); // dia -> Map(rua -> {locais:Set, pecasContadas, pecasDivergentes})
  function getOrInitDiaRua(dia, rua){
    if(!diaRuaMap.has(dia)) diaRuaMap.set(dia, new Map());
    const porRuaDoDia = diaRuaMap.get(dia);
    if(!porRuaDoDia.has(rua)) porRuaDoDia.set(rua, {locais:new Set(), pecasContadas:0, pecasDivergentes:0});
    return porRuaDoDia.get(rua);
  }
  for(const [local, {dia}] of diaFinalPorLocalAIR){
    const rua = irRuaDoLocal(congeladosPorId.get(local)) || '(sem rua)';
    const g = getOrInitDiaRua(dia, rua);
    g.locais.add(local);
    g.pecasContadas += pecasFisicasPorLocal.get(local) || 0;
  }
  for(const d of divergencias){
    const final = diaFinalPorLocalAIR.get(d.local);
    if(!final) continue;
    const rua = irRuaDoLocal(congeladosPorId.get(d.local)) || '(sem rua)';
    const g = getOrInitDiaRua(final.dia, rua);
    g.pecasDivergentes += Math.abs(d.diferenca);
  }
  const porDiaRua = {};
  for(const [dia, porRuaDoDia] of diaRuaMap){
    porDiaRua[dia] = Array.from(porRuaDoDia.entries())
      .map(([rua,g])=>({rua, locais:g.locais.size, pecasContadas:g.pecasContadas, pecasDivergentes:g.pecasDivergentes}))
      .sort((a,b)=>b.locais-a.locais);
  }

  // Divergências por dia (peças, valor absoluto e locais) — mesmo critério de "dia
  // final" usado em contadosPorDia (Data Situação da rodada final do local), só que
  // aqui olha SÓ pros locais que fecharam com pelo menos 1 item divergente. Alimenta
  // o painel do Dashboard "Peças/Valor/Locais Divergentes por Dia" (mesmo layout do
  // gráfico de Produtividade, sem linha de meta) e o boletim.
  // sistema/sistemaValor/locaisTotal somam TODO item (divergente ou não) do dia —
  // é a base (denominador) que dá a acurácia do dia nos gráficos "X Divergentes
  // por Dia". Mesmo recorte de locais que já alimentava pecas/valor/locais (sem
  // isso os dois lados da conta vinham de bases diferentes).
  const diaDivMap = new Map(); // dia -> {pecas, valorAbs, locaisSet, sistema, sistemaValor, locaisTotalSet}
  for(const d of divergencias){
    const final = diaFinalPorLocal.get(d.local);
    if(!final) continue;
    if(!diaDivMap.has(final.dia)) diaDivMap.set(final.dia, {pecas:0, valorAbs:0, locaisSet:new Set(), sistema:0, sistemaValor:0, locaisTotalSet:new Set()});
    const g = diaDivMap.get(final.dia);
    g.sistema += (d.qtdeSistema||0);
    g.sistemaValor += valorSistema(d);
    g.locaisTotalSet.add(d.local);
    if(d.diferenca===0) continue;
    g.pecas += Math.abs(d.diferenca);
    g.valorAbs += Math.abs(d.vlDivergencia);
    g.locaisSet.add(d.local);
  }
  const divergentesPorDia = Array.from(diaDivMap.entries())
    .map(([dia,g])=>({dia, pecas:g.pecas, valor:g.valorAbs, locais:g.locaisSet.size,
      sistema:g.sistema, sistemaValor:g.sistemaValor, locaisTotal:g.locaisTotalSet.size}))
    .sort((a,b)=>a.dia.localeCompare(b.dia));

  // Consolidado por MÊS (YYYY-MM) — alimenta o painel "Evolução mensal" do Dashboard.
  // Cada local entra no mês do seu "dia final" (mesma regra de contadosPorDia), então
  // um local nunca é contado em dois meses. As acurácias seguem exatamente a mesma
  // regra dos KPIs do topo:
  //   • Peças e Valor  -> só locais CONCLUÍDOS (divergenciasConcluidas)
  //   • Locais         -> todos os locais já contados (qualquer status)
  const mesMap = new Map(); // 'YYYY-MM' -> agregados
  function getMes(mes){
    if(!mesMap.has(mes)) mesMap.set(mes, {
      mes, pecasContadas:0, pecasSaldoLogico:0, pecasDivergentes:0, valorContado:0, valorSaldoLogico:0, valorDivergente:0,
      locaisContados:0, locaisDivergentesSet:new Set()
    });
    return mesMap.get(mes);
  }
  const mesFinalPorLocal = new Map(); // local -> 'YYYY-MM'
  for(const [local, {dia}] of diaFinalPorLocal){
    const mes = dia.slice(0,7);
    mesFinalPorLocal.set(local, mes);
    if(locaisDesconsiderados.has(local)) continue; // fora da base da acurácia do mês
    getMes(mes).locaisContados++;
  }
  for(const d of divergenciasConcluidas){
    const mes = mesFinalPorLocal.get(d.local);
    if(!mes) continue;
    const g = getMes(mes);
    g.pecasContadas   += d.qtdeFisica;
    g.pecasSaldoLogico += baseQtd(d);
    g.pecasDivergentes += Math.abs(d.diferenca);
    g.valorContado    += d.vlFisico;
    g.valorSaldoLogico += baseValor(d);
    g.valorDivergente += Math.abs(d.vlDivergencia);
  }
  for(const d of divergencias){
    if(d.diferenca===0) continue;
    const mes = mesFinalPorLocal.get(d.local);
    if(!mes) continue;
    getMes(mes).locaisDivergentesSet.add(d.local);
  }
  const porMes = Array.from(mesMap.values())
    .map(g=>{
      const locaisDivergentes = g.locaisDivergentesSet.size;
      return {
        mes: g.mes,
        pecasContadas: g.pecasContadas, pecasSaldoLogico: g.pecasSaldoLogico,
        pecasDivergentes: g.pecasDivergentes,
        valorContado: g.valorContado, valorSaldoLogico: g.valorSaldoLogico,
        valorDivergente: g.valorDivergente,
        locaisContados: g.locaisContados, locaisDivergentes,
        acuraciaPecas: clamp01((modoLegado?g.pecasContadas:g.pecasSaldoLogico)>0 ? 1-(g.pecasDivergentes/(modoLegado?g.pecasContadas:g.pecasSaldoLogico)) : 1),
        acuraciaValor: clamp01(g.valorSaldoLogico>0 ? 1-(g.valorDivergente/g.valorSaldoLogico) : 1),
        acuraciaLocal: clamp01(g.locaisContados>0 ? 1-(locaisDivergentes/g.locaisContados) : 1)
      };
    })
    .sort((a,b)=>a.mes.localeCompare(b.mes));

  // Saldo líquido por item (para ranking de maiores sobras/faltas)
  const porItemSaldo = new Map();
  for(const d of divergencias){
    if(d.diferenca===0) continue;
    let g = porItemSaldo.get(d.item);
    if(!g) g = {item:d.item, descricao:d.itemNome, saldoQtd:0, saldoValor:0, locais:new Set()};
    g.saldoQtd += d.diferenca;
    g.saldoValor += d.vlDivergencia;
    g.locais.add(d.local);
    porItemSaldo.set(d.item, g);
  }
  const itensSaldo = Array.from(porItemSaldo.values()).map(g=>({...g, locais:g.locais.size}));
  const topItensPositivos = itensSaldo.filter(i=>i.saldoQtd>0).sort((a,b)=>b.saldoQtd-a.saldoQtd).slice(0,10);
  const topItensNegativos = itensSaldo.filter(i=>i.saldoQtd<0).sort((a,b)=>a.saldoQtd-b.saldoQtd).slice(0,10);
  const topItensPositivosValor = itensSaldo.filter(i=>i.saldoValor>0).sort((a,b)=>b.saldoValor-a.saldoValor).slice(0,10);
  const topItensNegativosValor = itensSaldo.filter(i=>i.saldoValor<0).sort((a,b)=>a.saldoValor-b.saldoValor).slice(0,10);

  // Produtividade por colaborador (exclui contagem 1 = abertura)
  const porUsuario = new Map();
  for(const c of contagens){
    if(c.idConferencia<=1 || !c.usuario) continue;
    let g = porUsuario.get(c.usuario);
    if(!g) g = {locais:new Set(), itens:0, contagens:0, minutos:0, nMin:0};
    g.locais.add(c.local); g.itens++; g.contagens++;
    if(c.dataInicioContagem && c.dataFimContagem){
      const ini=new Date(c.dataInicioContagem).getTime(), fim=new Date(c.dataFimContagem).getTime();
      if(fim>ini){ g.minutos += (fim-ini)/60000; g.nMin++; }
    }
    porUsuario.set(c.usuario, g);
  }
  const rankingProdutividade = Array.from(porUsuario.entries()).map(([usuario,g])=>({
    usuario, locais: g.locais.size, itens: g.itens, contagens: g.contagens,
    tempoMedioMin: g.nMin>0 ? g.minutos/g.nMin : 0
  })).sort((a,b)=>b.locais-a.locais);

  const indicadoresFinais = {
    _v: IR_INDICADORES_VERSION, obsInv: irInvObsChave(),
    locaisCongelados, locaisContadosTotal, locaisConcluidos, locaisPendentes, locaisEmContagem, locaisNaoIniciados,
    andamentoCiclo, acuraciaPecas, acuraciaLocal, acuraciaValor, meta: IR_META_ACURACIA,
    // Gestão de Inventário: quantos locais saíram da acurácia por exclusão manual,
    // e a base de locais que de fato entrou na Acurácia Local.
    locaisDesconsiderados: locaisDesconsiderados.size, locaisContadosAcuracia,
    itensDivergentes, itensContados: totalItensContados, valorDivergenteLiquido, valorDivergenteAbsoluto,
    locaisDivergentes: locaisComDivergencia.size, valorFisicoTotal: totalVlFisico,
    valorSaldoLogico: totalVlSaldoLogico,
    locaisComCancelamento: locaisComCancelamento||0, tentativasCanceladas: tentativasCanceladas||0,
    locaisCanceladosAposBater: locaisCanceladosAposBater||0, locaisCanceladosInterrompidos: locaisCanceladosInterrompidos||0,
    horasPerdidasCancelamento, sessoesComHorarioRegistrado: sessoesComHorarioRegistrado||0, taxaCancelamento,
    itensSemPreco, itensSemPrecoTotal: semPrecoPorItem.size,
    pecasContadas: totalPecasFisicas, pecasDivergentes: totalDiferencaAbs,
    // Saldo sistêmico de verdade (soma de qtdeSistema), pra mostrar na tela —
    // SEMPRE esse número, mesmo em modoLegado, onde a Acurácia usa a física
    // como denominador (baseAcuraciaPecas); misturar os dois fazia "Sistêmicas"
    // aparecer igual a "Contadas", que é duas métricas diferentes viradas uma.
    pecasSaldoLogico: totalSaldoLogico,
    qtdRecontagens, tempoMedioContagemMin, diasRestantes, eficiencia,
    rankingProdutividade, porRua, porRuaTipo, porRuaTipoX1, porRuaTipoX3, porSetor, porLog, contadosPorDia, porDiaRua, divergentesPorDia, porMes,
    topItensPositivos, topItensNegativos, topItensPositivosValor, topItensNegativosValor
  };
  // Ciclo 1 e 2 de 2026: número literal de quando o ciclo fechou, por cima do
  // cálculo acima — ver irValoresLegadoLiterais.
  return Object.assign(indicadoresFinais, irValoresLegadoLiterais(cicloNumero, dataAbertura));
}

/* ============================================================
   QRY410 — Perdas e Ganhos no CD
   Independente do ciclo rotativo: processa por ano (extraído de Dt.Mov.), não
   depende de nenhum arquivo dos outros slots. Ver irClassificarMotivo410() em
   rules.js pras regras de negócio (Id Depósito 21 fora, só Lógica 301/302, Saída = negativo, legenda
   de motivos — editável em Configurações).
   ============================================================ */
async function runPipeline410({buf410}){
  post('progress', {stage:'Lendo QRY410...', pct:5});
  // Sem cellDates: a data vem como número serial do Excel e o parseDateVal
  // converte pelos componentes exatos (dia/mês/ano/hora), sem passar por fuso.
  // Com cellDates o SheetJS monta a data em hora LOCAL, e a leitura por UTC
  // jogava todo lançamento depois das 21h do último dia pro mês seguinte (em
  // UTC-3, 31/10 22:30 é 01/11 01:30 UTC) — foi a diferença de R$ 47,45 do AIR
  // de outubro contra a dinâmica da 410.
  const wb410 = irLerPlanilha(buf410, {semCellDates:true});
  const rows410 = sheetToRows(wb410, ALIAS_410, ['dtMov','sentido','vlMov']);
  if(!rows410.length) throw new Error('QRY410: planilha vazia.');
  const r410 = buildAliasResolver(Object.keys(rows410[0]), ALIAS_410);
  validateColumns(r410, ['dtMov','sentido','vlMov'], 'QRY410');
  // Legenda editável em Configurações — semeia com o padrão de fábrica na primeira vez.
  const legenda410 = await irSeedNet410LegendaIfEmpty();

  post('progress', {stage:'Processando '+rows410.length+' linha(s) da QRY410...', pct:15});
  const porAno = new Map();
  function getAno(ano){
    if(!porAno.has(ano)) porAno.set(ano, {
      porMes:new Map(), porItemMes:new Map(),
      // porDia = mesma quebra, mas por dia — pra responder "o que aconteceu ontem"
      // rápido, sem esperar o mês fechar pra dar pra investigar.
      porDia:new Map(), porItemDia:new Map(),
      porObs:new Map(), porObsMes:new Map(),
      // Depto (coluna "Nome Depto" da QRY410) — só conta movimento de motivo
      // considerado pro Net, mesmo critério da quebra por Obs mês a mês.
      porDepto:new Map(), porDeptoMes:new Map(),
      porItem:new Map(), totalLinhas:0, linhasExcluidasDeposito21:0, linhasExcluidasLogica:0,
      linhasSentidoInferido:0, valorSentidoInferido:0, exemplosSentidoInferido:[],
      // Linhas cruas da própria 410, só Lógica 301/302 — alimenta a tabela de
      // detalhe da aba Net (visão linha a linha, não agregada). Os totais de
      // Net Ano/Mês de cada linha só ficam prontos depois do laço principal
      // (porItem/porItemMes só fecham quando todas as linhas já passaram),
      // por isso aqui só guarda os dados crus e anota os dois Nets depois.
      linhasLogica:[]
    });
    return porAno.get(ano);
  }
  // Acumula um movimento num período (mês OU dia) — mesma lógica pros dois níveis,
  // só muda a chave e os Maps de destino.
  function acumularPeriodo(porPeriodo, porItemPeriodo, chave, sinal, valor, qtd, item, nomeItem, clsId, evid){
    if(!porPeriodo.has(chave)) porPeriodo.set(chave, {ganhos:0, perdas:0, ganhosAIR:0, perdasAIR:0});
    const gp = porPeriodo.get(chave);
    if(sinal>0){ gp.ganhos += valor; if(clsId==='AIR') gp.ganhosAIR += valor; }
    else if(sinal<0){ gp.perdas += valor; if(clsId==='AIR') gp.perdasAIR += valor; }
    if(!item) return;
    if(!porItemPeriodo.has(chave)) porItemPeriodo.set(chave, new Map());
    const itensDoPeriodo = porItemPeriodo.get(chave);
    if(!itensDoPeriodo.has(item)) itensDoPeriodo.set(item, {item, nome:nomeItem, saldoValor:0, ganhos:0, perdas:0, saldoQtd:0, ganhosQtd:0, perdasQtd:0, porObs:new Map(), movs:[]});
    const gi = itensDoPeriodo.get(item);
    gi.saldoValor += valor;
    gi.saldoQtd += qtd;
    if(sinal>0){ gi.ganhos += valor; gi.ganhosQtd += qtd; } else if(sinal<0){ gi.perdas += valor; gi.perdasQtd += qtd; }
    gi.porObs.set(clsId, (gi.porObs.get(clsId)||0) + valor);
    // Evidência do lançamento (doc/usuário/data) — cap de 300 por item/período só pra
    // não deixar um item com movimentação anormalmente repetitiva inflar o resumo.
    if(evid && gi.movs.length<300) gi.movs.push(evid);
  }
  // Monta o array final de um nível de período (mês ou dia) — cobertura, saldoAno
  // (sempre do ANO INTEIRO, não do período) e top itens, do mesmo jeito nos dois níveis.
  function finalizarPeriodos(porPeriodo, porItemPeriodo, porItemAno, chaveLabel){
    return Array.from(porPeriodo.entries()).sort((a,b)=>a[0].localeCompare(b[0])).map(([chave,p])=>{
      const itensDoPeriodo = Array.from((porItemPeriodo.get(chave)||new Map()).values()).map(i=>{
        const saldoAIR = i.porObs.get('AIR')||0;
        const porObsArr = Array.from(i.porObs.entries()).map(([id,valor])=>({id, valor})).sort((a,b)=>Math.abs(b.valor)-Math.abs(a.valor));
        const itemAno = porItemAno.get(i.item) || {};
        const movimentos = (i.movs||[]).slice().sort((a,b)=>(a.dataHora||'').localeCompare(b.dataHora||''));
        return {item:i.item, nome:i.nome, saldoValor:i.saldoValor, ganhos:i.ganhos, perdas:i.perdas,
          saldoQtd:i.saldoQtd, ganhosQtd:i.ganhosQtd, perdasQtd:i.perdasQtd, saldoQtdAno: itemAno.saldoQtd||0,
          saldoAIR, saldoOutros:i.saldoValor-saldoAIR, saldoAno: itemAno.saldoValor||0, porObs:porObsArr, movimentos};
      });
      const net = p.ganhos+p.perdas;
      const netAIR = p.ganhosAIR+p.perdasAIR;
      return {
        [chaveLabel]: chave, ganhos:p.ganhos, perdas:p.perdas, net, netAbs: Math.abs(net), netAIR, netOutros: net-netAIR,
        // Sem slice aqui — a UI decide quantos mostrar com base na cobertura acumulada
        // da movimentação (não dá pra saber de antemão se os itens que explicam o
        // período são 5 ou 50).
        topItensPositivos: itensDoPeriodo.filter(i=>i.saldoValor>0).sort((a,b)=>b.saldoValor-a.saldoValor),
        topItensNegativos: itensDoPeriodo.filter(i=>i.saldoValor<0).sort((a,b)=>a.saldoValor-b.saldoValor)
      };
    });
  }
  // Linhas que antes sumiam sem aviso — ficam registradas pra tela mostrar.
  // Sem data não tem mês/ano: vai pra todos os anos do resumo.
  const semData = {linhas:0, valor:0, exemplos:[]};
  const exemplo410 = (row)=>({item:String(getVal(row, r410.item)||'').trim(), logica:String(getVal(row, r410.logica)||'').trim(),
    sentido:String(getVal(row, r410.sentido)||'').trim(), vlMov:parseNumber(getVal(row, r410.vlMov)),
    dtMov:String(getVal(row, r410.dtMov)??''), obsWms:String(getVal(row, r410.obsWms)||'').trim(),
    numDoc:String(getVal(row, r410.numDoc)||'').trim()});
  let processadas = 0;
  for(const row of rows410){
    processadas++;
    if(processadas % 20000 === 0){
      post('progress', {stage:'Processando linha '+processadas+' de '+rows410.length+' (QRY410)...', pct:15+Math.round(processadas/rows410.length*60)});
    }
    const dt = parseDateVal(getVal(row, r410.dtMov));
    if(!dt){
      const lg = String(getVal(row, r410.logica)||'').trim();
      if(!r410.logica || lg==='301' || lg==='302'){
        semData.linhas++; semData.valor += parseNumber(getVal(row, r410.vlMov));
        if(semData.exemplos.length<20) semData.exemplos.push(exemplo410(row));
      }
      continue;
    }
    // Componentes LOCAIS: o parseDateVal monta a data em hora local a partir dos
    // componentes exatos da célula (serial do Excel ou texto dd/mm/aaaa), então
    // é por eles que se lê dia/mês/ano — o mesmo que a dinâmica da 410 mostra.
    const ano = dt.getFullYear();
    const mes = ano+'-'+String(dt.getMonth()+1).padStart(2,'0');
    const dia = mes+'-'+String(dt.getDate()).padStart(2,'0');
    const g = getAno(ano);
    g.totalLinhas++;

    // Id Depósito 21 fica de fora de tudo (regra explícita do usuário).
    const idDeposito = parseInt(parseNumber(getVal(row, r410.idDeposito)), 10);
    if(idDeposito===21){ g.linhasExcluidasDeposito21++; continue; }

    // Net oficial = só Lógica 301 e 302 (regra explícita do usuário — é como a
    // dinâmica da própria 410 fecha). Outras lógicas ficam de fora de tudo,
    // inclusive da quebra por Obs. Arquivo sem a coluna Lógica não tem como
    // filtrar: entra inteiro, como antes, e a tela avisa.
    if(r410.logica){
      const lg = String(getVal(row, r410.logica)||'').trim();
      if(lg!=='301' && lg!=='302'){ g.linhasExcluidasLogica++; continue; }
    }

    // Sentido sem acento e pelo começo ("Saída", "SAIDA", "S"...). Quando não
    // dá pra reconhecer, vale o sinal do próprio Vl.Mov. (é o que a dinâmica da
    // 410 soma) — antes o sinal virava 0 e o lançamento sumia do Net sem aviso.
    const sentido = String(getVal(row, r410.sentido)||'').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'');
    const vlBruto = parseNumber(getVal(row, r410.vlMov));
    const vlAbs = Math.abs(vlBruto);
    const qtdAbs = Math.abs(parseNumber(getVal(row, r410.quantidade)));
    let sinal = sentido.startsWith('s') ? -1 : (sentido.startsWith('e') ? 1 : 0);
    if(!sinal && vlBruto){
      sinal = vlBruto<0 ? -1 : 1;
      g.linhasSentidoInferido++; g.valorSentidoInferido += sinal*vlAbs;
      if(g.exemplosSentidoInferido.length<20) g.exemplosSentidoInferido.push({...exemplo410(row), mes});
    }
    const valor = sinal*vlAbs;
    const qtd = sinal*qtdAbs;

    /* Observação WMS manda; vazia, cai na coluna Observacao. O texto escolhido é o
       mesmo que vai pra classificação, pra quebra por motivo e pra evidência — assim
       o que a tela mostra é o que de fato foi classificado. Vazio nas duas é vazio
       mesmo: entra como "(sem observação)", que é o caso que precisa aparecer. */
    const obsRaw = String(getVal(row, r410.obsWms) || '').trim()
                || String(getVal(row, r410.observacao) || '').trim();
    const cls = irClassificarMotivo410(obsRaw, legenda410);

    // Quebra por Obs: mostra TODOS os motivos (considerados ou não), pra transparência.
    if(!g.porObs.has(cls.id)) g.porObs.set(cls.id, {id:cls.id, legenda:cls.legenda, considerarNet:cls.considerarNet, saida:0, entrada:0});
    const go = g.porObs.get(cls.id);
    if(sinal<0) go.saida += valor;
    else if(sinal>0) go.entrada += valor;

    // Mesma quebra por Obs, mas por mês — alimenta a tabela "Net por Observação" da
    // aba Net, que precisa respeitar o mês selecionado (a de cima é só do ano inteiro).
    if(!g.porObsMes.has(mes)) g.porObsMes.set(mes, new Map());
    const porObsDoMes = g.porObsMes.get(mes);
    if(!porObsDoMes.has(cls.id)) porObsDoMes.set(cls.id, {id:cls.id, legenda:cls.legenda, considerarNet:cls.considerarNet, saida:0, entrada:0});
    const goMes = porObsDoMes.get(cls.id);
    if(sinal<0) goMes.saida += valor;
    else if(sinal>0) goMes.entrada += valor;

    // Linha a linha da 410, só Lógica 301/302 — independe de Considerar Net (é
    // uma visão crua, não um agregado). Os campos Net Ano/Mês ficam de fora
    // aqui e são preenchidos depois, quando porItem/porItemMes já tiverem
    // somado todas as linhas do ano.
    const logicaVal = String(getVal(row, r410.logica)||'').trim();
    if(logicaVal==='301' || logicaVal==='302'){
      g.linhasLogica.push({
        item: String(getVal(row, r410.item)||'').trim(),
        nome: String(getVal(row, r410.nomeItem)||'').trim(),
        idDepto: String(getVal(row, r410.idDepto)||'').trim(),
        depto: String(getVal(row, r410.depto)||'').trim(),
        // Depósito (id e nome) — o painel Net do app de fechamento mostra o Net por depósito.
        idDeposito: isNaN(idDeposito) ? '' : String(idDeposito),
        deposito: String(getVal(row, r410.deposito)||'').trim(),
        fornecedor: String(getVal(row, r410.fornecedor)||'').trim(),
        localDesc: String(getVal(row, r410.localDesc)||'').trim(),
        dtMov: isoDateTime(dt),
        mes, logica: logicaVal,
        qtd, valor,
        numDoc: String(getVal(row, r410.numDoc)||'').trim(),
        observacao: String(getVal(row, r410.observacao)||'').trim(),
        obsWms: String(getVal(row, r410.obsWms)||'').trim(),
        usuario: String(getVal(row, r410.usuario)||'').trim(),
        dataHora: isoDateTime(parseDateVal(getVal(row, r410.dataHora)))
      });
    }

    if(!cls.considerarNet) continue; // resto (mês/dia, item, depto) só conta com motivos válidos pro Net

    // Quebra por Departamento (ano e mês) — mesma regra da quebra por Obs: só
    // motivo considerado pro Net entra aqui.
    const depto = String(getVal(row, r410.depto)||'').trim() || '(sem depto)';
    if(!g.porDepto.has(depto)) g.porDepto.set(depto, {id:depto, saida:0, entrada:0});
    const gd = g.porDepto.get(depto);
    if(sinal<0) gd.saida += valor; else if(sinal>0) gd.entrada += valor;
    if(!g.porDeptoMes.has(mes)) g.porDeptoMes.set(mes, new Map());
    const porDeptoDoMes = g.porDeptoMes.get(mes);
    if(!porDeptoDoMes.has(depto)) porDeptoDoMes.set(depto, {id:depto, saida:0, entrada:0});
    const gdMes = porDeptoDoMes.get(depto);
    if(sinal<0) gdMes.saida += valor; else if(sinal>0) gdMes.entrada += valor;

    const item = String(getVal(row, r410.item)||'').trim();
    const nomeItem = String(getVal(row, r410.nomeItem)||'').trim();

    // Saldo do item no ANO INTEIRO — usado tanto pro "saldo no ano" do painel mensal
    // quanto pro do painel diário (é sempre o mesmo número, o ano não muda por dia).
    if(item){
      if(!g.porItem.has(item)) g.porItem.set(item, {item, nome:nomeItem, saldoValor:0, saldoQtd:0});
      const gItem = g.porItem.get(item);
      gItem.saldoValor += valor;
      gItem.saldoQtd += qtd;
    }

    // Evidência (documento/usuário/data-hora do lançamento) — prova de quem fez o
    // ajuste e quando, pra responder "evidencie essa divergência" sem precisar abrir
    // a planilha original.
    const evid = {
      numDoc: String(getVal(row, r410.numDoc)||'').trim(),
      usuario: String(getVal(row, r410.usuario)||'').trim(),
      dataHora: isoDateTime(parseDateVal(getVal(row, r410.dataHora))),
      sentido: sinal>0?'Entrada':(sinal<0?'Saída':''),
      qtd: qtdAbs, valor: vlAbs, obsWms: obsRaw
    };

    acumularPeriodo(g.porMes, g.porItemMes, mes, sinal, valor, qtd, item, nomeItem, cls.id, evid);
    acumularPeriodo(g.porDia, g.porItemDia, dia, sinal, valor, qtd, item, nomeItem, cls.id, evid);
  }

  post('progress', {stage:'Consolidando resumo por ano (QRY410)...', pct:80});
  const anos = Array.from(porAno.keys()).sort((a,b)=>b-a);
  const resumos = {};
  for(const ano of anos){
    const g = porAno.get(ano);
    const porMes = finalizarPeriodos(g.porMes, g.porItemMes, g.porItem, 'mes');
    porMes.forEach(m=>{
      const mapaObsMes = g.porObsMes.get(m.mes) || new Map();
      m.porObs = Array.from(mapaObsMes.values()).map(o=>({...o, totalGeral:o.saida+o.entrada}));
      const mapaDeptoMes = g.porDeptoMes.get(m.mes) || new Map();
      m.porDepto = Array.from(mapaDeptoMes.values()).map(o=>({...o, totalGeral:o.saida+o.entrada}));
    });
    const porDia = finalizarPeriodos(g.porDia, g.porItemDia, g.porItem, 'dia');
    const porObs = Array.from(g.porObs.values()).map(o=>({...o, totalGeral: o.saida+o.entrada}))
      .sort((a,b)=>Math.abs(b.totalGeral)-Math.abs(a.totalGeral));
    const porDepto = Array.from(g.porDepto.values()).map(o=>({...o, totalGeral: o.saida+o.entrada}))
      .sort((a,b)=>Math.abs(b.totalGeral)-Math.abs(a.totalGeral));
    const itens = Array.from(g.porItem.values());
    const topItensPositivos = itens.filter(i=>i.saldoValor>0).sort((a,b)=>b.saldoValor-a.saldoValor).slice(0,20);
    const topItensNegativos = itens.filter(i=>i.saldoValor<0).sort((a,b)=>a.saldoValor-b.saldoValor).slice(0,20);
    const totalGanhos = porMes.reduce((s,m)=>s+m.ganhos,0);
    const totalPerdas = porMes.reduce((s,m)=>s+m.perdas,0);
    // Net Ano/Mês de cada linha de detalhe (301/302) — só dá pra calcular aqui,
    // depois que porItem/porItemMes já somaram TODAS as linhas do ano (inclusive
    // as de outras Lógicas/motivos do mesmo item).
    const linhasLogica = g.linhasLogica.map(l=>{
      const itemAno = g.porItem.get(l.item) || {saldoValor:0, saldoQtd:0};
      const itemMesMapa = g.porItemMes.get(l.mes);
      const itemMes = itemMesMapa && itemMesMapa.get(l.item);
      return {
        ...l,
        netAnoValor: itemAno.saldoValor||0, netAnoPecas: itemAno.saldoQtd||0,
        netMesValor: itemMes ? itemMes.saldoValor : 0, netMesPecas: itemMes ? itemMes.saldoQtd : 0
      };
    });
    resumos[ano] = {
      ano, totalLinhas:g.totalLinhas, linhasExcluidasDeposito21:g.linhasExcluidasDeposito21,
      linhasExcluidasLogica:g.linhasExcluidasLogica, temColunaLogica: !!r410.logica,
      linhasSentidoInferido:g.linhasSentidoInferido, valorSentidoInferido:g.valorSentidoInferido, exemplosSentidoInferido:g.exemplosSentidoInferido,
      linhasSemData:semData.linhas, valorSemData:semData.valor, exemplosSemData:semData.exemplos,
      porMes, porDia, porObs, porDepto, topItensPositivos, topItensNegativos, linhasLogica,
      totalGanhos, totalPerdas, totalNet: totalGanhos+totalPerdas, totalNetAbs: Math.abs(totalGanhos+totalPerdas)
    };
  }
  post('progress', {stage:'Concluído.', pct:100});
  self.postMessage({type:'done410', anos, resumos});
}
