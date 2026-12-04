/* ============================================================
   GESTÃO DE TRANSITÓRIOS — app
   ============================================================
   A tela saiu da aba do Inventário Rotativo e virou módulo próprio: quem cuida
   de transitório não precisa (nem quer) abrir a tela de ciclo pra chegar nela.

   O que NÃO mudou: a base continua sendo a QRY0390 importada no Inventário. Os
   dois módulos ficam no mesmo domínio, logo na MESMA ORIGEM, e o IndexedDB
   (inventario_rotativo_v1) é o mesmo — este módulo abre o banco só pra ler.
   Nada é importado duas vezes, e o que ele grava é só configuração do próprio
   transitório (setor por prefixo, nome de log, e-mail do boletim).

   Consequência a conhecer: em um navegador onde o Inventário nunca importou a
   390, esta tela não tem o que mostrar — e diz isso, em vez de aparecer vazia.
   ============================================================ */
const IR_APP_VERSION = 'v30';
const IR = {
  est390Meta:null, est390Locais:null, _est390Loading:false,
  transSetores:null, transClasses:null, transNomes:null, transExpandido:null,
  transEmail:null, transEmailAberto:false, transHistorico:null, _transSnapDia:null,
  div410Cache:null, _itemInfo:null, _itemInfoLoading:false,
  est390Ficha:null, est390File:null, est390Processing:false, est390Progress:{stage:'', pct:0},
  almoxDatas:{}, q14:null, _q14Ids:null, q14File:null, q14Processing:false,
  est160File:null, est160Processing:false, est160Progress:{stage:'', pct:0},
  net410File:null, net410Processing:false, net410Progress:{stage:'', pct:0},
  net410Anos:[], net410AnoSel:null, net410Data:null,
  tela:'transitorios',
  // Aba "Base de transitórios": ordenação e filtro por coluna vivem aqui, fora de
  // tudo que o report usa — mexer neles não muda um número do boletim.
  baseSort:{col:'valor', dir:'desc'}, baseFiltros:{}, _baseDeParaMapa:null,
  _transGanhos:null, _transGanhosAno:null, _transGanhosLoading:false,
  _transGanhoLocal:null, _transGanhosDiag:null,
  initErro:null
};

const IR_MOBILE_QUERY = '(max-width:640px)';
const IR_ZOOM_MIN = 70, IR_ZOOM_MAX = 150, IR_ZOOM_STEP = 10;
function irEsc(v){ if(v===undefined||v===null) return ''; return String(v).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }
function irFmtInt(n){ return Math.round(n||0).toLocaleString('pt-BR'); }
function irFmtMoney(n){ return (n||0).toLocaleString('pt-BR', {style:'currency', currency:'BRL'}); }
function irFmtPct(n){ return ((n||0)*100).toLocaleString('pt-BR', {minimumFractionDigits:1, maximumFractionDigits:1})+'%'; }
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

    const numero = IR.cicloAtivo ? IR.cicloAtivo.numero : '';
    const assunto = (email && email.assunto) || `Boletim Inventário — Ciclo ${numero}`;
    let compartilhou = false;
    /* Com destinatários configurados o mailto ganha da folha de compartilhamento:
       ela anexa a imagem sozinha, mas não deixa preencher quem recebe — e o
       pedido aqui é justamente não redigitar os responsáveis todo dia. Anexar
       fica manual; o corpo leva os números em texto pra o e-mail já valer alguma
       coisa mesmo antes de anexar. */
    if(email && (email.para || email.cc)){
      // RFC 6068 separa endereços por vírgula; o usuário digita com ponto e
      // vírgula, que é o que o Outlook mostra. Normaliza pra vírgula.
      const lista = v => (v||'').split(/[;,]/).map(x=>x.trim()).filter(Boolean).join(',');
      const q = [];
      if(email.cc) q.push('cc='+encodeURIComponent(lista(email.cc)));
      q.push('subject='+encodeURIComponent(assunto));
      q.push('body='+encodeURIComponent((email.corpo||'')+
        `\n\n— Anexe a imagem "${nomeArquivo}", baixada agora na sua pasta de downloads.`));
      window.open('mailto:'+encodeURIComponent(lista(email.para))+'?'+q.join('&'), '_blank');
      irShowToast('✓ Boletim baixado e e-mail aberto — anexe a imagem e envie.');
      return;
    }
    // Se o navegador suportar compartilhar arquivo (Web Share API), abre direto
    // a folha de compartilhamento nativa — o usuário escolhe o e-mail e já
    // manda com a imagem anexada, só falta escolher os destinatários.
    if(navigator.canShare){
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
function irDivCarregando(){
  return `<div class="panel div-carregando"><span class="div-spinner"></span>Carregando divergências e preços do período...</div>`;
}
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
}
function irZoomIn(){ irApplyZoom((parseInt(localStorage.getItem('ir-zoom'),10)||100) + IR_ZOOM_STEP); }
function irZoomOut(){ irApplyZoom((parseInt(localStorage.getItem('ir-zoom'),10)||100) - IR_ZOOM_STEP); }
function irToggleTheme(){
  const cur = document.documentElement.getAttribute('data-theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark':'light');
  const next = cur==='dark' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', next);
  localStorage.setItem('ir-theme', next);
  irUpdateThemeLabel();
}
const IR_SUN = '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/></svg>';
const IR_MOON = '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>';
function irUpdateThemeLabel(){
  const cur = document.documentElement.getAttribute('data-theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark':'light');
  // O controle é o switch do topbar, igual ao do Inventário Rotativo — só liga
  // a classe que desloca a bolinha. O sol/lua dentro da bolinha é o mesmo ícone
  // do switch do Painel raiz, pra reconhecer de cara qual lado é qual.
  const btn = document.getElementById('themeSwitchBtn');
  if(!btn) return;
  const escuro = cur==='dark';
  btn.classList.toggle('on', escuro);
  const knob = btn.querySelector('.theme-knob');
  if(knob) knob.innerHTML = escuro ? IR_MOON : IR_SUN;
}
function irToggleSidebar(){
  const el = document.getElementById('sidebar');
  if(matchMedia(IR_MOBILE_QUERY).matches) el.classList.toggle('mobile-open');
  else el.classList.toggle('collapsed');
}
function irCloseSidebarMobile(){
  if(matchMedia(IR_MOBILE_QUERY).matches) document.getElementById('sidebar').classList.remove('mobile-open');
}
/* ============================================================
   TRANSITÓRIOS
   Estoque parado fora do endereço de picking, separado por SETOR responsável.
   A base é a QRY0390 agregada por endereço — importada na aba Importação,
   independente de ciclo.

   O prefixo do endereço (X1) é o que diz de quem é o saldo, e esse mapa é
   editável: só quem opera sabe que GAI é carga e DEV é devolução. O que não
   estiver mapeado aparece em "Não classificado", justamente pra ser resolvido em
   vez de sumir numa conta agregada.
   ============================================================ */
