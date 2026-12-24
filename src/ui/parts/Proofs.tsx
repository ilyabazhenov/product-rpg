import { useState, type ReactNode } from 'react';
import type { FilePreview, HeroView } from '../../contract/state.ts';
import { placeName } from '../../core/files.ts';
import type { Evidence } from '../../core/types.ts';
import { useApp } from '../app.ts';
import { Button } from '../kit/Button.tsx';
import { Icon } from '../kit/Icon.tsx';
import { aligned, type RankTag } from '../proofs.ts';
import { T } from '../texts.ts';

const S = T.stat;

/** Доказательства ответа: место, цитата и сам файл по нажатию. */
export function Proofs({ hero, list, own, flaws }: { hero: HeroView; list: (Evidence & { rank?: RankTag | null; under?: string[]; /** Кнопка рядом с местом и то, что решили о нём. */ act?: ReactNode; foot?: ReactNode })[]; own: boolean; /** Исключения: сперва что не так, потом где. */ flaws?: boolean }) {
  const { ask } = useApp();
  const [file, setFile] = useState<(FilePreview & { at: number }) | null>(null);
  const show = async (e: Evidence, at: number): Promise<void> => {
    if (file?.at === at) { setFile(null); return; }
    const r = await ask('preview', hero.id, e.file!, e.line ?? 1);
    if (r) setFile({ ...r.value, at });
  };
  if (list.length === 0) return <p className="pr-muted">{S.noEvidence}</p>;
  return (
    <ul className="pr-proofs">
      {list.map((e, i) => (
        <li key={i}>
          {flaws && <p>{e.rank && <><em className={`pr-tag ${e.rank.bad ? 'is-bad' : ''}`}>{e.rank.word}</em> </>}{e.note}</p>}
          {e.under?.map((x) => <p key={x} className="pr-muted">{x}</p>)}
          {e.file && <p className="pr-proof-at"><code>{placeName({ ...e, file: e.file })}</code><span>{!e.file.includes('productrpg-facts') && <Button variant="ghost" size="sm" onClick={() => void show(e, i)} aria-expanded={file?.at === i}>{file?.at === i ? S.hide : S.showFile}</Button>}{e.act}</span></p>}
          {e.commit && <p><Icon name="branch" size={14} /> <code>{e.commit.slice(0, 10)}</code></p>}
          {e.url && <p className="pr-proof-at"><code>{e.url}</code>{e.url.startsWith('https://') && <Button variant="ghost" size="sm" icon="external" onClick={() => void window.prpg.openWeb(e.url!)}>{S.site}</Button>}</p>}
          {e.quote && file?.at !== i && <pre>{aligned(e.quote)}</pre>}
          {e.command && <p><code>{e.command}</code></p>}
          {e.output && <pre>{e.output}</pre>}
          {e.where && <p>{S.searched}: {e.where.join(', ')}</p>}
          {file?.at === i && (
            <div className="pr-code">
              <pre>{file.lines.map((l, n) => <span key={n} className={file.from + n === file.line ? 'is-hit' : ''}><i>{file.from + n}</i>{l || ' '}{'\n'}</span>)}</pre>
              {file.path && <Button variant="ghost" size="sm" icon="folder" onClick={() => void window.prpg.reveal(file.path!)}>{S.reveal}</Button>}
            </div>
          )}
          {!flaws && (e.status !== 'verified' || e.date || e.note) && <small>{[e.date, e.status === 'claimed' ? (own ? T.judge.owner : S.claimed) : e.status === 'failed' ? S.failedEvidence : null, e.note].filter(Boolean).join(', ')}</small>}
          {e.foot}
        </li>
      ))}
    </ul>
  );
}
