/* "Ult. Atualização dd/mm/aaaa hh:mm" — o mesmo selo em todos os apps da Oficina LDM.
   Mostra quando os DADOS do app foram atualizados pela última vez (importação, base do
   Almoxarifado, nuvem...). Cada app decide de onde vem a data e onde o selo fica.
   Uso:
     <script src="../vendor/ult-atualizacao.js"></script>
     LDM_ULT_ATUALIZACAO.html(quando)          → texto HTML do selo (para montar dentro de um template)
     LDM_ULT_ATUALIZACAO.set(elemento, quando) → escreve o selo dentro do elemento (some se não houver data)
   "quando" pode ser Date, número (ms) ou texto ISO / "dd/mm/aaaa hh:mm". */
(function(){
  'use strict';
  if(window.LDM_ULT_ATUALIZACAO) return;
  function css(){
    if(document.getElementById('ldm-ult-atualiz-css')) return;
    var s = document.createElement('style');
    s.id = 'ldm-ult-atualiz-css';
    s.textContent = '.ldm-ult-atualiz{display:inline-flex;align-items:center;gap:5px;font:500 12px Inter,system-ui,sans-serif;color:inherit;opacity:.85;white-space:nowrap}'
      + '.ldm-ult-atualiz b{font-weight:700;opacity:1}';
    (document.head || document.documentElement).appendChild(s);
  }
  function data(q){
    if(q === null || q === undefined || q === '') return null;
    if(q instanceof Date) return isNaN(q.getTime()) ? null : q;
    if(typeof q === 'number') return new Date(q);
    var t = String(q).trim();
    var m = /^(\d{2})\/(\d{2})\/(\d{4})(?:[ T](\d{2}):(\d{2}))?/.exec(t);
    if(m) return new Date(+m[3], +m[2]-1, +m[1], +(m[4]||0), +(m[5]||0));
    var d = new Date(t);
    return isNaN(d.getTime()) ? null : d;
  }
  function fmt(d){
    var p = function(n){ return String(n).padStart(2,'0'); };
    return p(d.getDate())+'/'+p(d.getMonth()+1)+'/'+d.getFullYear()+' '+p(d.getHours())+':'+p(d.getMinutes());
  }
  function html(q){
    var d = data(q); if(!d) return '';
    css();
    return '<span class="ldm-ult-atualiz">Ult. Atualização <b>'+fmt(d)+'</b></span>';
  }
  function set(el, q){
    if(typeof el === 'string') el = document.querySelector(el);
    if(!el) return;
    var h = html(q);
    el.innerHTML = h;
    el.hidden = !h;
  }
  window.LDM_ULT_ATUALIZACAO = { html: html, set: set, formatar: function(q){ var d = data(q); return d ? fmt(d) : ''; } };
})();