// IGN não é setor: é o endereço que não conta como transitório (expedição em uso,
// picking, área operacional normal). Fica visível num painel próprio pra ninguém
// achar que o número sumiu, mas fora do total.
const IR_TRANS_SETORES = ['TSF','C.E','INB','OUT','TRP','REV','TRN','IGN'];
const IR_TRANS_SETOR_NOME = {
  'C.E':'Controle de Estoque', INB:'Inbound', OUT:'Outbound',
  TRP:'Transporte', REV:'Reversa', TSF:'Transferência', TRN:'Transitório', IGN:'Desconsiderado'
};
// Só pro boletim (barra de cor ao lado do nome do setor) — a tela usa o azul/
// laranja de marca pra tudo, mas o boletim precisa diferenciar setor por cor
// pra quem olha rápido na imagem achar o bloco certo.
// Arte de fundo de cada setor: cena colorida (viewBox 520x140), estilo ilustração
// "flat" com luz e sombra — caixas de papelão em 3D, palete de madeira, carreta
// branca com faixa laranja, doca, empilhadeira, estante azul — e ANIMADA por CSS
// (classes an-*): caminhão chegando/saindo, rodas girando, caixas correndo pela
// seta, laser de leitura, setas de retorno girando.
const IR_LOGO = 'data:image/png;base64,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';
const IR_ARTE_DEFS = `<defs>
  <radialGradient id="gaLuz" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="#fff" stop-opacity=".55"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>
  <linearGradient id="gaPiso" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2B3148"/><stop offset="1" stop-color="#141827"/></linearGradient>
  <linearGradient id="gaAco" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#E9EDF5"/><stop offset="1" stop-color="#C3CBDB"/></linearGradient>
  <linearGradient id="gaParede" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#B6C0D6"/><stop offset="1" stop-color="#8793AE"/></linearGradient>
</defs>`;
const IR_ARTE = {
  piso:()=>`<ellipse cx="400" cy="46" rx="120" ry="70" fill="url(#gaLuz)"/><rect x="0" y="122" width="520" height="20" fill="url(#gaPiso)"/><path d="M0 123H520" stroke="#fff" stroke-opacity=".25" stroke-width="1"/>`,
  // caixa de papelão em 3D (frente, topo e lateral) com fita
  caixa:(x,y,w,h)=>{ const d = Math.max(4, Math.round(h*.28));
    return `<path d="M${x} ${y}l${d} ${-d}h${w}l${-d} ${d}z" fill="#EFC784"/><path d="M${x+w} ${y}l${d} ${-d}v${h}l${-d} ${d}z" fill="#B27D38"/>`
      +`<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#D9A25B"/><rect x="${x+w/2-3}" y="${y}" width="6" height="${h*.55}" fill="#F6E3B4"/><path d="M${x+w/2-3} ${y}l${d} ${-d}h6l${-d} ${d}z" fill="#F6E3B4"/>`
      +`<rect x="${x+w*.1}" y="${y+h*.66}" width="${w*.28}" height="${h*.16}" fill="#fff" opacity=".7"/>`; },
  palete:(x,y,w)=>`<rect x="${x}" y="${y}" width="${w}" height="5" fill="#B77A3C"/><rect x="${x}" y="${y+5}" width="9" height="7" fill="#7C4D22"/><rect x="${x+w/2-4}" y="${y+5}" width="9" height="7" fill="#7C4D22"/><rect x="${x+w-9}" y="${y+5}" width="9" height="7" fill="#7C4D22"/>`,
  seta:(x1,x2,y,cor)=>{ const d = x2>x1?-1:1; return `<path d="M${x1} ${y}H${x2}M${x2+d*12} ${y-8}L${x2} ${y}L${x2+d*12} ${y+8}" stroke="${cor||'#fff'}" stroke-width="3" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`; },
  roda:(x,y,r,cls)=>`<g class="${cls||'an-roda'}"><circle cx="${x}" cy="${y}" r="${r}" fill="#171A26"/><circle cx="${x}" cy="${y}" r="${r*.55}" fill="#C9D0E0"/><path d="M${x-r*.5} ${y}H${x+r*.5}M${x} ${y-r*.5}V${y+r*.5}" stroke="#6B7390" stroke-width="2"/><circle cx="${x}" cy="${y}" r="${r*.15}" fill="#6B7390"/></g>`,
  // roda de carreta: cava escura no casco + pneu assentado em cima da pista (nada passa da borda da cena)
  rodaCam:(x)=>`<path d="M${x-18} 122A18 18 0 0 1 ${x+18} 122z" fill="#171A26"/>`+IR_ARTE.roda(x,118,13),
  // carreta: baú branco com faixa laranja, cabine azul com vidro e farol
  carreta:(x,y,w,h)=>`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="3" fill="url(#gaAco)"/><rect x="${x}" y="${y}" width="${w}" height="7" rx="3" fill="#001A72"/><rect x="${x}" y="${y+h*.58}" width="${w}" height="9" fill="#FE5000"/><image href="${IR_LOGO}" x="${x+w/2-44}" y="${y+h*.16}" width="88" height="34"/>`
    +`<path d="M${x+w} ${y+h*.2}h34l24 ${h*.42}v${h*.38}h-58z" fill="#1B3FB8"/><path d="M${x+w+8} ${y+h*.2+8}h20l14 ${h*.28}h-34z" fill="#BFE3FF"/><rect x="${x+w+54}" y="${y+h*.72}" width="6" height="7" fill="#FFD24A"/>`,
  // arco com ponta de seta orientada pela tangente (ângulos em graus, 0° = direita, sentido horário)
  arco:(cx,cy,r,a0,a1,cor)=>{ const R=a=>a*Math.PI/180, P=a=>[cx+r*Math.cos(R(a)), cy+r*Math.sin(R(a))];
    const [x0,y0]=P(a0), [x1,y1]=P(a1), tx=-Math.sin(R(a1)), ty=Math.cos(R(a1)), nx=Math.cos(R(a1)), ny=Math.sin(R(a1));
    const f=n=>n.toFixed(1);
    return `<path d="M${f(x0)} ${f(y0)}A${r} ${r} 0 ${(a1-a0)>180?1:0} 1 ${f(x1)} ${f(y1)}" stroke="${cor}" stroke-width="6" fill="none" stroke-linecap="round"/>`
      +`<path d="M${f(x1+tx*16)} ${f(y1+ty*16)}L${f(x1+nx*10)} ${f(y1+ny*10)}L${f(x1-nx*10)} ${f(y1-ny*10)}z" fill="${cor}"/>`; },
  // carreta de doca em corte: o baú aparece por dentro, com as caixas DENTRO dele;
  // modo 'in' (Inbound) tira as caixas, 'out' (Outbound) coloca
  carretaAberta:(x,y,w,h,modo)=>{
    const A = IR_ARTE, topo = y+7, piso = y+h-4;
    const pos = [[x+8,piso-22],[x+39,piso-22],[x+70,piso-22],[x+101,piso-22],[x+23,piso-46],[x+54,piso-46],[x+85,piso-46]];
    const cx = pos.map((q,i)=>`<g class="${modo==='in'?'an-desce':'an-carrega'}${i}">${A.caixa(q[0],q[1],28,22)}</g>`).join('');
    return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="3" fill="#1C2138"/><rect x="${x+4}" y="${topo}" width="${w-8}" height="${h-11}" fill="#2A3150"/>`
      +cx
      +`<rect x="${x}" y="${y}" width="${w}" height="7" rx="3" fill="url(#gaAco)"/><rect x="${x}" y="${y+3}" width="${w}" height="3" fill="#FE5000"/>`
      +`<rect x="${x}" y="${piso}" width="${w}" height="6" rx="2" fill="#C3CBDB"/><rect x="${x}" y="${y}" width="5" height="${h}" fill="#C3CBDB"/><rect x="${x+w-6}" y="${y}" width="6" height="${h}" fill="#C3CBDB"/>`
      +`<path d="M${x+w} ${y+h*.2}h34l24 ${h*.42}v${h*.38}h-58z" fill="#1B3FB8"/><path d="M${x+w+8} ${y+h*.2+8}h20l14 ${h*.28}h-34z" fill="#BFE3FF"/><rect x="${x+w+54}" y="${y+h*.72}" width="6" height="7" fill="#FFD24A"/>`; },
  predios:()=>`<g opacity=".42" fill="#fff"><rect x="136" y="82" width="22" height="40"/><rect x="180" y="96" width="18" height="26"/><rect x="466" y="66" width="32" height="56"/><rect x="500" y="90" width="20" height="32"/></g><g fill="#FFD24A" opacity=".8"><rect x="472" y="76" width="7" height="6"/><rect x="484" y="76" width="7" height="6"/><rect x="472" y="90" width="7" height="6"/><rect x="484" y="90" width="7" height="6"/></g>`,
  empilhadeira:(x,y,comCaixa)=>`<rect x="${x}" y="${y}" width="36" height="22" rx="3" fill="#F2B01E"/><rect x="${x+4}" y="${y-14}" width="22" height="14" rx="2" fill="#E59C0C"/><path d="M${x+7} ${y-12}h16v10H${x+7}z" fill="#BFE3FF"/><path d="M${x+6} ${y-14}V${y-24}h20V${y-14}" stroke="#3B4256" stroke-width="2" fill="none"/>`
    +`<rect x="${x+38}" y="${y-30}" width="4" height="${52}" fill="#2B3148"/><rect x="${x+38}" y="${y+18}" width="28" height="4" fill="#2B3148"/>`
    +(comCaixa?IR_ARTE.caixa(x+42,y-4,22,20):'')
    +`<circle cx="${x+9}" cy="${y+26}" r="7" fill="#171A26"/><circle cx="${x+9}" cy="${y+26}" r="3" fill="#C9D0E0"/><circle cx="${x+28}" cy="${y+26}" r="7" fill="#171A26"/><circle cx="${x+28}" cy="${y+26}" r="3" fill="#C9D0E0"/>`,
  poste:(x)=>`<path d="M${x} 56V122M${x-12} 66H${x+12}M${x-9} 76H${x+9}" stroke="#E7ECF7" stroke-width="3" stroke-linecap="round" fill="none"/>`,
  fumaca:(x,y)=>`<circle class="an-fumo" cx="${x}" cy="${y}" r="5" fill="#fff" opacity=".7"/><circle class="an-fumo" style="animation-delay:-.8s" cx="${x+6}" cy="${y}" r="4" fill="#fff" opacity=".7"/>`,
  nuvem:(x,y,s)=>`<g transform="translate(${x} ${y}) scale(${s})" fill="#fff" opacity=".6"><ellipse cx="0" cy="0" rx="26" ry="9"/><ellipse cx="-14" cy="-6" rx="14" ry="9"/><ellipse cx="10" cy="-9" rx="16" ry="11"/></g>`,
  galpao:(x,cor,tel)=>`<path d="M${x} 122V62l58-34 58 34v60z" fill="${cor}"/><path d="M${x-4} 64l62-37 62 37" stroke="${tel}" stroke-width="7" fill="none" stroke-linejoin="round"/><rect x="${x+34}" y="84" width="48" height="38" fill="#E3E8F3"/><path d="M${x+34} 96H${x+82}M${x+34} 108H${x+82}" stroke="#B9C2D6" stroke-width="2"/><rect x="${x+46}" y="48" width="24" height="12" fill="#fff" opacity=".85"/>`
};
// Cores do cabeçalho do setor calculadas aqui (e não com color-mix no CSS): o
// html2canvas, que gera a imagem do boletim, não entende color-mix e quebrava com
// "unsupported color function".
function irCorMistura(hex, pct, alfa){
  const n = parseInt(String(hex).replace('#',''), 16), f = pct/100;
  const r = Math.round(((n>>16)&255)*f), g = Math.round(((n>>8)&255)*f), b = Math.round((n&255)*f);
  return alfa==null ? `rgb(${r},${g},${b})` : `rgba(${r},${g},${b},${alfa})`;
}
function irSetorVars(cor){
  return `--setor-cor:${cor};--setor-c1:${irCorMistura(cor,55)};--setor-c2:${irCorMistura(cor,62)};--setor-c3:${irCorMistura(cor,100,.55)}`;
}
function irArteDoca(dir){
  const A = IR_ARTE, entra = dir==='in';
  const truck = A.carretaAberta(292,58,134,64, entra?'in':'out')
    +A.roda(332,126,10,'an-roda-doca')+A.roda(376,126,10,'an-roda-doca')+A.roda(470,126,10,'an-roda-doca');
  const esteira = [0,-1.6,-3.2].map(d=>`<g class="${entra?'an-esq':'an-dir'}" style="animation-delay:${d}s">${A.caixa(entra?300:150,14,16,13)}</g>`).join('');
  return A.piso()+A.predios()
    // doca: prédio de concreto, porta de rolo, luz de sinalização e faixa de segurança
    +`<rect x="10" y="32" width="124" height="90" fill="url(#gaParede)"/><rect x="10" y="32" width="124" height="8" fill="#5B6785"/>`
    +`<rect x="38" y="58" width="68" height="64" fill="#DDE3EF"/><path d="M38 72H106M38 86H106M38 100H106" stroke="#AEB8CF" stroke-width="2"/>`
    +`<rect x="38" y="114" width="68" height="8" fill="#F2B01E"/><path d="M42 114l8 8M56 114l8 8M70 114l8 8M84 114l8 8M98 114l6 8" stroke="#1B1F2E" stroke-width="3"/>`
    +`<circle cx="72" cy="48" r="6" fill="${entra?'#3DDC84':'#FF5A4D'}"/>`
    +A.palete(146,110,64)+A.caixa(152,84,26,26)+A.caixa(180,84,26,26)+A.caixa(166,58,28,26)
    +`<g class="an-garfo">${A.empilhadeira(236,92,true)}</g>`
    +`<g class="${entra?'an-chega':'an-parte'}">${truck}</g>`
    +(entra ? A.seta(280,150,28,'#9CF3C0') : A.seta(150,280,28,'#FFC09A'))+esteira;
}
const IR_TRANS_SETOR_ARTE = {
  INB: irArteDoca('in'),
  OUT: irArteDoca('out'),
  TRP: `<ellipse cx="400" cy="46" rx="120" ry="70" fill="url(#gaLuz)"/>`
    +`<circle cx="470" cy="30" r="16" fill="#FFE27A"/><circle cx="470" cy="30" r="26" fill="#FFE27A" opacity=".25"/>`
    +`<g class="an-nuvem">${[0,640].map(d=>IR_ARTE.nuvem(150+d,34,1)+IR_ARTE.nuvem(330+d,22,.8)+IR_ARTE.nuvem(560+d,40,1.1)).join('')}</g>`
    +`<path d="M0 122V96q40-26 90-8t110-6q60-8 120 8t200-14v46z" fill="#fff" opacity=".18"/>`
    +`<g opacity=".7">${[-100,60,220,380,540,700].map(x=>`<g class="an-poste">${IR_ARTE.poste(x)}</g>`).join('')}</g>`
    +`<rect x="0" y="122" width="520" height="20" fill="url(#gaPiso)"/><path class="an-dash" d="M0 132H520" stroke="#FFD24A" stroke-width="3" fill="none"/>`
    +`<g class="an-bob">`+IR_ARTE.carreta(104,36,230,86)+IR_ARTE.rodaCam(160)+IR_ARTE.rodaCam(222)+IR_ARTE.rodaCam(390)+IR_ARTE.fumaca(96,52)+`</g>`
    +`<path d="M60 98a14 14 0 1 1 .1 0z" fill="#FE5000"/><circle cx="60" cy="84" r="5" fill="#fff"/><path d="M60 98v14" stroke="#fff" stroke-width="3"/>`
    +`<path d="M476 40v60" stroke="#fff" stroke-width="3"/><path d="M476 40h30l-9 10 9 10h-30z" fill="#3DDC84"/>`,
  REV: IR_ARTE.piso()+IR_ARTE.predios()+IR_ARTE.palete(210,104,92)
    +IR_ARTE.caixa(222,78,34,26)+IR_ARTE.caixa(262,78,34,26)+IR_ARTE.caixa(240,52,36,26)
    +`<g class="an-gira">${IR_ARTE.arco(259,62,50,190,340,'#3DDC84')}${IR_ARTE.arco(259,62,50,10,160,'#FFB347')}</g>`
    +IR_ARTE.caixa(60,84,38,38)+IR_ARTE.seta(170,108,56,'#FFB347')+IR_ARTE.caixa(400,84,38,38)+IR_ARTE.seta(450,500,56,'#3DDC84')
    +[0,-1.5].map(d=>`<g class="an-dir" style="animation-delay:${d}s">${IR_ARTE.caixa(448,92,14,12)}</g>`).join(''),
  'C.E': IR_ARTE.piso()
    // estante: montantes azuis, travessas laranja e caixas
    +`<rect x="250" y="12" width="236" height="110" fill="#fff" opacity=".08"/>`
    +`<rect x="250" y="12" width="7" height="110" fill="#1B3FB8"/><rect x="365" y="12" width="7" height="110" fill="#1B3FB8"/><rect x="479" y="12" width="7" height="110" fill="#1B3FB8"/>`
    +`<rect x="250" y="48" width="236" height="5" fill="#FE5000"/><rect x="250" y="84" width="236" height="5" fill="#FE5000"/><rect x="250" y="120" width="236" height="4" fill="#FE5000"/>`
    +IR_ARTE.caixa(262,24,34,24)+IR_ARTE.caixa(302,28,28,20)+IR_ARTE.caixa(378,22,38,26)+IR_ARTE.caixa(424,26,30,22)
    +IR_ARTE.caixa(266,60,40,24)+IR_ARTE.caixa(314,62,38,22)+IR_ARTE.caixa(382,58,30,26)+IR_ARTE.caixa(434,60,40,24)
    +IR_ARTE.caixa(270,96,36,24)+IR_ARTE.caixa(390,98,44,22)
    +`<g class="an-varre"><rect x="251" y="10" width="3" height="114" fill="#FF6B4A"/><rect x="246" y="10" width="13" height="114" fill="#FF6B4A" opacity=".25"/></g>`
    // prancheta com check e etiqueta de código de barras
    +`<rect x="56" y="16" width="88" height="106" rx="8" fill="#F5F7FB"/><rect x="82" y="10" width="36" height="14" rx="4" fill="#7C86A5"/>`
    +`<path class="an-check" d="M72 58l10 10 20-24" stroke="#1FB36B" stroke-width="5" fill="none" stroke-linecap="round" stroke-linejoin="round"/><path d="M72 88h56M72 102h56" stroke="#B9C2D6" stroke-width="4" stroke-linecap="round"/>`
    +`<rect x="164" y="54" width="70" height="56" rx="4" fill="#fff"/><path d="M172 60v44M178 60v44M184 60v44M192 60v44M198 60v44M204 60v44M212 60v44M218 60v44M226 60v44" stroke="#1B1F2E" stroke-width="3"/>`
    +`<g class="an-laser"><rect x="164" y="60" width="70" height="3" fill="#FF3B30"/><rect x="164" y="56" width="70" height="11" fill="#FF3B30" opacity=".25"/></g>`,
  TSF: IR_ARTE.piso()+IR_ARTE.galpao(14,'#8793AE','#5B6785')+IR_ARTE.galpao(394,'#9A86D6','#5E4AA6')
    +IR_ARTE.seta(150,372,48,'#FFC09A')+IR_ARTE.seta(372,150,92,'#9CF3C0')
    +[0,-1.4,-2.8].map(d=>`<g class="an-ida" style="animation-delay:${d}s">${IR_ARTE.caixa(160,26,24,18)}</g>`).join('')
    +[0,-1.4,-2.8].map(d=>`<g class="an-volta" style="animation-delay:${d}s">${IR_ARTE.caixa(340,70,24,18)}</g>`).join('')
};
IR_TRANS_SETOR_ARTE.TRN = IR_TRANS_SETOR_ARTE.TSF; // setor genérico "Transitório" usa a cena de transferência
const IR_TRANS_SETOR_COR = {
  'C.E':'#001A72', INB:'#2E6F9E', OUT:'#B3261E',
  TRP:'#1F8A52', REV:'#B8860B', TSF:'#6B4EA6', TRN:'#0F6E8C'
};
/* O setor dono do endereço vem da CLASSE LOCAL do WMS: TSF, C.E, INB, OUT, TRP e
   REV são os códigos que a operação cadastra. Endereço novo com a classe certa
   entra no dashboard sozinho, sem ninguém mexer em configuração.

   O mapa por prefixo continua como rede de segurança, pro endereço antigo que
   ainda não tem classe. Quando nem um nem outro resolvem, o endereço cai em "não
   classificado" — que é o sinal de que falta classe no cadastro. */
/* A classe vinha comparada letra a letra com a lista, então só "C.E" exato
   entrava em Controle de Estoque: "CE", "C.E." ou "C E" — tudo a mesma classe pra
   quem cadastra no WMS — caíam em "não classificado" e o setor inteiro sumia do
   relatório. A comparação passa a ignorar ponto, espaço e hífen. */
const IR_TRANS_CLASSE_MAPA = IR_TRANS_SETORES.reduce((m,s)=>{
  m[s.replace(/[^A-Z0-9]/gi,'').toUpperCase()] = s; return m;
}, {});
/* Classes do WMS que o usuário já decidiu (aba "Classes do WMS"): cada classe é
   marcada como "de coleta" (fica fora dos transitórios) ou aponta um setor. Vale
   POR CIMA da regra padrão abaixo — é o jeito de corrigir sem mexer no WMS. */
function irTransClasseChave(c){
  const k = String(c||'').replace(/[^A-Za-z0-9]/g,'').toUpperCase();
  return k || '_SEM';
}
/* QRY0014: o Grupo Classe TRANS diz quais endereços são transitórios. Com ela
   carregada, tudo que não é TRAN fica fora dos transitórios (é armazenagem,
   picking, etc.), qualquer que seja a classe local. Sem ela, vale a regra antiga. */
function irTransCarregaQ14(q){
  IR.q14 = q || null;
  IR._q14Ref = null;
  IR._q14Ids = q && q.ids && q.ids.length ? new Set(q.ids.map(String)) : null;
  IR._transGanhoLocal = null;
}
// A QRY0014 só vale se casar com o estoque: se nenhum endereço da 390 aparece nela
// (ID diferente, arquivo errado), ignora o filtro em vez de esvaziar o dash.
function irTransQ14Ativa(){
  if(!IR._q14Ids || !IR.est390Locais) return false;
  if(IR._q14Ref !== IR.est390Locais){
    IR._q14Ref = IR.est390Locais;
    IR._q14Casa = IR.est390Locais.some(l=>IR._q14Ids.has(String(l.local)));
  }
  return IR._q14Casa;
}
function irTransSetorDe(l){
  if(IR._q14Ids && irTransQ14Ativa() && !IR._q14Ids.has(String(l.local))) return 'COLETA';
  const cfg = (IR.transClasses||{})[irTransClasseChave(l.clal)];
  if(cfg){
    if(cfg.coleta) return 'COLETA';
    if(cfg.setor) return cfg.setor;
  }
  if(irTransClasseChave(l.clal)==='TRANS') return 'TRN'; // classe TRANS do WMS = transitório
  const clal = IR_TRANS_CLASSE_MAPA[String(l.clal||'').replace(/[^A-Za-z0-9]/g,'').toUpperCase()];
  if(clal) return clal;
  // Sem classe cadastrada não há setor. O palpite por prefixo saiu: ele colocava
  // endereço no setor errado (RES caía em Controle de Estoque sem ser C.E) e
  // escondia justamente o que precisa ser corrigido no cadastro do WMS. O ajuste
  // manual continua valendo, mas só pra quem o usuário apontou de propósito.
  return (IR.transSetores||{})[l.x1] || '';
}
// Palpite inicial, a partir do que o próprio endereço diz. Serve pra tela nascer
// útil; o usuário corrige o que estiver errado e a correção fica salva.
/* Só o que o usuário mandou desconsiderar de propósito. O resto vem da classe
   local do WMS — palpite por prefixo colocava endereço no setor errado. */
const IR_TRANS_SEED = { GAI:'IGN' };
/* O palpite inicial evolui — GAI virou expedição depois que o usuário explicou o
   que ele é. Quando isso acontece, o mapa salvo precisa receber a correção sem
   atropelar o que o usuário classificou à mão: por isso as escolhas dele ficam
   numa lista separada, e o seed só sobrescreve prefixo que ele nunca tocou. */
const IR_TRANS_SEED_V = 3;
async function irSeedTransSetoresIfEmpty(){
  const salvo = await irGetConfig('transitorio-setores');
  if(!salvo){
    await irSetConfig('transitorio-setores', IR_TRANS_SEED);
    await irSetConfig('transitorio-setores-v', IR_TRANS_SEED_V);
    return Object.assign({}, IR_TRANS_SEED);
  }
  const versao = await irGetConfig('transitorio-setores-v');
  if(versao === IR_TRANS_SEED_V) return salvo;
  /* Recomeça do zero, mantendo só o que o usuário apontou de propósito. Merge
     simples não bastava: o palpite antigo por prefixo (RES em Controle de
     Estoque, TRI em Reversa...) continuava gravado e mandava endereço pro setor
     errado mesmo depois de a regra passar a ser a classe local do WMS. */
  const doUsuario = new Set(await irGetConfig('transitorio-setores-user') || []);
  const mapa = Object.assign({}, IR_TRANS_SEED);
  for(const pref in salvo) if(doUsuario.has(pref)) mapa[pref] = salvo[pref];
  await irSetConfig('transitorio-setores', mapa);
  await irSetConfig('transitorio-setores-v', IR_TRANS_SEED_V);
  return mapa;
}
async function irTransSetPrefixo(prefixo, setor){
  const mapa = Object.assign({}, IR.transSetores || {});
  if(setor) mapa[prefixo] = setor; else delete mapa[prefixo];
  IR.transSetores = mapa;
  const doUsuario = new Set(await irGetConfig('transitorio-setores-user') || []);
  doUsuario.add(prefixo);
  await irSetConfig('transitorio-setores-user', Array.from(doUsuario));
  await irSetConfig('transitorio-setores', mapa);
  irRenderView();
}
function irTransToggle(chave){ IR.transExpandido = IR.transExpandido===chave ? null : chave; irRenderView(); }
async function irCarregarEstoque390(){
  if(IR._est390Loading) return;
  IR._est390Loading = true;
  try{ IR.est390Locais = await irGetEstoqueLocais(); }
  catch(err){ IR.est390Locais = []; }
  finally{ IR._est390Loading = false; irRenderView(); }
}
/* Agrupa os endereços por setor. Só entra endereço com saldo — endereço vazio não
   é transitório, é endereço livre. */
function irTransCalc(){
  const mapa = IR.transSetores || {};
  const grupos = new Map();
  let valorTotal = 0, pecasTotal = 0, nLocais = 0;
  for(const l of (IR.est390Locais||[])){
    if(!l.qtd && !l.valor) continue;
    const setor = irTransSetorDe(l);
    if(setor==='COLETA') continue; // classe de coleta (picking): não é transitório
    if(!grupos.has(setor)) grupos.set(setor, {setor, valor:0, qtd:0, locais:[], prefixos:new Set()});
    const g = grupos.get(setor);
    g.valor += l.valor; g.qtd += l.qtd; g.locais.push(l); g.prefixos.add(irTransChave(l));
    if(setor==='IGN') continue; // desconsiderado não entra no total de transitório
    valorTotal += l.valor; pecasTotal += l.qtd; nLocais++;
  }
  for(const g of grupos.values()) g.locais.sort((a,b)=>b.valor-a.valor);
  // Transporte em penúltimo e Reversa por último: são os maiores volumes e os que
  // menos mudam de um dia pro outro, então empurram pra baixo o que precisa de decisão.
  const ordem = g => g.setor==='IGN' ? 4 : (!g.setor ? 3
    : (g.setor==='REV' ? 2 : (g.setor==='TRP' ? 1 : 0)));
  const lista = Array.from(grupos.values()).sort((a,b)=> ordem(a)-ordem(b) || b.valor-a.valor);
  return {lista, valorTotal, pecasTotal, nLocais};
}
/* Nome do transitório. O prefixo sozinho não diz nada pra quem lê o relatório —
   "CAN" é "pedidos cancelados". A lista nasce com os nomes que o próprio usuário
   já usa no relatório de pendência e cai no prefixo quando não conhece. */
const IR_TRANS_NOMES = {
  CAN:'PEDIDOS CANCELADOS', MOV:'MOVIMENTAÇÃO DE STK', REV:'MOV. REVERSA P/ ESTOQUE',
  AEE:'GANHOS P/ SEREM MOV.', TR:'TRANSITORIO', TRA:'TRANSITORIO', TRI:'TRANSITORIO',
  ANE:'ANE', ARI:'AJUSTE RECEBIMENTO', AVA:'AVARIA', DEV:'DEVOLUÇÃO', DS:'DESCARTE',
  QBR:'QUEBRA', BLO:'BLOQUEADO', LIT:'LITÍGIO', INV:'INVENTÁRIO', PAL:'PALLETS',
  EPI:'EPI', PIC:'PICKING REVERSA', BMS:'BMS REVERSA', RML:'REMANEJO', FAT:'FATURAMENTO',
  OUT:'EXPEDIÇÃO', GAI:'EXPEDIÇÃO', REC:'RECEBIMENTO', BUF:'BUFFER', ATI:'ATIVO',
  ROT:'ROTATIVO', INA:'INATIVO', MEZ:'MEZANINO', RES:'RESERVA', CAR:'CARGA'
};
/* O nome do transitório é editável: a lista de fábrica cobre o que apareceu no
   relatório do usuário, mas só quem opera sabe que SEG é seguro. O que ele digita
   fica salvo e vale por cima do padrão. */
/* Chave do transitório: X1 + X2. Só o X1 juntava numa linha coisas de finalidade
   diferente — "CAN SAC" e "CAN MCL" são os dois cancelamento, mas um é SAC e o
   outro MCL, e o saldo parado de cada um é cobrado de gente diferente. */
function irTransChave(l){
  const x1 = String(l.x1||'').trim(), x2 = String(l.x2||'').trim();
  return x2 ? x1+' '+x2 : x1;
}
/* Nome do transitório. Procura primeiro pela chave inteira ("CAN SAC"), depois
   pelo X1 sozinho — assim os nomes já cadastrados por prefixo continuam valendo
   pras duas linhas até alguém dar um nome específico a cada uma. */
function irTransNome(p){
  const chave = String(p||'').trim();
  const meu = (IR.transNomes||{})[chave];
  if(meu!=null && meu!=='') return meu;
  if(IR_TRANS_NOMES[chave]) return IR_TRANS_NOMES[chave];
  const x1 = chave.split(' ')[0];
  const meuX1 = (IR.transNomes||{})[x1];
  if(meuX1!=null && meuX1!=='') return meuX1;
  return IR_TRANS_NOMES[x1] || chave;
}
async function irTransSetNome(prefixo, nome){
  const mapa = Object.assign({}, IR.transNomes||{});
  const v = String(nome||'').trim();
  if(v) mapa[prefixo] = v; else delete mapa[prefixo];
  IR.transNomes = mapa;
  await irSetConfig('transitorio-nomes', mapa);
  irRenderView();
}
// Edição do nome no próprio lugar: duplo clique, Enter salva, Esc cancela.
function irTransEditarNome(td, chave){
  if(td.querySelector('input')) return;
  const atual = irTransNome(chave);
  td.innerHTML = '<input class="rp-desc-input" type="text" maxlength="60" value="'+irEsc(atual)+'">';
  const inp = td.firstChild; inp.focus(); inp.select();
  let feito = false;
  const salvar = ok=>{
    if(feito) return; feito = true;
    if(ok && inp.value.trim() !== atual) irTransSetNome(chave, inp.value); else irRenderView();
  };
  inp.addEventListener('keydown', ev=>{ if(ev.key==='Enter') salvar(true); else if(ev.key==='Escape') salvar(false); });
  inp.addEventListener('blur', ()=>salvar(true));
}
// Ordem fixa dos LOGs, pra tabela não trocar de coluna a cada importação.
const IR_TRANS_LOGS = ['LOG 1','LOG 2','LOG 3','LOG 4','LOG 5','LOG 6','EMBALAGEM','S/CAD'];
function irTransLogsPresentes(){
  const vistos = new Set();
  for(const l of (IR.est390Locais||[])) for(const k in (l.porLog||{})) if(l.porLog[k]) vistos.add(k);
  const conhecidos = IR_TRANS_LOGS.filter(x=>vistos.has(x));
  const outros = Array.from(vistos).filter(x=>!IR_TRANS_LOGS.includes(x)).sort();
  return conhecidos.concat(outros);
}
/* Faixas de idade do saldo, contadas do dia do último movimento até hoje. É a
   pendência de movimentação: D0 é o que entrou hoje e ainda pode sair sozinho;
   D+7 é acumulativo — sete dias OU MAIS. A faixa aberta "D+" que existia depois
   dele saía do gráfico e da tabela sem dizer de quantos dias estava falando, o
   que não serve pra cobrar responsável. Saldo sem data cai em D+7 pelo mesmo
   motivo: se ninguém sabe quando entrou, é caso de cobrança, não de folga. */
/* D+M: saldo parado há UM MÊS OU MAIS (30 dias ou mais). Com ele o D+7 deixa de ser
   "sete dias ou mais" e passa a ser de 7 a 29 dias; saldo sem data cai em D+M, a pior
   faixa, pelo mesmo motivo de antes. */
const IR_TRANS_FAIXAS = ['D0','D+1','D+2','D+3','D+4','D+5','D+6','D+7','D+M'];
const IR_TRANS_FAIXA_MAX = 7;
const IR_TRANS_FAIXA_M = 30;
// Nome mostrado na tela: D+7 vira "D+Semana" (7 a 29 dias) e D+M vira "D+Mês" (30 dias ou mais).
function irTransFaixaRot(f){ return f==='D+7' ? 'D+Semana' : (f==='D+M' ? 'D+Mês' : f); }
function irTransFaixaDica(f){ return f==='D+7' ? 'De 7 a 29 dias' : (f==='D+M' ? '30 dias ou mais' : ''); }
function irTransFaixa(dia, hoje){
  if(!dia) return 'D+M';
  const d = Math.round((hoje - Date.parse(dia+'T00:00:00')) / 86400000);
  if(d <= 0) return 'D0';
  if(d >= IR_TRANS_FAIXA_M) return 'D+M';
  if(d >= IR_TRANS_FAIXA_MAX) return 'D+'+IR_TRANS_FAIXA_MAX;
  return 'D+'+d;
}
/* Prazo do transitório: 48 horas. D0 e D+1 estão dentro; de D+2 em diante o saldo
   já passou do combinado. É o que separa verde de vermelho na tabela. */
const IR_TRANS_PRAZO_H = 48;
function irTransDentroDoPrazo(faixa){ return faixa==='D0' || faixa==='D+1'; }
// Peças E valor por faixa de idade de um endereço (ou de um grupo de endereços).
// Sem a QRY0160 importada (irTransTemData()==false) ninguém tem data nenhuma —
// jogar tudo em D+7 inventava "parado há 7 dias" pro CD inteiro. Nesse caso o
// saldo sem data vai pra fora das faixas (semDataQtd/semDataValor), e quem
// chama decide como mostrar "idade desconhecida" sem fingir que é a pior faixa.
function irTransIdade(locais){
  const hoje = Date.parse(new Date().toISOString().slice(0,10)+'T00:00:00');
  const temData = irTransTemData();
  const r = {}, v = {}; let comData = 0, semDataQtd = 0, semDataValor = 0;
  for(const f of IR_TRANS_FAIXAS){ r[f] = 0; v[f] = 0; }
  for(const l of locais){
    const pd = l.porDia, pv = l.porDiaValor || {};
    if(pd && Object.keys(pd).length){
      for(const dia in pd){
        const f = irTransFaixa(dia, hoje);
        r[f] += pd[dia]; v[f] += (pv[dia]||0); comData += pd[dia];
      }
    }else if(temData){
      // Endereço que a QRY0160 nunca viu (só está na 390) não tem data nenhuma —
      // mesmo critério do dia vazio: cai no D+M, não some da conta.
      const f = 'D+M';
      r[f] += l.qtd||0; v[f] += l.valor||0;
    }else{
      semDataQtd += l.qtd||0; semDataValor += l.valor||0;
    }
  }
  return {faixas:r, valores:v, comData, semDataQtd, semDataValor};
}
// Quais itens compõem cada faixa de idade de um grupo de endereços — é o detalhe
// que aparece ao passar o mouse em cima do número na tabela de transitórios.
// Só existe pra endereço que a QRY0160 viu (itensDia vem de lá); peças sem
// essa origem (ex.: só na 390) não têm item individual pra mostrar.
function irTransItensFaixa(locais){
  const hoje = Date.parse(new Date().toISOString().slice(0,10)+'T00:00:00');
  const porFaixa = {};
  for(const l of locais){
    const id = l.itensDia || {};
    for(const dia in id){
      const f = irTransFaixa(dia, hoje);
      const diasParado = Math.round((hoje - Date.parse(dia+'T00:00:00')) / 86400000);
      if(!porFaixa[f]) porFaixa[f] = new Map();
      const mapa = porFaixa[f];
      for(const item in id[dia]){
        const v = id[dia][item];
        if(!mapa.has(item)) mapa.set(item, {item, qtd:0, valor:0, diasParado:0});
        const x = mapa.get(item);
        x.qtd += v.qtd; x.valor += v.valor;
        x.diasParado = Math.max(x.diasParado, diasParado);
      }
    }
  }
  const out = {};
  for(const f in porFaixa) out[f] = Array.from(porFaixa[f].values()).sort((a,b)=>b.valor-a.valor);
  return out;
}
/* Foto do item no popup de detalhe — mesmo esquema já usado no Check de Volume:
   o site público da Loja do Mecânico devolve a foto pelo código do item (busca
   por erpId), e o resultado fica em cache no navegador (localStorage) por
   aparelho, pra não repetir a consulta toda hora. Sem base de "fotos" própria
   pra importar: o item já tem o código, e o site já tem a foto. */
const IR_TRANS_FOTO_SITE = 'https://img.lojadomecanico.com.br/256/';
const IR_TRANS_FOTO_KEY = 'trans-foto-site', IR_TRANS_FOTO_NEG_DIAS = 3;
function irTransFotoCarrega(){
  if(IR._transFoto) return IR._transFoto;
  try{ IR._transFoto = JSON.parse(localStorage.getItem(IR_TRANS_FOTO_KEY) || '{}') || {}; }
  catch(err){ IR._transFoto = {}; }
  return IR._transFoto;
}
function irTransFotoGuarda(){ try{ localStorage.setItem(IR_TRANS_FOTO_KEY, JSON.stringify(IR._transFoto)); }catch(err){ /* cheio: segue sem guardar */ } }
function irTransFotoGet(item){ const e = irTransFotoCarrega()[item]; return (e && e[0]) || ''; }
function irTransFotoPendente(item){ const e = irTransFotoCarrega()[item]; return !e || (!e[0] && Date.now()-e[1] > IR_TRANS_FOTO_NEG_DIAS*864e5); }
async function irTransBuscarFotoSite(item){
  const r = await fetch('https://www.lojadomecanico.com.br/busca?q='+encodeURIComponent(item), {referrerPolicy:'no-referrer'});
  if(!r.ok) throw new Error('site '+r.status);
  const h = await r.text();
  // Só vale como "não achou" se for mesmo a página de busca; se o site pediu
  // verificação (captcha) ou veio outra coisa, é erro — tenta de novo depois.
  if(/perfdrive|captcha/i.test(r.url) || h.indexOf('ldm_products')<0) throw new Error('site indisponível para consulta');
  const m = new RegExp('"erpId":'+item.replace(/\D/g,'')+',[\\s\\S]{0,30000}?"images":\\[("[^\\]]*)\\]').exec(h);
  if(m){ const f = /"([^"]+)"/.exec(m[1]); if(f) return f[1]; }
  // Não achou pelo código do item: tenta pelo EAN (a busca do site acha o produto
  // por código de barras) e pega a primeira foto da página de resultado.
  const info = irItemInfo(item), ean = info && String(info.ean||'').replace(/\D/g,'');
  if(ean && ean.length>=8){
    const r2 = await fetch('https://www.lojadomecanico.com.br/busca?q='+ean, {referrerPolicy:'no-referrer'});
    if(r2.ok){
      const h2 = await r2.text();
      if(!/perfdrive|captcha/i.test(r2.url) && h2.indexOf('ldm_products')>=0){
        const m2 = /"images":\[("[^\]]*)\]/.exec(h2);
        const f2 = m2 && /"([^"]+)"/.exec(m2[1]);
        if(f2) return f2[1];
      }
    }
  }
  return '';
}
let IR_TRANS_FOTO_FILA = [], IR_TRANS_FOTO_RODANDO = 0;
function irTransFotosPedir(itens){
  itens.forEach(i=>{ if(irTransFotoPendente(i) && IR_TRANS_FOTO_FILA.indexOf(i)<0) IR_TRANS_FOTO_FILA.push(i); });
  while(IR_TRANS_FOTO_RODANDO < 4 && IR_TRANS_FOTO_FILA.length){
    const i = IR_TRANS_FOTO_FILA.shift(); IR_TRANS_FOTO_RODANDO++;
    irTransBuscarFotoSite(i).then(f=>{ irTransFotoCarrega()[i] = [f, Date.now()]; irTransFotoGuarda(); if(f) irTransTrocarFoto(i); })
      .catch(()=>{ /* sem acesso ao site agora: tenta de novo na próxima vez que o popup abrir */ })
      .finally(()=>{ IR_TRANS_FOTO_RODANDO--; irTransFotosPedir([]); });
  }
}
// Troca o placeholder pela foto no lugar, sem reabrir o popup — só útil se ele
// ainda estiver aberto quando a busca no site terminar.
function irTransTrocarFoto(item){
  document.querySelectorAll('[data-trans-foto="'+item+'"]').forEach(el=>{
    const u = irTransFotoGet(item);
    if(u) el.outerHTML = irTransFotoHtml(item);
  });
}
function irTransFotoHtml(item){
  const u = irTransFotoGet(item);
  if(u) return `<img class="rp-celtip-foto rp-celtip-zoom" data-trans-foto="${irEsc(item)}" loading="lazy" referrerpolicy="no-referrer" alt="" title="Clique para ampliar" onclick="irTransFotoZoom(this)"
    src="${irEsc(IR_TRANS_FOTO_SITE+u)}" onerror="this.outerHTML='<span class=&quot;rp-celtip-foto rp-celtip-semfoto&quot; data-trans-foto=&quot;'+this.dataset.transFoto+'&quot;>▣</span>'">`;
  return `<span class="rp-celtip-foto rp-celtip-semfoto" data-trans-foto="${irEsc(item)}">▣</span>`;
}
// Tela lateral com o detalhe de itens de uma célula — abre ao clicar (ou Enter)
// e fecha no ✕, no fundo escuro ou com Esc. Elemento único, reaproveitado.
function irTransCelLinhas(d){
  irTransGanhoPorLocal(); // garante o mapa de duplicidade por local+item
  const mi = IR._transGanhoLocalItem || new Map();
  return d.itens.map(it=>{
    const info = irItemInfo(it.item) || {};
    let dq = 0, dv = 0;
    for(const loc of (d.locais||[])){ const g = mi.get(loc+'|'+irDivNormItem(it.item)); if(g){ dq += g.qtd; dv += g.valor; } }
    // Não pode passar do que está parado nesta célula.
    if(dq > it.qtd){ dv = dv * it.qtd / dq; dq = it.qtd; }
    return {item:it.item, nome:info.descricao||'', ean:String(info.ean||''), qtd:it.qtd, valor:it.valor, dias:it.diasParado, dup:dv};
  }).sort((a,b)=>b.valor-a.valor);
}
function irTransCelAbrir(idx){
  const d = (IR._transTip||[])[idx];
  if(!d || !d.itens || !d.itens.length) return;
  let el = document.getElementById('transDrawer');
  if(!el){ el = document.createElement('div'); el.id = 'transDrawer'; el.className = 'td-drw'; document.body.appendChild(el); }
  const L = irTransCelLinhas(d);
  IR._transDrawerAtual = d;
  irTransFotosPedir(L.map(x=>x.item));
  const pecas = L.reduce((t,x)=>t+(x.qtd||0),0), valor = L.reduce((t,x)=>t+(x.valor||0),0), dup = L.reduce((t,x)=>t+(x.dup||0),0);
  const cor = IR_TRANS_SETOR_COR[d.setor] || '#001A72';
  const linhas = L.map(x=>`<tr><td>${irTransFotoHtml(x.item)}</td><td class="mono">${irEsc(x.item)}</td><td class="mono">${irEsc(x.ean||'—')}</td><td class="td-nome">${irEsc(x.nome)}</td>
      <td class="num">${irFmtInt(x.qtd)}</td><td class="num">${irFmtMoney(x.valor)}</td>
      <td class="num ${x.dup>0?'dup':''}">${x.dup>0?irFmtMoney(x.dup):'—'}</td><td class="num">${irFmtInt(x.dias)} d</td></tr>`).join('');
  el.innerHTML = `<div class="td-ov" onclick="irTransCelFechar()"></div><div class="td-dr" role="dialog" aria-label="Itens da célula">
    <div class="td-h" style="background:linear-gradient(105deg,${cor},${cor}D9)"><button type="button" class="td-x" onclick="irTransCelFechar()" aria-label="Fechar">✕</button>
      <button type="button" class="td-dl" onclick="irTransCelExportar()" title="Baixar HTML" aria-label="Baixar HTML">⬇</button>
      <span class="mono">${irEsc(d.local || '(vazio)')}</span><b>${irEsc(irTransNome(d.local))}</b><small>${irEsc(IR_TRANS_SETOR_NOME[d.setor]||'')} · Parado há ${irEsc(d.faixa)}</small></div>
    <div class="td-b">
      <div class="td-k"><div><span>Itens</span><b>${irFmtInt(L.length)}</b></div><div><span>Peças</span><b>${irFmtInt(pecas)}</b></div><div><span>Valor</span><b>${irFmtMoney(valor)}</b></div><div><span>Prov. duplicidade</span><b class="dup">${dup>0?irFmtMoney(dup):'—'}</b></div></div>
      <div class="td-tab"><table class="rp-celtip-tab"><thead><tr><th></th><th>Item</th><th>EAN</th><th>Descrição</th><th class="num">Peças</th><th class="num">Valor</th><th class="num" title="Saldo que pode estar duplicado: item com ganho no NET do ano (QRY410)">Prov. dupl.</th><th class="num">Parado</th></tr></thead>
      <tbody>${linhas}</tbody></table></div>
    </div></div>`;
  el.classList.add('on');
}
function irTransCelExportar(){
  const d = IR._transDrawerAtual; if(!d) return;
  const L = irTransCelLinhas(d), cor = IR_TRANS_SETOR_COR[d.setor] || '#001A72';
  const foto = i=>{ const u = irTransFotoGet(i); return u ? `<img class="f" src="${irEsc(IR_TRANS_FOTO_SITE+u)}" width="28" height="28" title="Clique para ampliar">` : ''; };
  const tot = L.reduce((t,x)=>({q:t.q+x.qtd, v:t.v+x.valor, d:t.d+x.dup}),{q:0,v:0,d:0});
  const html = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>${irEsc(d.local)} ${irEsc(irTransFaixaRot(d.faixa))}</title>
<style>body{font:12px Arial,sans-serif;color:#1D1F2A;margin:20px}h1{font-size:16px;margin:0 0 4px}p{margin:0 0 12px;color:#555}
table{border-collapse:collapse;width:100%}th{background:${cor};color:#fff;text-align:left;padding:5px 8px;font-size:11px;text-transform:uppercase}
td{padding:3px 8px;border-bottom:1px solid #E4E7EE}.n{text-align:right;white-space:nowrap}.dup{color:#C83812;font-weight:700}tfoot td{font-weight:700;border-top:2px solid ${cor}}img.f{object-fit:contain;cursor:zoom-in}#z{display:none;position:fixed;inset:0;background:rgba(15,21,48,.75);z-index:9;align-items:center;justify-content:center;cursor:zoom-out}#z.on{display:flex}#z div{background:#fff;border-radius:12px;padding:14px;max-width:min(560px,92vw);text-align:center}#z img{max-width:100%;max-height:70vh;object-fit:contain}#z span{display:block;margin-top:8px;font-size:12px}</style></head><body>
<h1>${irEsc(d.local)} — ${irEsc(irTransNome(d.local))} · ${irEsc(IR_TRANS_SETOR_NOME[d.setor]||'')}</h1>
<p>Parado há ${irEsc(irTransFaixaRot(d.faixa))}${irTransFaixaDica(d.faixa)?' ('+irTransFaixaDica(d.faixa)+')':''} · ${L.length} itens · gerado em ${new Date().toLocaleString('pt-BR')}</p>
<table><thead><tr><th></th><th>Item</th><th>EAN</th><th>Descrição</th><th class="n">Peças</th><th class="n">Valor</th><th class="n">Prov. dupl.</th><th class="n">Parado</th></tr></thead><tbody>
${L.map(x=>`<tr><td>${foto(x.item)}</td><td>${irEsc(x.item)}</td><td>${irEsc(x.ean)}</td><td>${irEsc(x.nome)}</td><td class="n">${irFmtInt(x.qtd)}</td><td class="n">${irFmtMoney(x.valor)}</td><td class="n ${x.dup>0?'dup':''}">${x.dup>0?irFmtMoney(x.dup):'—'}</td><td class="n">${irFmtInt(x.dias)} d</td></tr>`).join('')}
</tbody><tfoot><tr><td colspan="4">Total</td><td class="n">${irFmtInt(tot.q)}</td><td class="n">${irFmtMoney(tot.v)}</td><td class="n dup">${tot.d>0?irFmtMoney(tot.d):'—'}</td><td></td></tr></tfoot></table><div id="z"></div><script>var z=document.getElementById('z');document.addEventListener('click',function(e){var t=e.target;if(t.className==='f'){var tr=t.closest('tr'),n=tr&&tr.cells[3]?tr.cells[3].textContent:'';z.innerHTML='<div><img src="'+t.src+'"><span></span></div>';z.querySelector('span').textContent=n;z.className='on'}else z.className=''});document.addEventListener('keydown',function(e){if(e.key==='Escape')z.className=''});<\/script></body></html>`;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([html], {type:'text/html;charset=utf-8'}));
  a.download = ('transitorio-'+d.local+'-'+irTransFaixaRot(d.faixa)).replace(/[^\w.-]+/g,'_')+'.html';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(()=>URL.revokeObjectURL(a.href), 2000);
}
// Foto ampliada por cima da tela lateral: clique no fundo, na foto ou Esc fecha.
function irTransFotoZoom(img){
  let z = document.getElementById('transZoom');
  if(!z){ z = document.createElement('div'); z.id = 'transZoom'; z.className = 'td-zoom'; z.onclick = irTransFotoZoomFechar; document.body.appendChild(z); }
  const nome = img.closest('tr') ? (img.closest('tr').querySelector('.td-nome')||{}).textContent||'' : '';
  z.innerHTML = '<div><img src="'+irEsc(img.src)+'" alt=""><span>'+irEsc(nome)+'</span></div>';
  z.classList.add('on');
}
function irTransFotoZoomFechar(){ const z = document.getElementById('transZoom'); if(z){ z.classList.remove('on'); z.innerHTML = ''; } }
function irTransCelFechar(){
  const el = document.getElementById('transDrawer');
  if(el){ el.classList.remove('on'); el.innerHTML = ''; }
}
document.addEventListener('keydown', ev=>{
  if(ev.key!=='Escape') return;
  const z = document.getElementById('transZoom');
  if(z && z.classList.contains('on')) irTransFotoZoomFechar(); else irTransCelFechar();
});
/* Barrinhas de valor acumulado por idade, acima de cada tabela. A pergunta é
   "quanto dinheiro está represado em cada faixa" — e a resposta em barra se lê
   antes da tabela, que é onde estão os detalhes. */
