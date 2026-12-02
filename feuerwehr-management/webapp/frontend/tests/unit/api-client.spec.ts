import { test, expect } from '@playwright/test';
import axios, { AxiosError, AxiosHeaders, type InternalAxiosRequestConfig } from 'axios';
import client, {
  restoreSession,
  logoutEverywhere,
  setSessionEndedHandler,
} from '../../src/api/client';
import { useAuthStore } from '../../src/store/auth.store';
import type { User } from '../../src/types';

const USER_A: User = {
  id: 1,
  username: 'alice',
  email: null,
  name: 'Alice',
  isAdmin: true,
  isActive: true,
  groupId: 1,
  permissions: {},
};

const USER_B: User = {
  ...USER_A,
  id: 2,
  username: 'bob',
  name: 'Bob',
};

function makeAxiosError(status: number, config: InternalAxiosRequestConfig): AxiosError {
  return new AxiosError(
    `Request failed with status code ${status}`,
    AxiosError.ERR_BAD_REQUEST,
    config,
    null,
    {
      status,
      statusText: String(status),
      headers: {},
      config,
      data: { error: `HTTP ${status}` },
    },
  );
}

test.describe('Frontend API Client (Auth-Interceptor, Token-Refresh & Session-Recovery)', () => {
  const originalClientAdapter = client.defaults.adapter;
  const originalAxiosPost = axios.post;

  test.beforeEach(() => {
    useAuthStore.setState({
      user: null,
      accessToken: null,
      status: 'unknown',
      isAuthenticated: false,
      isLoading: false,
    });
    setSessionEndedHandler(() => {});
  });

  test.afterEach(() => {
    client.defaults.adapter = originalClientAdapter;
    axios.post = originalAxiosPost;
    setSessionEndedHandler(() => {});
  });

  test('Request-Interceptor hängt Bearer-Token aus dem Store an', async () => {
    useAuthStore.getState().setAuth(USER_A, 'secret-token');
    let capturedAuth: string | undefined;

    client.defaults.adapter = async (config) => {
      capturedAuth = String(config.headers?.Authorization ?? '');
      return { data: { ok: true }, status: 200, statusText: 'OK', headers: {}, config };
    };

    const res = await client.get('/dashboard/stats');
    expect(res.status).toBe(200);
    expect(capturedAuth).toBe('Bearer secret-token');
  });

  test('401 auf geschütztem Endpunkt erneuert Token einmalig (Single-Flight) und wiederholt parallele Requests', async () => {
    useAuthStore.getState().setAuth(USER_A, 'expired-token');
    let refreshCalls = 0;

    axios.post = (async (url: string) => {
      if (url === '/api/auth/refresh') {
        refreshCalls++;
        await new Promise((r) => setTimeout(r, 20));
        return { data: { data: { accessToken: 'fresh-token', user: USER_A } }, status: 200 };
      }
      throw new Error(`Unexpected post: ${url}`);
    }) as typeof axios.post;

    client.defaults.adapter = async (config) => {
      if (config.headers?.Authorization === 'Bearer expired-token') {
        throw makeAxiosError(401, config);
      }
      return {
        data: { url: config.url, auth: config.headers?.Authorization },
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
      };
    };

    const [r1, r2] = await Promise.all([client.get('/vehicles'), client.get('/operations')]);
    expect(refreshCalls).toBe(1);
    expect(r1.data.auth).toBe('Bearer fresh-token');
    expect(r2.data.auth).toBe('Bearer fresh-token');
    expect(useAuthStore.getState().accessToken).toBe('fresh-token');
  });

  test('401 auf /auth/login löst keinen Token-Refresh aus', async () => {
    let refreshCalls = 0;
    axios.post = (async () => {
      refreshCalls++;
      return { data: { data: { accessToken: 'x', user: USER_A } } };
    }) as typeof axios.post;

    client.defaults.adapter = async (config) => {
      throw makeAxiosError(401, config);
    };

    await expect(client.post('/auth/login', { username: 'a', password: 'b' })).rejects.toThrow();
    expect(refreshCalls).toBe(0);
  });

  test('401 beim Refresh beendet Sitzung lokal und ruft onSessionEnded auf', async () => {
    useAuthStore.getState().setAuth(USER_A, 'expired-token');
    let endedCount = 0;
    setSessionEndedHandler(() => { endedCount++; });

    axios.post = (async () => {
      const cfg = { headers: new AxiosHeaders() } as InternalAxiosRequestConfig;
      throw makeAxiosError(401, cfg);
    }) as typeof axios.post;

    client.defaults.adapter = async (config) => {
      throw makeAxiosError(401, config);
    };

    await expect(client.get('/members')).rejects.toThrow();
    expect(useAuthStore.getState().status).toBe('anonymous');
    expect(useAuthStore.getState().accessToken).toBeNull();
    expect(endedCount).toBe(1);
  });

  test('Temporärer 502-Fehler beim Refresh erhält lokale Sitzung (kein Datenverlust im Formular)', async () => {
    useAuthStore.getState().setAuth(USER_A, 'expired-token');
    let endedCount = 0;
    setSessionEndedHandler(() => { endedCount++; });

    axios.post = (async () => {
      const cfg = { headers: new AxiosHeaders() } as InternalAxiosRequestConfig;
      throw makeAxiosError(502, cfg);
    }) as typeof axios.post;

    client.defaults.adapter = async (config) => {
      throw makeAxiosError(401, config);
    };

    await expect(client.get('/inspections')).rejects.toThrow();
    expect(useAuthStore.getState().status).toBe('authenticated');
    expect(useAuthStore.getState().user?.id).toBe(USER_A.id);
    expect(endedCount).toBe(0);
  });

  test('Benutzerwechsel beim Refresh leert den Query-Cache (onSessionEnded)', async () => {
    useAuthStore.getState().setAuth(USER_A, 'tok-a');
    let endedCount = 0;
    setSessionEndedHandler(() => { endedCount++; });

    axios.post = (async () => ({
      data: { data: { accessToken: 'tok-b', user: USER_B } },
    })) as typeof axios.post;

    const ok = await restoreSession();
    expect(ok).toBe(true);
    expect(useAuthStore.getState().user?.id).toBe(USER_B.id);
    expect(endedCount).toBe(1);
  });

  test('logoutEverywhere bereinigt lokalen Zustand auch bei Serverfehler', async () => {
    useAuthStore.getState().setAuth(USER_A, 'tok-a');
    let endedCount = 0;
    setSessionEndedHandler(() => { endedCount++; });

    axios.post = (async () => {
      throw new Error('offline');
    }) as typeof axios.post;

    await logoutEverywhere();
    expect(useAuthStore.getState().status).toBe('anonymous');
    expect(useAuthStore.getState().user).toBeNull();
    expect(endedCount).toBe(1);
  });
});
