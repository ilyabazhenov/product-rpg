/** Начатые карточки новых продуктов, пока открыта программа: у каждого проекта своя. `now` — та, что на экране. */
export class Drafts<F> {
  now: F | null = null;
  private readonly kept = new Map<string, F>();
  /** Выбрали другой проект: карточку прежнего откладываем. */
  keep(key: string, form: F): void { this.kept.set(key, form); }
  /** Вернулись к проекту: его карточка, какой её оставили. */
  take(key: string): F | undefined { const f = this.kept.get(key); this.kept.delete(key); return f; }
}
