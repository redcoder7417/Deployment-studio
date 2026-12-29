const activeOperations = new Map();

/**
 * Normalizes and validates a caller-provided operation identifier.
 * @param {unknown} rawId
 * @returns {string|null}
 */
export function normalizeOperationId(rawId) {
  if (typeof rawId !== 'string') return null;
  const trimmed = rawId.trim();
  if (!trimmed || trimmed.length > 128) return null;
  if (!/^[a-zA-Z0-9._:-]+$/.test(trimmed)) return null;
  return trimmed;
}

/**
 * Registers an in-flight operation and returns its AbortController + release callback.
 * If the operation was already requested to cancel before registration or while active,
 * the returned signal will abort immediately upon cancel.
 *
 * @param {string|null} operationId
 * @param {{ label?: string, metadata?: Record<string, unknown> }} [meta]
 * @returns {{ operationId: string|null, signal: AbortSignal, cancel: (reason?: string) => boolean, release: () => void }}
 */
export function registerOperation(operationId, meta = {}) {
  const id = normalizeOperationId(operationId);
  const controller = new AbortController();

  if (!id) {
    return {
      operationId: null,
      signal: controller.signal,
      cancel: (reason = 'Operation terminated by user.') => {
        if (!controller.signal.aborted) {
          controller.abort(createCancelledError(reason));
        }
        return true;
      },
      release: () => {},
    };
  }

  let bucket = activeOperations.get(id);
  if (!bucket) {
    bucket = new Set();
    activeOperations.set(id, bucket);
  }

  const entry = {
    operationId: id,
    controller,
    label: meta.label || 'Background Operation',
    startedAt: new Date().toISOString(),
    cancelled: false,
    cancelReason: null,
    listeners: new Set(),
  };

  bucket.add(entry);

  return {
    operationId: id,
    signal: controller.signal,
    cancel: (reason = 'Operation terminated by user.') => cancelOperation(id, reason),
    release: () => {
      const currentBucket = activeOperations.get(id);
      if (currentBucket) {
        currentBucket.delete(entry);
        if (currentBucket.size === 0) {
          activeOperations.delete(id);
        }
      }
    },
    onCancel: (fn) => {
      if (typeof fn === 'function') {
        entry.listeners.add(fn);
      }
    },
  };
}

/**
 * Links an Express request/response lifecycle and optional X-Operation-Id header
 * to a cancellable AbortSignal stored on `req.operationSignal` and `req.operationId`.
 */
export function attachOperationSignal(req, res, next) {
  const headerId = req.get?.('x-operation-id') || req.headers?.['x-operation-id'];
  const op = registerOperation(typeof headerId === 'string' ? headerId : null, {
    label: `${req.method} ${req.originalUrl || req.url}`,
  });

  req.operationId = op.operationId;
  req.operationSignal = op.signal;

  const handleClose = () => {
    // Only abort on premature client disconnect (when response wasn't cleanly finished)
    if (!res.writableEnded && !op.signal.aborted) {
      op.cancel('Client connection closed before operation completed.');
    }
    op.release();
  };

  res.on('finish', () => {
    op.release();
  });
  res.on('close', handleClose);

  next();
}

/**
 * Cancels an active operation by its ID, aborting its AbortSignal and invoking any cleanup listeners.
 * @param {string} rawOperationId
 * @param {string} [reason]
 * @returns {boolean} True if an active operation was found and cancelled.
 */
export function cancelOperation(rawOperationId, reason = 'Process terminated by user.') {
  const id = normalizeOperationId(rawOperationId);
  if (!id) return false;

  const bucket = activeOperations.get(id);
  if (!bucket || bucket.size === 0) {
    return false;
  }

  for (const entry of bucket) {
    entry.cancelled = true;
    entry.cancelReason = reason;

    if (!entry.controller.signal.aborted) {
      entry.controller.abort(createCancelledError(reason));
    }

    for (const listener of entry.listeners) {
      try {
        listener(reason);
      } catch {
        // Ignore cleanup hook errors during forced cancellation
      }
    }
  }

  return true;
}

/**
 * Returns snapshot info of currently active operations (for diagnostics/status).
 */
export function listActiveOperations() {
  const list = [];
  for (const bucket of activeOperations.values()) {
    for (const entry of bucket) {
      list.push({
        operationId: entry.operationId,
        label: entry.label,
        startedAt: entry.startedAt,
        cancelled: entry.cancelled,
      });
    }
  }
  return list;
}

/**
 * Creates a standardized error representing user/client cancellation.
 * @param {string} [message]
 * @returns {Error}
 */
export function createCancelledError(message = 'Operation terminated by user.') {
  const err = new Error(message);
  err.name = 'AbortError';
  err.code = 'OPERATION_CANCELLED';
  err.statusCode = 499;
  err.isCancelled = true;
  return err;
}

/**
 * Checks whether an error was caused by operation cancellation / AbortSignal.
 * @param {unknown} error
 * @returns {boolean}
 */
export function isOperationCancelledError(error) {
  if (!error || typeof error !== 'object') return false;
  return (
    error.name === 'AbortError' ||
    error.name === 'CanceledError' ||
    error.code === 'ERR_CANCELED' ||
    error.code === 'OPERATION_CANCELLED' ||
    error.isCancelled === true
  );
}

/**
 * Throws an OPERATION_CANCELLED error immediately if the provided signal is already aborted.
 * @param {AbortSignal|null|undefined} signal
 * @param {string} [message]
 */
export function throwIfAborted(signal, message = 'Operation terminated by user.') {
  if (signal?.aborted) {
    const reason = signal.reason;
    if (reason instanceof Error) {
      throw reason;
    }
    throw createCancelledError(typeof reason === 'string' ? reason : message);
  }
}
