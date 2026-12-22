import type { AsyncApi } from '../src/app/engine.ts';
import type { HeroView, TaskView, Work } from '../src/contract/state.ts';

type Rest<F> = F extends (id: string, quest: string, ...rest: infer R) => infer T ? (id: string, ...rest: R) => T : never;
export interface Quests {
  /** Герой с последним открытым заданием. */
  view(id: string): Promise<HeroView & { quest: TaskView | undefined; works: Work[] }>;
  show(id: string, key: string): Promise<string>;
  lesson(id: string, key: string): Promise<string>;
  attack(id: string, key: string): Promise<string>;
  edit: Rest<AsyncApi['editQuest']>; start: Rest<AsyncApi['startQuest']>; copy: Rest<AsyncApi['copyQuest']>; check: Rest<AsyncApi['checkQuest']>; drop: Rest<AsyncApi['dropQuest']>; back: Rest<AsyncApi['bringBackQuest']>;
}

/** Большинству тестов хватает одного задания: помним номер последнего открытого у каждого героя. */
export function quests(api: AsyncApi): Quests {
  const last = new Map<string, string>();
  const keep = (id: string) => (quest: string): string => { last.set(id, quest); return quest; };
  const of = (id: string): string => last.get(id) ?? '';
  return {
    async view(id) {
      const h = (await api.state()).heroes.find((x) => x.id === id);
      const quest = h?.tasks.find((q) => q.id === of(id)) ?? h?.tasks[0];
      return (h && { ...h, quest, works: quest?.works ?? [] }) as Awaited<ReturnType<Quests['view']>>;
    },
    show: (id, key) => api.showQuest(id, key).then(keep(id)), lesson: (id, key) => api.showLesson(id, key).then(keep(id)), attack: (id, key) => api.showAttack(id, key).then(keep(id)),
    edit: (id, text) => api.editQuest(id, of(id), text), start: (id) => api.startQuest(id, of(id)), copy: (id) => api.copyQuest(id, of(id)),
    check: (id, ...rest) => api.checkQuest(id, of(id), ...rest), drop: (id) => api.dropQuest(id, of(id)), back: (id) => api.bringBackQuest(id, of(id)),
  };
}
