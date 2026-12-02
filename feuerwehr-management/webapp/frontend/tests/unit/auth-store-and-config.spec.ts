import { test, expect } from '@playwright/test';
import { useAuthStore } from '../../src/store/auth.store';
import {
  BIT_VEHICLES,
  BIT_OPERATIONS,
  BIT_EQUIPMENT,
  BIT_EVENTS,
  BIT_TRAINING,
  BIT_S2,
} from '../../src/config/permissionBits';
import { CHANGELOG, currentChangelogEntry } from '../../src/config/changelog';
import { S2_ZEICHEN } from '../../src/config/s2Zeichen';
import type { User } from '../../src/types';

const SAMPLE_USER: User = {
  id: 7,
  username: 'tester',
  email: 'tester@example.invalid',
  name: 'Max Tester',
  isAdmin: false,
  isActive: true,
  groupId: 2,
  permissions: { [BIT_OPERATIONS]: true },
};

test.describe('Frontend Store & Config', () => {
  test.beforeEach(() => {
    useAuthStore.setState({
      user: null,
      accessToken: null,
      status: 'unknown',
      isAuthenticated: false,
      isLoading: false,
    });
  });

  test('useAuthStore verwaltet Login-, Update- und Logout-Zustände im Arbeitsspeicher', () => {
    expect(useAuthStore.getState().status).toBe('unknown');
    expect(useAuthStore.getState().isAuthenticated).toBe(false);

    useAuthStore.getState().setLoading(true);
    expect(useAuthStore.getState().isLoading).toBe(true);

    useAuthStore.getState().setAuth(SAMPLE_USER, 'tok-1');
    expect(useAuthStore.getState()).toMatchObject({
      user: SAMPLE_USER,
      accessToken: 'tok-1',
      status: 'authenticated',
      isAuthenticated: true,
      isLoading: false,
    });

    useAuthStore.getState().setAccessToken('tok-2');
    expect(useAuthStore.getState().accessToken).toBe('tok-2');

    useAuthStore.getState().updateUser({ name: 'Neuer Name' });
    expect(useAuthStore.getState().user?.name).toBe('Neuer Name');

    useAuthStore.getState().clearAuth();
    expect(useAuthStore.getState()).toMatchObject({
      user: null,
      accessToken: null,
      status: 'anonymous',
      isAuthenticated: false,
      isLoading: false,
    });

    // updateUser bei ausgeloggtem Zustand bleibt null
    useAuthStore.getState().updateUser({ name: 'Geisteruser' });
    expect(useAuthStore.getState().user).toBeNull();
  });

  test('permissionBits sind eindeutig und decken br1..br6 ab', () => {
    const bits = [BIT_VEHICLES, BIT_OPERATIONS, BIT_EQUIPMENT, BIT_EVENTS, BIT_TRAINING, BIT_S2];
    expect(new Set(bits).size).toBe(bits.length);
    expect(bits).toEqual(['br1', 'br2', 'br3', 'br4', 'br5', 'br6']);
  });

  test('currentChangelogEntry liefert passende Version oder Fallback auf neueste', () => {
    expect(CHANGELOG.length).toBeGreaterThan(0);
    expect(currentChangelogEntry('1.5.0')?.version).toBe('1.5.0');
    expect(currentChangelogEntry('1.4.0')?.version).toBe('1.4.0');
    expect(currentChangelogEntry('9.9.9-unknown')?.version).toBe(CHANGELOG[0].version);
  });

  test('S2_ZEICHEN enthält eindeutige IDs mit gültigen Metadaten', () => {
    expect(S2_ZEICHEN.length).toBeGreaterThanOrEqual(90);
    const ids = S2_ZEICHEN.map((z) => z.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const z of S2_ZEICHEN) {
      expect(z.id.length).toBeGreaterThan(0);
      expect(z.gruppe.length).toBeGreaterThan(0);
      expect(z.label.length).toBeGreaterThan(0);
    }
  });
});
