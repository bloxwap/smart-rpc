/**
 * String-keyed map in recency order with constant-time promotion and eviction.
 *
 * A plain `Map` keeps insertion order too, but finding its oldest key means iterating from the start past every
 * slot a deletion left behind, so evicting one entry per insert costs time proportional to the map's size.
 * @module
 */

interface Node<V> {
  readonly key: string;
  value: V;
  older: Node<V> | undefined;
  newer: Node<V> | undefined;
}

export class LruMap<V> {
  readonly #nodes = new Map<string, Node<V>>();
  #oldest: Node<V> | undefined;
  #newest: Node<V> | undefined;

  get size(): number {
    return this.#nodes.size;
  }

  /** The value for `key`, without changing its recency. */
  peek(key: string): V | undefined {
    return this.#nodes.get(key)?.value;
  }

  /** The value for `key`, which becomes the newest. */
  use(key: string): V | undefined {
    const node = this.#nodes.get(key);
    if (node === undefined) return undefined;
    this.#promote(node);
    return node.value;
  }

  /** Store `value` as the newest entry. */
  set(key: string, value: V): void {
    const existing = this.#nodes.get(key);
    if (existing !== undefined) {
      existing.value = value;
      this.#promote(existing);
      return;
    }
    const node: Node<V> = { key, value, older: undefined, newer: undefined };
    this.#nodes.set(key, node);
    this.#append(node);
  }

  delete(key: string): void {
    const node = this.#nodes.get(key);
    if (node === undefined) return;
    this.#nodes.delete(key);
    this.#unlink(node);
  }

  /** Remove the least recently used entry and return its value. Undefined when empty. */
  evict(): V | undefined {
    const node = this.#oldest;
    if (node === undefined) return undefined;
    this.#nodes.delete(node.key);
    this.#unlink(node);
    return node.value;
  }

  clear(): void {
    this.#nodes.clear();
    this.#oldest = undefined;
    this.#newest = undefined;
  }

  /** Iterate `[key, value]` pairs without changing recency order. */
  *entries(): IterableIterator<[string, V]> {
    for (const [key, node] of this.#nodes) {
      yield [key, node.value];
    }
  }

  #promote(node: Node<V>): void {
    if (node === this.#newest) return;
    this.#unlink(node);
    this.#append(node);
  }

  #append(node: Node<V>): void {
    const newest = this.#newest;
    node.older = newest;
    if (newest === undefined) this.#oldest = node;
    else newest.newer = node;
    this.#newest = node;
  }

  #unlink(node: Node<V>): void {
    if (node.older === undefined) this.#oldest = node.newer;
    else node.older.newer = node.newer;
    if (node.newer === undefined) this.#newest = node.older;
    else node.newer.older = node.older;
    node.older = undefined;
    node.newer = undefined;
  }
}
