// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const authMock = vi.hoisted(() => ({ useAuth: vi.fn() }));
vi.mock('../contexts/AuthContext', () => authMock);

import Layout from './Layout';

// jsdom has no matchMedia, which Carbon's HeaderMenuButton / SideNav use.
vi.stubGlobal('matchMedia', (query: string) => ({
  matches: false,
  media: query,
  addEventListener: () => {},
  removeEventListener: () => {},
  addListener: () => {},
  removeListener: () => {},
  dispatchEvent: () => false,
  onchange: null,
}));

function renderLayout(role: 'admin' | 'doctor' | 'viewer' | 'pap_expert') {
  authMock.useAuth.mockReturnValue({
    isAuthenticated: true,
    logout: vi.fn(),
    user: { id: 'u', username: 'user1', full_name: 'Test User', email: 'u@example.com', role },
  });
  render(
    <MemoryRouter>
      <Layout>
        <div>content</div>
      </Layout>
    </MemoryRouter>
  );
  fireEvent.click(screen.getByRole('button', { name: /Test User \(/ }));
}

describe('Layout user menu', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => cleanup());

  it.each(['doctor', 'admin'] as const)('shows Email Settings for %s', (role) => {
    renderLayout(role);
    expect(screen.getByRole('button', { name: 'Email Settings' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Change Password' })).toBeTruthy();
  });

  it('offers the side navigation (phone) with role-dependent entries', () => {
    renderLayout('doctor');
    const side = screen.getByRole('navigation', { name: 'Side navigation' });
    const labels = Array.from(side.querySelectorAll('a')).map((a) => a.textContent);
    expect(labels).toEqual(['Dashboard', 'Patients', 'Exams', 'PAP Tests']);
    expect(screen.getByRole('button', { name: 'Open navigation menu' })).toBeTruthy();
  });

  it('shows the PAP expert only PAP Tests and Patients, without Email Settings', () => {
    renderLayout('pap_expert');
    const side = screen.getByRole('navigation', { name: 'Side navigation' });
    const labels = Array.from(side.querySelectorAll('a')).map((a) => a.textContent);
    expect(labels).toEqual(['PAP Tests', 'Patients']);
    expect(screen.queryByRole('button', { name: 'Email Settings' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Change Password' })).toBeTruthy();
  });

  it('adds Users and Audit Logs to the side navigation for admins only', () => {
    renderLayout('admin');
    const side = screen.getByRole('navigation', { name: 'Side navigation' });
    const labels = Array.from(side.querySelectorAll('a')).map((a) => a.textContent);
    expect(labels).toContain('Users');
    expect(labels).toContain('Audit Logs');
  });

  it('hides Email Settings for viewer', () => {
    renderLayout('viewer');
    expect(screen.queryByRole('button', { name: 'Email Settings' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Change Password' })).toBeTruthy();
  });
});
