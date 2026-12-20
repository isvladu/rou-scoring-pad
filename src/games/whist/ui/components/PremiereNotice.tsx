import { useTranslation } from 'react-i18next';
import type { WhistGame } from '../../domain/types';
import { hitsToPremiere, premiereEarners } from '../../domain/scoring';

interface Props {
  game: WhistGame;
  /** Also announce players who earned the bonus in the last saved round. */
  showEarned?: boolean;
}

/** Tells the table who just earned the premiere bonus and who is close to it. */
export default function PremiereNotice({ game, showEarned = false }: Props) {
  const { t } = useTranslation('whist');
  const away = hitsToPremiere(game);
  const earned = showEarned ? premiereEarners(game, game.rounds.length - 1) : [];
  const close = game.players
    .filter((p) => away[p.id] !== undefined)
    .sort((a, b) => away[a.id] - away[b.id]);

  if (earned.length === 0 && close.length === 0) return null;
  const bonus = game.scoring.premiereBonus;

  return (
    <ul
      role="status"
      className="space-y-1 rounded-md border border-brand-500/40 bg-brand-500/10 px-3 py-2 text-sm text-slate-200"
    >
      {game.players
        .filter((p) => earned.includes(p.id))
        .map((p) => (
          <li key={`earned-${p.id}`} className="font-medium text-emerald-400">
            ★ {t('premiere.earned', { name: p.name, bonus })}
          </li>
        ))}
      {close.map((p) => (
        <li key={`close-${p.id}`}>
          {t('premiere.away', { name: p.name, bonus, count: away[p.id] })}
        </li>
      ))}
    </ul>
  );
}
