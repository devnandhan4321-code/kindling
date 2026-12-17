const rawBase = (import.meta.env.VITE_API_URL || '').trim();

/** Empty base = same origin (Vite proxy in dev, reverse proxy in production). */
export const API_BASE = rawBase.replace(/\/+$/, '');

const ACCESS_KEY = 'kindling.access';
const REFRESH_KEY = 'kindling.refresh';
const DEFAULT_TIMEOUT = 15000;
const UPLOAD_TIMEOUT = 45000;

/** Error thrown for every failed request; `fields` maps serializer field names to messages. */
export class ApiError extends Error {
  constructor(message, { status = 0, fields = {} } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.fields = fields || {};
  }
}

/* -------------------------------------------------------------------------------------------
 * Token storage (localStorage with a safe fallback when storage is unavailable)
 * ----------------------------------------------------------------------------------------- */
function readStorage(key) {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key, value) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    /* Storage can be blocked in private modes; the session simply won't persist. */
  }
}

function removeStorage(key) {
  try {
    window.localStorage.removeItem(key);
  } catch {
    /* ignore */
  }
}

export const tokenStore = {
  getAccess: () => readStorage(ACCESS_KEY),
  getRefresh: () => readStorage(REFRESH_KEY),
  set({ access, refresh } = {}) {
    if (access) writeStorage(ACCESS_KEY, access);
    if (refresh) writeStorage(REFRESH_KEY, refresh);
  },
  clear() {
    removeStorage(ACCESS_KEY);
    removeStorage(REFRESH_KEY);
  },
};

/* -------------------------------------------------------------------------------------------
 * Auth-lost notifications: AuthProvider subscribes so an expired session lands on /login
 * ----------------------------------------------------------------------------------------- */
const authLostListeners = new Set();

export function onAuthLost(listener) {
  authLostListeners.add(listener);
  return () => authLostListeners.delete(listener);
}

function emitAuthLost() {
  authLostListeners.forEach((listener) => {
    try {
      listener();
    } catch {
      /* listener errors must never mask the original request failure */
    }
  });
}

/* -------------------------------------------------------------------------------------------
 * Error helpers
 * ----------------------------------------------------------------------------------------- */
function fallbackMessage(status) {
  if (status === 0) return 'The API is unreachable. Check your connection and try again.';
  if (status === 400 || status === 422) return 'Please check the highlighted fields and try again.';
  if (status === 401) return 'Please sign in again to continue.';
  if (status === 403) return 'You do not have access to that.';
  if (status === 404) return 'That item no longer exists.';
  if (status === 429) return 'You are going a little fast. Try again in a minute.';
  if (status >= 500) return 'Something went wrong on our side. Please try again.';
  return `The request failed (${status}). Please try again.`;
}

function extractError(data, status) {
  const fields = {};
  let detail = '';

  if (data && typeof data === 'object' && !Array.isArray(data)) {
    Object.entries(data).forEach(([key, value]) => {
      const text = Array.isArray(value) ? value.map(String).join(' ') : typeof value === 'string' ? value : '';
      if (key === 'detail') {
        detail = typeof value === 'string' ? value : detail;
      } else if (key === 'non_field_errors') {
        detail = detail || text;
      } else if (text) {
        fields[key] = text;
      }
    });
  } else if (typeof data === 'string' && data.trim() && data.length <= 200) {
    detail = data.trim();
  }

  const firstField = Object.values(fields)[0];
  // 429/5xx never show raw field text; other statuses prefer the most specific message available.
  const message =
    status === 429 || status >= 500 ? fallbackMessage(status) : detail || firstField || fallbackMessage(status);

  return new ApiError(message, { status, fields });
}

/* -------------------------------------------------------------------------------------------
 * Core transport
 * ----------------------------------------------------------------------------------------- */
async function rawRequest(path, options = {}) {
  const {
    method = 'GET',
    body,
    headers = {},
    timeout = DEFAULT_TIMEOUT,
    withAuth = true,
  } = options;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);

  try {
    const finalHeaders = { Accept: 'application/json', ...headers };
    let payload;

    if (body instanceof FormData) {
      payload = body;
    } else if (body !== undefined) {
      finalHeaders['Content-Type'] = 'application/json';
      payload = JSON.stringify(body);
    }

    if (withAuth) {
      const access = tokenStore.getAccess();
      if (access) finalHeaders.Authorization = `Bearer ${access}`;
    }

    const response = await fetch(`${API_BASE}${path}`, {
      method,
      headers: finalHeaders,
      body: payload,
      signal: controller.signal,
    });

    // 204 No Content and file responses must not crash JSON parsing.
    const text = await response.text();
    let data = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        // A proxy or debug page can return HTML; never leak raw markup to users.
        data = null;
      }
    }

    if (!response.ok) {
      throw extractError(data, response.status);
    }
    return data;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    if (error.name === 'AbortError') {
      throw new ApiError('The request timed out. Please try again.', { status: 0 });
    }
    throw new ApiError(fallbackMessage(0), { status: 0 });
  } finally {
    clearTimeout(timer);
  }
}

/* Single-flight refresh: concurrent 401s share one refresh request. */
let refreshPromise = null;

async function refreshAccessToken() {
  const refresh = tokenStore.getRefresh();
  if (!refresh) return null;

  if (!refreshPromise) {
    refreshPromise = (async () => {
      try {
        const response = await fetch(`${API_BASE}/api/auth/refresh/`, {
          method: 'POST',
          headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
          body: JSON.stringify({ refresh }),
        });
        if (!response.ok) return null;
        const data = await response.json();
        if (!data || !data.access) return null;
        tokenStore.set({ access: data.access, refresh: data.refresh || refresh });
        return data.access;
      } catch {
        return null;
      } finally {
        refreshPromise = null;
      }
    })();
  }
  return refreshPromise;
}