function irTransTemData(){
  return (IR.est390Meta||{}).fonte === '160';
}
/* Quanto do saldo parado em transitório é ganho do NET.

   O ANE é endereço de "não localizado": quando o assistente não acha a peça, ele
   move o saldo pra lá. Se depois a peça aparece em outro endereço, o inventário
   registra GANHO — e o saldo do ANE continua parado, representando um ganho que
   já foi contabilizado. É o caso de mandar movimentar em vez de sair procurando. */
async function irTransCarregarGanhos(){
  if(IR._transGanhos || IR._transGanhosLoading) return;
  IR._transGanhosLoading = true;
  try{
    // O NET do ano vem da QRY410 — é o livro fiscal, tem todo ajuste do CD, e é a
    // base que a operação usa pra falar de ganho. Só item com saldo POSITIVO entra:
    // item que perdeu no ano não tem duplicidade pra explicar.
    const ano = String(new Date().getFullYear());
    let dados = (IR.div410Cache||{})[ano];
    if(!dados){ dados = await irGetNet410(Number(ano)); IR.div410Cache = Object.assign({}, IR.div410Cache||{}, {[ano]:dados||{vazio:true}}); }
    const porItem = new Map();
    for(const linha of ((dados||{}).porMes || [])){
      for(const i of (linha.topItensPositivos||[]).concat(linha.topItensNegativos||[])){
        const k = irDivNormItem(i.item);
        if(!k) continue;
        porItem.set(k, (porItem.get(k)||0) + (i.saldoQtd||0));
      }
    }
    IR._transGanhos = new Map(Array.from(porItem.entries()).filter(([,q])=>q>0));
    IR._transGanhosAno = ano;
    // Diagnóstico: sem isso, "prov. duplicidade" zerada é indistinguível de
    // "não tem duplicidade" — e o motivo quase sempre é a QRY410 não importada.
    IR._transGanhosDiag = {
      ano, tem410: !!(dados && !dados.vazio && (dados.porMes||[]).length),
      itens410: porItem.size, comGanho: IR._transGanhos.size
    };
  }catch(err){ IR._transGanhos = new Map(); IR._transGanhosDiag = {erro:String(err)}; }
  finally{ IR._transGanhosLoading = false; irRenderView(); }
}
// local -> {qtd, valor} do saldo que pertence a item com ganho no ano.
function irTransGanhoPorLocal(){
  if(IR._transGanhoLocal) return IR._transGanhoLocal;
  const m = new Map(), mi = new Map();
  IR._transGanhoLocalItem = mi;
  const ganhos = IR._transGanhos;
  if(ganhos && ganhos.size && IR._itemInfo){
    // Só endereço de transitório entra no rateio. A ficha da 390 traz TODOS os
    // endereços do item, ordenados do maior saldo pro menor, e o rateio gastava o
    // ganho do ano nos endereços de picking — que vêm primeiro e são bem maiores —
    // antes de chegar no ANE/CAN da vez. Era por isso que a coluna vinha zerada
    // mesmo com a QRY410 importada: a pergunta aqui é quanto do ganho PODE estar
    // parado num transitório, então o transitório é quem atende primeiro.
    const transitorios = new Set();
    for(const g of irTransCalc().lista){
      if(!g.setor || g.setor==='IGN') continue;
      for(const l of g.locais) transitorios.add(l.local);
    }
    // Contadores do cruzamento. Uma coluna zerada tem quatro causas possíveis e
    // cada uma se resolve de um jeito; sem medir onde a corrente arrebenta, a
    // única saída é chutar qual base reimportar.
    const d = IR._transGanhosDiag = IR._transGanhosDiag || {};
    d.locaisTransitorios = transitorios.size;
    d.fichas390 = IR._itemInfo.size;
    d.comFicha = 0; d.comEndereco = 0; d.comTransitorio = 0;
    /* O valor a analisar é o dos itens que ESTÃO no endereço, e quem diz isso é a
       QRY0390 (a mais atual): qtd e valor de cada item no endereço, a mesma base do
       "Valor" da tabela. A QRY0160 só informa há quanto tempo está parado — não
       entra nesta conta. */
    const valorLocal = new Map(), qtdLocal = new Map();
    for(const l of (IR.est390Locais||[])) if(transitorios.has(l.local)){ valorLocal.set(l.local, l.valor||0); qtdLocal.set(l.local, l.qtd||0); }
    for(const [item, ganhoQtd] of ganhos){
      const k = irDivNormItem(item);
      const info = IR._itemInfo.get(k);
      if(!info || !info.locais) continue;
      d.comFicha++;
      if(info.locais.length) d.comEndereco++;
      if(info.locais.some(l=>transitorios.has(l.local))) d.comTransitorio++;
      // Não pode passar do ganho do ano nem do saldo do item no endereço: o
      // excedente é estoque legítimo, não sobra duplicada.
      let restante = ganhoQtd;
      for(const l of info.locais){
        if(restante <= 0) break;
        if(!transitorios.has(l.local)) continue;
        const q = Math.min(l.qtd, restante);
        if(q <= 0) continue;
        restante -= q;
        // Valor do item NESTE endereço, como a 390 trouxe. Ficha antiga, sem esse
        // valor (até a 390 ser reprocessada), usa o próprio valor do endereço
        // rateado pela quantidade — nada de preço de outra base.
        const vl = valorLocal.get(l.local) || 0, ql = qtdLocal.get(l.local) || 0;
        const val = l.valor!=null && l.qtd ? l.valor * q / l.qtd : (ql ? vl * q / ql : 0);
        if(!m.has(l.local)) m.set(l.local, {qtd:0, valor:0});
        const g = m.get(l.local);
        g.qtd += q; g.valor += val;
        mi.set(l.local+'|'+k, {qtd:q, valor:val});
      }
    }
    // Rede de segurança: a duplicidade de um endereço nunca passa do valor dele.
    m.forEach((g, loc)=>{ const vl = valorLocal.get(loc); if(vl!=null && g.valor > vl){ const f = vl ? vl/g.valor : 0; g.valor = vl; g.qtd *= f; } });
  }
  IR._transGanhoLocal = m;
  return m;
}
/* Três leituras lado a lado, pequenas.

   Duas linhas — peças e valor — porque a mesma faixa pode ter muita peça barata
   ou pouca peça cara, e a decisão muda. Cada uma na sua escala; comparar as duas
   num eixo só achataria a de menor magnitude.

   E uma rosca com o valor dentro e fora do prazo de 48h, que é a leitura de
   gestão: quanto do dinheiro parado já estourou o combinado. */
