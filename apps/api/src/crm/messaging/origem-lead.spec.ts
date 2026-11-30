import { origemDoLead } from './origem-lead';

describe('origem do lead (etiqueta para a equipe)', () => {
  it('atribuição (CTWA ou link rastreado) manda: Meta, Google, com campanha', () => {
    expect(origemDoLead({ fonte: 'meta_ads', campanha: 'Black November' })).toEqual({ fonte: 'meta_ads', rotulo: 'Meta Ads', campanha: 'Black November' });
    expect(origemDoLead({ fonte: 'google_ads' })?.rotulo).toBe('Google Ads');
  });
  it('sem atribuição, usa a origem do contato; sem nada, não inventa', () => {
    expect(origemDoLead({}, 'Meta Lead Ads')?.rotulo).toBe('Meta Ads');
    expect(origemDoLead(null, 'Formulário do site')?.rotulo).toBe('Formulário');
    expect(origemDoLead({}, 'WhatsApp')).toBeNull();
  });
});
