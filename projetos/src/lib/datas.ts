/* Selo "Ult. Atualização dd/mm/aaaa hh:mm" (mesmo texto dos outros apps
   da Central): quando os dados do modulo mudaram pela ultima vez. */
export function textoUltAtualizacao(timestamp: string | null | undefined): string {
  if (!timestamp) return '';
  const d = new Date(timestamp);
  if (Number.isNaN(d.getTime())) return '';
  const p = (n: number) => String(n).padStart(2, '0');
  return `Ult. Atualização ${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/* O mais recente de varios timestamptz (texto ISO), ou null. */
export function maisRecente(...datas: (string | null | undefined)[]): string | null {
  let melhor: string | null = null;
  let melhorMs = -Infinity;
  for (const x of datas) {
    if (!x) continue;
    const ms = new Date(x).getTime();
    if (!Number.isNaN(ms) && ms > melhorMs) { melhorMs = ms; melhor = x; }
  }
  return melhor;
}