/* Cores literais pros SVGs. Dentro de um data: URI (que é como o gráfico vira
   imagem pro boletim) não existe var() nem folha de estilo — o que não for
   literal simplesmente não pinta. */
function irCorTema(nome, padrao){
  try{
    const v = getComputedStyle(document.documentElement).getPropertyValue(nome).trim();
    return v || padrao;
  }catch(err){ return padrao; }
}
function irPaletaSVG(){
  return {
    blue: irCorTema('--blue', '#001A72'),
    orange: irCorTema('--orange', '#FE5000'),
    success: irCorTema('--success', '#1F8A52'),
    ink: irCorTema('--ink', '#1D1F2A'),
    inkSoft: irCorTema('--ink-soft', '#6B7280'),
    line: irCorTema('--line', '#D5D8E0'),
    surface2: irCorTema('--surface2', '#EEF0F4')
  };
}
const IR_SVG_FONTE = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif";
/* Curva suave (Catmull-Rom convertido em bézier cúbica) em vez de segmentos retos.
   Os pontos de controle são grampeados na faixa do plot: sem isso um pico isolado
   como o D+7 faz a curva estourar pra fora do card. */
function irTransCurva(pts, yMin, yMax){
  if(pts.length < 2) return pts.length ? `M${pts[0][0]} ${pts[0][1]}` : '';
  const cl = v => Math.min(yMax, Math.max(yMin, v));
  const T = 0.85;
  let d = `M${pts[0][0].toFixed(1)} ${pts[0][1].toFixed(1)}`;
  for(let i=0;i<pts.length-1;i++){
    const p0 = pts[i-1] || pts[i], p1 = pts[i], p2 = pts[i+1], p3 = pts[i+2] || p2;
    const c1x = p1[0] + (p2[0]-p0[0])/6*T, c1y = cl(p1[1] + (p2[1]-p0[1])/6*T);
    const c2x = p2[0] - (p3[0]-p1[0])/6*T, c2y = cl(p2[1] - (p3[1]-p1[1])/6*T);
    d += ` C${c1x.toFixed(1)} ${c1y.toFixed(1)} ${c2x.toFixed(1)} ${c2y.toFixed(1)} ${p2[0].toFixed(1)} ${p2[1].toFixed(1)}`;
  }
  return d;
}
/* O viewBox tem proporção fixa e o SVG escala junto (height:auto no CSS). O
   preserveAspectRatio="none" que estava aqui esticava traço e texto na horizontal
   — era isso que dava o aspecto borrado. */
