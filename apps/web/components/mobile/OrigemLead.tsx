import { cx } from '../ui';

const COR: Record<string, string> = {
  meta_ads: 'bg-blue-500/15 text-blue-600 dark:text-blue-300',
  google_ads: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
  tiktok_ads: 'bg-pink-500/15 text-pink-600 dark:text-pink-300',
};

/** Etiqueta da origem do lead ("Meta Ads", "Google Ads"…), com a campanha no título. */
export function CorOrigem({ lead, grande = false }: { lead: { fonte: string; rotulo: string; campanha: string | null }; grande?: boolean }) {
  return (
    <span title={lead.campanha ?? undefined} className={cx('shrink-0 rounded-md font-bold', grande ? 'px-2 py-0.5 text-[12px]' : 'px-1.5 text-[10px]', COR[lead.fonte] ?? 'bg-surface3 text-muted')}>
      {lead.rotulo}{grande && lead.campanha ? ` · ${lead.campanha}` : ''}
    </span>
  );
}
