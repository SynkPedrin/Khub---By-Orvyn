import { menuInterativo, respostaDoMenu, normalizarTexto } from './menu-interativo';

describe('menu interativo do GHL', () => {
  it('#list| vira menu numerado com os títulos', () => {
    const m = menuInterativo('#list|Oi!|nEscolha:/VER OPÇÕES |OPÇÕES|Consulta*avaliação completa id1/Retorno id2');
    expect(m?.opcoes).toEqual(['Consulta', 'Retorno']);
    expect(m?.texto).toContain('1️⃣ Consulta');
  });
  it('texto comum não é menu', () => {
    expect(menuInterativo('Olá, tudo bem?')).toBeNull();
    expect(menuInterativo('#bt|sem opções|')).toBeNull();
  });
  it('resposta: número fora do menu e texto solto não escolhem nada', () => {
    expect(respostaDoMenu('7', ['A', 'B'])).toBeNull();
    expect(respostaDoMenu('quanto custa', ['Instagram'])).toBeNull();
    expect(respostaDoMenu('2)', ['A', 'B'])).toBe('B');
  });
  it('normaliza acento, caixa e espaços', () => {
    expect(normalizarTexto('  Já  SOU cliente ')).toBe('ja sou cliente');
  });
});
