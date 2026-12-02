import { useRef } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { s2Api, type S2Kind, type S2LageState } from '../../api/s2';
import { useToastStore } from '../../components/ui/Toast';

/** Polling interval: changes of the colleagues show up after a few seconds. */
export const POLL_MS = 5000;

export function useLage(id: number) {
  return useQuery({
    queryKey: ['s2-lage', id],
    queryFn: () => s2Api.getLage(id).then((r) => r.data.data),
    enabled: Number.isInteger(id) && id > 0,
    refetchInterval: POLL_MS,
  });
}

/**
 * Mutation that reloads the Lage afterwards. A 409 (somebody else changed the row meanwhile)
 * reloads, so the user sees the current state before retrying. The server's message is shown by
 * the global MutationCache handler (main.tsx), not here again.
 */
export function useS2Mutation<V>(lageId: number, fn: (v: V) => Promise<unknown>, erfolg?: string) {
  const qc = useQueryClient();
  const addToast = useToastStore((s) => s.addToast);
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      if (erfolg) addToast(erfolg, 'success');
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ['s2-lage', lageId] }),
  });
}

/**
 * Create/update/delete for Abschnitte, Kräfte, Kartenobjekte, Meldungen.
 *
 * Several quick changes to the same row (status, then EA; text field blur, then checkbox) must
 * not collide with each other: the item in the cache still carries the old version until the
 * next poll. So changes per row run one after another, each with the version the previous save
 * returned, and the saved row replaces the cached one at once.
 */
export function useItemMutations<T extends { id: number; version: number }>(lageId: number, kind: S2Kind) {
  const qc = useQueryClient();
  const versions = useRef(new Map<number, number>());
  const queue = useRef(new Map<number, Promise<unknown>>());

  const version = (item: T) => Math.max(item.version, versions.current.get(item.id) ?? 0);
  const inReihe = <R,>(id: number, run: () => Promise<R>): Promise<R> => {
    const next = (queue.current.get(id) ?? Promise.resolve()).catch(() => undefined).then(run);
    queue.current.set(id, next);
    return next;
  };
  const merke = (saved: T) => {
    versions.current.set(saved.id, saved.version);
    qc.setQueryData<S2LageState>(['s2-lage', lageId], (old) => old && {
      ...old,
      // S2Kind is also the name of the list in the Lage state
      [kind]: (old[kind] as unknown as T[]).map((x) => (x.id === saved.id ? { ...x, ...saved } : x)),
    });
  };

  const create = useS2Mutation(lageId, (data: Partial<T>) => s2Api.createItem<T>(lageId, kind, data));
  const update = useS2Mutation(lageId, ({ item, changes }: { item: T; changes: Partial<T> }) =>
    inReihe(item.id, async () => {
      const res = await s2Api.updateItem<T>(kind, item.id, { ...changes, version: version(item) });
      merke(res.data.data);
      return res;
    }));
  const remove = useS2Mutation(lageId, (item: T) =>
    inReihe(item.id, () => s2Api.deleteItem(kind, item.id, version(item))));
  return { create, update, remove };
}
