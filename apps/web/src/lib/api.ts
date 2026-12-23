import { notifyAuthExpired } from '@/lib/auth';

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000/api';
const ASSET_URL = API_URL.replace(/\/api\/?$/, '');

export type ApiErrorResponse = {
  code: string;
  message: string;
};

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export function isAuthFailure(error: unknown) {
  return (
    error instanceof ApiError && (error.status === 401 || error.status === 403)
  );
}

type RequestOptions = {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  token?: string | null;
  refreshOnUnauthorized?: boolean;
};

let refreshPromise: Promise<boolean> | null = null;

function canRefreshForPath(path: string) {
  return path === '/auth/me' || !path.startsWith('/auth/');
}

async function refreshAccessToken() {
  try {
    const response = await fetch(`${API_URL}/auth/refresh`, {
      method: 'POST',
      credentials: 'include',
      // 페이지 이동·새로고침 중에도 Set-Cookie 응답까지 완료되게 유지한다.
      keepalive: true,
    });

    if (response.status === 401) {
      notifyAuthExpired();
    }

    return response.ok;
  } catch {
    return false;
  }
}

async function ensureFreshAccessToken() {
  if (!refreshPromise) {
    refreshPromise = refreshAccessToken().finally(() => {
      refreshPromise = null;
    });
  }

  return refreshPromise;
}

async function recoverFromUnauthorized(makeRequest: () => Promise<Response>) {
  const refreshAndRetry = async () => {
    const responseAfterWaiting = await makeRequest();

    if (responseAfterWaiting.status !== 401) {
      return responseAfterWaiting;
    }

    if (await ensureFreshAccessToken()) {
      return makeRequest();
    }

    return responseAfterWaiting;
  };

  if ('locks' in navigator) {
    return navigator.locks.request(
      'yakuku-auth-refresh',
      { mode: 'exclusive' },
      refreshAndRetry,
    );
  }

  if (await ensureFreshAccessToken()) {
    return makeRequest();
  }

  return null;
}

export async function fetchWithAuthRetry(
  path: string,
  init: RequestInit,
  options: { refreshOnUnauthorized?: boolean } = {},
) {
  const makeRequest = () =>
    fetch(`${API_URL}${path}`, {
      ...init,
      credentials: 'include',
    });
  let response = await makeRequest();
  const shouldRefresh =
    response.status === 401 &&
    options.refreshOnUnauthorized !== false &&
    canRefreshForPath(path) &&
    typeof window !== 'undefined';

  if (shouldRefresh) {
    const recoveredResponse = await recoverFromUnauthorized(makeRequest);

    if (recoveredResponse) {
      response = recoveredResponse;
    }
  }

  return response;
}

export async function request<T>(path: string, options: RequestOptions = {}) {
  const headers = new Headers();

  headers.set('Content-Type', 'application/json');

  const response = await fetchWithAuthRetry(
    path,
    {
      method: options.method ?? 'GET',
      headers,
      body: options.body ? JSON.stringify(options.body) : undefined,
    },
    {
      refreshOnUnauthorized: options.refreshOnUnauthorized,
    },
  );

  if (!response.ok) {
    const error = (await response.json().catch(() => ({
      code: 'UNKNOWN_ERROR',
      message: '요청 처리 중 오류가 발생했습니다.',
    }))) as ApiErrorResponse;

    throw new ApiError(response.status, error.code, error.message);
  }

  if (response.status === 204) {
    return undefined as T;
  }

  const text = await response.text();

  if (!text) {
    return undefined as T;
  }

  return JSON.parse(text) as T;
}

export function getAssetUrl(path: string | null) {
  if (!path) {
    return '';
  }

  const trimmedPath = path.trim();

  if (!trimmedPath) {
    return '';
  }

  try {
    const url = new URL(trimmedPath);

    if (url.pathname.startsWith('/uploads/')) {
      return `${ASSET_URL}${url.pathname}`;
    }

    return trimmedPath;
  } catch {
    const uploadsPathIndex = trimmedPath.indexOf('/uploads/');

    if (uploadsPathIndex >= 0) {
      return `${ASSET_URL}${trimmedPath.slice(uploadsPathIndex)}`;
    }

    const normalizedPath = trimmedPath.startsWith('/')
      ? trimmedPath
      : `/${trimmedPath}`;

    return `${ASSET_URL}${normalizedPath}`;
  }
}