function irTransLinha(vals, titulo, total, fmt, cor, fmtCurto){
  const W = 368, H = 128, padL = 16, padR = 16, padT = 32, padB = 21;
  const P = irPaletaSVG();
  const tinta = cor === 'blue' ? P.blue : P.orange;
  const passo = (W - padL - padR) / Math.max(1, vals.length - 1);
  const base = H - padB;
  /* Escala logarítmica, e não linear. Um dia costuma concentrar quase tudo
     (48.310 peças no D+7 contra 173 no D+1, 279 vezes mais): no linear os outros
     dias viravam 0,4% da altura e a linha sumia dentro do eixo — sete dos oito
     pontos encostados nele. O log põe as ordens de grandeza na mesma tela e
     preserva a ordem e o pico; a altura passa a dizer "qual dia tem massa
     parada", e o quanto exato continua escrito no próprio ponto e na tabela.
     log1p em vez de log porque dia zerado é comum aqui e log(0) não existe.
     O piso tira a curva de cima do eixo: dia zerado desenha logo acima dele, em
     vez de se confundir com a própria linha de base. */
  const esc = v => Math.log1p(Math.max(0, v||0));
  const maxE = Math.max(...vals.map(esc), 1);
  const piso = 7;
  const y = v => padT + (base - piso - padT) * (1 - esc(v)/maxE);
  const pts = vals.map((v,i)=>[padL + i*passo, y(v)]);
  const linha = irTransCurva(pts, padT - 4, base);
  const area = linha + ` L${pts[pts.length-1][0].toFixed(1)} ${base} L${pts[0][0].toFixed(1)} ${base} Z`;
  const iMax = vals.indexOf(Math.max(...vals));
  const gid = 'tgg' + Math.random().toString(36).slice(2,8);
  return `<div class="tg-card">
    <div class="tg-head"><span>${irEsc(titulo)}</span><strong>${irEsc(total)}</strong></div>
    <svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" class="tg-svg" shape-rendering="geometricPrecision"
      font-family="${IR_SVG_FONTE}" role="img" aria-label="${irEsc(titulo)}: ${irEsc(total)}">
      <defs><linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="${tinta}" stop-opacity=".28"/>
        <stop offset="1" stop-color="${tinta}" stop-opacity="0"/>
      </linearGradient></defs>
      <line x1="${padL-6}" y1="${base}" x2="${W-padL+6}" y2="${base}" stroke="${P.line}" stroke-width="1.2"/>
      <path d="${area}" fill="url(#${gid})"/>
      <path d="${linha}" fill="none" stroke="${tinta}" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round"/>
      ${pts.map((p,i)=>`<circle cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="${i===iMax?4.6:3.2}"
        fill="${irTransDentroDoPrazo(IR_TRANS_FAIXAS[i])?P.success:P.orange}" stroke="${P.surface2}" stroke-width="1.4"><title>${irEsc(IR_TRANS_FAIXAS[i])}: ${irEsc(fmt(vals[i]))}</title></circle>`).join('')}
      ${pts.map((p,i)=>{
        if(!(vals[i]>0)) return '';
        // O máximo leva o valor cheio; os demais vão compactos, senão os rótulos
        // se sobrepõem — são oito dias em pouco mais de 300px de viewBox.
        const cheio = i===iMax;
        const txt = cheio ? fmt(vals[i]) : fmtCurto(vals[i]);
        const fs = cheio ? 10 : 8;
        // Largura estimada do texto (o SVG não mede antes de desenhar): metade
        // dela é o quanto o rótulo precisa de folga de cada lado pra não vazar
        // do card — foi o que aconteceu com o valor cheio no D+7.
        const meia = txt.length * fs * 0.30;
        // Um pico vizinho passa por cima do rótulo. Empurra pro lado contrário
        // à subida antes de grampear na caixa.
        const sobe = (j) => pts[j] && pts[j][1] < p[1] - 14;
        let x = p[0] + (sobe(i+1) ? -7 : (sobe(i-1) ? 7 : 0));
        x = Math.min(W - meia - 1, Math.max(meia + 1, x));
        const yTxt = Math.max(fs + 2, p[1] - (cheio ? 11 : 8));
        return `<text x="${x.toFixed(1)}" y="${yTxt.toFixed(1)}" font-size="${fs}" font-weight="800"
          fill="${cheio?P.ink:P.inkSoft}" text-anchor="middle">${irEsc(txt)}</text>`;
      }).join('')}
      ${pts.map((p,i)=>`<text x="${p[0].toFixed(1)}" y="${H-6}" font-size="9" font-weight="800"
        fill="${irTransDentroDoPrazo(IR_TRANS_FAIXAS[i])?P.success:P.orange}" text-anchor="middle">${irEsc(IR_TRANS_FAIXAS[i].replace('D+','+').replace('D0','0'))}</text>`).join('')}
    </svg>
  </div>`;
}
/* Compacto sem casa decimal: no rótulo dentro do anel e na legenda o centavo não
   decide nada, e "R$20,1K" só rouba espaço de fonte. */
/* Valor da célula da tabela de transitórios, por extenso e com centavos — o
   mesmo formato da coluna "valor por endereço". Compacto (R$10,6K) arredondava
   demais pra quem usa a tabela pra cobrar o responsável pelo saldo. As colunas
   de dia foram alargadas pra caber. */
function irTransValorCel(n){
  return irFmtMoney(n||0);
}
function irTransNumCurto(n){
  n = n||0;
  return Math.abs(n)>=10000 ? Math.round(n/1000).toLocaleString('pt-BR')+'K' : irFmtInt(n);
}
function irTransValorCurto(n){
  n = n||0;
  const abs = Math.abs(n);
  if(abs>=1000000) return 'R$'+Math.round(n/1000000).toLocaleString('pt-BR')+'M';
  if(abs>=1000) return 'R$'+Math.round(n/1000).toLocaleString('pt-BR')+'K';
  return 'R$'+Math.round(n).toLocaleString('pt-BR');
}
/* Rosca nas cores da casa: azul o que está no prazo, laranja o que estourou.
   Rótulo de dados em cada fatia (o percentual, inteiro). O miolo fica vazio: o
   total já está no KPI do topo do painel, e repetido ali só apertava o anel. */
function irTransRosca(dentro, fora){
  const total = dentro + fora;
  if(total <= 0) return '';
  const P = irPaletaSVG();
  const cx = 84, R = 60, C = 2*Math.PI*R, larg = 44, pctFora = fora/total;
  const pctTxt = p => Math.round(p*100)+'%';
  // Rótulo no meio da banda da fatia. A laranja começa às 12h e cresce no sentido
  // horário; a azul ocupa o que sobra.
  const rot = (pct, inicio) => {
    if(pct < .08) return '';                        // fatia fina: o texto não caberia
    const ang = (inicio + pct/2) * 2*Math.PI - Math.PI/2;
    return `<text x="${(cx + R*Math.cos(ang)).toFixed(1)}" y="${(cx + R*Math.sin(ang)).toFixed(1)}"
      font-size="15" font-weight="800" fill="#fff" text-anchor="middle"
      dominant-baseline="central">${pctTxt(pct)}</text>`;
  };
  return `<div class="tg-card tg-card-rosca">
    <div class="tg-head"><span>Prazo de ${IR_TRANS_PRAZO_H}h</span><strong class="${pctFora>0?'atraso':''}">${pctTxt(pctFora)} fora</strong></div>
    <div class="tg-rosca">
      <svg viewBox="0 0 ${cx*2} ${cx*2}" width="${cx*2}" height="${cx*2}" shape-rendering="geometricPrecision"
        font-family="${IR_SVG_FONTE}" role="img" aria-label="${pctTxt(pctFora)} do valor fora do prazo">
        <circle cx="${cx}" cy="${cx}" r="${R}" fill="none" stroke="${P.blue}" stroke-width="${larg}"/>
        <circle cx="${cx}" cy="${cx}" r="${R}" fill="none" stroke="${P.orange}" stroke-width="${larg}"
          stroke-dasharray="${(C*pctFora).toFixed(1)} ${C.toFixed(1)}" transform="rotate(-90 ${cx} ${cx})"/>
        ${rot(pctFora, 0)}
        ${rot(1-pctFora, pctFora)}
      </svg>
      <ul class="tg-leg">
        <li><span><i class="prazo"></i>No prazo</span><b>${irEsc(irTransValorCurto(dentro))}</b></li>
        <li><span><i class="atraso"></i>Fora</span><b class="atraso">${irEsc(irTransValorCurto(fora))}</b></li>
      </ul>
    </div>
  </div>`;
}
/* Por que a duplicidade deu zero. São três motivos possíveis e cada um tem uma
   ação diferente — dizer só "nada a movimentar" mandaria o usuário procurar bug
   onde só falta importar uma planilha. */
function irTransDiagDuplicidade(){
  const d = IR._transGanhosDiag || {};
  if(d.erro) return 'erro ao ler a QRY410: '+d.erro;
  if(!d.tem410) return 'importe a QRY410 de '+(d.ano||'')+' na aba Importação';
  if(!d.comGanho) return 'nenhum item com ganho no NET de '+(d.ano||'')+' ('+(d.itens410||0)+' itens na 410)';
  if(!d.fichas390) return 'importe a QRY0390: é a única base que diz em que endereço o item está';
  if(!d.comFicha) return 'nenhum dos '+d.comGanho+' itens com ganho está na QRY0390 — reimporte a 390 (ela é do dia)';
  if(!d.comEndereco) return 'os '+d.comFicha+' itens com ganho não têm saldo em nenhum endereço do CD';
  if(!d.comTransitorio) return 'os '+d.comFicha+' itens com ganho têm saldo no CD, mas nenhum em transitório';
  return 'nada a movimentar';
}
function irTransGraficos(porFaixaQtd, porFaixaValor){
  const qs = IR_TRANS_FAIXAS.map(f=>porFaixaQtd[f]||0);
  const vs = IR_TRANS_FAIXAS.map(f=>porFaixaValor[f]||0);
  const totQ = qs.reduce((a,b)=>a+b,0), totV = vs.reduce((a,b)=>a+b,0);
  if(totQ<=0 && totV<=0) return '';
  let dentro=0, fora=0;
  IR_TRANS_FAIXAS.forEach((f,i)=>{ if(irTransDentroDoPrazo(f)) dentro += vs[i]; else fora += vs[i]; });
  return `<div class="tg-wrap">
    ${irTransLinha(qs, 'Peças por idade', irFmtInt(totQ), irFmtInt, 'blue', irTransNumCurto)}
    ${irTransLinha(vs, 'Valor por idade', irFmtMoney(totV), irFmtMoney, 'orange', irTransValorCurto)}
    ${irTransRosca(dentro, fora)}
  </div>`;
}
function irRenderTransitorios(){
  if(!IR.est390Locais){ irCarregarEstoque390(); return irDivCarregando(); }
  if(!IR._itemInfo){ irCarregarItemInfo().then(()=>irRenderView()); return irDivCarregando(); }
  if(!IR._transGanhos){ irTransCarregarGanhos(); return irDivCarregando(); }
  if(!IR.est390Locais.length){
    return irEmptyState('Sem estoque importado',
      'As bases (QRY0390, QRY0160 e QRY410) vêm sozinhas do Almoxarifado da Oficina. Confira se elas estão lá e se a pasta Bases está conectada neste computador.',
      "irAutoAlmox(true)", '⟳ Buscar no Almoxarifado');
  }
  const c = irTransCalc();
  irTransSnapshotSeNecessario(c, c.lista.filter(g=>g.setor && g.setor!=='IGN')); // um ponto por dia no histórico
  const m = IR.est390Meta || {};
  const logs = irTransLogsPresentes();
  return `
    <div class="ofe-head" style="margin-bottom:4px;">
      <h3 style="margin:0;">Transitórios</h3>
    </div>
    ${irTransBoletimHtml('rp-tela')}
    ${irRenderTransEmailForm()}
    <div class="trans-rel-rodape">
      <button type="button" class="btn-link" onclick="irTransToggleDestinatarios()" title="Quem recebe o e-mail">destinatários</button>
      <button type="button" class="btn-link" onclick="irBaixarBoletimTransitorios()">✉ Reportar por e-mail</button>
    </div>
  `;
}
/* Uma tabela por setor, no formato do relatório de pendência: uma linha por
   transitório, peças abertas por LOG e o valor parado no endereço. */
