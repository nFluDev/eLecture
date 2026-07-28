import type { AuthTokensResponse } from '@akademiq/shared';

// Access token lives ONLY in memory (project.md §20 — never localStorage).
let accessToken: string | null = null;

// Active university context — sent as X-University-Id on every request.
// F5 sonrası provider effect'leri koşmadan atılan ilk istekler başlıksız
// kalmasın diye son seçim localStorage'dan tohumlanır (id gizli veri değildir).
let activeUniversityId: string | null = (() => {
  try {
    return localStorage.getItem('akademiq-active-university');
  } catch {
    return null;
  }
})();

export function setActiveUniversityId(id: string | null): void {
  activeUniversityId = id;
}

export function getActiveUniversityId(): string | null {
  return activeUniversityId;
}

export function setAccessToken(token: string | null): void {
  accessToken = token;
}

export function getAccessToken(): string | null {
  return accessToken;
}

export class ApiRequestError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

interface RequestOptions {
  method?: string;
  body?: unknown;
  universityId?: string;
  skipRefresh?: boolean;
}

async function rawRequest(path: string, options: RequestOptions): Promise<Response> {
  const headers: Record<string, string> = {};
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  const uniId = options.universityId ?? activeUniversityId;
  if (uniId) headers['x-university-id'] = uniId;

  let body: BodyInit | undefined;
  if (options.body instanceof FormData) {
    body = options.body; // browser sets multipart boundary
  } else if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(options.body);
  }
  return fetch(`/api${path}`, {
    method: options.method ?? 'GET',
    headers,
    credentials: 'include',
    body,
  });
}

/** Tries a silent refresh; returns true when a new access token was obtained. */
export async function tryRefresh(): Promise<boolean> {
  try {
    const res = await fetch('/api/auth/refresh', {
      method: 'POST',
      credentials: 'include',
    });
    if (!res.ok) return false;
    const data = (await res.json()) as AuthTokensResponse;
    accessToken = data.accessToken;
    return true;
  } catch {
    return false;
  }
}

export async function api<T>(path: string, options: RequestOptions = {}): Promise<T> {
  let res = await rawRequest(path, options);

  // Expired access token → one silent refresh attempt, then retry.
  if (res.status === 401 && !options.skipRefresh && !path.startsWith('/auth/')) {
    if (await tryRefresh()) {
      res = await rawRequest(path, options);
    }
  }

  if (!res.ok) {
    let message = 'Beklenmeyen bir hata oluştu.';
    try {
      const data = (await res.json()) as { message?: string | string[] };
      if (Array.isArray(data.message)) message = data.message[0];
      else if (data.message) message = data.message;
    } catch {
      /* body is not JSON */
    }
    throw new ApiRequestError(res.status, message);
  }

  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}
