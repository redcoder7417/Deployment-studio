import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { AppProvider } from '../../context/AppContext';
import AppRoutes from '../../routes/AppRoutes';
import authService from '../../services/authService';
import organizationService from '../../services/organizationService';
import deploymentService from '../../services/deploymentService';

vi.mock('../../services/authService', () => ({
  default: {
    getAuthStatus: vi.fn(),
    getStoredToken: vi.fn(),
    setStoredToken: vi.fn(),
    login: vi.fn(),
    getMe: vi.fn(),
    logout: vi.fn(),
  },
}));

vi.mock('../../services/organizationService', () => ({
  default: { getAll: vi.fn() },
}));

vi.mock('../../services/deploymentService', () => ({
  default: { listJobs: vi.fn() },
}));

describe('Deploy Studio App Authentication Gate & Session UI', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authService.getAuthStatus.mockResolvedValue({ authRequired: true });
    authService.getStoredToken.mockReturnValue(null);
    authService.logout.mockResolvedValue(undefined);
    organizationService.getAll.mockResolvedValue({
      organizations: [],
      oauthConfigured: false,
    });
    deploymentService.listJobs.mockResolvedValue({ data: [] });
  });

  it('redirects unauthenticated sessions to LoginPage, signs in as normal user, and signs out via Header', async () => {
    const user = userEvent.setup();
    authService.login.mockResolvedValue({
      token: 'jwt-user-token',
      user: {
        userId: 'usr-1',
        username: 'jdoe',
        fullName: 'Jane Doe',
        role: 'user',
      },
    });

    render(
      <MemoryRouter initialEntries={['/dashboard']}>
        <AppProvider>
          <AppRoutes />
        </AppProvider>
      </MemoryRouter>
    );

    // Gate renders LoginPage with no signup or credit balance UI
    expect(await screen.findByText('Sign in to Deploy Studio')).toBeInTheDocument();
    expect(screen.queryByText(/credit balance/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /sign up/i })).not.toBeInTheDocument();

    await user.type(screen.getByLabelText('Username'), 'jdoe');
    await user.type(screen.getByLabelText('Password'), 'UserPass123!');
    await user.click(screen.getByRole('button', { name: 'Sign In' }));

    await waitFor(() => {
      expect(authService.login).toHaveBeenCalledWith('jdoe', 'UserPass123!');
    });

    // Authenticated user enters Dashboard and sees name in Header profile button
    expect(await screen.findByText('Jane Doe')).toBeInTheDocument();
    expect(screen.queryByText('Sign in to Deploy Studio')).not.toBeInTheDocument();

    // Open profile menu in Header & Sign Out
    await user.click(screen.getByRole('button', { name: 'User profile menu' }));
    expect(screen.getByText('@jdoe • Standard User')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Sign Out' }));

    await waitFor(() => {
      expect(authService.logout).toHaveBeenCalledTimes(1);
    });
    expect(await screen.findByText('Sign in to Deploy Studio')).toBeInTheDocument();
  });

  it('shows error banner when credentials are invalid or account is suspended', async () => {
    const user = userEvent.setup();
    authService.login.mockRejectedValue(new Error('Invalid username or password.'));

    render(
      <MemoryRouter initialEntries={['/organizations']}>
        <AppProvider>
          <AppRoutes />
        </AppProvider>
      </MemoryRouter>
    );

    expect(await screen.findByText('Sign in to Deploy Studio')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Username'), 'locked');
    await user.type(screen.getByLabelText('Password'), 'wrongpass');
    await user.click(screen.getByRole('button', { name: 'Sign In' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Invalid username or password.'
    );
  });

  it('opens directly into Dashboard without login gate when server reports authRequired: false', async () => {
    const user = userEvent.setup();
    authService.getAuthStatus.mockResolvedValue({ authRequired: false });

    render(
      <MemoryRouter initialEntries={['/dashboard']}>
        <AppProvider>
          <AppRoutes />
        </AppProvider>
      </MemoryRouter>
    );

    expect(await screen.findByRole('heading', { name: 'Dashboard' })).toBeInTheDocument();
    expect(screen.queryByText('Sign in to Deploy Studio')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'User profile menu' }));
    expect(screen.getByText('Standalone Local Workspace')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Sign Out' })).not.toBeInTheDocument();
  });
});