function irTransPainelSetor(g, logs){
  const porPrefixo = new Map();
  for(const l of g.locais){
    const chave = irTransChave(l);
    if(!porPrefixo.has(chave)) porPrefixo.set(chave, {x1:chave, valor:0, qtd:0, n:0, itens:0, porLog:{}, locais:[], ganhoValor:0, ganhoQtd:0});
    const p = porPrefixo.get(chave);
    p.valor += l.valor; p.qtd += l.qtd; p.n++; p.itens += l.itens||0; p.locais.push(l);
    const gl = irTransGanhoPorLocal().get(l.local);
    if(gl){ p.ganhoValor += gl.valor; p.ganhoQtd += gl.qtd; }
    for(const k in (l.porLog||{})) p.porLog[k] = (p.porLog[k]||0) + l.porLog[k];
  }
  const linhas = Array.from(porPrefixo.values()).sort((a,b)=>b.valor-a.valor);
  // Com a QRY0160 importada a tabela abre por IDADE do saldo, que é a pergunta do
  // relatório de pendência; sem ela, cai pro LOG, que é o que a 390 sabe dizer.
  const comData = irTransTemData();
  const cols = IR_TRANS_FAIXAS;
  const totValFaixa = {};
  for(const p of linhas){
    const id = irTransIdade(p.locais);
    p.cel = id.faixas; p.celValor = id.valores;
    for(const f of cols) totValFaixa[f] = (totValFaixa[f]||0) + (id.valores[f]||0);
  }
  const totCol = {};
  for(const p of linhas) for(const k in p.cel) totCol[k] = (totCol[k]||0) + p.cel[k];
  const itens = linhas.reduce((s,p)=>s+p.itens,0);
  const ganhoSetor = linhas.reduce((s,p)=>s+p.ganhoValor,0);
  const cell = (rot, val, sub, classe) => `<div class="ofe-num${classe?' '+classe:''}">
    <span class="ofe-num-lbl">${irEsc(rot)}</span><strong class="mono">${val}</strong>
    ${sub?`<span class="ofe-num-sub">${irEsc(sub)}</span>`:''}</div>`;
  return `<div class="panel">
    <div class="ofe-head">
      <h3>${irEsc(IR_TRANS_SETOR_NOME[g.setor]||g.setor)}</h3>
    </div>
    <div class="ofe-resumo trans-kpis">
      ${cell('Parado', irFmtMoney(g.valor), irFmtInt(g.qtd)+' peças')}
      ${cell('Endereços', irFmtInt(g.locais.length), irFmtInt(linhas.length)+(linhas.length===1?' transitório':' transitórios'))}
      ${cell('Itens', irFmtInt(itens), 'distintos por endereço')}
      ${cell('Provável duplicidade', ganhoSetor>0?irFmtMoney(ganhoSetor):'—',
        ganhoSetor>0 ? irFmtPct(g.valor?ganhoSetor/g.valor:0)+' do saldo · ganho no NET do ano' : irTransDiagDuplicidade(),
        ganhoSetor>0 ? 'trans-kpi-dup' : '')}
    </div>
    ${irTransGraficos(totCol, totValFaixa)}
    <div class="table-wrap"><table class="trans-table">
      <thead>
        <tr><th rowspan="2" class="tt-local">Local transitório</th><th rowspan="2" class="tt-desc">Descrição</th>
            <th colspan="${cols.length}">Peças paradas há — prazo de ${IR_TRANS_PRAZO_H}h</th>
            <th rowspan="2" class="num tt-valor">Valor por endereço</th>
            <th rowspan="2" class="num tt-dup">Prov. duplicidade</th></tr>
        <tr>${cols.map(l=>`<th class="num tt-dia ${irTransDentroDoPrazo(l)?'tg-th-ok':'tg-th-atraso'}">${irEsc(l)}</th>`).join('')}</tr>
      </thead>
      <tbody>${linhas.map(p=>`<tr>
        <td class="mono">${irEsc(p.x1||'(vazio)')}</td>
        <td><input class="trans-nome" value="${irEsc(irTransNome(p.x1))}" title="Nome do transitório — dá pra editar"
             onchange="irTransSetNome('${irEsc(p.x1)}', this.value)"></td>
        ${cols.map(l=>`<td class="mono tt-c-dia ${p.cel[l]?(irTransDentroDoPrazo(l)?'trans-ok':'trans-atraso'):''}">${
          p.cel[l] ? irFmtInt(p.cel[l])+'<span class="trans-cel-val">'+irTransValorCel(p.celValor[l]||0)+'</span>' : '0'}</td>`).join('')}
        <td class="mono tt-c-num">${irFmtMoney(p.valor)}</td>
        <td class="mono tt-c-num ${p.ganhoValor>0?'trans-ganho':''}" title="Saldo que pode estar duplicado: item com ganho no NET do ano da QRY410 e saldo parado aqui">${
          p.ganhoValor>0 ? irFmtMoney(p.ganhoValor)+'<span class="trans-pct">'+irFmtPct(p.valor?p.ganhoValor/p.valor:0)+'</span>' : '—'}</td>
      </tr>`).join('')}</tbody>
      <tfoot><tr>
        <td colspan="2"><strong>Total</strong></td>
        ${cols.map(l=>`<td class="mono tt-c-dia"><strong>${totCol[l]?irFmtInt(totCol[l]):'0'}</strong>${
          totCol[l]?'<span class="trans-cel-val">'+irTransValorCel(totValFaixa[l]||0)+'</span>':''}</td>`).join('')}
        <td class="mono tt-c-num"><strong>${irFmtMoney(g.valor)}</strong></td>
        <td class="mono tt-c-num"><strong>${ganhoSetor>0?irFmtMoney(ganhoSetor):'—'}</strong></td>
      </tr></tfoot>
    </table></div>
  </div>`;
}
/* Mesma conta do painel da tela (irTransPainelSetor), mas num bloco próprio do
   boletim — formato "E": vai direto do KPI pra tabela D0-D+7, sem gráfico, sem
   campo editável, sem a coluna de duplicidade (é diagnóstico de tela, não de
   relatório). Setor por setor, mais denso, cabe mais gente por rolada. */
function irTransPainelSetorReport(g, classe){
  const temData = irTransTemData();
  // O hover com o detalhe por item só existe na tela (rp-tela) — no e-mail,
  // que é HTML estático sem o JS do app, não tem como abrir o popup.
  const interativo = classe === 'rp-tela';
  const porPrefixo = new Map();
  const ganhoPorLocal = irTransGanhoPorLocal();
  for(const l of g.locais){
    const chave = irTransChave(l);
    if(!porPrefixo.has(chave)) porPrefixo.set(chave, {x1:chave, valor:0, qtd:0, locais:[], ganhoValor:0});
    const p = porPrefixo.get(chave);
    p.valor += l.valor; p.qtd += l.qtd; p.locais.push(l);
    const gl = ganhoPorLocal.get(l.local);
    if(gl) p.ganhoValor += gl.valor;
  }
  const linhas = Array.from(porPrefixo.values()).sort((a,b)=>b.valor-a.valor);
  const cols = IR_TRANS_FAIXAS;
  const totValFaixa = {};
  for(const p of linhas){
    const id = irTransIdade(p.locais);
    p.cel = id.faixas; p.celValor = id.valores;
    if(interativo) p.itensFaixa = irTransItensFaixa(p.locais);
    for(const f of cols) totValFaixa[f] = (totValFaixa[f]||0) + (id.valores[f]||0);
  }
  const totCol = {};
  for(const p of linhas) for(const k in p.cel) totCol[k] = (totCol[k]||0) + p.cel[k];
  const ganhoSetor = linhas.reduce((s,p)=>s+p.ganhoValor,0);
  let foraValor = 0;
  for(const f of cols) if(!irTransDentroDoPrazo(f)) foraValor += totValFaixa[f]||0;
  const foraPct = g.valor ? Math.round(foraValor/g.valor*100) : 0;
  const nivel = foraPct>=50 ? 'alto' : (foraPct>=25 ? 'medio' : 'baixo');
  const corSetor = IR_TRANS_SETOR_COR[g.setor] || '#001A72';
  const kpi = (rot, val) => `<div><span class="rp-setor-kpi-lbl">${irEsc(rot)}</span><strong>${val}</strong></div>`;
  // Duplo clique na Descrição renomeia o transitório (só na tela e só pra quem pode editar).
  const descEdit = chave => (interativo && !window.LDM_SOMENTE_LEITURA)
    ? ` title="Clique duas vezes para editar o nome" ondblclick="irTransEditarNome(this,'${irEsc(chave).replace(/'/g,"\\'")}')"` : '';
  // Sem a QRY0160 não tem idade de ninguém — a coluna "Fora do prazo" vira "—"
  // em vez de inventar um número, e a grade de D0-D7 dá lugar a uma tabela
  // simples (sem fingir saber a idade do saldo).
  return `<div class="rp-setor" style="${irSetorVars(corSetor)}">
    <div class="rp-setor-head">
      <svg class="rp-setor-fundo" viewBox="0 0 520 140" preserveAspectRatio="xMaxYMax meet" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${IR_ARTE_DEFS}${IR_TRANS_SETOR_ARTE[g.setor]||''}</svg>
      <div class="rp-setor-tit"><span class="rp-setor-badge">Pendência de movimentação</span>
        <h2>${irEsc(IR_TRANS_SETOR_NOME[g.setor]||g.setor)}</h2></div>
      <div class="rp-setor-kpis">
        ${kpi('Parado', irFmtMoney(g.valor))}
        ${kpi('Peças', irFmtInt(g.qtd))}
        ${kpi('Endereços', irFmtInt(g.locais.length))}
        ${temData
          ? `<div><span class="rp-setor-kpi-lbl">Fora do prazo</span><span class="rp-chip rp-chip-${nivel}">${foraPct}%</span></div>`
          : `<div><span class="rp-setor-kpi-lbl">Fora do prazo</span><strong>—</strong></div>`}
      </div>
    </div>
    <div class="table-wrap"><table class="rp-setor-table">
      <thead>
        ${temData ? `<tr><th rowspan="2">Local</th><th rowspan="2">Descrição</th>
            <th colspan="${cols.length}">Peças paradas há — prazo de ${IR_TRANS_PRAZO_H}h</th>
            <th rowspan="2" class="num">Valor</th>
            <th rowspan="2" class="num" title="Saldo que pode estar duplicado: item com ganho no NET do ano (QRY410) e saldo parado aqui">Prov. duplicidade</th></tr>
        <tr>${cols.map(l=>`<th class="num ${irTransDentroDoPrazo(l)?'ok':'atraso'}"${irTransFaixaDica(l)?` title="${irTransFaixaDica(l)}"`:''}>${irEsc(irTransFaixaRot(l))}</th>`).join('')}</tr>`
          : `<tr><th>Local</th><th>Descrição</th><th class="num">Peças</th><th class="num">Valor</th>
            <th class="num" title="Saldo que pode estar duplicado: item com ganho no NET do ano (QRY410) e saldo parado aqui">Prov. duplicidade</th></tr>`}
      </thead>
      <tbody>${linhas.map(p=>temData ? `<tr>
        <td class="cod">${irEsc(p.x1||'(vazio)')}</td>
        <td class="desc"${descEdit(p.x1)}>${irEsc(irTransNome(p.x1))}</td>
        ${cols.map(l=>{
          if(!p.cel[l]) return `<td class="num">0</td>`;
          let tip = '';
          if(interativo && p.itensFaixa && p.itensFaixa[l] && p.itensFaixa[l].length){
            const idx = IR._transTip.push({local:p.x1, faixa:l, itens:p.itensFaixa[l], locais:p.locais.map(x=>x.local), setor:g.setor}) - 1;
            tip = ` tabindex="0" role="button" title="Clique para ver os itens" onclick="irTransCelAbrir(${idx})" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();irTransCelAbrir(${idx});}"`;
          }
          return `<td class="num ${irTransDentroDoPrazo(l)?'ok':'atraso'}${tip?' rp-cel-tip':''}"${tip}>${
            irFmtInt(p.cel[l])}<span class="rp-cel-valor">${irFmtMoney(p.celValor[l]||0)}</span></td>`;
        }).join('')}
        <td class="num valor">${irFmtMoney(p.valor)}</td>
        <td class="num valor ${p.ganhoValor>0?'dup':''}">${p.ganhoValor>0 ? irFmtMoney(p.ganhoValor) : '—'}</td>
      </tr>` : `<tr>
        <td class="cod">${irEsc(p.x1||'(vazio)')}</td>
        <td class="desc"${descEdit(p.x1)}>${irEsc(irTransNome(p.x1))}</td>
        <td class="num">${irFmtInt(p.qtd)}</td>
        <td class="num valor">${irFmtMoney(p.valor)}</td>
        <td class="num valor ${p.ganhoValor>0?'dup':''}">${p.ganhoValor>0 ? irFmtMoney(p.ganhoValor) : '—'}</td>
      </tr>`).join('')}</tbody>
      <tfoot><tr>
        ${temData ? `<td colspan="2">Total ${irEsc(IR_TRANS_SETOR_NOME[g.setor]||g.setor)}</td>
        ${cols.map(l=>`<td class="num">${totCol[l]
          ? `${irFmtInt(totCol[l])}<span class="rp-cel-valor">${irFmtMoney(totValFaixa[l]||0)}</span>` : '0'}</td>`).join('')}
        <td class="num valor">${irFmtMoney(g.valor)}</td>
        <td class="num valor">${ganhoSetor>0 ? irFmtMoney(ganhoSetor) : '—'}</td>`
          : `<td>Total ${irEsc(IR_TRANS_SETOR_NOME[g.setor]||g.setor)}</td><td></td>
        <td class="num">${irFmtInt(g.qtd)}</td>
        <td class="num valor">${irFmtMoney(g.valor)}</td>
        <td class="num valor">${ganhoSetor>0 ? irFmtMoney(ganhoSetor) : '—'}</td>`}
      </tr></tfoot>
    </table></div>
  </div>`;
}
/* Boletim em imagem pros gestores: é o MESMO painel da tela, reaproveitado por
   setor, e não uma segunda montagem parecida. Duas montagens é como o boletim
   ficou pra trás dos ajustes do dash — gráfico empilhado, tabela com outra grade.
   Aqui a única diferença é o nome do transitório sair como texto no lugar do
   campo editável, que numa imagem viraria uma caixa de formulário. */
/* Destinatários do report de transitórios. Ficam salvos porque o pedido é não
   redigitar os responsáveis todo dia — e o assunto é FIXO de propósito: o
   Outlook agrupa conversa por assunto, então repetir o mesmo texto faz o report
   de hoje cair na mesma thread do de ontem. Botar a data no assunto quebraria
   isso, por isso ela vai no corpo. */
const IR_TRANS_EMAIL_ASSUNTO = 'Transitórios — Pendência de Movimentação';
function irTransEmailCfg(){
  const c = IR.transEmail || {};
  return {para: c.para||'', cc: c.cc||'', assunto: c.assunto || IR_TRANS_EMAIL_ASSUNTO};
}
async function irTransSetEmail(campo, valor){
  IR.transEmail = Object.assign({}, irTransEmailCfg(), {[campo]: (valor||'').trim()});
  await irSetConfig('transitorio-email', IR.transEmail);
  irRenderView();
}
function irTransToggleDestinatarios(){
  IR.transEmailAberto = !IR.transEmailAberto;
  irRenderView();
}
/* Corpo do e-mail: os mesmos números da tela, em texto. A imagem depende de
   anexar à mão, então o e-mail precisa se sustentar sem ela. */
function irTransCorpoEmail(){
  const c = irTransCalc();
  const m = IR.est390Meta || {};
  const hoje = new Date().toLocaleDateString('pt-BR');
  const linhas = [`Transitórios — ${hoje}`, ''];
  let dentro = 0, fora = 0;
  const setores = c.lista.filter(g=>g.setor && g.setor!=='IGN');
  for(const g of setores){
    const id = irTransIdade(g.locais);
    let d = 0, f = 0;
    for(const faixa of IR_TRANS_FAIXAS){
      if(irTransDentroDoPrazo(faixa)) d += id.valores[faixa]||0; else f += id.valores[faixa]||0;
    }
    dentro += d; fora += f;
    const pct = (d+f) > 0 ? Math.round(f/(d+f)*100) : 0;
    linhas.push(`${IR_TRANS_SETOR_NOME[g.setor]||g.setor}: ${irFmtMoney(g.valor)} · ${irFmtInt(g.qtd)} pç · ${pct}% fora do prazo`);
  }
  const total = dentro + fora;
  linhas.push('');
  linhas.push(`Total parado: ${irFmtMoney(c.valorTotal)} · ${irFmtInt(c.pecasTotal)} peças · ${irFmtInt(c.nLocais)} endereços`);
  if(total > 0) linhas.push(`Fora do prazo de ${IR_TRANS_PRAZO_H}h: ${irFmtMoney(fora)} (${Math.round(fora/total*100)}%)`);
  const dup = irTransGanhoPorLocal();
  let vDup = 0; for(const [,g] of dup) vDup += g.valor;
  if(vDup > 0) linhas.push(`Provável duplicidade: ${irFmtMoney(vDup)}`);
  if(m.importadoEm) linhas.push(`\nEstoque de ${new Date(m.importadoEm).toLocaleString('pt-BR')}.`);
  return linhas.join('\n');
}
function irRenderTransEmailForm(){
  const c = irTransEmailCfg();
  if(!IR.transEmailAberto) return '';
  return `<div class="trans-dest-form">
    <div><label>Para</label><input type="text" value="${irEsc(c.para)}" placeholder="fulano@lojadomecanico.com.br; ciclano@..."
      onchange="irTransSetEmail('para', this.value)"></div>
    <div><label>Em cópia</label><input type="text" value="${irEsc(c.cc)}" placeholder="gestores@..."
      onchange="irTransSetEmail('cc', this.value)"></div>
    <div><label>Assunto (fixo — é o que junta os e-mails na mesma conversa)</label>
      <input type="text" value="${irEsc(c.assunto)}" onchange="irTransSetEmail('assunto', this.value)"></div>
    <div class="form-actions"><button class="btn btn-secondary" onclick="irTransToggleDestinatarios()">Fechar</button></div>
  </div>`;
}
/* Pior idade (em dias) dentro de um grupo de endereços. Sem a QRY0160 (nenhum
   endereço tem porDia) não tem idade nenhuma pra ranquear — devolve null, e
   quem chama tira esse local do ranking de ofensores em vez de fingir 7d+. */
