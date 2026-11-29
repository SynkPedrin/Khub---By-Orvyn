/**
 * MENU INTERATIVO (botões/lista do GHL) → texto numerado
 * ======================================================
 * Fluxos importados do GHL guardam o balão de botões no próprio texto:
 *   #bt|Olá…|Como chegou até a gente?|Escolha…👇|Instagram*id1/Google ou Site*id2/Já sou cliente*id3
 *   #list|<texto>/VER OPÇÕES |OPÇÕES|Título*descrição id1/…
 * O WhatsApp por QR (OpenWA/Stevo) não tem botão: sem conversão o lead recebia
 * esse payload cru. Aqui ele vira um menu numerado, e as opções ficam no
 * contexto do run para a condição seguinte entender "1", "2", "opção 3".
 */

export interface MenuInterativo {
  texto: string;
  opcoes: string[];
}

const NUMEROS = ['1️⃣', '2️⃣', '3️⃣', '4️⃣', '5️⃣', '6️⃣', '7️⃣', '8️⃣', '9️⃣', '🔟'];

/** Sem acento, minúsculo, espaços simples: comparação de digitação. */
export function normalizarTexto(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

function montar(linhas: string[], opcoes: string[]): MenuInterativo {
  const texto = [
    linhas.join('\n'),
    '',
    opcoes.map((o, i) => `${NUMEROS[i] ?? `${i + 1}.`} ${o}`).join('\n'),
    '',
    '_Responda com o número da opção._',
  ].join('\n');
  return { texto, opcoes };
}

const limparOpcao = (o: string) => o.replace(/\s*\*?\s*id\d+\s*$/i, '').trim();

/** `null` quando o texto não é um menu do GHL (envia como está). */
export function menuInterativo(corpo: string): MenuInterativo | null {
  if (corpo.startsWith('#bt|')) {
    const partes = corpo.slice(4).split('|').map((s) => s.trim());
    const ultimo = partes.pop() ?? '';
    const opcoes = ultimo.split('/').map(limparOpcao).filter(Boolean);
    const linhas = partes.flatMap((p) => p.split(/\|n/)).map((s) => s.trim()).filter(Boolean);
    if (!opcoes.length) return null;
    return montar(linhas, opcoes.slice(0, 10));
  }
  if (corpo.startsWith('#list|')) {
    const [textoBruto, opcoesBruto] = corpo.slice(6).split(/\/VER OPÇÕES\s*\|OPÇÕES\|?/);
    const linhas = textoBruto.split(/\|n|\|/).map((s) => s.trim()).filter(Boolean);
    const opcoes = (opcoesBruto ?? '')
      .split('/')
      .map((o) => limparOpcao(o).split('*')[0].trim())
      .filter(Boolean);
    if (!opcoes.length) return null;
    return montar(linhas, opcoes.slice(0, 10));
  }
  return null;
}

/**
 * Qual opção do menu a resposta escolheu: número ("1", "1.", "opção 2", "1️⃣")
 * ou o nome da opção (sem acento/maiúscula). `null` se não dá para saber.
 */
export function respostaDoMenu(resposta: string, opcoes: string[]): string | null {
  if (!resposta || !opcoes.length) return null;
  const emoji = NUMEROS.findIndex((n) => resposta.includes(n));
  if (emoji >= 0 && emoji < opcoes.length) return opcoes[emoji];
  const r = normalizarTexto(resposta);
  const num = r.match(/^(?:opcao\s*|op\s*|n[ºo°]?\s*)?(\d{1,2})\s*[).-]?$/);
  if (num) {
    const i = Number(num[1]) - 1;
    return i >= 0 && i < opcoes.length ? opcoes[i] : null;
  }
  const porNome = opcoes.find((o) => r === normalizarTexto(o)) ?? opcoes.find((o) => r.includes(normalizarTexto(o)));
  return porNome ?? null;
}
