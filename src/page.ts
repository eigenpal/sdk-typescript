/**
 * Lists answer one page, `{ items, nextCursor }`, whether the route pages by
 * cursor or answers everything at once. Awaiting a list gives the page; iterating
 * it with `for await` walks every item of every page (the CLI's `--all`).
 */

export interface PageShape {
  /** The key of the route's answer that holds the array. */
  key: string;
  paging: 'cursor' | 'none';
}

export interface Page<T, R = unknown> {
  items: T[];
  /** Pass as `cursor` for the next page; null on the last one. */
  nextCursor: string | null;
  /** The route's whole answer. */
  raw: R;
}

type Fetch<R> = (cursor: string | undefined) => Promise<R>;

export function toPage<T, R>(shape: PageShape, body: R): Page<T, R> {
  const record = (body ?? {}) as Record<string, unknown>;
  const items = (record[shape.key] as T[] | undefined) ?? [];
  const nextCursor =
    shape.paging === 'cursor' ? ((record.nextCursor as string | null | undefined) ?? null) : null;
  return { items, nextCursor, raw: body };
}

export class PagePromise<T, R = unknown> implements PromiseLike<Page<T, R>>, AsyncIterable<T> {
  private first?: Promise<Page<T, R>>;

  constructor(
    private readonly shape: PageShape,
    private readonly cursor: string | undefined,
    private readonly fetchPage: Fetch<R>
  ) {}

  private load(cursor: string | undefined): Promise<Page<T, R>> {
    return this.fetchPage(cursor).then((body) => toPage<T, R>(this.shape, body));
  }

  then<A = Page<T, R>, B = never>(
    onfulfilled?: ((value: Page<T, R>) => A | PromiseLike<A>) | null,
    onrejected?: ((reason: unknown) => B | PromiseLike<B>) | null
  ): Promise<A | B> {
    this.first ??= this.load(this.cursor);
    return this.first.then(onfulfilled, onrejected);
  }

  async *[Symbol.asyncIterator](): AsyncIterator<T> {
    let page: Page<T, R> = await this.then((p) => p);
    for (;;) {
      yield* page.items;
      if (!page.nextCursor) return;
      page = await this.load(page.nextCursor);
    }
  }
}