function irTransIdadeMaxDias(locais){
  const hoje = Date.parse(new Date().toISOString().slice(0,10)+'T00:00:00');
  if(!irTransTemData()) return null;
  let max = null;
  for(const l of locais){
    const pd = l.porDia;
    if(!pd || !Object.keys(pd).length){ max = IR_TRANS_FAIXA_M; continue; }
    for(const dia in pd){
      if(!pd[dia]) continue;
      const d = Math.max(0, Math.round((hoje - Date.parse(dia+'T00:00:00')) / 86400000));
      if(max===null || d>max) max = d;
    }
  }
  return max;
}
/* Os transitórios mais velhos do CD inteiro, cruzando todos os setores — é o
   que puxa mais risco de virar perda, então entra antes de qualquer tabela
   por setor, sem precisar abrir uma por uma pra achar. */
function irTransOfensores(setores, topN){
  const todos = [];
  for(const g of setores){
    const porPrefixo = new Map();
    for(const l of g.locais){
      const chave = irTransChave(l);
      if(!porPrefixo.has(chave)) porPrefixo.set(chave, {chave, valor:0, locais:[]});
      const p = porPrefixo.get(chave);
      p.valor += l.valor; p.locais.push(l);
    }
    for(const p of porPrefixo.values()){
      todos.push({chave:p.chave, setor:g.setor, valor:p.valor, idade: irTransIdadeMaxDias(p.locais)});
    }
  }
  const comIdade = todos.filter(t=>t.idade!=null);
  comIdade.sort((a,b)=> b.idade-a.idade || b.valor-a.valor);
  return comIdade.slice(0, topN);
}
function irTransRenderOfensores(ofensores){
  if(!ofensores.length) return '';
  return `<div class="rp-ofensores">
    <h3>Locais ofensores</h3>
    <div class="rp-ofensores-grid">
      ${ofensores.map(o=>`<div class="rp-ofensor-card">
        <div class="rp-ofensor-top">
          <span class="rp-ofensor-cod">${irEsc(o.chave)}</span>
          <span class="rp-ofensor-dias">${o.idade>=IR_TRANS_FAIXA_M?IR_TRANS_FAIXA_M+'d+':irFmtInt(o.idade)+'d'}</span>
        </div>
        <span class="rp-ofensor-setor">${irEsc(IR_TRANS_SETOR_NOME[o.setor]||o.setor)}</span>
        <span class="rp-ofensor-valor">${irFmtMoney(o.valor)}</span>
      </div>`).join('')}
    </div>
  </div>`;
}
/* ============================================================
   PAINEL DE INDICADORES — setores ofensores, risco de virar perda e
   evolução do saldo parado no tempo.
   ============================================================ */
// Valor fora do prazo (48h) de um setor inteiro. Sem a QRY0160 não tem como
// saber — devolve null, e quem chama trata como "sem dado" (não como zero).
function irTransForaValor(g){
  if(!irTransTemData()) return null;
  const id = irTransIdade(g.locais);
  let fora = 0;
  for(const f of IR_TRANS_FAIXAS) if(!irTransDentroDoPrazo(f)) fora += id.valores[f]||0;
  return fora;
}
/* Saldo que já passou de uma semana parado é o que de fato vira perda: ninguém
   mais procura, e mais cedo ou mais tarde a auditoria baixa como quebra. A
   idade aqui é a REAL (irTransIdadeMaxDias não trava em 7, ao contrário da
   coluna D+7 da tabela), por isso dá pra separar "uma semana" de "um mês". */
const IR_TRANS_RISCO_FAIXAS = [
  {k:'d7', min:7, max:14, rot:'7 a 13 dias'},
  {k:'d15', min:15, max:30, rot:'15 a 29 dias'},
  {k:'d30', min:30, max:Infinity, rot:'30 dias ou mais'}
];
function irTransRiscoPerda(setores){
  const buckets = {}; for(const f of IR_TRANS_RISCO_FAIXAS) buckets[f.k] = {qtd:0, valor:0, rot:f.rot};
  if(!irTransTemData()) return buckets;
  for(const g of setores){
    const porPrefixo = new Map();
    for(const l of g.locais){
      const chave = irTransChave(l);
      if(!porPrefixo.has(chave)) porPrefixo.set(chave, {valor:0, qtd:0, locais:[]});
      const p = porPrefixo.get(chave);
      p.valor += l.valor; p.qtd += l.qtd; p.locais.push(l);
    }
    for(const p of porPrefixo.values()){
      const dias = irTransIdadeMaxDias(p.locais);
      if(dias==null) continue;
      const faixa = IR_TRANS_RISCO_FAIXAS.find(f=>dias>=f.min && dias<f.max);
      if(!faixa) continue;
      buckets[faixa.k].qtd += p.qtd; buckets[faixa.k].valor += p.valor;
    }
  }
  return buckets;
}
/* Uma foto por dia. Só grava a primeira vez que o painel é aberto naquele dia
   (reabrir não some nem duplica) — e dispara um re-render quando termina, pra
   o gráfico já nascer com o ponto de hoje. */
async function irTransSnapshotSeNecessario(c, setores){
  const hoje = new Date().toISOString().slice(0,10);
  if(IR._transSnapDia === hoje) return;
  IR._transSnapDia = hoje;
  const temData = irTransTemData();
  let foraValor = 0;
  if(temData) for(const g of setores){ const fv = irTransForaValor(g); if(fv!=null) foraValor += fv; }
  await irSalvarTransSnapshot(hoje, {
    valorTotal: c.valorTotal, pecasTotal: c.pecasTotal, nLocais: c.nLocais,
    foraValor: temData ? foraValor : null, temData, atualizadoEm: new Date().toISOString()
  });
  IR.transHistorico = await irGetTransHistoricoTodos();
  if(IR.tela==='indicadores') irRenderView();
}
// Linha simples de SVG — sem biblioteca de gráfico, só o essencial pra ver a
// tendência: estoque ainda recente (poucos pontos) e meses de histórico pedem
// a mesma leitura.
function irTransSvgHistorico(historico, campo, cor){
  const pontos = historico.filter(h=>h[campo]!=null);
  if(pontos.length < 2){
    return '<p class="field-hint">Esse gráfico se forma com o tempo — volte aqui em outro dia pra começar a ver a tendência.</p>';
  }
  const W = 760, H = 170, pad = 30;
  const max = Math.max(1, ...pontos.map(h=>h[campo]));
  const n = pontos.length;
  const x = i => pad + (n===1 ? 0 : i*(W-pad*2)/(n-1));
  const y = v => H-pad - (v/max)*(H-pad*2);
  const pts = pontos.map((h,i)=>`${x(i).toFixed(1)},${y(h[campo]).toFixed(1)}`).join(' ');
  const passo = Math.max(1, Math.ceil(n/8));
  const dots = pontos.map((h,i)=>`<circle class="dx-ln-pt" cx="${x(i).toFixed(1)}" cy="${y(h[campo]).toFixed(1)}" r="4" fill="${cor}"><title>${irEsc(h.dia)}: ${irFmtMoney(h[campo])}</title></circle>`).join('');
  const labels = pontos.map((h,i)=> (i===0 || i===n-1 || i%passo===0)
    ? `<text class="dx-ln-ax" x="${x(i).toFixed(1)}" y="${H-8}" text-anchor="middle">${irEsc(h.dia.slice(5))}</text>` : '').join('');
  return `<svg class="dx-ln" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" style="width:100%;height:${H}px;">
    <line class="dx-ln-grid" x1="${pad}" y1="${H-pad}" x2="${W-pad}" y2="${H-pad}"></line>
    <polyline points="${pts}" fill="none" stroke="${cor}" stroke-width="2.5"></polyline>
    ${dots}${labels}
  </svg>`;
}
/* Layout único do relatório: o boletim por e-mail e a tela do app usam esta mesma
   montagem (hero com KPIs, locais ofensores, um bloco por setor). `classe` troca só
   a largura: rp-page-wide é a folha fixa da imagem; rp-tela se adapta à janela. */
/* Última atualização de cada relatório: a data do ARQUIVO que o Almoxarifado entregou
   (e que o app processou), não a hora em que alguém abriu a tela. A bolinha diz se
   está em dia: estoque (QRY0390) a cada 2 h, tempo parado e endereços (QRY0160 e
   QRY0014) uma vez por dia, NET (QRY410) até 7 dias. */
const IR_BASES_FRESCOR = [
  {id:'QRY0390', rot:'Estoque',       lim:4},
  {id:'QRY0160', rot:'Tempo parado',  lim:30},
  {id:'QRY0014', rot:'Endereços',     lim:30},
  {id:'QRY410',  rot:'NET',           lim:24*7}
];
// Data de cada relatório: a do ARQUIVO que o Almoxarifado entregou (config
// 'transitorio-almox'); se este computador nunca recebeu arquivo novo de lá, usa o
// momento em que o relatório foi processado no app. Relatório sem nenhuma data não
// aparece (sem "sem arquivo" no topo).
function irTransBaseData(id){
  const d = (IR.almoxDatas||{})[id]; if(d) return d;
  const iso = id==='QRY0390' ? ((IR.est390Ficha||{}).importadoEm || ((IR.est390Meta||{}).fonte==='390' ? IR.est390Meta.importadoEm : ''))
    : id==='QRY0160' ? ((IR.est390Meta||{}).fonte==='160' ? IR.est390Meta.importadoEm : '')
    : id==='QRY0014' ? (IR.q14||{}).importadoEm
    : id==='QRY410' ? (IR.net410Data||{}).processedAt : '';
  const t = iso ? Date.parse(iso) : 0;
  return isNaN(t) ? 0 : t;
}
function irTransBasesHtml(){
  const agora = Date.now(), p2 = n=>String(n).padStart(2,'0');
  const chips = IR_BASES_FRESCOR.map(b=>{
    const t = irTransBaseData(b.id);
    if(!t) return '';
    const dt = new Date(t), h = (agora - t)/36e5;
    const cls = h <= b.lim ? 'ok' : (h <= b.lim*2 ? 'atencao' : 'atraso');
    return `<span class="rp-base rp-base-${cls}" title="${irEsc(dt.toLocaleString('pt-BR'))}"><i></i>${b.rot} <b>${b.id}</b> ${p2(dt.getDate())}/${p2(dt.getMonth()+1)} ${p2(dt.getHours())}:${p2(dt.getMinutes())}</span>`;
  }).join('');
  return chips ? `<div class="rp-hero-bases"><span class="rp-hero-bases-lbl">Última atualização dos relatórios</span>${chips}</div>` : '';
}
function irTransBoletimHtml(classe){
  // Zera a cada render pra não acumular detalhe de tabelas antigas na memória.
  if(classe === 'rp-tela') IR._transTip = [];
  const c = irTransCalc();
  const m = IR.est390Meta || {};
  const setores = c.lista.filter(g=>g.setor && g.setor!=='IGN');
  const ofensores = irTransOfensores(setores, 4);
  return `<div class="rp-page ${classe}">
    <div class="rp-hero">
      <div class="rp-hero-top">
        <img src="brand/Logo_LDM_hor_branco.png" alt="Loja do Mecânico" class="rp-hero-logo">
        <div class="rp-hero-status">${irEsc(m.importadoEm ? new Date(m.importadoEm).toLocaleDateString('pt-BR') : '')}</div>
      </div>
      <div class="rp-hero-badge">Pendência de Movimentação</div>
      <h1>Transitórios por setor</h1>
      <p>Loja do Mecânico · Centro de Distribuição Cajamar</p>
      <div class="rp-hero-kpis">
        <div><span class="rp-hero-kpi-lbl">Parado</span><strong>${irFmtMoney(c.valorTotal)}</strong></div>
        <div><span class="rp-hero-kpi-lbl">Peças</span><strong>${irFmtInt(c.pecasTotal)}</strong></div>
        <div><span class="rp-hero-kpi-lbl">Endereços</span><strong>${irFmtInt(c.nLocais)}</strong></div>
        <div><span class="rp-hero-kpi-lbl">Setores</span><strong>${irFmtInt(setores.length)}</strong></div>
      </div>
      ${irTransBasesHtml()}
    </div>
    <div class="rp-body">
      ${classe==='rp-tela' ? '' : irTransRenderOfensores(ofensores)}
      ${/* Só os setores da legenda (TSF, C.E, INB, OUT, TRP, REV). O endereço sem
            classe não entra: "sem classe" aqui é o CD inteiro — picking, pulmão,
            armazenagem normal —, dezenas de milhares de endereços que não são
            transitório e afogariam o relatório. Ele continua visível na tela,
            que é onde se resolve o cadastro. */''}
      ${setores.map(g=>irTransPainelSetorReport(g, classe)).join('')}
      ${classe==='rp-tela' ? '' : `<p class="rp-footer">Prazo do transitório: ${IR_TRANS_PRAZO_H}h — verde está no prazo, laranja passou. D+Semana é de 7 a 29 dias e D+Mês é 30 dias ou mais.<br>Estoque de ${irEsc(m.importadoEm ? new Date(m.importadoEm).toLocaleString('pt-BR') : '—')} · Controle de Transitórios.</p>`}
    </div>
  </div>`
}
async function irBaixarBoletimTransitorios(){
  const html = irTransBoletimHtml('rp-page-wide');
  irBaixarBoletimImagem(html, 'Transitorios_'+new Date().toISOString().slice(0,10)+'.png',
    Object.assign({}, irTransEmailCfg(), {corpo: irTransCorpoEmail()}));
}


/* ============================================================
   IMPORTAÇÃO (bases do transitório)
   ============================================================
   As três bases entram aqui, no próprio módulo: a QRY0390 (ficha do item e do
   endereço, de onde saem valor e classe local), a QRY0160 (saldo por endereço
   com data de movimento, que é o transitório em si) e a QRY410 (ganhos do ano,
   que viram a coluna de provável duplicidade).

   A ordem importa e a tela diz isso: a 160 usa a ficha que a 390 grava — sem ela
   o saldo aparece sem valor e sem classe. */