/**
 * Request wrapper: on a 401 from a protected endpoint it refreshes the access token once,
 * retries the original request, and only gives up (clearing the session) if that fails.
 */
/** Endpoints where a 401 means "bad credentials", never "try refreshing the token". */
const NO_REFRESH_PREFIXES = ['/api/auth/login/', '/api/auth/register/', '/api/auth/refresh/'];

async function request(path, options = {}) {
  const { withAuth = true, ...rest } = options;
  try {
    return await rawRequest(path, { ...rest, withAuth });
  } catch (error) {
    const canRefresh =
      error instanceof ApiError &&
      error.status === 401 &&
      withAuth &&
      !NO_REFRESH_PREFIXES.some((prefix) => path.startsWith(prefix));
    if (!canRefresh) throw error;

    const token = await refreshAccessToken();
    if (token) {
      return rawRequest(path, { ...rest, withAuth: true });
    }
    tokenStore.clear();
    emitAuthLost();
    throw new ApiError('Your session has expired. Please sign in again.', { status: 401 });
  }
}

function withQuery(path, params = {}) {
  const search = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '') search.set(key, value);
  });
  const query = search.toString();
  return query ? `${path}?${query}` : path;
}

/* -------------------------------------------------------------------------------------------
 * Auth
 * ----------------------------------------------------------------------------------------- */
export const authApi = {
  login: ({ identifier, password }) =>
    request('/api/auth/login/', { method: 'POST', body: { username: identifier, password }, withAuth: false }),
  register: (payload) => request('/api/auth/register/', { method: 'POST', body: payload, withAuth: false }),
  logout: (refresh) => request('/api/auth/logout/', { method: 'POST', body: { refresh } }),
  me: () => request('/api/auth/me/'),
  updateMe: (patch) => request('/api/auth/me/', { method: 'PATCH', body: patch }),
};

/* -------------------------------------------------------------------------------------------
 * Study: dashboard, subjects, sessions, tasks, search
 * ----------------------------------------------------------------------------------------- */
export const dashboardApi = {
  get: () => request('/api/dashboard/'),
};

export const subjectApi = {
  list: (params) => request(withQuery('/api/subjects/', params)),
  create: (payload) => request('/api/subjects/', { method: 'POST', body: payload }),
  update: (id, payload) => request(`/api/subjects/${id}/`, { method: 'PATCH', body: payload }),
  remove: (id) => request(`/api/subjects/${id}/`, { method: 'DELETE' }),
};

export const sessionApi = {
  list: (params) => request(withQuery('/api/sessions/', params)),
  create: (payload) => request('/api/sessions/', { method: 'POST', body: payload }),
  update: (id, payload) => request(`/api/sessions/${id}/`, { method: 'PATCH', body: payload }),
  remove: (id) => request(`/api/sessions/${id}/`, { method: 'DELETE' }),
};

export const taskApi = {
  list: (params) => request(withQuery('/api/tasks/', params)),
  create: (payload) => request('/api/tasks/', { method: 'POST', body: payload }),
  update: (id, payload) => request(`/api/tasks/${id}/`, { method: 'PATCH', body: payload }),
  remove: (id) => request(`/api/tasks/${id}/`, { method: 'DELETE' }),
};

export const searchApi = {
  query: (q) => request(withQuery('/api/search/', { q })),
};

/* -------------------------------------------------------------------------------------------
 * Library: notes, question papers, tags. `body` may be a plain object (JSON) or FormData.
 * ----------------------------------------------------------------------------------------- */
export const noteApi = {
  list: (params) => request(withQuery('/api/library/notes/', params)),
  create: (body) => request('/api/library/notes/', { method: 'POST', body, timeout: UPLOAD_TIMEOUT }),
  update: (id, body) =>
    request(`/api/library/notes/${id}/`, { method: 'PATCH', body, timeout: body instanceof FormData ? UPLOAD_TIMEOUT : DEFAULT_TIMEOUT }),
  remove: (id) => request(`/api/library/notes/${id}/`, { method: 'DELETE' }),
};

export const paperApi = {
  list: (params) => request(withQuery('/api/library/papers/', params)),
  create: (body) => request('/api/library/papers/', { method: 'POST', body, timeout: UPLOAD_TIMEOUT }),
  update: (id, body) =>
    request(`/api/library/papers/${id}/`, { method: 'PATCH', body, timeout: body instanceof FormData ? UPLOAD_TIMEOUT : DEFAULT_TIMEOUT }),
  remove: (id) => request(`/api/library/papers/${id}/`, { method: 'DELETE' }),
};

export const tagApi = {
  list: () => request('/api/library/tags/'),
};

/* -------------------------------------------------------------------------------------------
 * Coach: recommendations, provider status, persisted conversations
 * ----------------------------------------------------------------------------------------- */
export const coachApi = {
  status: () => request('/api/coach/status/'),
  recommendations: () => request('/api/coach/recommendations/'),
  conversations: () => request('/api/coach/conversations/'),
  createConversation: (title = '') =>
    request('/api/coach/conversations/', { method: 'POST', body: title ? { title } : {} }),
  conversation: (id) => request(`/api/coach/conversations/${id}/`),
  removeConversation: (id) => request(`/api/coach/conversations/${id}/`, { method: 'DELETE' }),
  sendMessage: (id, content) =>
    request(`/api/coach/conversations/${id}/messages/`, { method: 'POST', body: { content }, timeout: 45000 }),
};
