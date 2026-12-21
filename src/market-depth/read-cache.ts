// Copyright (c) 2026 Kyrylo Savytskyi
// SPDX-License-Identifier: MIT

type Loader<T> = (signal: AbortSignal) => Promise<T>
type Subscriber<T> = {
  resolve: (value: T) => void
  reject: (reason: unknown) => void
}
type PendingRead<T> = {
  controller: AbortController
  subscribers: Set<Subscriber<T>>
  persistent: boolean
  promise: Promise<T>
}

/** Share a pending read and cancel it when its last subscriber disconnects. */
export function createReadCache<T>({ ttlMs = Infinity, maxEntries, shouldCache }: {
  ttlMs?: number; maxEntries: number; shouldCache?: (value: T) => boolean
}) {
  const pending = new Map<string, PendingRead<T>>()
  const cached = new Map<string, { expires: number; promise: Promise<T> }>()

  function start(key: string, load: Loader<T>): PendingRead<T> {
    const controller = new AbortController()
    const promise = Promise.resolve().then(() => {
      controller.signal.throwIfAborted()
      return load(controller.signal)
    })
    const entry: PendingRead<T> = { controller, promise, subscribers: new Set(), persistent: false }
    pending.set(key, entry)
    void promise.then(result => {
      if (pending.get(key) === entry) {
        pending.delete(key)
        if (ttlMs > 0 && (shouldCache?.(result) ?? true)) {
          cached.set(key, { expires: Date.now() + ttlMs, promise })
          if (cached.size > maxEntries) cached.delete(cached.keys().next().value!)
        }
      }
      for (const subscriber of entry.subscribers) subscriber.resolve(result)
    }, error => {
      if (pending.get(key) === entry) pending.delete(key)
      for (const subscriber of entry.subscribers) subscriber.reject(error)
    })
    return entry
  }

  function get(key: string, load: Loader<T>, signal?: AbortSignal): Promise<T> {
    if (signal?.aborted) return Promise.reject(signal.reason)
    const hit = cached.get(key)
    if (hit) cached.delete(key)
    if (hit && hit.expires > Date.now()) {
      cached.set(key, hit)
      return hit.promise
    }
    const entry = pending.get(key) ?? start(key, load)
    if (!signal) {
      entry.persistent = true
      return entry.promise
    }
    return new Promise<T>((resolve, reject) => {
      const cleanup = () => {
        signal.removeEventListener('abort', abort)
        entry.subscribers.delete(subscriber)
      }
      const subscriber = {
        resolve: (result: T) => {
          cleanup()
          resolve(result)
        },
        reject: (error: unknown) => {
          cleanup()
          reject(error)
        },
      }
      const abort = () => {
        subscriber.reject(signal.reason)
        if (entry.subscribers.size === 0 && !entry.persistent) {
          if (pending.get(key) === entry) pending.delete(key)
          entry.controller.abort(signal.reason)
        }
      }
      entry.subscribers.add(subscriber)
      signal.addEventListener('abort', abort, { once: true })
    })
  }

  return Object.assign(get, {
    clear() {
      // Existing subscribers still own their reads. Their results cannot repopulate the cache.
      pending.clear()
      cached.clear()
    },
    isPending: (key: string) => pending.has(key),
  })
}