const IR_AVULSAS = [
  {id:'390', icone:'📦', titulo:'QRY0390', sub:'Estoque por endereço', input:'ir-file-390-est',
   onFile:'irOnFile390Est', onDrop:'irOnDropFile390Est', remove:'irRemoveFile390Est',
   processa:'irProcessarEst390', botao:'Processar estoque', arquivo:()=>IR.est390File,
   rodando:()=>IR.est390Processing, prog:()=>IR.est390Progress, idStage:'ir-390-stage', idFill:'ir-390-fill'},
  {id:'160', icone:'⏱️', titulo:'QRY0160', sub:'Data de movimento', input:'ir-file-160',
   onFile:'irOnFile160', onDrop:'irOnDropFile160', remove:'irRemoveFile160',
   processa:'irProcessar160', botao:'Processar pendência', arquivo:()=>IR.est160File,
   rodando:()=>IR.est160Processing, prog:()=>IR.est160Progress, idStage:'ir-160-stage', idFill:'ir-160-fill'},
  {id:'410', icone:'📄', titulo:'QRY410', sub:'Perdas e ganhos', input:'ir-file-410',
   onFile:'irOnFile410', onDrop:'irOnDropFile410', remove:'irRemoveFile410',
   processa:'irProcessar410', botao:'Processar QRY410', arquivo:()=>IR.net410File,
   rodando:()=>IR.net410Processing, prog:()=>IR.net410Progress, idStage:'ir-410-stage', idFill:'ir-410-fill'}
];
function irNovoWorker(){ return new Worker('js/worker.js?v=' + IR_APP_VERSION); }
function irFmtDate(s){
  if(!s) return '—';
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s).trim());
  if(m) return m[3]+'/'+m[2]+'/'+m[1];
  const d = new Date(s);
  return isNaN(d.getTime()) ? '—' : d.toLocaleDateString('pt-BR');
}
function irFmtDataHora(s){
  const dt = new Date(s);
  if(isNaN(dt.getTime())) return '—';
  return dt.toLocaleDateString('pt-BR') + ' ' + dt.toLocaleTimeString('pt-BR', {hour:'2-digit', minute:'2-digit'});
}
function irOnFile390Est(f){ if(!f) return; IR.est390File = f; irRenderView(); }
function irOnDropFile390Est(e){ e.preventDefault(); const f = e.dataTransfer.files[0]; if(f) irOnFile390Est(f); }
function irRemoveFile390Est(){ IR.est390File = null; irRenderView(); }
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
        if(window.LDM_NUVEM) LDM_NUVEM.marcar();
        IR.est390Processing = false; worker.terminate();
        IR.est390Ficha = await irGetConfig('estoque390-ficha');
        IR._itemInfo = null;
        IR._transGanhos = null; IR._transGanhoLocal = null; IR._transGanhosDiag = null;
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
function irOnFile160(f){ if(!f) return; IR.est160File = f; irRenderView(); }
function irOnDropFile160(e){ e.preventDefault(); const f = e.dataTransfer.files[0]; if(f) irOnFile160(f); }
function irRemoveFile160(){ IR.est160File = null; irRenderView(); }
function irProcessar14(){
  if(IR.q14Processing || !IR.q14File) return Promise.resolve(false);
  IR.q14Processing = true;
  return IR.q14File.arrayBuffer().then(buf=>new Promise(resolve=>{
    const worker = irNovoWorker();
    worker.onmessage = async ev=>{
      const msg = ev.data;
      if(msg.type==='error14'){
        IR.q14Processing = false; worker.terminate();
        irShowToast('Erro na QRY0014: '+msg.message, true); resolve(false);
      } else if(msg.type==='done14'){
        if(window.LDM_NUVEM) LDM_NUVEM.marcar();
        IR.q14Processing = false; worker.terminate();
        irTransCarregaQ14(await irGetConfig('transitorio-q14'));
    IR.almoxDatas = await irGetConfig('transitorio-almox') || {};
        IR.q14File = null; IR._transGanhos = null;
        irShowToast(irFmtInt(msg.tran)+' endereços transitórios (grupo TRANS) na QRY0014.');
        irRenderView(); resolve(true);
      }
    };
    worker.postMessage({type:'process14', buf14:buf}, [buf]);
  })).catch(err=>{ IR.q14Processing = false; irShowToast('Erro na QRY0014: '+err.message, true); return false; });
}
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
        if(window.LDM_NUVEM) LDM_NUVEM.marcar();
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
function irOnFile410(file){ if(!file) return; IR.net410File = file; irRenderView(); }
function irOnDropFile410(e){ e.preventDefault(); const file = e.dataTransfer.files[0]; if(file) irOnFile410(file); }
function irRemoveFile410(){ IR.net410File = null; irRenderView(); }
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
        if(window.LDM_NUVEM) LDM_NUVEM.marcar();
        IR.net410Processing = false; worker.terminate();
        for(const ano of msg.anos) await irSaveNet410(ano, msg.resumos[ano]);
        // Tudo que foi derivado da 410 antiga precisa cair aqui, senão a tela
        // segue mostrando o número da importação anterior até dar F5.
        IR.div410Cache = null;
        IR.est390Meta = await irGetEstoqueMeta();
        IR.est390Ficha = await irGetConfig('estoque390-ficha');
        IR.net410Anos = await irGetAllNet410Anos();
        IR.net410File = null;
        IR.net410AnoSel = msg.anos[0];
        IR.net410Data = await irGetNet410(IR.net410AnoSel);
        // A prov. duplicidade sai da 410: sem zerar o cache, a coluna continua
        // mostrando o número da importação anterior até dar F5.
        IR._transGanhos = null; IR._transGanhoLocal = null; IR._transGanhosDiag = null;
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
function irUpdateProgressUI410(){
  const stageEl = document.querySelector('.progress-stage');
  const fillEl = document.querySelector('.progress-fill');
  if(stageEl && fillEl){ stageEl.textContent = IR.net410Progress.stage; fillEl.style.width = IR.net410Progress.pct+'%'; }
  else irRenderView();
}
function irNet410UltimoMovimento(d){
  const dias = (d && d.porDia) || [];
  return dias.length ? dias[dias.length-1].dia : null;
}
function irAvulsaEstado(id){
  if(id==='390'){
    const f = IR.est390Ficha;
    return f ? irFmtInt(f.locais)+' endereços · '+irFmtInt(f.itens)+' itens · '+irFmtDate(f.importadoEm) : 'nunca importada';
  }
  if(id==='160'){
    const m = IR.est390Meta;
    return (m && m.fonte==='160')
      ? irFmtInt(m.locais)+' endereços · '+irFmtInt(m.pecasTotal)+' peças · '+irFmtDate(m.importadoEm)
      : 'nunca importada';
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
function irRenderBasesAvulsas(){
  const temFicha = !!(IR._itemInfo && IR._itemInfo.size);
  const cartao = b=>{
    const arq = b.arquivo(), rodando = b.rodando(), prog = b.prog();
    return `<div class="av-card ${arq?'has-file':''}">
      <div class="av-top">
        <span class="av-icone">${b.icone}</span>
        <div class="av-nome"><strong>${irEsc(b.titulo)}</strong><span>${irEsc(b.sub)}</span></div>
      </div>
      <div class="av-estado">${irEsc(irAvulsaEstado(b.id))}</div>
      <input type="file" id="${b.input}" accept=".xlsx,.xls" style="display:none" onchange="${b.onFile}(this.files[0])">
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
      ${b.id==='160' && !temFicha ? `<p class="av-aviso">Importe a QRY0390 antes: o valor e o LOG saem de lá.</p>` : ''}
    </div>`;
  };
  return `<div class="panel">
    <div class="ofe-head"><h3>Bases do transitório</h3>${window.LDM_ALMOX && !window.LDM_SOMENTE_LEITURA ? `<button class="btn btn-secondary" onclick="irAutoAlmox(true)" ${IR.almoxRodando?'disabled':''}>${IR.almoxRodando?'Buscando…':'⟳ Buscar no Almoxarifado'}</button>` : ''}</div>
    ${window.LDM_ALMOX ? `<p class="av-almox">🔗 Atualiza sozinho pelo Almoxarifado (ao abrir e a cada 15 min). Para os relatórios que não estão lá, use <b>Selecionar</b>.</p>` : ''}
    <div class="av-grid" ondragover="event.preventDefault()">${IR_AVULSAS.map(cartao).join('')}</div>
  </div>`;
}

/* ---------- Atualização automática pelo Almoxarifado da Oficina ----------
   O Almoxarifado guarda neste navegador a cópia mais nova de cada relatório da
   pasta Bases. Ao abrir o app (e a cada 15 min), se lá houver um arquivo MAIS
   NOVO que o último importado aqui, ele é processado sozinho — na ordem 390 →
   160 → 410 (a 160 precisa da ficha da 390). A data do arquivo usado fica na
   config 'transitorio-almox', que vai para a nuvem com as outras configs.
   Quem só visualiza não importa nada. */
const IR_ALMOX = [
  // QRY0014 vem primeiro: diz quais endereços são transitórios (grupo TRAN).
  {id:'QRY0014', set:f=>{ IR.q14File = f; }, proc:()=>irProcessar14(), data:()=>IR.q14 && IR.q14.importadoEm},
  {id:'QRY0390', set:f=>{ IR.est390File = f; }, proc:()=>irProcessarEst390(), data:()=>IR.est390Ficha && IR.est390Ficha.importadoEm, forcar:1},
  // forcar: reprocessa o MESMO arquivo (mesma data de modificação) uma vez, mesmo
  // sem novidade no Almoxarifado — usado quando o processamento ganhou um dado que
  // só existe reprocessando o arquivo (ex.: o item por dia, pra abrir o detalhe no
  // hover da tabela). Sobe o número aqui de novo só se isso se repetir no futuro.
  {id:'QRY0160', set:f=>{ IR.est160File = f; }, proc:()=>irProcessar160(), data:()=>IR.est390Meta && IR.est390Meta.fonte==='160' && IR.est390Meta.importadoEm, forcar:1},
  {id:'QRY410', set:f=>{ IR.net410File = f; }, proc:()=>irProcessar410(), data:()=>IR.net410Data && IR.net410Data.processedAt}
];
async function irAutoAlmox(manual){
  const A = window.LDM_ALMOX;
  if(!A || window.LDM_SOMENTE_LEITURA || IR.almoxRodando || IR.initErro) return;
  if(IR.est390Processing || IR.est160Processing || IR.net410Processing || IR.q14Processing) return;
  if(!manual && window.LDM_NUVEM && LDM_NUVEM.ocupado && LDM_NUVEM.ocupado()) return;
  IR.almoxRodando = true; if(manual) irRenderView();
  let feitos = 0;
  try{
    try{
      const h = await A.pastaSalva();
      if(h && await A.permissao(h, false)==='granted') await A.lerPasta(h);
    }catch(e){ /* sem pasta neste navegador: usa o que o Almoxarifado já tiver */ }
    const usados = await irGetConfig('transitorio-almox') || {};
    for(const b of IR_ALMOX){
      let a = null;
      try{
        const p = await A.pacote(b.id);
        a = p.arquivos.filter(x=>/\.xls[xm]?$/i.test(x.nome))[0];
      }catch(e){}
      if(!a) continue;
      const jaTem = Math.max(usados[b.id]||0, Date.parse(b.data()||'')||0);
      const precisaForcar = b.forcar && b.forcar > (usados[b.id+':forcar']||0);
      if(!(a.modificado > jaTem) && !precisaForcar) continue;
      b.set(new File([a.blob], a.nome, {lastModified:a.modificado}));
      const ok = await b.proc();
      /* grava mesmo se falhou: não tenta o mesmo arquivo de novo até chegar um mais novo */
      usados[b.id] = a.modificado;
      if(b.forcar) usados[b.id+':forcar'] = b.forcar;
      await irSetConfig('transitorio-almox', usados);
      if(ok) feitos++;
    }
    IR.almoxDatas = usados;
    if(feitos && window.LDM_NUVEM) LDM_NUVEM.marcar();
    if(manual && !feitos) irShowToast('Nada novo no Almoxarifado: as bases já estão em dia.');
  }catch(e){
    if(manual) irShowToast('Não deu para ler o Almoxarifado: '+e.message, true);
  }finally{
    IR.almoxRodando = false;
    if(manual || feitos) irRenderView();
  }
}

/* ============================================================
   SHELL
   ============================================================
   Uma tela só: não há aba pra trocar. O que existia de navegação no Inventário
   (ciclo ativo, filtro de mês, troca de aba) não faz sentido aqui — transitório
   não é do ciclo, é do estoque de agora. */
const IR_TELAS = {
  transitorios:['Gestão de Transitórios','Estoque parado fora do picking, por setor responsável.'],
  indicadores:['Indicadores','Setores ofensores, risco de perda e evolução do saldo parado.'],
  classes:['Classes do WMS','Marque quais classes são de coleta (fora dos transitórios) e a qual setor cada uma pertence.'],
  base:['Base de transitórios','Todos os transitórios, X1 e X2 em colunas — consulta, fora do report.'],
  /* Importação saiu do menu: as bases vêm sozinhas do Almoxarifado (irAutoAlmox). */
};
function irAtualizaTopo(){
  const el = document.getElementById('topAtualizacao');
  if(!el) return;
  // Selo padrão da Oficina (../vendor/ult-atualizacao.js): data em que o estoque (QRY0390/0160) foi carregado.
  const quando = IR.est390Meta && IR.est390Meta.importadoEm || '';
  if(window.LDM_ULT_ATUALIZACAO) LDM_ULT_ATUALIZACAO.set(el, quando);
  else el.textContent = '';
}
function irRenderView(){
  const raiz = document.getElementById('viewRoot');
  if(!raiz) return;
  irAtualizaTopo();
  if(IR.initErro){
    raiz.innerHTML = irEmptyState('Não consegui abrir o banco do navegador', IR.initErro, null, null);
    return;
  }
  raiz.innerHTML = IR.tela==='importacao' ? irRenderImportacao()
    : IR.tela==='base' ? irRenderBaseTransitorios()
    : IR.tela==='classes' ? irRenderClassesWms()
    : IR.tela==='indicadores' ? irRenderTransIndicadores()
    : irRenderTransitorios();
}
function irRenderImportacao(){
  return irRenderBasesAvulsas();
}
// Quatro telas: o report por setor, os indicadores, a base pra consultar
// transitório a transitório e a importação. O nome irSwitchTab é o mesmo do
// Inventário de propósito — é o que a tela de transitórios chama no estado vazio.
function irSwitchTab(tela){
  IR.tela = IR_TELAS[tela] ? tela : 'transitorios';
  document.querySelectorAll('.nav-item[data-tab]').forEach(b=>b.classList.toggle('active', b.dataset.tab===IR.tela));
  const [titulo, sub] = IR_TELAS[IR.tela];
  const t = document.getElementById('tabTitle'), s2 = document.getElementById('tabSubtitle');
  if(t) t.textContent = titulo;
  if(s2) s2.textContent = sub;
  irCloseSidebarMobile();
  irRenderView();
}
/* Se outra aba/janela deste sistema estiver com o banco aberto numa versão
   antiga, abrir aqui pode ficar preso pra sempre (o IndexedDB não cancela
   conexão alheia sozinho) — sem isto a tela ficava girando em "Carregando..."
   sem erro nenhum e sem explicação. Com o prazo estourado, troca pra uma
   mensagem com o que fazer. */
function irComPrazo(promessa, ms, msg){
  return Promise.race([
    promessa,
    new Promise((_, rej)=>setTimeout(()=>rej(new Error(msg)), ms))
  ]);
}
async function irInit(){
  const temaSalvo = localStorage.getItem('ir-theme');
  if(temaSalvo) document.documentElement.setAttribute('data-theme', temaSalvo);
  const temaApp = localStorage.getItem('ir-app-theme');
  if(temaApp && temaApp!=='padrao') document.documentElement.setAttribute('data-app-theme', temaApp);
  irUpdateThemeLabel();
  irApplyZoom(parseInt(localStorage.getItem('ir-zoom'), 10) || 100);
  const versao = document.getElementById('sidebarVersao');
  if(versao) versao.textContent = IR_APP_VERSION;
  try{
    IR.est390Meta = await irComPrazo(irGetEstoqueMeta(), 8000,
      'O banco do navegador não respondeu. Feche as outras abas ou janelas do Inventário/Transitórios abertas e atualize esta página.');
    IR.transSetores = await irSeedTransSetoresIfEmpty();
    IR.transNomes = await irGetConfig('transitorio-nomes') || {};
    IR.transClasses = await irGetConfig('transitorio-classes') || {};
    irTransCarregaQ14(await irGetConfig('transitorio-q14'));
    IR.transEmail = await irGetConfig('transitorio-email');
    IR.est390Ficha = await irGetConfig('estoque390-ficha');
    IR.transHistorico = await irGetTransHistoricoTodos();
    IR.net410Anos = await irGetAllNet410Anos();
    if(IR.net410Anos.length){
      IR.net410AnoSel = IR.net410Anos[0];
      IR.net410Data = await irGetNet410(IR.net410AnoSel);
    }
  }catch(e){
    console.error('Falha ao iniciar', e);
    IR.initErro = (e && (e.name && e.name!=='Error' ? e.name+': '+e.message : e.message)) || String(e);
  }
  /* Link direto para uma tela específica (ex.: usado pela TV LDM). */
  var irHashTela = null;
  try {
    var irH = decodeURIComponent(location.hash.slice(1));
    if(irH && IR_TELAS[irH]) irHashTela = irH;
  } catch(e){}
  if(irHashTela) irSwitchTab(irHashTela); else irRenderView();
  /* Só depois do login e da primeira sincronização com o servidor (senão
     importaria por cima de dados que ainda estão chegando). */
  let tent = 0;
  const espera = setInterval(()=>{
    const N = window.LDM_NUVEM;
    if(N && N.ocupado && N.ocupado() && ++tent < 60) return;
    clearInterval(espera);
    irAutoAlmox(false);
    setInterval(()=>irAutoAlmox(false), 15*60*1000);
  }, 5000);
}
