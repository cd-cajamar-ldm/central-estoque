/* ============================================================
   INDICADORES DE TRANSITÓRIOS
   Pensado como um especialista em estoque olharia o transitório: ele é saldo que
   saiu do fluxo normal e só deveria passar por ali por 48h. Então as perguntas
   são: quanto dinheiro está parado, há quanto tempo, de quem é a conta, quanto
   já virou risco de perda e se está melhorando ou piorando.

   Tudo sai das mesmas bases do dash (QRY0390 + QRY0160 + QRY410) e da classe
   local do WMS — sem número que o dash não mostre.
   ============================================================ */
const IR_IX_FAIXAS = [
  {k:'p',   rot:'0–1 d',   sub:'no prazo',  min:0,  max:2,        cor:'#1F8A52'},
  {k:'d2',  rot:'2–6 d',   sub:'',          min:2,  max:7,        cor:'#F2A900'},
  {k:'d7',  rot:'7–14 d',  sub:'',          min:7,  max:15,       cor:'#FE5000'},
  {k:'d15', rot:'15–29 d', sub:'',          min:15, max:30,       cor:'#E03A12'},
  {k:'d30', rot:'30–59 d', sub:'',          min:30, max:60,       cor:'#B3261E'},
  {k:'d60', rot:'60–89 d', sub:'',          min:60, max:90,       cor:'#8A1C16'},
  {k:'d90', rot:'90 d +',  sub:'',          min:90, max:Infinity, cor:'#5C120E'}
];
function irIxDados(){
  const c = irTransCalc();
  const setores = c.lista.filter(g=>g.setor && g.setor!=='IGN');
  const temData = irTransTemData();
  const hoje = Date.parse(new Date().toISOString().slice(0,10)+'T00:00:00');
  const dup = irTransGanhoPorLocal();
  const faixas = IR_IX_FAIXAS.map(f=>({...f, valor:0, qtd:0}));
  const semData = {valor:0, qtd:0};
  const porSetor = [], porChave = new Map(), itens = new Map();
  const tot = {valor:0, qtd:0, nEnd:0, fora:0, ge30:0, dup:0, idadeSoma:0, valorIdade:0, nTrans:0};
  for(const g of setores){
    const s = {setor:g.setor, valor:0, qtd:0, nEnd:g.locais.length, fora:0, ge30:0, dup:0, idadeSoma:0, valorIdade:0, chaves:new Set()};
    for(const l of g.locais){
      const chave = irTransChave(l);
      s.chaves.add(chave);
      if(!porChave.has(chave)) porChave.set(chave, {chave, setor:g.setor, valor:0, fora:0, idadeMax:0, nEnd:0});
      const pc = porChave.get(chave); pc.nEnd++;
      const d = dup.get(l.local); if(d){ s.dup += d.valor; }
      const itensDia = l.itensDia;
      let valorDatado = 0;
      if(temData && itensDia && Object.keys(itensDia).length){
        for(const dia in itensDia){
          const dias = Math.max(0, Math.round((hoje - Date.parse(dia+'T00:00:00')) / 86400000));
          const fx = faixas.find(f=>dias>=f.min && dias<f.max) || faixas[faixas.length-1];
          for(const item in itensDia[dia]){
            const v = itensDia[dia][item], val = v.valor||0, q = v.qtd||0;
            fx.valor += val; fx.qtd += q; valorDatado += val;
            s.valor += val; s.qtd += q; s.idadeSoma += val*dias; s.valorIdade += val;
            if(dias>=2){ s.fora += val; pc.fora += val; }
            if(dias>=30) s.ge30 += val;
            pc.valor += val; if(dias>pc.idadeMax) pc.idadeMax = dias;
            if(dias>=7){
              if(!itens.has(item)) itens.set(item, {item, valor:0, qtd:0, dias:0, locais:new Set(), setor:g.setor});
              const it = itens.get(item); it.valor += val; it.qtd += q; it.locais.add(l.local);
              if(dias>it.dias) it.dias = dias;
            }
          }
        }
      }
      // Saldo do endereço que não tem data de movimento: não dá pra dizer a idade.
      const resto = Math.max(0, (l.valor||0) - valorDatado);
      if(resto>0.5){
        semData.valor += resto; semData.qtd += Math.max(0, (l.qtd||0));
        s.valor += resto; pc.valor += resto;
        if(temData){ s.fora += resto; pc.fora += resto; }
      }
    }
    s.nTrans = s.chaves.size;
    porSetor.push(s);
    for(const k of ['valor','qtd','nEnd','fora','ge30','dup','idadeSoma','valorIdade','nTrans']) tot[k] += s[k];
  }
  const ant = (IR.transHistorico||[]).filter(h=>h.dia < new Date().toISOString().slice(0,10)).pop() || null;
  const naoClass = c.lista.find(g=>!g.setor);
  return {c, setores, temData, faixas, semData, porSetor, tot,
    topChaves: Array.from(porChave.values()).sort((a,b)=>b.fora-a.fora).slice(0,10),
    topItens: Array.from(itens.values()).sort((a,b)=>b.valor-a.valor).slice(0,10),
    ant, naoClass, idadeMedia: tot.valorIdade>0 ? tot.idadeSoma/tot.valorIdade : null};
}
function irIxDelta(atual, anterior, dia){
  if(anterior==null || !isFinite(anterior) || anterior<=0) return '';
  const p = (atual-anterior)/anterior;
  const cls = Math.abs(p)<0.005 ? 'ix-d-igual' : (p<0 ? 'ix-d-bom' : 'ix-d-ruim');
  const seta = Math.abs(p)<0.005 ? '＝' : (p<0 ? '▼' : '▲');
  return `<span class="ix-delta ${cls}" title="Comparado a ${irEsc(dia.slice(8,10)+'/'+dia.slice(5,7))}">${seta} ${irFmtPct(Math.abs(p))} <i>vs ${irEsc(dia.slice(8,10)+'/'+dia.slice(5,7))}</i></span>`;
}
function irIxKpi(rot, valor, sub, nivel, delta){
  return `<div class="ix-kpi ${nivel?'ix-n-'+nivel:''}"><span class="ix-kpi-lbl">${irEsc(rot)}</span>
    <strong>${valor}</strong>${sub?`<span class="ix-kpi-sub">${sub}</span>`:''}${delta||''}</div>`;
}
function irIxNivelFora(p){ return p>=0.5 ? 'alto' : (p>=0.25 ? 'medio' : 'baixo'); }
function irIxBarrasIdade(D){
  const max = Math.max(1, ...D.faixas.map(f=>f.valor), D.semData.valor);
  const col = (rot, sub, valor, cor)=>`<div class="ix-col">
      <span class="ix-col-v">${valor>0?irTransValorCurto(valor):'—'}</span>
      <div class="ix-col-bar"><i style="height:${Math.max(valor>0?3:0, valor/max*100)}%;background:${cor}"></i></div>
      <span class="ix-col-l">${irEsc(rot)}</span><span class="ix-col-s">${irEsc(sub||'')}</span></div>`;
  return `<div class="ix-cols">${D.faixas.map(f=>col(f.rot, f.sub, f.valor, f.cor)).join('')}${D.semData.valor>1 ? col('sem data','', D.semData.valor, '#9AA1B4') : ''}</div>`;
}
function irIxPlacarSetor(D){
  const maxV = Math.max(1, ...D.porSetor.map(s=>s.valor));
  const linhas = D.porSetor.slice().sort((a,b)=>b.fora-a.fora).map(s=>{
    const cor = IR_TRANS_SETOR_COR[s.setor] || '#001A72';
    const pf = s.valor ? s.fora/s.valor : 0;
    return `<tr>
      <td><span class="ix-dot" style="background:${cor}"></span><b>${irEsc(IR_TRANS_SETOR_NOME[s.setor]||s.setor)}</b></td>
      <td><div class="ix-bar2"><i style="width:${s.valor/maxV*100}%;background:${cor}"></i></div><span class="ix-bar2-v">${irFmtMoney(s.valor)}</span></td>
      <td class="num"><span class="rp-chip rp-chip-${irIxNivelFora(pf)}">${D.temData ? Math.round(pf*100)+'%' : '—'}</span></td>
      <td class="num">${D.temData ? irFmtMoney(s.fora) : '—'}</td>
      <td class="num ${s.ge30>0?'ix-ruim':''}">${s.ge30>0 ? irFmtMoney(s.ge30) : '—'}</td>
      <td class="num ${s.dup>0?'ix-ruim':''}">${s.dup>0 ? irFmtMoney(s.dup) : '—'}</td>
      <td class="num">${s.valorIdade>0 ? irFmtInt(s.idadeSoma/s.valorIdade)+' d' : '—'}</td>
      <td class="num">${irFmtInt(s.nTrans)}</td><td class="num">${irFmtInt(s.nEnd)}</td></tr>`;
  }).join('');
  return `<div class="table-wrap"><table class="ix-tab"><thead><tr><th>Setor</th><th>Saldo parado</th><th class="num">Fora do prazo</th><th class="num">Valor fora</th><th class="num">30 d +</th><th class="num">Prov. duplicidade</th><th class="num">Idade média</th><th class="num">Transitórios</th><th class="num">Endereços</th></tr></thead><tbody>${linhas}</tbody></table></div>`;
}
function irIxTopChaves(D){
  if(!D.topChaves.length) return '<p class="ix-vazio">Sem dados</p>';
  const max = Math.max(1, ...D.topChaves.map(t=>t.fora));
  return `<div class="table-wrap"><table class="ix-tab"><thead><tr><th>Transitório</th><th>Setor</th><th class="num">Idade máx.</th><th>Valor fora do prazo</th></tr></thead><tbody>${D.topChaves.map(t=>{
    const cor = IR_TRANS_SETOR_COR[t.setor] || '#001A72';
    return `<tr><td><b>${irEsc(t.chave)}</b><span class="ix-sub">${irEsc(irTransNome(t.chave))}</span></td>
      <td><span class="ix-dot" style="background:${cor}"></span>${irEsc(IR_TRANS_SETOR_NOME[t.setor]||t.setor)}</td>
      <td class="num">${irFmtInt(t.idadeMax)} d</td>
      <td><div class="ix-bar2"><i style="width:${t.fora/max*100}%;background:${cor}"></i></div><span class="ix-bar2-v">${irFmtMoney(t.fora)}</span></td></tr>`;
  }).join('')}</tbody></table></div>`;
}
function irIxTopItens(D){
  if(!D.topItens.length) return '<p class="ix-vazio">Sem item parado há 7 dias ou mais</p>';
  irTransFotosPedir(D.topItens.map(i=>i.item));
  return `<div class="table-wrap"><table class="ix-tab"><thead><tr><th></th><th>Item</th><th>Descrição</th><th class="num">Peças</th><th class="num">Parado</th><th class="num">Valor</th></tr></thead><tbody>${D.topItens.map(i=>{
    const info = irItemInfo(i.item) || {};
    return `<tr><td>${irTransFotoHtml(i.item)}</td><td class="mono">${irEsc(i.item)}</td><td class="ix-desc">${irEsc(info.descricao||'')}</td>
      <td class="num">${irFmtInt(i.qtd)}</td><td class="num">${irFmtInt(i.dias)} d</td><td class="num"><b>${irFmtMoney(i.valor)}</b></td></tr>`;
  }).join('')}</tbody></table></div>`;
}
function irIxLinha(campo, cor){
  const pts = (IR.transHistorico||[]).filter(h=>h[campo]!=null);
  if(pts.length < 2) return '<p class="ix-vazio">Coletando histórico — um ponto por dia</p>';
  return irTransSvgHistorico(IR.transHistorico, campo, cor);
}
function irRenderTransIndicadores(){
  if(!IR.est390Locais){ irCarregarEstoque390(); return irDivCarregando(); }
  if(!IR._itemInfo){ irCarregarItemInfo().then(()=>irRenderView()); return irDivCarregando(); }
  if(!IR._transGanhos){ irTransCarregarGanhos(); return irDivCarregando(); }
  if(!IR.est390Locais.length){
    return irEmptyState('Sem estoque importado',
      'As bases vêm sozinhas do Almoxarifado da Oficina. Confira se elas estão lá e se a pasta Bases está conectada neste computador.',
      "irAutoAlmox(true)", '⟳ Buscar no Almoxarifado');
  }
  const D = irIxDados();
  irTransSnapshotSeNecessario(D.c, D.setores);
  const t = D.tot, ant = D.ant, pFora = t.valor ? t.fora/t.valor : 0, pGe30 = t.valor ? t.ge30/t.valor : 0, pDup = t.valor ? t.dup/t.valor : 0;
  const nivelIdade = D.idadeMedia==null ? '' : (D.idadeMedia>=30 ? 'alto' : (D.idadeMedia>=7 ? 'medio' : 'baixo'));
  const kpis = [
    irIxKpi('Saldo parado', irFmtMoney(t.valor), irFmtInt(t.qtd)+' peças', '', ant ? irIxDelta(t.valor, ant.valorTotal, ant.dia) : ''),
    irIxKpi('Fora do prazo (48h)', D.temData ? Math.round(pFora*100)+'%' : '—', D.temData ? irFmtMoney(t.fora) : '', D.temData ? irIxNivelFora(pFora) : '',
      ant && ant.foraValor!=null && D.temData ? irIxDelta(t.fora, ant.foraValor, ant.dia) : ''),
    irIxKpi('Risco de perda · 30 d +', D.temData ? irFmtMoney(t.ge30) : '—', D.temData ? irFmtPct(pGe30)+' do saldo' : '', D.temData ? (pGe30>=0.2?'alto':(pGe30>=0.05?'medio':'baixo')) : ''),
    irIxKpi('Idade média do saldo', D.idadeMedia==null ? '—' : irFmtInt(D.idadeMedia)+' dias', 'ponderada pelo valor', nivelIdade),
    irIxKpi('Prov. duplicidade', t.dup>0 ? irFmtMoney(t.dup) : '—', t.dup>0 ? irFmtPct(pDup)+' do saldo' : '', t.dup>0 ? 'medio' : ''),
    irIxKpi('Transitórios', irFmtInt(D.porSetor.reduce((a,s)=>a+s.nTrans,0)), irFmtInt(t.nEnd)+' endereços · '+irFmtInt(D.setores.length)+' setores', '')
  ].join('');
  const semSetor = D.naoClass ? D.naoClass.valor : 0;
  return `<div class="ix">
    <div class="ix-kpis">${kpis}</div>
    <div class="ix-grid">
      <section class="ix-card ix-c-2"><h3>Há quanto tempo o dinheiro está parado</h3>${D.temData ? irIxBarrasIdade(D) : '<p class="ix-vazio">Sem data de movimento</p>'}</section>
      <section class="ix-card"><h3>Saúde da base</h3><div class="ix-chips">
        <div><span>Sem setor (sem classe)</span><b class="${semSetor>0?'ix-ruim':''}">${semSetor>0 ? irFmtMoney(semSetor) : 'ok'}</b></div>
        <div><span>Saldo sem data de movimento</span><b class="${D.semData.valor>1?'ix-ruim':''}">${D.semData.valor>1 ? irFmtMoney(D.semData.valor) : 'ok'}</b></div>
        <div><span>Endereços TRAN (QRY0014)</span><b class="${IR.q14 && !irTransQ14Ativa() ? 'ix-ruim' : ''}">${IR.q14 ? (irTransQ14Ativa() ? irFmtInt(IR.q14.tran.length)+' · '+irFmtInt(IR.q14.tran.filter(t=>t.ocupado).length)+' ocupados' : 'não casa com o estoque') : 'não importada'}</b></div>
        <div><span>Classes marcadas como coleta</span><b>${irFmtInt(Object.values(IR.transClasses||{}).filter(f=>f.coleta).length)}</b></div>
        <div><span>Estoque de</span><b>${irEsc((IR.est390Meta||{}).importadoEm ? new Date(IR.est390Meta.importadoEm).toLocaleString('pt-BR') : '—')}</b></div>
      </div></section>
    </div>
    <section class="ix-card"><h3>Placar por setor</h3>${irIxPlacarSetor(D)}</section>
    <div class="ix-grid ix-g2">
      <section class="ix-card"><h3>Transitórios que mais pesam fora do prazo</h3>${irIxTopChaves(D)}</section>
      <section class="ix-card"><h3>Itens de maior valor parados há 7 dias ou mais</h3>${irIxTopItens(D)}</section>
    </div>
    <div class="ix-grid ix-g2">
      <section class="ix-card"><h3>Evolução do saldo parado</h3>${irIxLinha('valorTotal', '#001A72')}</section>
      <section class="ix-card"><h3>Evolução do valor fora do prazo</h3>${irIxLinha('foraValor', '#FE5000')}</section>
    </div>
  </div>`;
}
