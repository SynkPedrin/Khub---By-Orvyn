/**
 * Origem do lead em uma palavra para a equipe ("Meta Ads", "Google Ads"…),
 * a partir de `contacts.atribuicao` (db/066: CTWA referral ou link rastreado)
 * e de `contacts.origem`. `null` quando não dá para saber (não inventa).
 */
const ROTULOS: Record<string, string> = {
  meta_ads: 'Meta Ads', facebook: 'Meta Ads', instagram_ads: 'Meta Ads', google_ads: 'Google Ads', tiktok_ads: 'TikTok Ads',
  organico: 'Orgânico', instagram: 'Instagram', site: 'Site', formulario: 'Formulário', indicacao: 'Indicação',
};

export function origemDoLead(atribuicao: unknown, origem?: string | null): { fonte: string; rotulo: string; campanha: string | null } | null {
  const a = atribuicao && typeof atribuicao === 'object' && !Array.isArray(atribuicao) ? (atribuicao as Record<string, unknown>) : {};
  const fonte = typeof a.fonte === 'string' && a.fonte.trim() ? a.fonte.trim().toLowerCase() : null;
  const campanha = typeof a.campanha === 'string' && a.campanha.trim() ? a.campanha.trim().slice(0, 120) : null;
  if (fonte) return { fonte, rotulo: ROTULOS[fonte] ?? fonte.replace(/_/g, ' '), campanha };
  const o = (origem ?? '').trim().toLowerCase();
  if (/meta|facebook|lead ads/.test(o)) return { fonte: 'meta_ads', rotulo: 'Meta Ads', campanha };
  if (/google/.test(o)) return { fonte: 'google_ads', rotulo: 'Google Ads', campanha };
  if (/formul/.test(o)) return { fonte: 'formulario', rotulo: 'Formulário', campanha };
  return null;
}
